import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useSubjects } from '../hooks';
import { controlLabel, subjStyle } from '../lib';
import { analyse, courseAverage, fmtGrade, needed, neededInCourse, parseNumber, readGrade, ueSummaries, MAX_GRADE, type CourseInput, type Need, type PartInput, type UeSummary } from '../gradeCalc';
import { UES_S1, ueWeights, type CalcSubject, type UeDef } from '../maquette';
import { Icon } from '../components/Icon';
import { ErrorNote, Notice, Spinner, SubjectTag } from '../components/ui';

/**
 * Calculateur de moyenne : on saisit les notes déjà obtenues (et les coefficients, préremplis avec ceux du site),
 * on choisit la moyenne générale visée, et le calculateur dit quelle note il faut sur ce qui reste.
 * Les matières sont rangées par unité d'enseignement (UE, fiche M3C) : chaque UE a sa moyenne, et la moyenne générale pèse les UE (maquette.ts).
 * Tout se calcule dans le navigateur ; la saisie est gardée sur cet appareil.
 */

/** Une UE de la fiche (ou `null` : les matières du site que la fiche ne range dans aucune UE) et ses matières. */
interface Group { ue: UeDef | null; items: CalcSubject[] }
interface RowState { coef?: string; grade: string; included: boolean; parts: PartInput[] }
interface Saved { target: string; others: string; rows: Record<string, RowState> }

const KEY = 'rv_moyenne_v1';
const PRESETS = ['10', '12', '14', '16'];
const blankRow = (): RowState => ({ grade: '', included: true, parts: [] });

function load(): Saved {
  const empty: Saved = { target: '12', others: '', rows: {} };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return empty;
    const v = JSON.parse(raw) as Partial<Saved>;
    return {
      target: typeof v.target === 'string' ? v.target : empty.target,
      others: typeof v.others === 'string' ? v.others : empty.others,
      rows: v.rows && typeof v.rows === 'object' ? v.rows : {}
    };
  } catch {
    return empty;
  }
}

function store(s: Saved): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* stockage indisponible : le calculateur marche, sans mémoire */
  }
}

/** Le coefficient effectif : celui que l'étudiant a corrigé, sinon celui du site. */
function coefOf(s: CalcSubject, r: RowState | undefined): number {
  if (r?.coef === undefined) return s.coef;
  return parseNumber(r.coef) ?? 0;
}

