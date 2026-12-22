# Contribuer

## Une seule règle non négociable

N'ajoute que ce que tu as le droit de diffuser : un texte **écrit par toi**, ou une ressource sous licence compatible avec CC BY-NC-SA 4.0 (CC0, CC BY, CC BY-NC, CC BY-NC-SA, Licence Ouverte), créditée dans `credits`. Une ressource en CC BY-SA ne convient pas : sa licence interdit d'ajouter la clause non commerciale.

Jamais : le cours d'un professeur, un manuel, un sujet ou un corrigé sans licence libre, un scan, une copie d'élève. Aucune donnée personnelle.

## Licence de ta contribution

En proposant une contribution, tu acceptes qu'elle soit publiée sous les licences du projet (code : [PolyForm Noncommercial](LICENSE), contenus : [CC BY-NC-SA 4.0](LICENSE-CONTENU.md)) et qu'amrxyz puisse autoriser des usages commerciaux qui l'incluent.

## Écrire une fiche

- `origin: contributeur` si tu l'as écrite, `origin: redige` si une IA l'a écrite.
- `trust` d'un exercice : `calcul` (ajoute la vérification dans `server/verify/`), `relu` (tu l'as vérifié) ou `non_verifie`.
- Une ressource adaptée :

```yaml
credits:
  - title: "Titre de la ressource"
    author: "Auteur"
    url: "https://…"
    licence: "CC BY 4.0"
```

Avant d'ouvrir une demande de fusion : `npm run content:check`, `npm test`, `npm run typecheck`.
