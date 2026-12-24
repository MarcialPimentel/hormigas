// Grows Packet Patch's plants with Packet Patch's own code and data, at the commit in plants.json, thins them out and
// writes them for Hormigas. How to run it and add a plant: notes.md.
//   node art/packet-patch/flowers/export.mjs [path to the packet-patch folder]
// It only reads that folder (`git show`), and draws in a headless browser.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = resolve(HERE, '../../..');
const OUT = join(ROOT, 'client/src/components/three');
const cfg = JSON.parse(readFileSync(join(HERE, 'plants.json'), 'utf8'));
const { repo, commit, plants, keep } = cfg;

/** Beside this repo's main folder, wherever this worktree is. */
function findPacketPatch() {
  if (process.argv[2]) return resolve(process.argv[2]);
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: HERE, encoding: 'utf8' }).trim();
  return resolve(common, '../../packet-patch');
}
const from = findPacketPatch();
if (!existsSync(from)) throw new Error(`No packet-patch folder at ${from}. Give its path as the first argument.`);
const show = (file) => execFileSync('git', ['show', `${commit}:${file}`], { cwd: from, encoding: 'utf8' });

// ---------- Packet Patch's code, bundled with Hormigas's three.js
const tmp = mkdtempSync(join(tmpdir(), 'packet-plants-'));
let result;
try {
  for (const f of ['src/world/plant-model.ts', 'src/core/plants.ts', 'src/data/plants.json', 'src/theme.ts']) {
    mkdirSync(dirname(join(tmp, f)), { recursive: true });
    writeFileSync(join(tmp, f), show(f));
  }
  writeFileSync(join(tmp, 'entry.ts'), "export { buildPlant } from './src/world/plant-model';\nexport { plant } from './src/core/plants';\nexport * as THREE from 'three';\n");
  const js = await build({
    entryPoints: [join(tmp, 'entry.ts')], bundle: true, write: false, format: 'iife', globalName: 'PP', logLevel: 'error',
    alias: { three: join(ROOT, 'node_modules/three/build/three.module.js') },
    plugins: [{ name: 'no-fonts', setup(b) { b.onResolve({ filter: /^@fontsource/ }, (a) => ({ path: a.path, namespace: 'empty' })); b.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: '' })); } }],
  });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true, args: ['--mute-audio'] });
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ content: js.outputFiles[0].text });
    result = await page.evaluate(harvest, { ids: plants, keep });
  } finally {
    await browser.close();
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

const { sheet, ...models } = result;
writeFileSync(join(OUT, 'packet-flowers.webp'), Buffer.from(sheet.split(',')[1], 'base64'));
writeFileSync(join(OUT, 'packet-flowers.json'), JSON.stringify({ source: { repo, commit }, ...models }) + '\n');
for (const p of models.plants) console.log(`${p.name.padEnd(18)} ${String(p.full).padStart(6)} triangles in Packet Patch, ${p.i.length / 3} here (${p.ink / 3} outlined)`);

/** Runs in the page: grow each plant in full bloom, keep the chosen points, and put the petal prints on one sheet. */
async function harvest({ ids, keep }) {
  const { buildPlant, plant, THREE } = window.PP;
  const INK = '#1c0f08', CELL = 128, PAD = 3, COLS = 4;
  const SLIM = ['daisy', 'sunflower', 'dahlia', 'protea']; // many narrow petals, so fewer points in each
  const kinds = Object.fromEntries(Object.entries(keep).filter(([k]) => k !== '$comment'));
  // the sheet: cell 0 is plain with an inked edge (leaves) and a plain middle (everything of one colour)
  const cells = [{ w: 1, draw: (x) => { x.fillStyle = '#fff'; x.fillRect(0, 0, CELL, CELL); }, edge: true }];
  const cellOf = new Map();
  const v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  const out = [];
  for (const id of ids) {
    const def = plant(id), model = buildPlant(def);
    model.setOpen(1);
    model.group.updateMatrixWorld(true);
    const solid = [], thin = [];
    let full = 0;
    model.group.traverse((o) => {
      if (!o.isMesh || !o.visible) return;
      const g = o.geometry, P = g.attributes.position, N = g.attributes.normal, UV = g.attributes.uv, map = o.material.map, copies = o.isInstancedMesh ? o.count : 1;
      full += (g.index.count / 3) * copies;
      const t = g.type, para = g.parameters ?? {};
      if (t === 'CylinderGeometry') return; // the hair-thin stalks under the pollen
      const kind = t === 'TubeGeometry' ? 'stem' : t === 'LatheGeometry' ? 'bell'
        : t === 'SphereGeometry' ? { 18: 'heart', 10: 'bell knob', 8: 'pollen' }[para.widthSegments]
        : !map ? 'leaf' : SLIM.includes(def.form) ? 'slim petal' : 'petal';
      const k = kinds[kind];
      if (!k) throw new Error(`${id}: no "keep" rule for a ${t}`);
      const [R, C] = k.grid.split('x').map(Number);
      if (R * C !== P.count) throw new Error(`${id}: a ${kind} is ${P.count} points, not ${k.grid}: Packet Patch's shapes changed, update plants.json`);
      if (map && !cellOf.has(map.uuid)) {
        const img = map.image;
        cellOf.set(map.uuid, cells.length);
        cells.push({ w: img.width / img.height, edge: kind !== 'bell', draw: (x, w) => x.drawImage(img, 0, 0, w, CELL) });
      }
      const cell = map ? cellOf.get(map.uuid) : 0;
      const colour = map ? '#ffffff' : '#' + o.material.color.getHexString();
      for (let q = 0; q < copies; q++) {
        const m = o.matrixWorld.clone();
        if (o.isInstancedMesh) { const im = new THREE.Matrix4(); o.getMatrixAt(q, im); m.multiply(im); }
        const nm = new THREE.Matrix3().getNormalMatrix(m);
        const part = { colour, cell, p: [], uv: [], i: [] };
        for (const r of k.rows) for (const s of k.cols) {
          const j = r * C + s;
          v.fromBufferAttribute(P, j).applyMatrix4(m);
          part.p.push(v.x, v.y, v.z);
          // one-colour solids take the plain middle of cell 0
          part.uv.push(...(map || kind === 'leaf' ? [UV.getX(j), UV.getY(j)] : [0.5, 0.5]));
        }
        const W = k.cols.length, at = (j, w) => w.fromArray(part.p, j * 3);
        const tri = (x, y, z) => {
          at(x, a); at(y, b); at(z, c);
          const area = b.clone().sub(a).cross(c.clone().sub(a));
          if (area.length() < 1e-5) return; // folded flat, like the point of a petal
          const real = (j) => k.rows[Math.floor(j / W)] * C + k.cols[j % W];
          n.fromBufferAttribute(N, real(x)).add(v.fromBufferAttribute(N, real(y))).add(v.fromBufferAttribute(N, real(z))).applyMatrix3(nm);
          part.i.push(...(area.dot(n) >= 0 ? [x, y, z] : [x, z, y])); // facing the way the full shape faces
        };
        for (let r = 0; r < k.rows.length - 1; r++) for (let s = 0; s < W - 1; s++) {
          const x = r * W + s;
          tri(x, x + 1, x + W); tri(x + 1, x + W + 1, x + W);
        }
        (k.ink ? solid : thin).push(part);
      }
    });
    out.push({ id, name: def.name, full, solid, thin });
  }

  // ---------- lay the prints out, each with a dark edge like the ants' ink line
  const cv = document.createElement('canvas'), spots = [];
  let cx = 0, cy = 0;
  for (const cell of cells) {
    if (cx + cell.w > COLS) { cx = 0; cy++; }
    spots.push({ x: cx * CELL, y: cy * CELL, w: cell.w * CELL });
    cx += cell.w;
  }
  cv.width = COLS * CELL; cv.height = CELL * 2 ** Math.ceil(Math.log2(cy + 1));
  const x = cv.getContext('2d');
  cells.forEach((cell, k) => {
    const s = spots[k], t = document.createElement('canvas');
    t.width = s.w; t.height = CELL;
    const y = t.getContext('2d');
    cell.draw(y, s.w);
    if (cell.edge) {
      y.fillStyle = INK;
      y.fillRect(0, 0, 7, CELL); y.fillRect(s.w - 7, 0, 7, CELL); y.fillRect(0, 0, s.w, 5);
    }
    // stretched to the cell's rim first, so neighbours never bleed in when it's drawn small
    x.drawImage(t, s.x, s.y, s.w, CELL);
    x.drawImage(t, s.x + PAD, s.y + PAD, s.w - PAD * 2, CELL - PAD * 2);
  });
  const uvAt = (cell, u, w) => {
    const s = spots[cell];
    return [(s.x + PAD + u * (s.w - PAD * 2)) / cv.width, 1 - (s.y + PAD + (1 - w) * (CELL - PAD * 2)) / cv.height];
  };
  const plants = out.map(({ id, name, full, solid, thin }) => {
    const p = [], uv = [], i = [], colours = [];
    let ink = 0;
    for (const part of [...solid, ...thin]) {
      const base = p.length / 3, count = part.p.length / 3;
      p.push(...part.p.map((q) => Math.round(q * 1000)));
      for (let k = 0; k < count; k++) uv.push(...uvAt(part.cell, part.uv[k * 2], part.uv[k * 2 + 1]).map((q) => Math.round(q * 1000) / 1000));
      i.push(...part.i.map((q) => q + base));
      const last = colours[colours.length - 1];
      if (last && last[0] === part.colour) last[1] += count; else colours.push([part.colour, count]);
      if (solid.includes(part)) ink = i.length;
    }
    return { id, name, full, ink, colours, p, uv, i };
  });
  return { plants, sheet: cv.toDataURL('image/webp', 0.9) };
}