export function GradesPage() {
  const subjects = useSubjects();
  const [saved, setSaved] = useState<Saved>(load);
  useEffect(() => store(saved), [saved]);

  const list = useMemo(() => subjects.data?.filter((s) => s.mine), [subjects.data]);
  const weights = useMemo(() => ueWeights(UES_S1), []);
  /** Les matières rangées par UE (dans l'ordre de la fiche) ; celles que la maquette ne connaît pas finissent à part, sans UE. */
  const groups = useMemo<Group[]>(() => {
    const byId = new Map((list ?? []).map((s) => [s.id, s]));
    const known = new Set(UES_S1.flatMap((u) => u.subjects));
    const out: Group[] = UES_S1.map((ue) => ({ ue, items: [...ue.subjects.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])), ...ue.extras] }));
    const others = (list ?? []).filter((s) => !known.has(s.id));
    if (others.length > 0) out.push({ ue: null, items: others });
    return out;
  }, [list]);
  const courses = useMemo<CourseInput[]>(
    () => groups.flatMap((g) => g.items.map((s) => {
      const r = saved.rows[s.id] ?? blankRow();
      return { id: s.id, coef: coefOf(s, r), threshold: s.threshold, included: r.included, grade: r.grade, parts: r.parts, ...(g.ue ? { ue: g.ue.id } : {}) };
    })),
    [groups, saved.rows]
  );

  if (subjects.isLoading) return <div className="page"><Spinner /></div>;
  if (subjects.error || !list) return <div className="page"><ErrorNote error={subjects.error} /></div>;

  const patch = (id: string, f: (r: RowState) => RowState): void =>
    setSaved((s) => ({ ...s, rows: { ...s.rows, [id]: f(s.rows[id] ?? blankRow()) } }));

  const targetRead = readGrade(saved.target);
  const target = targetRead.value;
  const othersRead = readGrade(saved.others);
  // Champ vide : les autres matières restantes finissent pile à l'objectif (l'hypothèse la plus naturelle).
  const others = othersRead.value ?? target ?? 10;
  const a = analyse(courses, weights);
  const need = target === null ? null : needed(courses, target, weights);
  const ueSum = ueSummaries(courses, weights, UES_S1.map((u) => u.id));
  const hasKnown = a.knownShare > 0;
  const anyChange = Object.values(saved.rows).some((r) => r.grade !== '' || r.parts.length > 0 || r.coef !== undefined || !r.included);
  const minThreshold = Math.min(...list.map((s) => s.threshold ?? 6));
  const ueSumOf = (id: string): UeSummary | undefined => ueSum.find((x) => x.ue === id);

  return (
    <div className="page grades">
      <header className="page__head">
        <div>
          <h1>Calculateur de moyenne</h1>
          <p className="page__lede">
            Entre tes notes et les coefficients, choisis la moyenne générale que tu veux : le calculateur te dit quelle note viser sur ce qu’il te reste à passer.
          </p>
        </div>
        <div className="page__actions">
          <button
            type="button"
            className="btn"
            disabled={!anyChange}
            onClick={() => {
              if (window.confirm('Effacer toutes les notes, les évaluations détaillées et les coefficients modifiés ?')) setSaved((s) => ({ ...s, rows: {} }));
            }}
          >
            <Icon name="undo" />Tout effacer
          </button>
        </div>
      </header>

      <section className="sheet grades__goal" aria-label="Moyenne visée">
        <div className="grades__goal-head">
          <div className="field grades__target">
            <label htmlFor="g-target">Moyenne générale visée</label>
            <div className="grades__target-input">
              <input
                id="g-target"
                className="input num"
                inputMode="decimal"
                autoComplete="off"
                value={saved.target}
                aria-invalid={targetRead.error}
                onChange={(e) => setSaved((s) => ({ ...s, target: e.target.value }))}
              />
              <span className="grades__out">/ 20</span>
            </div>
            {targetRead.error && <span className="error">Une moyenne entre 0 et 20.</span>}
          </div>
          <div className="grades__presets" role="group" aria-label="Objectifs courants">
            {PRESETS.map((p) => (
              <button key={p} type="button" className={`chip${saved.target.trim() === p ? ' is-on' : ''}`} aria-pressed={saved.target.trim() === p} onClick={() => setSaved((s) => ({ ...s, target: p }))}>
                {p}
              </button>
            ))}
          </div>
        </div>

        <Verdict need={need} target={target} a={a} />

        <dl className="grades__facts">
          <div>
            <dt>Moyenne de tes notes actuelles</dt>
            <dd className="mono">{a.final !== null ? fmtGrade(a.final) : a.current !== null ? fmtGrade(a.current) : '—'}<span className="grades__out"> / 20</span></dd>
            <dd className="faint">{a.final !== null ? 'moyenne générale définitive' : a.current !== null ? 'sur les notes déjà entrées' : 'aucune note entrée'}</dd>
          </div>
          <div>
            <dt>Déjà fixé</dt>
            <dd className="mono">{Math.round(a.knownShare * 100)}<span className="grades__out"> %</span></dd>
            <dd className="faint">de la moyenne générale</dd>
          </div>
          <div>
            <dt>Moyenne finale possible</dt>
            <dd className="mono">{fmtGrade(a.floor)}<span className="grades__out"> à </span>{fmtGrade(a.ceiling)}</dd>
            <dd className="faint">avec 0 puis 20 sur ce qui reste</dd>
          </div>
        </dl>

        {hasKnown || a.openShare > 0 ? (
          <div className="grades__ladder" aria-label="Note nécessaire selon l’objectif">
            <p className="grades__ladder-title">Selon la moyenne que tu vises</p>
            <ul>
              {[10, 12, 14, 16].map((t) => (
                <li key={t}>
                  <span className="grades__ladder-goal mono">{t}</span>
                  <span className="grades__ladder-need"><NeedText need={needed(courses, t, weights)} short /></span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {need?.kind === 'needed' && need.grade < minThreshold && (
          <p className="grades__fine faint">Sous la note seuil de <span className="mono">{minThreshold}/20</span>, une matière pose problème : vise au moins {minThreshold} partout, même si le calcul tolère moins.</p>
        )}
      </section>

      {UES_S1.length > 0 && <section className="sheet gue-summary" aria-label="Moyenne de chaque UE">
        <div className="sheet__head">
          <h2>Moyenne de chaque UE</h2>
          <span className="faint">regroupements</span>
        </div>
        <ul className="gue-cards">
          {UES_S1.map((ue) => <UeCard key={ue.id} ue={ue} u={ueSumOf(ue.id)} totalWeight={a.coefTotal} />)}
        </ul>
        <p className="faint gue-summary__hint">
          Moyenne d’une UE = Σ (coef × note) ÷ Σ coef de ses matières ; moyenne générale = Σ (coef UE × moyenne UE) ÷ Σ coef UE
          ({UES_S1.map((u) => u.coef).join(' + ')} = {UES_S1.reduce((n, u) => n + u.coef, 0)}).
        </p>
      </section>}

      <section className="sheet grades__list" aria-label="Matières">
        <div className="sheet__head">
          <h2>Tes matières</h2>
          <span className="faint">Σ coef <span className="mono">{fmtGrade(a.coefTotal)}</span></span>
        </div>

        <div className="grades__hyp field">
          <label htmlFor="g-others">Colonne « À viser » : je suppose que les autres matières restantes finissent à (vide = ton objectif)</label>
          <div className="grades__target-input grades__target-input--sm">
            <input
              id="g-others"
              className="input num"
              inputMode="decimal"
              autoComplete="off"
              placeholder={target === null ? '' : fmtGrade(target)}
              value={saved.others}
              aria-invalid={othersRead.error}
              onChange={(e) => setSaved((s) => ({ ...s, others: e.target.value }))}
            />
            <span className="grades__out">/ 20</span>
          </div>
        </div>

        <div className="grades__head" aria-hidden>
          <span>Matière</span>
          <span>Coef</span>
          <span>Note</span>
          <span>À viser</span>
        </div>

        {groups.map((g) => {
          const sum = g.ue ? ueSumOf(g.ue.id) : undefined;
          return (
            <div key={g.ue?.id ?? 'autres'} className="gue" role="group" aria-label={g.ue ? `${g.ue.code} ${g.ue.name}` : 'Autres matières'}>
              <div className="gue__head">
                <span className="gue__code mono">{g.ue?.code ?? '—'}</span>
                <strong className="gue__name">{g.ue?.name ?? 'Autres matières'}</strong>
                {g.ue && <span className="gue__meta faint">coef {g.ue.coef}</span>}
                {sum && sum.average !== null && (
                  <span className="gue__avg mono" title={sum.final !== null ? 'Moyenne définitive de l’UE' : 'Moyenne des notes déjà saisies de l’UE'}>
                    {fmtGrade(sum.average)}<span className="grades__out"> / 20</span>
                  </span>
                )}
              </div>
              <ul className="grades__rows">
                {g.items.map((s) => {
                  const r = saved.rows[s.id] ?? blankRow();
                  const c = courses.find((x) => x.id === s.id)!;
                  return (
                    <CourseRow
                      key={s.id}
                      s={s}
                      r={r}
                      c={c}
                      need={target === null || !r.included ? null : neededInCourse(courses, s.id, target, others, weights)}
                      onPatch={(f) => patch(s.id, f)}
                    />
                  );
                })}
              </ul>
            </div>
          );
        })}
      </section>

      <Notice tone="blue" title="Comment c’est calculé">
        Les coefficients proposés sont indicatifs et modifiables ; une matière peut être détaillée en évaluations pondérées (contrôles, examen…).
        L’UE4 (engagement étudiant, projet personnel et professionnel) compte dans la moyenne, mais n’a pas de cours ici : tu n’y saisis que la note.
        La LV2 ou remédiation TOEIC (coefficient 0) n’entre pas dans le calcul. Les notes manquantes sont supposées égales entre elles :
        la note affichée est la plus petite qui atteint l’objectif, arrondie au centième supérieur. Ce n’est pas une valeur officielle : seules les notes et règles de ton école font foi.
      </Notice>

      <p className="faint grades__foot">
        Les matières se règlent dans <Link to="/matieres">Mes matières</Link> ; tes saisies restent sur cet appareil.
      </p>
    </div>
  );
}

/* ───────────── Une UE : sa moyenne, ce qui est noté, son poids ───────────── */

function UeCard({ ue, u, totalWeight }: { ue: UeDef; u: UeSummary | undefined; totalWeight: number }) {
  const avg = u?.final ?? u?.average ?? null;
  const tone = avg === null ? 'none' : avg >= 10 ? 'good' : u?.final !== null ? 'bad' : 'mid';
  const counted = u?.counted ?? 0;
  const share = totalWeight > 0 && counted > 0 ? Math.round((ue.coef / totalWeight) * 100) : 0;
  return (
    <li className="gue-card" data-tone={tone}>
      <p className="gue-card__title"><span className="gue-card__code mono">{ue.code}</span><span className="gue-card__name">{ue.name}</span></p>
      <p className="gue-card__avg mono">{avg === null ? '—' : fmtGrade(avg)}<span className="grades__out"> / 20</span></p>
      <p className="gue-card__sub faint">
        {counted === 0
          ? 'aucune matière comptée'
          : u?.final !== null
            ? 'moyenne définitive'
            : avg === null
              ? 'aucune note saisie'
              : `sur les notes saisies (${Math.round((u?.knownShare ?? 0) * 100)} % de l’UE)`}
      </p>
      {u && counted > 0 && u.final === null && u.floor !== null && u.ceiling !== null && (
        <p className="gue-card__range faint">de <span className="mono">{fmtGrade(u.floor)}</span> à <span className="mono">{fmtGrade(u.ceiling)}</span> selon la suite</p>
      )}
      <div className="gue-card__bar" aria-hidden><i style={{ width: `${Math.round((u?.knownShare ?? 0) * 100)}%` }} /></div>
      <p className="gue-card__weight faint">coef {ue.coef}{share > 0 ? ` · ${share} % de la moyenne générale` : ''}</p>
    </li>
  );
}

/* ───────────── Verdict : la phrase qui répond à la question ───────────── */

function Verdict({ need, target, a }: { need: Need | null; target: number | null; a: ReturnType<typeof analyse> }) {
  if (target === null || need === null) {
    return <div className="grades__verdict" data-tone="none"><p className="grades__verdict-text">Entre une moyenne visée entre 0 et 20.</p></div>;
  }
  if (a.coefTotal <= 0) {
    return <div className="grades__verdict" data-tone="none"><p className="grades__verdict-text">Aucune matière comptée : coche au moins une matière avec un coefficient.</p></div>;
  }
  if (need.kind === 'complete') {
    return (
      <div className="grades__verdict" data-tone={need.reached ? 'good' : 'bad'} role="status">
        <p className="grades__verdict-label">Moyenne générale définitive</p>
        <p className="grades__verdict-value mono">{fmtGrade(need.final)}<span className="grades__out"> / 20</span></p>
        <p className="grades__verdict-text">{need.reached ? `Objectif de ${fmtGrade(target)} atteint.` : `Il manque ${fmtGrade(target - need.final)} point${target - need.final > 1 ? 's' : ''} pour atteindre ${fmtGrade(target)}.`}</p>
      </div>
    );
  }
  if (need.kind === 'acquired') {
    return (
      <div className="grades__verdict" data-tone="good" role="status">
        <p className="grades__verdict-label">Objectif {fmtGrade(target)} déjà acquis</p>
        <p className="grades__verdict-value">Quelle que soit la suite</p>
        <p className="grades__verdict-text">Même avec 0 sur tout ce qui reste, ta moyenne générale atteint {fmtGrade(target)} ({fmtGrade(a.floor)} au minimum).</p>
      </div>
    );
  }
  if (need.kind === 'impossible') {
    return (
      <div className="grades__verdict" data-tone="bad" role="status">
        <p className="grades__verdict-label">Objectif {fmtGrade(target)} hors de portée</p>
        <p className="grades__verdict-value">Même avec 20 partout</p>
        <p className="grades__verdict-text">Avec <span className="mono">{MAX_GRADE}</span> sur tout ce qui reste, tu finirais à <strong className="mono">{fmtGrade(need.best)}</strong> au mieux. Vise un peu plus bas.</p>
      </div>
    );
  }
  const tone = need.grade <= 10 ? 'good' : need.grade <= 14 ? 'mid' : 'bad';
  return (
    <div className="grades__verdict" data-tone={tone} role="status">
      <p className="grades__verdict-label">Pour finir à {fmtGrade(target)}, il te faut au moins</p>
      <p className="grades__verdict-value mono">{fmtGrade(need.grade)}<span className="grades__out"> / 20</span></p>
      <p className="grades__verdict-text">
        en moyenne sur chacune des notes qui te restent ({Math.round(a.openShare * 100)} % de la moyenne générale encore ouverte).
      </p>
    </div>
  );
}

function NeedText({ need, short }: { need: Need; short?: boolean }) {
  switch (need.kind) {
    case 'complete':
      return <span className="grades__need" data-tone={need.reached ? 'good' : 'bad'}>{need.reached ? 'atteint' : 'non atteint'}</span>;
    case 'acquired':
      return <span className="grades__need" data-tone="good">{short ? 'acquis' : 'acquis, quelle que soit la note'}</span>;
    case 'impossible':
      return <span className="grades__need" data-tone="bad">{short ? 'hors de portée' : `hors de portée (max ${fmtGrade(need.best)})`}</span>;
    case 'needed':
      return <span className="grades__need" data-tone={need.grade <= 10 ? 'good' : need.grade <= 14 ? 'mid' : 'bad'}><span className="mono">≥ {fmtGrade(need.grade)}</span>{short ? '' : ' / 20'}</span>;
  }
}

/* ───────────── Une matière : coefficient, note ou évaluations détaillées ───────────── */

const SPLITS: { label: string; parts: PartInput[] }[] = [
  { label: 'Contrôles + examen (40 / 60)', parts: [{ label: 'Contrôles', weight: '40', grade: '' }, { label: 'Examen', weight: '60', grade: '' }] },
  { label: 'Contrôles + examen (50 / 50)', parts: [{ label: 'Contrôles', weight: '50', grade: '' }, { label: 'Examen', weight: '50', grade: '' }] },
  { label: 'TP + examen (30 / 70)', parts: [{ label: 'TP', weight: '30', grade: '' }, { label: 'Examen', weight: '70', grade: '' }] }
];

function CourseRow({ s, r, c, need, onPatch }: {
  s: CalcSubject;
  r: RowState;
  c: CourseInput;
  need: Need | null;
  onPatch: (f: (r: RowState) => RowState) => void;
}) {
  const [open, setOpen] = useState(r.parts.length > 0);
  const detailed = r.parts.length > 0;
  const avg = courseAverage(c);
  const gradeRead = readGrade(r.grade);
  const coefRead = r.coef === undefined ? null : parseNumber(r.coef);
  const coefBad = r.coef !== undefined && coefRead === null;
  const below = (v: number | null): boolean => v !== null && s.threshold !== null && v < s.threshold;
  const setPart = (i: number, p: Partial<PartInput>): void => onPatch((x) => ({ ...x, parts: x.parts.map((q, k) => (k === i ? { ...q, ...p } : q)) }));

  return (
    <li className={`gcourse${r.included ? '' : ' is-off'}`} style={subjStyle(s.color)}>
      <div className="gcourse__main">
        <div className="gcourse__name">
          <input
            type="checkbox"
            className="gcourse__check"
            checked={r.included}
            onChange={(e) => onPatch((x) => ({ ...x, included: e.target.checked }))}
            aria-label={`Compter ${s.short} dans la moyenne`}
            title="Compter cette matière dans la moyenne"
          />
          <div className="gcourse__title">
            <SubjectTag subject={s} />
            <strong>{s.short}</strong>
            <span className="gcourse__control faint">{controlLabel(s.control)}</span>
          </div>
        </div>

        <div className="gcourse__cell" data-label="Coef">
          <input
            className="input num"
            inputMode="decimal"
            autoComplete="off"
            value={r.coef ?? String(s.coef)}
            aria-label={`Coefficient de ${s.short}`}
            aria-invalid={coefBad}
            onChange={(e) => onPatch((x) => ({ ...x, coef: e.target.value === String(s.coef) ? undefined : e.target.value }))}
          />
        </div>

        <div className="gcourse__cell" data-label="Note">
          {detailed ? (
            <div className="gcourse__avg mono" title="Moyenne de la matière d’après les évaluations saisies">
              {avg.average === null ? '—' : fmtGrade(avg.average)}
            </div>
          ) : (
            <input
              className="input num"
              inputMode="decimal"
              autoComplete="off"
              placeholder="à venir"
              value={r.grade}
              aria-label={`Note de ${s.short} sur 20`}
              aria-invalid={gradeRead.error}
              onChange={(e) => onPatch((x) => ({ ...x, grade: e.target.value }))}
            />
          )}
        </div>

        <div className="gcourse__need" data-label="À viser">
          {!r.included ? (
            <span className="faint">non comptée</span>
          ) : need ? (
            <>
              <NeedText need={need} />
              {detailed && need.kind === 'needed' && <small className="gcourse__sub faint">aux évaluations à venir</small>}
            </>
          ) : (
            <span className="faint">{(detailed ? avg.knownWeight >= avg.totalWeight : gradeRead.value !== null) ? 'note complète' : '—'}</span>
          )}
        </div>
      </div>

      {(gradeRead.error || coefBad) && (
        <p className="error gcourse__error" role="alert">
          {gradeRead.error ? 'Une note entre 0 et 20 (ex. 12,5).' : 'Un coefficient positif (ex. 3).'}
        </p>
      )}
      {r.included && !detailed && below(gradeRead.value) && (
        <p className="gcourse__warn">Sous la note seuil de <span className="mono">{s.threshold}/20</span> de cette matière.</p>
      )}
      {r.included && detailed && below(avg.average) && avg.knownWeight >= avg.totalWeight && (
        <p className="gcourse__warn">Sous la note seuil de <span className="mono">{s.threshold}/20</span> de cette matière.</p>
      )}

      <div className="gcourse__tools">
        <button type="button" className="btn btn--quiet btn--sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <Icon name={open ? 'chevronDown' : 'chevronRight'} />
          {detailed ? `${r.parts.length} évaluations` : 'Détailler (contrôles, examen…)'}
        </button>
      </div>

      {open && (
        <div className="gcourse__parts">
          {r.parts.length === 0 ? (
            <div className="gcourse__splits">
              <p className="faint">Découpe la matière en évaluations pondérées :</p>
              <div className="grades__presets">
                {SPLITS.map((sp) => (
                  <button key={sp.label} type="button" className="chip" onClick={() => onPatch((x) => ({ ...x, grade: '', parts: sp.parts.map((p) => ({ ...p })) }))}>
                    {sp.label}
                  </button>
                ))}
                <button type="button" className="chip" onClick={() => onPatch((x) => ({ ...x, grade: '', parts: [{ label: 'Évaluation 1', weight: '50', grade: '' }, { label: 'Évaluation 2', weight: '50', grade: '' }] }))}>
                  <Icon name="plus" />Personnalisé
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="gpart gpart--head" aria-hidden>
                <span>Évaluation</span>
                <span>Poids</span>
                <span>Note</span>
                <span />
              </div>
              {r.parts.map((p, i) => {
                const gr = readGrade(p.grade);
                const wBad = p.weight.trim() !== '' && parseNumber(p.weight) === null;
                return (
                  <div key={i} className="gpart">
                    <input className="input" value={p.label} aria-label={`Nom de l’évaluation ${i + 1}`} onChange={(e) => setPart(i, { label: e.target.value })} />
                    <input className="input num" inputMode="decimal" autoComplete="off" value={p.weight} aria-label={`Poids de ${p.label || `l’évaluation ${i + 1}`}`} aria-invalid={wBad} onChange={(e) => setPart(i, { weight: e.target.value })} />
                    <input className="input num" inputMode="decimal" autoComplete="off" placeholder="à venir" value={p.grade} aria-label={`Note de ${p.label || `l’évaluation ${i + 1}`}`} aria-invalid={gr.error} onChange={(e) => setPart(i, { grade: e.target.value })} />
                    <button type="button" className="btn btn--quiet btn--sm btn--icon" aria-label={`Retirer ${p.label || `l’évaluation ${i + 1}`}`} onClick={() => onPatch((x) => ({ ...x, parts: x.parts.filter((_, k) => k !== i) }))}>
                      <Icon name="x" />
                    </button>
                  </div>
                );
              })}
              <div className="gcourse__splits">
                <button type="button" className="btn btn--sm" onClick={() => onPatch((x) => ({ ...x, parts: [...x.parts, { label: `Évaluation ${x.parts.length + 1}`, weight: '20', grade: '' }] }))}>
                  <Icon name="plus" />Ajouter une évaluation
                </button>
                <button type="button" className="btn btn--sm btn--quiet" onClick={() => onPatch((x) => ({ ...x, parts: [] }))}>
                  Revenir à une seule note
                </button>
              </div>
              <p className="faint gcourse__hint">Les poids sont relatifs (40 et 60 valent 2 et 3). Laisse la note vide pour ce qui reste à passer.</p>
            </>
          )}
        </div>
      )}
    </li>
  );
}
