import { type NextRequest, NextResponse } from 'next/server';
import { updateInventoryVariant } from '@/lib/data/inventory';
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
} from '../../_shared';

// PATCH /api/admin/inventory/variants/:id - edit a variant (manage roles).
// Quantity is not accepted here: it changes only through movements.
export async function PATCH(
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

    if (body.quantity !== undefined) {
      return badRequest('Наличността се променя само чрез „Промяна на наличност“.');
    }
    if (body.product_id !== undefined) {
      return badRequest('Продуктът на варианта не може да бъде променян.');
    }

    const error = firstError(
      checkText(body, 'label', MAX_NAME_LENGTH, `Името на варианта може да е до ${MAX_NAME_LENGTH} знака.`),
      body.label === null ? 'Невалидно име на вариант.' : null,
      checkText(body, 'colour_hex', 20, 'Невалиден цвят.', { nullable: true }),
      checkText(body, 'size', 20, 'Изберете размер.', { nullable: true }),
      checkImageUrl(body),
      checkBoolean(body, 'is_active', 'Невалидна стойност за активност.'),
      checkProperties(body),
      checkSortOrder(body),
    );
    if (error) return badRequest(error);

    const variant = await updateInventoryVariant(id, {
      label: body.label as string | undefined,
      colour_hex: body.colour_hex as string | null | undefined,
      size: body.size as string | null | undefined,
      image_url: body.image_url as string | null | undefined,
      properties: body.properties as Record<string, string> | undefined,
      is_active: body.is_active as boolean | undefined,
      sort_order: body.sort_order as number | undefined,
    });
    return NextResponse.json({ success: true, variant });
  } catch (err) {
    return inventoryErrorResponse(err, 'PATCH /api/admin/inventory/variants/[id]');
  }
}
