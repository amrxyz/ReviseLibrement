import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  api, type AdminUser, type ChapterFull, type ErrorRow, type ExamRow, type Express, type LabInfo, type Leaderboard, type LeaderWindow, type News, Overview, type PaperAttempt, type PaperFull, type PaperSummary, type PathResponse, type Plan,
  type PlanningWeek, type Projection, type SpaceResponse, type SubjectDetail, type SubjectSummary,
  type UmlNotionFull, type UmlPatternFull, type UmlPatternSummary
} from './api';

export const useSubjects = () =>
  useQuery({ queryKey: ['subjects'], queryFn: async () => (await api.get<{ subjects: SubjectSummary[] }>('/subjects')).subjects });

export const useSubject = (id: string | undefined) =>
  useQuery({ queryKey: ['subject', id], enabled: !!id, queryFn: () => api.get<SubjectDetail>(`/subjects/${id}`) });

export const useSubjectPath = (id: string | undefined) =>
  useQuery({ queryKey: ['path', id], enabled: !!id, queryFn: () => api.get<PathResponse>(`/subjects/${id}/path`), staleTime: 0 });

export const useSubjectSpace = (id: string | undefined) =>
  useQuery({ queryKey: ['space', id], enabled: !!id, queryFn: () => api.get<SpaceResponse>(`/subjects/${id}/space`), staleTime: 0 });

export const useChapter = (id: string | undefined) =>
  useQuery({ queryKey: ['chapter', id], enabled: !!id, queryFn: () => api.get<ChapterFull>(`/chapters/${id}`) });

/** Le catalogue des labos : il ne change qu'avec le contenu, on le garde longtemps. */
export const useUmlSpace = (subjectId: string | undefined) =>
  useQuery({ queryKey: ['uml', subjectId], enabled: !!subjectId, staleTime: 10 * 60_000, queryFn: () => api.get<{ patterns: UmlPatternSummary[]; notions: UmlNotionFull[] }>(`/subjects/${subjectId}/uml`) });
export const useUmlPattern = (id: string | undefined) =>
  useQuery({ queryKey: ['uml-pattern', id], enabled: !!id, staleTime: 10 * 60_000, queryFn: () => api.get<{ pattern: UmlPatternFull; chapterTitle: string; family: { id: string; name: string }[] }>(`/uml/patterns/${id}`) });
export const useLabs = () =>
  useQuery({ queryKey: ['labs'], staleTime: 10 * 60_000, queryFn: async () => (await api.get<{ labs: LabInfo[] }>('/labs')).labs });

export const usePlan = () => useQuery({ queryKey: ['plan'], queryFn: () => api.get<Plan>('/plan') });
export const useProjection = () => useQuery({ queryKey: ['projection'], queryFn: () => api.get<Projection>('/projection') });
export const useOverview = () => useQuery({ queryKey: ['overview'], queryFn: () => api.get<Overview>('/overview') });
export const useNews = () => useQuery({ queryKey: ['news'], queryFn: () => api.get<News>('/news') });
export const useExpress = (subjectId: string | undefined) =>
  useQuery({ queryKey: ['express', subjectId], queryFn: () => api.get<Express>(`/express/${subjectId}`), enabled: !!subjectId });
export const useErrors = () =>
  useQuery({ queryKey: ['errors'], queryFn: async () => (await api.get<{ errors: ErrorRow[] }>('/errors')).errors });
export const useExams = () =>
  useQuery({ queryKey: ['exams'], queryFn: async () => (await api.get<{ exams: ExamRow[] }>('/exams')).exams });

/** Planning d'une semaine (lundi AAAA-MM-JJ) ; sans argument, la semaine en cours. */
export const usePlanning = (week?: string) =>
  useQuery({ queryKey: ['planning', week ?? 'now'], queryFn: () => api.get<PlanningWeek>(`/planning${week ? `?week=${week}` : ''}`) });

/** Sujets d'examen blanc rédigés (avec corrigé et barème). */
export const usePapers = () =>
  useQuery({ queryKey: ['papers'], queryFn: async () => (await api.get<{ papers: PaperSummary[] }>('/papers')).papers });
export const usePaper = (id: string | undefined) =>
  useQuery({ queryKey: ['paper', id], enabled: !!id, queryFn: () => api.get<{ paper: PaperFull; history: PaperAttempt[] }>(`/papers/${id}`) });

/** Classement d'une fenêtre : on le rafraîchit souvent, la compétition se joue en direct. */
export const useLeaderboard = (window: LeaderWindow) =>
  useQuery({
    queryKey: ['leaderboard', window],
    queryFn: () => api.get<Leaderboard>(`/leaderboard?window=${window}`),
    staleTime: 30_000,
    refetchInterval: 60_000
  });

/** Comptes du site (administrateur). */
export const useAdminUsers = () =>
  useQuery({ queryKey: ['admin-users'], queryFn: async () => (await api.get<{ users: AdminUser[] }>('/admin/users')).users });

/** À appeler après une révision, une réponse ou une tentative : tout ce qui dépend de la progression est recalculé. */
export function useRefreshProgress() {
  const qc = useQueryClient();
  return useCallback(() => {
    for (const k of ['subjects', 'subject', 'chapter', 'plan', 'projection', 'overview', 'errors', 'leaderboard', 'planning', 'papers', 'path', 'space']) {
      void qc.invalidateQueries({ queryKey: [k] });
    }
  }, [qc]);
}
