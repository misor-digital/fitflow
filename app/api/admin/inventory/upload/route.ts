import { type NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { authorizeInventory, INVENTORY_BUCKET } from '../_shared';

const ALLOWED_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

// Vercel rejects request bodies over 4.5 MB before the route runs, so the
// limit is below that. The admin form downscales photos before uploading.
const MAX_SIZE = 4 * 1024 * 1024; // 4 MB

function startsWith(bytes: Uint8Array, signature: number[], offset = 0): boolean {
  return signature.every((byte, i) => bytes[offset + i] === byte);
}

function matchesImageHeader(bytes: Uint8Array, type: string): boolean {
  switch (type) {
    case 'image/jpeg':
      return startsWith(bytes, [0xff, 0xd8, 0xff]);
    case 'image/png':
      return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'image/webp':
      // "RIFF" .... "WEBP"
      return startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8);
    default:
      return false;
  }
}

// POST /api/admin/inventory/upload - upload a product or variant photo (manage roles)
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authorizeInventory('manage');
    if (!auth.ok) return auth.response;

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json({ error: 'Невалиден формат на заявката.' }, { status: 400 });
    }

    const file = formData.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Файлът е задължителен.' }, { status: 400 });
    }

    const ext = ALLOWED_TYPES[file.type];
    if (!ext) {
      return NextResponse.json(
        { error: 'Невалиден тип файл. Позволени: JPEG, PNG, WebP.' },
        { status: 400 },
      );
    }
    if (file.size > MAX_SIZE) {
      return NextResponse.json({ error: 'Файлът е прекалено голям (макс. 4 MB).' }, { status: 400 });
    }

    const filePath = `products/${crypto.randomUUID()}.${ext}`;
    const buffer = new Uint8Array(await file.arrayBuffer());

    // The declared type comes from the browser; check the file's own header too.
    if (!matchesImageHeader(buffer, file.type)) {
      return NextResponse.json(
        { error: 'Невалиден тип файл. Позволени: JPEG, PNG, WebP.' },
        { status: 400 },
      );
    }

    const { error: uploadError } = await supabaseAdmin.storage
      .from(INVENTORY_BUCKET)
      .upload(filePath, buffer, { contentType: file.type, upsert: false });

    if (uploadError) {
      console.error('Inventory image upload failed:', uploadError);
      return NextResponse.json({ error: 'Грешка при качване на файла.' }, { status: 500 });
    }

    const { data } = supabaseAdmin.storage.from(INVENTORY_BUCKET).getPublicUrl(filePath);
    return NextResponse.json({ success: true, url: data.publicUrl });
  } catch (err) {
    console.error('POST /api/admin/inventory/upload error:', err);
    return NextResponse.json({ error: 'Грешка при качване на файла.' }, { status: 500 });
  }
}
