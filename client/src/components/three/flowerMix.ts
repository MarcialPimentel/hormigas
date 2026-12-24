// Which flower grows where. A bed hands in its flowers' spots; some become Packet Patch flowers: common ones in small
// clumps, a rare one on its own now and then. The numbers are in flower-mix.json. The same spots and seed always give
// the same bed, so a place looks the same on every visit and to every player.
import MIX_FILE from './flower-mix.json';

export interface FlowerMix {
  daisies: number;
  common: string[];
  clump: { min: number; max: number };
  rare: Record<string, number>;
  rareApart: number;
  spacing: number;
  size: number;
  turn: number;
  nest: (string | null)[];
}
export const FLOWER_MIX: FlowerMix = MIX_FILE;

/** A flower's foot and its height. */
export interface FlowerSpot { x: number; z: number; h: number }
/** `kind` is 'daisy' or a Packet Patch plant's id; `turn` is which way a Packet Patch flower faces (0 = the front). */
export interface Planted extends FlowerSpot { kind: string; turn: number }

function rng(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One entry per spot, in the same order. Daisies never move; `clear` says where a Packet Patch flower may stand. */
export function plantBed(spots: FlowerSpot[], seed: number, clear: (x: number, z: number) => boolean = () => true, mix = FLOWER_MIX): Planted[] {
  const R = rng(seed);
  const out: Planted[] = spots.map((s) => ({ ...s, kind: 'daisy', turn: 0 }));
  const free = new Set(spots.map((_, i) => i));
  const any = () => [...free][Math.floor(R() * free.size)];
  const grown: FlowerSpot[] = [];
  const apart = (list: { x: number; z: number }[], x: number, z: number, gap: number) => list.every((s) => (s.x - x) ** 2 + (s.z - z) ** 2 > gap * gap);
  /** clear ground, not on top of another Packet Patch flower or a daisy */
  const room = (x: number, z: number, gap: number) => {
    if (!apart(grown, x, z, gap) || !clear(x, z)) return false;
    for (const i of free) if ((spots[i].x - x) ** 2 + (spots[i].z - z) ** 2 < (spots[i].h * mix.spacing * 0.7) ** 2) return false;
    return true;
  };
  const around = (p: { x: number; z: number }, d: number) => { const a = R() * Math.PI * 2; return { x: p.x + Math.cos(a) * d, z: p.z + Math.sin(a) * d }; };
  const put = (i: number, kind: string, at: { x: number; z: number }, h: number) => {
    out[i] = { x: at.x, z: at.z, h: h * mix.size, kind, turn: (R() * 2 - 1) * mix.turn };
    grown.push(out[i]);
    free.delete(i);
  };
  /** Near a free spot, the clear place with the most clear ground round it. */
  const centre = (ok: (x: number, z: number) => boolean = () => true, tries = 80) => {
    let best = { i: any(), at: null as { x: number; z: number } | null, score: -1 };
    for (let k = 0; k < tries && best.score < 8 && !(k >= 40 && best.score > 4); k++) {
      const i = k % 5 ? best.i : any(), s = spots[i], gap = s.h * mix.spacing;
      const at = around(s, R() * s.h * 2);
      if (!room(at.x, at.z, gap * 2) || !ok(at.x, at.z)) continue;
      let score = 0;
      for (let q = 0; q < 8; q++) if (room(at.x + Math.cos(q * 0.785) * gap, at.z + Math.sin(q * 0.785) * gap, gap)) score++;
      if (score > best.score) best = { i, at, score };
    }
    return { i: best.i, at: best.at ?? spots[best.i] };
  };

  let left = spots.length - Math.round(spots.length * mix.daisies);
  for (const [kind, share] of Object.entries(mix.rare)) {
    // a small bed has less than one: then it's a matter of luck, the same luck every time
    const n = Math.min(left, Math.floor(spots.length * share + R()));
    for (let k = 0; k < n; k++) {
      const others = grown.slice(), c = centre((x, z) => others.every((o) => Math.hypot(o.x - x, o.z - z) > o.h * mix.rareApart), 600);
      put(c.i, kind, c.at, spots[c.i].h);
    }
    left -= n;
  }
  const { min, max } = mix.clump;
  let deck: string[] = [];
  while (left > 0) {
    if (!deck.length) {
      deck = [...mix.common];
      for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    }
    const kind = deck.pop()!;
    let n = Math.min(left, min + Math.floor(R() * (max - min + 1)));
    // never leave a clump too small to be one
    if (left - n > 0 && left - n < min) n = left <= max ? left : left - min;
    // a few places to choose from: the one with room for the most of them wins
    let best: { i: number; h: number; feet: { x: number; z: number }[] } | null = null;
    for (let tries = 0; tries < 8 && (best?.feet.length ?? 0) < n; tries++) {
      const c = centre(), h = spots[c.i].h, gap = h * mix.spacing, feet = [c.at];
      for (let t = 0; t < 90 && feet.length < n; t++) {
        const p = around(c.at, gap * (1 + R() * 0.2 + (t % 30) * 0.03));
        if (room(p.x, p.z, gap * 0.85) && feet.every((f) => Math.hypot(f.x - p.x, f.z - p.z) > gap * 0.85)) feet.push(p);
      }
      if (!best || feet.length > best.feet.length) best = { i: c.i, h, feet };
    }
    const { i: first, h, feet } = best!, mid = feet[0];
    n = feet.length; // no room anywhere for more: a smaller clump, and the rest go in the next one
    put(first, kind, mid, h);
    for (const at of feet.slice(1)) {
      // the nearest free flower comes over to stand in the clump, so the bed stays as full as it was
      let near = -1, far = Infinity;
      for (const i of free) { const d = (spots[i].x - mid.x) ** 2 + (spots[i].z - mid.z) ** 2; if (d < far) { far = d; near = i; } }
      put(near, kind, at, h * (0.8 + R() * 0.3));
    }
    left -= n;
  }
  return out;
}
