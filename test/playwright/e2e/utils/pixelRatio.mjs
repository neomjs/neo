/**
 * @summary Puts a page onto a monitor of its own. `Emulation.setDeviceMetricsOverride` gives one page a pixel ratio while
 * the other pages of its browser context keep theirs, so two windows share their workers and lie on two monitors.
 */

/**
 * @summary Runs in the page before its own scripts: keeps its queries for a resolution, so {@link setRatio} can tell
 * them about a change. Hand it to `addInitScript()`.
 */
export const keepResolutionQueries = () => {
    const {matchMedia} = window;

    window.resolutionQueries = new Set();
    window.matchMedia        = media => {
        const query = matchMedia.call(window, media);

        media.includes('resolution') && window.resolutionQueries.add(query);
        return query
    }
};

/**
 * @summary Puts a window onto a monitor with another ratio. A real monitor and the browser's zoom change a media query
 * with the ratio. The emulation changes the ratio alone, so the event comes from here.
 * @param {Object} data
 * @param {Number} data.deviceScaleFactor
 * @param {import('@playwright/test').Page} data.page
 * @param {import('@playwright/test').CDPSession} data.session Of that page
 * @param {{height: Number, width: Number}} data.size
 * @returns {Promise<void>}
 */
export const setRatio = async ({deviceScaleFactor, page, session, size}) => {
    await session.send('Emulation.setDeviceMetricsOverride', {...size, deviceScaleFactor, mobile: false});
    await page.evaluate(() => {
        const queries = [...window.resolutionQueries ?? []].filter(query => !query.matches);

        queries.forEach(query => {
            window.resolutionQueries.delete(query);
            query.dispatchEvent(new Event('change'))
        })
    })
};
