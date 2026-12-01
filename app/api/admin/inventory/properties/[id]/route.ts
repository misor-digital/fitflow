import { type NextRequest, NextResponse } from 'next/server';
import { updateCategoryProperty, deleteCategoryProperty } from '@/lib/data/inventory';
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
} from '../../_shared';

// PATCH /api/admin/inventory/properties/:id - rename or reorder a custom property (manage roles)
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
      body.label !== undefined && typeof body.label !== 'string' ? 'Въведете име на свойството.' : null,
      checkText(body, 'label', MAX_NAME_LENGTH, `Името може да е до ${MAX_NAME_LENGTH} знака.`),
      checkSortOrder(body),
    );
    if (error) return badRequest(error);

    const property = await updateCategoryProperty(id, {
      label: body.label as string | undefined,
      sort_order: body.sort_order as number | undefined,
    });
    return NextResponse.json({ success: true, property });
  } catch (err) {
    return inventoryErrorResponse(err, 'PATCH /api/admin/inventory/properties/[id]');
  }
}

// DELETE /api/admin/inventory/properties/:id - delete a custom property (manage roles)
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await authorizeInventory('manage');
    if (!auth.ok) return auth.response;

    const { id } = await params;
    if (!isUuid(id)) return invalidId();

    await deleteCategoryProperty(id);
    return NextResponse.json({ success: true });
  } catch (err) {
    return inventoryErrorResponse(err, 'DELETE /api/admin/inventory/properties/[id]');
  }
}
