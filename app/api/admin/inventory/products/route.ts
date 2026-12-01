import { type NextRequest, NextResponse } from 'next/server';
import { listInventoryProducts, createInventoryProduct } from '@/lib/data/inventory';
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
} from '../_shared';

// GET /api/admin/inventory/products?categoryId= - products with variants (view roles)
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authorizeInventory('view');
    if (!auth.ok) return auth.response;

    const categoryId = request.nextUrl.searchParams.get('categoryId') || undefined;
    if (categoryId && !isUuid(categoryId)) return invalidId();

    const products = await listInventoryProducts({ categoryId, includeInactive: true });
    return NextResponse.json({ products });
  } catch (err) {
    return inventoryErrorResponse(err, 'GET /api/admin/inventory/products');
  }
}

// POST /api/admin/inventory/products - create a product (manage roles)
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authorizeInventory('manage');
    if (!auth.ok) return auth.response;

    const body = await readJsonObject(request);
    if (!body) return invalidBody();

    if (typeof body.category_id !== 'string' || !isUuid(body.category_id)) {
      return badRequest('Изберете категория.');
    }
    if (typeof body.name !== 'string') return badRequest('Въведете име на продукта.');
    if (
      body.garment_part !== undefined &&
      body.garment_part !== null &&
      body.garment_part !== 'top' &&
      body.garment_part !== 'bottom'
    ) {
      return badRequest('Изберете дали продуктът е горна или долна част.');
    }

    const error = firstError(
      checkText(body, 'name', MAX_NAME_LENGTH, `Името може да е до ${MAX_NAME_LENGTH} знака.`),
      checkText(body, 'description', MAX_DESCRIPTION_LENGTH, `Описанието може да е до ${MAX_DESCRIPTION_LENGTH} знака.`, { nullable: true }),
      checkImageUrl(body),
      checkBoolean(body, 'is_vegan', 'Невалидна стойност за веган.'),
      checkBoolean(body, 'is_active', 'Невалидна стойност за активност.'),
      checkProperties(body),
      checkSortOrder(body),
    );
    if (error) return badRequest(error);

    const product = await createInventoryProduct({
      category_id: body.category_id,
      name: body.name,
      description: body.description as string | null | undefined,
      image_url: body.image_url as string | null | undefined,
      is_vegan: body.is_vegan as boolean | undefined,
      garment_part: body.garment_part as GarmentPart | null | undefined,
      properties: body.properties as Record<string, string> | undefined,
      is_active: body.is_active as boolean | undefined,
      sort_order: body.sort_order as number | undefined,
    });
    return NextResponse.json({ success: true, product }, { status: 201 });
  } catch (err) {
    return inventoryErrorResponse(err, 'POST /api/admin/inventory/products');
  }
}
