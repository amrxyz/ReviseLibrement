/** Le moteur de rangement du navigateur : une base IndexedDB par compte, sur cet appareil. */
import type { Backend, Op, StoreName } from './store';

const request = <T,>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

export function dbName(userId: number): string {
  return `carnets-u${userId}`;
}

export async function openBackend(name: string): Promise<Backend> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('notebooks', { keyPath: 'id' });
      d.createObjectStore('pages', { keyPath: 'id' }).createIndex('parent', 'notebookId');
      d.createObjectStore('elements', { keyPath: 'id' }).createIndex('parent', 'pageId');
      d.createObjectStore('assets', { keyPath: 'id' });
      d.createObjectStore('meta', { keyPath: 'k' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error('Ferme les autres onglets du site puis recharge la page.'));
  });
  // Une version plus récente du site, dans un autre onglet, doit pouvoir mettre la base à jour.
  db.onversionchange = () => db.close();
  const read = (store: StoreName) => db.transaction(store, 'readonly').objectStore(store);
  return {
    get: <T,>(store: StoreName, key: string) => request(read(store).get(key)) as Promise<T | undefined>,
    getAll: <T,>(store: StoreName) => request(read(store).getAll()) as Promise<T[]>,
    byIndex: <T,>(store: 'pages' | 'elements', value: string) => request(read(store).index('parent').getAll(value)) as Promise<T[]>,
    write: (ops: Op[]) =>
      new Promise<void>((resolve, reject) => {
        if (!ops.length) return resolve();
        const tx = db.transaction([...new Set(ops.map((o) => o.store))], 'readwrite');
        for (const op of ops) {
          if (op.put) tx.objectStore(op.store).put(op.put);
          else if (op.del !== undefined) tx.objectStore(op.store).delete(op.del);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error("L'écriture a été annulée (stockage plein ?)."));
      }),
    close: () => db.close()
  };
}
