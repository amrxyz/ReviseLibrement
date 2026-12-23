/**
 * Les modèles de feuilles, tous dessinés ici (aucune image). Mesures en unités de page : 1000 = la largeur d'un A4 debout.
 * `boost` épaissit les traits pour les aperçus, où la page tient dans quelques dizaines de pixels.
 */
import { isDarkPaper, PAPER_COLORS, type Page, type PaperKind } from './types.ts';

export interface PaperInfo { id: PaperKind; label: string }

export const PAPER_GROUPS: { label: string; papers: PaperInfo[] }[] = [
  {
    label: 'Essentiels',
    papers: [
      { id: 'blank', label: 'Blanc' },
      { id: 'ruled', label: 'Ligné' },
      { id: 'ruledNarrow', label: 'Ligné serré' },
      { id: 'ruledWide', label: 'Ligné large' },
      { id: 'seyes', label: 'Seyès' },
      { id: 'grid', label: 'Petits carreaux' },
      { id: 'gridLarge', label: 'Grands carrés' },
      { id: 'dots', label: 'Points' }
    ]
  },
  {
    label: 'Cours et révisions',
    papers: [
      { id: 'cornell', label: 'Cornell' },
      { id: 'lecture', label: 'Prise de cours' },
      { id: 'columns', label: 'Deux colonnes' },
      { id: 'exam', label: 'Copie d’examen' },
      { id: 'flashcards', label: 'Fiches' }
    ]
  },
  {
    label: 'Organisation',
    papers: [
      { id: 'todo', label: 'Liste à cocher' },
      { id: 'day', label: 'Journée' },
      { id: 'week', label: 'Semaine' },
      { id: 'month', label: 'Mois' },
      { id: 'project', label: 'Projet' },
      { id: 'tablegrid', label: 'Tableau' }
    ]
  },
  {
    label: 'Maths et création',
    papers: [
      { id: 'millimeter', label: 'Millimétré' },
      { id: 'axes', label: 'Repères' },
      { id: 'isometric', label: 'Isométrique' },
      { id: 'hex', label: 'Hexagones' },
      { id: 'music', label: 'Portées' },
      { id: 'storyboard', label: 'Story-board' },
      { id: 'mindmap', label: 'Carte mentale' }
    ]
  }
];

export const PAPERS: PaperInfo[] = PAPER_GROUPS.flatMap((g) => g.papers);
export const paperLabel = (id: PaperKind): string => PAPERS.find((p) => p.id === id)?.label ?? 'Blanc';

