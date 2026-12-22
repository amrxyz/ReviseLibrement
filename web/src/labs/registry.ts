/**
 * Registre des labos : identifiant du catalogue (content/labs/catalog.yaml) → composant.
 * Chaque labo est chargé à la demande, dans son propre morceau de code.
 * `npm run content:check` lit ce fichier : garder une entrée par ligne, au format « 'id': () => import(…) ».
 */
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

type Loader = () => Promise<{ default: ComponentType }>;

const loaders: Record<string, Loader> = {
  // Ajoute ici tes labos : 'mon-labo': () => import('./maths/MonLabo'),
};

const cache = new Map<string, LazyExoticComponent<ComponentType>>();

export function labComponent(id: string): LazyExoticComponent<ComponentType> | null {
  const load = loaders[id];
  if (!load) return null;
  let c = cache.get(id);
  if (!c) {
    c = lazy(load);
    cache.set(id, c);
  }
  return c;
}

export const labIds = Object.keys(loaders);
