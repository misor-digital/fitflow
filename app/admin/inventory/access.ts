import 'server-only';
import { forbidden } from 'next/navigation';
import { requireStaff } from '@/lib/auth';
import { INVENTORY_MANAGE_ROLES, INVENTORY_VIEW_ROLES } from '@/lib/auth/permissions';

/**
 * Page-level access check for the „Склад“ pages. `requireStaff` lets a staff
 * member without any role through when it is given a role list, so the role is
 * checked again here.
 */
export async function requireInventoryAccess(kind: 'view' | 'manage') {
  const session = await requireStaff([...(kind === 'manage' ? INVENTORY_MANAGE_ROLES : INVENTORY_VIEW_ROLES)]);

  const role = session.profile.staff_role;
  const allowed = kind === 'manage' ? INVENTORY_MANAGE_ROLES : INVENTORY_VIEW_ROLES;
  if (!role || !allowed.has(role)) forbidden();

  return { session, canManage: INVENTORY_MANAGE_ROLES.has(role) };
}
