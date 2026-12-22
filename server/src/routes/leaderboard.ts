import { Hono } from 'hono';
import { requireAuth, type AppEnv } from '../auth/session.ts';
import { leaderboardData, type LeaderWindow } from '../leaderboard.ts';

export const board = new Hono<AppEnv>();
board.use('*', requireAuth);

/** Classement : fenêtre `all` (depuis le début, défaut), `week` (7 jours) ou `month` (30 jours). */
board.get('/leaderboard', (c) => {
  const raw = c.req.query('window');
  const window: LeaderWindow = raw === 'week' || raw === 'month' ? raw : 'all';
  const user = c.get('user');
  return c.json(leaderboardData(window, user.id, Date.now(), user.role === 'admin'));
});
