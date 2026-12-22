/** pdf.js, chargé à la demande (lecteur PDF et découpes d'énoncés) : une seule fois pour toute l'application. */
type Lib = typeof import('pdfjs-dist');

let lib: Promise<Lib> | null = null;
export function loadLib(): Promise<Lib> {
  lib ??= Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')]).then(([pdfjs, worker]) => {
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    return pdfjs as unknown as Lib;
  });
  return lib;
}
