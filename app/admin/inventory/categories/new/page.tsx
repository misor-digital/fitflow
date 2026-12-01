import Link from 'next/link';
import type { Metadata } from 'next';
import CategoryForm from '@/components/admin/inventory/CategoryForm';
import { requireInventoryAccess } from '../../access';

export const metadata: Metadata = {
  title: 'Нова категория | Склад | FitFlow',
};

export default async function NewInventoryCategoryPage() {
  await requireInventoryAccess('manage');

  return (
    <div>
      <div className="flex items-center gap-3 mb-6">
        <Link href="/admin/inventory" className="text-sm text-gray-500 hover:text-gray-700">
          ← Склад
        </Link>
        <span className="text-gray-300">/</span>
        <h1 className="text-2xl font-bold text-[var(--color-brand-navy)]">Нова категория</h1>
      </div>

      <div className="bg-white rounded-xl shadow-sm p-6">
        <CategoryForm />
      </div>
    </div>
  );
}
