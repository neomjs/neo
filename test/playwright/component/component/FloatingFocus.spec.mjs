import {expect, test} from '../../fixtures.mjs';

/**
 * A menu or a dialog takes the caret with it, because the visitor opened it. These three appear on their own while
 * somebody types, and each holds something which can take the focus.
 */
test.describe('Neo.component.Base#focusOnMount: what appears on its own leaves the caret in the field', () => {
    let app, field;

    test.beforeEach(async ({neo, page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});

        await neo.createComponent({
            clearable : false,
            id        : 'caret-field',
            importPath: '../form/field/Text.mjs',
            ntype     : 'textfield',
            parentId  : 'component-test-viewport'
        });

        app   = page.workers().find(worker => worker.url().includes('/worker/App'));
        field = page.locator('#caret-field__input');

        await field.pressSequentially('Dra')
    });

    /**
     * @summary Waits until the component stands there and everything its mount sent has arrived in the window.
     * @param {import('@playwright/test').Locator} node Root node of the component which appeared
     * @returns {Promise<void>}
     */
    async function mounted(node) {
        await expect(node).toBeVisible();

        const id = await node.getAttribute('id');

        await expect.poll(() => app.evaluate(id => Neo.getComponent(id).mounted, id)).toBe(true);
        await app.evaluate(id => Neo.main.DomAccess.getBoundingClientRect({id, windowId: Neo.getComponent(id).windowId}), id)
    }

    /**
     * @summary Types on once the component stands there.
     * @param {import('@playwright/test').Page} page
     * @param {import('@playwright/test').Locator} node Root node of the component which appeared
     * @returns {Promise<void>}
     */
    async function typeOn(page, node) {
        await mounted(node);
        await page.keyboard.type('ft');
        await expect(field).toHaveValue('Draft');
        await expect(field).toBeFocused()
    }

    for (const [cause, narrow] of [
        ['its container gets narrower', ({neo})  => neo.setConfig('caret-tabs', {width: 240})],
        ['the window gets narrower',    ({page}) => page.setViewportSize({height: 600, width: 240})]
    ]) {
        test(`the "More tabs" button, when ${cause}`, async ({neo, page}) => {
            await neo.loadModule('../tab/plugin/Overflow.mjs');
            await neo.createComponent({
                headerToolbar: {plugins: [{ntype: 'plugin-tab-overflow'}]},
                height       : 200,
                id           : 'caret-tabs',
                importPath   : '../tab/Container.mjs',
                items        : ['Orders', 'Invoices', 'Archive', 'Customers', 'Reports'].map(text => ({header: {text}, ntype: 'component', text})),
                ntype        : 'tab-container',
                parentId     : 'component-test-viewport'
            });
            await expect(page.getByRole('tab')).toHaveCount(5);

            await narrow({neo, page});
            await typeOn(page, page.locator('.neo-tab-overflow-control'))
        })
    }

    test('a toast, whose action the keyboard still reaches', async ({neo, page}) => {
        const toast = page.locator('.neo-toast');

        await neo.loadModule('../component/Toast.mjs');
        await neo.loadModule('../manager/Toast.mjs');
        await app.evaluate(() => {
            const {appName, windowId} = Neo.getComponent('caret-field');

            Neo.toast({action: {handler() {}, text: 'Undo'}, appName, msg: 'Draft saved', removeDelay: 0, windowId})
        });

        await typeOn(page, toast);

        await page.keyboard.press('Tab');
        await expect(toast.getByRole('button', {name: 'Undo'})).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(toast).toHaveCount(0)
    });

    test('a tooltip, whose link the pointer still reaches', async ({neo, page}) => {
        const target  = page.locator('#caret-target'),
              tooltip = page.locator('.neo-tooltip');

        await neo.createComponent({
            id        : 'caret-target',
            importPath: '../button/Base.mjs',
            ntype     : 'button',
            parentId  : 'component-test-viewport',
            text      : 'Publish',
            tooltip   : {html: '<span>Two <a href="#checks">checks</a> are red</span>', showDelay: 0}
        });

        await target.hover();
        await typeOn(page, tooltip);

        await tooltip.getByRole('link').click();
        await expect(page).toHaveURL(/#checks$/);

        // By keyboard: the button which was reached stays the one that Enter presses
        await page.keyboard.press('Escape');
        await expect(tooltip).toHaveCount(0);
        await field.focus();
        await page.keyboard.press('Tab');
        await mounted(tooltip);
        await expect(target).toBeFocused()
    })
});
