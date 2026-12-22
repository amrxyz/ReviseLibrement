// Sur Cloudflare le SQL vient du Durable Object ; ce module remplace `node:sqlite` pour que le paquet se construise.
export class DatabaseSync {
  constructor() {
    throw new Error('node:sqlite est indisponible sur Cloudflare : le moteur du Durable Object doit être branché avant tout accès.');
  }
}
export type SQLInputValue = null | number | bigint | string | Uint8Array;
