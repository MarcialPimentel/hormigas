// Missions: dispatch, arrival, return, recall. Each mission type registers its own rules.
import {
  CASTES,
  CASTE_IDS,
  RESOURCE_IDS,
  add,
  canAfford,
  distance,
  groupCargo,
  groupSpeed,
  missionFuel,
  missionSlotUsage,
  missionUnitProblem,
  noSlotsMessage,
  isValidSpeedPct,
  isValidRetreatPct,
  RETREAT_PCTS,
  recallReturnAt,
  returnLegMs,
  MISSION_TYPES,
  presentUnits,
  res,
  sub,
  subCounts,
  addCounts,
  total,
  travelSeconds,
  validCoords,
  WILDS_SPOT,
  SWARM,
  roughSwarmSize,
  swarmSize,
  isHeldState,
  isWindfallState,
  nestTargets,
  coordsKey,
  type CasteId,
  type IncomingView,
  type MissionType,
  type MissionView,
  type NamedMissionView,
  type Coords,
  type Resources,
  type UnitCounts,
  blocksRaids,
} from '@hormigas/shared';
import type { Q, Tx } from '../db';
import { now } from '../clock';
import { relationOf, relationsOf } from './diplomacy';
import { GameError, notFound, forbidden } from '../errors';
import { advance, colonyAt, getPlayer, lockColony, lockOwnColony, saveColony, type Colony, type Player } from '../colony';
import { cancelEvent, onEvent, schedule, type GameEvent } from '../events';
import { getWorld } from '../world';
import { refreshPointsAfterCommit } from './points';
import { notify } from '../realtime';
import { bump, foodIn } from './stats';
import { explore, requireExploredFor } from './fog';

/** Joint raids (./joint.ts) plug in here, so the two modules don't load each other. */
export interface JointInput {
  /** open a new joint raid landing this many hours ahead (one of JOINT_RAID.leadOptions, at world speed 1) */
  open?: number;
  /** join this open joint raid */
  id?: number;
}
interface JointHooks {
  prepare: (q: Tx, o: { player: Player; colony: Colony; targetColony: Colony | null; joint: JointInput; travelMs: number; retreatPct: number; t: number }) => Promise<{ id: number; landAt: number; eventId: number; retreatPct: number }>;
  turnBack: (q: Q, m: Mission, t: number, result: object) => Promise<void>;
}
let JOINT: JointHooks | null = null;
export const setJointHooks = (h: JointHooks) => {
  JOINT = h;
};
const prepareJoint: JointHooks['prepare'] = (q, o) => {
  if (!JOINT) throw new Error('Joint raids are not loaded');
  return JOINT.prepare(q, o);
};
const turnJointArmyBack: JointHooks['turnBack'] = (q, m, t, r) => {
  if (!JOINT) throw new Error('Joint raids are not loaded');
  return JOINT.turnBack(q, m, t, r);
};

export type { MissionType };

export interface Mission {
  id: number;
  worldId: number;
  playerId: number;
  type: MissionType;
  originColonyId: number;
  origin: Coords;
  target: Coords;
  targetColonyId: number | null;
  units: UnitCounts;
  cargo: Resources;
  speedPct: number;
  /** Raids: the fall-back order, in percent of the army's worth lost (0 = fight to the end; docs/08-combat.md). */
  retreatPct: number;
  fuel: number;
  departAt: number;
  arriveAt: number;
  returnAt: number | null;
  /** holding: soldiers stationed at an ally's colony until recalled, or a caravan keeping a trade trail open (docs/23-supercolonies.md) */
  status: 'outbound' | 'returning' | 'holding' | 'done';
  arriveEventId: number | null;
  returnEventId: number | null;
  result: any;
  /** a raid in a supercolony's joint raid (docs/23-supercolonies.md § Joint raids): it lands on that raid's event */
  jointRaidId: number | null;
}

