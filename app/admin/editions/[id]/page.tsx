import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import EditionForm from '@/components/admin/editions/EditionForm';
import EditionMessagesForm from '@/components/admin/editions/EditionMessagesForm';
import { UUID_REGEX } from '@/components/admin/inventory/shared';
import { getEditionById } from '@/lib/data/editions';
import { requireEditionAccess } from '../access';
import { loadEditionFormData } from '../form-data';

export const metadata: Metadata = {
  title: 'Специална кутия | Администрация | FitFlow',
};

interface EditEditionPageProps {
  params: Promise<{ id: string }>;
}

export default async function EditEditionPage({ params }: EditEditionPageProps) {
  await requireEditionAccess();

  const { id } = await params;
  if (!UUID_REGEX.test(id)) notFound();

  const [edition, { categories, products, prices }] = await Promise.all([
    getEditionById(id),
    loadEditionFormData(),
  ]);
  if (!edition) notFound();

  return (
    <div>
      <div className="flex items-center gap-3 mb-6">
        <Link href="/admin/editions" className="text-sm text-gray-500 hover:text-gray-700">
          ← Специални кутии
        </Link>
        <span className="text-gray-300">/</span>
        <h1 className="text-2xl font-bold text-[var(--color-brand-navy)]">{edition.name}</h1>
      </div>

      <div className="bg-white rounded-xl shadow-sm p-6">
        <EditionForm
          edition={{
            id: edition.id,
            updated_at: edition.updated_at,
            slug: edition.slug,
            name: edition.name,
            intro: edition.intro,
            is_active: edition.is_active,
            archived_at: edition.archived_at,
            modes: edition.modes,
            tiers: edition.tiers,
            delivery_working_days: edition.delivery_working_days,
            preset: edition.preset,
            sort_order: edition.sort_order,
            slots: edition.slots.map((s) => ({ tier: s.tier, category_id: s.category_id, quantity: s.quantity })),
            product_ids: edition.product_ids,
          }}
          categories={categories}
          products={products}
          prices={prices}
        />
      </div>

      <div className="bg-white rounded-xl shadow-sm p-6 mt-6">
        <EditionMessagesForm
          editionId={edition.id}
          messages={edition.messages.map((m) => ({
            body: m.body,
            tiers: m.tiers,
            modes: m.modes,
            show_on_page: m.show_on_page,
            show_in_checkout: m.show_in_checkout,
            show_in_email: m.show_in_email,
          }))}
          editionTiers={edition.tiers}
          editionModes={edition.modes}
        />
      </div>
    </div>
  );
}
