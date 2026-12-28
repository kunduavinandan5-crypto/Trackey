importScripts("/share-target-sw.js");
importScripts("https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.sw.js");
try {
  importScripts("/sw.js");
} catch (e) {
  // Service worker fallback
}