function fromRow(r: any): Mission {
  return {
    id: r.id,
    worldId: r.world_id,
    playerId: r.player_id,
    type: r.type,
    originColonyId: r.origin_colony_id,
    origin: { region: r.origin_region, patch: r.origin_patch, spot: r.origin_spot },
    target: { region: r.target_region, patch: r.target_patch, spot: r.target_spot },
    targetColonyId: r.target_colony_id,
    units: r.units,
    cargo: r.cargo,
    speedPct: r.speed_pct,
    retreatPct: r.retreat_pct ?? 0,
    fuel: r.fuel,
    departAt: r.depart_at,
    arriveAt: r.arrive_at,
    returnAt: r.return_at,
    status: r.status,
    arriveEventId: r.arrive_event_id,
    returnEventId: r.return_event_id,
    result: r.result,
    jointRaidId: r.joint_raid_id == null ? null : Number(r.joint_raid_id),
  };
}

export async function lockMission(q: Q, id: number): Promise<Mission> {
  const r = await q.query('SELECT * FROM missions WHERE id = $1 FOR UPDATE', [id]);
  if (!r.rows[0]) throw notFound('Mission not found.');
  return fromRow(r.rows[0]);
}

export async function saveMission(q: Q, m: Mission) {
  await q.query(
    `UPDATE missions SET units=$2, cargo=$3, return_at=$4, status=$5, arrive_event_id=$6, return_event_id=$7, result=$8 WHERE id=$1`,
    [m.id, JSON.stringify(m.units), JSON.stringify(m.cargo), m.returnAt, m.status, m.arriveEventId, m.returnEventId, m.result ? JSON.stringify(m.result) : null],
  );
}

export async function activeMissions(q: Q, playerId: number): Promise<Mission[]> {
  const r = await q.query("SELECT * FROM missions WHERE player_id = $1 AND status <> 'done' ORDER BY id", [playerId]);
  return r.rows.map(fromRow);
}

// ---------- per-type rules ----------

export interface SendContext {
  q: Tx;
  player: Player;
  colony: Colony;
  units: UnitCounts;
  cargo: Resources;
  target: Coords;
  targetColony: Colony | null;
  t: number;
  /** raids: opening or joining a joint raid */
  joint?: JointInput;
  /** scouts: which incoming raid or swarm to go out and meet (docs/20-swarms.md § Scouting an incoming raid) */
  meet?: number;
}

export interface ArrivalOutcome {
  /** false = mission ends at the target (relocate, or everyone died) */
  home: boolean;
  /** multiplier on the return trip (forage events) */
  returnFactor?: number;
  /** the units stay at the target as a garrison until recalled (Hold Position) */
  stay?: boolean;
}

/**
 * A mission type's own checks and arrival. Its fixed rules (cargo, wilds, slot pool, which units may go)
 * live in MISSION_TYPES in shared/src/missions.ts, so the Missions screen previews the same rules.
 */
interface TypeRules {
  /** Validate the dispatch; throw GameError to refuse. May return a starting `result` for the mission. */
  validate: (ctx: SendContext) => Promise<void | { result?: Record<string, unknown> }>;
  /** Resolve arrival at the target. May mutate m.units / m.cargo / m.result. */
  arrive: (q: Tx, m: Mission, at: number) => Promise<ArrivalOutcome>;
}

const RULES = new Map<MissionType, TypeRules>();
export function defineMission(type: MissionType, rules: TypeRules) {
  RULES.set(type, rules);
}
export const enabledMissionTypes = () => [...RULES.keys()];
export const missionRules = (type: MissionType): TypeRules | undefined => RULES.get(type);

// ---------- dispatch ----------

export interface SendInput {
  colonyId: number;
  type: string;
  target: Coords;
  units: Record<string, unknown>;
  cargo?: Record<string, unknown>;
  speedPct?: number;
  /** Raids only: fall back after losing this percent of the army's worth (one of RETREAT_PCTS). */
  retreatPct?: number;
  /** Raids only: open a joint raid ({ open: hours }) or join one ({ id }) (docs/23-supercolonies.md § Joint raids). */
  joint?: JointInput;
  /** Scouts only: the id of the incoming raid or swarm to meet. */
  meet?: number;
}

function parseUnits(raw: Record<string, unknown>, home: UnitCounts): UnitCounts {
  const units: UnitCounts = {};
  for (const [k, v] of Object.entries(raw ?? {})) {
    if (!CASTE_IDS.includes(k as CasteId) || !CASTES[k as CasteId].mvp) throw new GameError('bad_unit', `Unknown unit ${k}.`);
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0) throw new GameError('bad_count', 'Unit counts must be whole numbers.');
    if (n === 0) continue;
    if (n > (home[k as CasteId] ?? 0)) throw new GameError('not_enough_units', `You only have ${home[k as CasteId] ?? 0} ${CASTES[k as CasteId].name} at home.`);
    units[k as CasteId] = n;
  }
  if (presentUnits(units).length === 0) throw new GameError('no_units', 'Pick at least one unit to send.');
  return units;
}

