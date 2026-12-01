import Link from 'next/link';
import type { Metadata } from 'next';
import { listInventoryCategories, listInventoryProducts } from '@/lib/data/inventory';
import {
  GARMENT_PART_LABELS,
  PRIMARY_BUTTON_CLASS,
  SECONDARY_BUTTON_CLASS,
} from '@/components/admin/inventory/shared';
import { requireInventoryAccess } from './access';

export const metadata: Metadata = {
  title: 'Склад | Администрация | FitFlow',
};

interface InventoryPageProps {
  searchParams: Promise<{ category?: string }>;
}

export default async function InventoryPage({ searchParams }: InventoryPageProps) {
  const { canManage } = await requireInventoryAccess('view');

  const params = await searchParams;
  const categories = await listInventoryCategories({ includeInactive: true });
  const selected = categories.find((c) => c.id === params.category) ?? categories[0] ?? null;
  const products = selected
    ? await listInventoryProducts({ categoryId: selected.id, includeInactive: true })
    : [];

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-[var(--color-brand-navy)]">Склад</h1>
      </div>

      {/* Categories */}
      <div className="flex flex-wrap items-center gap-2 mb-6">
        {categories.map((category) => {
          const isSelected = category.id === selected?.id;
          return (
            <Link
              key={category.id}
              href={`/admin/inventory?category=${category.id}`}
              className={`px-3 py-1.5 text-sm rounded-full border transition-colors ${
                isSelected
                  ? 'bg-[var(--color-brand-navy)] text-white border-[var(--color-brand-navy)]'
                  : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
              } ${category.is_active ? '' : 'opacity-60'}`}
            >
              {category.name}
              {!category.is_active && ' (неактивна)'}
            </Link>
          );
        })}
        {canManage && (
          <Link href="/admin/inventory/categories/new" className={SECONDARY_BUTTON_CLASS}>
            + Нова категория
          </Link>
        )}
      </div>

      {!selected ? (
        <div className="bg-white rounded-xl shadow-sm p-12 text-center text-gray-500">
          Все още няма категории.
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h2 className="text-lg font-semibold text-[var(--color-brand-navy)]">
              {selected.name}
              {selected.is_sized && (
                <span className="ml-2 text-xs font-medium text-gray-500">(с размери)</span>
              )}
            </h2>
            <div className="flex items-center gap-3">
              <Link
                href={`/admin/inventory/categories/${selected.id}`}
                className="text-sm text-[var(--color-brand-orange)] hover:underline"
              >
                {canManage ? 'Редактирай категорията' : 'Преглед на категорията'}
              </Link>
              {canManage && (
                <Link
                  href={`/admin/inventory/products/new?categoryId=${selected.id}`}
                  className={PRIMARY_BUTTON_CLASS}
                >
                  + Нов продукт
                </Link>
              )}
            </div>
          </div>

          {products.length === 0 ? (
            <div className="bg-white rounded-xl shadow-sm p-12 text-center text-gray-500">
              Все още няма продукти в тази категория.
            </div>
          ) : (
            <div className="bg-white rounded-xl shadow-sm overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-gray-100">
                      <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 uppercase w-20">Снимка</th>
                      <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 uppercase">Продукт</th>
                      <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 uppercase">Варианти</th>
                      <th className="text-left px-4 py-3 text-xs font-medium text-gray-500 uppercase">Наличност</th>
                      <th className="text-center px-4 py-3 text-xs font-medium text-gray-500 uppercase">Статус</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50">
                    {products.map((product) => (
                      <tr key={product.id} className="align-top hover:bg-gray-50/50">
                        <td className="px-4 py-3">
                          {product.image_url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={product.image_url}
                              alt={product.name}
                              className="h-12 w-12 rounded-lg border border-gray-200 object-cover"
                            />
                          ) : (
                            <div className="h-12 w-12 rounded-lg bg-gray-100" />
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <Link
                            href={`/admin/inventory/products/${product.id}`}
                            className="font-medium text-[var(--color-brand-navy)] hover:underline"
                          >
                            {product.name}
                          </Link>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {product.is_vegan && (
                              <span className="inline-block px-2 py-0.5 text-xs font-medium rounded-full bg-green-100 text-green-700">
                                веган
                              </span>
                            )}
                            {selected.is_sized && product.garment_part && (
                              <span className="inline-block px-2 py-0.5 text-xs font-medium rounded-full bg-blue-100 text-blue-700">
                                {GARMENT_PART_LABELS[product.garment_part]}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-sm text-gray-700">
                          {product.variants.length === 0 ? (
                            <span className="text-gray-400">Няма варианти</span>
                          ) : (
                            <ul className="space-y-1">
                              {product.variants.map((variant) => (
                                <li
                                  key={variant.id}
                                  className={`flex items-center gap-2 ${variant.is_active ? '' : 'text-gray-400'}`}
                                >
                                  {variant.colour_hex && (
                                    <span
                                      className="inline-block h-3.5 w-3.5 rounded-full border border-gray-300"
                                      style={{ backgroundColor: variant.colour_hex }}
                                    />
                                  )}
                                  <span>{variant.label || '—'}</span>
                                  {variant.size && <span className="text-gray-500">{variant.size}</span>}
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                        <td className="px-4 py-3 text-sm">
                          <ul className="space-y-1">
                            {product.variants.map((variant) => (
                              <li
                                key={variant.id}
                                className={variant.quantity === 0 ? 'text-red-600 font-medium' : 'text-gray-700'}
                              >
                                {variant.quantity}
                              </li>
                            ))}
                          </ul>
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span
                            className={`inline-block px-2.5 py-0.5 text-xs font-medium rounded-full ${
                              product.is_active ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'
                            }`}
                          >
                            {product.is_active ? 'Активен' : 'Неактивен'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
