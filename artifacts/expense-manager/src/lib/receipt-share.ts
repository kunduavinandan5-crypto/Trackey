/** Client side of "share a payment receipt to Spendly". */
import { supabase } from '@/lib/supabase';
import type { Receipt } from '../../api/ai/receipt';

export type { Receipt };

// Must match public/share-target-sw.js
const CACHE = 'spendly-share-v1';
const KEY = '/__shared-receipt';
const OPENED = 'X-Opened';
const MAX_EDGE = 1600;
const TIMEOUT_MS = 45_000;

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

/** Downscale to a JPEG so large screenshots upload quickly. */
async function toJpegBase64(blob: Blob): Promise<string> {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not open the image.');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
}

/** Never leaves the caller waiting: the sign-in lookup and image decoding have no timeout of their own. */
export function readReceipt(image: Blob, categories: string[]): Promise<Receipt> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Reading took too long. Enter the details below.')), TIMEOUT_MS);
    requestReceipt(image, categories)
      .then(resolve, reject)
      .finally(() => clearTimeout(timer));
  });
}

async function requestReceipt(image: Blob, categories: string[]): Promise<Receipt> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Sign in with your account to read receipts automatically.');

  const res = await fetch('/api/receipt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ image: await toJpegBase64(image), mimeType: 'image/jpeg', categories }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = (await res.json().catch(() => ({}))) as { receipt?: Receipt; error?: string };
  if (!res.ok || !body.receipt) throw new Error(body.error || 'Could not read the receipt right now.');
  return body.receipt;
}
