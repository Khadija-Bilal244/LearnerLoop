import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { adminService } from '@/services/admin';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import {
  Badge,
  Button,
  ErrorState,
  Input,
  Modal,
  PageHeader,
  PageLoader,
  Panel,
  Select,
} from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { formatDate, formatRelative } from '@/lib/format';
import { ROLE_LABEL } from '@/lib/access';
import type { Role, User } from '@/types';

const ROLES: Role[] = ['student', 'teacher', 'researcher', 'admin'];
const ROLE_NOTE: Partial<Record<Role, string>> = {
  teacher:
    'Teachers see class insights and manage practice content. They cannot see study data or change settings.',
  researcher: 'Researchers can see and export study data and edit pre-test and post-test items.',
  admin: 'Administrators can change roles, configuration and model status.',
};

export default function UsersPage() {
  const { user: me } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['admin', 'users'], queryFn: adminService.users });
  const [search, setSearch] = useState('');
  const [role, setRole] = useState<'' | Role>('');
  const [confirm, setConfirm] = useState<{
    user: User;
    patch: { role?: Role; active?: boolean };
  } | null>(null);

  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: { role?: Role; active?: boolean } }) =>
      adminService.updateUser(id, patch),
    onSuccess: (u) => {
      qc.setQueryData<User[]>(['admin', 'users'], (xs) => xs?.map((x) => (x.id === u.id ? u : x)));
      toast(`${u.name} updated.`);
      setConfirm(null);
    },
    onError: (e) => toast(errorMessage(e), 'error'),
  });

  const rows = useMemo(
    () =>
      (q.data ?? []).filter(
        (u) =>
          (!role || u.role === role) &&
          (!search ||
            `${u.name} ${u.email} ${u.participantId ?? ''}`
              .toLowerCase()
              .includes(search.toLowerCase())),
      ),
    [q.data, role, search],
  );

  if (q.isLoading) return <PageLoader />;
  if (q.error) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Users and roles"
        description="Role changes and deactivations are logged. You can't remove your own admin access."
      />
      <Panel bodyClassName="p-0">
        <div className="flex flex-wrap gap-3 border-b border-rule p-4">
          <div className="relative min-w-[220px] flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden
            />
            <Input
              aria-label="Search users"
              className="pl-9"
              placeholder="Search name, email or participant ID"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Select
            aria-label="Role"
            className="w-auto"
            value={role}
            onChange={(e) => setRole(e.target.value as Role | '')}
          >
            <option value="">All roles</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </Select>
        </div>
        <div className="overflow-x-auto">
          <table className="table-base">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
                <th>Joined</th>
                <th>Last sign-in</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id}>
                  <td className="font-bold">
                    {u.name}
                    {u.participantId && (
                      <div className="text-xs font-normal text-ink-muted">{u.participantId}</div>
                    )}
                  </td>
                  <td>{u.email}</td>
                  <td>
                    <Select
                      aria-label={`Role for ${u.name}`}
                      className="h-8 w-auto py-0 text-sm"
                      value={u.role}
                      disabled={u.id === me?.id}
                      onChange={(e) =>
                        setConfirm({ user: u, patch: { role: e.target.value as Role } })
                      }
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABEL[r]}
                        </option>
                      ))}
                    </Select>
                  </td>
                  <td>
                    <Badge tone={u.active ? 'high' : 'neutral'}>
                      {u.active ? 'Active' : 'Deactivated'}
                    </Badge>
                  </td>
                  <td className="whitespace-nowrap">{formatDate(u.createdAt)}</td>
                  <td className="whitespace-nowrap">
                    {u.lastLoginAt ? formatRelative(u.lastLoginAt) : 'Never'}
                  </td>
                  <td className="text-right">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={u.id === me?.id}
                      onClick={() => setConfirm({ user: u, patch: { active: !u.active } })}
                    >
                      {u.active ? 'Deactivate' : 'Reactivate'}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      {confirm && (
        <Modal
          open
          onClose={() => setConfirm(null)}
          title={
            confirm.patch.role
              ? `Make ${confirm.user.name} ${ROLE_LABEL[confirm.patch.role].toLowerCase()}?`
              : confirm.patch.active
                ? `Reactivate ${confirm.user.name}?`
                : `Deactivate ${confirm.user.name}?`
          }
          description={
            confirm.patch.role
              ? ROLE_NOTE[confirm.patch.role]
              : confirm.patch.active === false
                ? "They won't be able to sign in. Their research records are kept."
                : undefined
          }
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirm(null)}>
                Cancel
              </Button>
              <Button
                variant={confirm.patch.active === false ? 'danger' : 'primary'}
                loading={update.isPending}
                onClick={() => update.mutate({ id: confirm.user.id, patch: confirm.patch })}
              >
                {confirm.patch.role
                  ? 'Change role'
                  : confirm.patch.active
                    ? 'Reactivate'
                    : 'Deactivate'}
              </Button>
            </>
          }
        />
      )}
    </div>
  );
}
