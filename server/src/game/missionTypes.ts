// Transport, Relocate and Scout. (Raid & Haul: combat.ts. Forage: forage.ts.)
import {
  CASTES,
  add,
  addCounts,
  coordsKey,
  createRng,
  lvl,
  presentUnits,
  protectedAmount,
  randomSeed,
  res,
  scoutDetail,
  scoutDetectionChance,
  scoutLevel,
  forageLuck,
  researchSum,
  WILDS_SPOT,
  corpseFieldAmount,
  forageFindCap,
  forageOddsSummary,
  isInactive,
  SPECIES,
  HERDS,
  herdNectarPerHour,
  herdStoreCap,
  regrowHours,
  speciesKind,
  type CasteId,
  blocksRaids,
} from '@hormigas/shared';
import type { Tx } from '../db';
import type { ArrivalOutcome, Mission } from './missions';
import { GameError } from '../errors';
import { cachedWorldSpeed } from '../world';
import { advance, getColony, getPlayer, lockColony, saveColony } from '../colony';
import { nestStateOf, syncNest } from './nests';
import { heldOf, herdOf } from './herds';
import { defineMission, garrisonUnits } from './missions';
import { addReport } from './reports';
import { refreshPointsAfterCommit } from './points';
import { discover, requireKnown, smelledBy } from './discovery';
import { areAllies, relationOf } from './diplomacy';
import { DIPLOMACY_MESSAGES, type ColonyScoutReport, type WildsScoutReport } from '@hormigas/shared';
import { bump } from './stats';
import { defendsPlace, incomingParty, scoutIncoming } from './scoutIncoming';

defineMission('transport', {
  async validate({ q, targetColony, colony, player }) {
    if (!targetColony) throw new GameError('bad_target', 'There is no colony there.');
    if (targetColony.id === colony.id) throw new GameError('bad_target', 'Pick a different colony.');
    if (herdOf(targetColony)) throw new GameError('bad_target', "Aphids don't take deliveries. Send ants to tend them instead.");
    if (heldOf(targetColony)) throw new GameError('bad_target', 'A windfall is food to take, not a place to deliver to. Send ants to claim it instead.');
    if (targetColony.npc) throw new GameError('bad_target', "Wild ants don't accept deliveries.");
    await requireKnown(q, player.id, targetColony.id, 'send');
  },
  async arrive(q, m, at) {
    if (!m.targetColonyId) return { home: true };
    let c = await lockColony(q, m.targetColonyId);
    c = advance(c, at);
    c.resources = add(c.resources, m.cargo);
    await saveColony(q, c);
    const delivered = m.cargo;
    m.cargo = res();
    m.result = { delivered };
    await addReport(q, m.worldId, m.playerId, 'transport', `Transport delivered to ${c.name}`, { target: m.target, colony: c.name, delivered }, at);
    if (c.playerId !== m.playerId) {
      const sender = await getPlayer(q, m.playerId);
      await addReport(q, m.worldId, c.playerId, 'transport', `${sender.username} delivered resources to ${c.name}`, { from: sender.username, colony: c.name, delivered }, at);
    }
    return { home: true };
  },
});

defineMission('relocate', {
  async validate({ targetColony, colony, player }) {
    if (!targetColony || targetColony.playerId !== player.id) throw new GameError('bad_target', 'You can only relocate to your own colonies.');
    if (targetColony.id === colony.id) throw new GameError('bad_target', 'Pick a different colony.');
  },
  async arrive(q, m, at) {
    let c = await lockColony(q, m.targetColonyId!);
    if (c.playerId !== m.playerId) return { home: true }; // colony changed hands: turn back
    c = advance(c, at);
    c.units = addCounts(c.units, m.units);
    c.resources = add(c.resources, m.cargo);
    await saveColony(q, c);
    await addReport(q, m.worldId, m.playerId, 'relocate', `Units arrived at ${c.name}`, { colony: c.name, units: m.units, cargo: m.cargo }, at);
    m.result = { delivered: m.cargo, units: m.units };
    m.units = {};
    m.cargo = res();
    return { home: false };
  },
});

