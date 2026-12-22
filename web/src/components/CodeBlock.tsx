import { useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { completeC } from '../ccode';
import { Icon } from './Icon';

export const LANG: Record<string, string> = { c: 'C', java: 'Java', bash: 'Shell', sh: 'Shell', python: 'Python', r: 'R', yaml: 'YAML', dockerfile: 'Dockerfile', html: 'HTML', jsp: 'JSP', xml: 'XML', ts: 'TypeScript', properties: 'Properties' };

/** Langue probable d'un code dont la fiche ne donne pas la langue (lignes d'un puzzle) : C, Java ou rien de précis. */
export function guessLang(lines: string[]): string {
  const t = lines.join('\n');
  if (/#\s*include|\bint\s+main\s*\(|\bprintf\s*\(|\bpid_t\b|\bfork\s*\(|\bpthread_\w+|#\s*pragma\s+omp/.test(t)) return 'c';
  if (/\bSystem\.out\b|\bpublic\s+(?:class|static|void)\b|\bnew\s+\w+\s*\(/.test(t)) return 'java';
  return 'code';
}

/** Copie dans le presse-papiers ; retombe sur execCommand quand l'API moderne est refusée (page non sécurisée, vieux navigateur). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(area);
    area.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      area.remove();
    }
  }
}

/**
 * La barre d'un bloc de code : la langue, « Copier », et pour le C « Prêt à compiler » (voir ccode.ts) qui copie un fichier
 * complet : #include nécessaires, main() si l'extrait n'en a pas, et la ligne de compilation (à coller dans VS Code).
 * `text` est lu au moment du clic : un code à compléter copie ainsi les réponses du moment.
 */
export function CodeBar({ lang, text, hint }: { lang: string; text: () => string; hint?: string }) {
  const [note, setNote] = useState('');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const announce = (msg: string) => {
    setNote(msg);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNote(''), 3200);
  };
  const refused = 'Copie refusée : sélectionne le code à la main';
  const copyRaw = async () => announce((await copyText(text().replace(/\n$/, ''))) ? 'Copié' : refused);
  const copyReady = async () => {
    const done = completeC(text());
    const what = [
      done.addedIncludes.length ? `${done.addedIncludes.length} #include ajouté${done.addedIncludes.length > 1 ? 's' : ''}` : '',
      done.addedMain ? 'main() ajouté' : ''
    ].filter(Boolean);
    announce((await copyText(done.code)) ? `Copié, prêt à compiler${what.length ? ` (${what.join(', ')})` : ''}` : refused);
  };

  return (
    <div className="codeblock__bar">
      <span className="codeblock__lang mono">{LANG[lang] ?? lang}</span>
      <span className="codeblock__actions">
        {note && <span className="codeblock__note" role="status">{note}</span>}
        <button type="button" className="btn btn--quiet btn--sm" onClick={() => void copyRaw()} title={`Copier le code${hint ? ` ${hint}` : ' tel qu\'il est écrit'}`}><Icon name="copy" />Copier</button>
        {lang === 'c' && (
          <button type="button" className="btn btn--quiet btn--sm" onClick={() => void copyReady()} title={`Copier un fichier .c complet${hint ? ` ${hint}` : ''} : #include nécessaires, main() si l'extrait n'en a pas, et la ligne de compilation (à coller dans VS Code)`}>
            <Icon name="check" />Prêt à compiler
          </button>
        )}
      </span>
    </div>
  );
}

/** Un bloc de code de fiche : sa barre, puis le code. */
export function CodeBlock({ lang, code, children, preProps }: { lang: string; code: string; children: ReactNode; preProps: HTMLAttributes<HTMLPreElement> }) {
  return (
    <div className="codeblock">
      <CodeBar lang={lang} text={() => code} />
      <pre {...preProps}>{children}</pre>
    </div>
  );
}