export function drawPaper(ctx: CanvasRenderingContext2D, page: Pick<Page, 'paper' | 'paperColor' | 'w' | 'h'>, boost = 1): void {
  const { w, h } = page;
  const dark = isDarkPaper(page.paperColor);
  ctx.fillStyle = PAPER_COLORS.find((c) => c.id === page.paperColor)?.fill ?? '#fff';
  ctx.fillRect(0, 0, w, h);
  // Dans une vignette, les mêmes traits doivent rester lisibles : on les fonce.
  const a = (alpha: number) => (boost > 1 ? Math.min(1, alpha * 1.8) : alpha);
  const line = dark ? `rgba(255,255,255,${a(0.14)})` : `rgba(60,90,160,${a(0.22)})`;
  const major = dark ? `rgba(255,255,255,${a(0.24)})` : `rgba(60,90,200,${a(0.38)})`;
  const margin = dark ? `rgba(248,113,113,${a(0.45)})` : `rgba(220,60,60,${a(0.45)})`;
  const ink = dark ? `rgba(255,255,255,${a(0.45)})` : `rgba(30,40,80,${a(0.5)})`;

  const rule = (x1: number, y1: number, x2: number, y2: number, color = line, width = 1) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width * boost;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };
  const box = (x: number, y: number, bw: number, bh: number, color = major, width = 1.3, r = 10) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width * boost;
    ctx.beginPath();
    ctx.roundRect(x, y, bw, bh, r);
    ctx.stroke();
  };
  const text = (s: string, x: number, y: number, size = 17, align: CanvasTextAlign = 'left') => {
    ctx.fillStyle = ink;
    ctx.font = `600 ${size}px 'Source Sans 3 Variable', system-ui, sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(s, x, y);
    ctx.textAlign = 'left';
  };
  const lines = (x1: number, x2: number, from: number, to: number, step: number) => {
    for (let y = from; y < to; y += step) rule(x1, y, x2, y);
  };
  const squares = (step: number, x0 = 0, y0 = 0, x1 = w, y1 = h, color = line, width = 0.8) => {
    for (let x = x0 + step; x < x1; x += step) rule(x, y0, x, y1, color, width);
    for (let y = y0 + step; y < y1; y += step) rule(x0, y, x1, y, color, width);
  };
  const check = (x: number, y: number) => box(x, y - 20, 20, 20, major, 1.3, 5);

  switch (page.paper) {
    case 'ruled':
    case 'ruledNarrow':
    case 'ruledWide': {
      const step = page.paper === 'ruledNarrow' ? 30 : page.paper === 'ruledWide' ? 56 : 40;
      lines(0, w, 130, h - 30, step);
      rule(100, 0, 100, h, margin, 1.5);
      break;
    }
    case 'seyes':
      // Carreaux de 8 mm (38 unités), interlignes de 2 mm, marge à gauche.
      for (let y = 114, i = 0; y < h - 20; y += 9.5, i++) rule(0, y, w, y, i % 4 === 0 ? major : line, i % 4 === 0 ? 1.2 : 0.6);
      for (let x = 152; x < w; x += 38) rule(x, 0, x, h, line, 0.8);
      rule(152, 0, 152, h, margin, 1.6);
      break;
    case 'grid':
      squares(24);
      break;
    case 'gridLarge':
      squares(48);
      break;
    case 'dots':
      ctx.fillStyle = dark ? 'rgba(255,255,255,0.28)' : 'rgba(60,70,110,0.38)';
      for (let x = 28; x < w; x += 28) for (let y = 28; y < h; y += 28) ctx.fillRect(x - 1.2 * boost, y - 1.2 * boost, 2.4 * boost, 2.4 * boost);
      break;
    case 'cornell':
      lines(250, w, 130, h - 260, 40);
      rule(0, 90, w, 90, major, 1.5);
      rule(250, 90, 250, h - 230, margin, 1.5);
      rule(0, h - 230, w, h - 230, margin, 1.5);
      text('Questions / mots-clés', 24, 118);
      text('Résumé', 24, h - 202);
      break;
    case 'lecture':
      text('Cours', 60, 62);
      rule(130, 66, w - 320, 66, major, 1.2);
      text('Date', w - 280, 62);
      rule(w - 225, 66, w - 60, 66, major, 1.2);
      rule(60, 110, w - 60, 110, major, 2);
      lines(60, w - 60, 165, h - 40, 40);
      rule(150, 110, 150, h - 30, margin, 1.3);
      break;
    case 'columns':
      rule(40, 110, w - 40, 110, major, 1.5);
      rule(w / 2, 110, w / 2, h - 40, major, 1.5);
      lines(40, w / 2 - 20, 160, h - 30, 40);
      lines(w / 2 + 20, w - 40, 160, h - 30, 40);
      break;
    case 'exam':
      box(50, 40, w - 100, 150);
      text('Nom :', 75, 90);
      text('Matière :', 75, 135);
      text('Note :', w - 290, 90);
      rule(w - 320, 40, w - 320, 190, major, 1.3);
      for (let y = 250, i = 0; y < h - 20; y += 9.5, i++) rule(0, y, w, y, i % 4 === 0 ? major : line, i % 4 === 0 ? 1.1 : 0.5);
      for (let x = 190; x < w; x += 38) rule(x, 215, x, h, line, 0.7);
      rule(190, 215, 190, h, margin, 1.6);
      break;
    case 'flashcards': {
      const n = Math.max(2, Math.round((h - 40) / 340)), ch = (h - 40) / n;
      for (let i = 0; i < n; i++) {
        const y = 30 + i * ch;
        box(40, y, w - 80, ch - 24, major, 1.4, 18);
        rule(w / 2, y + 14, w / 2, y + ch - 38, margin, 1);
        text('Question', 64, y + 34, 15);
        text('Réponse', w / 2 + 24, y + 34, 15);
      }
      break;
    }
    case 'todo':
      text('À faire', 60, 82, 34);
      rule(60, 108, w - 60, 108, major, 2);
      for (let y = 165; y < h - 30; y += 52) {
        check(70, y - 4);
        rule(112, y, w - 60, y);
      }
      break;
    case 'day': {
      text('Journée', 50, 70, 32);
      text('Date', w - 300, 66);
      rule(w - 245, 70, w - 50, 70, major, 1.2);
      rule(50, 100, w - 50, 100, major, 2);
      const col = w * 0.56, step = (h - 180) / 15;
      for (let i = 0; i <= 14; i++) {
        const y = 140 + i * step;
        text(`${7 + i} h`, 50, y + 6, 16);
        rule(110, y, col, y);
      }
      text('Priorités', col + 40, 146, 20);
      for (let i = 0; i < 5; i++) {
        check(col + 40, 200 + i * 50);
        rule(col + 74, 200 + i * 50, w - 50, 200 + i * 50);
      }
      text('Notes', col + 40, 490, 20);
      box(col + 40, 510, w - col - 90, h - 560);
      break;
    }
    case 'week': {
      text('Semaine du', 40, 64, 26);
      rule(190, 68, 460, 68, major, 1.2);
      const names = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche', 'Notes'];
      const cw = (w - 100) / 2, ch = (h - 160) / 4;
      names.forEach((name, i) => {
        const x = 40 + (i % 2) * (cw + 20), y = 100 + Math.floor(i / 2) * (ch + 12);
        box(x, y, cw, ch);
        text(name, x + 18, y + 30, 19);
        lines(x + 16, x + cw - 16, y + 68, y + ch - 10, 36);
      });
      break;
    }
    case 'month': {
      text('Mois de', 40, 64, 28);
      rule(160, 68, 480, 68, major, 1.2);
      const names = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
      const cw = (w - 60) / 7, top = 130, rows = 6, ch = Math.min((h - top - 40) / rows, cw * 1.6);
      names.forEach((name, i) => text(name, 30 + i * cw + cw / 2, top - 12, 18, 'center'));
      for (let i = 0; i <= 7; i++) rule(30 + i * cw, top, 30 + i * cw, top + rows * ch, major, 1);
      for (let i = 0; i <= rows; i++) rule(30, top + i * ch, w - 30, top + i * ch, major, 1);
      const after = top + rows * ch + 50;
      if (after < h - 60) {
        text('Notes', 40, after, 20);
        lines(40, w - 40, after + 46, h - 20, 40);
      }
      break;
    }
    case 'project': {
      text('Projet', 50, 70, 32);
      rule(170, 74, w - 50, 74, major, 1.2);
      const half = (w - 120) / 2, top = 110, ch = (h - top - 60) / 3;
      const titles = ['Objectif', 'Échéances', 'Tâches', 'Idées', 'Risques', 'Prochaines étapes'];
      titles.forEach((t, i) => {
        const x = 50 + (i % 2) * (half + 20), y = top + Math.floor(i / 2) * (ch + 14);
        box(x, y, half, ch);
        text(t, x + 18, y + 32, 20);
        lines(x + 16, x + half - 16, y + 74, y + ch - 10, 38);
      });
      break;
    }
    case 'tablegrid': {
      const x0 = 40, x1 = w - 40, y0 = 90, rows = Math.floor((h - y0 - 40) / 56), y1 = y0 + rows * 56;
      ctx.fillStyle = dark ? 'rgba(255,255,255,0.08)' : 'rgba(60,90,200,0.09)';
      ctx.fillRect(x0, y0, x1 - x0, 56);
      for (let i = 0; i <= rows; i++) rule(x0, y0 + i * 56, x1, y0 + i * 56, major, i === 1 ? 2 : 1);
      for (let i = 0; i <= 4; i++) rule(x0 + ((x1 - x0) / 4) * i, y0, x0 + ((x1 - x0) / 4) * i, y1, major, 1);
      break;
    }
    case 'millimeter':
      for (let x = 0, i = 0; x <= w; x += 9.5, i++) rule(x, 0, x, h, i % 10 === 0 ? major : line, i % 10 === 0 ? 1.1 : i % 5 === 0 ? 0.8 : 0.35);
      for (let y = 0, i = 0; y <= h; y += 9.5, i++) rule(0, y, w, y, i % 10 === 0 ? major : line, i % 10 === 0 ? 1.1 : i % 5 === 0 ? 0.8 : 0.35);
      break;
    case 'axes': {
      const n = h > w ? 2 : 1, gh = (h - 40) / n;
      for (let g = 0; g < n; g++) {
        const top = 20 + g * gh, cx = w / 2, cy = top + gh / 2, half = Math.min(w - 80, gh - 50) / 2;
        squares(40, cx - half - 20, cy - half - 20, cx + half + 20, cy + half + 20);
        rule(cx - half, cy, cx + half, cy, ink, 2);
        rule(cx, cy - half, cx, cy + half, ink, 2);
        rule(cx + half, cy, cx + half - 14, cy - 8, ink, 2);
        rule(cx + half, cy, cx + half - 14, cy + 8, ink, 2);
        rule(cx, cy - half, cx - 8, cy - half + 14, ink, 2);
        rule(cx, cy - half, cx + 8, cy - half + 14, ink, 2);
        text('x', cx + half - 8, cy + 30, 20);
        text('y', cx + 16, cy - half + 12, 20);
        text('0', cx - 20, cy + 24, 18);
      }
      break;
    }
    case 'isometric': {
      const step = 40, dy = step * Math.tan(Math.PI / 6);
      for (let x = 0; x <= w; x += step) rule(x, 0, x, h, line, 0.6);
      for (let y = -w; y < h + w; y += 2 * dy) {
        rule(0, y, w, y + w * Math.tan(Math.PI / 6), line, 0.7);
        rule(0, y, w, y - w * Math.tan(Math.PI / 6), line, 0.7);
      }
      break;
    }
    case 'hex': {
      const r = 26, dx = r * Math.sqrt(3), dy = r * 1.5;
      ctx.strokeStyle = line;
      ctx.lineWidth = boost;
      ctx.beginPath();
      for (let row = 0, y = 0; y < h + r; row++, y += dy) {
        for (let x = row % 2 ? dx / 2 : 0; x < w + dx; x += dx) {
          // Trois côtés par hexagone suffisent : les voisins dessinent les trois autres.
          ctx.moveTo(x - dx / 2, y + r / 2);
          ctx.lineTo(x - dx / 2, y - r / 2);
          ctx.lineTo(x, y - r);
          ctx.lineTo(x + dx / 2, y - r / 2);
        }
      }
      ctx.stroke();
      break;
    }
    case 'music':
      for (let top = 110; top < h - 90; top += 130) {
        for (let i = 0; i < 5; i++) rule(50, top + i * 14, w - 50, top + i * 14, major, 1);
        rule(50, top, 50, top + 56, major, 1.4);
        rule(w - 50, top, w - 50, top + 56, major, 1.4);
      }
      break;
    case 'storyboard': {
      const cw = (w - 100) / 2, n = Math.max(1, Math.round((h - 60) / 430)), ch = (h - 60) / n;
      for (let row = 0; row < n; row++) {
        for (let col = 0; col < 2; col++) {
          const x = 40 + col * (cw + 20), y = 30 + row * ch;
          box(x, y, cw, cw * 0.62, major, 1.5, 8);
          lines(x, x + cw, y + cw * 0.62 + 38, y + ch - 8, 34);
        }
      }
      break;
    }
    case 'mindmap': {
      ctx.fillStyle = dark ? 'rgba(255,255,255,0.2)' : 'rgba(60,70,110,0.22)';
      for (let x = 40; x < w; x += 40) for (let y = 40; y < h; y += 40) ctx.fillRect(x - boost, y - boost, 2 * boost, 2 * boost);
      ctx.fillStyle = PAPER_COLORS.find((c) => c.id === page.paperColor)?.fill ?? '#fff';
      ctx.beginPath();
      ctx.ellipse(w / 2, h / 2, 170, 80, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = major;
      ctx.lineWidth = 2.5 * boost;
      ctx.stroke();
      text('Idée centrale', w / 2, h / 2 + 7, 22, 'center');
      break;
    }
    default:
      break;
  }
}
