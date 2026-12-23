import { CHAMBERS, spaceMax, spaceUsed, type ChamberId } from '@hormigas/shared';
import { api } from '../api';
import { useGame } from '../game';
import { fmtDuration } from '../format';
import { chamberEffect } from '../describe';
import { CHAMBER_BLURB } from '../text';
import { chamberPlan, plannedDigs } from '../chamberPlan';
import { Cost, Countdown, Panel, Pic } from '../components/ui';

const GROUPS: { title: string; ids: ChamberId[] }[] = [
  { title: 'Food & workforce', ids: ['leaf_garden', 'hunting_grounds', 'aphid_pasture', 'nursery'] },
  { title: 'Storage', ids: ['granary', 'larder', 'nectar_cellar', 'honeypot_gallery'] },
  { title: 'Colony', ids: ['queen_chamber', 'brood_hall', 'pheromone_chamber', 'excavation_works'] },
];

export function Chambers() {
  const { colony, state, act, now } = useGame();
  if (!colony || !state) return null;
  const research = state.player.research;
  const used = spaceUsed(colony.chambers);
  const max = spaceMax(colony.baseSpace, research);
  const job = colony.buildJob;
  const planned = plannedDigs(colony, state, now);
  const unplan = (index: number) => act(() => api.post(`/api/colonies/${colony.id}/plan/cancel`, { index }), 'Planned dig removed.');

  return (
    <div className="stack">
      <Panel
        title="Chambers"
        actions={
          <span className="muted" title="Each chamber level takes one unit of space">
            Space {used}/{max}
          </span>
        }
      >
        {job ? (
          <div className="active-job">
            <div>
              <strong>Digging {CHAMBERS[job.chamber as ChamberId].name}</strong> to level {job.level}
            </div>
            <Countdown startAt={job.startAt} endAt={job.endAt} />
            <button className="btn ghost small" onClick={() => act(() => api.post(`/api/colonies/${colony.id}/build/cancel`), 'Construction cancelled. Resources refunded.')}>
              Cancel
            </button>
          </div>
        ) : planned.length ? null : (
          <p className="muted">Your diggers are idle. Pick a chamber to expand.</p>
        )}
        {planned.map((p) => (
          <div key={p.index} className="active-job planned-job">
            <div>
              <strong>{p.waiting && p.index === 0 ? 'Planned' : 'Next'}: {CHAMBERS[p.id].name}</strong> to level {p.level}
              <div className="muted small">{p.note}</div>
            </div>
            <button className="btn ghost small" onClick={() => unplan(p.index)}>
              Remove
            </button>
          </div>
        ))}
      </Panel>

      {GROUPS.map((g) => (
        <Panel key={g.title} title={g.title}>
          <ul className="rows">
            {g.ids.map((id) => {
              const { level, next, locked, cost, secs, blocked, dig, plan } = chamberPlan(colony, state, id);
              return (
                <li key={id} className={`row has-pic${locked ? ' locked' : ''}`}>
                  <Pic kind="chamber" id={id} />
                  <div className="row-main">
                    <div className="row-title">
                      <h3>{CHAMBERS[id].name}</h3>
                      {level > 0 && <span className="level">Lv {level}</span>}
                    </div>
                    <p className="blurb">{CHAMBER_BLURB[id]}</p>
                    {!locked && (
                      <p className="effect">
                        {level > 0 && CHAMBERS[id].effect.type !== 'gate' && <span>{chamberEffect(id, level, colony, state.player.research, state.world.speed)}</span>}
                        <span className="next">
                          {level > 0 ? 'Next: ' : 'At level 1: '}
                          {chamberEffect(id, next, colony, state.player.research, state.world.speed)}
                        </span>
                      </p>
                    )}
                  </div>
                  <div className="row-side">
                    {locked ? (
                      <span className="req">{blocked}</span>
                    ) : (
                      <>
                        <Cost cost={cost} have={colony.resources} />
                        <span className="time">{fmtDuration(secs * 1000)}</span>
                        <span className="dig-buttons">
                          {dig && (
                            <button
                              className="btn primary"
                              disabled={!!dig.blocked}
                              title={dig.blocked || undefined}
                              onClick={() => act(() => api.post(`/api/colonies/${colony.id}/build`, { chamber: id }))}
                            >
                              {level === 0 ? 'Build' : `Dig level ${dig.next}`}
                            </button>
                          )}
                          {plan && (
                            <button
                              className={dig ? 'btn' : 'btn primary'}
                              disabled={!!plan.blocked}
                              title={plan.blocked || 'Starts on its own when the diggers are free and the stores can pay. Nothing is paid until then.'}
                              onClick={() => act(() => api.post(`/api/colonies/${colony.id}/plan`, { chamber: id }), dig ? `Planned: ${CHAMBERS[id].name} ${plan.next} starts on its own when the stores can pay.` : `Planned: ${CHAMBERS[id].name} ${plan.next} digs next.`)}
                            >
                              {`Plan level ${plan.next}`}
                            </button>
                          )}
                        </span>
                        {blocked && <span className="why">{blocked}</span>}
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </Panel>
      ))}
    </div>
  );
}
