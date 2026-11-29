import { api } from '@/lib/api';
import type { AuditEntry, PlatformConfig, Role, ServiceHealth, User } from '@/types';

export const adminService = {
  users: () => api.get<User[]>('/admin/users').then((r) => r.data),
  updateUser: (id: string, patch: { role?: Role; active?: boolean }) =>
    api.patch<User>(`/admin/users/${id}`, patch).then((r) => r.data),
  config: () => api.get<PlatformConfig>('/admin/config').then((r) => r.data),
  saveConfig: (config: PlatformConfig, reason?: string) =>
    api.put<PlatformConfig>('/admin/config', { config, reason }).then((r) => r.data),
  health: () => api.get<ServiceHealth[]>('/admin/health').then((r) => r.data),
  logs: (level?: AuditEntry['level']) =>
    api.get<AuditEntry[]>('/audit', { params: { level, category: 'system' } }).then((r) => r.data),
};
