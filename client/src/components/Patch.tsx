// A patch drawn as ground with its colonies, scents and the wilds, plus the world picker (docs/11-world.md, docs/22-discovery.md).
// The wilds also hold wild sites: aphid herds, termite mounds and spider dens (docs/24-npcs.md).
// Used by the Missions screen: tap a spot, then scout, raid, send or forage from its card.
import { Suspense, lazy, useEffect, useState, type ReactNode } from 'react';
import {
  WORLD, WILDS_SPOT, TERRAIN, CHAMBERS, CASTES, DEFENSES, DISCOVERY_MESSAGES, WILD_SCENTS, HERDS, herdBonusPct, windfallDeliverEveryHours, windfallLoadCutPct, foundColonyBlocker, isSiteSpot, raidBlockMessage, terrainForSpot, terrainTraits,
  RESOURCE_IDS, type Knowledge, type Relation, type Resources, type ScentHint, type ScentKind, type TerrainId, type WindfallKind,
  type BattleReportData,
  type IntelResponse,
  type Intel,
} from '@hormigas/shared';
import { RESOURCE_LABEL } from '../text';
import { api } from '../api';
import { useGame } from '../game';
import { fmtAgo, fmtCoords, fmtDuration, fmtHours, fmtNum } from '../format';
import { Trip } from './ui';
import { incomingName } from '../incoming';
import { ENABLED_MISSIONS, MISSION_LABEL, type MissionType } from '../nav';
import { phone3dPreview } from '../preview';

const can = (t: MissionType) => ENABLED_MISSIONS.includes(t);

// The 3D Patch on computers, the drawn patch on phones; either can be switched to the other, saved per browser.
const Patch3D = lazy(() => import('./patch3d/Patch3D').then((m) => ({ default: m.Patch3D })));
const Garden3D = lazy(() => import('./patch3d/Garden3D').then((m) => ({ default: m.Garden3D })));
const VIEW_KEY = 'hormigas.patch';
type PatchMode = '3d' | '2d';
// the phone 3D test (?preview=phone3d) lets a touch screen pick 3D too
const finePointer = () => phone3dPreview || (typeof matchMedia !== 'undefined' && matchMedia('(pointer: fine)').matches);
function savedMode(): PatchMode {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    if (v === '3d' || v === '2d') return v;
  } catch {
    /* no storage: use the default */
  }
  return finePointer() && window.innerWidth >= 760 ? '3d' : '2d';
}

/** A colony as this player knows it. Scents carry only `known`, `kind` and a generic name; familiar scents add the name. */
export interface SpotColony {
  known: Knowledge;
  kind: ScentKind;
  name: string;
  owner: string | null;
  smelledAt: number | null;
  discoveredAt: number | null;
  id: number | null;
  points?: number;
  mine?: boolean;
  inactive?: boolean;
  protected?: boolean;
  /** for wild things, what the scent hints at: an ant nest, aphids, termites or a spider (docs/24-npcs.md) */
  hint?: ScentHint;
  /** set for known wild nests, termite mounds and spider dens (docs/17-wild-nests.md, docs/24-npcs.md) */
  wild?: { species: string; kind?: 'nest' | 'mound' | 'den'; level: number; style: string };
  /** set for known aphid herds (docs/24-npcs.md); tenders and honeydew only when they're yours */
  herd?: {
    level: number; nectarPerHour: number; storeCap: number; style: string; tended: boolean; tenderName: string | null; yours: boolean;
    tenders?: Record<string, number>; honeydew?: number; tenderColonyId?: number; since?: number;
  };
  /** set for windfalls: food lying in the wilds that everyone nearby can smell (docs/25-windfalls.md) */
  windfall?: {
    kind: WindfallKind; text: string; left: Resources; pile: Resources; endsAt: number; held: boolean; guarded: boolean; holderName: string | null;
    yours: boolean; deliverEveryHours: number; holders?: Record<string, number>; holderColonyId?: number; since?: number;
  };
  /** a truce or shared supercolony scent with its owner (docs/23-supercolonies.md) */
  relation?: Relation;
  /** when a fading scent or an ending truce runs out */
  relationUntil?: number | null;
  /** the owner's supercolony */
  supercolony?: string;
}

/** "Wild nest · Level 3", "Termite mound · Tier 2", "Boss · Tier 1" */
export function wildTag(c: SpotColony): string {
  if (c.windfall) return `Windfall · ${c.windfall.yours ? 'yours' : c.windfall.held ? 'held' : c.windfall.guarded ? 'guarded' : 'free'}`;
  if (c.herd) return `Aphid herd · ${c.herd.tended ? (c.herd.yours ? 'yours' : 'tended') : 'untended'}`;
  if (!c.wild) return '';
  if (c.wild.kind === 'mound') return `Termite mound · Tier ${c.wild.level}`;
  if (c.wild.kind === 'den') return `Boss · Tier ${c.wild.level}`;
  return `Wild nest · Level ${c.wild.level}`;
}

/** "Truce", "Ally", "Scent fading (2 h)": the pact with a colony's owner, for its card. */
export function relationLabel(c: SpotColony, now: number): string | null {
  const left = c.relationUntil ? ` · ${fmtDuration(Math.max(0, c.relationUntil - now))} left` : '';
  switch (c.relation) {
    case 'ally': return 'Supercolony mate';
    case 'fading': return `Shared scent fading${left}`;
    case 'truce': return 'Truce';
    case 'truce_ending': return `Truce ending${left}`;
    default: return null;
  }
}

export interface Spot {
  spot: number;
  colony: SpotColony | null;
  corpses: number;
  /** when the corpse field starts to rot, and how much later than usual that is (Necrophoresis) */
  corpsesRotAt?: number;
  corpsesRotDelayHours?: number;
}

export const isScent = (c: SpotColony | null | undefined) => !!c && (c.known === 'scent' || c.known === 'familiar');

export interface RegionPatch { patch: number; colonies: number; wild: boolean; mine: boolean }
/** How this player sees a patch (fog of war, docs/22-discovery.md#fog-of-war). */
export type PatchFog = 'visible' | 'explored' | 'unexplored';

/** Under the patch's name: what fog of war leaves you seeing here. */
function FogNote({ fog, seenAt }: { fog: PatchFog | null; seenAt: number | null }) {
  const { state } = useGame();
  if (fog === 'unexplored')
    return <p className="fog-note unexplored">You haven't explored this patch. Send Scouts to survey its wilds to see what lives here.</p>;
  if (fog === 'explored')
    return (
      <p className="fog-note explored">
        Out of sight: shown as your ants last saw it{seenAt && state ? `, ${fmtAgo(state.serverNow - seenAt)} ago` : ''}. Anyone who moved in since stays hidden until you look again.
      </p>
    );
  return null;
}

export type Coords = { region: number; patch: number; spot: number };
const same = (a: Coords, b: Coords) => a.region === b.region && a.patch === b.patch && a.spot === b.spot;

