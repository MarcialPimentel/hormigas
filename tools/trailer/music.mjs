// The trailer's music: Marz's Suno songs (client/public/music/), the same ones the game plays, cut to follow
// the edit. `cues`: [seconds, 'idle' | 'march' | 'tense']; each song takes over at its cue with a short
// crossfade, picking up where it left off if it already played. (Replaces the code-made march, removed 4 Nov.)

import { execFileSync } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const MUSIC = resolve(dirname(fileURLToPath(import.meta.url)), '../../client/public/music');
const SONG = { idle: 'home-in-the-dirt.mp3', march: 'ants-on-the-march.mp3', tense: 'raid-on-the-nest.mp3' };
const XF = 0.6; // crossfade, seconds

/** Render `secs` of music into `file` (a WAV), switching songs at each cue. `browser`/`url` unused (kept for the caller). */
export async function renderMusic(_browser, _url, cues, secs, file) {
  const spans = cues.map(([at, name], i) => ({ name, at, len: (i + 1 < cues.length ? cues[i + 1][0] : secs) - at })).filter((s) => s.len > 0);
  const pos = {}; // where each song is up to
  const ins = [], parts = [];
  spans.forEach((s, i) => {
    const from = pos[s.name] ?? 0;
    const len = s.len + (i + 1 < spans.length ? XF : 0);
    pos[s.name] = from + s.len;
    ins.push('-ss', String(from), '-t', String(len), '-i', join(MUSIC, SONG[s.name]));
    parts.push(`[${i}:a]aresample=48000,aformat=channel_layouts=stereo[a${i}]`);
  });
  let last = 'a0';
  for (let i = 1; i < spans.length; i++) { parts.push(`[${last}][a${i}]acrossfade=d=${XF}:c1=tri:c2=tri[x${i}]`); last = `x${i}`; }
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...ins, '-filter_complex', parts.join(';'), '-map', `[${last}]`, '-t', String(secs), file], { stdio: 'inherit' });
}
