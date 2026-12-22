/** L'agent de l'application : comprend les demandes courantes en français (règles, pas modèle). */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fold, parseIntent, type Action, type IntentContext } from '../../web/src/agent/intents.ts';

const ctx: IntentContext = {
  pathname: '/',
  subjects: [
    { id: 'philo', name: 'Philosophie', code: 'PHI' },
    { id: 'lva', name: 'Langues vivantes', code: 'LVA' },
    { id: 'lca', name: 'Langues anciennes', code: 'LCA' },
    { id: 'stats', name: 'Statistiques', code: 'STA' }
  ]
};
const actions = (text: string): Action[] | null => parseIntent(text, ctx)?.actions ?? null;

describe('agent : navigation', () => {
  it('ouvre un endroit de l’application', () => {
    assert.deepEqual(actions('Ouvre le planning'), [{ type: 'navigate', to: '/planning' }]);
    assert.deepEqual(actions('va au classement'), [{ type: 'navigate', to: '/classement' }]);
    assert.deepEqual(actions("emmène-moi au carnet d'erreurs"), [{ type: 'navigate', to: '/erreurs' }]);
    assert.deepEqual(actions('ouvre les labos'), [{ type: 'navigate', to: '/labos' }]);
  });

  it('ouvre une matière, avec son onglet', () => {
    assert.deepEqual(actions("ouvre philosophie"), [{ type: 'navigate', to: '/matieres/philo' }]);
    assert.deepEqual(actions("va aux TD de philosophie"), [{ type: 'navigate', to: '/matieres/philo/td' }]);
    assert.deepEqual(actions('ouvre les annales de statistiques'), [{ type: 'navigate', to: '/matieres/stats/annales' }]);
  });

  it('demande laquelle quand deux matières correspondent', () => {
    const i = parseIntent('ouvre langues', ctx)!;
    assert.deepEqual(i.actions, []);
    assert.match(i.reply, /Plusieurs matières/);
  });

  it('montre du doigt un endroit quand on demande où il est', () => {
    assert.deepEqual(actions('où est le planning ?'), [{ type: 'pointTo', path: '/planning' }]);
    assert.deepEqual(actions('Où se trouve le classement'), [{ type: 'pointTo', path: '/classement' }]);
    assert.match(parseIntent('où est le planning ?', ctx)!.reply, /créneaux/);
  });

  it('revient en arrière', () => {
    assert.deepEqual(actions('retour'), [{ type: 'back' }]);
    assert.deepEqual(actions('reviens à la page précédente'), [{ type: 'back' }]);
  });
});

describe('agent : surlignage et page', () => {
  it('surligne les formules et les encadrés', () => {
    assert.deepEqual(actions('surligne les formules'), [{ type: 'highlight', what: 'formulas' }]);
    assert.deepEqual(actions('montre-moi les pièges'), [{ type: 'highlight', what: 'pieges' }]);
    assert.deepEqual(actions('mets en évidence les définitions'), [{ type: 'highlight', what: 'definitions' }]);
    assert.deepEqual(actions('surligne ce qu’il faut retenir'), [{ type: 'highlight', what: 'retenir' }]);
  });

  it('enlève le surlignage', () => {
    assert.deepEqual(actions('enlève le surlignage'), [{ type: 'clearHighlight' }]);
    assert.deepEqual(actions('efface tout ce que tu as surligné'), [{ type: 'clearHighlight' }]);
  });

  it('enchaîne une navigation et un surlignage', () => {
    assert.deepEqual(actions("ouvre les cours de philosophie et surligne les formules"), [
      { type: 'navigate', to: '/matieres/philo/cm' },
      { type: 'highlight', what: 'formulas' }
    ]);
  });

  it('défile et va à une section', () => {
    assert.deepEqual(actions('remonte en haut'), [{ type: 'scroll', to: 'top' }]);
    assert.deepEqual(actions('descends en bas de la page'), [{ type: 'scroll', to: 'bottom' }]);
    assert.deepEqual(actions('va à la section gradient conjugué'), [{ type: 'scroll', to: { heading: 'gradient conjugue' } }]);
  });
});

