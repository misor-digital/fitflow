import {
  getAllBoxPricesMap,
  getBoxTypeNames,
  getBoxTypes,
  getOptions,
  getColors,
  getOptionLabels,
} from '@/lib/data';
import OrderFlow from '@/components/order/OrderFlow';
import { getEditionBySlug } from '@/lib/data/editions';
import { toCustomerMessage, type CustomerMessage } from '@/lib/editions/messages';
import { redirect } from 'next/navigation';
import OrderPageFlow from '@/components/order/OrderPageFlow';
import Navigation from '@/components/Navigation';
import Footer from '@/components/Footer';
import { CutoffCountdown } from '@/components/CutoffCountdown';
import type { Metadata } from 'next';
import type { CatalogData, BoxType } from '@/lib/catalog';

export const metadata: Metadata = {
  title: 'Поръчка | FitFlow',
  description: 'Поръчайте вашата FitFlow кутия за активни дами',
};

interface OrderPageProps {
  searchParams: Promise<{
    boxType?: string;
    cycleId?: string;
    orderType?: string;
    edition?: string;
  }>;
}

export default async function OrderPage({ searchParams }: OrderPageProps) {
  const params = await searchParams;

  // Special box: the details and confirmation steps for an edition. A switched-off edition
  // still opens: a customer holding a reservation can finish.
  let edition:
    | { slug: string; name: string; deliveryWorkingDays: number; preset: string; messages: CustomerMessage[] }
    | undefined;
  if (params.edition !== undefined) {
    const found = params.edition ? await getEditionBySlug(params.edition) : null;
    if (!found) redirect('/');
    edition = {
      slug: found.slug,
      name: found.name,
      deliveryWorkingDays: found.delivery_working_days,
      preset: found.preset,
      messages: (found.messages ?? []).filter((m) => m.show_in_checkout).map(toCustomerMessage),
    };
  }

  // Fetch all catalog data in parallel (server-side, no waterfall)
  const [
    prices,
    boxTypeNames,
    boxTypes,
    sportOptions,
    colorOptions,
    flavorOptions,
    dietaryOptions,
    sizeOptions,
    sportLabels,
    colorLabels,
    flavorLabels,
    dietaryLabels,
    sizeLabels,
  ] = await Promise.all([
    getAllBoxPricesMap(null),
    getBoxTypeNames(),
    getBoxTypes(),
    getOptions('sports'),
    getColors(),
    getOptions('flavors'),
    getOptions('dietary'),
    getOptions('sizes'),
    getOptionLabels('sports'),
    getOptionLabels('colors'),
    getOptionLabels('flavors'),
    getOptionLabels('dietary'),
    getOptionLabels('sizes'),
  ]);

  // Map BoxTypeRow (snake_case) → BoxType (camelCase)
  const mappedBoxTypes: BoxType[] = boxTypes.map((bt) => ({
    id: bt.id as BoxType['id'],
    name: bt.name,
    description: bt.description,
    priceEur: bt.price_eur,
    isSubscription: bt.is_subscription,
    isPremium: bt.is_premium,
    frequency: bt.frequency as BoxType['frequency'],
    sortOrder: bt.sort_order,
  }));

  // Assemble CatalogData for client components
  const catalogData: CatalogData = {
    boxTypes: mappedBoxTypes,
    options: {
      sports: sportOptions,
      colors: colorOptions,
      flavors: flavorOptions,
      dietary: dietaryOptions,
      sizes: sizeOptions,
    },
    labels: {
      boxTypes: boxTypeNames,
      sports: sportLabels,
      colors: colorLabels,
      flavors: flavorLabels,
      dietary: dietaryLabels,
      sizes: sizeLabels,
    },
  };

  return (
    <>
      <Navigation />
      <main className="min-h-screen bg-white pt-16">
        {edition ? (
          <OrderFlow
            initialPrices={prices}
            boxTypeNames={boxTypeNames}
            catalogData={catalogData}
            initialBoxType={params.boxType}
            deliveryCycleId={params.cycleId}
            orderType={params.orderType}
            edition={edition}
          />
        ) : (
          <OrderPageFlow
            initialPrices={prices}
            boxTypeNames={boxTypeNames}
            catalogData={catalogData}
            initialBoxType={params.boxType}
            deliveryCycleId={params.cycleId}
            orderType={params.orderType}
          />
        )}
      </main>
      {/* The cutoff is that of the monthly delivery cycle: it does not apply to a special box */}
      {!edition && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 w-[min(360px,calc(100vw-2rem))]">
          <CutoffCountdown variant="card" />
        </div>
      )}
      <Footer />
    </>
  );
}
