import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { completeC, maskC, neededHeaders } from '../../web/src/ccode.ts';

describe('extraits de C prêts à compiler', () => {
  it('ajoute les #include d\'après les fonctions, types et constantes utilisés', () => {
    const h = neededHeaders(maskC('pid_t p = fork(); if (p == 0) { execlp("ls", "ls", NULL); } waitpid(p, NULL, 0); printf("ok\\n"); signal(SIGINT, SIG_IGN);'));
    for (const want of ['stdio.h', 'unistd.h', 'sys/types.h', 'sys/wait.h', 'signal.h']) assert.ok(h.includes(want), `manque ${want} dans ${h.join(' ')}`);
  });

  it('ne se laisse pas tromper par les commentaires, les chaînes ni les noms de variables', () => {
    const h = neededHeaders(maskC('int main(void) { int read = 3; /* appelle fork() */ char *s = "malloc(sleep)"; return read; }'));
    assert.deepEqual(h, []);
  });

  it('range les instructions dans un main() et laisse fonctions et #define en haut', () => {
    const r = completeC(`#define N 4
void salut(int n) { printf("salut %d\\n", n); }
salut(N);`);
    assert.ok(r.addedMain);
    assert.match(r.code, /#include <stdio.h>/);
    const iDef = r.code.indexOf('#define N 4'), iFn = r.code.indexOf('void salut'), iMain = r.code.indexOf('int main(void)');
    assert.ok(iDef < iFn && iFn < iMain, 'ordre : #define, fonction, main');
    assert.match(r.code, /int main\(void\) \{\n    salut\(N\);\n    return 0;\n\}/);
  });

  it('garde un programme complet tel quel, en ajoutant seulement ce qui manque', () => {
    const src = `#include <stdio.h>

int main(void) {
    printf("%d\\n", getpid());
    return 0;
}`;
    const r = completeC(src);
    assert.equal(r.addedMain, false);
    assert.deepEqual(r.addedIncludes, ['<unistd.h>']);
    assert.ok(r.code.includes(src.split('\n').slice(2).join('\n')), 'le corps est repris à l\'identique');
    assert.equal(r.code.match(/#include <stdio.h>/g)?.length, 1, 'pas de doublon');
  });

  it('donne la ligne de compilation : -fopenmp, -pthread, -lm', () => {
    assert.match(completeC('#pragma omp parallel\n{ printf("x\\n"); }').code, /gcc -Wall -fopenmp prog\.c -o prog/);
    assert.match(completeC('pthread_t t; pthread_join(t, NULL);').code, /-pthread/);
    assert.match(completeC('double r = sqrt(2.0);').code, /prog\.c -o prog -lm/);
    assert.deepEqual(completeC('#pragma omp parallel for\nfor (int i = 0; i < 4; i++) {}').flags, ['-fopenmp']);
  });

  it('prévient quand le code ne vaut que sous Linux, macOS ou WSL', () => {
    assert.match(completeC('pid_t p = fork();').code, /POSIX/);
    assert.doesNotMatch(completeC('printf("bonjour\\n");').code, /POSIX/);
  });

  it('suppose les variables de contexte d\'un extrait : i, n, N, tableaux, argv', () => {
    const r = completeC(`#pragma omp parallel for
for (i = 0; i < N; i++)
  y[i] = 2.0 * x[i];
printf("%s\\n", argv[1]);`);
    assert.match(r.code, /int main\(int argc, char \*argv\[\]\)/);
    assert.match(r.code, /#define N 1000/);
    assert.match(r.code, /static double x\[N\];/);
    assert.match(r.code, /static double y\[N\];/);
    assert.match(r.code, /int i;/);
  });

  it('écrit une coquille de gestionnaire de signal quand l\'extrait en cite un sans le définir', () => {
    const r = completeC('signal(SIGINT, mon_gestionnaire);\npause();');
    assert.match(r.code, /static void mon_gestionnaire\(int sig\)/);
    assert.match(r.code, /#include <signal.h>/);
  });

  it('garde les commentaires avec leur instruction', () => {
    const r = completeC('int fd = open("a.txt", O_RDONLY);   /* ouvre */\n// puis ferme\nclose(fd);');
    assert.match(r.code, /open\("a\.txt", O_RDONLY\);   \/\* ouvre \*\//);
    assert.match(r.code, /\/\/ puis ferme\n    close\(fd\);/);
  });

  it('un extrait de seules déclarations reste compilable : main vide à compléter', () => {
    const r = completeC('int mkfifo(const char *nom, mode_t mode);');
    assert.ok(r.addedMain);
    assert.match(r.code, /À toi/);
  });
});
