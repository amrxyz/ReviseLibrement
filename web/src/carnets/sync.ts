/**
 * Synchronisation entre deux appareils : chacun « tire » ce qui lui manque chez l'autre. La même fonction tourne des deux côtés ;
 * répondre aux demandes ne demande aucune mémoire. Ici, rien de réseau : `Remote` est soit l'autre rangement (essais), soit un
 * appel à travers le canal WebRTC (link.ts).
 */
import type { CarnetStore, Digest, Records } from './store.ts';
import type { Asset, Element, Page } from './types.ts';

export interface Remote {
  digest(): Promise<Digest>;
  headsOf(pageIds: string[]): Promise<Record<string, [string, string][]>>;
  records(want: { notebooks?: string[]; pages?: string[]; elements?: string[] }): Promise<Records>;
  asset(id: string): Promise<Asset | null>;
}

export interface PullResult { received: number; files: number; conflicts: number; revived: number }

const BATCH = 250;
const chunks = <T,>(list: T[], n = BATCH): T[][] => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, (i + 1) * n));

/** Les identifiants plus récents en face, ou absents ici. */
function newer(theirs: [string, string][], mine: Map<string, string>): string[] {
  return theirs.filter(([id, stamp]) => (mine.get(id) ?? '') < stamp).map(([id]) => id);
}

export async function pull(store: CarnetStore, remote: Remote, peer: string, progress: (done: number, total: number) => void = () => undefined): Promise<PullResult> {
  const theirs = await remote.digest();
  const mine = await store.digest();
  const watermark = await store.lastSync(peer);

  const head = await remote.records({ notebooks: newer(theirs.notebooks, new Map(mine.notebooks)), pages: newer(theirs.pages, new Map(mine.pages)) });

  // Les traits : seulement sur les pages dont l'empreinte diffère.
  const diff = Object.keys(theirs.heads).filter((id) => theirs.heads[id] !== mine.heads[id]);
  const tombs = await store.tombstones();
  const theirHeads = diff.length ? await remote.headsOf(diff) : {};
  const myHeads = diff.length ? await store.headsOf(diff) : {};
  const wanted: string[] = [];
  for (const pageId of diff) {
    const floor = tombs.get(pageId) ?? '';
    wanted.push(...newer((theirHeads[pageId] ?? []).filter(([, stamp]) => stamp > floor), new Map(myHeads[pageId])));
  }

  const elements: Element[] = [];
  let done = 0;
  progress(0, wanted.length);
  for (const part of chunks(wanted)) {
    elements.push(...(await remote.records({ elements: part })).elements);
    progress((done += part.length), wanted.length);
  }

  // Les fichiers joints d'abord : un carnet n'apparaît qu'avec ses PDF et ses images.
  const assetIds = new Set<string>();
  for (const p of head.pages as Page[]) if (p.pdf && !p.deleted) assetIds.add(p.pdf.asset);
  for (const e of elements) if (e.type === 'image' && !e.deleted) assetIds.add(e.asset);
  let files = 0;
  for (const id of assetIds) {
    if (await store.asset(id)) continue;
    const a = await remote.asset(id);
    if (!a) continue;
    await store.putAsset(a.data, a.mime, a.id);
    files++;
  }

  const result = await store.apply({ notebooks: head.notebooks, pages: head.pages, elements }, watermark);
  await store.markSynced(peer);
  return { received: result.changed, files, conflicts: result.conflicts, revived: result.revived };
}
