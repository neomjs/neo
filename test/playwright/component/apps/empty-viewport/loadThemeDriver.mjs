/**
 * @module test/playwright/component/apps/empty-viewport/loadThemeDriver
 * @summary Loads one theme into one window from inside the App Worker, named by the module's own `theme` and
 * `windowId` query parameters.
 *
 * `Neo.worker.App#loadThemeFiles` runs in the App Worker, so `page.evaluate` on the main thread cannot call it.
 * `Neo.worker.App.loadModule()` imports this module there and awaits its top-level await: the reply says
 * `success: true` once the load resolved and `success: false` once it rejected. With `step=start` the module only
 * starts the load and returns, so a spec can act while it runs; `step=wait` then awaits that load. The caller adds a
 * counter to the query, which makes every call a new module URL, evaluated again rather than served from the import
 * cache.
 */
const {searchParams} = new URL(import.meta.url),
      step           = searchParams.get('step');

if (step === 'start') {
    globalThis.themeLoad = Neo.currentWorker.loadThemeFiles(searchParams.get('windowId'), searchParams.get('theme'));
    // The rejection reaches the `wait` step; this branch only keeps it from counting as unhandled meanwhile
    globalThis.themeLoad.catch(() => {})
} else if (step === 'wait') {
    await globalThis.themeLoad
} else {
    await Neo.currentWorker.loadThemeFiles(searchParams.get('windowId'), searchParams.get('theme'))
}
