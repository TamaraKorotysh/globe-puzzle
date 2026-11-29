import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import type { FeatureCollection } from 'geojson';
import Globe from './Globe';
import CountryCard from './CountryCard';
import Splash from './Splash';
import { buildWorld, type WorldGeometry } from './geo/buildCountries';
import { lonLatToXYZ } from './geo/sphere';
import { STYLES, styleFromUrl } from './globeStyles';
import { loadFacts } from './data';
import { useI18n, type Lang } from './i18n';
import ContactForm from './ContactForm';
import { isMuted, setMuted, sfx } from './puzzle/sounds';
import { DIFFICULTIES, REGIONS, regionById, spinPiece, type Difficulty, type RegionId } from './puzzle/regions';
import { bestTime, formatTime, loadProgress, recordClear, type Progress } from './puzzle/progress';

const Puzzle = lazy(() => import('./puzzle/Puzzle'));

interface PuzzleState {
  round: number;
  total: number;
  remaining: Set<string>;
  covers: Record<string, string[]>;
  pulse: Set<string>;
  hints: number;
  hintSignal: number;
  region: RegionId;
  difficulty: Difficulty;
  startedAt: number;
  finishedMs: number | null;
}

const DIFF_NAME = { easy: 'diffEasy', normal: 'diffNormal', hard: 'diffHard' } as const;
const DIFF_HINT = { easy: 'diffEasyHint', normal: 'diffNormalHint', hard: 'diffHardHint' } as const;

function Timer({ startedAt, frozen }: { startedAt: number; frozen: number | null }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!startedAt || frozen != null) return;
    setNow(performance.now());
    const id = window.setInterval(() => setNow(performance.now()), 250);
    return () => window.clearInterval(id);
  }, [startedAt, frozen]);
  const ms = frozen ?? (startedAt ? Math.max(0, now - startedAt) : 0);
  return <span>{formatTime(ms)}</span>;
}

const HINTS_PER_BLOCK = 3;

