import react from '@vitejs/plugin-react';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/**
 * Écrit `sw.js` (le service worker) à la fin du build, avec la liste exacte des fichiers produits :
 * l'application entière (code, styles, polices, icônes) est mise en cache à l'installation et s'ouvre sans réseau.
 * Le nom de cache dépend du contenu : chaque build remplace proprement le précédent.
 */
function serviceWorker(): Plugin {
  let outDir = 'dist';
  return {
    name: 'revise-service-worker',
    apply: 'build',
    configResolved(c) {
      outDir = c.build.outDir;
    },
    async closeBundle() {
      const { readFileSync, writeFileSync } = await import('node:fs');
      const { createHash } = await import('node:crypto');
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const p = join(dir, name);
          if (statSync(p).isDirectory()) walk(p);
          else files.push('/' + relative(outDir, p).split('\\').join('/'));
        }
      };
      walk(outDir);
      const urls = ['/', ...files.filter((f) => f !== '/index.html' && f !== '/sw.js' && !f.startsWith('/ort/') && !f.endsWith('.map') && !/\.(ttf|woff)$/.test(f))]; // KaTeX livre aussi ses polices en .ttf/.woff : seul le .woff2 sert
      const hash = createHash('sha256');
      for (const f of files.filter((f) => f !== '/sw.js')) hash.update(f).update(readFileSync(join(outDir, f)));
      const template = readFileSync(new URL('./sw.template.js', import.meta.url), 'utf8');
      writeFileSync(
        join(outDir, 'sw.js'),
        template.replace('__VERSION__', hash.digest('hex').slice(0, 12)).replace('__PRECACHE__', JSON.stringify(urls))
      );
    }
  };
}


/**
 * Le moteur WebAssembly d'ONNX Runtime (27 Mo) fait tourner le modèle de l'assistante dans le navigateur (localModel.ts).
 * Cloudflare refuse les fichiers de plus de 25 Mo : il est servi en morceaux de 9 Mo, avec un petit index, et recollé côté navigateur.
 * Il n'est pas dans le cache de l'application (service worker) : on ne le télécharge que lorsqu'on parle à l'assistante.
 */
function ortRuntime(): Plugin {
  const dist = dirname(createRequire(import.meta.url).resolve('onnxruntime-web'));
  const MJS = 'ort-wasm-simd-threaded.asyncify.mjs';
  const WASM = 'ort-wasm-simd-threaded.asyncify.wasm';
  const PART = 9_000_000;
  const files = () => {
    const wasm = readFileSync(join(dist, WASM));
    const parts = new Map<string, Buffer>();
    for (let i = 0; i * PART < wasm.length; i++) parts.set(`${WASM}.${i}`, wasm.subarray(i * PART, (i + 1) * PART));
    const manifest = JSON.stringify({ mjs: MJS, parts: [...parts.keys()], size: wasm.length });
    return { parts, manifest };
  };
  return {
    name: 'revise-ort-runtime',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? '').split('?')[0]!;
        if (!path.startsWith('/ort/')) return next();
        const name = path.slice('/ort/'.length);
        const { parts, manifest } = files();
        if (name === 'manifest.json') return void res.setHeader('content-type', 'application/json').end(manifest);
        if (name === MJS) return void res.setHeader('content-type', 'text/javascript').end(readFileSync(join(dist, MJS)));
        const part = parts.get(name);
        if (part) return void res.setHeader('content-type', 'application/octet-stream').end(part);
        next();
      });
    },
    generateBundle(_, bundle) {
      // Vite ajoute de lui-même le .wasm entier (27 Mo) que le code d'ONNX Runtime désigne : trop gros pour Cloudflare, et jamais utilisé
      // (localModel.ts fournit le moteur recollé depuis les morceaux).
      for (const name of Object.keys(bundle)) if (/ort-wasm-[^/]*\.wasm$/.test(name)) delete bundle[name];
      const { parts, manifest } = files();
      this.emitFile({ type: 'asset', fileName: 'ort/manifest.json', source: manifest });
      this.emitFile({ type: 'asset', fileName: `ort/${MJS}`, source: readFileSync(join(dist, MJS)) });
      for (const [name, bytes] of parts) this.emitFile({ type: 'asset', fileName: `ort/${name}`, source: bytes });
    }
  };
}

// En développement, Vite sert le front sur 5173 et relaie /api vers le serveur Hono (4000, ou API_PORT pour une seconde copie).
export default defineConfig({
  plugins: [react(), ortRuntime(), serviceWorker()],
  server: {
    port: 5173,
    proxy: { '/api': { target: `http://127.0.0.1:${process.env.API_PORT ?? '4000'}`, changeOrigin: false } }
  },
  build: {
    sourcemap: false,
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        // Le moteur de formules et le surligneur de code ne changent presque jamais : fichiers à part, gardés en cache.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('katex')) return 'katex';
          if (id.includes('highlight.js') || id.includes('lowlight')) return 'highlight';
          if (/[\\/](react-markdown|remark-|rehype-|micromark|mdast|hast|unified|unist|vfile|property-information|space-separated|comma-separated|decode-named|character-entities|parse-entities|zwitch|html-url|trim-lines|ccount|markdown-table|longest-streak|bail|is-plain-obj|trough|devlop|estree|style-to|inline-style)/.test(id)) return 'markdown';
          if (/[\\/](react|react-dom|scheduler|react-router|@remix-run|@tanstack)[\\/]/.test(id)) return 'react';
          return undefined;
        }
      }
    }
  }
});
