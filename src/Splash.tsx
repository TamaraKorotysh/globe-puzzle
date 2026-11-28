import { useEffect, useState } from 'react';
import { useI18n } from './i18n';

/**
 * Start screen: a dark study, a beam of lamp light on the globe, the title and a «Play» plaque.
 * The globe keeps turning underneath; the overlay only darkens everything outside the beam.
 */
export default function Splash({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (!leaving) return;
    const id = window.setTimeout(onDone, 900);
    return () => window.clearTimeout(id);
  }, [leaving, onDone]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') setLeaving(true); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className={`splash${leaving ? ' out' : ''}`}>
      <div className="splash-dark" />
      <div className="splash-beam" />
      <div className="splash-title">
        <span className="splash-ornament" aria-hidden="true">✦ ❦ ✦</span>
        <h1>{t('title')}</h1>
        <p className="splash-tagline">{t('tagline')}</p>
      </div>
      <div className="splash-bottom">
        <button className="brass splash-play" onClick={() => setLeaving(true)} autoFocus>{t('enter')}</button>
        <p className="splash-note">{t('splashNote')}</p>
      </div>
    </div>
  );
}
