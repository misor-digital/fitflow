import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import ProductForm from '@/components/admin/inventory/ProductForm';
import { UUID_REGEX } from '@/components/admin/inventory/shared';
import { getInventoryCategory, listCategoryProperties } from '@/lib/data/inventory';
import { requireInventoryAccess } from '../../access';

export const metadata: Metadata = {
  title: 'Нов продукт | Склад | FitFlow',
};

interface NewInventoryProductPageProps {
  searchParams: Promise<{ categoryId?: string }>;
}

export default async function NewInventoryProductPage({ searchParams }: NewInventoryProductPageProps) {
  await requireInventoryAccess('manage');

  const { categoryId } = await searchParams;
  if (!categoryId || !UUID_REGEX.test(categoryId)) notFound();

  const [category, properties] = await Promise.all([
    getInventoryCategory(categoryId),
    listCategoryProperties(categoryId),
  ]);
  if (!category) notFound();

  return (
    <div>
      <div className="flex items-center gap-3 mb-6">
        <Link href={`/admin/inventory?category=${category.id}`} className="text-sm text-gray-500 hover:text-gray-700">
          ← Склад
        </Link>
        <span className="text-gray-300">/</span>
        <h1 className="text-2xl font-bold text-[var(--color-brand-navy)]">Нов продукт</h1>
      </div>

      <div className="bg-white rounded-xl shadow-sm p-6">
        <ProductForm
          category={{ id: category.id, name: category.name, is_sized: category.is_sized }}
          propertyDefinitions={properties.filter((p) => p.applies_to === 'product')}
        />
      </div>
    </div>
  );
}
