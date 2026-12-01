import 'server-only';
import type { StaffRole } from '@/lib/supabase/types';

/**
 * Staff role hierarchy - higher index = more permission.
 * Used for "can user X manage user Y" checks.
 */
const ROLE_HIERARCHY: Record<StaffRole, number> = {
  analyst: 1,
  content: 1,
  support: 2,
  finance: 2,
  warehouse: 2,
  marketing: 3,
  manager: 4,
  admin: 5,
  super_admin: 6,
};

/**
 * Check if a role outranks another role.
 */
export function outranks(actor: StaffRole, target: StaffRole): boolean {
  return ROLE_HIERARCHY[actor] > ROLE_HIERARCHY[target];
}

/**
 * Check if a role has at least the given minimum level.
 */
export function hasMinimumRole(role: StaffRole, minimum: StaffRole): boolean {
  return ROLE_HIERARCHY[role] >= ROLE_HIERARCHY[minimum];
}

/**
 * Roles that can access the admin panel.
 */
export const ADMIN_PANEL_ROLES: ReadonlySet<StaffRole> = new Set([
  'super_admin',
  'admin',
  'manager',
  'marketing',
  'support',
  'finance',
  'content',
  'analyst',
  'warehouse',
]);

/**
 * Roles that can manage other staff members.
 */
export const STAFF_MANAGEMENT_ROLES: ReadonlySet<StaffRole> = new Set([
  'super_admin',
  'admin',
]);

/**
 * Roles that can view orders.
 */
export const ORDER_VIEW_ROLES: ReadonlySet<StaffRole> = new Set([
  'super_admin',
  'admin',
  'manager',
  'support',
  'warehouse',
]);

/**
 * Roles that can edit order pricing / apply promo codes.
 * Intentionally more restrictive than ORDER_VIEW_ROLES -
 * support and warehouse can view but not modify pricing.
 */
export const ORDER_EDIT_ROLES: ReadonlySet<StaffRole> = new Set([
  'super_admin',
  'admin',
  'manager',
]);

/** Roles that can view inventory (stock, products, movement history). */
export const INVENTORY_VIEW_ROLES: ReadonlySet<StaffRole> = new Set([
  'super_admin',
  'admin',
  'manager',
  'support',
  'warehouse',
]);

/** Roles that can manage products/photos, change stock and assign box contents. */
export const INVENTORY_MANAGE_ROLES: ReadonlySet<StaffRole> = new Set([
  'super_admin',
  'admin',
  'manager',
  'warehouse',
]);

/** Roles that can manage editions ("Специални кутии"). */
export const EDITION_MANAGE_ROLES: ReadonlySet<StaffRole> = new Set([
  'super_admin',
  'admin',
  'manager',
]);

/**
 * Roles that can view the customer listing page.
 * Mirrors ORDER_VIEW_ROLES - separate constant allows future divergence.
 */
export const CUSTOMER_VIEW_ROLES: ReadonlySet<StaffRole> = new Set([
  'super_admin',
  'admin',
  'manager',
  'support',
  'warehouse',
]);
