import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CASTES,
  MVP_CASTES,
  RESOURCE_IDS,
  WILDS_SPOT,
  WORLD,
  DISCOVERY_MESSAGES,
  HERDS,
  DIPLOMACY_MESSAGES,
  raidBlockMessage,
  distance,
  forageFindCap,
  partyForageLuck,
  maxColonies,
  colonyCapMessage,
  groupCargo,
  groupSpeed,
  lvl,
  missionFuel,
  fuelCutPct,
  windfallDeliverEveryHours,
  windfallLoadCutPct,
  herdBonusPct,
  missionSlotUsage,
  missionTimes,
  missionUnitProblem,
  missionUnitsAllowed,
  noSlotsMessage,
  MISSION_SPEED,
  RETREAT_PCTS,
  MISSION_TYPES,
  presentUnits,
  speedForReturnIn,
  travelSeconds,
  validCoords,
  TRADE,
  TRADE_MESSAGES,
  tradeDelivery,
  tradeKindFor,
  tradeTrailMs,
  tradeEveryMs,
  JOINT_RAID,
  JOINT_MESSAGES,
  jointLeadOptionMs,
  minRaidPlayers,
  type BattleReportData,
  type CasteId,
  type Resources,
  type Coords,
  type UnitCounts,
} from '@hormigas/shared';
import { api } from '../api';
import { useGame } from '../game';
import { fmtClock, fmtCoords, fmtDuration, fmtFull, fmtHours, fmtNum } from '../format';
import { RESOURCE_LABEL, TRADE_HOST_SHARE } from '../text';
import { Empty, Panel, ResDot } from '../components/ui';
import { ENABLED_MISSIONS, MISSION_HELP, MISSION_LABEL, type MissionType } from '../nav';
import { BattlePreview } from '../components/BattlePreview';
import { ForageOdds } from '../components/ForageOdds';
import { SwarmScoutOdds, scoutable } from '../components/SwarmIntel';
import { ScoutRisk } from '../components/ScoutRisk';
import { PatchView, isScent, usePatchMode, type PartyFocus, type Spot } from '../components/Patch';
import { UnderWay, type FocusParty } from '../components/UnderWay';
import { sameSpot, useBoard, type JointRaidView } from '../board';
import { ResLine } from './Reports';

export interface MissionDraft {
  type?: MissionType;
  target?: Coords;
  /** a patch to show (defaults to the target's patch, then your own) */
  view?: { region: number; patch: number };
  /** a battle report's data to replay on the 3D patch */
  replay?: BattleReportData;
  /** scouts: the incoming raid or swarm to go out and meet */
  meet?: number;
}

/** What's at the target spot, as this player knows it (scent or known colony), for the form's summary and checks. */
function useTargetSpot(target: Coords, valid: boolean): Spot | null | undefined {
  const { state } = useGame();
  const [spot, setSpot] = useState<Spot | null | undefined>(undefined);
  useEffect(() => {
    if (!valid) return setSpot(null);
    let live = true;
    api
      .get<{ spots: Spot[] }>(`/api/map?region=${target.region}&patch=${target.patch}`)
      .then((r) => live && setSpot(r.spots.find((x) => x.spot === target.spot) ?? null))
      .catch(() => live && setSpot(null));
    return () => {
      live = false;
    };
  }, [target.region, target.patch, target.spot, valid, state?.serverNow]);
  return spot;
}

/** "Fire Ant Mound", "Ant scent", "The wilds", "Spot 6 (empty)" */
function targetName(spot: Spot | null | undefined, at: Coords, home: Coords): string {
  if (at.spot === WILDS_SPOT) return at.region === home.region && at.patch === home.patch ? 'The wilds of your patch' : 'The wilds';
  if (spot === undefined) return '…';
  if (!spot?.colony) return `Spot ${at.spot} (empty)`;
  return spot.colony.name;
}