export const regionName = (r: number) => WORLD.regionNames[r - 1] ?? `Region ${r}`;

/** Parties moving to or from one spot: ours heading there or back, and anyone heading from there to us. */
function useMovements(at: Coords, home: Coords) {
  const { state, colony } = useGame();
  const ours = (state?.missions ?? []).filter((m) => same(m.target, at));
  const theirs = (state?.incoming ?? []).filter((i) => same(i.origin, at) || (same(at, home) && i.targetColonyId === colony?.id));
  return { ours, theirs };
}

function Movements({ at, home }: { at: Coords; home: Coords }) {
  const { now } = useGame();
  const { ours, theirs } = useMovements(at, home);
  const rows: ReactNode[] = [];
  const inT = (t: number) => (t - now > 0 ? `in ${fmtDuration(t - now)}` : 'now');
  for (const m of ours) {
    const out = m.status === 'outbound';
    rows.push(
      <li key={`m${m.id}`}>
        <Trip departAt={m.departAt} arriveAt={m.arriveAt} returnAt={m.returnAt ?? undefined} status={m.status} cargo={m.cargo} />
        <span>
          {m.status === 'holding'
            ? 'Your soldiers are holding position here'
            : `Your ${(MISSION_LABEL[m.type as MissionType] ?? m.type).toLowerCase()} party ${out ? `arrives ${inT(m.arriveAt)}` : `is heading home, back ${inT(m.returnAt!)}`}`}
        </span>
      </li>,
    );
  }
  for (const i of theirs) {
    const toHere = same(at, home);
    const what = incomingName(i);
    rows.push(
      <li key={`i${i.id}`} className={i.hostile ? 'danger' : ''}>
        <Trip departAt={i.departAt} arriveAt={i.arriveAt} status="outbound" incoming hostile={i.hostile} />
        <span>{toHere ? `${what} from ${i.from} arrives ${inT(i.arriveAt)}` : `${what} heading to your colony, arrives ${inT(i.arriveAt)}`}</span>
      </li>,
    );
  }
  if (rows.length === 0) return null;
  return <ul className="spot-moves">{rows}</ul>;
}

/* ---------- the patch, drawn ---------- */

// In-world colours: literal, the same in both themes (like the nest).
export const W = 690;
export const H = 240;
const GROUND = 64;
const SPOT_W = 45; // spots 1..12 share 0..540, the wilds take the rest: the wilds (13) and its wild sites (14+)
const spotX = (n: number) => (n === WILDS_SPOT ? 558 : n > WILDS_SPOT ? 558 + (n - WILDS_SPOT) * 26 : (n - 0.5) * SPOT_W);
const BAND: Record<TerrainId, { fill: string; ink: string }> = {
  sunny_meadow: { fill: '#B9C95A', ink: '#2B1D13' },
  sandy_soil: { fill: '#D9C08A', ink: '#2B1D13' },
  grassland: { fill: '#6F9A3E', ink: '#F6F7F0' },
  rotting_log: { fill: '#5E4630', ink: '#F6F7F0' },
  creek_bank: { fill: '#8FB3A6', ink: '#2B1D13' },
};
const FLAG = { mine: '#E8B23A', wild: '#C4473A', other: '#C98B52', inactive: '#9A9184' };
/** Scent plume colours for wild things: sharp ants red, sweet aphids green-gold, woody termites brown, a spider's danger violet. */
const HINT_COLOR: Record<ScentHint, string> = { nest: '#C4473A', herd: '#B9D25A', mound: '#B07A44', den: '#9B5BD0' };
const short = (s: string, n = 14) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

export function Ground({ seed }: { seed: number }) {
  const bands: ReactNode[] = [];
  const bits: ReactNode[] = [];
  const r = rng(seed);
  (Object.keys(TERRAIN) as TerrainId[]).forEach((t) => {
    const spots = TERRAIN[t].spots;
    const x0 = (Math.min(...spots) - 1) * SPOT_W;
    const x1 = Math.max(...spots) * SPOT_W;
    const b = BAND[t];
    bands.push(<rect key={t} x={x0} y={GROUND} width={x1 - x0} height={H - GROUND} fill={b.fill} />);
    bands.push(
      <text key={`${t}-l`} x={x0 + 6} y={GROUND + 14} className="ps-terrain" fill={b.ink}>
        {TERRAIN[t].name}
      </text>,
    );
    for (let i = 0; i < 14; i++) {
      const x = x0 + 4 + r() * (x1 - x0 - 8);
      const y = GROUND + 24 + r() * (H - GROUND - 34);
      if (t === 'sunny_meadow') bits.push(<circle key={`${t}${i}`} cx={x} cy={y} r={1.8} fill={i % 3 ? '#F2D35A' : '#F6F7F0'} />);
      else if (t === 'sandy_soil') bits.push(<circle key={`${t}${i}`} cx={x} cy={y} r={1.2} fill="#B59A66" />);
      else if (t === 'grassland') bits.push(<path key={`${t}${i}`} d={`M${x} ${y} l-2 -6 M${x} ${y} l0 -7 M${x} ${y} l2 -6`} stroke="#557A2C" strokeWidth={1.2} />);
      else if (t === 'creek_bank' && i < 6) bits.push(<path key={`${t}${i}`} d={`M${x - 6} ${y} q3 -3 6 0 t6 0`} stroke="#5E8FA8" strokeWidth={1.5} fill="none" />);
    }
    if (t === 'rotting_log') {
      bits.push(<rect key="log" x={x0 + 6} y={GROUND + 26} width={x1 - x0 - 12} height={20} rx={10} fill="#8A6440" />);
      bits.push(<ellipse key="log-end" cx={x1 - 12} cy={GROUND + 36} rx={6} ry={10} fill="#C9A274" />);
    }
    if (t === 'creek_bank') bits.push(<path key="creek" d={`M${x0} ${GROUND + 40} q${(x1 - x0) / 4} -10 ${(x1 - x0) / 2} 0 t${(x1 - x0) / 2} 0 v14 q${-(x1 - x0) / 4} 8 ${-(x1 - x0) / 2} 0 t${-(x1 - x0) / 2} 0z`} fill="#5E8FA8" />);
  });
  const wx = 12 * SPOT_W;
  return (
    <>
      <rect width={W} height={GROUND} fill="#A9CFE0" />
      {bands}
      <rect x={wx} y={GROUND} width={W - wx} height={H - GROUND} fill="#4E6B34" />
      <line x1={wx} y1={GROUND} x2={wx} y2={H} stroke="#2B1D13" strokeDasharray="4 4" strokeOpacity={0.5} />
      <text x={wx + 6} y={GROUND + 14} className="ps-terrain" fill="#F6F7F0">The wilds</text>
      {bits}
      {[0, 1, 2, 3, 4].map((i) => (
        <path key={`w${i}`} d={`M${wx + 10 + i * 11} ${H - 30 - (i % 2) * 40} l-4 -14 l4 4 l4 -4z`} fill="#3C5528" />
      ))}
    </>
  );
}

