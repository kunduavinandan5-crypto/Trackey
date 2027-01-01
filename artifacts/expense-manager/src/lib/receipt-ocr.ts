/**
 * Reads the text off a receipt image on the phone (Tesseract). The image is
 * never uploaded. The reader's files are served by this site from /ocr/ (copied
 * there by vite.config.ts) and fetched once, on the first receipt.
 */

const OCR_PATH = '/ocr/v7';
const TARGET_WIDTH = 1100;
const MAX_HEIGHT = 3000;

/** Greyscale, dark text on light, at a size the reader copes well with. */
async function prepare(blob: Blob): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(TARGET_WIDTH / bitmap.width, MAX_HEIGHT / bitmap.height, 2.5);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Could not open the image.');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = image.data;
  let total = 0;
  for (let i = 0; i < px.length; i += 4) {
    const grey = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    px[i] = px[i + 1] = px[i + 2] = grey;
    total += grey;
  }
  // Dark-mode receipts are white on black, which reads badly: flip them.
  if (total / (px.length / 4) < 128) {
    for (let i = 0; i < px.length; i += 4) px[i] = px[i + 1] = px[i + 2] = 255 - px[i];
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

export async function readImageText(blob: Blob): Promise<string> {
  const [{ createWorker }, canvas] = await Promise.all([import('tesseract.js'), prepare(blob)]);
  const worker = await createWorker('eng', 1 /* LSTM only */, {
    workerPath: `${OCR_PATH}/worker.min.js`,
    corePath: OCR_PATH,
    langPath: OCR_PATH,
    workerBlobURL: false,
  });
  try {
    const { data } = await worker.recognize(canvas);
    return data.text;
  } finally {
    await worker.terminate();
  }
}
