/**
 * @summary Holds the theme loads of the unit runtime's `Neo.currentWorker`: `canPaintTheme()` answers from the themes
 * every window paints and those a finished load painted in its own window, and each `loadThemeFiles()` call waits until
 * the spec finishes or fails it. No window paints anything, as the registry answers (`Neo.worker.App#canPaintTheme`).
 * `release()` restores the worker's own methods.
 * @param {String[]} painted The themes every window paints from the start
 * @returns {{loads: Object[], release: Function}} The loads in call order, each `{theme, windowId, finish(), fail(error)}`
 */
export function holdThemeLoads(painted) {
    const worker   = globalThis.Neo.currentWorker,
          original = {canPaintTheme: worker.canPaintTheme, loadThemeFiles: worker.loadThemeFiles},
          loaded   = new Map(),
          loads    = [];

    worker.canPaintTheme  = (windowId, theme) => windowId != null && (painted.includes(theme) || !!loaded.get(windowId)?.has(theme));
    worker.loadThemeFiles = (windowId, theme) => new Promise((resolve, reject) => {
        loads.push({theme, windowId, fail: reject, finish() {
            loaded.set(windowId, (loaded.get(windowId) || new Set()).add(theme));
            resolve()
        }})
    });

    return {loads, release() {Object.assign(worker, original)}}
}
