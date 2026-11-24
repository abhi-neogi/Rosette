// Photos of a score's pages, joined here into one PDF so they are read as a single piece, in the order given.
// Each photo goes through a canvas: that turns it upright (EXIF), opens whatever the browser can decode, and keeps
// the file small. Each page is sized to fit A4, so a photo of a sheet comes out near its own resolution when the
// server renders the PDF for reading.

export const PHOTO_EXTS = ['.png', '.jpg', '.jpeg', '.tif', '.tiff', '.bmp', '.webp', '.heic', '.heif'];

export const isPhoto = (f: File) =>
  f.type.startsWith('image/') || PHOTO_EXTS.some((e) => f.name.toLowerCase().endsWith(e));

/** Photos in the order they were most likely taken: by name, with numbers in order (IMG_9 before IMG_10). */
export const inTakenOrder = (files: File[]) =>
  [...files].sort(
    (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || a.lastModified - b.lastModified,
  );

const MAX_SIDE = 4000; // px; more than a phone photo of a page needs
const A4 = [595.28, 841.89]; // pt
// Below this (px, the shorter side) a whole page is under ~145 dpi: staff lines sit too close together to read.
const MIN_SIDE = 1200;

/** Why this photo can't be used as a page (it won't open, or is too small to read), or null when it can. */
export async function photoProblem(file: File): Promise<string | null> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    return `${file.name} couldn't be opened as a picture${/\.hei[cf]$/i.test(file.name) ? ' (HEIC photos open only in Safari; try a JPG)' : ''}.`;
  }
  const short = Math.min(bmp.width, bmp.height);
  const size = `${bmp.width}×${bmp.height}`;
  bmp.close();
  return short < MIN_SIDE
    ? `${file.name} is too small to read (${size}); use a photo at the camera's full size, or a scan of at least 300 dpi.`
    : null;
}

async function toJpeg(file: File): Promise<{ data: ArrayBuffer; w: number; h: number }> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(`${file.name} could not be opened as a picture.`);
  }
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k),
    h = Math.round(bmp.height * k);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#fff'; // a transparent PNG reads as white paper, not black
  g.fillRect(0, 0, w, h);
  g.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.9));
  if (!blob) throw new Error(`${file.name} could not be prepared.`);
  return { data: await blob.arrayBuffer(), w, h };
}

/** One PDF, a page per photo, in the order given. */
export async function photosToPdf(files: File[]): Promise<Uint8Array> {
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  for (const f of files) {
    const { data, w, h } = await toJpeg(f);
    const img = await doc.embedJpg(data);
    const landscape = w > h;
    const [bw, bh] = landscape ? [A4[1], A4[0]] : A4;
    const s = Math.min(bw / w, bh / h);
    const page = doc.addPage([w * s, h * s]);
    page.drawImage(img, { x: 0, y: 0, width: w * s, height: h * s });
  }
  return doc.save();
}
