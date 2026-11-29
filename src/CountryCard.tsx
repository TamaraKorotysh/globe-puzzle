import { useEffect, useState } from 'react';
import { countries, disputed, isDisputedZone, loadFacts, type Facts } from './data';
import { useI18n } from './i18n';

/** Small engraved icons for the three facts: compass rose, open book, quill. */
const FACT_ICONS = [
  <svg key="c" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" strokeWidth="1.2" /><path d="M12 2.5 14 12 12 21.5 10 12Z" fill="currentColor" /><path d="M2.5 12 12 10.2 21.5 12 12 13.8Z" fill="currentColor" opacity="0.55" /><circle cx="12" cy="12" r="1.4" fill="#f6ecd2" /></svg>,
  <svg key="b" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6.5C9.5 4.8 6 4.5 2.5 5v13c3.5-.5 7 0 9.5 1.6 2.5-1.6 6-2.1 9.5-1.6V5c-3.5-.5-7-.2-9.5 1.5Z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" /><path d="M12 6.5v13" stroke="currentColor" strokeWidth="1.2" /><path d="M5 8.5c1.8-.2 3.6 0 5 .7M5 11.5c1.8-.2 3.6 0 5 .7M14 9.2c1.4-.7 3.2-.9 5-.7M14 12.2c1.4-.7 3.2-.9 5-.7" stroke="currentColor" strokeWidth="0.9" opacity="0.7" /></svg>,
  <svg key="q" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 3c-6.5 1-11 5.5-13 12.5l1.5 1.5C16 15 20 10 20.5 3Z" fill="currentColor" opacity="0.85" /><path d="M20.5 3 8 16" stroke="#f6ecd2" strokeWidth="0.8" /><path d="M8.2 16.2 4 21" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>,
];

/**
 * `mates`: in a puzzle, the other countries that travel on the same piece (micro-states ride with a
 * big neighbour, island chains share one piece). Each name opens its own card through `onOpen`.
 */
export default function CountryCard({ id, onClose, mates, onOpen }: {
  id: string; onClose: () => void; mates?: string[]; onOpen?: (id: string) => void;
}) {
  const { lang, t } = useI18n();
  const [facts, setFacts] = useState<Facts | null>(null);
  const c = countries[id];

  useEffect(() => {
    let alive = true;
    loadFacts().then((f) => alive && setFacts(f)).catch(() => alive && setFacts({}));
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const note = disputed[id];
  const zone = isDisputedZone(id);
  if (!c && !(zone && note)) return null;
  const list = facts?.[id]?.[lang];
  const title = c ? c.name[lang] : note.name?.[lang] ?? id;

  const noteBlock = note && (
    <div className="card-note">
      <p>{note.claimants[lang]}</p>
      <p>{note.control[lang]}</p>
    </div>
  );

  if (zone) {
    return (
      <aside key={id} className="card" role="dialog" aria-label={title}>
        <button className="card-close" onClick={onClose} aria-label={t('close')}>×</button>
        <header className="card-head">
          <span className="card-frame"><span className="card-flag card-flag-hatch" aria-hidden="true" /></span>
          <div>
            <h2>{title}</h2>
            <p className="card-sub">{t('disputedZone')}</p>
          </div>
        </header>
        {noteBlock}
      </aside>
    );
  }

  return (
    <aside key={id} className="card" role="dialog" aria-label={title}>
      <button className="card-close" onClick={onClose} aria-label={t('close')}>×</button>
      <header className="card-head">
        {c.flag ? (
          <span className="card-frame"><span className={`fi fi-${c.flag} card-flag`} aria-hidden="true" /></span>
        ) : (
          <span className="card-frame"><span className="card-flag card-flag-empty" aria-hidden="true">🏳️</span></span>
        )}
        <div>
          <h2>{title}</h2>
          {note && <p className="card-sub">{t('limitedRecognition')}</p>}
        </div>
      </header>
      {noteBlock}
      <p className="card-capital">
        <span className="label">{t('capital')}</span>
        <span className="card-capital-name">{c.capital ? c.capital[lang] : <em>{t('noCapital')}</em>}</span>
      </p>
      {!!mates?.length && (
        <p className="card-mates">
          <span className="label">{t('samePiece')}</span>
          <span className="card-mates-list">
            {mates.map((m, i) => (
              <span key={m}>
                {i > 0 && ', '}
                <button type="button" className="card-mate" onClick={() => onOpen?.(m)}>
                  {countries[m]?.name[lang] ?? disputed[m]?.name?.[lang] ?? m}
                </button>
              </span>
            ))}
          </span>
        </p>
      )}
      <h3><span>{t('factsTitle')}</span></h3>
      {!facts ? (
        <p className="muted">{t('loadingFacts')}</p>
      ) : list?.length ? (
        <ul className="facts">
          {list.map((f, i) => <li key={i}><span className="fact-icon">{FACT_ICONS[i % FACT_ICONS.length]}</span><span>{f}</span></li>)}
        </ul>
      ) : (
        <p className="muted">{t('noFacts')}</p>
      )}
    </aside>
  );
}
