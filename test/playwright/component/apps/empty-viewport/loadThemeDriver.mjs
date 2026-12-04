/**
 * @module test/playwright/component/apps/empty-viewport/loadThemeDriver
 * @summary Loads one theme into one window from inside the App Worker, named by the module's own `theme` and
 * `windowId` query parameters.
 *
 * `Neo.worker.App#loadThemeFiles` runs in the App Worker, so `page.evaluate` on the main thread cannot call it.
 * `Neo.worker.App.loadModule()` imports this module there and awaits its top-level await: the reply says
 * `success: true` once the load resolved and `success: false` once it rejected. The caller adds a counter to the
 * query, which makes every call a new module URL, evaluated again rather than served from the import cache.
 */
const {searchParams} = new URL(import.meta.url);

await Neo.currentWorker.loadThemeFiles(searchParams.get('windowId'), searchParams.get('theme'))