function parseCargo(raw: Record<string, unknown> | undefined): Resources {
  const c = res();
  for (const r of RESOURCE_IDS) {
    const n = Number(raw?.[r] ?? 0);
    if (!Number.isFinite(n) || n < 0) throw new GameError('bad_cargo', 'Cargo must be zero or more.');
    c[r] = Math.floor(n);
  }
  return c;
}

export async function sendMission(q: Tx, playerId: number, input: SendInput): Promise<Mission> {
  const type = input.type as MissionType;
  const rules = RULES.get(type);
  if (!rules) throw new GameError('bad_type', 'Unknown mission type.');
  const fixed = MISSION_TYPES[type];
  const t = now();
  const player = await getPlayer(q, playerId, true);
  let colony = await lockOwnColony(q, Number(input.colonyId), playerId);
  colony = advance(colony, t);

  const target = { region: Number(input.target?.region), patch: Number(input.target?.patch), spot: Number(input.target?.spot) };
  // wild sites (aphid herds, termite mounds, spider dens) are real places too (docs/24-npcs.md)
  if (!validCoords(target, fixed.allowsWilds, true)) throw new GameError('bad_target', 'That place does not exist.');
  if (!fixed.allowsWilds && target.spot === WILDS_SPOT) throw new GameError('bad_target', 'Nothing lives out in the wilds.');

  const units = parseUnits(input.units, colony.units);
  const unitProblem = missionUnitProblem(type, units);
  if (unitProblem) throw new GameError(unitProblem.code, unitProblem.message);
  const cargo = fixed.allowsCargo ? parseCargo(input.cargo) : res();
  const speedPct = Number(input.speedPct ?? 100);
  if (!isValidSpeedPct(speedPct)) throw new GameError('bad_speed', 'Speed must be 10%–100% in steps of 10.');
  let retreatPct = type === 'raid' ? Number(input.retreatPct ?? 0) : 0;
  const joint = input.joint && (input.joint.open != null || input.joint.id != null) ? input.joint : undefined;
  if (joint && type !== 'raid') throw new GameError('bad_type', 'Only raids can be joint raids.');
  if (!isValidRetreatPct(retreatPct)) throw new GameError('bad_retreat', `Fall back after ${RETREAT_PCTS.filter((p) => p > 0).join('% or ')}% losses, or fight to the end.`);

  // fog of war: into a patch you've never explored, only Scouts or foragers surveying its wilds can go (docs/22-discovery.md)
  await requireExploredFor(q, playerId, target, (type === 'scout' || type === 'forage') && target.spot === WILDS_SPOT, t);

  const world = await getWorld(q);
  const targetColony = target.spot === WILDS_SPOT ? null : await colonyAt(q, world.id, target.region, target.patch, target.spot);
  const meet = input.meet != null && Number.isInteger(Number(input.meet)) ? Number(input.meet) : undefined;
  const checked = await rules.validate({ q, player, colony, units, cargo, target, targetColony, t, joint, meet });

  // slots
  const active = await activeMissions(q, playerId);
  const { used, max } = missionSlotUsage(active, fixed.slot, player.research, colony.id);
  if (used >= max) throw new GameError('no_slots', noSlotsMessage(fixed.slot, max));

  const origin = { region: colony.region, patch: colony.patch, spot: colony.spot };
  const dist = distance(origin, target);
  const speed = groupSpeed(units, player.research);
  const secs = travelSeconds(dist, speed, speedPct, world.speed);
  const fuel = missionFuel(units, dist, player.research);

  if (total(cargo) > groupCargo(units)) throw new GameError('over_cargo', 'Your units can’t carry that much.');
  const needed = add(cargo, res(0, 0, fuel));
  if (!canAfford(colony.resources, needed))
    throw new GameError('cant_afford', colony.resources.nectar < fuel ? `Not enough Nectar for the trip (needs ${fuel}).` : 'Not enough resources to load.');

  // a joint raid: the army lands with the others at the landing time, on the joint raid's event
  const prepared = joint ? await prepareJoint(q, { player, colony, targetColony, joint, travelMs: secs * 1000, retreatPct, t }) : null;
  if (prepared) retreatPct = prepared.retreatPct;

  colony.resources = sub(colony.resources, needed);
  colony.units = subCounts(colony.units, units);
  await saveColony(q, colony);

  return launchMission(q, {
    worldId: world.id, playerId, type, origin: colony, target, targetColony, units, cargo, speedPct, retreatPct, fuel,
    departAt: t, arriveAt: prepared ? prepared.landAt : t + secs * 1000, senderName: player.username,
    ...(checked?.result ? { result: checked.result } : {}),
    ...(prepared ? { joint: { id: prepared.id, eventId: prepared.eventId, travelMs: secs * 1000 } } : {}),
  });
}

