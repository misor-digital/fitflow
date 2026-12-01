import { type NextRequest, NextResponse } from 'next/server';
import { getInventoryProduct, updateInventoryProduct } from '@/lib/data/inventory';
import type { GarmentPart } from '@/lib/supabase';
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
  MAX_DESCRIPTION_LENGTH,
  MAX_NAME_LENGTH,
  readJsonObject,
} from '../../_shared';

// GET /api/admin/inventory/products/:id - one product with all its variants (view roles)
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await authorizeInventory('view');
    if (!auth.ok) return auth.response;

    const { id } = await params;
    if (!isUuid(id)) return invalidId();

    const product = await getInventoryProduct(id);
    if (!product) return NextResponse.json({ error: 'Продуктът не е намерен.' }, { status: 404 });
    return NextResponse.json({ product });
  } catch (err) {
    return inventoryErrorResponse(err, 'GET /api/admin/inventory/products/[id]');
  }
}

// PATCH /api/admin/inventory/products/:id - edit a product (manage roles). The category cannot change.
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

    if (body.category_id !== undefined) {
      return badRequest('Категорията на продукта не може да бъде променяна.');
    }
    if (
      body.garment_part !== undefined &&
      body.garment_part !== null &&
      body.garment_part !== 'top' &&
      body.garment_part !== 'bottom'
    ) {
      return badRequest('Изберете дали продуктът е горна или долна част.');
    }

    const error = firstError(
      body.name !== undefined && typeof body.name !== 'string' ? 'Въведете име на продукта.' : null,
      checkText(body, 'name', MAX_NAME_LENGTH, `Името може да е до ${MAX_NAME_LENGTH} знака.`),
      checkText(body, 'description', MAX_DESCRIPTION_LENGTH, `Описанието може да е до ${MAX_DESCRIPTION_LENGTH} знака.`, { nullable: true }),
      checkImageUrl(body),
      checkBoolean(body, 'is_vegan', 'Невалидна стойност за веган.'),
      checkBoolean(body, 'is_active', 'Невалидна стойност за активност.'),
      checkProperties(body),
      checkSortOrder(body),
    );
    if (error) return badRequest(error);

    const product = await updateInventoryProduct(id, {
      name: body.name as string | undefined,
      description: body.description as string | null | undefined,
      image_url: body.image_url as string | null | undefined,
      is_vegan: body.is_vegan as boolean | undefined,
      garment_part: body.garment_part as GarmentPart | null | undefined,
      properties: body.properties as Record<string, string> | undefined,
      is_active: body.is_active as boolean | undefined,
      sort_order: body.sort_order as number | undefined,
    });
    return NextResponse.json({ success: true, product });
  } catch (err) {
    return inventoryErrorResponse(err, 'PATCH /api/admin/inventory/products/[id]');
  }
}