describe('agent : l’assistante elle-même', () => {
  it('se met sur le côté ou en bulle', () => {
    assert.deepEqual(actions('mets-toi sur le côté'), [{ type: 'layout', mode: 'dock' }]);
    assert.deepEqual(actions('passe en bulle flottante'), [{ type: 'layout', mode: 'float' }]);
  });

  it('ferme le support ou se ferme', () => {
    assert.deepEqual(actions('ferme le pdf'), [{ type: 'closeSource' }]);
    assert.deepEqual(actions('ferme-toi'), [{ type: 'closeAssistant' }]);
  });

  it('dit ce qu’elle sait faire', () => {
    const i = parseIntent('que peux-tu faire ?', ctx)!;
    assert.deepEqual(i.actions, []);
    assert.match(i.reply, /ouvre le planning/);
  });
});

describe('agent : ce qui n’est pas une commande part au modèle', () => {
  it('laisse passer les questions de cours', () => {
    for (const q of ["Explique-moi la loi d'Amdahl", 'Pourquoi le gradient est-il orthogonal aux courbes de niveau ?', 'Quelle est la différence entre État et Stratégie ?', 'Je bloque, par où commencer ?']) {
      assert.equal(parseIntent(q, ctx), null, q);
    }
  });

  it('ne prend pas « planning » dans une question de cours pour une commande', () => {
    assert.equal(parseIntent("C'est quoi l'ordonnancement de tâches dans un planning ?", ctx), null);
  });

  it('replie les accents et la ponctuation', () => {
    assert.equal(fold("Où est l’« emploi du temps » ?"), 'ou est l emploi du temps');
  });
});

describe('agent : la visite guidée', () => {
  const tour = (text: string) => parseIntent(text, ctx)?.actions ?? null;

  it("se lance sur demande", () => {
    for (const q of ["Fais-moi visiter l'application", 'visite guidée', 'refais la visite', 'je suis perdu', 'explique-moi comment utiliser le site', 'comment ça marche ?']) {
      assert.deepEqual(tour(q), [{ type: 'startTour' }], q);
    }
  });

  it("ne se lance pas pour une question de cours", () => {
    for (const q of ['Comment ça marche la fenêtre glissante de TCP ?', 'comment marche le gradient conjugué', 'explique-moi le théorème de Taylor']) {
      assert.equal(parseIntent(q, ctx), null, q);
    }
  });
});

describe('agent : la visite de bienvenue à l’inscription', () => {
  const fake = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  };

  it('attend le compte qui vient de s’inscrire, une seule fois', async () => {
    const { markWelcomeTour, takeWelcomeTour } = await import('../../web/src/agent/welcome.ts');
    const s = fake();
    markWelcomeTour(42, s);
    assert.equal(takeWelcomeTour(42, s), true);
    assert.equal(takeWelcomeTour(42, s), false);
  });

  it('ne se lance pas pour un autre compte, ni sans inscription', async () => {
    const { markWelcomeTour, takeWelcomeTour } = await import('../../web/src/agent/welcome.ts');
    const s = fake();
    assert.equal(takeWelcomeTour(7, s), false);
    markWelcomeTour(42, s);
    assert.equal(takeWelcomeTour(7, s), false);
    assert.equal(takeWelcomeTour(42, s), true);
  });

  it('ne plante pas quand le stockage est indisponible', async () => {
    const { markWelcomeTour, takeWelcomeTour } = await import('../../web/src/agent/welcome.ts');
    const broken = { getItem: () => { throw new Error('refusé'); }, setItem: () => { throw new Error('refusé'); }, removeItem: () => { throw new Error('refusé'); } };
    assert.doesNotThrow(() => markWelcomeTour(1, broken));
    assert.equal(takeWelcomeTour(1, broken), false);
    assert.equal(takeWelcomeTour(1, null), false);
  });

  it('couvre aussi la connexion à l’ordinateur pour l’iPad et l’iPhone', async () => {
    const { TOUR } = await import('../../web/src/agent/tour.ts');
    assert.ok(TOUR.some((s) => s.id === 'link'));
  });
});