export function SpotMark({ s, at, home, selected, onPick }: { s: Spot; at: Coords; home: Coords; selected: boolean; onPick: () => void }) {
  const x = spotX(s.spot);
  const y = 172;
  const c = s.colony;
  const wilds = s.spot === WILDS_SPOT;
  const { ours, theirs } = useMovements(at, home);
  const hostile = theirs.some((i) => i.hostile);
  const scent = isScent(c);
  const site = isSiteSpot(s.spot);
  const label = wilds
    ? 'The wilds'
    : c && scent
    ? `${site ? 'In the wilds' : `Spot ${s.spot}`}: ${c.known === 'familiar' ? `${c.name}, a scent you've smelled before` : c.name}, not scouted`
    : c
    ? `${site ? 'In the wilds' : `Spot ${s.spot}`}: ${c.name}, ${c.mine ? 'your colony' : c.wild || c.herd || c.windfall ? wildTag(c).toLowerCase() : c.owner}`
    : `Spot ${s.spot}: empty ${TERRAIN[terrainForSpot(s.spot)].name.toLowerCase()}`;
  const flag = c ? (c.mine ? FLAG.mine : c.kind === 'wild' ? (c.hint ? HINT_COLOR[c.hint] : FLAG.wild) : c.inactive ? FLAG.inactive : FLAG.other) : '';
  const labelY = s.spot % 2 ? 126 : 206;
  return (
    <g
      className={`ps-spot${selected ? ' selected' : ''}`}
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={selected}
      onClick={onPick}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onPick())}
    >
      <title>{label}</title>
      <rect x={x - (site ? 13 : wilds ? 13 : SPOT_W / 2)} y={GROUND + 20} width={site ? 26 : wilds ? 26 : SPOT_W} height={H - GROUND - 20} fill="transparent" />
      {selected && <ellipse cx={x} cy={y} rx={22} ry={12} fill="none" stroke="#F6F7F0" strokeWidth={2.5} />}
      {c && scent ? (
        <>
          <ellipse cx={x} cy={y + 2} rx={14} ry={5} fill={flag} opacity={0.3} />
          {[-7, 0, 7].map((dx, i) => (
            <path key={dx} d={`M${x + dx} ${y - 4} q-6 -9 0 -18 t0 -18${i === 1 ? ' t0 -12' : ''}`} stroke={flag} strokeWidth={2.6} fill="none" strokeLinecap="round" className="ps-scent" />
          ))}
          <text x={x} y={labelY} textAnchor="middle" className="ps-name">{site ? short(c.name.replace(/ scent$/, ''), 9) : short(c.name)}</text>
        </>
      ) : c && site ? (
        <>
          <WildSite c={c} x={x} y={y} />
          <text x={x} y={labelY} textAnchor="middle" className="ps-name">{short(c.windfall ? WINDFALL_SHORT[c.windfall.kind] : c.herd ? 'Aphids' : c.wild?.kind === 'den' ? 'Spider' : c.wild?.kind === 'mound' ? 'Termites' : c.name, 9)}</text>
        </>
      ) : c ? (
        <>
          <ellipse cx={x} cy={y} rx={16} ry={8} fill="#4A3726" />
          <ellipse cx={x} cy={y - 3} rx={5} ry={2.6} fill="#1C140E" />
          <line x1={x} y1={y - 7} x2={x} y2={y - 38} stroke="#2B1D13" strokeWidth={1.5} />
          <path d={`M${x} ${y - 38} h13 l-3 5 l3 5 h-13z`} fill={flag} stroke="#2B1D13" strokeWidth={0.8} />
          <text x={x} y={labelY} textAnchor="middle" className="ps-name">{short(c.name)}</text>
        </>
      ) : wilds ? (
        <circle cx={x} cy={y} r={6} fill="none" stroke="#F6F7F0" strokeDasharray="2 2" />
      ) : (
        <circle cx={x} cy={y} r={4} fill="none" stroke="#2B1D13" strokeOpacity={0.45} />
      )}
      {s.corpses > 0 && [0, 1, 2].map((i) => <circle key={i} cx={x - 12 + i * 4} cy={y + 12 - (i % 2) * 2} r={2} fill="#D06A6A" />)}
      {(ours.length > 0 || theirs.length > 0) && (
        <circle cx={x + 14} cy={y - 14} r={4} fill={hostile ? '#C4473A' : '#E8B23A'} stroke="#2B1D13" strokeWidth={0.8} className="ps-moving" />
      )}
      <text x={x} y={H - 6} textAnchor="middle" className="ps-num">{wilds || site ? '' : s.spot}</text>
    </g>
  );
}

/** "12,000 Protein, 4,000 Nectar": the food in a windfall, skipping what it doesn't have. */
function ResList({ r }: { r: Resources }) {
  const parts = RESOURCE_IDS.filter((k) => (r[k] ?? 0) > 0).map((k) => `${fmtNum(r[k])} ${RESOURCE_LABEL[k]}`);
  return <>{parts.length ? parts.join(', ') : 'Nothing'}</>;
}

/** Short map labels for windfalls. */
const WINDFALL_SHORT: Record<WindfallKind, string> = {
  grasshopper: 'Grasshopper', fig: 'Fig', branch: 'Branch', lizard: 'Lizard', beetle: 'Beetle', sugar: 'Sugar', picnic: 'Picnic',
};