export default function App() {
  const { lang, setLang, t } = useI18n();
  const [style] = useState(styleFromUrl);
  const compare = new URLSearchParams(location.search).has('compare');
  useEffect(() => { document.body.classList.toggle('look-antique', !!style.antique); }, [style]);
  const [fc, setFc] = useState<FeatureCollection | null>(null);
  const [world, setWorld] = useState<WorldGeometry | null>(null);
  const [error, setError] = useState(false);
  // Deep link: #FRA or #D-CRIMEA opens that card.
  const [selected, setSelected] = useState<string | null>(() => decodeURIComponent(location.hash.slice(1)) || null);

  useEffect(() => {
    const hash = selected ? `#${selected}` : '';
    if (location.hash !== hash) history.replaceState(null, '', hash || location.pathname);
  }, [selected]);

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}data/borders.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((data: FeatureCollection) => { setFc(data); setWorld(buildWorld(data, style.height)); })
      .catch(() => setError(true));
    loadFacts(); // warm up in the background
  }, []);

  const close = useCallback(() => setSelected(null), []);
  // Start screen on every visit, except deep links (#FRA) and the style comparison.
  const [splash, setSplash] = useState(() => !location.hash && !compare);
  const endSplash = useCallback(() => setSplash(false), []);

  const [puzzle, setPuzzle] = useState<PuzzleState | null>(null);
  const [menu, setMenu] = useState(false);
  const [contact, setContact] = useState(false);
  const [draftRegion, setDraftRegion] = useState<RegionId>('europe');
  const [draftDiff, setDraftDiff] = useState<Difficulty>('normal');
  const [records, setRecords] = useState<Progress>(loadProgress);
  const [batch, setBatch] = useState<{ i: number; n: number } | null>(null);
  const [muted, setMutedState] = useState(isMuted);
  const blank = (region: RegionId, difficulty: Difficulty, round: number): PuzzleState => ({
    round, total: 0, remaining: new Set(), covers: {}, pulse: new Set(),
    hints: HINTS_PER_BLOCK, hintSignal: 0, region, difficulty, startedAt: 0, finishedMs: null,
  });
  const start = (region = draftRegion, difficulty = draftDiff) => {
    setMenu(false);
    setSelected(null);
    setBatch(null);
    setPuzzle((p) => blank(region, region === 'world' ? 'normal' : difficulty, (p?.round ?? 0) + 1));
  };
  const again = () => {
    setSelected(null);
    setPuzzle((p) => (p ? blank(p.region, p.difficulty, p.round + 1) : p));
  };
  const onInit = useCallback((info: { ids: string[]; covers: Record<string, string[]>; pulse: string[] }) => setPuzzle((p) => p && ({
    ...p, total: info.ids.length, remaining: new Set(info.ids), covers: info.covers, pulse: new Set(info.pulse), startedAt: performance.now(),
  })), []);
  const onBatch = useCallback((i: number, n: number) => setBatch(i > 0 ? { i, n } : null), []);
  const onPlaced = useCallback((id: string) => setPuzzle((p) => {
    if (!p) return p;
    const remaining = new Set(p.remaining);
    remaining.delete(id);
    if (!remaining.size) window.setTimeout(() => sfx.win(), 250);
    return { ...p, remaining };
  }), []);
  const done = puzzle && puzzle.total > 0 && puzzle.remaining.size === 0;
  const useHint = () => setPuzzle((p) => (p && p.hints > 0 ? { ...p, hints: p.hints - 1, hintSignal: p.hintSignal + 1 } : p));
  const hiddenIds = useMemo(() => {
    if (!puzzle) return undefined;
    const s = new Set<string>();
    for (const id of puzzle.remaining) for (const c of puzzle.covers[id] ?? []) s.add(c);
    return s;
  }, [puzzle]);
  // Countries already put back get their name on the globe. The one showing the clickable
  // name tag right now is left out, so the two don't overlap.
  const [tagged, setTagged] = useState<string | null>(null);
  const labelIds = useMemo(() => {
    if (!puzzle) return undefined;
    const s = new Set<string>();
    for (const [id, cs] of Object.entries(puzzle.covers)) {
      if (puzzle.remaining.has(id) || id === tagged) continue;
      for (const c of cs) s.add(c);
    }
    return s;
  }, [puzzle, tagged]);
  // Countries that share the selected country's puzzle piece, named in its card.
  const mates = useMemo(() => {
    if (!puzzle || !selected) return undefined;
    for (const cs of Object.values(puzzle.covers)) {
      if (cs.length > 1 && cs.includes(selected)) return cs.filter((c) => c !== selected);
    }
    return undefined;
  }, [puzzle, selected]);
  const region = puzzle ? regionById(puzzle.region) : null;
  const best = puzzle ? bestTime(records, puzzle.region, puzzle.difficulty) : null;

  useEffect(() => {
    if (!done || !puzzle?.startedAt || puzzle.finishedMs != null) return;
    const ms = performance.now() - puzzle.startedAt;
    setRecords(recordClear(puzzle.region, puzzle.difficulty, ms));
    setPuzzle((p) => (p && p.finishedMs == null ? { ...p, finishedMs: ms } : p));
  }, [done, puzzle]);

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu]);

  if (compare && fc) return <Compare fc={fc} lang={lang} />;

  return (
    <div className="app">
      {world ? (
        <Globe world={world} style={style} lang={lang} selected={selected} onSelect={setSelected}
          locked={!!puzzle && !done} hiddenIds={hiddenIds} labelIds={labelIds} pulseIds={puzzle?.pulse}
          bare={!!puzzle && puzzle.region === 'world' && !done}>
          {puzzle && !done && (
            <Suspense fallback={null}>
              <Puzzle key={puzzle.round} world={world} style={style} region={puzzle.region} difficulty={puzzle.difficulty}
                onInit={onInit} onPlaced={onPlaced} lang={lang} hint={puzzle.hintSignal} onInfo={setSelected}
                onBatch={onBatch} onLabel={setTagged} />
            </Suspense>
          )}
        </Globe>
      ) : (
        <div className="center muted">{error ? t('loadError') : t('loading')}</div>
      )}

      {splash && <Splash onDone={endSplash} />}

      <header className={`topbar${splash ? ' topbar-splash' : ''}`}>
        <h1>{t('title')}</h1>
        <div className="topbar-right">
          <button className="paper contact-btn" title={t('contact')} aria-label={t('contact')} onClick={() => setContact(true)}>
            <span aria-hidden>✉</span><span className="contact-label"> {t('contact')}</span>
          </button>
          <button
            className="paper icon"
            aria-label={muted ? t('soundOn') : t('soundOff')}
            title={muted ? t('soundOn') : t('soundOff')}
            onClick={() => { setMuted(!muted); setMutedState(!muted); }}
          >{muted ? '🔇' : '🔊'}</button>
          <div className="lang" role="group" aria-label="Language">
            {(['ru', 'en'] as Lang[]).map((l) => (
              <button key={l} className={l === lang ? 'active' : ''} onClick={() => setLang(l)} aria-pressed={l === lang}>
                {l.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </header>

      {world && !splash && (
        <div className="hud">
          {puzzle && puzzle.total > 0 && region && (
            <div className={`counter${done ? ' done' : ''}`}>
              <div>{done ? region.done[lang] : `${region.name[lang]} · ${puzzle.total - puzzle.remaining.size} / ${puzzle.total}`}</div>
              <div className="time">
                <Timer startedAt={puzzle.startedAt} frozen={puzzle.finishedMs} />
                {puzzle.region === 'world' && batch && batch.n > 1 && !done && <span> · {t('batch')} {batch.i}/{batch.n}</span>}
                {best != null && <span> · {t('best')} {formatTime(best)}</span>}
              </div>
              {!done && <div className="bar"><i style={{ width: `${(100 * (puzzle.total - puzzle.remaining.size)) / puzzle.total}%` }} /></div>}
            </div>
          )}
          <div className="hud-buttons">
            <button className="brass" onClick={puzzle ? again : () => { setSelected(null); setMenu(true); }}>{puzzle ? t('again') : t('play')}</button>
            {puzzle && !done && (
              <button className="paper" onClick={useHint} disabled={puzzle.hints === 0} title={t('hintTitle')}>
                💡 {t('hintBtn')} {puzzle.hints}
              </button>
            )}
            {puzzle && !done && puzzle.difficulty === 'hard' && (
              <>
                <button className="paper icon" aria-label={t('rotateLeft')} title={t('rotateLeft')} onClick={() => spinPiece(-0.32)}>↺</button>
                <button className="paper icon" aria-label={t('rotateRight')} title={t('rotateRight')} onClick={() => spinPiece(0.32)}>↻</button>
              </>
            )}
            {puzzle && <button className="paper" onClick={() => setPuzzle(null)}>{t('exit')}</button>}
          </div>
        </div>
      )}

      {!selected && !menu && !contact && !splash && !done && (
        <p className={`hint${puzzle ? ' hint-puzzle' : ''}`}>
          {puzzle ? (t(puzzle.region === 'world' ? (window.innerWidth < window.innerHeight ? 'worldHintStrip' : 'worldHint') : puzzle.difficulty === 'easy' ? 'puzzleHintEasy' : puzzle.difficulty === 'hard' ? 'puzzleHintHard' : 'puzzleHint')) : t('hint')}
        </p>
      )}
      {menu && (
        <div className="menu" onClick={() => setMenu(false)}>
          <div className="menu-card" role="dialog" aria-label={t('chooseRegion')} onClick={(e) => e.stopPropagation()}>
            <button className="menu-close" onClick={() => setMenu(false)} aria-label={t('close')}>×</button>
            <h2>{t('chooseRegion')}</h2>
            <button className="world-choice brass" onClick={() => start('world')}>
              {t('scatterWorld')}
              <small>{t('worldBlurb')}</small>
            </button>
            <div className="region-grid">
              {REGIONS.filter((r) => r.id !== 'world').map((r) => {
                const rec = bestTime(records, r.id, draftDiff);
                return (
                  <button key={r.id} className={r.id === draftRegion ? 'active' : ''} aria-pressed={r.id === draftRegion} onClick={() => setDraftRegion(r.id)}>
                    {rec != null && <span className="mark">✓</span>}
                    {r.name[lang]}
                    {rec != null && <small>{t('best')} {formatTime(rec)}</small>}
                  </button>
                );
              })}
            </div>
            <div className="diff" role="group" aria-label={t('difficulty')}>
              {DIFFICULTIES.map((d) => (
                <button key={d} className={d === draftDiff ? 'active' : ''} aria-pressed={d === draftDiff} onClick={() => setDraftDiff(d)}>
                  {t(DIFF_NAME[d])}
                </button>
              ))}
            </div>
            <p className="menu-note">{t(DIFF_HINT[draftDiff])}</p>
            <button className="brass menu-start" onClick={() => start()}>{t('start')}</button>
          </div>
        </div>
      )}
      {contact && <ContactForm onClose={() => setContact(false)} />}
      {selected && <CountryCard id={selected} onClose={close} mates={mates} onOpen={setSelected} />}
    </div>
  );
}

/** ?compare — the same view of Europe in every style, side by side (for picking a look). */
function Compare({ fc, lang }: { fc: FeatureCollection; lang: Lang }) {
  const cam = lonLatToXYZ(14, 47, 2.05);
  return (
    <div className="compare">
      {Object.values(STYLES).filter((s) => s.id.startsWith(new URLSearchParams(location.search).get('compare') ?? '')).map((s) => (
        <div key={s.id} className="compare-cell">
          <Globe world={buildWorld(fc, s.height)} style={s} lang={lang} selected={null} onSelect={() => {}} cameraPos={cam} still />
          <div className="compare-name">{s.name[lang]}</div>
        </div>
      ))}
    </div>
  );
}
