/**
 * Un extrait de C des fiches n'est presque jamais un programme complet : il manque les #include, souvent le main().
 * `completeC` en fait un fichier qu'on peut coller dans VS Code et compiler tel quel :
 *
 *   - les #include nécessaires sont déduits des fonctions, types et constantes utilisés ;
 *   - si le code n'a pas de main(), les instructions sont rangées dans un main() ; les fonctions, types,
 *     prototypes et #define restent au niveau du fichier ;
 *   - une ligne de commentaire donne la commande de compilation (-fopenmp, -pthread, -lm quand il le faut).
 *
 * Pur calcul, sans React : testé par server/test/ccode.test.ts, utilisé par components/Markdown.tsx.
 */

export interface CCompletion {
  code: string;
  /** #include ajoutés (ceux que le texte n'avait pas), écrits « <stdio.h> ». */
  addedIncludes: string[];
  /** Vrai si un main() a été ajouté. */
  addedMain: boolean;
  /** Options de compilation utiles (« -fopenmp », « -pthread », « -lm »). */
  flags: string[];
}

interface HeaderRule {
  header: string;
  /** Fonctions (ou macros fonctions) : comptées seulement quand elles sont suivies de « ( ». */
  funcs?: string;
  /** Types, constantes, variables globales : comptés dès qu'ils apparaissent. */
  syms?: string;
  /** Familles de noms (préfixe commun). */
  pattern?: RegExp;
  /** Familles de fonctions (préfixe commun). */
  funcPattern?: RegExp;
}

const words = (s: string): Set<string> => new Set(s.split(/\s+/).filter(Boolean));

