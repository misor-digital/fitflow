import 'server-only';
import { getBoxPricesEur } from '@/lib/data/catalog';
import { listProductChoices } from '@/lib/data/editions';
import { listInventoryCategories } from '@/lib/data/inventory';
import { formatPriceEur } from '@/lib/catalog/format';
import { TIER_BOX_TYPE } from '@/lib/editions/tiers';
import type { EditionTier } from '@/lib/supabase/types';

/** What the edition form needs besides the edition itself. */
export async function loadEditionFormData() {
  const [categories, products, boxPrices] = await Promise.all([
    listInventoryCategories({ includeInactive: true }),
    listProductChoices(),
    getBoxPricesEur(),
  ]);

  const price = (tier: EditionTier): string | null => {
    const value = boxPrices[TIER_BOX_TYPE[tier]];
    return typeof value === 'number' && Number.isFinite(value) ? formatPriceEur(value) : null;
  };

  return {
    categories: categories.map((c) => ({ id: c.id, name: c.name, is_active: c.is_active })),
    products,
    prices: { standard: price('standard'), premium: price('premium') } satisfies Record<EditionTier, string | null>,
  };
}
