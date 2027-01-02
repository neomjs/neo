import {expect, test} from '../../fixtures.mjs';

/**
 * @summary Verifies a version round trip through the active registration or the browser's controller.
 * @param {import('@playwright/test').Page} page
 * @param {Boolean} controlled
 * @returns {Promise<String>} Version reported by the active worker
 */
async function checkWorker(page, controlled) {
    await page.waitForFunction(() => !!globalThis.Neo?.worker?.Manager?.getWorker('service'));

    const result = await page.evaluate(async () => {
        const manager      = Neo.worker.Manager,
              registration = await navigator.serviceWorker.ready,
              reply        = await manager.promiseMessage('service', {action: 'getVersion'});

        return {
            active    : manager.getWorker('service') === registration.active,
            controlled: !!navigator.serviceWorker.controller,
            version   : reply.version
        }
    });

    expect(result).toEqual({active: true, controlled, version: expect.stringMatching(/\S/)});
    return result.version
}

test('first service worker activation leaves an edited window alone and controls the next navigation', async ({context, page}) => {
    const board = '/examples/board/salesPipeline/index.html',
          total = page.locator('.neo-board-column-summary').nth(2);

    await context.route('**/examples/board/salesPipeline/neo-config.json', async route => {
        const response = await route.fetch();

        await route.fulfill({response, json: {...await response.json(), useAiClient: false}})
    });
    await context.addInitScript(() => {
        sessionStorage.documentLoads = Number(sessionStorage.documentLoads || 0) + 1;
        navigator.serviceWorker.addEventListener('controllerchange', () => sessionStorage.controllerChanged = 'yes')
    });

    await page.goto(board);
    await expect(total).toHaveText('$34,000');
    expect(await page.evaluate(async () => !!await navigator.serviceWorker.getRegistration())).toBe(false);
    await page.getByRole('button', {name: 'Advance Harbor Museum'}).click();
    await expect(total).toHaveText('$52,000');

    const registering = await context.newPage();

    await registering.goto('/examples/component/helix/index.html');
    await expect(registering.getByText('Helix Controls', {exact: true})).toBeVisible();

    const version = await checkWorker(registering, false),
          next    = await context.newPage();

    await next.goto(board);
    await expect(next.locator('.neo-board-column-summary').nth(2)).toHaveText('$34,000');
    expect(await checkWorker(next, true)).toBe(version);

    for (const original of [page, registering]) {
        expect(await original.evaluate(() => [
            sessionStorage.documentLoads, sessionStorage.controllerChanged, !!navigator.serviceWorker.controller
        ])).toEqual(['1', undefined, false])
    }

    await expect(total).toHaveText('$52,000');
    await page.getByRole('button', {name: 'Reset', exact: true}).click();
    await expect(total).toHaveText('$34,000')
});