const RULES: HeaderRule[] = [
  { header: 'stdio.h', funcs: 'printf fprintf sprintf snprintf vprintf scanf sscanf fscanf fgets fputs puts putchar getchar fgetc fputc getc putc perror fopen fclose fread fwrite fflush fseek ftell rewind remove rename setbuf setvbuf fileno popen pclose fdopen dprintf', syms: 'FILE stdin stdout stderr EOF BUFSIZ SEEK_SET SEEK_CUR SEEK_END' },
  { header: 'stdlib.h', funcs: 'malloc calloc realloc free exit atoi atol atof strtol strtoul strtod rand srand abs labs system getenv setenv qsort bsearch abort atexit mkstemp', syms: 'EXIT_SUCCESS EXIT_FAILURE RAND_MAX' },
  { header: 'string.h', funcs: 'strlen strcpy strncpy strcmp strncmp strcat strncat memset memcpy memmove memcmp strerror strchr strrchr strstr strtok strdup strsignal strcspn strspn strpbrk strnlen' },
  { header: 'ctype.h', funcs: 'isdigit isalpha isalnum isspace isupper islower ispunct toupper tolower' },
  { header: 'math.h', funcs: 'sqrt pow sin cos tan fabs exp log log10 ceil floor round fmod atan atan2 hypot cbrt', syms: 'M_PI M_E INFINITY NAN HUGE_VAL' },
  { header: 'assert.h', funcs: 'assert' },
  { header: 'limits.h', syms: 'INT_MAX INT_MIN UINT_MAX LONG_MAX LONG_MIN LLONG_MAX CHAR_BIT PATH_MAX' },
  { header: 'stdbool.h', syms: 'bool true false' },
  { header: 'stdint.h', syms: 'uintptr_t intptr_t SIZE_MAX', pattern: /^u?int(?:8|16|32|64)_t$/ },
  { header: 'errno.h', syms: 'errno EINTR EAGAIN EWOULDBLOCK ENOENT EEXIST EACCES EPIPE EINVAL ECHILD ENOMEM EBUSY ETIMEDOUT EBADF EPERM ESRCH' },
  { header: 'time.h', funcs: 'time clock clock_gettime nanosleep difftime ctime localtime gmtime mktime strftime', syms: 'time_t clock_t timespec CLOCKS_PER_SEC CLOCK_MONOTONIC CLOCK_REALTIME' },
  { header: 'sys/types.h', syms: 'pid_t uid_t gid_t off_t mode_t ssize_t key_t id_t' },
  { header: 'unistd.h', funcs: 'fork getpid getppid getuid geteuid getgid sleep usleep pipe read write close dup dup2 execl execlp execle execv execvp execve _exit alarm pause chdir getcwd unlink rmdir lseek access isatty sysconf fsync ftruncate getopt readlink link symlink setsid nice', syms: 'STDIN_FILENO STDOUT_FILENO STDERR_FILENO F_OK R_OK W_OK X_OK optarg optind _SC_NPROCESSORS_ONLN' },
  { header: 'fcntl.h', funcs: 'open creat fcntl', syms: 'F_GETFL F_SETFL F_GETFD F_SETFD F_DUPFD FD_CLOEXEC', pattern: /^O_[A-Z]+$/ },
  { header: 'sys/stat.h', funcs: 'stat fstat lstat mkfifo mkdir chmod fchmod umask S_ISREG S_ISDIR S_ISFIFO', syms: 'S_IFMT', pattern: /^S_I[RWX][A-Z]+$/ },
  { header: 'sys/wait.h', funcs: 'wait waitpid waitid WIFEXITED WEXITSTATUS WIFSIGNALED WTERMSIG WIFSTOPPED WIFCONTINUED', syms: 'WNOHANG WUNTRACED WCONTINUED' },
  { header: 'signal.h', funcs: 'signal sigaction kill raise sigemptyset sigfillset sigaddset sigdelset sigismember sigprocmask sigsuspend sigpending sigwait killpg sigqueue', syms: 'sigaction sigset_t sig_atomic_t siginfo_t SIG_IGN SIG_DFL SIG_ERR SA_RESTART SA_SIGINFO SA_NOCLDSTOP SIG_BLOCK SIG_UNBLOCK SIG_SETMASK', pattern: /^SIG[A-Z0-9]+$/ },
  { header: 'sys/time.h', funcs: 'gettimeofday settimeofday setitimer getitimer', syms: 'timeval itimerval ITIMER_REAL ITIMER_VIRTUAL' },
  { header: 'sys/mman.h', funcs: 'mmap munmap shm_open shm_unlink msync mprotect mlock', syms: 'PROT_READ PROT_WRITE PROT_EXEC MAP_SHARED MAP_PRIVATE MAP_ANONYMOUS MAP_ANON MAP_FAILED' },
  { header: 'sys/ipc.h', funcs: 'ftok shmget shmat shmdt shmctl semget semop semctl msgget msgsnd msgrcv msgctl', syms: 'IPC_CREAT IPC_EXCL IPC_PRIVATE IPC_RMID IPC_STAT IPC_SET' },
  { header: 'sys/shm.h', funcs: 'shmget shmat shmdt shmctl' },
  { header: 'sys/sem.h', funcs: 'semget semop semctl', syms: 'sembuf SETVAL GETVAL SETALL GETALL SEM_UNDO' },
  { header: 'sys/msg.h', funcs: 'msgget msgsnd msgrcv msgctl', syms: 'msqid_ds' },
  { header: 'dirent.h', funcs: 'opendir readdir closedir', syms: 'DIR dirent' },
  { header: 'semaphore.h', syms: 'sem_t SEM_FAILED', funcPattern: /^sem_\w+$/ },
  { header: 'pthread.h', pattern: /^(?:pthread_\w+|PTHREAD_\w+)$/ },
  { header: 'omp.h', pattern: /^omp_\w+$/ }
];

const INDEX = RULES.map((r) => ({ ...r, funcSet: words(r.funcs ?? ''), symSet: words(r.syms ?? '') }));

/** Appels qui n'existent que sous Linux / macOS / WSL. */
const POSIX_ONLY = new Set(['sys/wait.h', 'sys/mman.h', 'sys/shm.h', 'sys/sem.h', 'sys/msg.h', 'sys/ipc.h']);
const POSIX_CALLS = ['fork', 'pipe', 'kill', 'sigaction', 'mkfifo', 'waitpid', 'wait', 'alarm', 'pause', 'dup2', 'execl', 'execlp', 'execv', 'execvp'];

