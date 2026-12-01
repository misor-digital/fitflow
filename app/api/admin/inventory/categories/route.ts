import { type NextRequest, NextResponse } from 'next/server';
import { listInventoryCategories, createInventoryCategory } from '@/lib/data/inventory';
import {
  authorizeInventory,
  badRequest,
  checkBoolean,
  checkSortOrder,
  checkText,
  firstError,
  invalidBody,
  inventoryErrorResponse,
  MAX_NAME_LENGTH,
  readJsonObject,
} from '../_shared';

// GET /api/admin/inventory/categories - all categories (view roles)
export async function GET(): Promise<NextResponse> {
  try {
    const auth = await authorizeInventory('view');
    if (!auth.ok) return auth.response;

    const categories = await listInventoryCategories({ includeInactive: true });
    return NextResponse.json({ categories });
  } catch (err) {
    return inventoryErrorResponse(err, 'GET /api/admin/inventory/categories');
  }
}

// POST /api/admin/inventory/categories - create a category (manage roles)
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authorizeInventory('manage');
    if (!auth.ok) return auth.response;

    const body = await readJsonObject(request);
    if (!body) return invalidBody();

    if (typeof body.name !== 'string') return badRequest('Въведете име на категорията.');
    const error = firstError(
      checkText(body, 'name', MAX_NAME_LENGTH, `Името може да е до ${MAX_NAME_LENGTH} знака.`),
      checkBoolean(body, 'is_sized', 'Невалидна стойност за облекло.'),
      checkBoolean(body, 'is_active', 'Невалидна стойност за активност.'),
      checkSortOrder(body),
    );
    if (error) return badRequest(error);

    const category = await createInventoryCategory({
      name: body.name,
      is_sized: body.is_sized as boolean | undefined,
      is_active: body.is_active as boolean | undefined,
      sort_order: body.sort_order as number | undefined,
    });
    return NextResponse.json({ success: true, category }, { status: 201 });
  } catch (err) {
    return inventoryErrorResponse(err, 'POST /api/admin/inventory/categories');
  }
}
