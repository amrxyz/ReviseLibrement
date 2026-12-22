import { useState } from 'react';
import { Icon } from './Icon';
import SITE from '../site.json';

/**
 * Le code de récupération, montré UNE fois : sans adresse e-mail, c'est le seul moyen de rouvrir le compte si on oublie
 * son mot de passe. On le rend facile à garder (copier, télécharger) et on demande une confirmation avant de continuer.
 */
export function RecoveryCode({ code, username, onDone, doneLabel = 'Continuer' }: { code: string; username: string; onDone: () => void; doneLabel?: string }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      /* presse-papiers indisponible : le code reste sélectionnable à l'écran */
    }
  }

  function download() {
    const text = `${SITE.nom} — code de récupération\n\nPseudo : ${username}\nCode : ${code}\n\nGarde ce fichier hors de ton ordinateur de travail (gestionnaire de mots de passe, téléphone).\nIl permet de choisir un nouveau mot de passe si tu oublies l'ancien ; il ne sert qu'une fois, un nouveau t'est alors donné.\n`;
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'code-de-recuperation-reviselibre.txt';
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="recovery">
      <p className="recovery__lead">
        Voici ton <strong>code de récupération</strong>. Il ne sera <strong>plus jamais affiché</strong> : il n’y a pas d’adresse e-mail pour retrouver ton compte,
        c’est lui qui te permettra de choisir un nouveau mot de passe si tu oublies l’actuel.
      </p>
      <div className="recovery__code" role="group" aria-label="Code de récupération">
        <code className="mono" data-testid="recovery-code">{code}</code>
      </div>
      <div className="recovery__actions">
        <button type="button" className="btn" onClick={() => void copy()}><Icon name="copy" />{copied ? 'Copié' : 'Copier'}</button>
        <button type="button" className="btn" onClick={download}><Icon name="file" />Télécharger (.txt)</button>
      </div>
      <p className="hint">Range-le dans un gestionnaire de mots de passe, sur ton téléphone ou sur papier — pas dans un fichier laissé sur ce navigateur. Il ne sert qu’une fois : un nouveau code t’est alors remis.</p>
      <label className="recovery__confirm">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        <span>J’ai enregistré mon code de récupération en lieu sûr.</span>
      </label>
      <button type="button" className="btn btn--primary btn--lg" disabled={!saved} onClick={onDone}>{doneLabel}</button>
    </div>
  );
}
