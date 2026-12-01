import { type NextRequest, NextResponse } from 'next/server';
import { listVariantMovements, recordInventoryMovement } from '@/lib/data/inventory';
import type { StaffInventoryMovementReason } from '@/lib/data/inventory';
import {
  authorizeInventory,
  badRequest,
  checkText,
  invalidBody,
  invalidId,
  inventoryErrorResponse,
  isUuid,
  MAX_MOVEMENT_DELTA,
  MAX_NOTE_LENGTH,
  readJsonObject,
} from '../../../_shared';

const STAFF_REASONS = new Set<string>(['restock', 'correction', 'write_off']);

// GET /api/admin/inventory/variants/:id/movements - history, newest first (view roles)
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await authorizeInventory('view');
    if (!auth.ok) return auth.response;

    const { id } = await params;
    if (!isUuid(id)) return invalidId();

    const movements = await listVariantMovements(id, { limit: 50 });
    return NextResponse.json({ movements });
  } catch (err) {
    return inventoryErrorResponse(err, 'GET /api/admin/inventory/variants/[id]/movements');
  }
}

// POST /api/admin/inventory/variants/:id/movements - change stock through the ledger (manage roles)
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

    const { delta, reason } = body;
    if (typeof delta !== 'number' || !Number.isInteger(delta) || delta === 0) {
      return badRequest('Количеството трябва да е цяло число, различно от 0.');
    }
    if (Math.abs(delta) > MAX_MOVEMENT_DELTA) {
      return badRequest('Количеството е твърде голямо.');
    }
    if (typeof reason !== 'string' || !STAFF_REASONS.has(reason)) {
      return badRequest('Невалидна причина за промяна на наличността.');
    }
    const noteError = checkText(body, 'note', MAX_NOTE_LENGTH, `Бележката може да е до ${MAX_NOTE_LENGTH} знака.`, { nullable: true });
    if (noteError) return badRequest(noteError);

    const movement = await recordInventoryMovement({
      variantId: id,
      delta,
      reason: reason as StaffInventoryMovementReason,
      note: body.note as string | null | undefined,
      actorId: auth.session.userId,
    });
    return NextResponse.json({ success: true, movement }, { status: 201 });
  } catch (err) {
    return inventoryErrorResponse(err, 'POST /api/admin/inventory/variants/[id]/movements');
  }
}
