import { type NextRequest, NextResponse } from 'next/server';
import { updateInventoryCategory } from '@/lib/data/inventory';
import {
  authorizeInventory,
  badRequest,
  checkBoolean,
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

// PATCH /api/admin/inventory/categories/:id - edit a category (manage roles)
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

    const error = firstError(
      body.name !== undefined && typeof body.name !== 'string' ? 'Въведете име на категорията.' : null,
      checkText(body, 'name', MAX_NAME_LENGTH, `Името може да е до ${MAX_NAME_LENGTH} знака.`),
      checkBoolean(body, 'is_sized', 'Невалидна стойност за облекло.'),
      checkBoolean(body, 'is_active', 'Невалидна стойност за активност.'),
      checkSortOrder(body),
    );
    if (error) return badRequest(error);

    const category = await updateInventoryCategory(id, {
      name: body.name as string | undefined,
      is_sized: body.is_sized as boolean | undefined,
      is_active: body.is_active as boolean | undefined,
      sort_order: body.sort_order as number | undefined,
    });
    return NextResponse.json({ success: true, category });
  } catch (err) {
    return inventoryErrorResponse(err, 'PATCH /api/admin/inventory/categories/[id]');
  }
}