describe('agent : les étapes de la visite', () => {
  it("ont chacune un titre, un texte, une page valide, et un identifiant unique", async () => {
    const { TOUR } = await import('../../web/src/agent/tour.ts');
    assert.ok(TOUR.length >= 10);
    assert.equal(new Set(TOUR.map((s) => s.id)).size, TOUR.length);
    for (const s of TOUR) {
      assert.ok(s.title.length > 3 && s.text.length > 20, s.id);
      assert.ok(!s.path || s.path.startsWith('/'), s.id);
    }
  });

  it("n'emmènent que vers des pages et des exemples qui existent dans le contenu", async () => {
    const { TOUR } = await import('../../web/src/agent/tour.ts');
    const { loadCatalog } = await import('../src/content/catalog.ts');
    const cat = loadCatalog();
    for (const s of TOUR) {
      const chapter = /^\/chapitres\/(.+)$/.exec(s.path ?? '')?.[1];
      const exercise = /^\/exercices\/(.+)$/.exec(s.path ?? '')?.[1];
      const subject = /^\/matieres\/([^/]+)/.exec(s.path ?? '')?.[1];
      if (chapter) assert.ok(cat.chapterById.has(chapter), `chapitre ${chapter}`);
      if (exercise) assert.ok(cat.exercises.has(exercise), `exercice ${exercise}`);
      if (subject) assert.ok(cat.subjectById.has(subject), `matière ${subject}`);
    }
  });
});

describe('agent : la leçon guidée', () => {
  it("se lance sur demande", () => {
    for (const q of ["Apprends-moi ce cours", 'fais-moi le cours', 'explique-moi ce chapitre pas à pas', 'on revoit ce cours', 'guide-moi dans ce cours', 'leçon guidée']) {
      assert.deepEqual(parseIntent(q, ctx)?.actions, [{ type: 'startLesson' }], q);
    }
  });

  it("ne se lance pas pour une question sur une notion", () => {
    for (const q of ["Explique-moi le cours de Dijkstra en une phrase ?", "explique-moi la notion de cours d'eau", "Apprends-moi à calculer un gradient"]) {
      // ces phrases ne sont pas des demandes de leçon guidée de la fiche ouverte
      const actions = parseIntent(q, ctx)?.actions ?? [];
      assert.ok(!actions.some((a) => a.type === 'startLesson'), q);
    }
  });
});

describe("agent : tolère les fautes de frappe et d'orthographe", () => {
  it("comprend des phrases mal écrites", () => {
    assert.deepEqual(actions('ouvr le plannig'), [{ type: 'navigate', to: '/planning' }]);
    assert.deepEqual(actions('surlign les formuls'), [{ type: 'highlight', what: 'formulas' }]);
    assert.deepEqual(actions('ouvre le clasement'), [{ type: 'navigate', to: '/classement' }]);
    assert.deepEqual(actions("ou est le carnet d'erreur ?"), [{ type: 'pointTo', path: '/erreurs' }]);
    assert.deepEqual(actions("va aux TD de philosopie"), [{ type: 'navigate', to: '/matieres/philo/td' }]);
    assert.deepEqual(actions('fais moi viziter lapplication'), [{ type: 'startTour' }]);
    assert.deepEqual(actions('fais moi visiter lapplication'), [{ type: 'startTour' }]);
  });

  it("ne déforme pas une question de cours", () => {
    for (const q of ['Explique le gradient conjugué', "Quelle est la complexité de l'algorithme de Dijkstra ?", 'Pourquoi le code Java ne compile pas ?']) {
      assert.equal(parseIntent(q, ctx), null, q);
    }
  });

  it("calcule la distance entre deux mots, échange de lettres compris", async () => {
    const { distance } = await import('../../web/src/agent/intents.ts');
    assert.equal(distance('planning', 'plannig', 2), 1);
    assert.equal(distance('classement', 'clasement', 2), 1);
    assert.equal(distance('visiter', 'viistre', 2), 2);
    assert.equal(distance('abc', 'xyz', 1), 2);
  });
});

