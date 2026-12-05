import { requireStaff } from '@/lib/auth';
import { ORDER_VIEW_ROLES } from '@/lib/auth/permissions';
import { getUnreviewedOrderChangeCounts } from '@/lib/data/order-changes';
import AdminSidebar from './AdminSidebar';

/**
 * Admin layout with sidebar.
 * 
 * NOTE: requireStaff() here is a CONVENIENCE check for the layout shell only.
 * Each page MUST also call requireStaff() with specific roles - layouts don't
 * re-render on client navigation, so this check alone is insufficient.
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await requireStaff();
  const role = session.profile.staff_role!;
  const orderChangeCounts = ORDER_VIEW_ROLES.has(role) ? await getUnreviewedOrderChangeCounts() : null;

  return (
    <div className="min-h-screen flex">
      <AdminSidebar
        userName={`${session.profile.first_name} ${session.profile.last_name}`}
        userRole={role}
        orderChangeCounts={orderChangeCounts}
      />
      <main className="flex-1 bg-gray-50">
        <div className="p-6 lg:p-8">
          {children}
        </div>
      </main>
    </div>
  );
}
