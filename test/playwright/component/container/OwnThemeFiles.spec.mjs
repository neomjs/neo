import {expect, test} from '@playwright/test';

/**
 * @summary A new component appears once its own theme sheets are there, and the rest of the page goes on meanwhile.
 *
 * The sheet of `Neo.button.Base` is held back on its way to the page, as a slow line does it. Which updates wait, and which
 * payload draws what around them, is covered case by case in `unit/vdom/OwnThemeFiles.spec.mjs`.
 */
test.describe('Neo.container.Base: updates while a theme sheet is on its way', () => {
    let release, worker;

    /** @summary Runs code in the App worker, where `get` finds a component. */
    const run = code => worker.evaluate(`(async () => {const get = id => Neo.getComponent(id); ${code}})()`);

    test.beforeEach(async ({page}) => {
        const released = new Promise(resolve => {release = resolve});

        await page.route(/\/css\/.*\/button\/Base\.css/, async route => {
            await released;
            await route.continue()
        });

        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await expect(page.locator('#component-test-viewport')).toBeVisible();
        worker = page.workers().find(worker => worker.url().includes('/worker/App'));

        await run(`
            const box  = (id, ...items) => ({module: Neo.container.Base, id, items}),
                  text = id => ({module: Neo.component.Base, id, text: id});

            get('component-test-viewport').add(box('view',
                box('left', box('panel', {module: Neo.component.Base, id: 'field', tag: 'input'})),
                box('right', text('inner')),
                text('other')
            ));
            await get('view').mountedPromise;

            // A container keeps full depth from its creation until its first update
            for (const id of ['field', 'panel', 'left', 'inner', 'right', 'other', 'view']) {
                get(id).style = {minWidth: '1px'};
                await get(id).promiseUpdate()
            }
        `);

        // What the button looks like in the moment it appears
        await page.evaluate(() => {
            new MutationObserver(() => {
                const node = document.getElementById('late');

                window.firstCursor ??= node && getComputedStyle(node).cursor
            }).observe(document.body, {childList: true, subtree: true})
        });

        await run(`
            const {default: Button} = await import('/src/button/Base.mjs');
            get('right').add({module: Button, id: 'late', text: 'Late'})
        `)
    });

    test('its neighbours update, and it appears with its style', async ({page}) => {
        await run(`get('inner').text = 'inside'; get('other').text = 'beside'; get('view').cls = ['above']`);

        await expect(page.locator('#inner')).toHaveText('inside');
        await expect(page.locator('#other')).toHaveText('beside');
        await expect(page.locator('#view')).toHaveClass(/above/);
        await expect(page.locator('#late')).toHaveCount(0);

        release();
        await expect(page.locator('#right > #late')).toHaveText('Late');
        expect(await page.evaluate(() => window.firstCursor)).toBe('pointer')
    });

    test('what shares its container is drawn and told at once, also when a parent draws everything in the same moment', async ({page}) => {
        await run(`
            const {default: Button} = await import('/src/button/Base.mjs');

            get('view').updateDepth = -1;
            get('view').cls         = ['above'];
            get('left').add({module: Button, id: 'later', text: 'Later'});
            get('panel').cls = ['beside'];
            get('panel').promiseUpdate().then(() => {globalThis.isTold = true})
        `);

        await expect(page.locator('#panel')).toHaveClass(/beside/);
        await expect.poll(() => run('return globalThis.isTold')).toBe(true);
        await expect(page.locator('#later')).toHaveCount(0);

        release();
        await expect(page.locator('#left > #later')).toBeVisible()
    });

    test('a parent above it shows and hides other items at once', async ({page}) => {
        await run(`get('other').hidden = true`);
        await expect(page.locator('#other')).toHaveCount(0);

        await run(`get('view').add({module: Neo.component.Base, id: 'quick', text: 'has no sheet'})`);
        await expect(page.locator('#quick')).toBeVisible();
        await expect(page.locator('#late')).toHaveCount(0);

        release();
        await expect(page.locator('#right > #late')).toBeVisible();
        expect(await page.evaluate(() => [...document.getElementById('view').children].map(node => node.id))).toEqual(['left', 'right', 'quick'])
    });

    test('the container it belongs to can disappear before it comes', async ({page}) => {
        await run(`get('right').hidden = true`);
        await expect(page.locator('#right')).toHaveCount(0);

        release();
        await run(`get('right').hidden = false`);
        await expect(page.locator('#right > #late')).toBeVisible();
        await expect(page.locator('#right > #inner')).toBeVisible();
        expect(await page.evaluate(() => window.firstCursor)).toBe('pointer')
    });

    test('a panel that moves to it comes with its focused field, once', async ({page}) => {
        await page.locator('#field').fill('typed');
        await page.evaluate(() => {window.field = document.getElementById('field')});
        await run(`get('right').insert(0, get('panel')); get('left').cls = ['left-by-the-panel']; get('other').text = 'beside'`);

        await expect(page.locator('#other')).toHaveText('beside');
        await expect(page.locator('#left #field')).toBeFocused();

        release();
        await expect(page.locator('#right > #late')).toBeVisible();
        await expect(page.locator('#right #field')).toBeFocused();
        await expect(page.locator('#field')).toHaveValue('typed');
        expect(await page.evaluate(() => document.getElementById('field') === window.field)).toBe(true)
    })
});
