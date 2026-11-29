import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { homeFor, useAuth } from '@/context/AuthContext';
import { PageLoader } from '@/components/ui';
import type { Role } from '@/types';

export function RequireRole({ roles }: { roles: readonly Role[] }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <PageLoader label="Checking your session" />;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  if (!roles.includes(user.role)) return <Navigate to={homeFor(user.role)} replace />;
  return <Outlet />;
}

export function GuestOnly() {
  const { user, loading } = useAuth();
  if (loading) return <PageLoader />;
  if (user) return <Navigate to={homeFor(user.role)} replace />;
  return <Outlet />;
}
