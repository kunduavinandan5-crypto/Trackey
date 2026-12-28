/*
 * Android share sheet -> Spendly (Web Share Target).
 * The OS POSTs the shared image to /share-target. A static host can't accept
 * that, so the service worker keeps the image in Cache Storage and redirects
 * to the app, which reads it and records the expense.
 * Loaded by both sw.js and OneSignalSDKWorker.js, hence the guard.
 */
if (!self.__spendlyShareTarget) {
  self.__spendlyShareTarget = true;

  self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);
    if (event.request.method !== 'POST' || url.pathname !== '/share-target') return;

    event.respondWith(
      (async () => {
        try {
          // A share from the OS has no referrer; refuse forms posted by other sites.
          const referrer = event.request.referrer;
          if (!referrer || new URL(referrer).origin === self.location.origin) {
            const form = await event.request.formData();
            const file = form.get('receipt');
            const cache = await caches.open('spendly-share-v1');
            await cache.delete('/__shared-receipt');
            if (file && typeof file !== 'string' && file.size) {
              await cache.put(
                '/__shared-receipt',
                new Response(file, { headers: { 'Content-Type': file.type || 'image/jpeg' } }),
              );
            }
          }
        } catch (err) {
          console.warn('[Share] Could not store the shared receipt:', err);
        }
        return Response.redirect('/share-receipt', 303);
      })(),
    );
  });
}