/** Même longueur que `src`, mais commentaires, chaînes et caractères remplacés par des espaces : on y cherche les noms sans fausse alerte. */
export function maskC(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i]!, d = src[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n') { out += ' '; i++; }
      continue;
    }
    if (c === '/' && d === '*') {
      out += '  '; i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { out += src[i] === '\n' ? '\n' : ' '; i++; }
      if (i < n) { out += '  '; i += 2; }
      continue;
    }
    if (c === '"' || c === "'") {
      out += c; i++;
      while (i < n && src[i] !== c) {
        if (src[i] === '\\') { out += '  '; i += 2; continue; }
        out += src[i] === '\n' ? '\n' : ' '; i++;
      }
      if (i < n) { out += c; i++; }
      continue;
    }
    out += c; i++;
  }
  return out;
}

/** Les en-têtes dont le code a besoin, dans l'ordre habituel. */
export function neededHeaders(masked: string): string[] {
  const idents = new Set<string>();
  const called = new Set<string>();
  for (const m of masked.matchAll(/\b[A-Za-z_]\w*\b/g)) {
    idents.add(m[0]);
    if (/^\s*\(/.test(masked.slice(m.index! + m[0].length, m.index! + m[0].length + 40))) called.add(m[0]);
  }
  const out: string[] = [];
  for (const r of INDEX) {
    let hit = false;
    for (const id of idents) {
      if (r.symSet.has(id) || r.pattern?.test(id)) { hit = true; break; }
    }
    if (!hit) for (const id of called) if (r.funcSet.has(id) || r.funcPattern?.test(id)) { hit = true; break; }
    if (hit) out.push(r.header);
  }
  if (/#\s*pragma\s+omp\b/.test(masked) && !out.includes('omp.h')) out.push('omp.h');
  // size_t et NULL viennent déjà de stdio/stdlib/string/unistd ; sinon stddef.h.
  if (/\b(?:size_t|ptrdiff_t|offsetof|NULL)\b/.test(masked) && !out.some((h) => ['stdio.h', 'stdlib.h', 'string.h', 'unistd.h', 'time.h'].includes(h))) out.unshift('stddef.h');
  return out;
}

interface Chunk {
  kind: 'include' | 'preproc' | 'pragma' | 'code';
  /** Le texte d'origine, commentaires voisins compris. */
  text: string;
  /** Le morceau seul, commentaires et chaînes effacés : sert à le classer. */
  masked: string;
  /** Ligne vide avant ce morceau dans le texte d'origine. */
  gap: boolean;
}

const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'return', 'else', 'do', 'sizeof', 'case', 'default', 'goto', 'break', 'continue']);

/** Retire l'indentation de départ d'un morceau (celle de la ligne où il commence) sur toutes ses lignes. */
function dedent(src: string, from: number, text: string): string {
  const lineStart = src.lastIndexOf('\n', from - 1) + 1;
  const base = Math.max(0, from - lineStart);
  const strip = new RegExp(`^ {0,${base}}`);
  return text.split('\n').map((l, i) => (i === 0 ? l : l.replace(strip, ''))).join('\n').trimEnd();
}

/**
 * Découpe le code en morceaux de premier niveau : lignes de préprocesseur, fonctions, déclarations, instructions.
 * Les commentaires qui précèdent un morceau, ou qui le suivent sur sa ligne, restent avec lui.
 */
