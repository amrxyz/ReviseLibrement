import '@fontsource-variable/source-sans-3';
import '@fontsource-variable/source-serif-4';
import '@fontsource-variable/jetbrains-mono';
import 'katex/dist/katex.min.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/shell.css';
import './styles/ui.css';
import './styles/pages.css';
import './styles/reader.css';
import './styles/home.css';
import './styles/subjects.css';
import './styles/classement.css';
import './styles/videos.css';
import './styles/fiches.css';
import './styles/connect.css';
import './styles/labs.css';
import './styles/planning.css';
import './styles/exams.css';
import './styles/tasks.css';
import './styles/uml.css';
import './styles/offline.css';
import './styles/subjecthub.css';
import './styles/path.css';
import './styles/recovery.css';
import './styles/liquid.css';
import './styles/assistant.css';
import './styles/guide.css';
import './styles/agent.css';
import './styles/grades.css';
import './styles/deepfocus.css';
import './styles/carnets.css';
import './styles/express.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerServiceWorker } from './push';
import { stashPairing } from './remoteModel';
import { initLiquid } from './liquid';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from './App';
import { AuthProvider } from './auth';

const client = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1 } }
});

// Application installable et utilisable hors ligne (voir sw.template.js). Pas en développement : Vite recharge lui-même.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js').catch(() => undefined));

  // Une nouvelle version du site s'applique d'elle-même : on la cherche quand l'onglet redevient visible, et on recharge
  // quand elle prend la main (sauf si l'étudiant est en train de saisir une réponse : rien n'est perdu).
  const hadController = !!navigator.serviceWorker.controller;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void navigator.serviceWorker.getRegistration().then((r) => r?.update()).catch(() => undefined);
  });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    const el = document.activeElement;
    const typing = el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.value !== '');
    if (hadController && !typing) window.location.reload();
  });
}

stashPairing();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>
);

registerServiceWorker();
initLiquid();