/** A windfall, drawn small: a grasshopper, fig, branch, lizard, beetle, sugar spill or picnic crumbs, with a flag if someone holds it. */
function WindfallMark({ c, x, y }: { c: SpotColony; x: number; y: number }) {
  const w = c.windfall!;
  const flag = w.yours ? FLAG.mine : w.held ? FLAG.other : w.guarded ? FLAG.wild : null;
  const body =
    w.kind === 'fig' ? (
      <>
        <ellipse cx={x} cy={y - 4} rx={9} ry={8} fill="#6E3A5E" stroke="#2B1D13" strokeWidth={1} />
        <path d={`M${x - 5} ${y - 6} q5 -6 10 0 q-5 5 -10 0z`} fill="#D9566B" />
      </>
    ) : w.kind === 'branch' ? (
      <>
        <path d={`M${x - 13} ${y + 2} L${x + 13} ${y - 6}`} stroke="#6E5236" strokeWidth={2.4} strokeLinecap="round" />
        {[-8, -2, 4, 10].map((dx, i) => (
          <ellipse key={dx} cx={x + dx} cy={y - 4 - (i % 2) * 6 + dx * 0.2} rx={4.5} ry={2.4} fill={i % 2 ? '#7DB043' : '#5E8A2E'} transform={`rotate(${i % 2 ? -30 : 25} ${x + dx} ${y - 4})`} />
        ))}
      </>
    ) : w.kind === 'beetle' ? (
      <>
        <path d={`M${x - 7} ${y - 6} l-3 -7 M${x - 2} ${y - 7} l-1 -8 M${x + 3} ${y - 7} l1 -8 M${x + 8} ${y - 6} l3 -7`} stroke="#2B1D13" strokeWidth={1.1} />
        <ellipse cx={x} cy={y - 3} rx={11} ry={6} fill="#2A2420" stroke="#2B1D13" strokeWidth={1} />
        <path d={`M${x - 7} ${y - 5} q7 -4 14 0`} stroke="#6B625B" strokeWidth={1.4} fill="none" />
      </>
    ) : w.kind === 'sugar' ? (
      <>
        <path d={`M${x - 13} ${y} q2 -6 9 -5 q5 -4 10 0 q6 0 6 5 q-12 4 -25 0z`} fill="#F4EEE2" stroke="#C9BFA8" strokeWidth={1} />
        {[-6, -1, 4, 8].map((dx, i) => (
          <rect key={dx} x={x + dx} y={y - 7 - (i % 2) * 2} width={3} height={3} fill="#FFFFFF" stroke="#C9BFA8" strokeWidth={0.6} transform={`rotate(${i * 20} ${x + dx} ${y - 6})`} />
        ))}
      </>
    ) : w.kind === 'picnic' ? (
      <>
        <rect x={x - 10} y={y - 9} width={14} height={9} rx={2} fill="#D9A55A" stroke="#2B1D13" strokeWidth={1} />
        <rect x={x - 8} y={y - 7} width={10} height={5} rx={1} fill="#F0D9A8" />
        <circle cx={x + 9} cy={y - 3} r={4} fill="#C8452F" stroke="#2B1D13" strokeWidth={0.8} />
        {[-14, 6, 13, -4].map((dx, i) => (
          <circle key={dx} cx={x + dx} cy={y + 1 - (i % 2) * 2} r={1.4} fill={i % 2 ? '#F0D9A8' : '#D9A55A'} />
        ))}
      </>
    ) : w.kind === 'lizard' ? (
      <>
        <path d={`M${x - 15} ${y} q6 -6 14 -4 q8 2 13 -2 q-3 6 -12 7 q-9 1 -15 -1z`} fill="#8C8A4E" stroke="#2B1D13" strokeWidth={1} />
        <path d={`M${x - 6} ${y - 2} l-3 5 M${x + 4} ${y - 1} l2 5`} stroke="#2B1D13" strokeWidth={1} />
      </>
    ) : (
      <>
        <path d={`M${x - 11} ${y - 2} q8 -6 20 -2 q-8 5 -20 2z`} fill="#9DAA45" stroke="#2B1D13" strokeWidth={1} />
        <path d={`M${x - 2} ${y - 4} l-6 -8 M${x + 3} ${y - 4} l6 -9`} stroke="#2B1D13" strokeWidth={1.1} />
      </>
    );
  return (
    <>
      <ellipse cx={x} cy={y + 2} rx={16} ry={5} fill="#2B1D13" opacity={0.25} />
      {body}
      {flag && (
        <>
          <line x1={x + 9} y1={y - 4} x2={x + 9} y2={y - 26} stroke="#2B1D13" strokeWidth={1.2} />
          <path d={`M${x + 9} ${y - 26} h10 l-3 4 l3 4 h-10z`} fill={flag} stroke="#2B1D13" strokeWidth={0.8} />
        </>
      )}
    </>
  );
}

/** A known wild site, drawn: aphids on a stem, a termite mound, a silk-lidded burrow, or a windfall. */
function WildSite({ c, x, y }: { c: SpotColony; x: number; y: number }) {
  if (c.windfall) return <WindfallMark c={c} x={x} y={y} />;
  if (c.herd) {
    const tended = c.herd.tended;
    return (
      <>
        <path d={`M${x} ${y + 4} C${x - 2} ${y - 14} ${x + 4} ${y - 26} ${x + 1} ${y - 40}`} stroke="#5E8A2E" strokeWidth={3} fill="none" strokeLinecap="round" />
        <path d={`M${x + 1} ${y - 26} q9 -6 13 -2 q-6 4 -13 2z`} fill="#7DB043" />
        {[[-3, -14], [2, -20], [-1, -28], [3, -33]].map(([dx, dy], i) => (
          <ellipse key={i} cx={x + dx} cy={y + dy} rx={3.4} ry={2.4} fill="#B9D25A" stroke="#2B1D13" strokeWidth={0.7} />
        ))}
        <circle cx={x - 6} cy={y - 4} r={1.8} fill="#F2C94C" />
        {tended && <circle cx={x + 8} cy={y - 2} r={3} fill={c.herd.yours ? FLAG.mine : FLAG.other} stroke="#2B1D13" strokeWidth={0.8} />}
      </>
    );
  }
  if (c.wild?.kind === 'mound')
    return (
      <>
        <path d={`M${x - 15} ${y + 4} L${x - 6} ${y - 40} Q${x - 2} ${y - 48} ${x + 2} ${y - 38} L${x + 6} ${y - 26} L${x + 9} ${y - 32} L${x + 15} ${y + 4}Z`} fill="#A47E55" stroke="#2B1D13" strokeWidth={1.2} />
        <path d={`M${x - 8} ${y - 6} h6 M${x - 2} ${y - 20} h5 M${x + 4} ${y - 10} h5`} stroke="#6E5236" strokeWidth={1.4} />
      </>
    );
  if (c.wild?.kind === 'den')
    return (
      <>
        <ellipse cx={x} cy={y} rx={14} ry={6} fill="#1C140E" />
        <path d={`M${x - 14} ${y} L${x + 4} ${y - 16} L${x + 9} ${y - 12} L${x - 8} ${y + 2}Z`} fill="#7A5C40" stroke="#2B1D13" strokeWidth={1} />
        {[-16, -8, 8, 16].map((dx) => <path key={dx} d={`M${x} ${y} L${x + dx} ${y + 8}`} stroke="#E8E2D6" strokeWidth={0.7} opacity={0.8} />)}
      </>
    );
  return <ellipse cx={x} cy={y} rx={12} ry={6} fill="#4A3726" />;
}

/* ---------- a spot's card ---------- */


const total = (o: Record<string, number> | undefined) => Object.values(o ?? {}).reduce((a, b) => a + (b ?? 0), 0);

