// The homepage's looping clips, captured from the real game like the trailer (see capture.mjs):
//   npm run home-clips              -> client/src/assets/home/*.mp4 and *.jpg, and the picture shared links show
//                                      (client/public/share.jpg, made from the hero)
//   npm run home-clips -- nest      just one clip (hero, nest, march, battle)
//   npm run home-clips -- --stills  three stills of each shot in tools/trailer/cache/home/, to check the framing
// Needs Docker's Postgres running (docker compose -p hormigas up -d) and nothing else on port 3100.

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { FPS, HERE, ROOT, launch, openGame, settle, startClient, tick, until } from './lib.mjs';
import { HIDE, LOCAL } from './shots.mjs';
import { prepareWorld } from './world.mjs';

const args = process.argv.slice(2);
const stills = args.includes('--stills');
const only = args.find((a) => !a.startsWith('--'));
const want = (n) => !only || only === n;
const FADE = 1; // seconds of the end dissolved into the start, so each clip loops without a jump
const TMP = join(HERE, 'cache', 'home');
const OUT = join(ROOT, 'client/src/assets/home');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });
mkdirSync(OUT, { recursive: true });
const ff = (...a) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...a], { stdio: 'inherit' });

const world = await prepareWorld();
process.on('exit', () => world.stop()); // however the run ends, so a failed one doesn't keep port 3100
const { server, url } = await startClient();
const browser = await launch();
const page = await openGame(browser, url, { w: 1920, h: 1080, local: LOCAL });
await page.evaluate((hide) => {
  window.__TRAILER_HIDE = hide;
  window.__trailer.chrome('none');
}, `${HIDE}.yard-panel,.yard-labels,.nest-motion,.n3-hint,.n3-zoom,.n3-fit,.n3-labels{display:none!important}`);
await until(page, () => !!window.__yard);
await settle(page, 8); // the yard flies to your colony once it has loaded

const lerp = (a, b, k) => a + (b - a) * k;
const soft = (k) => k * k * (3 - 2 * k);
const pose = (a, b, k) => Object.fromEntries(Object.keys(a).map((key) => [key, lerp(a[key], b[key], soft(k))]));
const yardCam = (v) => page.evaluate((v) => { const y = window.__yard; Object.assign(y.goal, v); Object.assign(y.view, v); }, v);
const nestCam = (v) => page.evaluate(({ yaw, pitch, ...z }) => {
  const n = window.__nest3d;
  Object.assign(n.zGoal, z); Object.assign(n.zm, z);
  Object.assign(n.goal, { yaw, pitch }); Object.assign(n.view, { yaw, pitch });
}, v);

