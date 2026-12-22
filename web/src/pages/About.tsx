import { Link } from 'react-router-dom';
import { Notice, OriginBadge, TrustBadge } from '../components/ui';
import SITE from '../site.json';

/** Dit sans détour qui a écrit quoi, ce qui est contrôlé par un programme et ce qui ne l'est pas. */
export function AboutPage() {
  return (
    <div className="page page--narrow">
      <header className="page__head">
        <div>
          <h1>À propos du contenu</h1>
          <p className="page__lede">Qui a écrit quoi, ce qui est vérifié, et sous quelle licence.</p>
        </div>
      </header>

      <Notice tone="amber" title="Ce site n'est pas officiel">
        {SITE.avertissement}
      </Notice>

      <section className="sheet" aria-labelledby="legend">
        <div className="sheet__head"><h2 id="legend">Ce que veulent dire les étiquettes</h2></div>
        <dl className="legend-list">
          <div><dt><OriginBadge origin="redige" /></dt><dd>Texte original écrit par une IA.</dd></div>
          <div><dt><OriginBadge origin="contributeur" /></dt><dd>Texte original écrit par une personne qui contribue au projet.</dd></div>
          <div><dt><TrustBadge trust="calcul" /></dt><dd>Un programme a refait le calcul et trouve le même résultat que la solution. Cela prouve les nombres, pas la qualité de la rédaction.</dd></div>
          <div><dt><TrustBadge trust="relu" /></dt><dd>Solution relue par une personne.</dd></div>
          <div><dt><TrustBadge trust="non_verifie" /></dt><dd>Solution jamais vérifiée : à lire avec prudence.</dd></div>
        </dl>
      </section>

      <section className="sheet" aria-labelledby="licence">
        <div className="sheet__head"><h2 id="licence">Licences</h2></div>
        <p>Usage non commercial uniquement : tout usage commercial demande l’accord écrit d’amrxyz. Le code est sous licence <a href="https://polyformproject.org/licenses/noncommercial/1.0.0" target="_blank" rel="noreferrer">PolyForm Noncommercial 1.0.0</a>. Les fiches, questions et exercices fournis sont sous licence <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/deed.fr" target="_blank" rel="noreferrer">CC BY-NC-SA 4.0</a> : tu peux les copier, les modifier et les partager en citant leur origine et en gardant la même licence.</p>
        {SITE.programmes && <p>Les <Link to="/programmes">programmes officiels</Link> viennent des données ouvertes du ministère de l'Éducation nationale (Licence Ouverte 2.0).</p>}
      </section>

      <section className="sheet" aria-labelledby="doubt">
        <div className="sheet__head"><h2 id="doubt">Une erreur ?</h2></div>
        <p>Utilise <strong>Signaler une erreur</strong> sous le bloc concerné : le signalement arrive chez l'administrateur du site avec l'identifiant exact.</p>
        <p className="muted">Retour à l'<Link to="/">accueil</Link>.</p>
      </section>
    </div>
  );
}