describe('agent : abréviations, vouvoiement et destination introuvable', () => {
  it('comprend « stats », « stat » et le vouvoiement, avec des fautes', () => {
    assert.deepEqual(actions('ouvrez annnalles de stat'), [{ type: 'navigate', to: '/matieres/stats/annales' }]);
    assert.deepEqual(actions('ouvre exos supp de stats'), [{ type: 'navigate', to: '/matieres/stats/exos' }]);
    assert.deepEqual(actions('allez aux TD de stat'), [{ type: 'navigate', to: '/matieres/stats/td' }]);
  });

  it("dit qu'il n'a pas trouvé plutôt que de passer un ordre au modèle", () => {
    const i = parseIntent('va chez le truc machin chose', ctx)!;
    assert.deepEqual(i.actions, []);
    assert.match(i.reply, /pas trouvé où aller/);
  });

  it('transforme « ouvre la fiche du TD 0 » en clic sur un bouton de la page', () => {
    assert.deepEqual(actions('ouvre fiche du TD 0'), [{ type: 'click', label: 'fiche du td 0' }]);
    assert.deepEqual(actions('clique sur Sujet du TD'), [{ type: 'click', label: 'sujet du td' }]);
  });

  it('laisse partir au modèle une question qui commence autrement', () => {
    assert.equal(parseIntent('Pourquoi ouvrir un socket avant de lire ?', ctx), null);
    assert.equal(parseIntent("Montre-moi comment fonctionne TCP", ctx), null);
  });
});

describe('agent : trouver le bon bouton de la page', () => {
  it('départage les boutons identiques par le code de leur carte', async () => {
    const { pickControl } = await import('../../web/src/agent/click.ts');
    const controls = [
      { text: 'sujet du td', code: 'td0' },
      { text: 'fiche du td', code: 'td0' },
      { text: 'sujet du td', code: 'td1' },
      { text: 'fiche du td', code: 'td1' },
      { text: 'aide cours', code: 'td1' },
      { text: 'chapitre vu', code: null },
      { text: 'supprimer mon compte', code: null }
    ];
    assert.deepEqual(pickControl('fiche du td 0', controls), { status: 'ok', index: 1 });
    assert.deepEqual(pickControl('fiche td1', controls), { status: 'ok', index: 3 });
    assert.deepEqual(pickControl('aide cours', controls), { status: 'ok', index: 4 });
    assert.deepEqual(pickControl('fiche du td', controls), { status: 'many', count: 2 });
    assert.deepEqual(pickControl('fich du td 0', controls), { status: 'ok', index: 1 });
    assert.deepEqual(pickControl('truc inconnu', controls), { status: 'none' });
  });

  it('ne clique jamais sur effacer, quitter ou marquer comme vu', async () => {
    const { pickControl } = await import('../../web/src/agent/click.ts');
    const controls = [{ text: 'chapitre vu', code: null }, { text: 'supprimer mon compte', code: null }];
    assert.deepEqual(pickControl('chapitre vu', controls), { status: 'none' });
    assert.deepEqual(pickControl('supprimer mon compte', controls), { status: 'none' });
  });
});