/** Capture a looping clip: `cam(k)` places the camera for 0…1 through it (or null: the game moves it). */
async function clip(name, secs, { cam = null, pre = 3, size = [960, 540], crf = 30 } = {}) {
  const dir = join(TMP, name);
  mkdirSync(dir, { recursive: true });
  const n = Math.round(secs * FPS);
  if (cam) await cam(0);
  await settle(page, pre); // real time, so spots and models load at the new place
  await page.evaluate(() => window.__trailer.sync());
  for (let i = 0; i < n; i++) {
    if (cam) await cam(i / (n - 1));
    await tick(page, 1 / FPS);
    if (!stills || i === 0 || i === n - 1 || i === n >> 1) {
      await page.screenshot({ path: join(dir, `${String(i).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 94 });
    }
  }
  console.log('shot', name);
  if (stills) return;
  // start FADE seconds in; the last FADE seconds dissolve into the opening ones that were skipped
  const filter = [
    `[0:v]scale=${size.join(':')}:flags=lanczos,split[a][b]`,
    `[a]trim=start=${FADE},setpts=PTS-STARTPTS,fps=${FPS}[main]`,
    `[b]trim=end=${FADE},setpts=PTS-STARTPTS,fps=${FPS}[head]`,
    `[main][head]xfade=transition=fade:duration=${FADE}:offset=${secs - 2 * FADE},format=yuv420p[v]`,
  ].join(';');
  const out = join(OUT, `${name}.mp4`);
  ff('-framerate', String(FPS), '-i', join(dir, '%05d.jpg'), '-filter_complex', filter, '-map', '[v]', '-an',
    '-c:v', 'libx264', '-profile:v', 'high', '-preset', 'veryslow', '-crf', String(crf), '-r', String(FPS), '-movflags', '+faststart', out);
  // the still shown before the clip plays (or instead of it): the clip's own first frame
  ff('-i', out, '-frames:v', '1', '-q:v', '5', join(OUT, `${name}.jpg`));
}

/** The picture a shared link shows: the hero, mirrored as on the page, with the name and pitch. */
async function shareCard() {
  const b64 = (f) => readFileSync(f).toString('base64');
  const p = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await p.setContent(`<!doctype html><link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,700;12..96,800&display=swap" rel="stylesheet">
<style>body{margin:0;width:1200px;height:630px;overflow:hidden;font-family:'Bricolage Grotesque'}
.bg{position:absolute;inset:0;background:url(data:image/jpeg;base64,${b64(join(OUT, 'hero.jpg'))}) 35% 50%/cover;transform:scaleX(-1)}
.c{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;gap:22px;padding-left:64px;background:linear-gradient(90deg,rgba(27,18,12,.94) 0,rgba(27,18,12,.82) 38%,transparent 72%)}
.logo{display:flex;align-items:center;gap:20px;font-weight:800;font-size:96px;line-height:1;letter-spacing:-.035em;color:#e8b23a}.logo img{width:92px}
.tag{font-weight:700;font-size:44px;line-height:1.1;letter-spacing:-.02em;color:#f6ecd6;width:520px}</style>
<div class="bg"></div><div class="c"><div class="logo"><img src="data:image/svg+xml;base64,${b64(join(ROOT, 'client/public/favicon.svg'))}">Hormigas</div>
<div class="tag">Grow an ant kingdom from a single queen</div></div>`);
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(500);
  await p.screenshot({ path: join(ROOT, 'client/public/share.jpg'), type: 'jpeg', quality: 85 });
  await p.close();
}

const home = await page.evaluate((at) => { const p = window.__yard.spotAt(at); return { x: p.x, z: p.z }; }, world.home.coords);

// the hero: at ant height on the trail, looking back at the mound as fresh columns pour down it towards you
// (captured first, while every ant is at home)
if (want('hero')) {
  const to = { region: 1, patch: 4, spot: 4 };
  const map = await world.api.get(`/api/map?region=1&patch=${world.home.coords.patch}`);
  const taken = map.spots.filter((s) => s.colony && s.spot !== world.home.coords.spot).map((s) => ({ ...world.home.coords, spot: s.spot }));
  const { d, gap } = await page.evaluate(({ to, taken, home }) => {
    const y = window.__yard, q = y.spotAt(to), l = Math.hypot(q.x - home.x, q.z - home.z);
    const d = { x: (q.x - home.x) / l, z: (q.z - home.z) / l };
    // how close the nearest other mound comes to the first 30 units of the trail (the camera sits 23 units out)
    const gap = Math.min(...taken.map((c) => {
      const m = y.spotAt(c), s = Math.max(0, Math.min(30, (m.x - home.x) * d.x + (m.z - home.z) * d.z));
      return Math.hypot(m.x - home.x - d.x * s, m.z - home.z - d.z * s);
    }));
    return { d, gap };
  }, { to, taken, home });
  if (gap < 14) throw new Error('a wild nest landed on the hero trail (their spots are random in each fresh world): run it again');
  await world.send(world.home, 'transport', to, { minor_soldier: 400, media_worker: 200 }, 100);
  await world.send(world.home, 'transport', { region: 1, patch: 13, spot: 6 }, { acid_sprayer: 100, desert_ant: 80 }, 100);
  await world.send(world.home, 'transport', { region: 1, patch: 24, spot: 3 }, { hauler: 80, major_soldier: 60 }, 100);
  const yaw = Math.atan2(-d.z, d.x);
  const at = (s) => ({ x: home.x + d.x * s, z: home.z + d.z * s });
  // a still camera, so only the ants change where the clip loops; the columns take about 7 seconds to pass
  await clip('hero', 7, {
    pre: 3.8,
    size: [1920, 1080],
    crf: 28,
    cam: () => yardCam({ ...at(15.7), yaw: yaw + 1.33, dist: 7.2 }),
  });
  if (!stills) await shareCard();
}
// columns marching out of Red Hill, seen from above the patch
if (want('march')) await clip('march', 8, {
  cam: (k) => yardCam(pose({ x: home.x + 24, z: home.z + 8, yaw: -0.5, dist: 96 }, { x: home.x + 30, z: home.z + 10, yaw: -0.36, dist: 84 }, k)),
});
// the raid on the neighbour, acted out on the map from its battle report
if (want('battle')) {
  const ok = await page.evaluate(async () => {
    const r = await fetch('/api/reports').then((x) => x.json());
    const b = r.reports.find((x) => x.type === 'battle' && x.data?.rounds?.length);
    return !!b && window.__yard.playBattle(b.data);
  });
  if (!ok) throw new Error('no battle report to replay');
  await tick(page, 1 / FPS, 40); // the camera's flight in, uncaptured
  await clip('battle', 7, { pre: 0.2 });
  await page.evaluate(() => document.querySelector('.yard-battle .btn.ghost')?.click());
}
// inside the nest: chambers up close, ants at work
if (want('nest')) {
  await page.evaluate(() => document.querySelector('.yard-rail button').click());
  await until(page, () => !!window.__nest3d);
  await clip('nest', 8, {
    cam: (k) => nestCam(pose({ z: 2.3, x: -6, y: 3, yaw: 0.22, pitch: 0.16 }, { z: 2.5, x: -4, y: 2.4, yaw: 0.02, pitch: 0.16 }, k)),
  });
}
await page.close();
await world.stop();
await browser.close();
await server.close();