/** Write a mission that has already been paid for and schedule its arrival. Used by players and by wild nests. */
export async function launchMission(
  q: Tx,
  o: {
    worldId: number; playerId: number; type: MissionType; origin: Colony; target: Coords; targetColony: Colony | null;
    units: UnitCounts; cargo: Resources; speedPct: number; retreatPct?: number; fuel: number; departAt: number; arriveAt: number;
    /** shown to the target in "incoming" notices */
    senderName: string;
    /** a joint raid's army: it lands on the joint raid's event, and walks home in its own travel time */
    joint?: { id: number; eventId: number; travelMs: number };
    /** a starting result, e.g. which incoming party scouts go out to meet */
    result?: Record<string, unknown>;
  },
): Promise<Mission> {
  const { origin, target } = o;
  const r = await q.query(
    `INSERT INTO missions (world_id, player_id, type, origin_colony_id, origin_region, origin_patch, origin_spot,
       target_region, target_patch, target_spot, target_colony_id, units, cargo, speed_pct, fuel, depart_at, arrive_at, status, created_at, retreat_pct)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'outbound',$16,$18) RETURNING *`,
    [o.worldId, o.playerId, o.type, origin.id, origin.region, origin.patch, origin.spot, target.region, target.patch, target.spot,
      o.targetColony?.id ?? null, JSON.stringify(o.units), JSON.stringify(o.cargo), o.speedPct, o.fuel, o.departAt, o.arriveAt, o.retreatPct ?? 0],
  );
  const m = fromRow(r.rows[0]);
  if (o.result) m.result = { ...(m.result ?? {}), ...o.result };
  if (o.joint) {
    m.jointRaidId = o.joint.id;
    m.arriveEventId = o.joint.eventId;
    m.result = { travelMs: o.joint.travelMs };
    await q.query('UPDATE missions SET joint_raid_id = $2 WHERE id = $1', [m.id, o.joint.id]);
  } else m.arriveEventId = await schedule(q, o.worldId, 'mission_arrive', o.arriveAt, { missionId: m.id });
  await saveMission(q, m);
  // warn whoever is on the receiving end: the colony's owner, or the ants holding a herd or windfall (docs/24-npcs.md, 25-windfalls.md)
  const warned = isHeldState(o.targetColony?.npc) ? o.targetColony!.npc.tender?.playerId : o.targetColony?.playerId;
  if (o.targetColony && warned && warned !== o.playerId) {
    const pact = (await relationOf(q, warned, o.playerId))?.relation ?? null;
    notify(warned, { type: 'incoming', missionType: o.type, from: o.senderName, arriveAt: o.arriveAt, colony: o.targetColony.name, pact });
  }
  return m;
}

/**
 * Ants already out at `from` (a herd's tenders called home) walking back to their colony, carrying `cargo`.
 * Written as a mission that is already returning, so the usual return event brings them home.
 */
