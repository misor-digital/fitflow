import { type NextRequest, NextResponse } from 'next/server';
import { createInventoryVariant } from '@/lib/data/inventory';
import {
  authorizeInventory,
  badRequest,
  checkBoolean,
  checkImageUrl,
  checkProperties,
  checkSortOrder,
  checkText,
  firstError,
  invalidBody,
  invalidId,
  inventoryErrorResponse,
  isUuid,
  MAX_NAME_LENGTH,
  readJsonObject,
} from '../../../_shared';

// POST /api/admin/inventory/products/:id/variants - add a variant (manage roles).
// New variants start at quantity 0; stock arrives through movements.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await authorizeInventory('manage');
    if (!auth.ok) return auth.response;

    const { id } = await params;
    if (!isUuid(id)) return invalidId();

    const body = await readJsonObject(request);
    if (!body) return invalidBody();

    const error = firstError(
      checkText(body, 'label', MAX_NAME_LENGTH, `Името на варианта може да е до ${MAX_NAME_LENGTH} знака.`),
      checkText(body, 'colour_hex', 20, 'Невалиден цвят.', { nullable: true }),
      checkText(body, 'size', 20, 'Изберете размер.', { nullable: true }),
      checkImageUrl(body),
      checkBoolean(body, 'is_active', 'Невалидна стойност за активност.'),
      checkProperties(body),
      checkSortOrder(body),
    );
    if (error) return badRequest(error);

    const variant = await createInventoryVariant({
      product_id: id,
      label: body.label as string | undefined,
      colour_hex: body.colour_hex as string | null | undefined,
      size: body.size as string | null | undefined,
      image_url: body.image_url as string | null | undefined,
      properties: body.properties as Record<string, string> | undefined,
      is_active: body.is_active as boolean | undefined,
      sort_order: body.sort_order as number | undefined,
    });
    return NextResponse.json({ success: true, variant }, { status: 201 });
  } catch (err) {
    return inventoryErrorResponse(err, 'POST /api/admin/inventory/products/[id]/variants');
  }
}
