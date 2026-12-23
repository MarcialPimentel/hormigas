// In-game battle preview: runs the same combat code as the server against your latest scout report.
import { useEffect, useMemo, useState } from 'react';
import { counterHintText, counterHints, groundDefensePct, groupCargo, presentUnits, previewBattle, terrainForSpot, type Coords, type Intel, type IntelResponse, type UnitCounts } from '@hormigas/shared';
import { api } from '../api';
import { useGame } from '../game';
import { fmtDuration, fmtNum } from '../format';

/** Your latest scout report on a spot (undefined while loading, null when there's none). */
export function useIntel(target: Coords): Intel | null | undefined {
  const [intel, setIntel] = useState<Intel | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setIntel(undefined);
    const t = setTimeout(() => {
      api
        .get<IntelResponse>(`/api/intel?region=${target.region}&patch=${target.patch}&spot=${target.spot}`)
        .then((r) => live && setIntel(r.intel))
        .catch(() => live && setIntel(null));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [target.region, target.patch, target.spot]);
  return intel;
}

/**
 * Win / draw / lose against the latest scout report. `npcSite` is a wild nest, herd or windfall: no player ground
 * to dig into (the server's resolveRaid gives NPC spots no ground bonus). `claim` is a fight over a windfall: the
 * winners stay to haul it, so there's no loot to carry home.
 */
export function BattlePreview({ target, units, retreatPct = 0, npcSite = false, claim = false, alongside, joint = false }: {
  target: Coords; units: UnitCounts; retreatPct?: number; npcSite?: boolean; claim?: boolean;
  /** a joint raid: the armies already in it fight beside yours (their research unknown, so counted unboosted) */
  alongside?: { name: string; units: UnitCounts }[];
  /** a joint raid: losses are the whole joint army's, and loot is split, so it isn't shown */
  joint?: boolean;
}) {
  const { state, now } = useGame();
  const intel = useIntel(target);

  const unitsKey = JSON.stringify(units) + JSON.stringify(alongside ?? []);
  const preview = useMemo(() => {
    if (!intel || !state || presentUnits(units).length === 0) return null;
    const d = intel.data;
    return previewBattle(
      { units, research: state.player.research, retreatPct, allies: (alongside ?? []).map((a) => ({ units: a.units, research: {} })) },
      // allied soldiers holding position fight too; their research is unknown, so count them unboosted
      // a player colony's ground counts too (Sandy Soil's walls crumble); wild nests keep their own
      { units: d.units ?? {}, defenses: d.defenses ?? {}, groundDefensePct: d.wild || npcSite ? 0 : groundDefensePct(terrainForSpot(target.spot)), research: d.research ?? {}, allies: d.garrison ? [{ units: d.garrison, research: {} }] : [] },
      { defenderResources: d.resources, protectedEach: d.protectedEach ?? 0, cargoOf: (u) => groupCargo(u), wild: !!d.wild },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intel, unitsKey, retreatPct, npcSite, state?.player.research, target.spot]);

  if (intel === undefined) return <div className="preview muted small">Checking your scout reports…</div>;
  if (intel === null)
    return (
      <div className="preview">
        <strong>Battle odds unknown: no scout report {claim ? 'on whoever holds it' : 'on this colony'}.</strong>
        <p className="muted small">Scout it first to see your odds before you commit an army.</p>
      </div>
    );

  const d = intel.data;
  const unknown: string[] = [];
  if (!d.units) unknown.push('units');
  if (!d.defenses) unknown.push('defenses');
  if (!d.research) unknown.push('research bonuses');
  const age = now - intel.at;

  return (
    <div className="preview">
      <div className="preview-head">
        <strong>{joint ? (alongside?.length ? `Battle preview with ${alongside.map((a) => a.name).join(', ')}` : 'Battle preview (your army so far)') : 'Battle preview'}</strong>
        <span className="muted small">from a scout report {fmtDuration(age)} old</span>
      </div>
      {!preview ? (
        <p className="muted small">Choose units to see your odds.</p>
      ) : (
        <>
          <div className="odds" role="img" aria-label={`Win ${Math.round(preview.winRate * 100)}%, draw ${Math.round(preview.drawRate * 100)}%, lose ${Math.round(preview.lossRate * 100)}%`}>
            <span className="win" style={{ flexGrow: preview.winRate }} />
            <span className="draw" style={{ flexGrow: preview.drawRate }} />
            <span className="loss" style={{ flexGrow: preview.lossRate }} />
          </div>
          <dl className="summary tight">
            <div><dt>Win</dt><dd>{Math.round(preview.winRate * 100)}%</dd></div>
            <div><dt>Draw</dt><dd>{Math.round(preview.drawRate * 100)}%</dd></div>
            <div><dt>Lose</dt><dd>{Math.round(preview.lossRate * 100)}%{preview.retreatRate > 0 ? ` (fall back ${Math.round(preview.retreatRate * 100)}%)` : ''}</dd></div>
            <div><dt>{joint ? 'Joint army losses' : 'Your losses'}</dt><dd>~{fmtNum(preview.avgAttackerLossValue)}</dd></div>
            <div><dt>Their losses</dt><dd>~{fmtNum(preview.avgDefenderLossValue)}</dd></div>
            {claim ? (
              <div><dt>If you win</dt><dd>they hold it</dd></div>
            ) : joint ? (
              <div><dt>Loot if you win</dt><dd>split by army</dd></div>
            ) : (
              <div><dt>Loot if you win</dt><dd>~{fmtNum(preview.avgLootOnWin)}</dd></div>
            )}
          </dl>
          {/* who in their colony counters what you're sending (docs/05-castes-units.md) */}
          {counterHints(units, d.units ?? {}, d.defenses ?? {}).map((h) => (
            <p key={h.lost} className="small counter-hint">{counterHintText(h).replace('cut down your', 'will cut down your')}</p>
          ))}
          <p className="muted small">
            Based on {preview.runs} simulated battles.
            {unknown.length > 0 && ` Your scouts didn't see their ${unknown.join(', ')} — the real fight may be harder.`}
            {age > 3600_000 && ' This report is over an hour old; things may have changed.'}
          </p>
        </>
      )}
    </div>
  );
}