function split(src: string, m: string): Chunk[] {
  const chunks: Chunk[] = [];
  const n = src.length;
  let i = 0;
  let commentFrom = -1; // début du premier commentaire depuis la fin du morceau précédent
  let lastEnd = 0;

  /** Fin d'un éventuel commentaire resté sur la même ligne que le morceau, après `end`. */
  const trailing = (end: number): number => {
    let e = end;
    while (e < n && (src[e] === ' ' || src[e] === '\t')) e++;
    if (e < n && src[e] !== '\n' && m[e] === ' ' && src[e] !== ' ') {
      while (e < n && src[e] !== '\n') e++;
      return e;
    }
    return end;
  };
  const push = (kind: Chunk['kind'], from: number, textEnd: number, maskedFrom: number, maskedTo: number) => {
    const gap = /\n[ \t]*\n/.test(src.slice(lastEnd, from));
    chunks.push({ kind, text: dedent(src, from, src.slice(from, textEnd)), masked: m.slice(maskedFrom, maskedTo), gap });
    lastEnd = textEnd;
    commentFrom = -1;
  };

  while (i < n) {
    if (/\s/.test(src[i]!)) { i++; continue; }
    if (m[i] === ' ') { // un commentaire (masqué par des espaces) : il se range avec le morceau qui suit
      if (commentFrom < 0) commentFrom = i;
      i++;
      continue;
    }
    if (m[i] === '#') {
      let j = i;
      while (j < n && !(m[j] === '\n' && m[j - 1] !== '\\')) j++;
      const text = src.slice(i, j).trimEnd();
      const directive = /^#\s*(\w+)/.exec(text)?.[1] ?? '';
      const kind = directive === 'include' ? 'include' : directive === 'pragma' && /^#\s*pragma\s+omp\b/.test(text) ? 'pragma' : 'preproc';
      push(kind, commentFrom >= 0 ? commentFrom : i, trailing(j), i, j);
      i = Math.max(j, lastEnd);
      continue;
    }
    const start = i;
    let braces = 0, parens = 0, headEnd = -1;
    let end = -1;
    while (i < n && end < 0) {
      const c = m[i]!;
      if (c === '(') parens++;
      else if (c === ')') parens--;
      else if (c === '{') { if (headEnd < 0) headEnd = i; braces++; }
      else if (c === '}') {
        braces--;
        if (braces === 0 && parens === 0) {
          const head = m.slice(start, headEnd).trim();
          const next = /^\s*(\S)/.exec(m.slice(i + 1))?.[1];
          // Le bloc se poursuit pour « struct {…} x; », « x = {…}; », « do {…} while (…); » et « if {…} else … ».
          const carries = next === ';' || /^(?:typedef|struct|union|enum|do)\b/.test(head) || head.includes('=') || (/^(?:if|else)\b/.test(head) && /^\s*else\b/.test(m.slice(i + 1)));
          if (!carries) end = i + 1;
        }
      } else if (c === ';' && braces === 0 && parens === 0) end = i + 1;
      i++;
    }
    if (end < 0) end = n;
    push('code', commentFrom >= 0 ? commentFrom : start, trailing(end), start, end);
    i = Math.max(end, lastEnd);
  }
  // Commentaires de fin de texte : ils restent avec le dernier morceau.
  const last = chunks[chunks.length - 1];
  if (commentFrom >= 0 && last) last.text += `\n${dedent(src, commentFrom, src.slice(commentFrom).trimEnd())}`;
  return chunks;
}

type Role = 'func' | 'proto' | 'type' | 'decl' | 'stmt';

