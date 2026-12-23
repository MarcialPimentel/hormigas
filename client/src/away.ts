// "While you were away": remembers what the colony looked like when the player last had the game open,
// and on return lists what changed (chambers, research, stores) plus the reports filed meanwhile.
import { useCallback, useEffect, useRef, useState } from 'react';
import { RESOURCE_IDS, type ReportRow, type ReportsResponse, type Resources } from '@hormigas/shared';
import { api } from './api';
import type { ServerColony, ServerState } from './game';

/** Away at least this long (real time) before the summary shows. */
const AWAY_MIN_MS = 20 * 60_000;

interface Snapshot {
  at: number;
  colonyId: number;
  chambers: Record<string, number>;
  research: Record<string, number>;
  resources: Resources;
}

export interface AwaySummary {
  since: number;
  chambers: { id: string; from: number; to: number }[];
  research: { id: string; from: number; to: number }[];
  /** net change in stores while away (production, gifts and loot minus losses and spending) */
  stores: Resources;
  reports: AwayReport[];
}

export interface AwayReport {
  id: number;
  type: string;
  title: string;
  /** battles only: how it went for this player, and how many of their ants died */
  outcome?: 'won' | 'lost' | 'drew';
  antsLost?: number;
}

/** Most reports the summary reads back (a page of the reports list is at most 100). */
const AWAY_MAX_REPORTS = 500;

const sum = (units: Record<string, number> | undefined) => Object.values(units ?? {}).reduce((a, n) => a + (n || 0), 0);

/** A report as the summary needs it: battles say whether this player won and what it cost them. */
export function toAway(x: ReportRow): AwayReport {
  const out: AwayReport = { id: x.id, type: x.type, title: x.title };
  if (x.type === 'battle' && x.data && !x.data.turnedBack && x.data.winner) {
    const d = x.data;
    const side = d.perspective === 'attacker' ? 'attacker' : 'defender';
    out.outcome = d.winner === side ? 'won' : d.winner === 'draw' ? 'drew' : 'lost';
    if (d.retreatedAfterRound != null && side === 'attacker') out.outcome = 'lost';
    // only this player's own dead: in a joint raid or as an ally, not the whole side's
    if (d.jointIndex != null) out.antsLost = sum(d.joint?.members?.[d.jointIndex]?.lost);
    else if (d.perspective === 'ally') out.antsLost = sum(d.defender?.allies?.[d.allyIndex ?? -1]?.lost);
    else out.antsLost = sum(d[side]?.lost);
  }
  return out;
}

/** Every report filed after `since`, newest first, reading back page by page. */
async function reportsSince(since: number): Promise<AwayReport[]> {
  const out: AwayReport[] = [];
  let before = 0;
  while (out.length < AWAY_MAX_REPORTS) {
    const r = await api.get<ReportsResponse>(`/api/reports?limit=100${before ? `&before=${before}` : ''}`);
    const fresh = r.reports.filter((x) => x.createdAt > since);
    out.push(...fresh.map(toAway));
    if (fresh.length < r.reports.length || r.reports.length < 100) break;
    before = r.reports[r.reports.length - 1].id;
  }
  return out;
}

const keyFor = (playerId: number) => `hormigas.seen.${playerId}`;

function read(key: string): Snapshot | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Snapshot) : null;
  } catch {
    return null;
  }
}

function write(key: string, s: Snapshot) {
  try {
    localStorage.setItem(key, JSON.stringify(s));
  } catch {
    /* storage unavailable: no summary, nothing else breaks */
  }
}

function levelUps(before: Record<string, number>, after: Record<string, number>) {
  return Object.keys(after)
    .filter((id) => (after[id] ?? 0) > (before[id] ?? 0))
    .map((id) => ({ id, from: before[id] ?? 0, to: after[id] }));
}

export function useAway(state: ServerState | null, colony: ServerColony | null, now: number) {
  const [summary, setSummary] = useState<AwaySummary | null>(null);
  const latest = useRef({ state, colony, now });
  latest.current = { state, colony, now };
  const checked = useRef(false);

  const snap = useCallback((): Snapshot | null => {
    const { state: s, colony: c, now: t } = latest.current;
    if (!s || !c) return null;
    return { at: Math.max(t, s.serverNow), colonyId: c.id, chambers: { ...c.chambers }, research: { ...s.player.research }, resources: { ...c.resources } };
  }, []);

  /** Compare the stored snapshot with now; show a summary if the player was gone long enough. */
  const check = useCallback(async () => {
    const { state: s, colony: c } = latest.current;
    if (!s || !c) return;
    // the server's clock from the state just fetched: a phone freezes the page's own 1-second clock
    // while the game is in the background, so the local "now" would say no time had passed
    const t = s.serverNow;
    const before = read(keyFor(s.player.id));
    const cur = snap();
    if (cur) write(keyFor(s.player.id), cur);
    if (!before || t - before.at < AWAY_MIN_MS) return;
    let reports: AwaySummary['reports'] = [];
    try {
      reports = await reportsSince(before.at);
    } catch {
      /* show the rest anyway */
    }
    const same = before.colonyId === c.id;
    const stores = Object.fromEntries(RESOURCE_IDS.map((r) => [r, same ? Math.floor(c.resources[r] - before.resources[r]) : 0])) as Resources;
    const out: AwaySummary = {
      since: before.at,
      chambers: same ? levelUps(before.chambers, c.chambers) : [],
      research: levelUps(before.research, s.player.research),
      stores,
      reports,
    };
    const anything = out.chambers.length || out.research.length || out.reports.length || RESOURCE_IDS.some((r) => stores[r] !== 0);
    if (anything) setSummary(out);
  }, [snap]);

  // first state of the session, and the first fresh state after coming back into view: compare with the last visit
  const recheck = useRef(false);
  useEffect(() => {
    if (!state || !colony) return;
    if (checked.current && !recheck.current) return;
    checked.current = true;
    recheck.current = false;
    check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  // keep the snapshot fresh while the game is in view; compare again when it comes back into view
  useEffect(() => {
    if (!state) return;
    const key = keyFor(state.player.id);
    // background tabs keep polling, so only save while in view, and once more on the way out
    const save = (force = false) => {
      if (!force && document.visibilityState !== 'visible') return;
      const s = snap();
      if (s) write(key, s);
    };
    // on return, wait for the refresh the game does on becoming visible, then compare with fresh data
    const onVis = () => {
      if (document.visibilityState === 'visible') recheck.current = true;
      else save(true);
    };
    const onHide = () => save(true);
    const t = setInterval(save, 30_000);
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', onHide);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onHide);
    };
  }, [state?.player.id, snap, check]);

  return { away: summary, dismissAway: () => setSummary(null) };
}
