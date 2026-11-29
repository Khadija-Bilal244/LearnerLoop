import { useEffect, useState, type ComponentType } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  BookOpenCheck,
  Boxes,
  ClipboardList,
  Cpu,
  Download,
  GitBranch,
  GraduationCap,
  LineChart,
  LogOut,
  Menu,
  ScrollText,
  Settings2,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { Logo } from './Logo';
import { DemoBanner } from './DemoBanner';
import { cx } from '@/lib/format';
import type { Role } from '@/types';

interface NavItem {
  to: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  end?: boolean;
}

const NAV: Record<Role, { heading?: string; items: NavItem[] }[]> = {
  student: [
    {
      items: [
        { to: '/learn', label: 'Home', icon: BookOpenCheck, end: true },
        { to: '/learn/progress', label: 'Progress', icon: LineChart },
        { to: '/learn/privacy', label: 'Privacy and settings', icon: ShieldCheck },
      ],
    },
  ],
  teacher: [
    {
      heading: 'Teaching',
      items: [
        { to: '/teach', label: 'Class insights', icon: GraduationCap, end: true },
        { to: '/teach/content', label: 'Content', icon: Boxes },
      ],
    },
  ],
  researcher: [
    {
      heading: 'Teaching',
      items: [{ to: '/teach', label: 'Class insights', icon: GraduationCap, end: true }],
    },
    {
      heading: 'Study',
      items: [
        { to: '/research', label: 'Results overview', icon: BarChart3, end: true },
        { to: '/research/participants', label: 'Participants', icon: Users },
        { to: '/research/sessions', label: 'Sessions', icon: Activity },
        { to: '/research/decisions', label: 'Adaptive decisions', icon: GitBranch },
      ],
    },
    {
      heading: 'Materials',
      items: [
        { to: '/research/content', label: 'Study content', icon: Boxes },
        { to: '/research/models', label: 'Models', icon: Cpu },
      ],
    },
    {
      heading: 'Records',
      items: [
        { to: '/research/export', label: 'Export data', icon: Download },
        { to: '/research/audit', label: 'Audit log', icon: ScrollText },
      ],
    },
  ],
  admin: [
    {
      heading: 'Platform',
      items: [
        { to: '/admin', label: 'Users and roles', icon: Users, end: true },
        { to: '/admin/config', label: 'Configuration', icon: Settings2 },
        { to: '/admin/health', label: 'Service health', icon: Activity },
        { to: '/admin/models', label: 'Model registry', icon: Cpu },
        { to: '/admin/logs', label: 'System logs', icon: ClipboardList },
      ],
    },
    {
      heading: 'Research',
      items: [
        { to: '/teach', label: 'Class insights', icon: GraduationCap, end: true },
        { to: '/research', label: 'Results overview', icon: BarChart3, end: true },
        { to: '/research/audit', label: 'Audit log', icon: ScrollText },
      ],
    },
  ],
};

import { ROLE_LABEL } from '@/lib/access';

export function AppShell() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [loc.pathname]);
  if (!user) return null;

  const sidebar = (
    <nav aria-label="Main" className="flex h-full flex-col">
      <div className="px-5 py-5">
        <Logo />
      </div>
      <div className="flex-1 space-y-6 overflow-y-auto px-3 pb-4">
        {NAV[user.role].map((group, gi) => (
          <div key={gi}>
            {group.heading && (
              <div className="px-3 pb-1.5 text-xs font-bold text-ink-muted">{group.heading}</div>
            )}
            <ul className="space-y-0.5">
              {group.items.map((it) => (
                <li key={it.to}>
                  <NavLink
                    to={it.to}
                    end={it.end}
                    className={({ isActive }) =>
                      cx(
                        'flex items-center gap-3 rounded-md px-3 py-2 text-[15px] transition-colors',
                        isActive
                          ? 'bg-pen-light font-bold text-pen-dark'
                          : 'text-ink-soft hover:bg-ink/5 hover:text-ink',
                      )
                    }
                  >
                    <it.icon className="h-[18px] w-[18px] shrink-0" />
                    {it.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-rule p-3">
        <div className="flex items-center gap-3 rounded-md px-2 py-2">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-marker font-display font-bold text-ink">
            {user.name.slice(0, 1)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-bold">{user.name}</div>
            <div className="truncate text-xs text-ink-muted">
              {ROLE_LABEL[user.role]}
              {user.participantId ? `, ${user.participantId}` : ''}
            </div>
          </div>
          <button
            onClick={async () => {
              await logout();
              nav('/login');
            }}
            className="rounded p-2 text-ink-muted hover:bg-ink/5 hover:text-ink"
            aria-label="Sign out"
            title="Sign out"
          >
            <LogOut className="h-[18px] w-[18px]" />
          </button>
        </div>
      </div>
    </nav>
  );

  return (
    <div className="flex min-h-screen flex-col">
      <DemoBanner />
      <div className="flex flex-1">
        <div className="hidden w-64 shrink-0 border-r border-rule bg-sheet lg:block">
          <aside className="sticky top-0 h-screen">{sidebar}</aside>
        </div>

        {open && (
          <div className="fixed inset-0 z-40 lg:hidden">
            <div className="absolute inset-0 bg-ink/40" onClick={() => setOpen(false)} />
            <aside className="absolute inset-y-0 left-0 w-72 bg-sheet shadow-lift">
              <button
                className="absolute right-3 top-5 rounded p-1"
                onClick={() => setOpen(false)}
                aria-label="Close menu"
              >
                <X className="h-5 w-5" />
              </button>
              {sidebar}
            </aside>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center gap-3 border-b border-rule bg-sheet px-4 py-3 lg:hidden">
            <button
              onClick={() => setOpen(true)}
              className="rounded p-1.5 hover:bg-ink/5"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <Logo />
          </header>
          <main
            id="main"
            className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-6 sm:px-6 lg:px-10 lg:py-10"
          >
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}
