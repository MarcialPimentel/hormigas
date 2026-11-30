import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { CASTES, type CasteId } from '@hormigas/shared';
import { LoginCard, type LoginMode } from './Login';
import { Pic } from '../components/ui';
import { useMotion } from '../motion';
import { antSvg } from '../art/ants';
// Looping clips of the real game, re-recorded with `npm run home-clips` (tools/trailer/home.mjs).
import heroClip from '../assets/home/hero.mp4';
import heroStill from '../assets/home/hero.jpg';
import nestClip from '../assets/home/nest.mp4';
import nestStill from '../assets/home/nest.jpg';
import marchClip from '../assets/home/march.mp4';
import marchStill from '../assets/home/march.jpg';
import battleClip from '../assets/home/battle.mp4';
import battleStill from '../assets/home/battle.jpg';

const PLAYED = 'hormigas.played';
/** Someone has played in this browser, so the homepage opens on logging in rather than signing up. */
export function rememberPlayer() {
  try {
    localStorage.setItem(PLAYED, '1');
  } catch {
    /* storage blocked: the homepage just opens on signing up */
  }
}
function hasPlayed() {
  try {
    return localStorage.getItem(PLAYED) === '1';
  } catch {
    return false;
  }
}

/** The ants the page introduces, each with the trick it's known for (in the game and in real life). */
const SHOWN: [CasteId, string][] = [
  ['trap_jaw', 'Jaws that snap shut faster than almost anything in nature. They tear defenses apart.'],
  ['acid_sprayer', 'Sprays formic acid over a whole crowd at once.'],
  ['desert_ant', 'Forages in the midday heat and finds its way home by the sun.'],
  ['bullet_ant', 'The most painful sting of any insect, saved for the biggest targets.'],
  ['matabele', 'Hunts only termites, and carries its wounded home after a win.'],
  ['supermajor', 'A head like a boulder. Slow, and very hard to stop.'],
];

/** A silent looping clip that plays only while it's on screen; its still shows until then, or instead when not `playing`. */
function Clip({ src, still, playing, className = '' }: { src: string; still: string; playing: boolean; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v || !playing) return;
    v.muted = true; // browsers only let silent video start by itself
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) v.play().catch(() => {}); // refused (battery saver): the still stays
      else v.pause();
    }, { threshold: 0.15 });
    io.observe(v);
    return () => {
      io.disconnect();
      v.pause();
    };
  }, [playing]);
  return <video ref={ref} className={className} src={src} poster={still} muted loop playsInline preload="none" tabIndex={-1} aria-hidden="true" />;
}

/** Ants walking down one wall of the shaft and back up the other. */
function ShaftAnts({ playing }: { playing: boolean }) {
  const ants = useMemo(
    () => Array.from({ length: 14 }, (_, i) => ({ up: i % 2 === 1, delay: -i * 6.3, svg: antSvg('worker', { walk: playing, phase: i * 0.11, load: i % 4 === 1 ? '#8db255' : undefined }) })),
    [playing],
  );
  return (
    <>
      {ants.map((a, i) => (
        <span key={i} className={`shaft-ant${a.up ? ' up' : ''}`} style={{ '--delay': `${a.delay}s` } as CSSProperties}>
          <span dangerouslySetInnerHTML={{ __html: a.svg }} />
        </span>
      ))}
    </>
  );
}

/** One layer of soil: a chamber with a clip of the game on one side of the shaft, words on the other. */
function Layer({ soil, title, flip, media, children }: { soil: string; title: string; flip?: boolean; media: ReactNode; children: ReactNode }) {
  return (
    <section className={`home-layer ${soil}${flip ? ' flip' : ''}`}>
      <div className="home-wrap home-row">
        <div className="home-chamber">{media}</div>
        <div className="home-words">
          <h2>{title}</h2>
          {children}
        </div>
      </div>
    </section>
  );
}

/**
 * The homepage, for anyone logged out: the surface with the sign-up card, then down through the soil to the queen's
 * chamber, with clips of the real game on the way. Keeps its in-world colours in both themes (docs/12-ui-nest-view.md).
 */
