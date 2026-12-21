import {test, expect} from '@playwright/test';

let createdIds = [];

/**
 * @summary Creates a toolbar inside the component-test viewport.
 * @param {Object} page
 * @param {Object} config
 * @returns {Promise<String>} The toolbar id
 */
async function createToolbar(page, config) {
    const result = await page.evaluate(async config => Neo.worker.App.createNeoInstance({
        importPath: '../toolbar/Base.mjs',
        ntype     : 'toolbar',
        parentId  : 'component-test-viewport',
        ...config
    }), config);

    if (!result.success) {
        throw new Error(`Toolbar creation failed: ${result.error.message}`)
    }

    createdIds.push(result.id);

    return result.id
}

/**
 * @summary Pins `keyboardNavigation` as a browser user meets it: real key presses, real focus.
 */
test.describe('Neo.toolbar.Base — keyboardNavigation', () => {
    test.beforeEach(async ({page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'})
    });

    test.afterEach(async ({page}) => {
        await page.evaluate(async ids => {
            for (const id of ids) {
                await Neo.worker.App.destroyNeoInstance(id)
            }
        }, createdIds);

        createdIds = []
    });

    test('arrow keys move focus between enabled buttons, and one button is a Tab stop', async ({page}) => {
        const id = await createToolbar(page, {
                  id                : 'kb-toolbar',
                  keyboardNavigation: true,
                  items             : [{text: 'One'}, {text: 'Two', disabled: true}, {text: 'Three'}]
              }),
              toolbar = page.getByRole('toolbar'),
              one     = toolbar.getByRole('button', {name: 'One'}),
              three   = toolbar.getByRole('button', {name: 'Three'});

        await expect(toolbar).toHaveAttribute('id', id);
        await expect(three, 'only the first button is a Tab stop').toHaveAttribute('tabindex', '-1');

        await one.focus();

        await page.keyboard.press('ArrowRight');
        await expect(three, 'the disabled button is skipped').toBeFocused();

        await page.keyboard.press('ArrowRight');
        await expect(one, 'navigation wraps').toBeFocused();

        await page.keyboard.press('End');
        await expect(three).toBeFocused();

        await page.keyboard.press('Home');
        await expect(one).toBeFocused()
    });

    test('a vertical toolbar navigates with the up and down arrows', async ({page}) => {
        await createToolbar(page, {
            id                : 'kb-toolbar-vertical',
            keyboardNavigation: true,
            layout            : {ntype: 'flexbox', align: 'center', direction: 'column', pack: 'start'},
            items             : [{text: 'Up'}, {text: 'Down'}]
        });

        const toolbar = page.getByRole('toolbar'),
              up      = toolbar.getByRole('button', {name: 'Up'}),
              down    = toolbar.getByRole('button', {name: 'Down'});

        await expect(down).toHaveAttribute('tabindex', '-1');
        await up.focus();

        await page.keyboard.press('ArrowRight');
        await expect(up, 'the cross axis does nothing').toBeFocused();

        await page.keyboard.press('ArrowDown');
        await expect(down).toBeFocused()
    });

    test('a retained route toolbar follows its painted axis after a viewport change', async ({page}) => {
        await page.setViewportSize({width: 390, height: 844});
        await createToolbar(page, {
            id                : 'kb-toolbar-adaptive',
            keyboardNavigation: true,
            items             : [
                {text: 'Home', route: 'kb-home'},
                {text: 'Search', route: 'kb-search'},
                {text: 'Account', route: 'kb-account'}
            ]
        });
        await page.addStyleTag({content: '@media (min-width: 800px) { #kb-toolbar-adaptive { flex-direction: column } }'});

        const toolbar = page.getByRole('toolbar'),
              home    = toolbar.getByRole('link', {name: 'Home'}),
              search  = toolbar.getByRole('link', {name: 'Search'}),
              account = toolbar.getByRole('link', {name: 'Account'}),
              start   = page.url();

        await expect(toolbar).toHaveCSS('flex-direction', 'row');
        await expect(search).toHaveAttribute('tabindex', '-1');
        await home.focus();
        await page.keyboard.press('ArrowRight');
        await expect(search).toBeFocused();

        const focusedNode = await search.evaluateHandle(node => node);

        try {
            await page.setViewportSize({width: 1024, height: 844});
            await expect(toolbar).toHaveCSS('flex-direction', 'column');
            expect(await search.evaluate((node, previous) => node === previous, focusedNode)).toBe(true);
            await expect(search).toBeFocused();

            await page.keyboard.press('ArrowRight');
            await expect(search, 'the old axis no longer moves focus').toBeFocused();

            await page.keyboard.press('ArrowDown');
            await expect(account).toBeFocused();
            await expect(page).toHaveURL(start);

            await page.keyboard.press('Enter');
            await expect(page).toHaveURL(/#kb-account$/);
            await page.goBack();
            await expect(page).toHaveURL(start)
        } finally {
            await focusedNode.dispose()
        }
    });

    test('without keyboardNavigation a toolbar keeps every button a Tab stop', async ({page}) => {
        const id    = await createToolbar(page, {id: 'plain-toolbar', items: [{text: 'First'}, {text: 'Second'}]}),
              root  = page.locator(`#${id}`),
              first = root.getByRole('button', {name: 'First'});

        await expect(first).toBeVisible();
        await expect(root).not.toHaveAttribute('role', 'toolbar');
        await expect(root.getByRole('button', {name: 'Second'})).not.toHaveAttribute('tabindex', '-1');

        await first.focus();
        await page.keyboard.press('ArrowRight');
        await expect(first).toBeFocused()
    });

    test('removing the active tab stop promotes a surviving button to tabindex 0', async ({page}) => {
        const id = await createToolbar(page, {
                  id                : 'kb-toolbar-remove-active',
                  keyboardNavigation: true,
                  items             : [
                      {id: 'kb-rm-one',   text: 'One'},
                      {id: 'kb-rm-two',   text: 'Two'},
                      {id: 'kb-rm-three', text: 'Three'}
                  ]
              }),
              toolbar = page.getByRole('toolbar'),
              one     = toolbar.getByRole('button', {name: 'One'}),
              two     = toolbar.getByRole('button', {name: 'Two'}),
              three   = toolbar.getByRole('button', {name: 'Three'});

        await expect(two).toHaveAttribute('tabindex', '-1');
        await one.focus();
        await page.keyboard.press('ArrowRight');
        await expect(two).toBeFocused();

        // Leave the toolbar so Two becomes the roving tab stop, then remove Two from the toolbar.
        await two.evaluate(node => node.blur());
        await expect(two).toHaveAttribute('tabindex', '0');
        await expect(one).toHaveAttribute('tabindex', '-1');

        await page.evaluate(() => Neo.worker.App.destroyNeoInstance('kb-rm-two'));

        await expect(two).toHaveCount(0);
        await expect(one).toHaveAttribute('tabindex', '0');
        await expect(three).toHaveAttribute('tabindex', '-1')
    });

    test('making the active tab stop inert promotes a surviving usable button reachable by Tab', async ({page}) => {
        const id = await createToolbar(page, {
                  id                : 'kb-toolbar-inert-active',
                  keyboardNavigation: true,
                  items             : [
                      {id: 'kb-inert-one',   text: 'One'},
                      {id: 'kb-inert-two',   text: 'Two'},
                      {id: 'kb-inert-three', text: 'Three'}
                  ]
              }),
              toolbar = page.locator(`#${id}`),
              one     = toolbar.getByRole('button', {name: 'One'}),
              two     = toolbar.getByRole('button', {name: 'Two'}),
              three   = toolbar.getByRole('button', {name: 'Three'});

        await expect(two).toHaveAttribute('tabindex', '-1');

        await page.evaluate(toolbarId => {
            const el     = document.getElementById(toolbarId),
                  before = document.createElement('button'),
                  after  = document.createElement('button');

            before.id          = 'kb-before-toolbar';
            before.textContent = 'Before';
            after.id           = 'kb-after-toolbar';
            after.textContent  = 'After';
            el.before(before);
            el.after(after)
        }, id);

        try {
            const before = page.locator('#kb-before-toolbar');

            await one.focus();
            await page.keyboard.press('ArrowRight');
            await expect(two).toBeFocused();

            // Leave the toolbar so Two is the roving tab stop, then make Two inert and mutate a sibling descendant.
            await before.focus();
            await expect(two).toHaveAttribute('tabindex', '0');
            await expect(one).toHaveAttribute('tabindex', '-1');

            await page.evaluate(() => {
                document.getElementById('kb-inert-two').inert = true;
                document.getElementById('kb-inert-three').appendChild(document.createElement('span'))
            });

            await expect(one).toHaveAttribute('tabindex', '0');
            await expect(two).toHaveAttribute('tabindex', '-1');
            await expect(three).toHaveAttribute('tabindex', '-1');

            await before.focus();
            await page.keyboard.press('Tab');
            await expect(one).toBeFocused()
        } finally {
            await page.evaluate(() => {
                document.getElementById('kb-before-toolbar')?.remove();
                document.getElementById('kb-after-toolbar')?.remove()
            })
        }
    });

    test('disabling or making the active tab stop inert in place promotes a sibling without childList mutations', async ({page}) => {
        const id = await createToolbar(page, {
                  id                : 'kb-toolbar-disable-active',
                  keyboardNavigation: true,
                  items             : [
                      {id: 'kb-dis-one',   text: 'One'},
                      {id: 'kb-dis-two',   text: 'Two'},
                      {id: 'kb-dis-three', text: 'Three'}
                  ]
              }),
              toolbar = page.locator(`#${id}`),
              one     = toolbar.getByRole('button', {name: 'One'}),
              two     = toolbar.getByRole('button', {name: 'Two'}),
              three   = toolbar.getByRole('button', {name: 'Three'});

        await expect(one).toHaveAttribute('tabindex', '0');
        await expect(two).toHaveAttribute('tabindex', '-1');
        await expect(three).toHaveAttribute('tabindex', '-1');

        await page.evaluate(toolbarId => {
            const el     = document.getElementById(toolbarId),
                  before = document.createElement('button');

            before.id          = 'kb-before-disable-toolbar';
            before.textContent = 'Before';
            el.before(before)
        }, id);

        try {
            const before = page.locator('#kb-before-disable-toolbar');

            // Disable the initial roving tab stop (One) in place — zero clicks, ripples, or childList changes.
            await page.evaluate(() => Neo.worker.App.setConfigs({disabled: true, id: 'kb-dis-one'}));

            await expect(one).toBeDisabled();
            await expect(one).toHaveAttribute('tabindex', '-1');
            await expect(two).toHaveAttribute('tabindex', '0');
            await expect(three).toHaveAttribute('tabindex', '-1');

            await before.focus();
            await page.keyboard.press('Tab');
            await expect(two).toBeFocused();

            // Re-enabling One must leave a single roving tab stop on Two (no duplicate tabindex="0").
            await before.focus();
            await page.evaluate(() => Neo.worker.App.setConfigs({disabled: false, id: 'kb-dis-one'}));

            await expect(one).toBeEnabled();
            await expect(one).toHaveAttribute('tabindex', '-1');
            await expect(two).toHaveAttribute('tabindex', '0');
            await expect(three).toHaveAttribute('tabindex', '-1');

            // Making the active tab stop (Two) inert in place with zero childList changes promotes One.
            await page.evaluate(() => {document.getElementById('kb-dis-two').inert = true});

            await expect(one).toHaveAttribute('tabindex', '0');
            await expect(two).toHaveAttribute('tabindex', '-1');
            await expect(three).toHaveAttribute('tabindex', '-1');

            await before.focus();
            await page.keyboard.press('Tab');
            await expect(one).toBeFocused()
        } finally {
            await page.evaluate(() => {
                document.getElementById('kb-before-disable-toolbar')?.remove()
            })
        }
    })
});
