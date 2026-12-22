# Mettre en ligne

Choisis avec la personne, du plus simple au plus exposé. Ce qui est « non testé » ne l'a pas été sur ce dépôt : préviens-la et vérifie à chaque étape.

| Besoin | Solution |
| --- | --- |
| Elle seule, sur son ordinateur | `npm run build` puis `npm start` |
| Téléphone ou tablette à la maison | la même chose avec `HOST=0.0.0.0` |
| Un groupe, sur une machine à elle (VPS, NAS) | Docker |
| Gratuit, sans serveur | Cloudflare |

## Sur le réseau de la maison

Dans `.env` : `HOST=0.0.0.0`, puis redémarrer. L'adresse est `http://<IP de l'ordinateur>:4000` : trouve-la toi-même (`ipconfig` sous Windows, ligne « Adresse IPv4 » de la carte Wi-Fi) et donne-lui l'adresse complète à taper sur le téléphone. Windows peut demander d'autoriser Node dans le pare-feu : accepter pour les réseaux **privés** seulement. Le trafic passe en clair : réseau de confiance seulement, et ne redirige jamais ce port depuis la box.

**Crée le compte administrateur avant d'ouvrir le site aux autres** : le premier compte créé est administrateur.

## Docker (non testé)

```bash
docker compose up -d --build
```

- `.env` doit contenir `INVITE_CODE` (long et aléatoire) : `docker-compose.yml` l'exige.
- Les PDF sont montés depuis `SOURCES_PATH` (`./sources` par défaut). Après `npm run ingest`, le texte extrait est dans `data/`, que le conteneur n'emporte pas : lance l'ingestion dans le conteneur (`docker compose exec revise node server/tools/ingest.ts`).
- Avec un nom de domaine : `SITE_ADDRESS`, `SECURE_COOKIES=true`, `TRUST_PROXY=true`, `ALLOWED_ORIGINS=https://<domaine>`, puis `docker compose -f docker-compose.yml -f docker-compose.tls.yml up -d` (HTTPS automatique).
- La base est dans le volume `revise-data` : propose une sauvegarde régulière.
- Après une modification du contenu, reconstruire : `docker compose up -d --build`.

## Cloudflare (offre gratuite, non testé)

Il faut un compte Cloudflare. **La personne se connecte elle-même** (`npx wrangler login`) ; ne demande aucun jeton ni mot de passe.

1. Choisir un nom de projet (ex. `revisions-de-sam`). Le remplacer dans `wrangler.jsonc` (`name`, `PUBLIC_URL`), `cloudflare/pages/wrangler.jsonc` (`name`, `script_name`) et dans `cf:deploy` de `package.json` (`--project-name`). `script_name` doit être égal au `name` du Worker.
2. Si des PDF existent : `npm run ingest`.
3. Code d'invitation, saisi par elle : `npx wrangler secret put INVITE_CODE`, et `SIGNUP` sur `invite` dans `wrangler.jsonc` si d'autres comptes doivent s'inscrire seuls.
4. `npm run cf:deploy`.
5. Elle ouvre le site tout de suite et crée le compte administrateur, avant de partager l'adresse.

`cf:deploy` envoie **tous les PDF** des dossiers déclarés par les matières (servis derrière la connexion). Fais la liste avant, et utilise `ignore` pour ceux qui ne doivent pas partir.

## Avant d'ouvrir à d'autres

- Le site a des comptes et un classement : celui qui l'héberge est responsable des données. En France, l'accord d'un parent est nécessaire avant 15 ans.
- Contenu non libre : accès sur inscription seulement, jamais `SIGNUP=open`.
