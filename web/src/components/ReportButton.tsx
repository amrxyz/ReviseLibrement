import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { Icon } from './Icon';

/** Signalement d'une erreur de contenu : part vers l'administrateur, avec l'identifiant exact de l'élément. */
export function ReportButton({ itemType, itemId }: { itemType: 'section' | 'card' | 'question' | 'exercise'; itemId: string }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');

  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const message = String(new FormData(e.currentTarget).get('message') ?? '').trim();
    if (message.length < 3) return;
    setState('sending');
    try {
      await api.post('/reports', { itemType, itemId, message });
      setState('sent');
    } catch {
      setState('error');
    }
  }

  if (state === 'sent') return <span className="report-sent faint"><Icon name="check" /> Merci, signalé</span>;
  return (
    <span className="report">
      <button type="button" className="link-btn faint" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <Icon name="flag" /> Signaler une erreur
      </button>
      {open && (
        <form className="report__form" onSubmit={send}>
          <label className="sr-only" htmlFor={`rep-${itemId}`}>Décris l’erreur</label>
          <textarea id={`rep-${itemId}`} name="message" className="textarea" rows={3} maxLength={1000} placeholder="Qu’est-ce qui est faux ou ambigu ? Sois précis." required autoFocus />
          <div className="report__actions">
            <button className="btn btn--sm btn--primary" disabled={state === 'sending'}>Envoyer</button>
            <button type="button" className="btn btn--sm btn--quiet" onClick={() => setOpen(false)}>Annuler</button>
            {state === 'error' && <span className="form-error" role="alert">Envoi impossible, réessaie.</span>}
          </div>
        </form>
      )}
    </span>
  );
}