// Hold Position (docs/23-supercolonies.md): soldiers stay at a supercolony member's colony and fight in its battles until recalled.
defineMission('hold', {
  async validate({ q, targetColony, player, units }) {
    if (!targetColony || targetColony.npc) throw new GameError('bad_target', 'There is no allied colony there.');
    if (targetColony.playerId === player.id) throw new GameError('bad_target', 'Your own colonies defend themselves. Use Relocate to move units there.');
    if (!(await areAllies(q, player.id, targetColony.playerId))) throw new GameError('not_ally', DIPLOMACY_MESSAGES.hold_needs_ally);
    if (!presentUnits(units).some((u) => CASTES[u].attack > 0)) throw new GameError('no_fighters', 'Send at least one unit that can fight.');
  },
  async arrive(q, m, at) {
    if (!m.targetColonyId) return { home: true };
    const c = await getColony(q, m.targetColonyId);
    const sender = await getPlayer(q, m.playerId);
    if (!(await areAllies(q, m.playerId, c.playerId))) {
      m.result = { turnedBack: true };
      await addReport(q, m.worldId, m.playerId, 'hold', `Your soldiers turned back from ${c.name}: you no longer share a scent`, { colony: c.name, target: m.target, turnedBack: true }, at);
      return { home: true };
    }
    m.result = { holding: true };
    await addReport(q, m.worldId, m.playerId, 'hold', `Your soldiers are holding position at ${c.name}`, { colony: c.name, target: m.target, units: m.units }, at);
    await addReport(q, m.worldId, c.playerId, 'hold', `${sender.username}'s soldiers arrived to defend ${c.name}`, { colony: c.name, from: sender.username, units: m.units }, at);
    return { home: true, stay: true };
  },
});

defineMission('scout', {
  async validate({ q, targetColony, player, units, target, meet }) {
    // only Scouts may go: checked from MISSION_TYPES before this runs
    if (target.spot === WILDS_SPOT) return; // surveying the wilds is always allowed
    if (!targetColony) throw new GameError('bad_target', 'There is no colony there to scout.');
    if (defendsPlace(targetColony, player.id)) {
      // a raid or a swarm is coming: scouts go out to meet it (docs/20-swarms.md § Scouting an incoming raid)
      const party = await incomingParty(q, targetColony.id, player.id, meet);
      if (party) return { result: { meet: party.id } };
      if (meet != null) throw new GameError('bad_target', 'That raid has already landed or turned back.');
      if (!targetColony.npc) throw new GameError('bad_target', "You don't need to scout your own colony. When a raid or an army ant swarm is coming, Scouts sent here go out to meet it.");
    }
  },
  async arrive(q, m, at) {
    if (m.target.spot === WILDS_SPOT) return surveyWilds(q, m, at);
    if (!m.targetColonyId) return { home: true };
    const found = await getColony(q, m.targetColonyId);
    // out to meet a raid or swarm (older missions sent at your own colony carry no id: they meet the next one)
    const meet = (m.result as { meet?: number } | null)?.meet;
    if (meet != null || (!found.npc && found.playerId === m.playerId)) return scoutIncoming(q, m, found, meet ?? undefined, at);
    const target = found.npc ? await syncNest(q, await lockColony(q, found.id), at) : advance(found, at);
    const attacker = await getPlayer(q, m.playerId);
    // at an aphid herd or a windfall, the ants holding it (if any) are the ones who might spot the scouts (docs/24-npcs.md)
    const herd = herdOf(target);
    const held = heldOf(target);
    const defender = await getPlayer(q, held?.tender ? held.tender.playerId : target.playerId);
    const windfall = held?.kind === 'windfall' ? held : null;
    const scouts = lvl(m.units, 'scout');
    const yours = scoutLevel(attacker.research);
    const theirs = scoutLevel(defender.research);
    const detail = scoutDetail(yours, theirs, scouts);
    const homeUnits = Object.values(target.units).reduce((a, b) => a + (b ?? 0), 0);
    // a truce or a shared scent: the hosts know who's looking and let them be (docs/23-supercolonies.md)
    const pact = defender.isNpc ? null : (await relationOf(q, defender.id, attacker.id, at))?.relation ?? null;
    const chance = blocksRaids(pact) ? 0 : scoutDetectionChance(homeUnits, scouts, yours, theirs, researchSum(attacker.research, 'scoutStealth'));
    const caught = chance > 0 && createRng(randomSeed())() < chance;

    const nest = nestStateOf(target);
    const data: ColonyScoutReport = {
      colony: target.name,
      owner: windfall
        ? windfall.tender ? `Held by ${defender.username}` : presentUnits(target.units).length > 0 ? 'Guarded by wild ants' : 'Nobody holds it'
        : herd ? (herd.tender ? `Tended by ${defender.username}` : 'Untended') : nest ? SPECIES[nest.species].name : defender.username,
      ...(nest ? { wild: { species: nest.species, kind: speciesKind(nest.species), level: nest.level, style: SPECIES[nest.species].style } } : {}),
      ...(herd ? { herd: { level: herd.level, nectarPerHour: herdNectarPerHour(herd.level), storeCap: herdStoreCap(herd.level), tended: !!herd.tender, tenderName: herd.tender ? defender.username : null, style: HERDS.style } } : {}),
      coords: target ? { region: target.region, patch: target.patch, spot: target.spot } : m.target,
      detail,
      detectionChance: chance,
      caught,
      ...(pact ? { pact } : {}),
      resources: target.resources,
      protectedEach: protectedAmount(target.chambers, defender.research),
    };
    // Scouts outrun soldiers: if our own raid on this colony hasn't landed yet, say so, or the report reads as "the raid did nothing"
    const raid = await q.query(
      "SELECT min(arrive_at) AS at FROM missions WHERE player_id = $1 AND type = 'raid' AND target_colony_id = $2 AND status = 'outbound' AND arrive_at > $3",
      [m.playerId, target.id, at],
    );
    if (raid.rows[0]?.at) data.raidArrivesAt = Number(raid.rows[0].at);
    if (nest) data.regrowMs = (regrowHours(nest.species) * 3600_000) / cachedWorldSpeed();
    if (detail !== 'resources') {
      data.units = target.units;
      // allied soldiers holding position fight too, so scouts count them
      const garrison = await garrisonUnits(q, target.id);
      if (presentUnits(garrison).length > 0) data.garrison = garrison;
    }
    if (detail === 'defenses' || detail === 'full') data.defenses = target.defenses;
    if (detail === 'full') {
      data.chambers = target.chambers;
      data.research = defender.research;
    }
    m.result = { reportDetail: detail, caught };
    // A scout report turns the scent into a known colony; the target now recognizes the scouts' scent (one way).
    await discover(q, m.playerId, target.id, 'scouted', at);
    await smelledBy(q, defender.id, m.originColonyId, 'scouted_you', at);
    await addReport(q, m.worldId, m.playerId, 'scout', `Scout report: ${target.name} (${coordsKey(m.target)})`, data, at);
    await bump(q, m.playerId, 'scouted');
    if (!defender.isNpc) await addReport(
      q, m.worldId, defender.id, 'scouted',
      pact ? `${attacker.username}'s scouts visited ${target.name}`
        : caught ? `Your colony killed ${scouts} enemy ${scouts === 1 ? 'scout' : 'scouts'}` : `Enemy scouts spotted near ${target.name}`,
      { colony: target.name, from: attacker.username, origin: m.origin, scouts, caught, ...(pact ? { pact } : {}) },
      at,
    );
    if (caught) {
      m.units = {};
      await refreshPointsAfterCommit(q, m.playerId);
      return { home: false };
    }
    return { home: true };
  },
});