export async function launchReturn(
  q: Tx,
  o: { worldId: number; playerId: number; type: MissionType; home: Colony; from: Coords; fromColonyId: number; units: UnitCounts; cargo: Resources; at: number; returnAt: number; result?: any },
): Promise<Mission> {
  const r = await q.query(
    `INSERT INTO missions (world_id, player_id, type, origin_colony_id, origin_region, origin_patch, origin_spot,
       target_region, target_patch, target_spot, target_colony_id, units, cargo, speed_pct, fuel, depart_at, arrive_at, return_at, status, result, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,100,0,$14,$14,$15,'returning',$16,$14) RETURNING *`,
    [o.worldId, o.playerId, o.type, o.home.id, o.home.region, o.home.patch, o.home.spot, o.from.region, o.from.patch, o.from.spot,
      o.fromColonyId, JSON.stringify(o.units), JSON.stringify(o.cargo), o.at, o.returnAt, o.result ? JSON.stringify(o.result) : null],
  );
  const m = fromRow(r.rows[0]);
  m.returnEventId = await schedule(q, o.worldId, 'mission_return', o.returnAt, { missionId: m.id });
  await saveMission(q, m);
  return m;
}

// ---------- recall ----------

export async function recallMission(q: Tx, playerId: number, missionId: number): Promise<Mission> {
  const m = await lockMission(q, missionId);
  if (m.playerId !== playerId) throw forbidden();
  const t = now();
  if (m.status === 'holding') return comeHome(q, m, t, { recalled: true });
  if (m.status !== 'outbound' || t >= m.arriveAt) throw new GameError('too_late', 'This mission can no longer be recalled.');
  // an army in a joint raid leaves it; the joint raid itself (and its event) goes on for the others
  if (m.jointRaidId) {
    await turnJointArmyBack(q, m, t, { recalled: true });
    return m;
  }
  if (m.arriveEventId) await cancelEvent(q, m.arriveEventId);
  m.arriveEventId = null;
  m.returnAt = recallReturnAt(m.departAt, t);
  m.status = 'returning';
  m.result = { recalled: true };
  m.returnEventId = await schedule(q, m.worldId, 'mission_return', m.returnAt, { missionId: m.id });
  await saveMission(q, m);
  return m;
}

/** Ants staying at a target (soldiers holding position, a trade caravan) walk home: the trip back takes as long as the trip out did. */
export async function comeHome(q: Q, m: Mission, t: number, result: object): Promise<Mission> {
  m.status = 'returning';
  m.returnAt = t + returnLegMs(m.departAt, m.arriveAt);
  m.result = { ...(m.result ?? {}), ...result };
  m.returnEventId = await schedule(q, m.worldId, 'mission_return', m.returnAt, { missionId: m.id });
  await saveMission(q, m);
  return m;
}

/** Garrisons (holding or on their way) at a colony, locked: they fight in its battles. */
export async function lockGarrisons(q: Q, colonyId: number): Promise<Mission[]> {
  const r = await q.query("SELECT * FROM missions WHERE target_colony_id = $1 AND type = 'hold' AND status = 'holding' ORDER BY id FOR UPDATE", [colonyId]);
  return r.rows.map(fromRow);
}

/** All allied units holding position at a colony, summed (for scout reports). */
export async function garrisonUnits(q: Q, colonyId: number): Promise<UnitCounts> {
  const r = await q.query("SELECT units FROM missions WHERE target_colony_id = $1 AND type = 'hold' AND status = 'holding'", [colonyId]);
  return r.rows.reduce((sum: UnitCounts, row: any) => addCounts(sum, row.units), {} as UnitCounts);
}

/** Write back a garrison after a battle: survivors stay; if none are left, the mission is over. */
export async function saveGarrison(q: Q, m: Mission) {
  if (presentUnits(m.units).length === 0) m.status = 'done';
  await saveMission(q, m);
}

/**
 * A player's scent left a supercolony: every Hold Position mission between them and `others`
 * (theirs at the others' colonies, and the others' at theirs) turns for home, held or still on the way.
 */
export async function sendGarrisonsHome(q: Q, playerId: number, others: number[], t: number) {
  if (others.length === 0) return;
  const r = await q.query(
    `SELECT m.id FROM missions m JOIN colonies c ON c.id = m.target_colony_id
      WHERE m.type = 'hold' AND m.status IN ('outbound', 'holding')
        AND ((m.player_id = $1 AND c.player_id = ANY($2::int[])) OR (m.player_id = ANY($2::int[]) AND c.player_id = $1))
      ORDER BY m.id`,
    [playerId, others],
  );
  for (const row of r.rows) {
    const m = await lockMission(q, row.id);
    if (m.status === 'holding') await comeHome(q, m, t, { sentHome: true });
    else if (m.status === 'outbound') {
      // still on the way: turn around like a recall
      if (m.arriveEventId) await cancelEvent(q, m.arriveEventId);
      m.arriveEventId = null;
      m.status = 'returning';
      m.returnAt = recallReturnAt(m.departAt, t);
      m.result = { sentHome: true };
      m.returnEventId = await schedule(q, m.worldId, 'mission_return', m.returnAt, { missionId: m.id });
      await saveMission(q, m);
    }
    notify(m.playerId, { type: 'returned', missionType: m.type });
  }
}

