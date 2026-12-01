import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { getAllBoxPricesMap } from '@/lib/data';
import { getEditionStorefront } from '@/lib/data/edition-storefront';
import { getEditionBySlug } from '@/lib/data/editions';
import { readReservationToken } from '@/lib/editions/reservation-cookie';
import EditionPage from '@/components/box/edition/EditionPage';

// Availability must be fresh on every visit: no static rendering, no revalidation
export const dynamic = 'force-dynamic';

interface EditionPageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: EditionPageProps): Promise<Metadata> {
  const { slug } = await params;
  const edition = await getEditionBySlug(slug);
  return {
    title: edition?.is_active ? `${edition.name} | FitFlow` : 'Специална кутия | FitFlow',
    ...(edition?.is_active && edition.intro ? { description: edition.intro } : {}),
  };
}

export default async function SpecialBoxPage({ params }: EditionPageProps) {
  const { slug } = await params;
  const token = await readReservationToken();

  // The visitor's own reserved items count as available to them
  const [storefront, prices] = await Promise.all([
    getEditionStorefront(slug, { excludeToken: token }),
    getAllBoxPricesMap(null),
  ]);

  // Unknown, switched off, or nothing a customer can fill; "Избери сам" is the only mode built so far
  if (!storefront || !storefront.edition.modes.includes('self_pick')) notFound();

  return <EditionPage storefront={storefront} prices={prices} />;
}
