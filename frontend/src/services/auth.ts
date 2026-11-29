import { api } from '@/lib/api';
import type { User } from '@/types';

export interface LoginInput {
  email: string;
  password: string;
}
export interface RegisterInput {
  name: string;
  email: string;
  password: string;
  inviteCode?: string;
}

export const authService = {
  me: () => api.get<User>('/auth/me').then((r) => r.data),
  login: (input: LoginInput) => api.post<User>('/auth/login', input).then((r) => r.data),
  register: (input: RegisterInput) => api.post<User>('/auth/register', input).then((r) => r.data),
  logout: () => api.post('/auth/logout').then(() => undefined),
};
