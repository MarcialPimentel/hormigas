// Flowers from Packet Patch, another of Marz's games, growing among the garden daisies. They're the same plants: grown
// by Packet Patch's own code, thinned out and saved in packet-flowers.json with their petal prints in
// packet-flowers.webp (art/packet-patch/flowers/). Drawn like the ants: toon bands, evenly lit like the
// aphids' poppy so every marking keeps its colour, with the ink line.
import * as THREE from 'three';
import data from './packet-flowers.json';
import sheetUrl from './packet-flowers.webp?url';
import { toonBands } from '../nest3d/ants3d';
import { createGardenFlowers } from './gardenFlower';
import type { Planted } from './flowerMix';
import { inkPropMaterial, toonPropMaterial } from './toonModel';

type Wrap = <M extends THREE.Material>(m: M) => M;
/** Points are in thousandths of a daisy's height; `ink` is how many of the indexes (from the first) get the ink outline. */
interface PlantData { id: string; name: string; ink: number; colours: (string | number)[][]; p: number[]; uv: number[]; i: number[] }
/** facing the sky catches the full sun, so dim the prints back to Packet Patch's own colours in daylight */
const TONE = 0.9;
const PLANTS = data.plants as PlantData[];
export const PACKET_FLOWERS = PLANTS.map(({ id, name }) => ({ id, name }));

function geometry(d: PlantData) {
  const g = new THREE.BufferGeometry(), col = new Float32Array(d.p.length), c = new THREE.Color();
  let k = 0;
  for (const [hex, n] of d.colours) {
    c.set(hex as string);
    for (let j = 0; j < (n as number); j++) { col[k++] = c.r; col[k++] = c.g; col[k++] = c.b; }
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(d.p.map((x) => x / 1000), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(d.uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(d.i);
  g.computeVertexNormals();
  // petals and leaves are thin sheets seen from both sides, so they're lit as if they mostly faced the sky (like the
  // poppy): otherwise a tulip's cup is all shade. The solid parts keep their own shape for the outline shell.
  const N = g.attributes.normal, solid = Math.max(-1, ...d.i.slice(0, d.ink));
  const v = new THREE.Vector3();
  for (let j = solid + 1; j < N.count; j++) {
    v.fromBufferAttribute(N, j);
    if (v.y < 0) v.negate();
    v.y += 1.2;
    v.normalize();
    N.setXYZ(j, v.x, v.y, v.z);
  }
  g.computeBoundingSphere();
  // the outline shell shares the points and draws only the solid parts
  const ink = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(g.attributes)) ink.setAttribute(name, a);
  ink.setIndex(d.i.slice(0, d.ink));
  ink.boundingSphere = g.boundingSphere;
  return { g, ink };
}

/** Packet Patch's plants, one geometry each (made when first asked for) and one set of materials per scene. */
export function createPacketFlowers(wrap: Wrap = (m) => m) {
  const bands = toonBands();
  // the prints take a moment to arrive: nothing is drawn until then, rather than black flowers
  const sheet = new THREE.TextureLoader().load(sheetUrl, () => { mat.visible = ink.visible = true; });
  sheet.colorSpace = THREE.SRGBColorSpace;
  sheet.anisotropy = 4;
  const toon = toonPropMaterial(bands, THREE.DoubleSide, 'packet-flower', undefined, true);
  toon.map = sheet;
  toon.color.setScalar(TONE);
  // both sides of a petal take the same light (see `geometry`), so the back isn't turned away from the sun
  const shade = toon.onBeforeCompile;
  toon.onBeforeCompile = (sh, r) => {
    shade.call(toon, sh, r);
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal *= faceDirection;');
  };
  const mat = wrap(toon), ink = wrap(inkPropMaterial('packet-flower', 0.008));
  mat.visible = ink.visible = false;
  const made = new Map<string, ReturnType<typeof geometry>>();
  return {
    /** n copies of one plant, standing on y = 0; place each with `set(i, matrix)`. */
    many(id: string, n: number, shadows = true) {
      const d = PLANTS.find((p) => p.id === id);
      if (!d) throw new Error(`No Packet Patch flower called "${id}"`);
      if (!made.has(id)) made.set(id, geometry(d));
      const geo = made.get(id)!;
      const a = new THREE.InstancedMesh(geo.g, mat, n), o = new THREE.InstancedMesh(geo.ink, ink, n);
      a.castShadow = shadows;
      const group = new THREE.Group();
      group.add(a, o);
      return {
        group,
        meshes: [a, o],
        set(i: number, m: THREE.Matrix4) { a.setMatrixAt(i, m); o.setMatrixAt(i, m); },
        done() { for (const x of [a, o]) { x.instanceMatrix.needsUpdate = true; x.computeBoundingSphere(); } },
      };
    },
    dispose() {
      for (const { g, ink: i } of made.values()) { g.dispose(); i.dispose(); }
      for (const d of [bands, sheet, mat, ink]) d.dispose();
    },
  };
}

/** Daisies and Packet Patch flowers together: grows a bed planned by flowerMix.ts. */
export function createFlowerBeds(wrap: Wrap = (m) => m) {
  const daisies = createGardenFlowers(wrap), packets = createPacketFlowers(wrap);
  return {
    /** `matrix` places flower i; `petal` is its colour if it's a daisy. */
    grow(plants: Planted[], matrix: (p: Planted, i: number) => THREE.Matrix4, petal: (i: number) => string, shadows = true) {
      const kinds = new Map<string, number[]>();
      plants.forEach((p, i) => kinds.set(p.kind, [...(kinds.get(p.kind) ?? []), i]));
      const group = new THREE.Group(), meshes: THREE.InstancedMesh[] = [];
      for (const [kind, list] of kinds) {
        const made = kind === 'daisy' ? daisies.many(list.length, shadows) : packets.many(kind, list.length, shadows);
        list.forEach((i, k) => made.set(k, matrix(plants[i], i), petal(i)));
        made.done();
        group.add(made.group);
        meshes.push(...made.meshes);
      }
      return { group, meshes, dispose: () => meshes.forEach((m) => m.dispose()) };
    },
    dispose() { daisies.dispose(); packets.dispose(); },
  };
}
