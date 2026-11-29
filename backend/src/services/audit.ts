import { AuditModel } from '../models/index.js';
import type { AuditEntry, Role } from '../types/contract.js';
import { newId, nowIso } from '../lib/util.js';

export interface Actor {
  name: string;
  role: Role;
}

/** Append-only audit trail (report Section 6.6.4). Never throws into the request. */
export async function audit(
  actor: Actor | string,
  action: string,
  target: string,
  category: AuditEntry['category'],
  level: AuditEntry['level'] = 'info',
  detail?: string,
) {
  const a = typeof actor === 'string' ? { name: actor, role: 'admin' as Role } : actor;
  try {
    await AuditModel.create({
      id: newId('a'),
      at: nowIso(),
      actor: a.name,
      actorRole: a.role,
      action,
      target,
      category,
      level,
      detail,
    });
  } catch {
    /* auditing must not break the request */
  }
}
