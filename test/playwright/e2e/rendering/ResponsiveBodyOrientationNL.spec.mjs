import {expect, test} from '../../fixtures.mjs';

/**
 * @summary Whitebox browser e2e for #22194: the Responsive plugin's `onResizeBody` must address
 * the window id from its registration (`me.owner.windowId`), not `me.appName`, so the
 * `neo-landscape` / `neo-portrait` body classes reach `document.body`.
 *
 * Red on current `dev`: Main refuses the app-name destination with `NEO_DEAD_PORT`, so the
 * classes never land. Green with the fix. AC-2 is the same run logging no
 * `PortDisconnectedError` / `NEO_DEAD_PORT`.
 */
test.describe('Responsive plugin body orientation classes (Neural Link)', () => {
    test('resizing between landscape and portrait swaps neo-landscape / neo-portrait on document.body', async ({page, neuralLink, workerErrors}) => {
        // Pre-existing wart, out of scope for #22194: `Responsive#construct` subscribes
        // `onOwnerMounted` to its owner's `mounted` event even though `Plugin.Base#construct`
        // already does, so installing the plugin on an already-mounted owner logs one
        // "Duplicate event handler attached" worker error. The double subscription is benign
        // (`onOwnerMounted` rebinds idempotently), but the suite's worker-error gate fails the
        // spec unless it is waived here.
        workerErrors.expect(/Duplicate event handler attached: mounted Button/);

        const errors = [];

        page.on('console', msg => {
            if (msg.type() === 'error') {
                errors.push(msg.text())
            }
        });

        page.on('pageerror', err => {
            errors.push(String(err?.message || err))
        });

        await page.setViewportSize({width: 1100, height: 650});
        await page.goto('/examples/button/base/index.html');

        const app     = await neuralLink.connectToApp('Neo.examples.button.base'),
              buttons = await app.queryComponent({className: 'Neo.button.Base'}, ['id']),
              button  = (Array.isArray(buttons) ? buttons : [buttons])
                  .find(b => !b.id.endsWith('__resetButton') && !b.id.endsWith('__switchThemeButton'));

        expect(button, 'the example button exists').toBeTruthy();

        // Setting `responsive` imports the Responsive plugin for the button; the plugin adds
        // `neo-responsive` to its owner on construct, so wait on that node, never a sleep.
        await app.setProperties(button.id, {responsive: {landscape: {cls: ['is-landscape']}}});
        await expect(page.locator('.neo-responsive')).toHaveCount(1, {timeout: 30000});

        const bodyCls = () => page.evaluate(() => document.body.className);

        // 1. Landscape: the body carries neo-landscape and drops neo-portrait
        await page.setViewportSize({width: 1150, height: 650});
        await expect.poll(bodyCls, {timeout: 15000}).toContain('neo-landscape');
        await expect.poll(bodyCls, {timeout: 15000}).not.toContain('neo-portrait');

        // 2. Portrait: the body carries neo-portrait and drops neo-landscape
        await page.setViewportSize({width: 620, height: 900});
        await expect.poll(bodyCls, {timeout: 15000}).toContain('neo-portrait');
        await expect.poll(bodyCls, {timeout: 15000}).not.toContain('neo-landscape');

        // 3. Back to landscape
        await page.setViewportSize({width: 1100, height: 650});
        await expect.poll(bodyCls, {timeout: 15000}).toContain('neo-landscape');
        await expect.poll(bodyCls, {timeout: 15000}).not.toContain('neo-portrait');

        // AC-2: no PortDisconnectedError / NEO_DEAD_PORT anywhere in the run
        const deadPort = errors.filter(text => text.includes('NEO_DEAD_PORT') || text.includes('PortDisconnectedError'));

        expect(deadPort, 'no NEO_DEAD_PORT / PortDisconnectedError in the run').toEqual([])
    })
});
