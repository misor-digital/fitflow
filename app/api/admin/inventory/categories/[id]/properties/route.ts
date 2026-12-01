import { type NextRequest, NextResponse } from 'next/server';
import { createCategoryProperty } from '@/lib/data/inventory';
import {
  authorizeInventory,
  badRequest,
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

// POST /api/admin/inventory/categories/:id/properties - add a custom property (manage roles)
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

    if (typeof body.label !== 'string') return badRequest('Въведете име на свойството.');
    if (body.applies_to !== 'product' && body.applies_to !== 'variant') {
      return badRequest('Изберете за какво се отнася свойството.');
    }
    const error = firstError(
      checkText(body, 'label', MAX_NAME_LENGTH, `Името може да е до ${MAX_NAME_LENGTH} знака.`),
      checkSortOrder(body),
    );
    if (error) return badRequest(error);

    const property = await createCategoryProperty({
      category_id: id,
      label: body.label,
      applies_to: body.applies_to,
      sort_order: body.sort_order as number | undefined,
    });
    return NextResponse.json({ success: true, property }, { status: 201 });
  } catch (err) {
    return inventoryErrorResponse(err, 'POST /api/admin/inventory/categories/[id]/properties');
  }
}
