import Link from 'next/link';
import type { Metadata } from 'next';
import EditionActiveToggle from '@/components/admin/editions/EditionActiveToggle';
import EditionArchiveAction from '@/components/admin/editions/EditionArchiveAction';
import { PRIMARY_BUTTON_CLASS } from '@/components/admin/inventory/shared';
import { listEditions } from '@/lib/data/editions';
import { EDITION_PRESET_LABELS } from '@/lib/editions/presets';
import { EDITION_MODE_LABELS, EDITION_PAGE_PATH, EDITION_TIER_LABELS } from '@/lib/editions/tiers';
import { requireEditionAccess } from './access';

export const metadata: Metadata = {
  title: 'Специални кутии | Администрация | FitFlow',
};

const HEADER_CLASS = 'px-4 py-3 text-xs font-medium text-gray-500 uppercase';

interface EditionsPageProps {
  searchParams: Promise<{ archived?: string }>;
}

export default async function EditionsPage({ searchParams }: EditionsPageProps) {
  await requireEditionAccess();

  const { archived: archivedParam } = await searchParams;
  const archived = archivedParam === '1';
  const editions = await listEditions({ archived });

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-[var(--color-brand-navy)]">
            {archived ? 'Архивирани специални кутии' : 'Специални кутии'}
          </h1>
          <Link
            href={archived ? '/admin/editions' : '/admin/editions?archived=1'}
            className="mt-1 inline-block text-sm text-gray-500 underline hover:text-gray-700"
          >
            {archived ? 'Към списъка' : 'Към архива'}
          </Link>
        </div>
        {!archived && (
          <Link href="/admin/editions/new" className={PRIMARY_BUTTON_CLASS}>
            + Нова специална кутия
          </Link>
        )}
      </div>

      {editions.length === 0 ? (
        <div className="bg-white rounded-xl shadow-sm p-12 text-center text-gray-500">
          {archived ? 'В архива няма специални кутии.' : 'Все още няма специални кутии.'}
        </div>
      ) : (
        <div className="bg-white rounded-xl shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-gray-100">
                  <th className={`text-left ${HEADER_CLASS}`}>Име</th>
                  <th className={`text-left ${HEADER_CLASS}`}>Адрес</th>
                  <th className={`text-left ${HEADER_CLASS}`}>Начини</th>
                  <th className={`text-left ${HEADER_CLASS}`}>Видове</th>
                  <th className={`text-left ${HEADER_CLASS}`}>Доставка</th>
                  <th className={`text-left ${HEADER_CLASS}`}>Стил</th>
                  <th className={`text-right ${HEADER_CLASS}`}>Подредба</th>
                  <th className={`text-center ${HEADER_CLASS}`}>Статус</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {editions.map((edition) => (
                  <tr key={edition.id} className="hover:bg-gray-50/50">
                    <td className="px-4 py-3">
                      <Link
                        href={`/admin/editions/${edition.id}`}
                        className="font-medium text-[var(--color-brand-navy)] hover:underline"
                      >
                        {edition.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-sm font-mono text-gray-600">
                      {EDITION_PAGE_PATH}/{edition.slug}
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-700">
                      {edition.modes.map((mode) => EDITION_MODE_LABELS[mode]).join(', ')}
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-700">
                      {edition.tiers.map((tier) => EDITION_TIER_LABELS[tier]).join(', ')}
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-700">до {edition.delivery_working_days} работни дни</td>
                    <td className="px-4 py-3 text-sm text-gray-700">
                      {EDITION_PRESET_LABELS[edition.preset] ?? edition.preset}
                    </td>
                    <td className="px-4 py-3 text-right text-sm text-gray-700">{edition.sort_order}</td>
                    <td className="px-4 py-3">
                      {archived ? (
                        <div className="flex flex-col items-center gap-1">
                          <span className="text-xs text-gray-500">Архивирана</span>
                          <EditionArchiveAction
                            editionId={edition.id}
                            editionName={edition.name}
                            archived
                            updatedAt={edition.updated_at}
                          />
                        </div>
                      ) : (
                        <div className="flex flex-col items-center gap-1">
                          <EditionActiveToggle
                            editionId={edition.id}
                            editionName={edition.name}
                            isActive={edition.is_active}
                            updatedAt={edition.updated_at}
                          />
                          <EditionArchiveAction
                            editionId={edition.id}
                            editionName={edition.name}
                            archived={false}
                            updatedAt={edition.updated_at}
                          />
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
