import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { config } from './config.ts';

export type Row = Record<string, any>;
export type Param = SQLInputValue;

/**
 * Le moteur SQL est interchangeable : `node:sqlite` en local et en Docker, le SQLite des
 * Durable Objects sur Cloudflare (voir worker.ts). Les deux sont synchrones, donc tout le
 * reste du code (one/all/run/tx) est identique.
 */
export interface SqlBackend {
  exec(sql: string): void;
  get(sql: string, params: Param[]): Row | undefined;
  all(sql: string, params: Param[]): Row[];
  run(sql: string, params: Param[]): { changes: number; lastId: number };
  tx<T>(fn: () => T): T;
  version(): number;
  setVersion(v: number): void;
  close?(): void;
}

/** Migrations ordonnées : l'indice + 1 est la version stockée dans PRAGMA user_version. */
const MIGRATIONS: string[] = [
  /* 1 — comptes, sessions, progression */
  `
  CREATE TABLE users (
    id            INTEGER PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name  TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student','admin')),
    created_at    INTEGER NOT NULL,
    last_login_at INTEGER
  );

  CREATE TABLE sessions (
    id         TEXT PRIMARY KEY,           -- sha256(token) : le jeton brut n'est jamais stocké
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    user_agent TEXT
  );
  CREATE INDEX idx_sessions_user ON sessions(user_id);

  CREATE TABLE user_settings (
    user_id          INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    daily_minutes    INTEGER NOT NULL DEFAULT 120,
    new_per_day      INTEGER NOT NULL DEFAULT 20,
    desired_retention REAL   NOT NULL DEFAULT 0.9,
    theme            TEXT    NOT NULL DEFAULT 'auto' CHECK (theme IN ('auto','light','dark'))
  );

  /* Un "item" est une carte mémoire ou un exercice de TD : même planification FSRS. */
  CREATE TABLE item_states (
    user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id        TEXT NOT NULL,
    kind           TEXT NOT NULL CHECK (kind IN ('card','exercise')),
    subject_id     TEXT NOT NULL,
    chapter_id     TEXT NOT NULL,
    due            INTEGER NOT NULL,
    stability      REAL NOT NULL,
    difficulty     REAL NOT NULL,
    elapsed_days   INTEGER NOT NULL,
    scheduled_days INTEGER NOT NULL,
    learning_steps INTEGER NOT NULL DEFAULT 0,
    reps           INTEGER NOT NULL,
    lapses         INTEGER NOT NULL,
    state          INTEGER NOT NULL,       -- 0 New, 1 Learning, 2 Review, 3 Relearning
    last_review    INTEGER,
    PRIMARY KEY (user_id, item_id)
  );
  CREATE INDEX idx_item_states_due ON item_states(user_id, subject_id, due);

  CREATE TABLE review_log (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id     TEXT NOT NULL,
    kind        TEXT NOT NULL,
    subject_id  TEXT NOT NULL,
    chapter_id  TEXT NOT NULL,
    rating      INTEGER NOT NULL,          -- 1 Again .. 4 Easy
    state_before INTEGER NOT NULL,
    reviewed_at INTEGER NOT NULL,
    duration_ms INTEGER
  );
  CREATE INDEX idx_review_log_user_time ON review_log(user_id, reviewed_at);

  CREATE TABLE question_attempts (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    question_id TEXT NOT NULL,
    subject_id  TEXT NOT NULL,
    chapter_id  TEXT NOT NULL,
    correct     INTEGER NOT NULL,          -- 0, 1
    score       REAL NOT NULL,             -- 0..1 (réponses multiples partielles)
    response    TEXT,                      -- JSON
    context     TEXT NOT NULL DEFAULT 'practice' CHECK (context IN ('practice','mock')),
    mock_id     INTEGER,
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX idx_attempts_user_q ON question_attempts(user_id, question_id, created_at);
  CREATE INDEX idx_attempts_user_subject ON question_attempts(user_id, subject_id, created_at);

  CREATE TABLE exercise_attempts (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    exercise_id TEXT NOT NULL,
    subject_id  TEXT NOT NULL,
    chapter_id  TEXT NOT NULL,
    hints_used  INTEGER NOT NULL DEFAULT 0,
    self_grade  INTEGER NOT NULL CHECK (self_grade BETWEEN 0 AND 3),
    seconds     INTEGER,
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX idx_exo_attempts_user ON exercise_attempts(user_id, exercise_id, created_at);

  CREATE TABLE chapter_progress (
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    chapter_id TEXT NOT NULL,
    subject_id TEXT NOT NULL,
    status     TEXT NOT NULL CHECK (status IN ('todo','reading','done')),
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, chapter_id)
  );

  CREATE TABLE exams (
    subject_id    TEXT PRIMARY KEY,
    exam_date     TEXT,                    -- ISO 8601 (AAAA-MM-JJ ou date-heure) ; NULL tant que non publiée
    duration_min  INTEGER,
    format        TEXT,                    -- ex. « QCM + exercices rédigés »
    allowed_docs  TEXT,                    -- ex. « une feuille A4 recto-verso »
    notes         TEXT,
    updated_by    INTEGER REFERENCES users(id),
    updated_at    INTEGER NOT NULL
  );

  CREATE TABLE mock_exams (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subject_id  TEXT NOT NULL,
    started_at  INTEGER NOT NULL,
    finished_at INTEGER,
    limit_min   INTEGER NOT NULL,
    question_ids TEXT NOT NULL,            -- JSON
    score       REAL,
    max_score   REAL
  );

  CREATE TABLE reports (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    item_type  TEXT NOT NULL,
    item_id    TEXT NOT NULL,
    message    TEXT NOT NULL,
    status     TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','fixed','dismissed')),
    created_at INTEGER NOT NULL
  );
  `,

  /* 2 — classement : chacun décide s'il veut y figurer */
  `
  ALTER TABLE user_settings ADD COLUMN leaderboard_opt_out INTEGER NOT NULL DEFAULT 0;
  `,

  /* 3 — codes d'invitation : valables une heure, utilisables une seule fois */
  `
  CREATE TABLE invite_codes (
    code       TEXT PRIMARY KEY,           -- 8 caractères, sans tiret ni ambiguïté (0/O, 1/I)
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at    INTEGER,
    used_by    INTEGER REFERENCES users(id) ON DELETE SET NULL
  );
  CREATE INDEX idx_invite_active ON invite_codes(used_at, expires_at);
  `,

  /* 4 — planning de la semaine (créneaux de révision) et copies des examens blancs rédigés */
  `
  CREATE TABLE study_slots (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subject_id  TEXT NOT NULL,
    day         TEXT NOT NULL,             -- AAAA-MM-JJ, jour local de l'étudiant
    start_min   INTEGER NOT NULL,          -- minutes depuis minuit (480 = 8 h)
    minutes     INTEGER NOT NULL,
    note        TEXT,
    done        INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
  );
  CREATE INDEX idx_slots_user_day ON study_slots(user_id, day);

  CREATE TABLE paper_attempts (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    paper_id    TEXT NOT NULL,
    subject_id  TEXT NOT NULL,
    started_at  INTEGER NOT NULL,
    finished_at INTEGER,
    limit_min   INTEGER NOT NULL,
    scores      TEXT,                      -- JSON : points auto-évalués par question
    score       REAL,
    max_score   REAL
  );
  CREATE INDEX idx_paper_user ON paper_attempts(user_id, paper_id);
  `,

  /* 5 — comptes à pseudo : l'identifiant de connexion n'est plus une adresse e-mail ; code de récupération (empreinte) */
  `
  ALTER TABLE users RENAME COLUMN email TO username;
  ALTER TABLE users ADD COLUMN recovery_hash TEXT;
  `,

  /* 6 — notifications : abonnements Web Push, fil de notifications, préférences, clés du serveur */
  `
  CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);

  CREATE TABLE push_subscriptions (
    id          INTEGER PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint    TEXT NOT NULL UNIQUE,
    p256dh      TEXT NOT NULL,
    auth        TEXT NOT NULL,
    user_agent  TEXT NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL,
    last_ok_at  INTEGER,
    fails       INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_push_user ON push_subscriptions(user_id);

  CREATE TABLE notifications (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL,
    dedupe     TEXT NOT NULL,
    title      TEXT NOT NULL,
    body       TEXT NOT NULL,
    url        TEXT NOT NULL DEFAULT '/',
    created_at INTEGER NOT NULL,
    read_at    INTEGER,
    pushed     INTEGER NOT NULL DEFAULT 0,
    UNIQUE (user_id, dedupe)
  );
  CREATE INDEX idx_notif_user ON notifications(user_id, created_at);

  CREATE TABLE notification_prefs (
    user_id       INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    reminder      INTEGER NOT NULL DEFAULT 1,
    reminder_hour INTEGER NOT NULL DEFAULT 18 CHECK (reminder_hour BETWEEN 6 AND 22),
    rank          INTEGER NOT NULL DEFAULT 1,
    exam          INTEGER NOT NULL DEFAULT 1,
    streak        INTEGER NOT NULL DEFAULT 1
  );
  `,

  /* 7 — codes d'invitation réglables : nombre de personnes par code, et historique des utilisations */
  `
  ALTER TABLE invite_codes ADD COLUMN max_uses INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE invite_codes ADD COLUMN uses INTEGER NOT NULL DEFAULT 0;
  UPDATE invite_codes SET uses = 1 WHERE used_at IS NOT NULL;
  CREATE TABLE invite_uses (
    id      INTEGER PRIMARY KEY,
    code    TEXT NOT NULL,
    used_at INTEGER NOT NULL,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL
  );
  CREATE INDEX idx_invite_uses_at ON invite_uses(used_at);
  INSERT INTO invite_uses (code, used_at, user_id) SELECT code, used_at, used_by FROM invite_codes WHERE used_at IS NOT NULL;
  `,

  /* 8 — le site est clair par défaut : ceux qui n'avaient pas choisi (« suivre le système ») passent en clair */
  `
  UPDATE user_settings SET theme = 'light' WHERE theme = 'auto';
  `,

  /* 9 — brancher une IA (ChatGPT, Claude, Gemini) : applications autorisées par OAuth, jetons personnels */
  `
  CREATE TABLE oauth_clients (
    client_id     TEXT PRIMARY KEY,
    client_name   TEXT NOT NULL,
    redirect_uris TEXT NOT NULL,            -- tableau JSON : seules ces adresses recevront un code
    created_at    INTEGER NOT NULL
  );

  CREATE TABLE oauth_codes (
    code_hash      TEXT PRIMARY KEY,        -- sha256(code) : le code brut n'est jamais stocké
    grant_id       TEXT NOT NULL,
    client_id      TEXT NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
    user_id        INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    redirect_uri   TEXT NOT NULL,
    code_challenge TEXT NOT NULL,           -- PKCE S256 obligatoire
    expires_at     INTEGER NOT NULL,
    used_at        INTEGER
  );

  /* Jetons d'accès au serveur MCP : lecture seule du contenu, révocables, jamais stockés en clair. */
  CREATE TABLE mcp_tokens (
    id           TEXT PRIMARY KEY,          -- sha256(jeton)
    user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind         TEXT NOT NULL CHECK (kind IN ('personal','access','refresh')),
    client_id    TEXT REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
    grant_id     TEXT,                      -- relie les jetons d'une même autorisation (on les révoque ensemble)
    name         TEXT NOT NULL,
    created_at   INTEGER NOT NULL,
    expires_at   INTEGER,
    last_used_at INTEGER,
    revoked_at   INTEGER
  );
  CREATE INDEX idx_mcp_tokens_user  ON mcp_tokens(user_id);
  CREATE INDEX idx_mcp_tokens_grant ON mcp_tokens(grant_id);
  `,

  /* 10 — classement : un point gagné reste acquis, même si le créneau est ensuite décoché ou supprimé, ou si la mémoire s'estompe */
  `
  CREATE TABLE study_credits (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day     TEXT NOT NULL,                 -- AAAA-MM-JJ, comme study_slots
    quarter INTEGER NOT NULL,              -- quart d'heure de la journée (24 = 6 h) : un même quart ne compte qu'une fois
    slot_id INTEGER,                       -- créneau qui l'a gagné ; NULL une fois ce créneau supprimé
    PRIMARY KEY (user_id, day, quarter)
  );
  CREATE INDEX idx_credits_slot ON study_credits(user_id, slot_id);

  CREATE TABLE score_marks (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    mastery REAL NOT NULL                  -- meilleure maîtrise moyenne atteinte (0..1)
  );

  WITH RECURSIVE q(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM q WHERE n < 95)
  INSERT OR IGNORE INTO study_credits (user_id, day, quarter, slot_id)
    SELECT s.user_id, s.day, q.n, s.id FROM study_slots s JOIN q ON q.n >= s.start_min / 15 AND q.n < (s.start_min + s.minutes) / 15 WHERE s.done = 1;
  `,

  /* classe de l'élève : les listes (accueil, plan, planning) ne montrent que ses matières */
  `
  ALTER TABLE users ADD COLUMN classe TEXT;
  `
];

