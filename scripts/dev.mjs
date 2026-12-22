// Lance l'API (rechargement à chaud) et Vite ensemble : http://localhost:5173
import { spawn } from 'node:child_process';

const run = (name, args) => {
  const p = spawn('npm', args, { stdio: 'inherit', shell: true });
  p.on('exit', (code) => {
    console.log(`[${name}] terminé (${code ?? 'signal'})`);
    for (const q of procs) q.kill();
    process.exit(code ?? 0);
  });
  return p;
};
const procs = [run('api', ['run', 'dev:server']), run('web', ['run', 'dev:web'])];
process.on('SIGINT', () => { for (const q of procs) q.kill(); process.exit(0); });
