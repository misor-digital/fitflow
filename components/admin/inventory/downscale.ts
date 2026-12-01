/**
 * Browser-side preparation of photos before they are uploaded.
 *
 * The hosting platform rejects request bodies over about 4.5 MB before the
 * upload route can answer, so photos are scaled down and re-encoded here. The
 * server still checks type, size and file header before anything is stored.
 */

export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const MAX_EDGE = 1600;
const QUALITY = 0.85;
const PROCESSABLE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export const TOO_LARGE_MESSAGE = 'Файлът е прекалено голям (макс. 4 MB).';
export const UNPROCESSABLE_MESSAGE = 'Снимката не може да бъде обработена. Опитайте с JPEG, PNG или WebP.';

/** Thrown with a Bulgarian, user-facing message. */
export class ImageProcessingError extends Error {}

function canvasToBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, QUALITY));
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/**
 * Scale the photo so its long edge is at most 1600 px and re-encode it as
 * WebP (JPEG where the browser cannot encode WebP). Files that are not JPEG,
 * PNG or WebP are returned unchanged so that the server refuses them with its
 * own type message.
 */
export async function prepareImageForUpload(file: File): Promise<File> {
  if (!PROCESSABLE_TYPES.has(file.type)) return file;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ImageProcessingError(UNPROCESSABLE_MESSAGE);
  }

  try {
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = createCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) throw new ImageProcessingError(UNPROCESSABLE_MESSAGE);
    context.drawImage(bitmap, 0, 0, width, height);

    let blob = await canvasToBlob(canvas, 'image/webp');
    if (!blob || blob.type !== 'image/webp') {
      // No WebP encoder: JPEG has no transparency, so draw on white.
      const jpegCanvas = createCanvas(width, height);
      const jpegContext = jpegCanvas.getContext('2d');
      if (!jpegContext) throw new ImageProcessingError(UNPROCESSABLE_MESSAGE);
      jpegContext.fillStyle = '#ffffff';
      jpegContext.fillRect(0, 0, width, height);
      jpegContext.drawImage(bitmap, 0, 0, width, height);
      blob = await canvasToBlob(jpegCanvas, 'image/jpeg');
    }
    if (!blob) throw new ImageProcessingError(UNPROCESSABLE_MESSAGE);

    if (blob.size > MAX_UPLOAD_BYTES) throw new ImageProcessingError(TOO_LARGE_MESSAGE);

    const extension = blob.type === 'image/webp' ? 'webp' : 'jpg';
    return new File([blob], `photo.${extension}`, { type: blob.type });
  } finally {
    bitmap.close();
  }
}
