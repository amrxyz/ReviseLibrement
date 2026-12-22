import { useEffect, useState } from 'react';
import type { SubjectSummary, Zone } from '../api';
import { sourceUrl } from '../lib';
import { Icon } from './Icon';
import { PdfCrop } from './PdfCrop';
import { useSourcePanel } from './SourcePanel';

/**
 * L'énoncé d'une question d'annale, découpé dans le PDF d'origine : le contexte puis la question surlignée, que l'on
 * peut agrandir, remettre dans tout l'exercice ou ouvrir dans le PDF.
 */
export function ExamStatement({ subject, ex, intro, at, questionKey }: {
  subject: SubjectSummary;
  ex: { id: string; label: string; file: string; page: number; whole: Zone };
  intro: Zone[];
  at: Zone;
  /** Change avec la question : on revient alors à « juste la question ». */
  questionKey: string;
}) {
  const { open } = useSourcePanel();
  const [whole, setWhole] = useState(false);
  const [zoom, setZoom] = useState(false);
  useEffect(() => setWhole(false), [questionKey]);

  const url = sourceUrl(subject.id, { file: ex.file, page: ex.page }).split('#')[0]!;
  const label = `${ex.label}, énoncé`;
  return (
    <>
      <div className={`express__statement${zoom ? ' express__statement--zoom' : ''}`}>
        <div className="express__paper" onClick={() => setZoom(!zoom)}>
          {whole ? (
            <PdfCrop key={`${ex.id}-all`} url={url} page={ex.page} zone={ex.whole} mark={at} label={label} />
          ) : (
            <>
              {intro.map((z) => <PdfCrop key={`${ex.id}-${z[0]}`} url={url} page={ex.page} zone={z} label={label} />)}
              <div className="express__asked">
                <PdfCrop key={questionKey} url={url} page={ex.page} zone={at} label={`${label}, question posée`} />
              </div>
            </>
          )}
        </div>
      </div>
      <div className="express__tools">
        <button type="button" className="btn btn--quiet btn--sm" aria-pressed={zoom} onClick={() => setZoom(!zoom)}><Icon name={zoom ? 'minus' : 'plus'} /> {zoom ? 'Réduire' : 'Agrandir'}</button>
        <button type="button" className="btn btn--quiet btn--sm" aria-pressed={whole} onClick={() => setWhole(!whole)}>{whole ? 'Juste la question' : 'Tout l’exercice'}</button>
        <button type="button" className="btn btn--quiet btn--sm" onClick={() => open(subject.id, subject.code, { file: ex.file, page: ex.page })}><Icon name="file" /> PDF</button>
      </div>
    </>
  );
}