/** Applique les migrations manquantes ; chaque migration et son numéro de version passent ensemble ou pas du tout. */
export function migrate(b: SqlBackend): void {
  for (let v = b.version(); v < MIGRATIONS.length; v++) {
    b.tx(() => {
      b.exec(MIGRATIONS[v]!);
      b.setVersion(v + 1);
    });
  }
}

function openNode(file: string): SqlBackend {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const d = new DatabaseSync(file);
  d.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
  const b: SqlBackend = {
    exec: (sql) => d.exec(sql),
    get: (sql, p) => d.prepare(sql).get(...p) as Row | undefined,
    all: (sql, p) => d.prepare(sql).all(...p) as Row[],
    run: (sql, p) => {
      const r = d.prepare(sql).run(...p);
      return { changes: Number(r.changes), lastId: Number(r.lastInsertRowid) };
    },
    tx: (fn) => {
      d.exec('BEGIN IMMEDIATE');
      try {
        const out = fn();
        d.exec('COMMIT');
        return out;
      } catch (e) {
        d.exec('ROLLBACK');
        throw e;
      }
    },
    version: () => (d.prepare('PRAGMA user_version').get() as { user_version: number }).user_version,
    setVersion: (v) => d.exec(`PRAGMA user_version = ${v}`),
    close: () => d.close()
  };
  migrate(b);
  return b;
}

let backend: SqlBackend | null = null;

/** Branche un autre moteur (Cloudflare) avant la première requête. Il doit déjà être migré. */
export function useBackend(b: SqlBackend): void {
  backend = b;
}

function current(): SqlBackend {
  backend ??= openNode(process.env.DB_FILE === ':memory:' ? ':memory:' : config.dbFile);
  return backend;
}

/** Accès brut (sauvegarde, arrêt propre) : seul le moteur Node l'expose. */
export const db = {
  exec: (sql: string): void => current().exec(sql),
  close: (): void => current().close?.()
};

export function one<T = Row>(sql: string, ...params: Param[]): T | undefined {
  return current().get(sql, params) as T | undefined;
}
export function all<T = Row>(sql: string, ...params: Param[]): T[] {
  return current().all(sql, params) as T[];
}
export function run(sql: string, ...params: Param[]): { changes: number; lastId: number } {
  return current().run(sql, params);
}
/** Transaction synchrone ; annule tout si fn lève. */
export function tx<T>(fn: () => T): T {
  return current().tx(fn);
}