// ---------- events ----------

onEvent('mission_arrive', arrive, { onFail: (q, ev) => arrivalFailed(q, ev.payload.missionId, ev.id, ev.due_at) });
onEvent('mission_return', comeBack, { onFail: (q, ev) => returnFailed(q, ev.payload.missionId, ev.id) });

async function arrive(q: Tx, ev: GameEvent<{ missionId: number }>) {
  const m = await lockMission(q, ev.payload.missionId);
  if (m.status !== 'outbound' || m.arriveEventId !== ev.id) return;
  const rules = RULES.get(m.type);
  if (!rules) throw new Error(`No rules for mission type ${m.type}`);
  const out = await rules.arrive(q, m, ev.due_at);
  // the party has seen the patch it reached: it's explored, last seen now (fog of war, docs/22-discovery.md)
  if (m.type !== 'swarm') await explore(q, m.playerId, m.target.region, m.target.patch, ev.due_at);
  const anyone = presentUnits(m.units).length > 0;
  if (out.stay && anyone) {
    m.status = 'holding';
  } else if (out.home && anyone) {
    m.status = 'returning';
    m.returnAt = ev.due_at + returnLegMs(m.departAt, m.arriveAt, out.returnFactor ?? 1);
    m.returnEventId = await schedule(q, m.worldId, 'mission_return', m.returnAt, { missionId: m.id });
  } else {
    m.status = 'done';
  }
  await saveMission(q, m);
  if (m.status === 'done') await refreshPointsAfterCommit(q, m.playerId);
}

async function comeBack(q: Tx, ev: GameEvent<{ missionId: number }>) {
  const m = await lockMission(q, ev.payload.missionId);
  if (m.status !== 'returning' || m.returnEventId !== ev.id) return;
  let c = await lockColony(q, m.originColonyId);
  c = advance(c, ev.due_at);
  c.units = addCounts(c.units, m.units);
  // a wild nest regrows while its party is out (a raid or a windfall claim), so what comes home tops it up to full
  // strength but never past it: otherwise every trip would leave the nest a little bigger (docs/24-npcs.md)
  if (c.npc && !isHeldState(c.npc) && 'species' in c.npc) {
    const full = nestTargets(c.npc.species, c.npc.level).units;
    for (const [k, n] of Object.entries(full) as [CasteId, number][]) if ((c.units[k] ?? 0) > n) c.units[k] = n;
  }
  c.resources = add(c.resources, m.cargo);
  await saveColony(q, c);
  // counters for colony needs and the Field Journal (wild nests' parties don't count)
  if (!c.npc) {
    await bump(q, m.playerId, 'food_home', foodIn(m.cargo));
    if (m.type === 'forage') await bump(q, m.playerId, 'forage_home');
  }
  m.status = 'done';
  await saveMission(q, m);
  await refreshPointsAfterCommit(q, m.playerId);
  notify(m.playerId, { type: 'returned', missionType: m.type });
}

/**
 * A mission whose arrival can't be resolved (a bug, rolled back) must not stay "outbound" forever: its ants
 * would never come back, and it would keep counting toward raid limits and busy checks. Everyone turns around
 * at the target and walks home with what they set out with. Swarms have no home, so they just end.
 */
async function sendHomeUnresolved(q: Q, m: Mission, at: number, result: object) {
  m.arriveEventId = null;
  m.result = { ...(m.result ?? {}), ...result };
  if (m.type === 'swarm' || presentUnits(m.units).length === 0) {
    m.status = 'done';
    await saveMission(q, m);
    return;
  }
  m.status = 'returning';
  m.returnAt = Math.max(at, m.arriveAt) + returnLegMs(m.departAt, m.arriveAt);
  m.returnEventId = await schedule(q, m.worldId, 'mission_return', m.returnAt, { missionId: m.id });
  await saveMission(q, m);
}

