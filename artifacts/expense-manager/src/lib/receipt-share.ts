/** Client side of "share a payment receipt to Spendly". */
import { readImageText } from '@/lib/receipt-ocr';
import { parseReceipt, type Receipt } from '@/lib/receipt-parse';

export type { Receipt };

// Must match public/share-target-sw.js
const CACHE = 'spendly-share-v1';
const KEY = '/__shared-receipt';
const OPENED = 'X-Opened';
// The first receipt also downloads the text reader, which is slow on mobile data.
const TIMEOUT_MS = 90_000;

export async function getSharedImage(): Promise<Blob | null> {
  if (!('caches' in window)) return null;
  const hit = await (await caches.open(CACHE)).match(KEY);
  return hit ? hit.blob() : null;
}

/** True for a share that the receipt page has not shown yet. */
export async function hasNewSharedImage(): Promise<boolean> {
  if (!('caches' in window)) return false;
  const hit = await (await caches.open(CACHE)).match(KEY);
  return !!hit && !hit.headers.has(OPENED);
}

/** Keeps the image (a reload still reads it) but stops it reopening the app on this page. */
export async function markSharedImageOpened(): Promise<void> {
  if (!('caches' in window)) return;
  const cache = await caches.open(CACHE);
  const hit = await cache.match(KEY);
  if (!hit) return;
  const headers = new Headers(hit.headers);
  headers.set(OPENED, '1');
  await cache.put(KEY, new Response(await hit.blob(), { headers }));
}

export async function clearSharedImage(): Promise<void> {
  if ('caches' in window) await (await caches.open(CACHE)).delete(KEY);
}

/** Never leaves the caller waiting. */
export function readReceipt(image: Blob, categories: string[]): Promise<Receipt> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Reading took too long. Enter the details below.')), TIMEOUT_MS);
    readImageText(image)
      .then(
        (text) => resolve(parseReceipt(text, categories)),
        (err) => {
          console.warn('[Share] Could not read the receipt:', err);
          reject(new Error('Could not read the receipt. Enter the details below.'));
        },
      )
      .finally(() => clearTimeout(timer));
  });
}
