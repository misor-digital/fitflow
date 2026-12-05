import Link from 'next/link';
import type { Metadata } from 'next';
import EditionForm from '@/components/admin/editions/EditionForm';
import { requireEditionAccess } from '../access';
import { loadEditionFormData } from '../form-data';

export const metadata: Metadata = {
  title: 'Нова специална кутия | Администрация | FitFlow',
};

export default async function NewEditionPage() {
  await requireEditionAccess();
  const { categories, products, prices } = await loadEditionFormData();

  return (
    <div>
      <div className="flex items-center gap-3 mb-6">
        <Link href="/admin/editions" className="text-sm text-gray-500 hover:text-gray-700">
          ← Специални кутии
        </Link>
        <span className="text-gray-300">/</span>
        <h1 className="text-2xl font-bold text-[var(--color-brand-navy)]">Нова специална кутия</h1>
      </div>

      <div className="bg-white rounded-xl shadow-sm p-6">
        <EditionForm categories={categories} products={products} prices={prices} />
      </div>

      <p className="mt-6 text-sm text-gray-500">Съобщения може да добавите, след като запазите кутията.</p>
    </div>
  );
}