describe('agent : comprend une demande dite avec ses propres mots', () => {
  const cases: [string, Action[]][] = [
    ["emmène-moi là où je peux changer l'apparence du site", [{ type: 'navigate', to: '/reglages' }]],
    ['je veux passer en mode sombre', [{ type: 'navigate', to: '/reglages' }]],
    ['comment je change mon mot de passe ?', [{ type: 'navigate', to: '/reglages' }]],
    ['je veux voir mes créneaux de la semaine', [{ type: 'navigate', to: '/planning' }]],
    ['où je note quand je révise ?', [{ type: 'navigate', to: '/planning' }]],
    ['montre-moi comment je me situe par rapport aux autres', [{ type: 'navigate', to: '/classement' }]],
    ["je voudrais retrouver les exercices que j'ai ratés", [{ type: 'navigate', to: '/erreurs' }]],
    ['comment réviser sans internet ?', [{ type: 'navigate', to: '/hors-ligne' }]],
    ['je veux brancher chatgpt sur mes cours', [{ type: 'navigate', to: '/ia' }]],
    ['présente-moi le site', [{ type: 'startTour' }]],
    ['laisse-moi tranquille', [{ type: 'closeAssistant' }]],
    ['tu peux te ranger à droite ?', [{ type: 'layout', mode: 'dock' }]],
    ['reviens où j’étais', [{ type: 'back' }]]
  ];

  it('rattache la phrase à la bonne action', () => {
    const wrong = cases.filter(([q, want]) => JSON.stringify(actions(q)) !== JSON.stringify(want)).map(([q]) => `${q} → ${JSON.stringify(actions(q))}`);
    assert.deepEqual(wrong, []);
  });

  it('supporte les fautes dans ces formulations', () => {
    assert.deepEqual(actions('je veu voir mes crenaux de la semaine'), [{ type: 'navigate', to: '/planning' }]);
    assert.deepEqual(actions('je veux passer en mode sonbre'), [{ type: 'navigate', to: '/reglages' }]);
    assert.deepEqual(actions('ou sont mes cours ?')?.[0]?.type, 'pointTo');
  });

  it('laisse les questions de cours au modèle, même avec un mot du lexique', () => {
    for (const q of ['Pourquoi le planning de processus round robin est équitable ?', 'Explique-moi la loi d’Amdahl', "C'est quoi un datagramme ?", 'Comment calculer le MTU minimal ?', 'Quelle est la différence entre TCP et UDP ?', 'Donne-moi un exemple de pattern décorateur']) {
      assert.equal(parseIntent(q, ctx), null, q);
    }
  });
});

describe("agent : la traduction des étiquettes d'action", () => {
  it("traduit les étiquettes en actions, et ignore celles qu'elle ne connaît pas", async () => {
    const { labelToActions } = await import('../../web/src/agent/labels.ts');
    const subjects = ['philo', 'lva'];
    assert.deepEqual(labelToActions('ouvrir:planning', subjects), [{ type: 'navigate', to: '/planning' }]);
    assert.deepEqual(labelToActions('matiere:philo/td', subjects), [{ type: 'navigate', to: '/matieres/philo/td' }]);
    assert.deepEqual(labelToActions('matiere:inconnue', subjects), []);
    assert.deepEqual(labelToActions('surligner:formulas', subjects), [{ type: 'highlight', what: 'formulas' }]);
    assert.deepEqual(labelToActions('visite', subjects), [{ type: 'startTour' }]);
    assert.deepEqual(labelToActions('aucune', subjects), []);
    assert.deepEqual(labelToActions('supprimer:tout', subjects), []);
  });
});

describe("réponses du modèle : mise en forme", () => {
  it("remet d'aplomb encadrés, formules et titres", async () => {
    const { formatAnswer } = await import('../../web/src/answerFormat.ts');
    const out = formatAnswer('[[aucune]] Voici l\'idée.\n> [!retenir] À retenir\nPremière ligne\nDeuxième ligne\n\n$$f(x) = x^2$$\n# Titre');
    assert.match(out, /^Voici l'idée\./);
    assert.match(out, /> \[!retenir\] À retenir\n> Première ligne\n> Deuxième ligne\n\n\$\$f\(x\) = x\^2\$\$/);
    assert.match(out, /\*\*Titre\*\*/);
    assert.doesNotMatch(out, /\[\[/);
  });
});
