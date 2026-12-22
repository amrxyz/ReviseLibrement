export type OrbState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'advice';

/**
 * L'orbe de l'agent : un noyau et deux anneaux, qui disent ce qu'il fait. Au repos il respire ; il écoute (des ondes partent du noyau),
 * réfléchit (un arc tourne), parle (les anneaux battent) ou veut te conseiller (le noyau s'allume). Les couleurs viennent du bouton qui le porte.
 */
export function AgentOrb({ state = 'idle', size = 28 }: { state?: OrbState; size?: number }) {
  return (
    <svg className={`orb orb--${state}`} width={size} height={size} viewBox="0 0 56 56" aria-hidden="true" focusable="false">
      <circle className="orb__ring orb__ring--out" cx="28" cy="28" r="22" />
      <circle className="orb__ring orb__ring--mid" cx="28" cy="28" r="14" />
      <circle className="orb__wave" cx="28" cy="28" r="14" />
      <circle className="orb__wave orb__wave--late" cx="28" cy="28" r="14" />
      <circle className="orb__arc" cx="28" cy="28" r="18" />
      <circle className="orb__core" cx="28" cy="28" r="6" />
    </svg>
  );
}
