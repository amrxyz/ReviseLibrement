/**
 * Les couvertures des carnets : des motifs dessinés ici en SVG, teintés par la couleur choisie. Aucune image à charger, et
 * le même dessin sur tous les appareils (seul le nom du motif est enregistré).
 */
import type { ReactNode } from 'react';

export const COVERS: { id: string; label: string }[] = [
  { id: 'reliure', label: 'Reliure' },
  { id: 'uni', label: 'Uni' },
  { id: 'etiquette', label: 'Étiquette' },
  { id: 'rayures', label: 'Rayures' },
  { id: 'pois', label: 'Pois' },
  { id: 'vichy', label: 'Vichy' },
  { id: 'vagues', label: 'Vagues' },
  { id: 'sommets', label: 'Sommets' },
  { id: 'couchant', label: 'Couchant' },
  { id: 'nuit', label: 'Nuit étoilée' },
  { id: 'blocs', label: 'Blocs' },
  { id: 'arches', label: 'Arches' },
  { id: 'bulles', label: 'Bulles' },
  { id: 'feuillage', label: 'Feuillage' },
  { id: 'circuit', label: 'Circuit' },
  { id: 'formules', label: 'Formules' },
  { id: 'eclats', label: 'Éclats' },
  { id: 'relief', label: 'Relief' },
  { id: 'chevrons', label: 'Chevrons' },
  { id: 'aquarelle', label: 'Aquarelle' }
];

