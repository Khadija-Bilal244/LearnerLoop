import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { authService, type LoginInput, type RegisterInput } from '@/services/auth';
import { ApiError, setUnauthorizedHandler } from '@/lib/api';
import type { User } from '@/types';

interface AuthValue {
  user: User | null;
  loading: boolean;
  login: (i: LoginInput) => Promise<User>;
  register: (i: RegisterInput) => Promise<User>;
  logout: () => Promise<void>;
}
const Ctx = createContext<AuthValue | null>(null);

export { homeFor } from '@/lib/access';

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return await authService.me();
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 5 * 60_000,
    retry: false,
  });

  useEffect(() => {
    setUnauthorizedHandler(() => {
      qc.setQueryData(['me'], null);
    });
  }, [qc]);

  // Drop cached data from any previous account, keeping the live `me` observer attached.
  const clearUserData = useCallback(
    () => qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' }),
    [qc],
  );

  const login = useCallback(
    async (i: LoginInput) => {
      const u = await authService.login(i);
      clearUserData();
      qc.setQueryData(['me'], u);
      return u;
    },
    [qc, clearUserData],
  );
  const register = useCallback(
    async (i: RegisterInput) => {
      const u = await authService.register(i);
      clearUserData();
      qc.setQueryData(['me'], u);
      return u;
    },
    [qc, clearUserData],
  );
  const logout = useCallback(async () => {
    try {
      await authService.logout();
    } finally {
      clearUserData();
      qc.setQueryData(['me'], null);
    }
  }, [qc, clearUserData]);

  const value = useMemo(
    () => ({ user: me.data ?? null, loading: me.isLoading, login, register, logout }),
    [me.data, me.isLoading, login, register, logout],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth must be used inside AuthProvider');
  return c;
}
