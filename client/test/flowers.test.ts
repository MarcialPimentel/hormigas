// Packet Patch's flowers in the beds (three/flowerMix.ts, three/packetFlowers.ts): the exported plants are sound, and a
// bed keeps to the numbers in flower-mix.json and looks the same every time.
import { describe, expect, it } from 'vitest';
import data from '../src/components/three/packet-flowers.json';
import picks from '../../art/packet-patch/flowers/plants.json';
import { FLOWER_MIX, plantBed, type FlowerSpot, type Planted } from '../src/components/three/flowerMix';

const ids = data.plants.map((p) => p.id);
/** a bed the size of the Old Garden */
const bed = (n = 350, seed = 1): FlowerSpot[] => {
  let s = seed;
  const R = () => (s = (s * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: n }, () => ({ x: R() * 900, z: R() * 750, h: 18 + R() * 9 }));
};
const count = (b: Planted[]) => b.reduce<Record<string, number>>((n, p) => ({ ...n, [p.kind]: (n[p.kind] ?? 0) + 1 }), {});

describe("Packet Patch's flowers", () => {
  it('are the plants that were picked, from the commit on record', () => {
    expect(ids).toEqual(picks.plants);
    expect(data.source).toEqual({ repo: picks.repo, commit: picks.commit });
    expect(data.plants.map((p) => p.name)).toContain('Peacock Anemone');
  });
  it.each(data.plants.map((p) => [p.name, p] as const))('%s is whole and light', (_, p) => {
    const points = p.p.length / 3;
    expect(p.uv).toHaveLength(points * 2);
    expect(p.colours.reduce((n, c) => n + Number(c[1]), 0)).toBe(points);
    expect(Math.max(...p.i)).toBeLessThan(points);
    expect(Math.min(...p.i)).toBeGreaterThanOrEqual(0);
    expect(p.i.length % 3).toBe(0);
    expect(p.ink % 3).toBe(0);
    expect(p.ink).toBeGreaterThan(0);
    expect(Math.min(...p.uv)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...p.uv)).toBeLessThanOrEqual(1);
    // a bed holds hundreds, so a flower stays near the daisy's 373 triangles
    expect(p.i.length / 3).toBeLessThanOrEqual(600);
  });
  it('are all used, and every flower the mix names exists', () => {
    const named = [...FLOWER_MIX.common, ...Object.keys(FLOWER_MIX.rare)];
    expect([...named].sort()).toEqual([...ids].sort());
    for (const id of FLOWER_MIX.nest) if (id) expect(ids).toContain(id);
  });
});

describe('a flowerbed', () => {
  it('is the same every time, and different with another seed', () => {
    expect(plantBed(bed(), 2)).toEqual(plantBed(bed(), 2));
    expect(plantBed(bed(), 2)).not.toEqual(plantBed(bed(), 3));
  });
  it('has the mix in the data', () => {
    const n = 350, got = count(plantBed(bed(n), 2));
    expect(got.daisy).toBe(Math.round(n * FLOWER_MIX.daisies));
    for (const [id, share] of Object.entries(FLOWER_MIX.rare)) expect(Math.abs(got[id] - n * share)).toBeLessThan(1);
    const rare = Object.keys(FLOWER_MIX.rare).reduce((a, id) => a + got[id], 0);
    const each = (n - got.daisy - rare) / FLOWER_MIX.common.length;
    for (const id of FLOWER_MIX.common) expect(Math.abs(got[id] - each)).toBeLessThanOrEqual(FLOWER_MIX.clump.max + 1);
  });
  it('leaves the daisies where they were', () => {
    const spots = bed();
    plantBed(spots, 2).forEach((p, i) => p.kind === 'daisy' && expect(p).toMatchObject(spots[i]));
  });
  it('grows the common ones in clumps', () => {
    const b = plantBed(bed(), 2), common = b.filter((p) => FLOWER_MIX.common.includes(p.kind));
    const alone = common.filter((p) => !common.some((q) => q !== p && q.kind === p.kind && Math.hypot(q.x - p.x, q.z - p.z) < 40));
    expect(alone).toHaveLength(0);
  });
  it('keeps off ground that must stay clear', () => {
    const clear = (x: number, z: number) => Math.hypot((x % 100) - 50, (z % 100) - 50) > 30;
    for (const p of plantBed(bed(), 2, clear)) if (p.kind !== 'daisy') expect(clear(p.x, p.z)).toBe(true);
  });
  it('never stands a Packet Patch flower on top of a daisy, or two rare ones together', () => {
    const b = plantBed(bed(), 2), guests = b.filter((p) => p.kind !== 'daisy'), daisies = b.filter((p) => p.kind === 'daisy');
    const gap = (a: Planted, c: Planted) => Math.hypot(a.x - c.x, a.z - c.z);
    for (const g of guests) for (const d of daisies) expect(gap(g, d)).toBeGreaterThan(8);
    const rare = guests.filter((p) => p.kind in FLOWER_MIX.rare);
    for (const a of rare) for (const c of rare) if (a !== c) expect(gap(a, c)).toBeGreaterThan(a.h * FLOWER_MIX.rareApart * 0.8);
  });
  it('shows the rare one in only some small beds', () => {
    const rare = Object.keys(FLOWER_MIX.rare)[0];
    const beds = Array.from({ length: 200 }, (_, seed) => plantBed(bed(24), seed + 1));
    const lucky = beds.filter((b) => b.some((p) => p.kind === rare)).length;
    expect(lucky).toBeGreaterThan(20);
    expect(lucky).toBeLessThan(90);
    for (const b of beds) expect(b.filter((p) => p.kind === 'daisy')).toHaveLength(Math.round(24 * FLOWER_MIX.daisies));
  });
});