/** What your latest scout report says about a colony. The map shows only the mound; inside takes a scout. */
function ScoutView({ at }: { at: Coords }) {
  const { now } = useGame();
  const [intel, setIntel] = useState<Intel | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setIntel(undefined);
    api
      .get<IntelResponse>(`/api/intel?region=${at.region}&patch=${at.patch}&spot=${at.spot}`)
      .then((r) => live && setIntel(r.intel))
      .catch(() => live && setIntel(null));
    return () => {
      live = false;
    };
  }, [at.region, at.patch, at.spot]);

  if (intel === undefined) return <p className="muted small">Checking your scout reports…</p>;
  if (intel === null) return <p className="muted small scout-none">Only the mound shows from up here. Scout it to see inside.</p>;
  const d = intel.data;
  const tags = (o: Record<string, number> | undefined, names: Record<string, { name: string }>, lvl: boolean) =>
    Object.keys(names)
      .filter((id) => (o?.[id] ?? 0) > 0)
      .map((id) => [id, o![id]] as const)
      .map(([id, n]) => (
        <span key={id} className="intel-tag">
          {names[id]?.name ?? id} {lvl ? n : `×${fmtNum(n)}`}
        </span>
      ));
  return (
    <div className="intel">
      <p className="muted small">
        Scouted {fmtAgo(now - intel.at)} ago. Stores: {fmtNum(d.resources?.foliage ?? 0)} foliage, {fmtNum(d.resources?.protein ?? 0)} protein, {fmtNum(d.resources?.nectar ?? 0)} nectar.
      </p>
      {d.chambers && <div className="intel-tags chambers">{tags(d.chambers, CHAMBERS, true)}</div>}
      {d.units && (total(d.units) > 0 ? <div className="intel-tags">{tags(d.units, CASTES, false)}</div> : <p className="muted small">No army at home.</p>)}
      {d.defenses && total(d.defenses) > 0 && <div className="intel-tags">{tags(d.defenses, DEFENSES, false)}</div>}
      {!d.chambers && <p className="muted small">Your scouts didn't get close enough to see {d.units ? (d.defenses ? 'the chambers' : 'the defenses or chambers') : 'the army, defenses or chambers'}.</p>}
    </div>
  );
}

/** What a ground gives and costs, for picking where to found a colony: its one strength, one weakness and space. */
function TerrainTraits({ id }: { id: TerrainId }) {
  const { strength, weakness } = terrainTraits(id);
  const [lo, hi] = TERRAIN[id].space;
  return (
    <>
      <span className="small trait good">Strength: {strength}</span>
      <span className="small trait bad">Weakness: {weakness}</span>
      <span className="muted small">Space {lo}–{hi}</span>
    </>
  );
}

