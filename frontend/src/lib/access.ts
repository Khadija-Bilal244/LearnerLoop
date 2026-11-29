import type { Role } from '@/types';

/**
 * Who can do what in the UI. The backend enforces the same rules; this map only decides
 * which routes and controls are shown, so it must never be the sole protection.
 */
export const ACCESS = {
  /** Practice-based class view across all learners. */
  classInsights: ['teacher', 'researcher', 'admin'],
  /** Content tab: curriculum and everyday practice for all six topics. Teachers only. */
  content: ['teacher'],
  /** Study content tab: the study topic's own bank, pre/post-tests and skill map. Researchers only. */
  studyContent: ['researcher'],
  /** Participants, sessions, decisions, models, exports. */
  study: ['researcher'],
  /** Read-only study results. */
  studyOverview: ['researcher', 'admin'],
  audit: ['researcher', 'admin'],
  /** Users, configuration, health, model registry, logs. */
  platform: ['admin'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof ACCESS;

export const can = (role: Role | undefined, perm: Permission) =>
  !!role && (ACCESS[perm] as readonly Role[]).includes(role);

export const homeFor = (role: Role) =>
  ({ student: '/learn', teacher: '/teach', researcher: '/research', admin: '/admin' })[role];

export const ROLE_LABEL: Record<Role, string> = {
  student: 'Student',
  teacher: 'Teacher',
  researcher: 'Researcher',
  admin: 'Administrator',
};