/** Wide enough for the left nav (styles.css, 900px): the patch fills the screen and the cards float over it. */
const WIDE = '(min-width: 900px)';
function useWide() {
  const [wide, setWide] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(WIDE).matches);
  useEffect(() => {
    const m = matchMedia(WIDE);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}

/**
 * The Missions screen. On a computer with the 3D patch it's the war room (docs/11-world.md): the patch or the
 * Garden fills the screen; where you are floats top left, everything under way and the picked spot down the
 * right, and picking an action on a spot opens the Deploy card. Otherwise the patch, the form and the list stack.
 */
export function Missions({ draft, go }: { draft?: MissionDraft; go?: (screen: string) => void }) {
  const { colony, state } = useGame();
  const [type, setType] = useState<MissionType>(draft?.type && ENABLED_MISSIONS.includes(draft.type) ? draft.type : 'transport');
  const [target, setTarget] = useState<Coords>(draft?.target ?? colony?.coords ?? { region: 1, patch: 1, spot: 1 });
  const [meet, setMeet] = useState<number | undefined>(draft?.meet);
  const [deploy, setDeploy] = useState(!!draft?.type);
  const [focus, setFocus] = useState<PartyFocus | null>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const wide = useWide();
  const pm = usePatchMode(draft?.replay);
  const staged = wide && pm.show3d;

  useEffect(() => {
    if (draft?.type && ENABLED_MISSIONS.includes(draft.type)) {
      setType(draft.type);
      setDeploy(true);
    }
    if (draft?.target) setTarget(draft.target);
    setMeet(draft?.meet);
  }, [draft]);

  if (!colony || !state) return null;
  function pick(t: MissionType, at: Coords) {
    setType(t);
    setTarget(at);
    setDeploy(true);
    if (!staged) formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const onFocus: FocusParty = (key, at, alsoAt) => setFocus((f) => ({ key, at, alsoAt, n: (f?.n ?? 0) + 1 }));
  const start = draft?.view ?? (draft?.target ? { region: draft.target.region, patch: draft.target.patch } : undefined);
  const form = (
    <SendMission
      type={type}
      setType={setType}
      target={target}
      setTarget={setTarget}
      meet={meet}
      onClose={staged ? () => setDeploy(false) : undefined}
      onSent={staged ? () => setDeploy(false) : undefined}
    />
  );
  const underWay = (
    <Panel title="Under way">
      <UnderWay onFocus={onFocus} go={go} />
    </Panel>
  );

  if (staged)
    return (
      <PatchView
        start={start}
        selected={target}
        onAct={pick}
        replay={draft?.replay}
        go={go}
        pm={pm}
        stage={{ side: underWay, deploy: deploy ? <div className="deploy">{form}</div> : null, focus, order: deploy ? { from: colony.coords, to: target, label: MISSION_LABEL[type] } : null, onDeploy: () => setDeploy(true), inset: { left: deploy ? 450 : 16, right: 200, top: 80, bottom: 40 } }}
      />
    );
  return (
    <div className="stack">
      <Panel title="Missions">
        <PatchView start={start} selected={target} onAct={pick} replay={draft?.replay} go={go} pm={pm} />
      </Panel>
      <div ref={formRef} className="scroll-anchor" />
      {form}
      {underWay}
    </div>
  );
}

/**
 * The Speed dial (slider + "Back no earlier than") is hidden since fuel stopped depending on speed
 * (Decision Log 2026-11-05): every mission goes full speed. The server still accepts speedPct, so
 * setting this to true brings the dial back as it was.
 */
const SHOW_SPEED_DIAL = false;

/**
 * The mission form: type, target, units, cargo, speed, fall-back, and Send. In the war room it's the Deploy card
 * that opens over the patch when you pick an action on a spot (`onClose` set); on phones it sits under the patch.
 */
export function SendMission({ type, setType, target, setTarget, meet, onClose, onSent }: {
  type: MissionType;
  setType: (t: MissionType) => void;
  target: Coords;
  setTarget: (c: Coords) => void;
  /** scouts: the incoming raid or swarm the player chose to meet (else the next one to land here) */
  meet?: number;
  onClose?: () => void;
  onSent?: () => void;
}) {
  const { colony, state, act, now, selectColony } = useGame();
  const [units, setUnits] = useState<Record<string, string>>({});
  const [cargo, setCargo] = useState<Record<string, string>>({});
  const [speedPct, setSpeedPct] = useState(100);
  const [retreatPct, setRetreatPct] = useState(0);
  // joint raids (docs/23-supercolonies.md § Joint raids): raid alone, open one (landing in `lead` hours), or join one by id
  const [jointPick, setJointPick] = useState<'solo' | 'open' | number | null>(null);
  const [lead, setLead] = useState<number>(JOINT_RAID.leadOptions[1] ?? JOINT_RAID.leadOptions[0]);
  const [returnBy, setReturnBy] = useState('');
  const [manual, setManual] = useState(false);
  const chosen: UnitCounts = useMemo(() => {
    const u: UnitCounts = {};
    for (const [k, v] of Object.entries(units)) {
      const n = Math.floor(Number(v) || 0);
      if (n > 0) u[k as CasteId] = n;
    }
    return u;
  }, [units]);

  const targetSpot = useTargetSpot(target, validCoords(target, true, true));
  const inSupercolony = !!state?.player.supercolony;
  const { board } = useBoard(type === 'raid' && inSupercolony);
  // a new target starts from that target's default choice
  useEffect(() => setJointPick(null), [target.region, target.patch, target.spot]);

  if (!colony || !state) return null;
  const research = state.player.research;
  // the mission's fixed rules, the same table the server checks (shared/src/missions.ts)
  const rules = MISSION_TYPES[type];
  const allowed = (missionUnitsAllowed(type) ?? MVP_CASTES).filter((id) => lvl(colony.units, id) > 0 || chosen[id]);
  const cargoAllowed = rules.allowsCargo;
  const cargoAmounts = Object.fromEntries(RESOURCE_IDS.map((r) => [r, cargoAllowed ? Math.floor(Number(cargo[r]) || 0) : 0])) as Record<'foliage' | 'protein' | 'nectar', number>;
  const cargoTotal = cargoAmounts.foliage + cargoAmounts.protein + cargoAmounts.nectar;
  const capacity = groupCargo(chosen, { corpses: type === 'haul' });
  const wildsOk = rules.allowsWilds;
  // wild sites (spots 14+) hold aphid herds, termite mounds and spider dens (docs/24-npcs.md)
  const valid = validCoords(target, wildsOk, rules.allowsSites);
  const dist = valid ? distance(colony.coords, target) : 0;
  const speed = groupSpeed(chosen, research);
  const oneWay = speed > 0 && valid ? travelSeconds(dist, speed, speedPct, state.world.speed) : 0;
  // Social Stomach burns less (docs/09-missions.md § Fuel); the line below says by how much
  const fuel = speed > 0 && valid ? missionFuel(chosen, dist, research) : 0;
  const fuelCut = fuelCutPct(research);
  const pool = rules.slot;
  const missions = state.missions ?? [];
  const { used, max } = missionSlotUsage(missions, pool, research, colony.id);

  // Scouts sent at a place of yours that a raid or swarm is heading for go out to meet it (docs/20-swarms.md § Scouting an incoming raid)
  const ownTarget = valid ? state.colonies.find((c) => c.coords.region === target.region && c.coords.patch === target.patch && c.coords.spot === target.spot) : undefined;
  const atTarget = (c?: Coords) => !!c && c.region === target.region && c.patch === target.patch && c.spot === target.spot;
  const meetable = (state.incoming ?? [])
    .filter((i) => scoutable(i) && (i.herd ? atTarget(i.herd) : !!ownTarget && i.targetColonyId === ownTarget.id))
    .sort((a, b) => a.arriveAt - b.arriveAt);
  const meetAt = type === 'scout' ? meetable.find((i) => i.id === meet) ?? meetable[0] : undefined;
  const scoutingSwarm = !!meetAt;
  const meetName = meetAt ? (meetAt.type === 'swarm' ? 'Army ant swarm' : `${meetAt.type === 'claim' && meetAt.wild ? 'Wild ants' : 'Raid'} from ${meetAt.from}`) : '';
  const toName = targetName(targetSpot, target, colony.coords);

  const problems: string[] = [];
  if (!valid) problems.push(wildsOk ? 'Pick a real patch.' : `Pick a real colony spot (spots 1–${WORLD.spotsPerPatch}).`);
  if (rules.target === 'wilds' && valid && target.spot !== WILDS_SPOT) problems.push(`Foragers go to the wilds (spot ${WILDS_SPOT}).`);
  const unscouted = isScent(targetSpot?.colony);
  if (unscouted && type === 'raid') problems.push(DISCOVERY_MESSAGES.raid_needs_scout);
  if (unscouted && type === 'transport') problems.push(DISCOVERY_MESSAGES.send_needs_scout);
  const herd = targetSpot?.colony?.herd;
  if (type === 'tend') {
    if (unscouted) problems.push(DISCOVERY_MESSAGES.tend_needs_scout);
    else if (targetSpot !== undefined && !herd) problems.push('Only aphid herds can be tended. Tap a herd on the patch above.');
    else if (herd?.tended && !herd.yours) problems.push(`${herd.tenderName}'s ants tend this herd. Raid it to drive them off first.`);
  }
  const windfall = targetSpot?.colony?.windfall;
  // wild nests, herds and windfalls: no player's ground to dig into
  const npcSite = !!(targetSpot?.colony?.wild || herd || windfall);
  if (type === 'claim' && targetSpot !== undefined && !windfall) problems.push('Only windfalls can be claimed. Tap a windfall in the wilds on the patch above.');
  if (type === 'raid' && windfall?.yours) problems.push('Your own ants hold it.');
  if (type === 'raid' && windfall && !windfall.held && !windfall.guarded) problems.push('Nobody holds it, so there is no one to fight. Send ants to claim it instead.');
  if (type === 'raid' && herd && !herd.tended) problems.push('Nobody tends this herd, so there is no one to fight. Send ants to tend it instead.');
  if (type === 'raid' && herd?.yours) problems.push('Your own ants tend this herd.');
  const rel = targetSpot?.colony?.relation;
  if (type === 'raid' && rel) problems.push(raidBlockMessage({ relation: rel, until: targetSpot?.colony?.relationUntil ?? undefined }));
  if (type === 'hold' && targetSpot !== undefined && rel !== 'ally') problems.push(DIPLOMACY_MESSAGES.hold_needs_ally);
  // trade trails go to your colonies, or to a player you have a truce or a shared scent with (docs/23-supercolonies.md)
  if (type === 'trade' && targetSpot !== undefined) {
    const there = targetSpot?.colony;
    if (!there || there.wild || herd || windfall) problems.push('Trade trails go to colonies: yours, or a player’s.');
    else if (unscouted) problems.push(DISCOVERY_MESSAGES.send_needs_scout);
    else if (!there.mine && !tradeKindFor(false, rel)) problems.push(rel ? TRADE_MESSAGES.pact_ending : TRADE_MESSAGES.needs_pact);
  }
  if (presentUnits(chosen).length === 0) problems.push('Choose units to send.');
  const unitProblem = missionUnitProblem(type, chosen);
  if (unitProblem && presentUnits(chosen).length > 0) problems.push(unitProblem.short);
  for (const [k, n] of Object.entries(chosen)) if (n! > lvl(colony.units, k as CasteId)) problems.push(`Only ${lvl(colony.units, k as CasteId)} ${CASTES[k as CasteId].name} at home.`);
  if (cargoTotal > capacity) problems.push(`Cargo is over capacity (${fmtFull(capacity)}).`);
  if (cargoAmounts.nectar + fuel > colony.resources.nectar) problems.push(`Not enough Nectar: needs ${fmtFull(fuel)} for the trip${cargoAmounts.nectar ? ' plus cargo' : ''}.`);
  for (const r of ['foliage', 'protein'] as const) if (cargoAmounts[r] > colony.resources[r]) problems.push(`Not enough ${RESOURCE_LABEL[r]} to load.`);
  if (used >= max) problems.push(noSlotsMessage(pool, max));
  if (type === 'scout' && ownTarget && !meetAt) problems.push("You don't need to scout your own colony. When a raid or an army ant swarm is coming, Scouts sent here go out to meet it.");
  // hauling at home is fine: a fight at your own nest leaves corpses on your own doorstep
  else if (!scoutingSwarm && type !== 'haul' && valid && target.region === colony.coords.region && target.patch === colony.coords.patch && target.spot === colony.coords.spot) problems.push("That's this colony.");
  if (type === 'colonize') {
    const flying = missions.filter((m) => m.type === 'colonize' && m.status === 'outbound').length;
    const cap = maxColonies(research);
    if (state.colonies.length + flying >= cap) problems.push(colonyCapMessage(cap));
  }

  const stays = rules.oneWay;
  const homeAnts = Object.values(colony.units).reduce((a, b) => a + (b ?? 0), 0);
  // sending to another of your colonies: offer to send the other way round
  const swapWith = state.colonies.find((c) => c.id !== colony.id && c.coords.region === target.region && c.coords.patch === target.patch && c.coords.spot === target.spot);
  // joint raids go to wild nests, termite mounds and spider dens; dens only fight them
  const wildTarget = type === 'raid' && !!targetSpot?.colony?.wild && !targetSpot?.colony?.herd && !targetSpot?.colony?.windfall ? targetSpot.colony.wild : null;
  const playersNeeded = wildTarget ? minRaidPlayers(wildTarget.species as any, wildTarget.level) : 1;
  const openHere: JointRaidView | undefined = wildTarget ? board?.jointRaids.find((j) => sameSpot(j.target, target)) : undefined;
  const pick = !wildTarget ? 'solo' : jointPick ?? (openHere && !openHere.mine ? openHere.id : playersNeeded > 1 && inSupercolony ? 'open' : 'solo');
  const joining = typeof pick === 'number' ? board?.jointRaids.find((j) => j.id === pick) : undefined;
  const joint = pick === 'open' ? { open: lead } : joining ? { id: joining.id } : undefined;
  if (wildTarget && pick === 'solo' && playersNeeded > 1) problems.push(JOINT_MESSAGES.solo_den(playersNeeded));
  if (pick === 'open' && openHere) problems.push(JOINT_MESSAGES.open_here);
  if (pick === 'open' && oneWay * 1000 > jointLeadOptionMs(lead, state.world.speed))
    problems.push(JOINT_MESSAGES.too_far(fmtDuration(oneWay * 1000 - jointLeadOptionMs(lead, state.world.speed))) + ' Or pick a later landing time.');
  if (joining && now + oneWay * 1000 > joining.landAt) problems.push(JOINT_MESSAGES.too_far(fmtDuration(now + oneWay * 1000 - joining.landAt)));
  if (joining?.mine) problems.push(JOINT_MESSAGES.one_army);
  const landAt = pick === 'open' ? now + jointLeadOptionMs(lead, state.world.speed) : joining?.landAt;
  const plain = oneWay ? missionTimes(type, now, oneWay) : null;
  // a joint raid's army lands with the others, and walks home in its own time
  const times = plain && landAt ? { ...plain, arriveAt: landAt, returnAt: landAt + oneWay * 1000 } : plain;

  function applyReturnBy(value: string) {
    setReturnBy(value);
    if (!value || speed <= 0 || !valid) return;
    const [h, m] = value.split(':').map(Number);
    const d = new Date(now);
    d.setHours(h, m, 0, 0);
    let wanted = d.getTime() - now;
    if (wanted <= 0) wanted += 86400_000;
    setSpeedPct(speedForReturnIn(wanted / 1000, dist, speed, state!.world.speed));
  }

  function fillCargo() {
    let left = capacity;
    const out: Record<string, string> = {};
    // fill rarest first so nectar for fuel stays available
    for (const r of ['foliage', 'protein', 'nectar'] as const) {
      const avail = Math.floor(r === 'nectar' ? colony!.resources.nectar - fuel : colony!.resources[r]);
      const take = Math.max(0, Math.min(left, avail));
      out[r] = take ? String(take) : '';
      left -= take;
    }
    setCargo(out);
  }

  async function send() {
    const ok = await act(
      () => api.post('/api/missions', { colonyId: colony!.id, type, target, units: chosen, cargo: cargoAllowed ? cargoAmounts : undefined, speedPct, ...(type === 'raid' ? { retreatPct } : {}), ...(joint ? { joint } : {}), ...(meetAt ? { meet: meetAt.id } : {}) }),
      joint ? (joint.open != null ? 'Joint raid opened: your supercolony can join from the members’ board.' : 'Your army joined the joint raid.') : `${MISSION_LABEL[type]} mission sent.`,
    );
    if (ok) {
      setUnits({});
      setCargo({});
      setReturnBy('');
      onSent?.();
    }
  }

  return (
      <Panel
        title={`${MISSION_LABEL[type]}: ${colony.name} → ${scoutingSwarm ? meetName : toName}`}
        actions={
          <>
            <span className="muted small">{used}/{max} {pool === 'forage' ? 'forage parties' : pool === 'trade' ? 'trade trails from here' : 'slots'} in use</span>
            {onClose && (
              <button className="btn ghost small" onClick={onClose} aria-label="Close the deploy card">
                ✕
              </button>
            )}
          </>
        }
      >
        {/* the order, read like one: who sends, and where to (Marz, 30 Oct 2026) */}
        <div className="route" role="group" aria-label="Who goes where">
          <div className="route-row">
            <span className="route-k">From</span>
            {state.colonies.length > 1 ? (
              <select className="route-from" value={colony.id} onChange={(e) => selectColony(Number(e.target.value))} aria-label="Send from which colony" title="Switches the colony you're playing as">
                {state.colonies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({fmtCoords(c.coords)})
                  </option>
                ))}
              </select>
            ) : (
              <strong>{colony.name}</strong>
            )}
            <span className="muted small route-note">{fmtFull(homeAnts)} ants home</span>
          </div>
          {swapWith && (
            <button className="btn ghost small route-swap" onClick={() => (setTarget(colony.coords), selectColony(swapWith.id))} title={`Send from ${swapWith.name} to ${colony.name} instead`} aria-label="Swap From and To">
              ⇅ Swap
            </button>
          )}
          <div className="route-row">
            <span className="route-k">To</span>
            {state.colonies.length > 1 ? (
              // pick one of your own colonies as the destination; a spot tapped on the patch shows as the first choice
              <select
                className="route-from"
                value={ownTarget ? String(ownTarget.id) : ''}
                onChange={(e) => {
                  const to = state.colonies.find((c) => c.id === Number(e.target.value));
                  if (to) setTarget(to.coords);
                }}
                aria-label="Send to which of your colonies"
              >
                {!ownTarget && <option value="">{toName}</option>}
                {state.colonies
                  .filter((c) => c.id !== colony.id || c.id === ownTarget?.id || type === 'haul')
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {scoutingSwarm && c.id === ownTarget?.id ? `${meetName} → ${c.name}` : c.name} ({fmtCoords(c.coords)})
                    </option>
                  ))}
              </select>
            ) : (
              <strong>{scoutingSwarm ? `${meetName} → ${ownTarget?.name ?? toName}` : toName}</strong>
            )}
            {!(ownTarget && state.colonies.length > 1) && <span className="muted small">{valid ? fmtCoords(target) : 'not a place'}</span>}
            {unscouted && <span className="scent-tag">Not scouted</span>}
            <button className="btn ghost small route-edit" aria-expanded={manual} onClick={() => setManual(!manual)}>
              {manual ? 'Done' : 'Enter coordinates'}
            </button>
          </div>
          {manual && (
            <div className="coords-input">
              {(['region', 'patch', 'spot'] as const).map((k) => (
                <label key={k}>
                  {k[0].toUpperCase() + k.slice(1)}
                  <input type="number" min={1} value={target[k]} onChange={(e) => setTarget({ ...target, [k]: Math.floor(Number(e.target.value)) || 1 })} />
                </label>
              ))}
              {wildsOk && target.spot !== WILDS_SPOT && (
                <button className="btn ghost small" onClick={() => setTarget({ ...colony.coords, spot: WILDS_SPOT })}>
                  My patch's wilds
                </button>
              )}
            </div>
          )}
          <p className="muted small route-hint">Tap a spot on the patch{onClose ? '' : ' above'} to change where they go{state.colonies.length > 1 ? ', or pick one of your colonies' : ''}.</p>
        </div>

        <div className="seg" role="radiogroup" aria-label="Mission type">
          {ENABLED_MISSIONS.filter((t) => t !== 'hold' || state.player.supercolony || type === 'hold').map((t) => (
            <button
              key={t}
              role="radio"
              aria-checked={type === t}
              className={type === t ? 'on' : ''}
              onClick={() => {
                setType(t);
                if (MISSION_TYPES[t].target === 'wilds' && target.spot !== WILDS_SPOT) setTarget({ ...colony.coords, spot: WILDS_SPOT });
                if (!MISSION_TYPES[t].allowsWilds && target.spot === WILDS_SPOT) setTarget({ ...target, spot: 1 });
              }}
            >
              {MISSION_LABEL[t]}
            </button>
          ))}
        </div>
        <p className="muted small">{MISSION_HELP[type]}</p>
        {/* a scouted wild nest, mound or den: its field-guide line, what it's strong and weak against (docs/data/npc.json style) */}
        {type === 'raid' && targetSpot?.colony?.wild?.style && <p className="small counter-hint">{targetSpot.colony.wild.style}</p>}

        <div className="target-notes">
          {type === 'haul' && (targetSpot?.corpses ?? 0) > 0 && targetSpot?.corpsesRotAt != null && (
            <p className="muted small">
              {fmtFull(targetSpot.corpses)} Protein lies here.{' '}
              {targetSpot.corpsesRotAt > now ? `It starts to rot in ${fmtDuration(targetSpot.corpsesRotAt - now)}` : 'It is rotting away'}
              {targetSpot.corpsesRotDelayHours ? `, ${targetSpot.corpsesRotDelayHours} hours later than usual (Necrophoresis)` : ''}.
            </p>
          )}
          {type === 'scout' && target.spot === WILDS_SPOT && (
            <p className="muted small">Scouts will survey the wilds: what foragers can expect there, who lives in the patch, and any corpses lying around.</p>
          )}
          {type === 'tend' && herd && (
            <p className="muted small">
              This herd makes {fmtFull(herd.nectarPerHour)} Nectar an hour while tended, carried home every {HERDS.deliverEveryHours} hours
              {herdBonusPct(research) > 0 ? <>, and your Aphid Husbandry adds {herdBonusPct(research)}% to each delivery</> : null}. Tenders stay
              until you call them home from the herd's card. Anyone can raid them to take the herd, so soldiers make good tenders.
            </p>
          )}
          {type === 'claim' && windfall && (
            <p className="muted small">
              {windfall.yours
                ? 'Your ants already hold it: these join them.'
                : windfall.held
                ? `${windfall.holderName}'s ants hold it. Yours fight them when they arrive; win, and they take it over.`
                : windfall.guarded
                ? 'Wild ants got there first. Yours fight them when they arrive; win, and they take it over.'
                : 'Nobody holds it yet. The first ants to arrive take it, and anyone can fight them for it.'}{' '}
              Your holders would carry a load home every {fmtHours(windfallDeliverEveryHours(research))}
              {windfallLoadCutPct(research) > 0 ? ` (${windfallLoadCutPct(research)}% sooner: Recruitment Trails)` : ''} (as much as they can carry) until it's gone or rots in{' '}
              {fmtDuration(Math.max(0, windfall.endsAt - now))}. Send soldiers to win and keep it, and carriers to haul it.
            </p>
          )}
          {type === 'trade' && (
            <p className="muted small">
              What comes back depends on the ground there: Sunny Meadow and Sandy Soil send Foliage, Rotting Log Protein, Creek Bank Nectar, Grassland a bundle of
              all three. Bigger producers and longer trails pay more, and it never takes anything from them. On a trail to another player both sides gain: they
              get a share in the goods of your ground. Call the caravan home early from Under way.
            </p>
          )}
          {scoutingSwarm && meetAt.scouted && (
            <p className="muted small">Your scouts have already seen this {meetAt.type === 'swarm' ? 'swarm' : 'raid'}: its size and your odds are on its card under Under way. More Scouts won't tell you more.</p>
          )}
          {type === 'scout' && unscouted && (
            <p className="muted small">Scouting turns this scent into a colony you know: its name, owner and what's inside. Then you can raid it.</p>
          )}
        </div>

        {type === 'forage' && (
          <fieldset className="field">
            <legend>What foragers might find</legend>
            {state.player.firstForage && (
              <p className="first-forage small">Your first forage party is sure to come back with food.</p>
            )}
            <ForageOdds luck={partyForageLuck(research, chosen)} />
            <ForageCap capacity={capacity} findCap={forageFindCap(state.player.points.total, partyForageLuck(research, chosen))} />
          </fieldset>
        )}

        <fieldset className="field">
          <legend>Units</legend>
          {allowed.length === 0 ? (
            <Empty>{type === 'scout' ? 'No Scouts at home. Raise some in the Brood Hall.' : 'No units at home. Raise some in the Brood Hall.'}</Empty>
          ) : (
            <ul className="pick">
              {allowed.map((id) => (
                <li key={id}>
                  <span>
                    {CASTES[id].name} <span className="muted small">{fmtFull(lvl(colony.units, id))} home</span>
                  </span>
                  <span className="pick-input">
                    <input inputMode="numeric" placeholder="0" aria-label={`${CASTES[id].name} to send`} value={units[id] ?? ''} onChange={(e) => setUnits({ ...units, [id]: e.target.value.replace(/\D/g, '') })} />
                    <button className="btn ghost small" onClick={() => setUnits({ ...units, [id]: String(lvl(colony.units, id)) })}>
                      All
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </fieldset>

        {cargoAllowed && (
          <fieldset className="field">
            <legend>
              Cargo <span className="muted small">{fmtFull(cargoTotal)} / {fmtFull(capacity)}</span>
            </legend>
            <div className="cargo-input">
              {RESOURCE_IDS.map((r) => (
                <label key={r}>
                  <span><ResDot r={r} /> {RESOURCE_LABEL[r]}</span>
                  <input inputMode="numeric" placeholder="0" value={cargo[r] ?? ''} onChange={(e) => setCargo({ ...cargo, [r]: e.target.value.replace(/\D/g, '') })} />
                </label>
              ))}
              <button className="btn ghost small" disabled={capacity === 0} onClick={fillCargo}>
                Fill
              </button>
            </div>
          </fieldset>
        )}

        {SHOW_SPEED_DIAL && <fieldset className="field">
          <legend>Speed {speedPct}%</legend>
          <div className="speed">
            <input type="range" min={MISSION_SPEED.min} max={MISSION_SPEED.max} step={MISSION_SPEED.step} value={speedPct} onChange={(e) => { setSpeedPct(Number(e.target.value)); setReturnBy(''); }} aria-label="Speed" />
            {!stays && (
              <label className="return-by">
                Back no earlier than
                <input type="time" value={returnBy} onChange={(e) => applyReturnBy(e.target.value)} disabled={speed <= 0 || !valid} />
              </label>
            )}
          </div>
          <p className="muted small">Slower missions arrive later. Use "back no earlier than" to keep your army safely away while you're offline.</p>
        </fieldset>}

        {wildTarget && (
          <JointRaidChoice
            pick={pick}
            setPick={setJointPick}
            lead={lead}
            setLead={setLead}
            openHere={openHere}
            playersNeeded={playersNeeded}
            inSupercolony={inSupercolony}
            kind={wildTarget.kind ?? 'nest'}
          />
        )}

        {type === 'raid' && joining && (
          <p className="muted small">
            {joining.leaderName}'s fall-back order holds for the whole joint army: {joining.retreatPct ? `fall back after ${joining.retreatPct}% losses` : 'fight to the end'}.
          </p>
        )}
        {type === 'raid' && !joining && (
          <fieldset className="field">
            <legend>Fall back</legend>
            <div className="tabs" role="radiogroup" aria-label="Fall back">
              {RETREAT_PCTS.map((p) => (
                <button key={p} role="radio" aria-checked={retreatPct === p} className={retreatPct === p ? 'on' : ''} onClick={() => setRetreatPct(p)}>
                  {p === 0 ? 'Fight to the end' : `After ${p}% losses`}
                </button>
              ))}
            </div>
            <p className="muted small">
              Raiding ants break off when a fight goes badly. Falling back saves the rest of your army, but brings home no loot.
            </p>
          </fieldset>
        )}

        {scoutingSwarm && <SwarmScoutOdds scouts={lvl(chosen, 'scout')} research={research} swarm={meetAt.type === 'swarm'} />}

        {type === 'scout' && !scoutingSwarm && valid && target.spot !== WILDS_SPOT && !ownTarget && (
          <ScoutRisk target={target} scouts={lvl(chosen, 'scout')} colony={targetSpot?.colony} />
        )}

        {type === 'trade' && valid && targetSpot?.colony && !unscouted && <TradePreview target={target} capacity={capacity} />}

        {type === 'raid' && !unscouted && (
          <BattlePreview
            target={target}
            units={chosen}
            retreatPct={joining ? joining.retreatPct : retreatPct}
            npcSite={npcSite}
            alongside={joining ? joining.joined.filter((a) => a.playerId !== state.player.id).map((a) => ({ name: a.username, units: a.units })) : undefined}
            joint={!!joint}
          />
        )}
        {/* claiming a windfall someone holds (or wild ants guard) is a fight under the raid rules (server/src/game/windfalls.ts) */}
        {type === 'claim' && windfall && !windfall.yours && (windfall.held || windfall.guarded) && (
          <BattlePreview target={target} units={chosen} npcSite claim />
        )}
        {type === 'claim' && windfall && !windfall.yours && !windfall.held && !windfall.guarded && (
          <div className="preview">
            <strong>No fight right now</strong>
            <p className="muted small">Nobody holds it, so your ants take it without a battle. If someone gets there first, yours fight them for it.</p>
          </div>
        )}

        <dl className="summary">
          <div><dt>Distance</dt><dd>{valid ? fmtNum(dist) : '—'}</dd></div>
          <div><dt>One way</dt><dd>{oneWay ? fmtDuration(oneWay * 1000) : '—'}</dd></div>
          <div><dt>Arrives</dt><dd>{times ? fmtClock(times.arriveAt) : '—'}</dd></div>
          <div><dt>Back home</dt><dd>{times?.returnAt ? fmtClock(times.returnAt) : type === 'hold' ? 'when recalled' : type === 'trade' && times ? fmtClock(times.arriveAt + tradeTrailMs(state.world.speed, research) + oneWay * 1000) : stays ? 'stays' : '—'}</dd></div>
          <div><dt>Nectar fuel (paid once)</dt><dd className={fuel > colony.resources.nectar ? 'warn' : ''}>{fuel ? fmtFull(fuel) : '—'}{fuel && fuelCut ? <span className="muted small"> (−{fuelCut}% Social Stomach)</span> : null}</dd></div>
          {type !== 'scout' && <div><dt>{type === 'haul' ? 'Corpse capacity' : 'Capacity'}</dt><dd>{fmtFull(capacity)}</dd></div>}
        </dl>
        <p className="muted small">
          Fuel is taken from your Nectar once, when the party leaves, and covers the whole trip; your Nectar per hour doesn't change. It grows with how many
          ants you send (soldiers drink more than workers, scouts hardly any) and how far they go.
        </p>

        {problems.length > 0 && presentUnits(chosen).length > 0 && (
          <ul className="problems">
            {problems.map((p) => <li key={p}>{p}</li>)}
          </ul>
        )}
        <button className="btn primary wide" disabled={problems.length > 0} onClick={send}>
          {pick === 'open' ? 'Open joint raid on' : joining ? 'Join the joint raid on' : `Send ${MISSION_LABEL[type].toLowerCase()} to`} {valid ? fmtCoords(target) : '…'}
        </button>
      </Panel>
  );
}

/** "2 h", "24 min", "1 h 36 min": a landing-time choice, without the seconds */
const leadLabel = (ms: number) => {
  const m = Math.round(ms / 60_000);
  return m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
};

/**
 * Raid alone, open a joint raid, or join one your supercolony has open on this target (docs/23-supercolonies.md
 * § Joint raids). Spider dens only fight joint raids, so "alone" is off there.
 */
function JointRaidChoice({ pick, setPick, lead, setLead, openHere, playersNeeded, inSupercolony, kind }: {
  pick: 'solo' | 'open' | number;
  setPick: (p: 'solo' | 'open' | number) => void;
  lead: number;
  setLead: (h: number) => void;
  openHere?: JointRaidView;
  playersNeeded: number;
  inSupercolony: boolean;
  kind: 'nest' | 'mound' | 'den';
}) {
  const { state, now } = useGame();
  const speed = state!.world.speed;
  const what = kind === 'den' ? 'These spiders' : kind === 'mound' ? 'This mound' : 'This nest';
  if (!inSupercolony)
    return playersNeeded > 1 ? (
      <div className="preview">
        <strong>Only a joint raid can take this</strong>
        <p className="muted small">
          {what} only fight a supercolony's joint raid of at least {playersNeeded} players. Found or join a supercolony in Allies, then open a joint raid
          here together.
        </p>
      </div>
    ) : null;
  const opts: { id: 'solo' | 'open' | number; label: string; off?: boolean }[] = [
    { id: 'solo', label: 'Raid alone', off: playersNeeded > 1 },
    ...(openHere ? [{ id: openHere.id, label: openHere.mine ? 'Your army is in' : `Join ${openHere.leaderName}'s`, off: openHere.mine }] : [{ id: 'open' as const, label: 'Open a joint raid' }]),
  ];
  return (
    <fieldset className="field">
      <legend>Joint raid</legend>
      <div className="tabs" role="radiogroup" aria-label="Joint raid">
        {opts.map((o) => (
          <button key={String(o.id)} role="radio" aria-checked={pick === o.id} className={pick === o.id ? 'on' : ''} disabled={o.off} onClick={() => setPick(o.id)}>
            {o.label}
          </button>
        ))}
      </div>
      {openHere ? (
        <p className="small">
          Lands at <strong>{fmtClock(openHere.landAt)}</strong> (in {fmtDuration(Math.max(0, openHere.landAt - now))}).{' '}
          {openHere.joined.map((a) => `${a.username} (${fmtFull(a.unitCount)} ants)`).join(', ')} {openHere.joined.length === 1 ? 'is' : 'are'} in
          {playersNeeded > 1 ? `; it needs at least ${playersNeeded} players` : ''}.
        </p>
      ) : pick === 'open' ? (
        <>
          <div className="tabs" role="radiogroup" aria-label="Lands in">
            {JOINT_RAID.leadOptions.map((h) => (
              <button key={h} role="radio" aria-checked={lead === h} className={lead === h ? 'on' : ''} onClick={() => setLead(h)}>
                {leadLabel(jointLeadOptionMs(h, speed))}
              </button>
            ))}
          </div>
          <p className="small">Lands at <strong>{fmtClock(now + jointLeadOptionMs(lead, speed))}</strong>.</p>
        </>
      ) : null}
      <p className="muted small">
        Everyone's armies land together and fight as one. Loot is split by each army's worth, and each walks home with its own survivors.
        {playersNeeded > 1 ? ` ${what} only fight a joint raid of at least ${playersNeeded} players; with fewer, it's called off and everyone walks home.` : ''}
        {pick === 'open' ? ' Your supercolony sees it on the members’ board in Allies and can join until it lands.' : ''}
      </p>
    </fieldset>
  );
}

interface TradePreviewData {
  problem?: string;
  kind?: 'own' | 'truce' | 'ally';
  goods?: string;
  potential?: Resources;
  partner?: Resources | null;
  partnerGoods?: string | null;
  everyHours?: number;
  deliveries?: number;
  extraDeliveries?: number;
}

const fmtDays = (d: number) => (Number.isInteger(d) ? `${d} ${d === 1 ? 'day' : 'days'}` : fmtHours(d * 24));

/** What a trail from this colony to the target would bring, per delivery and over the whole trail (server: GET /api/trade/preview). */
function TradePreview({ target, capacity }: { target: Coords; capacity: number }) {
  const { colony, state } = useGame();
  const [p, setP] = useState<TradePreviewData | null>(null);
  useEffect(() => {
    if (!colony) return;
    let live = true;
    api
      .get<TradePreviewData>(`/api/trade/preview?colonyId=${colony.id}&region=${target.region}&patch=${target.patch}&spot=${target.spot}`)
      .then((r) => live && setP(r))
      .catch(() => live && setP(null));
    return () => {
      live = false;
    };
  }, [colony?.id, target.region, target.patch, target.spot, state?.serverNow]);
  if (!p || p.problem || !p.potential) return null;
  const full = p.potential.foliage + p.potential.protein + p.potential.nectar;
  const each = tradeDelivery(p.potential, capacity);
  const got = each.foliage + each.protein + each.nectar;
  const n = p.deliveries ?? TRADE.deliveries;
  // the host's share follows what the caravan really carries
  const host = p.partner && full > 0 ? (Object.fromEntries(Object.entries(p.partner).map(([k, v]) => [k, Math.floor((v * got) / full)])) as unknown as Resources) : null;
  const line = (r: Resources) => <ResLine r={r} hideZero />;
  const every = fmtDuration(tradeEveryMs(state!.world.speed));
  // how many of each carrier it takes to carry a full delivery, so nobody sends more than the trail can fill
  const carriers = TRADE.carriers.map((c) => {
    const k = Math.max(1, Math.ceil(full / CASTES[c].cargo));
    return `${fmtFull(k)} ${k === 1 ? CASTES[c].name : `${CASTES[c].name}s`}`;
  });
  const carriersText = `${carriers.slice(0, -1).join(', ')} or ${carriers[carriers.length - 1]}`;
  return (
    <div className="preview">
      <strong>
        {p.kind === 'own' ? 'Trail between your colonies' : p.kind === 'ally' ? 'Trail with a supercolony mate (best pay)' : 'Trail under your truce'}: {p.goods}
      </strong>
      <p className="small">
        Each delivery brings at most {line(p.potential)}
        {RESOURCE_IDS.filter((r) => p.potential![r] > 0).length > 1 ? ` (${fmtFull(full)} in all)` : ''}, every {every}, {n} times. Carrying all of it takes about {carriersText}.{' '}
        {capacity === 0 ? null : got < full ? (
          <span className="muted">This caravan carries {fmtFull(capacity)}, so each delivery is cut to {line(each)}.</span>
        ) : (
          capacity - full >= CASTES.worker.cargo ? (
          <span className="muted">This caravan carries {fmtFull(capacity)}, more than it needs: extra carriers won't bring more, so send fewer and keep the rest at home.</span>
        ) : (
          <span className="muted">This caravan carries {fmtFull(capacity)}: enough for every delivery.</span>
        )
        )}
      </p>
      {capacity > 0 && (
        <p className="small">
          Over the whole trail: <strong>{fmtFull(got * n)}</strong> in {n} deliveries.
          {(p.extraDeliveries ?? 0) > 0 ? (
            <span className="muted"> Trophallaxis keeps it open {fmtDays(((p.extraDeliveries ?? 0) * (p.everyHours ?? TRADE.deliverEveryHours)) / 24)} longer: {p.extraDeliveries} more deliveries.</span>
          ) : null}
        </p>
      )}
      {p.partner && (
        <p className="small">
          <strong>Both sides gain.</strong> Each time your caravan brings goods home, their colony gets {TRADE_HOST_SHARE} in {p.partnerGoods}, the goods of your
          ground{capacity > 0 && host ? <>: {line(host)} a time</> : null}. Neither colony gives anything up.
        </p>
      )}
    </div>
  );
}

/** The most one forage party can bring home, and how many Workers it takes to carry that. */
function ForageCap({ capacity, findCap }: { capacity: number; findCap: number }) {
  const per = CASTES.worker.cargo;
  const workers = Math.ceil(findCap / per);
  return (
    <p className="small">
      A forage party brings home at most <strong>{fmtFull(findCap)}</strong> food (grows with your points), about{' '}
      {fmtFull(workers)} {workers === 1 ? 'Worker' : 'Workers'} of carrying at {fmtFull(per)} each.{' '}
      {capacity === 0 ? null : capacity < findCap ? (
        <span className="muted">This party carries {fmtFull(capacity)}, so a big find would be cut to that.</span>
      ) : (
        <span className="muted">This party carries {fmtFull(capacity)}: enough for the biggest find.</span>
      )}
    </p>
  );
}
