/**
 * @summary Holds the theme loads of the unit runtime's `Neo.currentWorker`: `canPaintTheme()` answers from a set of
 * painted themes, and each `loadThemeFiles()` call waits until the spec finishes or fails it. Finishing a load paints
 * its theme in every window. No window paints anything, as the registry answers (`Neo.worker.App#canPaintTheme`).
 * `release()` restores the worker's own methods.
 * @param {String[]} painted The themes every window paints from the start
 * @returns {{loads: Object[], release: Function}} The loads in call order, each `{theme, windowId, finish(), fail(error)}`
 */
export function holdThemeLoads(painted) {
    const worker   = globalThis.Neo.currentWorker,
          original = {canPaintTheme: worker.canPaintTheme, loadThemeFiles: worker.loadThemeFiles},
          themes   = new Set(painted),
          loads    = [];

    worker.canPaintTheme  = (windowId, theme) => windowId != null && themes.has(theme);
    worker.loadThemeFiles = (windowId, theme) => new Promise((resolve, reject) => {
        loads.push({theme, windowId, fail: reject, finish() {themes.add(theme); resolve()}})
    });

    return {loads, release() {Object.assign(worker, original)}}
}