async function arrivalFailed(q: Tx, missionId: number, eventId: number, at: number) {
  const m = await lockMission(q, missionId);
  if (m.status !== 'outbound' || m.arriveEventId !== eventId) return;
  await sendHomeUnresolved(q, m, at, { unresolved: true }); // the error itself is on the event row
}

/**
 * The trip home failed (say, the home colony can't be loaded). Close the mission so it stops blocking slots.
 * Its units and cargo stay on the mission row, so they can be given back by hand once the cause is fixed.
 */
async function returnFailed(q: Tx, missionId: number, eventId: number) {
  const m = await lockMission(q, missionId);
  if (m.status !== 'returning' || m.returnEventId !== eventId) return;
  m.status = 'done';
  m.result = { ...(m.result ?? {}), returnFailed: true };
  await saveMission(q, m);
}

/**
 * Startup safety net (safe to run any number of times): missions on the move whose event is gone.
 * Outbound without a pending arrival → turned home, as if the arrival had failed. Returning without a pending
 * return → the return is scheduled again (right away if it is overdue). Holding missions have no event and are left alone.
 */
export async function repairStuckMissions(q: Tx, worldId: number, t: number): Promise<number> {
  const r = await q.query(
    `SELECT m.id FROM missions m
      WHERE m.world_id = $1 AND m.status IN ('outbound', 'returning')
        AND NOT EXISTS (SELECT 1 FROM events e WHERE NOT e.done
                         AND e.id = CASE WHEN m.status = 'outbound' THEN m.arrive_event_id ELSE m.return_event_id END)
      ORDER BY m.id`,
    [worldId],
  );
  for (const row of r.rows) {
    const m = await lockMission(q, row.id);
    if (m.status === 'outbound') {
      await sendHomeUnresolved(q, m, t, { unresolved: true });
    } else {
      m.returnAt = Math.max(t, m.returnAt ?? t);
      m.returnEventId = await schedule(q, m.worldId, 'mission_return', m.returnAt, { missionId: m.id });
      await saveMission(q, m);
    }
  }
  return r.rows.length;
}

// Every MissionType, as a value (the compiler insists each one is listed), so tests can check each has its rules.
const EVERY_TYPE: Record<MissionType, true> = {
  transport: true, relocate: true, scout: true, raid: true, haul: true, forage: true, colonize: true, swarm: true, hold: true, tend: true, claim: true, trade: true,
};
export const ALL_MISSION_TYPES = Object.keys(EVERY_TYPE) as MissionType[];

// ---------- views ----------

export function missionView(m: Mission): MissionView {
  return {
    id: m.id,
    type: m.type,
    originColonyId: m.originColonyId,
    origin: m.origin,
    target: m.target,
    targetColonyId: m.targetColonyId,
    units: m.units,
    cargo: m.cargo,
    speedPct: m.speedPct,
    retreatPct: m.retreatPct,
    fuel: m.fuel,
    departAt: m.departAt,
    arriveAt: m.arriveAt,
    returnAt: m.returnAt,
    status: m.status,
    result: m.result,
    jointRaidId: m.jointRaidId,
  };
}

/**
 * What a mission is heading for, by name rather than coordinates: whoever lives on the spot (a nest, a wild nest,
 * an aphid herd), "Windfall" for any windfall site, or what the bare spot is.
 */
export function targetName(type: string, spot: number, here: { name: string; npc: unknown } | null): string {
  if (here) return isWindfallState(here.npc) ? 'Windfall' : here.name;
  if (spot === WILDS_SPOT) return 'The wilds';
  return type === 'haul' ? 'Battlefield' : 'Open ground';
}

/** missionView for a list, each with its target's name looked up in one query. */
export async function missionViews(q: Q, missions: Mission[]): Promise<NamedMissionView[]> {
  if (!missions.length) return [];
  const r = await q.query(
    `SELECT DISTINCT c.region, c.patch, c.spot, c.name, c.npc
       FROM missions m JOIN colonies c
         ON c.world_id = m.world_id AND c.region = m.target_region AND c.patch = m.target_patch AND c.spot = m.target_spot
      WHERE m.id = ANY($1::bigint[])`,
    [missions.map((m) => m.id)],
  );
  const at = new Map(r.rows.map((c) => [coordsKey(c), { name: c.name as string, npc: c.npc }]));
  return missions.map((m) => ({ ...missionView(m), targetName: targetName(m.type, m.target.spot, at.get(coordsKey(m.target)) ?? null) }));
}

