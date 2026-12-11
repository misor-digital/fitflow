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
  const { canManage } = await requireInventoryAccess('view');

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
        {canManage ? (
          <CategoryForm category={category} properties={properties} />
        ) : (
          <div className="space-y-6">
            <dl className="grid max-w-xl grid-cols-[10rem_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-gray-500">Име</dt>
              <dd>{category.name}</dd>
              <dt className="text-gray-500">Облекло (има размери)</dt>
              <dd>{category.is_sized ? 'Да' : 'Не'}</dd>
              <dt className="text-gray-500">Подредба</dt>
              <dd>{category.sort_order}</dd>
              <dt className="text-gray-500">Статус</dt>
              <dd>{category.is_active ? 'Активна' : 'Неактивна'}</dd>
            </dl>

            <section className="max-w-xl border-t border-gray-100 pt-6">
              <h2 className="text-lg font-semibold text-[var(--color-brand-navy)] mb-3">
                Допълнителни характеристики
              </h2>
              {properties.length === 0 ? (
                <p className="text-sm text-gray-500">Категорията няма допълнителни характеристики.</p>
              ) : (
                <ul className="divide-y divide-gray-100 rounded-lg border border-gray-100 text-sm">
                  {properties.map((property) => (
                    <li key={property.id} className="flex items-center justify-between p-3">
                      <span>{property.label}</span>
                      <span className="text-xs text-gray-500">
                        Отнася се за: {property.applies_to === 'product' ? 'Продукт' : 'Вариант'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
