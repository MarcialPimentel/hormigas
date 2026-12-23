// The game's wording follows the numbers in docs/data (client/src/text.ts).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHAMBER_IDS, FORAGE_OUTCOMES, RESEARCH_IDS } from '@hormigas/shared';
import * as text from '../src/text';

afterEach(() => {
  vi.doUnmock('@hormigas/shared');
  vi.resetModules();
});

/** text.ts loaded again with some data changed, as after a balance pass. */
async function textWith(change: (shared: typeof import('@hormigas/shared')) => void): Promise<typeof text> {
  vi.resetModules();
  const copy = structuredClone(await import('../../docs/data/research.json')).default;
  vi.doMock('@hormigas/shared', async (original) => {
    const shared = await original<typeof import('@hormigas/shared')>();
    const mocked = { ...shared, RESEARCH: copy.research as unknown as typeof shared.RESEARCH, FORMULAS: structuredClone(shared.FORMULAS), TRADE_DATA: structuredClone(shared.TRADE_DATA) };
    change(mocked);
    return mocked;
  });
  return import('../src/text');
}

describe('text tables', () => {
  it('has a clean line for every chamber, research and forage outcome', () => {
    for (const id of CHAMBER_IDS) expect(text.CHAMBER_BLURB[id], id).toBeTruthy();
    for (const id of FORAGE_OUTCOMES) expect(text.OUTCOME_LABEL[id], id).toBeTruthy();
    for (const id of RESEARCH_IDS) {
      expect(text.RESEARCH_BLURB[id], id).toBeTruthy();
      expect(text.RESEARCH_BLURB[id], id).not.toMatch(/undefined|NaN|null|\b0%|\d\.\d{3}/);
    }
    expect(text.SUPERCOLONY_NEEDS).not.toMatch(/undefined|NaN/);
  });

  it('follows the data when a number changes', async () => {
    const t = await textWith((s) => {
      s.RESEARCH.mandibles.effect.attackPct = 12;
      s.RESEARCH.rescue.effect.rescuePct = 7;
      s.RESEARCH.rescue.maxLevel = 4;
      s.RESEARCH.trophallaxis.effect.tradeTrailHours = 48;
      s.RESEARCH.supercolony.unlock.pheromone_chamber = 6;
      s.FORMULAS.combat.lootPctOfUnprotected = 40;
      s.TRADE_DATA.partnerShare = 0.4;
    });
    expect(t.RESEARCH_BLURB.mandibles).toContain('+12% attack per level');
    expect(t.RESEARCH_BLURB.rescue).toContain('7% of your fallen per level come home alive (up to 28%)');
    expect(t.RESEARCH_BLURB.trophallaxis).toContain('two more days per level (3 days, up to 7)');
    expect(t.RESEARCH_BLURB.raiding_columns).toContain('(up to 55%)');
    expect(t.SUPERCOLONY_NEEDS).toContain('a Pheromone Chamber at level 6, ');
    expect(t.TRADE_HOST_SHARE).toBe('another 40%');
  });
});
