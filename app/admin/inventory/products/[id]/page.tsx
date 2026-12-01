import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import ProductForm from '@/components/admin/inventory/ProductForm';
import VariantsPanel from '@/components/admin/inventory/VariantsPanel';
import { GARMENT_PART_LABELS, UUID_REGEX } from '@/components/admin/inventory/shared';
import { getOptions } from '@/lib/data/catalog';
import {
  getInventoryCategory,
  getInventoryProduct,
  listCategoryProperties,
  listVariantMovements,
} from '@/lib/data/inventory';
import { requireInventoryAccess } from '../../access';

export const metadata: Metadata = {
  title: 'Продукт | Склад | FitFlow',
};

interface InventoryProductPageProps {
  params: Promise<{ id: string }>;
}

export default async function InventoryProductPage({ params }: InventoryProductPageProps) {
  const { canManage } = await requireInventoryAccess('view');

  const { id } = await params;
  if (!UUID_REGEX.test(id)) notFound();

  const product = await getInventoryProduct(id);
  if (!product) notFound();

  const [category, properties, sizes, histories] = await Promise.all([
    getInventoryCategory(product.category_id),
    listCategoryProperties(product.category_id),
    getOptions('sizes'),
    Promise.all(product.variants.map((variant) => listVariantMovements(variant.id, { limit: 50 }))),
  ]);
  if (!category) notFound();

  const productProperties = properties.filter((p) => p.applies_to === 'product');
  const variantProperties = properties.filter((p) => p.applies_to === 'variant');

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Link href={`/admin/inventory?category=${category.id}`} className="text-sm text-gray-500 hover:text-gray-700">
          ← Склад
        </Link>
        <span className="text-gray-300">/</span>
        <h1 className="text-2xl font-bold text-[var(--color-brand-navy)]">{product.name}</h1>
      </div>

      <div className="bg-white rounded-xl shadow-sm p-6">
        {canManage ? (
          <ProductForm
            category={{ id: category.id, name: category.name, is_sized: category.is_sized }}
            propertyDefinitions={productProperties}
            product={product}
          />
        ) : (
          <dl className="grid max-w-xl grid-cols-[10rem_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-gray-500">Категория</dt>
            <dd>{category.name}</dd>
            <dt className="text-gray-500">Описание</dt>
            <dd>{product.description || '—'}</dd>
            <dt className="text-gray-500">Веган</dt>
            <dd>{product.is_vegan ? 'Да' : 'Не'}</dd>
            {category.is_sized && (
              <>
                <dt className="text-gray-500">Горна или долна част</dt>
                <dd>{product.garment_part ? GARMENT_PART_LABELS[product.garment_part] : '—'}</dd>
              </>
            )}
            {productProperties.map((property) => (
              <div key={property.id} className="contents">
                <dt className="text-gray-500">{property.label}</dt>
                <dd>{product.properties[property.id] || '—'}</dd>
              </div>
            ))}
            <dt className="text-gray-500">Статус</dt>
            <dd>{product.is_active ? 'Активен' : 'Неактивен'}</dd>
            <dt className="text-gray-500">Снимка</dt>
            <dd>
              {product.image_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={product.image_url} alt={product.name} className="h-24 w-24 rounded-lg object-cover" />
              ) : (
                '—'
              )}
            </dd>
          </dl>
        )}
      </div>

      <VariantsPanel
        productId={product.id}
        isSized={category.is_sized}
        sizes={sizes.map((s) => ({ id: s.id, label: s.label }))}
        propertyDefinitions={variantProperties}
        variants={product.variants.map((variant, index) => ({ variant, movements: histories[index] }))}
        canManage={canManage}
      />
    </div>
  );
}
