import type { Metadata } from 'next';
import { listDiscoverableEditions } from '@/lib/data/edition-storefront';
import { toActiveEditionCard } from '@/lib/editions/discovery';
import EditionCard from '@/components/box/edition/EditionCard';

// The list follows the admin's switches: no static rendering, no revalidation
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Специални кутии | FitFlow',
  description: 'Кутии, които изпращаме веднага – до няколко работни дни.',
};

export default async function SpecialBoxesPage() {
  const editions = (await listDiscoverableEditions()).map(toActiveEditionCard);

  return (
    <div className="min-h-screen bg-white px-4 pb-16 pt-28 sm:px-5 sm:pt-32">
      <div className="mx-auto max-w-5xl">
        <h1 className="mb-3 text-center text-3xl font-bold text-[var(--color-brand-navy)] sm:text-4xl md:text-5xl">
          Специални кутии
        </h1>
        <p className="mx-auto mb-10 max-w-xl text-center text-base text-gray-600 sm:text-lg">
          Кутии, които изпращаме веднага – до няколко работни дни.
        </p>

        {editions.length === 0 ? (
          <p className="text-center text-base text-gray-600 sm:text-lg">В момента няма специални кутии.</p>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fit,minmax(16rem,22rem))] justify-center gap-5 sm:gap-6">
            {editions.map((edition) => (
              <EditionCard key={edition.slug} edition={edition} ctaLocation="special-boxes-list" headingLevel="h2" />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