export function SpotCard({ s, at, onAct }: { s: Spot; at: Coords; onAct: (type: MissionType, at: Coords) => void }) {
  const { colony, state, now, act, selectColony } = useGame();
  if (!colony || !state) return null;
  // a Winged Queen at home (or one this colony could raise), and room under the colony cap: same rules the server checks
  const flying = (state.missions ?? []).filter((m) => m.type === 'colonize' && m.status === 'outbound').length;
  const foundBlocker = foundColonyBlocker(colony, state.player.research, state.colonies.length + flying);
  const canFound = !foundBlocker;
  const c = s.colony;
  const wilds = s.spot === WILDS_SPOT;
  const terrain = wilds ? null : TERRAIN[terrainForSpot(s.spot)];
  const go = (type: MissionType) => onAct(type, at);
  const scent = isScent(c);
  const wildKind = c?.kind === 'wild';
  const herd = c?.herd;
  const windfall = c?.windfall;
  const site = isSiteSpot(s.spot);
  const pact = c && !scent && c.relation ? raidBlockMessage({ relation: c.relation, until: c.relationUntil ?? undefined }) : null;
  const pactLabel = c ? relationLabel(c, now) : null;
  return (
    <div className={`spot-card${c?.mine ? ' mine' : ''}${wildKind ? ' wild-nest' : c && !c.mine ? ' player' : ''}${scent ? ' scent' : ''}${wilds ? ' wilds' : ''}`}>
      <div className="spot-card-head">
        <div>
          {wilds ? (
            <>
              <strong>The wilds</strong>
              <span className="muted small">Unclaimed ground at the edge of the patch. Send foragers here, or Scouts to see what's out there.</span>
            </>
          ) : c && scent ? (
            <>
              <strong>
                {c.name} <span className="scent-tag">Not scouted</span>
              </strong>
              <span className="muted small">
                {c.known === 'familiar'
                  ? `You've smelled this scent before: ${c.kind === 'wild' ? 'its ants' : `${c.owner}'s ants`} ${c.smelledAt ? `came at you ${fmtAgo(now - c.smelledAt)} ago` : 'came at you'}. Scout it to see inside.`
                  : c.kind === 'wild'
                  ? WILD_SCENTS[c.hint ?? 'nest'].text
                  : "Another player's colony, by the smell. Scout it to learn whose."}
              </span>
            </>
          ) : windfall ? (
            <>
              <strong>
                {c!.name} <span className="wild-tag">{wildTag(c!)}</span>
              </strong>
              <span className="muted small">{windfall.text}</span>
              <span className="small">
                <ResList r={windfall.left} /> left · rots in {fmtDuration(Math.max(0, windfall.endsAt - now))}.{' '}
                {windfall.yours
                  ? 'Your ants hold it.'
                  : windfall.held
                  ? `${windfall.holderName}'s ants hold it: fight them for it.`
                  : windfall.guarded
                  ? 'Wild ants got there first: fight them for it.'
                  : 'Nobody holds it yet.'}
              </span>
              {windfall.yours && (
                <span className="muted small">
                  Your ants there: {Object.entries(windfall.holders ?? {}).filter(([, n]) => n > 0).map(([k, n]) => `${fmtNum(n)} ${CASTES[k as keyof typeof CASTES]?.name ?? k}`).join(', ') || 'none'}.
                  {' '}They carry a load home every {fmtHours(windfallDeliverEveryHours(state.player.research))}
                  {windfallLoadCutPct(state.player.research) > 0 ? ` (${windfallLoadCutPct(state.player.research)}% sooner: Recruitment Trails)` : ''}.
                </span>
              )}
            </>
          ) : herd ? (
            <>
              <strong>
                {c!.name} <span className="wild-tag">{wildTag(c!)}</span>
              </strong>
              <span className="muted small">{herd.style}</span>
              <span className="small">
                Makes {fmtNum(herd.nectarPerHour)} Nectar an hour while tended
                {herd.tended ? (herd.yours ? ', and your ants tend it.' : `. ${herd.tenderName}'s ants tend it: raid them to take it.`) : '. Nobody tends it.'}
              </span>
              {herd.yours && (
                <span className="muted small">
                  Your tenders: {Object.entries(herd.tenders ?? {}).filter(([, n]) => n > 0).map(([k, n]) => `${fmtNum(n)} ${CASTES[k as keyof typeof CASTES]?.name ?? k}`).join(', ') || 'none'}.
                  {' '}Honeydew waiting: {fmtNum(herd.honeydew ?? 0)} of {fmtNum(herd.storeCap)}, carried home every {HERDS.deliverEveryHours} hours
                  {herdBonusPct(state.player.research) > 0 ? ` with +${herdBonusPct(state.player.research)}% from Aphid Husbandry` : ''}.
                </span>
              )}
            </>
          ) : c?.wild ? (
            <>
              <strong>
                {c.name} <span className="wild-tag">{wildTag(c)}</span>
              </strong>
              <span className="muted small">{c.owner}. {c.wild.style}</span>
            </>
          ) : c ? (
            <>
              <strong>{c.name}</strong>
              <span className="muted small">
                {c.mine ? 'Your colony' : c.owner} · {fmtNum(c.points ?? 0)} pts
                {c.protected && ' · protected'}
                {c.inactive && ' · inactive'}
              </span>
              {(c.supercolony || pactLabel) && (
                <span className="small pact-line">
                  {c.supercolony && <span className="sc-tag">{c.supercolony}</span>}
                  {pactLabel && !c.mine && <span className={`pact-tag ${c.relation}`}>{pactLabel}</span>}
                </span>
              )}
            </>
          ) : (
            <>
              <strong>Spot {s.spot}</strong>
              <span className="muted small">Empty {terrain?.name.toLowerCase()}. Nobody lives here yet.</span>
              {!wilds && <TerrainTraits id={terrainForSpot(s.spot)} />}
              {foundBlocker && <span className="muted small">{foundBlocker.short}</span>}
            </>
          )}
          <span className="muted small coords">{fmtCoords(at)}{site ? ' · the wilds' : terrain && c ? ` · ${terrain.name}` : ''}</span>
        </div>
        <div className="spot-actions">
          {wilds && can('forage') && <button className="btn small" onClick={() => go('forage')}>Forage</button>}
          {wilds && <button className="btn ghost small" onClick={() => go('scout')}>Scout</button>}
          {s.corpses > 0 && can('haul') && <button className="btn small" onClick={() => go('haul')}>Haul</button>}
          {c && !c.mine && (
            <>
              {windfall && can('claim') && (
                <button className="btn small primary" onClick={() => go('claim')} title="Fight whoever is there, then hold it and haul it home load by load">
                  {windfall.yours ? 'Send more ants' : windfall.held || windfall.guarded ? 'Fight for it' : 'Claim'}
                </button>
              )}
              {windfall?.yours && (
                <button className="btn ghost small" onClick={() => act(() => api.post(`/api/herds/${c.id}/recall`), 'Your ants are heading home with what they can carry.')}>
                  Call ants home
                </button>
              )}
              <button className={`btn small${scent ? ' primary' : ''}`} onClick={() => go('scout')}>{scent ? 'Scout' : windfall ? 'Scout' : 'Scout again'}</button>
              {can('tend') && (scent ? c.hint === 'herd' : herd && (!herd.tended || herd.yours)) && (
                <button className="btn small" disabled={scent} title={scent ? DISCOVERY_MESSAGES.tend_needs_scout : undefined} onClick={() => go('tend')}>
                  {herd?.yours ? 'Send more tenders' : 'Tend'}
                </button>
              )}
              {herd?.yours && (
                <button className="btn ghost small" onClick={() => act(() => api.post(`/api/herds/${c.id}/recall`), 'Your tenders are heading home with the honeydew.')}>
                  Call tenders home
                </button>
              )}
              {can('raid') && !(herd && (!herd.tended || herd.yours)) && !(windfall && (windfall.yours || !(windfall.held || windfall.guarded))) && (
                <button className="btn small" disabled={scent || !!pact} title={scent ? DISCOVERY_MESSAGES.raid_needs_scout : pact ?? undefined} onClick={() => go('raid')}>
                  Raid
                </button>
              )}
              {(c.relation === 'truce' || c.relation === 'ally') && can('trade') && (
                <button className="btn small" onClick={() => go('trade')} title="Open a trade trail: both of you gain goods every few hours">
                  Trade trail
                </button>
              )}
              {c.relation === 'ally' && can('hold') && (
                <button className="btn small primary" onClick={() => go('hold')}>
                  Hold position
                </button>
              )}
              {!wildKind && (
                <button className="btn ghost small" disabled={scent} title={scent ? DISCOVERY_MESSAGES.send_needs_scout : 'Carry food to this colony'} onClick={() => go('transport')}>
                  Send food
                </button>
              )}
            </>
          )}
          {/* another of your colonies: send it food, move ants there for good, or give orders from it */}
          {c?.mine && c.id !== colony.id && (
            <>
              {can('transport') && (
                <button className="btn small primary" onClick={() => go('transport')} title="Carry food there; the carriers come back">
                  Transport
                </button>
              )}
              {can('relocate') && (
                <button className="btn small" onClick={() => go('relocate')} title="Move ants and food there; they stay">
                  Relocate
                </button>
              )}
              {can('trade') && (
                <button className="btn small" onClick={() => go('trade')} title="Open a trade trail: goods from there every few hours">
                  Trade trail
                </button>
              )}
              {c.id != null && (
                <button className="btn ghost small" onClick={() => selectColony(c.id!)} title="Give orders from this colony instead">
                  Send from here
                </button>
              )}
            </>
          )}
          {c?.mine && c.id === colony.id && <span className="muted small">Orders go out from here</span>}
          {!c && !wilds && !site && canFound && can('colonize') && <button className="btn small" onClick={() => go('colonize')}>Found colony</button>}
        </div>
      </div>
      {c && scent && <p className="why small">{c.hint === 'herd' ? DISCOVERY_MESSAGES.tend_needs_scout : DISCOVERY_MESSAGES.raid_needs_scout}</p>}
      {pact && <p className="muted small">{pact}</p>}
      {s.corpses > 0 && (
        <span className="corpses">
          {fmtNum(s.corpses)} protein in corpses
          {s.corpsesRotAt != null && (
            <span className="muted small">
              {' '}· {s.corpsesRotAt > now ? `rots from ${fmtDuration(s.corpsesRotAt - now)} from now` : 'rotting away'}
              {s.corpsesRotDelayHours ? ` (+${s.corpsesRotDelayHours} h, Necrophoresis)` : ''}
            </span>
          )}
        </span>
      )}
      {c && !c.mine && !scent && !herd && !windfall?.yours && <ScoutView at={at} />}
      <Movements at={at} home={colony.coords} />
    </div>
  );
}

/* ---------- the patch view ---------- */