function classify(masked: string): Role {
  const t = masked.trim();
  const first = /^[A-Za-z_]\w*/.exec(t)?.[0] ?? '';
  if (!first || KEYWORDS.has(first)) return 'stmt';
  if (first === 'typedef') return 'type';
  if (/^(?:struct|union|enum)\b/.test(t) && t.includes('{')) return 'type';
  const open = t.indexOf('(');
  if (open > 0) {
    // « type nom(…) { … } » : définition ; « type nom(…); » : prototype. Un appel « nom(…); » n'a pas de type devant.
    const before = t.slice(0, open).trim();
    if (/^[\w\s*]+$/.test(before) && /[A-Za-z_]\w*\s*$/.test(before) && before.split(/[\s*]+/).filter(Boolean).length >= 2) {
      let depth = 0, j = open;
      for (; j < t.length; j++) {
        if (t[j] === '(') depth++;
        else if (t[j] === ')' && --depth === 0) break;
      }
      const after = t.slice(j + 1).trim();
      if (after.startsWith('{')) return 'func';
      if (after.startsWith(';')) return 'proto';
    }
  }
  if (/^(?:(?:static|const|volatile|extern|register|unsigned|signed|long|short|struct|union|enum)\s+)*[A-Za-z_]\w*(?:\s+|\s*\*+\s*)[A-Za-z_]\w*/.test(t) && !/^[A-Za-z_]\w*\s*\(/.test(t)) return 'decl';
  return 'stmt';
}

const indent = (text: string): string => text.split('\n').map((l) => (l.trim() ? `    ${l}` : l)).join('\n');

interface Piece { text: string; gap: boolean }
/** Assemble des morceaux : une ligne vide là où le texte d'origine en avait une (ou `always`). */
const assemble = (list: Piece[], always: boolean): string => list.map((x, i) => (i === 0 ? '' : always || x.gap ? '\n\n' : '\n') + x.text).join('');

export function completeC(src: string): CCompletion {
  const code = src.replace(/\r/g, '').replace(/\s+$/, '');
  const masked = maskC(code);
  const hasMain = /\bmain\s*\(/.test(masked);
  const chunks = split(code, masked);

  const present = chunks.filter((c) => c.kind === 'include').map((c) => c.text.trim().split('\n')[0]!.trim());
  const presentNames = new Set(present.map((l) => /[<"]([^>"]+)[>"]/.exec(l)?.[1] ?? l));
  const needed = neededHeaders(masked);
  const missing = needed.filter((h) => !presentNames.has(h));
  const includes = [...present, ...missing.map((h) => `#include <${h}>`)];

  // Quelle ligne de compilation ?
  const flags: string[] = [];
  const ids = new Set(needed);
  if (ids.has('omp.h')) flags.push('-fopenmp');
  if (ids.has('pthread.h') || ids.has('semaphore.h')) flags.push('-pthread');
  if (ids.has('math.h')) flags.push('-lm');
  const posix = [...ids].some((h) => POSIX_ONLY.has(h)) || POSIX_CALLS.some((f) => new RegExp(`\\b${f}\\s*\\(`).test(masked));

  const header: string[] = [];
  if (!/\bgcc\b/.test(code.split('\n').slice(0, 3).join('\n'))) {
    const opts = ['-Wall', ...flags.filter((f) => f !== '-lm')].join(' ');
    header.push(`/* Compiler : gcc ${opts} prog.c -o prog${flags.includes('-lm') ? ' -lm' : ''} && ./prog */`);
  }
  if (posix) header.push('/* Appels POSIX : à compiler sous Linux, macOS ou WSL (pas avec MinGW ni MSVC). */');

  const parts: string[] = [];
  if (header.length) parts.push(header.join('\n'));
  const includePart = parts.length;
  if (includes.length) parts.push(includes.join('\n'));
  const added = missing.map((h) => `<${h}>`);

  if (hasMain) {
    // Le texte d'origine reste tel quel (mise en forme comprise) : on n'enlève que ses lignes #include.
    const body = code.split('\n').filter((l) => !/^\s*#\s*include\b/.test(l)).join('\n').replace(/^\s+/, '');
    parts.push(body);
    return { code: `${parts.join('\n\n')}\n`, addedIncludes: added, addedMain: false, flags };
  }

  // Pas de main : fonctions, types, prototypes, #define restent en haut ; le reste va dans main().
  const hasFunc = chunks.some((c) => c.kind === 'code' && classify(c.masked) === 'func');
  const tops: Piece[] = [];
  const body: Piece[] = [];
  let pragmas: string[] = [];
  let pragmaGap = false;
  for (const c of chunks) {
    if (c.kind === 'include') continue;
    if (c.kind === 'pragma') { if (!pragmas.length) pragmaGap = c.gap; pragmas.push(c.text); continue; }
    const gap = pragmas.length ? pragmaGap : c.gap;
    if (c.kind === 'preproc') { tops.push({ text: [...pragmas, c.text].join('\n'), gap }); pragmas = []; continue; }
    const role = classify(c.masked);
    const initializer = c.masked.includes('=') ? c.masked.slice(c.masked.indexOf('=')) : '';
    // Une déclaration sans appel dans son initialiseur reste globale quand des fonctions l'utilisent peut-être (gestionnaire de signal, thread).
    const global = role === 'func' || role === 'proto' || role === 'type' || (role === 'decl' && hasFunc && !initializer.includes('('));
    (global ? tops : body).push({ text: [...pragmas, c.text].join('\n'), gap });
    pragmas = [];
  }
  if (pragmas.length) body.push({ text: pragmas.join('\n'), gap: pragmaGap });

  // Un extrait suppose souvent des variables déjà déclarées (i, n, N, a[]…) : on les ajoute, clairement signalées.
  const assumed = assumeContext(maskC(body.map((b) => b.text).join('\n')), masked);
  if (assumed.locals.some((l) => l.startsWith('pid_t')) && !presentNames.has('sys/types.h') && !missing.includes('sys/types.h')) {
    // Le type pid_t est ajouté par nos soins : son en-tête aussi (inséré après les autres #include, avant la ligne vide).
    added.push('<sys/types.h>');
    if (parts[includePart] !== undefined && includes.length) parts[includePart] = `${parts[includePart]}\n#include <sys/types.h>`;
    else parts.splice(includePart, 0, '#include <sys/types.h>');
  }
  if (assumed.defines.length || assumed.stubs.length) parts.push([...assumed.defines, ...assumed.stubs].join('\n'));
  if (tops.length) parts.push(assemble(tops, false));
  const lines: string[] = [];
  if (assumed.locals.length) lines.push('    /* Variables que l\'extrait suppose déjà déclarées : à adapter. */', ...assumed.locals.map((l) => `    ${l}`), '');
  lines.push(body.length ? indent(assemble(body, false)) : '    /* À toi : appelle ici les fonctions ci-dessus. */');
  parts.push(`int main(${assumed.argv ? 'int argc, char *argv[]' : 'void'}) {\n${lines.join('\n')}\n    return 0;\n}`);
  return { code: `${parts.join('\n\n')}\n`, addedIncludes: added, addedMain: true, flags };
}

/* ───────────── Ce qu'un extrait suppose ───────────── */

const TYPE_WORDS = 'int long short char float double unsigned signed void bool size_t ssize_t pid_t sem_t FILE DIR';

/** Noms déclarés quelque part dans le code : variables, paramètres, champs de liste « int a, b, c; ». */
function declaredNames(masked: string): Set<string> {
  const out = new Set<string>();
  const type = new RegExp(`\\b(?:${TYPE_WORDS.split(' ').join('|')}|\\w+_t|struct\\s+\\w+|union\\s+\\w+|enum\\s+\\w+)\\b`, 'g');
  for (const m of masked.matchAll(type)) {
    // Après le type : « [*] nom [= …] [, [*] nom …] » jusqu'à la fin de la déclaration.
    let i = m.index! + m[0].length;
    let depth = 0;
    let expectName = true;
    while (i < masked.length) {
      const c = masked[i]!;
      if (depth === 0 && (c === ';' || c === ')' || c === '{')) break;
      if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth--;
      if (depth === 0 && expectName) {
        const w = /^\s*\**\s*([A-Za-z_]\w*)/.exec(masked.slice(i));
        if (w && !new RegExp(`^(?:${TYPE_WORDS.split(' ').join('|')}|const|volatile|static|unsigned|signed)$`).test(w[1]!)) { out.add(w[1]!); i += w[0].length; expectName = false; continue; }
        if (w) { i += w[0].length; continue; }
      }
      if (depth === 0 && c === ',') expectName = true;
      i++;
    }
  }
  return out;
}

const KNOWN = new Set([...KEYWORDS, ...TYPE_WORDS.split(' '), 'main', 'NULL', 'true', 'false', 'const', 'static', 'volatile', 'struct', 'union', 'enum', 'typedef', 'extern', 'register', 'auto', 'inline', 'restrict']);
const knownSymbol = (id: string): boolean => KNOWN.has(id) || INDEX.some((r) => r.symSet.has(id) || r.funcSet.has(id) || r.pattern?.test(id) || r.funcPattern?.test(id)) || /_t$/.test(id);

const INT_NAMES = /^(?:i|j|k|l|n|m|nb\w*|tid|id|count|cpt|status|fd|r|rc|ret|len)$/;
const BOUND_NAMES = /^(?:n|m|nb\w*)$/;
const CHAR_BUFFERS = /^(?:buf|buff|buffer|tampon|msg|message|ligne|line|nom|chemin|path|str|texte)$/;
const REAL_NAMES =/^(?:x|y|z|somme|sum|total|pi|moy|moyenne|res|resultat|temps|t0|t1|start_time|end_time)$/;

/** Définitions, déclarations et gestionnaires que l'extrait utilise sans les écrire. */
function assumeContext(bodyMasked: string, allMasked: string): { defines: string[]; locals: string[]; stubs: string[]; argv: boolean } {
  const declared = declaredNames(allMasked);
  const defined = new Set([...allMasked.matchAll(/#\s*define\s+(\w+)/g)].map((m) => m[1]!));
  const defines: string[] = [];
  const locals: string[] = [];
  const stubs: string[] = [];
  let argv = false;
  const seen = new Set<string>();
  for (const m of bodyMasked.matchAll(/(?<![.\w#])(?<!->)\b([A-Za-z_]\w*)\b/g)) {
    const id = m[1]!;
    if (seen.has(id)) continue;
    seen.add(id);
    if (declared.has(id) || defined.has(id) || knownSymbol(id)) continue;
    const after = bodyMasked.slice(m.index! + id.length);
    const call = /^\s*\(/.test(after);
    if (id === 'argc' || id === 'argv') { argv = true; continue; }
    // Gestionnaires et fonctions de thread passés en argument : on en écrit une coquille vide.
    if (!call && new RegExp(`(?:\\bsignal\\s*\\(\\s*[\\w]+\\s*,\\s*|sa_handler\\s*=\\s*)${id}\\b`).test(bodyMasked)) { stubs.push(`static void ${id}(int sig) { (void)sig; /* à compléter */ }`); continue; }
    if (!call && new RegExp(`pthread_create\\s*\\([^;]*,\\s*${id}\\s*,`).test(bodyMasked)) { stubs.push(`static void *${id}(void *arg) { (void)arg; return NULL; }`); continue; }
    if (call) continue;
    // Un nom suivi de « [ » est un tableau (static : une matrice de 1000×1000 ne tient pas sur la pile) ; N, s'il existe, en donne la taille.
    const dims = /^(?:\s*\[[^\]]*\])+/.exec(after)?.[0].match(/\[/g)?.length ?? 0;
    if (CHAR_BUFFERS.test(id)) { locals.push(`char ${id}[1024];`); continue; }
    if (/^N[a-z]\w*$/.test(id)) { defines.push(`#define ${id} 1024  /* à adapter */`); continue; }
    if (dims > 0) { locals.push(`static double ${id}${`[${/\bN\b/.test(bodyMasked) || defined.has('N') ? 'N' : '1000'}]`.repeat(dims)};`); continue; }
    if (/^[A-Z][A-Z0-9_]*$/.test(id)) { defines.push(`#define ${id} ${/TH|^T$/.test(id) ? 4 : 1000}  /* à adapter */`); continue; }
    if (new RegExp(`reduction\\s*\\([^:)]*:[^)]*\\b${id}\\b`).test(bodyMasked) || REAL_NAMES.test(id)) { locals.push(`double ${id} = 0.0;`); continue; }
    if (/^pid\d*$/.test(id)) { locals.push(`pid_t ${id};`); continue; }
    if (INT_NAMES.test(id)) locals.push(BOUND_NAMES.test(id) ? `int ${id} = 1000;` : `int ${id};`);
  }
  // « int i; int j; » → « int i, j; »
  const plain = locals.filter((l) => /^int \w+;$/.test(l)).map((l) => /^int (\w+);$/.exec(l)![1]!);
  const grouped = [...(plain.length ? [`int ${plain.join(', ')};`] : []), ...locals.filter((l) => !/^int \w+;$/.test(l))];
  return { defines, locals: grouped, stubs, argv };
}