/** Incoming parties your Scouts can go out to meet: raids, claims on what you hold, and swarms (docs/20-swarms.md). */
export const SCOUTABLE_INCOMING = ['raid', 'claim', 'swarm'];

/**
 * How big an incoming party looks. A hostile raid, claim or swarm shows only a rough size until the colony's scouts
 * reach it; then its real size and make-up (and the sender's research), for the live odds on its card
 * (docs/20-swarms.md § Scouting an incoming raid). Friendly parties show their size.
 */
function incomingSize(row: { type: string; units: Record<string, number>; result: any; sender_research?: any }, hostile: boolean) {
  const n = Object.values(row.units).reduce((a, b) => a + b, 0);
  if (!hostile || !SCOUTABLE_INCOMING.includes(row.type)) return { unitCount: n };
  if (!row.result?.scouted) return { unitCount: roughSwarmSize(n), scouted: false };
  // once scouted, a swarm's rolled size (foraging column, war column, great swarm) shows too
  const size = row.type === 'swarm' ? swarmSize(row.result?.size) : null;
  return {
    unitCount: n, scouted: true, units: row.units,
    ...(row.type !== 'swarm' ? { research: row.sender_research ?? {} } : {}),
    ...(size ? { size: size.id, sizeName: size.name, sizeBlurb: size.blurb } : {}),
  };
}

/** Hostile or friendly missions heading to the player's colonies (attacker's units hidden unless scouts). */
export async function incomingMissions(q: Q, playerId: number): Promise<IncomingView[]> {
  const r = await q.query(
    `SELECT m.id, m.type, m.player_id, m.depart_at, m.arrive_at, m.target_colony_id, m.origin_region, m.origin_patch, m.origin_spot, m.units, m.result,
            CASE WHEN m.type = 'swarm' THEN $2 WHEN p.is_npc THEN o.name ELSE p.username END AS username, p.is_npc, p.research AS sender_research,
            c.npc->>'kind' IN ('herd', 'windfall') AS at_herd, c.npc->>'kind' = 'windfall' AS at_windfall, c.region AS t_region, c.patch AS t_patch, c.spot AS t_spot
       FROM missions m JOIN colonies c ON c.id = m.target_colony_id JOIN players p ON p.id = m.player_id
       JOIN colonies o ON o.id = m.origin_colony_id
      WHERE (c.player_id = $1 OR (c.npc->'tender'->>'playerId')::int = $1) AND m.player_id <> $1 AND m.status = 'outbound' ORDER BY m.arrive_at`,
    [playerId, SWARM.name],
  );
  // a truce or a shared scent with the sender: their scouts are visitors, and their raids turn back (docs/23-supercolonies.md)
  const pacts = await relationsOf(q, playerId, [...new Set(r.rows.filter((row: any) => !row.is_npc).map((row: any) => Number(row.player_id)))]);
  return r.rows.map((row: any) => {
    const pact = row.is_npc ? null : pacts.get(Number(row.player_id))?.relation ?? null;
    // ants coming to claim a windfall you hold come to fight for it (docs/25-windfalls.md)
    const hostile = row.type === 'swarm' || ((row.type === 'raid' || row.type === 'scout' || row.type === 'claim') && !blocksRaids(pact));
    return {
      id: row.id,
      type: row.type,
      /** when it set off, so the nest view can show how far along it is */
      departAt: row.depart_at,
      arriveAt: row.arrive_at,
      targetColonyId: row.target_colony_id,
      origin: { region: row.origin_region, patch: row.origin_patch, spot: row.origin_spot },
      from: row.username,
      /** a wild nest, not a player */
      wild: row.is_npc,
      /** your pact with the sender, if any: truce, truce_ending, ally or fading */
      pact,
      hostile,
      /** aimed at the ants you keep at an aphid herd, not at a colony (docs/24-npcs.md) */
      herd: row.at_herd ? { region: row.t_region, patch: row.t_patch, spot: row.t_spot } : null,
      /** the held site is a windfall, not an aphid herd (docs/25-windfalls.md) */
      windfall: !!row.at_windfall,
      ...incomingSize(row, hostile),
    };
  });
}