/** The 5 regions as tabs, each a 10×10 grid of patches. Shows where colonies live, never who or how strong. */
function WorldPicker({ region, patch, onGo }: { region: number; patch: number; onGo: (r: number, p: number) => void }) {
  const { colony } = useGame();
  const [shown, setShown] = useState(region);
  const [overview, setOverview] = useState<RegionPatch[] | null>(null);
  const [fogs, setFogs] = useState<Map<number, PatchFog>>(new Map());
  useEffect(() => setShown(region), [region]);
  useEffect(() => {
    let live = true;
    setOverview(null);
    api
      .get<{ patches: RegionPatch[]; fog?: { patch: number; fog: PatchFog }[] }>(`/api/map/region?region=${shown}`)
      .then((r) => live && (setOverview(r.patches), setFogs(new Map((r.fog ?? []).map((f) => [f.patch, f.fog])))))
      .catch(() => live && setOverview([]));
    return () => {
      live = false;
    };
  }, [shown]);
  if (!colony) return null;
  const byPatch = new Map((overview ?? []).map((p) => [p.patch, p]));
  return (
    <div className="world-picker">
      <div className="region-tabs" role="tablist" aria-label="Regions">
        {Array.from({ length: WORLD.regions }, (_, i) => i + 1).map((r) => (
          <button key={r} role="tab" aria-selected={r === shown} className={`region-tab${r === shown ? ' on' : ''}`} onClick={() => setShown(r)}>
            <span className="region-num">{r}</span> {regionName(r)}
            {r === colony.coords.region && <span className="region-home" title="Your colony is here"> ●</span>}
          </button>
        ))}
      </div>
      <div className="region-view">
        <div className="region-grid" aria-label={`Patches of ${regionName(shown)}`}>
          {Array.from({ length: WORLD.patchesPerRegion }, (_, i) => i + 1).map((p) => {
            const o = byPatch.get(p);
            const mine = !!o?.mine;
            const lived = (o?.colonies ?? 0) > 0;
            const fog = fogs.get(p) ?? 'visible';
            const desc = mine ? 'your colony' : fog === 'unexplored' ? 'not explored' : lived ? `${o!.colonies} ${o!.colonies === 1 ? 'colony' : 'colonies'}` : 'empty';
            return (
              <button
                key={p}
                className={`rg-cell${lived ? ' lived' : ''}${mine ? ' mine' : ''}${fog !== 'visible' ? ` fog-${fog}` : ''}${shown === region && p === patch ? ' on' : ''}`}
                onClick={() => onGo(shown, p)}
                aria-label={`Patch ${p}: ${desc}`}
                title={`Patch ${p}: ${desc}`}
              />
            );
          })}
        </div>
        <div className="region-legend muted small">
          <span><i className="rg-cell" /> empty</span>
          <span><i className="rg-cell lived" /> colonies live here</span>
          <span><i className="rg-cell mine" /> your colony</span>
          <span><i className="rg-cell on" /> shown</span>
          <span><i className="rg-cell fog-explored" /> out of sight</span>
          <span><i className="rg-cell fog-unexplored" /> not explored</span>
          <p>Tap a patch to see it. You see the patches round your colonies; others show as your ants last saw them, or not at all until your Scouts survey them. Colonies show as scents until you scout them.</p>
        </div>
      </div>
    </div>
  );
}

/**
 * A patch you can look around and act from. Opens on your own patch; "World" opens the region grid to look further.
 * `selected` highlights the current mission target when it's in view.
 */
/** Which patch view to show, 3D or drawn: saved per browser; a replay asks for 3D; falls back if WebGL fails. */
export function usePatchMode(replay?: BattleReportData) {
  const [mode, setMode] = useState<PatchMode>(() => (replay && finePointer() ? '3d' : savedMode()));
  const [failed3d, setFailed3d] = useState(false);
  const choose = (m: PatchMode) => {
    try {
      localStorage.setItem(VIEW_KEY, m);
    } catch {
      /* not saved; still applies until reload */
    }
    setMode(m);
  };
  return { mode, choose, failed3d, setFailed3d, show3d: mode === '3d' && !failed3d };
}
export type PatchMode3 = ReturnType<typeof usePatchMode>;
/** Show a party's column: on the patch where one of its ends is (`at`, or `alsoAt` if that's the one in view). */
export interface PartyFocus {
  key: string;
  at: Coords;
  alsoAt?: Coords;
  n: number;
}
/** The war room: the 3D view fills the screen and these float over it (Missions on a computer). */
export interface Stage {
  side: ReactNode;
  deploy: ReactNode | null;
  focus: PartyFocus | null;
  inset: { left: number; right: number; top: number; bottom: number };
  /** the order being written in Deploy, drawn on the patch */
  order?: { from: Coords; to: Coords; label: string } | null;
  /** open Deploy without picking a spot first */
  onDeploy?: () => void;
}