/** Des nombres « au hasard » mais toujours les mêmes, pour que le motif ne bouge pas. */
function scatter(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

const W = 300, H = 400;

function motif(style: string): ReactNode {
  const light = { fill: '#fff' }, dark = { fill: '#000' };
  const out: ReactNode[] = [];
  const rnd = scatter(style.length * 7919 + style.charCodeAt(0));
  switch (style) {
    case 'reliure':
      return (
        <>
          <rect x="0" y="0" width="46" height={H} {...dark} opacity="0.28" />
          <rect x="46" y="0" width="5" height={H} {...light} opacity="0.3" />
          <rect x="236" y="0" width="14" height={H} {...dark} opacity="0.22" />
        </>
      );
    case 'etiquette':
      return (
        <>
          <rect x="0" y="0" width="30" height={H} {...dark} opacity="0.3" />
          <rect x="66" y="76" width="200" height="96" rx="10" {...light} opacity="0.94" />
          <rect x="78" y="88" width="176" height="72" rx="5" fill="none" stroke="#000" strokeOpacity="0.2" strokeWidth="2" />
          <path d="M96 118h140M96 140h100" stroke="#000" strokeOpacity="0.25" strokeWidth="4" strokeLinecap="round" />
        </>
      );
    case 'rayures':
      for (let x = -H; x < W; x += 52) out.push(<path key={x} d={`M${x} ${H}L${x + H} 0h24L${x + 24} ${H}z`} {...light} opacity="0.18" />);
      return out;
    case 'pois':
      for (let y = 26, r = 0; y < H; y += 44, r++) for (let x = r % 2 ? 48 : 24; x < W; x += 48) out.push(<circle key={`${x}-${y}`} cx={x} cy={y} r="9" {...light} opacity="0.3" />);
      return out;
    case 'vichy':
      for (let x = 0; x < W; x += 60) out.push(<rect key={`x${x}`} x={x} y="0" width="30" height={H} {...light} opacity="0.17" />);
      for (let y = 0; y < H; y += 60) out.push(<rect key={`y${y}`} x="0" y={y} width={W} height="30" {...light} opacity="0.17" />);
      return out;
    case 'vagues':
      for (let i = 0; i < 6; i++) {
        const y = 150 + i * 48;
        out.push(<path key={i} d={`M0 ${y}q37.5 -34 75 0t75 0t75 0t75 0V${H}H0z`} {...(i % 2 ? dark : light)} opacity={0.1 + i * 0.025} />);
      }
      return out;
    case 'sommets':
      return (
        <>
          <circle cx="220" cy="96" r="34" {...light} opacity="0.75" />
          <path d="M0 300L84 170l62 96 44-62 110 136v60H0z" {...light} opacity="0.22" />
          <path d="M0 360l104-138 66 92 40-46 90 112v20H0z" {...dark} opacity="0.3" />
          <path d="M84 170l-27 42 20-8 12 14 12-10 14 12z" {...light} opacity="0.7" />
        </>
      );
    case 'couchant':
      out.push(<circle key="s" cx="150" cy="226" r="92" fill="#fde68a" opacity="0.92" />);
      for (let i = 0; i < 9; i++) out.push(<rect key={i} x="0" y={238 + i * 19} width={W} height={5 + i * 1.3} {...dark} opacity="0.34" />);
      return out;
    case 'nuit':
      out.push(<rect key="bg" width={W} height={H} {...dark} opacity="0.45" />);
      for (let i = 0; i < 80; i++) out.push(<circle key={i} cx={rnd() * W} cy={rnd() * H} r={0.6 + rnd() * 2} {...light} opacity={0.35 + rnd() * 0.6} />);
      out.push(<path key="m" d="M228 62a34 34 0 1 0 26 56 42 42 0 0 1-26-56z" fill="#fef3c7" />);
      return out;
    case 'blocs':
      return (
        <>
          <rect x="30" y="40" width="112" height="112" fill="#fbbf24" />
          <circle cx="214" cy="96" r="56" {...light} opacity="0.9" />
          <path d="M30 290l112-112v112z" fill="#f43f5e" />
          <rect x="158" y="178" width="112" height="112" {...dark} opacity="0.4" />
          <path d="M30 306h112a56 56 0 0 1-112 0z" {...light} opacity="0.6" />
          <rect x="158" y="306" width="112" height="56" fill="#38bdf8" />
        </>
      );
    case 'arches':
      for (let row = 0; row < 4; row++)
        for (let col = 0; col < 3; col++)
          for (let k = 3; k > 0; k--) out.push(<path key={`${row}-${col}-${k}`} d={`M${col * 100 + 50 - k * 14} ${row * 100 + 100}v-30a${k * 14} ${k * 14} 0 0 1 ${k * 28} 0v30z`} {...(k % 2 ? light : dark)} opacity="0.22" />);
      return out;
    case 'bulles':
      for (let i = 0; i < 22; i++) out.push(<circle key={i} cx={rnd() * W} cy={rnd() * H} r={14 + rnd() * 52} {...(i % 3 ? light : dark)} opacity={0.08 + rnd() * 0.14} />);
      return out;
    case 'feuillage':
      for (let i = 0; i < 30; i++) {
        const x = rnd() * W, y = rnd() * H, s = 0.7 + rnd(), a = rnd() * 360;
        out.push(<path key={i} transform={`translate(${x} ${y}) rotate(${a}) scale(${s})`} d="M0-30C18-18 18 14 0 30C-18 14-18-18 0-30zM0-24V34" {...(i % 3 ? light : dark)} stroke="#fff" strokeOpacity="0.25" opacity={0.18 + rnd() * 0.16} />);
      }
      return out;
    case 'circuit':
      for (let i = 0; i < 18; i++) {
        const x = 20 + Math.floor(rnd() * 9) * 30, y = 20 + Math.floor(rnd() * 12) * 30;
        const dx = (rnd() > 0.5 ? 1 : -1) * 30 * (1 + Math.floor(rnd() * 3)), dy = (rnd() > 0.5 ? 1 : -1) * 30 * (1 + Math.floor(rnd() * 3));
        out.push(
          <g key={i} opacity="0.4">
            <path d={`M${x} ${y}h${dx}v${dy}`} fill="none" stroke="#fff" strokeWidth="3" />
            <circle cx={x} cy={y} r="6" {...light} />
            <circle cx={x + dx} cy={y + dy} r="6" fill="none" stroke="#fff" strokeWidth="3" />
          </g>
        );
      }
      return out;
    case 'formules': {
      const signs = ['π', '∑', '∫', '√', '∞', 'Δ', 'λ', '≠', '∂', 'θ', 'x²', 'f(x)'];
      for (let row = 0, i = 0; row < 7; row++)
        for (let col = 0; col < 4; col++, i++)
          out.push(<text key={i} x={38 + col * 76 + (row % 2) * 26} y={48 + row * 58} fontSize={24 + rnd() * 14} fontFamily="serif" textAnchor="middle" {...light} opacity={0.22 + rnd() * 0.3} transform={`rotate(${rnd() * 30 - 15} ${38 + col * 76} ${48 + row * 58})`}>{signs[(i * 5) % signs.length]}</text>);
      return out;
    }
    case 'eclats':
      for (let i = 0; i < 90; i++) {
        const x = rnd() * W, y = rnd() * H, r = 4 + rnd() * 13;
        out.push(<path key={i} d={`M${x} ${y - r}l${r} ${r * 0.7}l${-r * 0.5} ${r}l${-r} ${-r * 0.3}z`} fill={['#fff', '#fbbf24', '#000', '#f9a8d4'][i % 4]} opacity={i % 4 === 2 ? 0.25 : 0.55} />);
      }
      return out;
    case 'relief':
      for (let i = 1; i < 12; i++) out.push(<path key={i} d={`M${W - i * 30} 0c${i * 4} ${i * 16}-${i * 6} ${i * 18} ${i * 10} ${i * 24}s${i * 8} ${i * 10} ${i * 20} ${i * 6}`} fill="none" stroke="#fff" strokeOpacity="0.35" strokeWidth="2.5" />);
      for (let i = 1; i < 10; i++) out.push(<ellipse key={`e${i}`} cx="70" cy="330" rx={i * 22} ry={i * 15} fill="none" stroke="#fff" strokeOpacity="0.28" strokeWidth="2.5" />);
      return out;
    case 'chevrons':
      for (let y = -20, i = 0; y < H; y += 40, i++) out.push(<path key={y} d={`M0 ${y}l50 26l50-26l50 26l50-26l50 26l50-26v18l-50 26l-50-26l-50 26l-50-26l-50 26l-50-26z`} {...(i % 2 ? light : dark)} opacity="0.2" />);
      return out;
    case 'aquarelle':
      for (let i = 0; i < 9; i++) out.push(<ellipse key={i} cx={rnd() * W} cy={rnd() * H} rx={60 + rnd() * 90} ry={50 + rnd() * 80} fill={['#fff', '#fbbf24', '#f472b6', '#38bdf8'][i % 4]} opacity="0.26" style={{ filter: 'blur(14px)' }} />);
      return out;
    default:
      return null;
  }
}

export function CoverArt({ style, color }: { style: string; color: string }) {
  return (
    <svg className="nb-cover" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" aria-hidden>
      <rect width={W} height={H} fill={color} />
      {motif(style)}
    </svg>
  );
}
