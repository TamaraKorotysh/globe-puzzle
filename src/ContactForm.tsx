import { useEffect, useState } from 'react';
import { useI18n } from './i18n';

/** Where the "Write to the author" form delivers. */
export const AUTHOR_EMAIL = 'tamarushka777@gmail.com';
/**
 * The site is static (GitHub Pages), so letters go through FormSubmit: it forwards the form to
 * the address by e-mail. The very first letter only asks the owner to confirm the address.
 */
const ENDPOINT = `https://formsubmit.co/ajax/${AUTHOR_EMAIL}`;

type State = 'idle' | 'sending' | 'sent' | 'error';

export default function ContactForm({ onClose }: { onClose: () => void }) {
  const { t, lang } = useI18n();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [honey, setHoney] = useState('');
  const [state, setState] = useState<State>('idle');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.trim() || state === 'sending') return;
    if (honey) { setState('sent'); return; } // a bot filled the hidden field
    setState('sending');
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          name: name.trim() || '—',
          email: email.trim() || undefined,
          message: message.trim(),
          _subject: `Globe Puzzle: ${t('contactSubject')}`,
          _template: 'table',
          _captcha: 'false',
          language: lang,
          page: location.href,
        }),
      });
      const data = await res.json().catch(() => ({}));
      setState(res.ok && String(data.success) !== 'false' ? 'sent' : 'error');
    } catch {
      setState('error');
    }
  };

  const mailto = `mailto:${AUTHOR_EMAIL}?subject=${encodeURIComponent(`Globe Puzzle: ${t('contactSubject')}`)}&body=${encodeURIComponent(message)}`;

  return (
    <div className="menu" onClick={onClose}>
      <div className="menu-card contact" role="dialog" aria-label={t('contactTitle')} onClick={(e) => e.stopPropagation()}>
        <button className="menu-close" onClick={onClose} aria-label={t('close')}>×</button>
        <h2>{t('contactTitle')}</h2>
        {state === 'sent' ? (
          <>
            <p className="contact-done">{t('contactSent')}</p>
            <button className="brass menu-start" onClick={onClose}>{t('close')}</button>
          </>
        ) : (
          <form onSubmit={submit}>
            <p className="menu-note">{t('contactBlurb')}</p>
            <label>
              <span>{t('contactName')}</span>
              <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={100} />
            </label>
            <label>
              <span>{t('contactEmail')}</span>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" maxLength={200} />
            </label>
            <label>
              <span>{t('contactMessage')}</span>
              <textarea value={message} onChange={(e) => setMessage(e.target.value)} required rows={5} maxLength={5000} autoFocus />
            </label>
            <input className="contact-honey" tabIndex={-1} autoComplete="off" value={honey} onChange={(e) => setHoney(e.target.value)} aria-hidden />
            {state === 'error' && (
              <p className="contact-error">
                {t('contactError')} <a href={mailto}>{AUTHOR_EMAIL}</a>
              </p>
            )}
            <button type="submit" className="brass menu-start" disabled={!message.trim() || state === 'sending'}>
              {state === 'sending' ? t('contactSending') : t('contactSend')}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