export function PatchView({ start, selected, onAct, replay, go: nav, pm: given, stage }: {
  start?: { region: number; patch: number };
  selected?: Coords;
  onAct: (type: MissionType, at: Coords) => void;
  replay?: BattleReportData;
  go?: (screen: string) => void;
  pm?: PatchMode3;
  stage?: Stage;
}) {
  const { colony, state } = useGame();
  const own = usePatchMode(replay);
  const { choose, failed3d, setFailed3d, show3d } = given ?? own;
  const [region, setRegion] = useState(start?.region ?? colony?.coords.region ?? 1);
  const [patch, setPatch] = useState(start?.patch ?? colony?.coords.patch ?? 1);
  const [spots, setSpots] = useState<Spot[] | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [world, setWorld] = useState(false);
  const [error, setError] = useState('');
  const [fog, setFog] = useState<{ fog: PatchFog | null; seenAt: number | null }>({ fog: null, seenAt: null });
  const [jumping, setJumping] = useState(false);
  // in 3D, World opens the Garden; its Region grid button (and 2D mode) shows the grid
  const [grid, setGrid] = useState(false);
  const garden = show3d && world && !grid;

  useEffect(() => {
    if (start && (start.region !== region || start.patch !== patch)) go(start.region, start.patch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start?.region, start?.patch]);

  useEffect(() => {
    let live = true;
    api
      .get<{ spots: Spot[]; fog?: PatchFog | null; seenAt?: number | null }>(`/api/map?region=${region}&patch=${patch}`)
      .then((r) => live && (setSpots(r.spots), setFog({ fog: r.fog ?? null, seenAt: r.seenAt ?? null }), setError('')))
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [region, patch, state?.serverNow]);

  // a row in Under way was clicked: go to a patch where its column walks, and out of the Garden
  useEffect(() => {
    const f = stage?.focus;
    if (!f) return;
    setWorld(false);
    const inView = (c?: Coords) => !!c && c.region === region && c.patch === patch;
    if (!inView(f.at) && !inView(f.alsoAt)) go(f.at.region, f.at.patch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage?.focus?.n]);

  if (!colony) return null;
  function go(r: number, p: number) {
    if (r === region && p === patch) return;
    setSpots(null);
    setSel(null);
    setRegion(r);
    setPatch(p);
  }
  const nearest = (dir: 1 | -1) => {
    setJumping(true);
    api
      .get<{ found: { region: number; patch: number } | null }>(`/api/map/nearest?region=${region}&patch=${patch}&dir=${dir}`)
      .then((r) => (r.found ? (go(r.found.region, r.found.patch), setError('')) : setError("No other colonies on the patches you've explored yet. Send Scouts to survey further.")))
      .catch((e) => setError(e.message))
      .finally(() => setJumping(false));
  };
  const here = colony.coords.region === region && colony.coords.patch === patch;
  const inView = selected && selected.region === region && selected.patch === patch ? selected.spot : null;
  const fallback = spots?.find((s) => s.colony?.mine) ?? spots?.find((s) => s.colony && s.colony.kind === 'player') ?? spots?.find((s) => s.colony);
  const picked = spots?.find((s) => s.spot === (sel ?? inView)) ?? fallback ?? spots?.find((s) => s.spot === WILDS_SPOT);
  const others = (spots ?? []).filter((s) => s.colony && s.colony.kind === 'player' && !s.colony.mine).length;
  const scents = (spots ?? []).filter((s) => isScent(s.colony)).length;

  const onRise = () => (setWorld(true), setGrid(false));
  const onNest = nav ? () => nav('nest') : undefined;
  if (stage && show3d)
    return (
      <div className="war-room">
        {garden ? (
          <Suspense fallback={<div className="patch3d loading">Looking over the garden…</div>}>
            <Garden3D
              region={region}
              patch={patch}
              onPick={(r, p) => (go(r, p), setWorld(false))}
              onFail={() => setFailed3d(true)}
              onBack={() => setWorld(false)}
              onGrid={() => setGrid(true)}
              inset={stage.inset}
            />
          </Suspense>
        ) : (
          <Suspense fallback={<div className="patch3d loading">Sniffing out the patch…</div>}>
            <Patch3D
              region={region}
              patch={patch}
              spots={spots}
              selected={picked?.spot ?? null}
              onPick={setSel}
              onFail={() => setFailed3d(true)}
              replay={replay}
              onRise={onRise}
              onNest={onNest}
              inset={stage.inset}
              focus={stage.focus}
              order={stage.order ?? null}
            />
          </Suspense>
        )}
        <div className="war-left">
          <div className="war-place">
            <h1>
              {garden ? 'The whole garden' : `${regionName(region)} · Patch ${patch}`}
              {!garden && here && <span className="muted small"> · your patch</span>}
            </h1>
            {!garden && spots && (
              <p className="muted small">
                {others === 0 ? 'No other players here' : `${others} other ${others === 1 ? 'player' : 'players'}`}
                {scents > 0 ? ` · ${scents} ${scents === 1 ? 'scent' : 'scents'} to scout` : ''}
              </p>
            )}
            <div className="war-place-actions">
              {stage.onDeploy && !stage.deploy && (
                <button className="btn small primary" onClick={stage.onDeploy} title="Open the mission card: pick who goes, and where">
                  Send ants…
                </button>
              )}
              <button className="btn ghost small" onClick={() => nearest(-1)} disabled={jumping} title="The nearest colony before this patch">
                ‹ Nearest
              </button>
              <button className="btn ghost small" onClick={() => nearest(1)} disabled={jumping} title="The nearest colony after this patch">
                Nearest ›
              </button>
              {!here && (
                <button className="btn ghost small" onClick={() => (go(colony.coords.region, colony.coords.patch), setWorld(false))}>
                  My patch
                </button>
              )}
              <button className={`btn small${world ? ' on' : ' ghost'}`} aria-expanded={world} onClick={() => (setWorld(!world), setGrid(false))}>
                {world ? 'Back to the patch' : 'Garden'}
              </button>
              <button className="btn ghost small" onClick={() => choose('2d')} title="Show the flat drawn patch instead">
                2D view
              </button>
            </div>
            {error && <p className="form-error">{error}</p>}
            {!garden && <FogNote {...fog} />}
          </div>
          {world && grid && <WorldPicker region={region} patch={patch} onGo={(r, p) => (go(r, p), setWorld(false), setGrid(false))} />}
          {stage.deploy}
        </div>
        <div className="float-col war-col">
          <div className="float-top">{stage.side}</div>
          <div className="float-bottom">{!garden && spots && picked && <SpotCard s={picked} at={{ region, patch, spot: picked.spot }} onAct={onAct} />}</div>
        </div>
      </div>
    );

  return (
    <div className="patch-view">
      <div className="patch-head">
        <h3>
          {regionName(region)} · Patch {patch}
          {here && <span className="muted small"> · your patch</span>}
        </h3>
        <div className="patch-head-actions">
          {!here && (
            <button className="btn ghost small" onClick={() => go(colony.coords.region, colony.coords.patch)}>
              Back to my patch
            </button>
          )}
          {!failed3d && (show3d || finePointer()) && (
            <button className="btn ghost small" onClick={() => choose(show3d ? '2d' : '3d')} title={show3d ? 'Show the flat drawn patch instead' : 'Show the patch in 3D'}>
              {show3d ? '2D view' : '3D view'}
            </button>
          )}
          <button className={`btn small${world ? ' on' : ' ghost'}`} aria-expanded={world} onClick={() => (setWorld(!world), setGrid(false))}>
            World
          </button>
        </div>
      </div>
      {world && (!show3d || grid) && <WorldPicker region={region} patch={patch} onGo={(r, p) => (go(r, p), setWorld(false), setGrid(false))} />}
      {error && <p className="form-error">{error}</p>}
      <FogNote {...fog} />
      <div className={`patch-row${show3d ? ' p3' : ''}`}>
        <button className="btn ghost nearest" onClick={() => nearest(-1)} disabled={jumping} aria-label="Jump to the nearest colony before this patch">
          <span aria-hidden="true">‹</span>
          <small>Nearest colony</small>
        </button>
        {garden ? (
          <Suspense fallback={<div className="patch3d loading">Looking over the garden…</div>}>
            <Garden3D
              region={region}
              patch={patch}
              onPick={(r, p) => (go(r, p), setWorld(false))}
              onFail={() => setFailed3d(true)}
              onBack={() => setWorld(false)}
              onGrid={() => setGrid(true)}
            />
          </Suspense>
        ) : show3d ? (
          <Suspense fallback={<div className="patch3d loading">Sniffing out the patch…</div>}>
            <Patch3D region={region} patch={patch} spots={spots} selected={picked?.spot ?? null} onPick={setSel} onFail={() => setFailed3d(true)} replay={replay} onRise={onRise} onNest={onNest} />
          </Suspense>
        ) : (
        <div className="patch-scroll">
          <svg className="patch-scene" viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`Patch ${patch}, ${regionName(region)}`}>
            <Ground seed={region * 1000 + patch} />
            {spots?.map((s) => {
              const at = { region, patch, spot: s.spot };
              return <SpotMark key={s.spot} s={s} at={at} home={colony.coords} selected={picked?.spot === s.spot} onPick={() => setSel(s.spot)} />;
            })}
            {!spots && (
              <text x={W / 2} y={150} textAnchor="middle" className="ps-name">Sniffing out the patch…</text>
            )}
          </svg>
        </div>
        )}
        <button className="btn ghost nearest" onClick={() => nearest(1)} disabled={jumping} aria-label="Jump to the nearest colony after this patch">
          <span aria-hidden="true">›</span>
          <small>Nearest colony</small>
        </button>
      </div>
      {spots && picked && <SpotCard s={picked} at={{ region, patch, spot: picked.spot }} onAct={onAct} />}
      <p className="muted small">
        {spots && (others === 0 ? 'No other players in this patch. ' : `${others} other ${others === 1 ? 'player' : 'players'} in this patch. `)}
        {spots && scents > 0 && `${scents} ${scents === 1 ? 'scent' : 'scents'} not scouted yet: scout one to see who lives there before you raid it. `}
        Tap a spot to act on it.
      </p>
    </div>
  );
}
