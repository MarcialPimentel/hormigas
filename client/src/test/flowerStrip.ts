// The test scene's flower row: every flower the 3D maps can grow, side by side and named, drawn with the maps' own code.
import * as THREE from 'three';
import { createFlowerBeds, PACKET_FLOWERS } from '../components/three/packetFlowers';
import { FLOWER_COLOURS } from '../components/three/gardenFlower';
import { FLOWER_MIX } from '../components/three/flowerMix';

export interface FlowerInRow { kind: string; label: string; petal: string }
export const FLOWER_ROW: FlowerInRow[] = [
  ...['Pink', 'Yellow', 'White', 'Lilac', 'Orange'].map((c, i) => ({ kind: 'daisy', label: `${c} daisy`, petal: FLOWER_COLOURS[i] })),
  ...PACKET_FLOWERS.map((p) => ({ kind: p.id, label: p.id in FLOWER_MIX.rare ? `${p.name} (rare)` : p.name, petal: '#ffffff' })),
];
const GAP = 1.45;

export interface FlowerStrip { set(o: { spin?: boolean }): void; dispose(): void }

export function createFlowerStrip(host: HTMLElement, labels: HTMLElement): FlowerStrip {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.domElement.className = 'ts-lineup-canvas';
  host.prepend(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#E8DCC4');
  const camera = new THREE.PerspectiveCamera(20, 1, 0.1, 200);
  scene.add(new THREE.HemisphereLight('#FFF6E0', '#6B5440', 1.6));
  const sun = new THREE.DirectionalLight('#FFF2D6', 2.2);
  sun.position.set(3, 6, 4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 1024);
  Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 4, bottom: -4 });
  scene.add(sun);
  const width = (FLOWER_ROW.length - 1) * GAP;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(width + 30, 12), new THREE.MeshStandardMaterial({ color: '#CDB58E', roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const beds = createFlowerBeds(), m = new THREE.Matrix4();
  const xOf = (i: number) => -width / 2 + i * GAP;
  let spin = false, turn = 0;
  const plant = () => beds.grow(
    FLOWER_ROW.map((f, i) => ({ kind: f.kind, x: xOf(i), z: 0, h: 1, turn })),
    (p) => m.makeRotationY(p.turn).setPosition(p.x, 0, p.z),
    (i) => FLOWER_ROW[i].petal,
  );
  let row = plant();
  scene.add(row.group);
  const tags = FLOWER_ROW.map((f) => {
    const el = document.createElement('div');
    el.className = 'ts-lineup-tag';
    el.textContent = f.label;
    labels.append(el);
    return el;
  });

  const v = new THREE.Vector3();
  const resize = () => {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const tan = Math.tan((camera.fov * Math.PI) / 360), fit = Math.max((width / 2 + 1.5) / tan / camera.aspect, 1.05 / tan);
    camera.position.set(0, fit * 0.5 + 0.4, fit * 0.87);
    camera.lookAt(0, 0.45, 0);
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();

  let raf = 0, last = performance.now();
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (spin) {
      turn += dt * 0.8;
      scene.remove(row.group);
      row.dispose();
      row = plant();
      scene.add(row.group);
    }
    renderer.render(scene, camera);
    tags.forEach((el, i) => {
      v.set(xOf(i), 0, 0.45).project(camera);
      el.style.transform = `translate(-50%, 0) translate(${((v.x + 1) / 2) * host.clientWidth}px, ${((1 - v.y) / 2) * host.clientHeight}px)`;
    });
  };
  raf = requestAnimationFrame(frame);

  return {
    set(o) { if (o.spin !== undefined) spin = o.spin; },
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      row.dispose();
      beds.dispose();
      ground.geometry.dispose();
      (ground.material as THREE.Material).dispose();
      renderer.dispose();
      renderer.domElement.remove();
      tags.forEach((t) => t.remove());
    },
  };
}
