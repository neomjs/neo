import {expect, test} from '@playwright/test';

const events = '.neo-calendar-weekcomponent .neo-event';

/**
 * @summary Opens the calendar example in an App Worker of its own, from its class or from a saved view, until its events
 * can be dragged.
 * @param {Object}                             data
 * @param {String}                             data.baseURL
 * @param {import('@playwright/test').Browser} data.browser
 * @param {String}                             [data.saved] The JSON of the whole view
 * @returns {Promise<{app: import('@playwright/test').Worker, errors: String[], page: import('@playwright/test').Page, review: import('@playwright/test').Locator}>}
 */
async function open({baseURL, browser, saved}) {
    const errors = [],
          page   = await browser.newPage({baseURL, viewport: {width: 1440, height: 900}});

    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => message.type() === 'error' && errors.push(message.text()));

    await page.route('**/neo-config.json', async route => route.fulfill({
        json: {...await (await route.fetch()).json(), useAiClient: false, useSharedWorkers: false}
    }));

    saved && await page.route('**/calendar/basic/app.mjs', route => route.fulfill({
        contentType: 'text/javascript',
        body       : `import './MainContainer.mjs';
            export const onStart = () => Neo.app({mainView: JSON.parse(${JSON.stringify(saved)}), name: 'Neo.examples.calendar.basic'})`
    }));

    await page.goto('/examples/calendar/basic/index.html');

    const review = page.locator(events, {hasText: 'Design review'});

    // The week view scrolls to the current week once it is there, and its drag plugin loads later
    await expect(review).toBeInViewport();

    const app = page.workers().find(worker => worker.url().includes('/worker/App'));

    await expect.poll(() => app.evaluate(() => {
        const {weekComponent} = Object.values(Neo.apps)[0].mainView.getReference('calendar');

        return Neo.manager.DomEvent.items[weekComponent.id]?.['drag:start']?.length ?? 0
    })).toBeGreaterThan(0);

    return {app, errors, page, review}
}

/**
 * @summary Saves the whole view as an app does.
 * @param {import('@playwright/test').Worker} app
 * @returns {Promise<{missing: String[], saved: String}>}
 */
function save(app) {
    return app.evaluate(() => {
        const missing = [],
              saved   = JSON.stringify(Object.values(Neo.apps)[0].mainView.toConfig({missing}));

        return {missing, saved}
    })
}

test('an event that somebody dragged is in its new place when the saved calendar opens again', async ({baseURL, browser}) => {
    const original       = await open({baseURL, browser}),
          {page, review} = original,
          from           = await review.boundingBox(),
          {width}        = await page.locator('.neo-calendar-weekcomponent .neo-c-w-column').first().boundingBox(),
          x              = from.x + from.width / 2,
          y              = from.y + 12;

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + width, y, {steps: 15});
    await expect(page.locator('.neo-dragproxy')).toHaveCount(1);
    await page.mouse.up();
    await expect(page.locator('.neo-dragproxy')).toHaveCount(0);
    await expect.poll(async () => (await review.boundingBox()).x - from.x).toBeGreaterThan(width / 2);

    const {missing, saved} = await save(original.app),
          copy             = await open({baseURL, browser, saved});

    expect(missing).toEqual([]);
    expect(await copy.review.boundingBox()).toEqual(await review.boundingBox());
    expect((await copy.page.locator(events).allTextContents()).sort()).toEqual((await page.locator(events).allTextContents()).sort());
    expect((await save(copy.app)).saved).toBe(saved);
    expect([...original.errors, ...copy.errors]).toEqual([]);

    await page.close();
    await copy.page.close()
});
