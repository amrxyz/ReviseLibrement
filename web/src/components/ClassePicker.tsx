import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useSubjects } from '../hooks';
import { niveaux } from '../levels';

/** « Ma classe » : l'accueil, le plan et le planning ne montrent alors que ses matières. */
export function ClassePicker() {
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['classe'], queryFn: () => api.get<{ classe: string | null }>('/classe') });
  const levels = niveaux(useSubjects().data ?? []);
  const choose = async (classe: string) => {
    await api.put('/classe', { classe: classe || null });
    await client.invalidateQueries();
  };
  if (levels.length < 2) return null;
  return (
    <div className="field">
      <label htmlFor="ma-classe">Ma classe</label>
      <select id="ma-classe" className="input" value={q.data?.classe ?? ''} onChange={(e) => void choose(e.target.value)}>
        <option value="">Toutes les classes</option>
        {levels.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
    </div>
  );
}
