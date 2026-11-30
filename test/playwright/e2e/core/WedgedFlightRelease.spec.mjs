import {expect, test} from '../../fixtures.mjs';

const ROOT = 'wedge-release-root';

/**
 * @summary The wedge release across the real worker round trip. Main withholds the write reply of one leaf's
 * flight, the way a lost reply would. Its yielded ancestor keeps waiting for that reply, and the updates queued
 * behind the ancestor that don't reach the wedged leaf land once the shortened watchdog reports the wedge.
 */
for (const useVdomWorker of [false, true]) {
    test(`a wedged reply releases the disjoint updates queued behind it (useVdomWorker: ${useVdomWorker})`, async ({page, workerErrors}) => {
        workerErrors.expect(/vdom update wedged/);

        await page.route('**/neo-config.json*', async route => {
            const response = await route.fetch();
            await route.fulfill({response, json: {...await response.json(), useSharedWorkers: false, useVdomWorker}})
        });
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.locator('#component-test-viewport').waitFor();

        let worker;
        await expect.poll(() => (worker = page.workers().find(item => /\/worker\/App\.mjs(?:\?|$)/.test(item.url())))).toBeTruthy();

        // A root container with a leaf to wedge, a sibling, and a branch two levels deep
        await worker.evaluate(rootId => {
            const Component = Neo.component.Base,
                  Container = Neo.container.Base,
                  leaf      = (name, text) => ({module: Component, id: `${rootId}-${name}`, text});

            Neo.manager.VDomUpdate.watchdogThreshold = 500;

            Neo.getComponent('component-test-viewport').add({module: Container, id: rootId, layout: null, items: [
                leaf('blocker', 'x0'),
                leaf('sibling', 'y0'),
                {module: Container, id: `${rootId}-branch`, layout: null, items: [
                    {module: Container, id: `${rootId}-deep`, layout: null, items: [leaf('cousin', 'z0')]}
                ]}
            ]})
        }, ROOT);
        await expect(page.locator(`#${ROOT}-cousin`)).toHaveText('z0');

        // Main holds every write that touches the blocker's node, without replying
        await page.evaluate(blockerId => {
            const manager  = Neo.worker.Manager,
                  original = manager.handleDomUpdate,
                  hold     = window.wedgeHold = {held: []};

            manager.handleDomUpdate = function(...args) {
                if ((args[1] || []).some(delta => (delta.id || delta.vnode?.id) === blockerId)) {
                    hold.held.push({receiver: this, args});
                    return
                }

                return original.apply(this, args)
            };

            hold.release = () => {
                manager.handleDomUpdate = original;
                hold.held.splice(0).forEach(({receiver, args}) => original.apply(receiver, args))
            }
        }, `${ROOT}-blocker`);

        const drive = changes => worker.evaluate(({rootId, changes}) => {
            const settles = globalThis.wedgeSettles ??= {};

            for (const [name, change] of changes) {
                const component = Neo.getComponent(name === 'root' ? rootId : `${rootId}-${name}`);

                change.text ? component.vdom.text = change.text : component.vdom.cls = change.cls;
                settles[name] = 0;
                component.promiseUpdate().then(() => settles[name]++, () => settles[name] += 100)
            }
        }, {rootId: ROOT, changes});

        const settles = () => worker.evaluate(() => ({...globalThis.wedgeSettles}));

        await drive([['blocker', {text: 'x1'}]]);
        await expect.poll(() => page.evaluate(() => window.wedgeHold.held.length)).toBe(1);

        await drive([
            ['root',    {cls : ['neo-container', 'root-after']}],
            ['sibling', {text: 'y1'}],
            ['cousin',  {text: 'z1'}],
            ['branch',  {cls : ['neo-container', 'branch-after']}]
        ]);

        // The root yielded to the held flight, and the three later updates boarded it
        expect(await worker.evaluate(rootId => {
            const root = Neo.getComponent(rootId);
            return {waits: root.needsVdomUpdate && !root.isVdomUpdating, merged: Neo.manager.VDomUpdate.getMergedChildIds(rootId)?.size}
        }, ROOT)).toEqual({waits: true, merged: 4});

        // After the watchdog, the three land on their own, while the root keeps waiting for the reply
        await expect(page.locator(`#${ROOT}-sibling`)).toHaveText('y1', {timeout: 5000});
        await expect(page.locator(`#${ROOT}-cousin`)).toHaveText('z1');
        await expect(page.locator(`#${ROOT}-branch`)).toHaveClass(/branch-after/);
        await expect(page.locator(`#${ROOT}`)).not.toHaveClass(/root-after/);
        await expect(page.locator(`#${ROOT}-blocker`)).toHaveText('x0');
        expect(await settles()).toEqual({blocker: 0, root: 0, sibling: 1, cousin: 1, branch: 1});
        expect(workerErrors.lines.filter(line => line.includes('vdom update wedged'))).toHaveLength(1);

        // The reply arrives late: the held flight lands, then the root, and each promise settles once
        await page.evaluate(() => window.wedgeHold.release());
        await expect(page.locator(`#${ROOT}-blocker`)).toHaveText('x1');
        await expect(page.locator(`#${ROOT}`)).toHaveClass(/root-after/);
        await expect.poll(settles).toEqual({blocker: 1, root: 1, sibling: 1, cousin: 1, branch: 1})
    });
}
