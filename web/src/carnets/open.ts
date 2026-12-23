/** Les carnets du compte connecté, ouverts une fois pour toute l'application : rangement, images, synchronisation. */
import { useEffect, useState } from 'react';
import { dbName, openBackend } from './idb';
import { Media } from './media';
import { CarnetStore } from './store';
import { SyncManager } from './syncManager';

export interface Carnets {
  userId: number;
  store: CarnetStore;
  media: Media;
  sync: SyncManager;
}

const opened = new Map<number, Promise<Carnets>>();

async function open(userId: number): Promise<Carnets> {
  if (typeof indexedDB === 'undefined') throw new Error('Ce navigateur ne permet pas de garder des notes sur l’appareil.');
  const store = await CarnetStore.open(await openBackend(dbName(userId)));
  // Demande au navigateur de ne pas effacer les notes quand la place manque (https seulement).
  void navigator.storage?.persist?.().catch(() => false);
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel(dbName(userId));
    store.subscribe((e) => {
      if (e.source !== 'tab') channel.postMessage({ pages: [...e.pages], notebooks: [...e.notebooks] });
    });
    channel.onmessage = (m: MessageEvent<{ pages: string[]; notebooks: string[] }>) => store.invalidate(m.data.pages, m.data.notebooks);
  }
  void store.gc().catch((e: unknown) => console.warn('carnets : ménage', e));
  return { userId, store, media: new Media(store), sync: new SyncManager(store, userId) };
}

export function openCarnets(userId: number): Promise<Carnets> {
  let p = opened.get(userId);
  if (!p) {
    p = open(userId);
    opened.set(userId, p);
    p.catch(() => opened.delete(userId));
  }
  return p;
}

/* La synchronisation tourne tant qu'un écran des carnets est ouvert (et un peu après, le temps de passer de l'un à l'autre). */
let screens = 0;
let stopTimer = 0;

export function useCarnets(userId: number | undefined): { carnets: Carnets | null; error: string | null } {
  const [state, setState] = useState<{ carnets: Carnets | null; error: string | null }>({ carnets: null, error: null });
  useEffect(() => {
    if (userId === undefined) return;
    let alive = true;
    let started: Carnets | null = null;
    openCarnets(userId).then(
      (c) => {
        if (!alive) return;
        started = c;
        screens++;
        clearTimeout(stopTimer);
        void c.sync.start();
        setState({ carnets: c, error: null });
      },
      (e: Error) => alive && setState({ carnets: null, error: e.message })
    );
    return () => {
      alive = false;
      if (!started) return;
      const c = started;
      if (--screens <= 0) stopTimer = window.setTimeout(() => screens <= 0 && c.sync.stop(), 4000);
    };
  }, [userId]);
  return state;
}
