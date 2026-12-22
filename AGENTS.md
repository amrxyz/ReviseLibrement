# Consignes pour les assistants IA

Ce dépôt est **ReviseLibre**, une plateforme de révision que chacun héberge.

## La personne veut sa plateforme, ajouter des cours, l'héberger ou dépanner

Lis en entier [.claude/skills/creer-ma-plateforme/SKILL.md](.claude/skills/creer-ma-plateforme/SKILL.md) et **guide-la pas à pas** en le suivant, même si tu ne sais pas charger les « skills ». Commence par :

```bash
node scripts/plateforme.mjs suivant
```

Cette commande dit où elle en est et quoi faire ensuite.

## Développer le code

- `npm run dev` (développement), `npm test`, `npm run typecheck` (après `npm run cf:bundle`), `npm run content:check`.
- Format du contenu : [references/format.md](.claude/skills/creer-ma-plateforme/references/format.md).
- Règles de contribution et licences : [CONTRIBUTING.md](CONTRIBUTING.md). Usage non commercial uniquement.