export function Home() {
  const { reduced } = useMotion();
  const [playing, setPlaying] = useState(!reduced && !(navigator as { connection?: { saveData?: boolean } }).connection?.saveData);
  const [mode, setMode] = useState<LoginMode>(() => (hasPlayed() ? 'login' : 'register'));
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (reduced) setPlaying(false);
  }, [reduced]);

  // The game and this page share one scroll position: start each at the top (say, when a session ends mid-scroll).
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    return () => window.scrollTo(0, 0);
  }, []);

  const goTo = (m: LoginMode) => {
    setMode(m);
    nameRef.current?.scrollIntoView({ block: 'center', behavior: playing ? 'smooth' : 'auto' });
    nameRef.current?.focus({ preventScroll: true });
  };

  return (
    <main className={`home${playing ? '' : ' still'}`}>
      <section className="home-hero">
        <div className="home-sky">
          <Clip className="home-hero-clip" src={heroClip} still={heroStill} playing={playing} />
        </div>
        <header className="home-top">
          <span className="home-brand">
            <img src="/favicon.svg" alt="" width="36" height="36" />
            Hormigas
          </span>
          <button className="btn home-login" onClick={() => goTo('login')}>Log in</button>
        </header>
        <div className="home-start">
          <h1>Grow an ant kingdom from a single queen</h1>
          <p className="home-lede">A strategy game where your colony digs, forages and fights for its patch of the garden, even while you’re away.</p>
          <LoginCard mode={mode} setMode={setMode} nameRef={nameRef} />
          <p className="home-free">Free in your browser. No download, no email, no pay‑to‑win.</p>
        </div>
        <button className="btn home-pause" onClick={() => setPlaying(!playing)}>{playing ? 'Pause motion' : 'Play motion'}</button>
        <svg className="home-grass" viewBox="0 0 1200 40" preserveAspectRatio="none" aria-hidden="true">
          <path d={GRASS} />
        </svg>
      </section>

      <div className="home-ground">
        <div className="home-shaft" aria-hidden="true">
          <ShaftAnts playing={playing} />
        </div>

        <Layer soil="topsoil" title="Dig a nest that never sleeps" media={<Clip src={nestClip} still={nestStill} playing={playing} />}>
          <p>Carve out fungus gardens, nurseries and food stores, then watch your ants carry leaves and food through the tunnels.</p>
          <p>Close the tab and they keep working. Come back to full stores and new ants.</p>
        </Layer>

        <Layer soil="clay" flip title="Send them into the garden" media={<Clip src={marchClip} still={marchStill} playing={playing} />}>
          <p>Every player shares one living garden that never resets. Forage, tend aphids for honeydew, or race your rivals to a fallen fig.</p>
          <p>When one nest isn’t enough, send a winged queen to found the next.</p>
        </Layer>

        <section className="home-layer sand">
          <div className="home-wrap">
            <h2 className="home-ants-title">Real ants, real tricks</h2>
            <ul className="home-ants">
              {SHOWN.map(([id, trick]) => (
                <li key={id}>
                  <Pic kind="unit" id={id} />
                  <div>
                    <h3>{CASTES[id].name}</h3>
                    <p>{trick}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <Layer soil="redclay" title="Raid, defend, recover" media={<Clip src={battleClip} still={battleStill} playing={playing} />}>
          <p>Scout a rival, check your odds and march. Win, and your ants haul home food, even the fallen.</p>
          <p>If you’re the one raided, a raid takes only part of your stores, and a Honeypot Gallery keeps some completely safe. Friends can join you in a supercolony and take on spider dens no colony can beat alone.</p>
        </Layer>

        <section className="home-layer deep">
          <div className="home-queen" aria-hidden="true" dangerouslySetInnerHTML={{ __html: QUEEN }} />
          <div className="home-wrap home-end">
            <h2>Your queen is waiting</h2>
            <p>All it takes is a name and a password.</p>
            <button className="btn primary home-found" onClick={() => goTo('register')}>Found a colony</button>
          </div>
        </section>
      </div>
    </main>
  );
}

const QUEEN = antSvg('queen', { lod: 'portrait' });

/** A ragged edge of grass blades along the bottom of the hero (fixed, so it's the same on every visit). */
const GRASS = (() => {
  let d = 'M0,40 L0,26';
  for (let i = 0; i < 150; i++) {
    const x = i * 8, h = 6 + ((i * 37) % 23), lean = ((i * 13) % 7) - 3;
    d += ` L${x + 4 + lean},${30 - h} L${x + 8},30`;
  }
  return `${d} L1200,40Z`;
})();