const WILDS_TEXT = [
  'Tall grass, dead leaves and the smell of rain. Plenty of hiding places for food, and for things that eat ants.',
  'A tangle of roots and fallen seeds. Your scouts marked a few promising trails.',
  'Damp soil under a flat stone. Beetles live here, and something with too many legs.',
  'Sun-baked ground with the odd crumb. The scouts came back thirsty but hopeful.',
];

/** Scouts can survey the wilds of any patch: forage odds, what lives in the patch, corpses lying around. */
async function surveyWilds(q: Tx, m: Mission, at: number): Promise<ArrivalOutcome> {
  const player = await getPlayer(q, m.playerId);
  const luck = forageLuck(player.research);
  const { region, patch } = m.target;
  const cols = await q.query(
    `SELECT p.id, p.points_total, p.protected_until, p.last_active
       FROM colonies c JOIN players p ON p.id = c.player_id
      WHERE c.world_id = $1 AND c.region = $2 AND c.patch = $3`,
    [m.worldId, region, patch],
  );
  const others = cols.rows.filter((r: any) => r.id !== m.playerId);
  const inactive = others.filter((r: any) => isInactive({ points: r.points_total, protectedUntil: r.protected_until, lastActive: r.last_active }, at)).length;
  const corpses = (await q.query('SELECT protein, created_at, rot_delay_hours FROM corpse_fields WHERE world_id = $1 AND region = $2 AND patch = $3', [m.worldId, region, patch])).rows
    .reduce((sum: number, r: any) => sum + corpseFieldAmount(r.protein, r.created_at, at, Number(r.rot_delay_hours)), 0);
  const rng = createRng(randomSeed());
  const data: WildsScoutReport = {
    wilds: true,
    coords: m.target,
    text: WILDS_TEXT[Math.floor(rng() * WILDS_TEXT.length)],
    odds: forageOddsSummary(luck),
    findCap: forageFindCap(player.points.total, luck),
    colonies: others.length,
    inactive,
    corpses: Math.floor(corpses),
  };
  m.result = { wilds: true };
  await addReport(q, m.worldId, m.playerId, 'scout', `Scout report: the wilds (${coordsKey(m.target)})`, data, at);
  await bump(q, m.playerId, 'scouted');
  return { home: true };
}

export const UNIT_NAME = (id: string) => CASTES[id as CasteId]?.name ?? id;
