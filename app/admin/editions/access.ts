import 'server-only';
import { forbidden } from 'next/navigation';
import { requireStaff } from '@/lib/auth';
import { EDITION_MANAGE_ROLES } from '@/lib/auth/permissions';

/**
 * Page-level access check for the „Специални кутии“ pages. `requireStaff` lets a
 * staff member without any role through when it is given a role list, so the
 * role is checked again here.
 */
export async function requireEditionAccess() {
  const session = await requireStaff([...EDITION_MANAGE_ROLES]);

  const role = session.profile.staff_role;
  if (!role || !EDITION_MANAGE_ROLES.has(role)) forbidden();

  return session;
}
