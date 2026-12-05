const driver = '../../test/playwright/component/apps/empty-viewport/loadThemeDriver.mjs';

let driverCount = 0;

/**
 * @summary Loads a theme into the page's window through the App Worker's theme registry, as a theme switch does.
 *
 * Boot loads only the theme a window paints first, so a spec that stamps another theme's class loads that theme
 * first: a theme class declares nothing while no sheet defines it.
 * @param {import('@playwright/test').Page} page
 * @param {String}                          theme
 * @param {String}                          [step] `start` returns once the load runs; `wait` awaits a started one
 * @returns {Promise<Boolean>} Whether the load (or with `start`, its start) resolved
 */
export async function loadTheme(page, theme, step='') {
    const {success} = await page.evaluate(({driver, n, step, theme}) => Neo.worker.App.loadModule({
        path: `${driver}?step=${step}&theme=${theme}&windowId=${Neo.worker.Manager.windowId}&n=${n}`
    }), {driver, n: ++driverCount, step, theme});

    return success
}
