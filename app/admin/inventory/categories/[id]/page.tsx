import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import CategoryForm from '@/components/admin/inventory/CategoryForm';
import { UUID_REGEX } from '@/components/admin/inventory/shared';
import { getInventoryCategory, listCategoryProperties } from '@/lib/data/inventory';
import { requireInventoryAccess } from '../../access';

export const metadata: Metadata = {
  title: 'Категория | Склад | FitFlow',
};

interface EditInventoryCategoryPageProps {
  params: Promise<{ id: string }>;
}

export default async function EditInventoryCategoryPage({ params }: EditInventoryCategoryPageProps) {
  await requireInventoryAccess('manage');

  const { id } = await params;
  if (!UUID_REGEX.test(id)) notFound();

  const [category, properties] = await Promise.all([getInventoryCategory(id), listCategoryProperties(id)]);
  if (!category) notFound();

  return (
    <div>
      <div className="flex items-center gap-3 mb-6">
        <Link href={`/admin/inventory?category=${category.id}`} className="text-sm text-gray-500 hover:text-gray-700">
          ← Склад
        </Link>
        <span className="text-gray-300">/</span>
        <h1 className="text-2xl font-bold text-[var(--color-brand-navy)]">Категория „{category.name}“</h1>
      </div>

      <div className="bg-white rounded-xl shadow-sm p-6">
        <CategoryForm category={category} properties={properties} />
      </div>
    </div>
  );
}
