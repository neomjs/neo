import {test, expect} from '@playwright/test';

const THEMES = ['neo-theme-neo-light', 'neo-theme-neo-dark'];

/**
 * @param {import('@playwright/test').Page} page
 * @param {String[]} themes
 */
async function bootViewport(page, themes = THEMES) {
    await page.route('**/empty-viewport/neo-config.json', async route => {
        const response = await route.fetch();
        await route.fulfill({json: {...await response.json(), themes}})
    });
    await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
    await expect(page.locator('#component-test-viewport')).toBeAttached()
}

/**
 * Resolves the active theme's exact browser-serialized values for `background-surface`,
 * `background-surface-raised`, and `elevation-1` on `#component-test-viewport`.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{elevation: String, raised: String, surface: String}>}
 */
function readThemeRoles(page) {
    return page.locator('#component-test-viewport').evaluate(host => {
        const probe = document.createElement('div');
        host.appendChild(probe);

        probe.style.backgroundColor = 'var(--neo-color-background-surface)';
        const surface = getComputedStyle(probe).backgroundColor;

        probe.style.backgroundColor = 'var(--neo-color-background-surface-raised)';
        probe.style.boxShadow       = 'var(--neo-elevation-1)';
        const style     = getComputedStyle(probe),
              raised    = style.backgroundColor,
              elevation = style.boxShadow;

        probe.remove();
        return {elevation, raised, surface}
    })
}

/**
 * @param {import('@playwright/test').Page} page
 * @param {String} id
 * @returns {Promise<{backgroundColor: String, boxShadow: String, className: String}>}
 */
function readPaint(page, id) {
    return page.locator(`#${id}`).evaluate(el => {
        const style = getComputedStyle(el);
        return {
            backgroundColor: style.backgroundColor,
            boxShadow      : style.boxShadow,
            className      : el.className
        }
    })
}

test('Container, Panel, and Toolbar paint raised fill and elevation in both Neo schemes and toggle live without remount', async ({page}) => {
    await bootViewport(page);

    const ids = await page.evaluate(async () => {
        const host = await Neo.worker.App.createNeoInstance({
            importPath: '../container/Base.mjs',
            ntype     : 'container',
            parentId  : 'component-test-viewport',
            style     : {'--neo-toolbar-background-color': 'var(--neo-color-background-surface)'},
            width     : 260
        });
        const container = await Neo.worker.App.createNeoInstance({
            importPath: '../container/Base.mjs',
            ntype     : 'container',
            parentId  : host.id,
            height    : 60,
            raised    : true,
            width     : 200
        });
        const panel = await Neo.worker.App.createNeoInstance({
            importPath: '../container/Panel.mjs',
            ntype     : 'panel',
            parentId  : host.id,
            headers   : [{dock: 'top', text: 'Header'}],
            height    : 100,
            raised    : true,
            width     : 220
        });
        const toolbar = await Neo.worker.App.createNeoInstance({
            importPath: '../toolbar/Base.mjs',
            ntype     : 'toolbar',
            parentId  : host.id,
            raised    : true,
            width     : 220
        });

        return {container: container.id, panel: panel.id, toolbar: toolbar.id}
    });

    await page.locator(`#${ids.container}`).evaluate(el => {el.dataset.mountToken = 'alive'});

    for (const theme of THEMES) {
        await page.evaluate(theme => Neo.worker.App.setConfigs({id: 'component-test-viewport', theme}), theme);
        await expect(page.locator('#component-test-viewport')).toHaveClass(new RegExp(theme));

        const expected = await readThemeRoles(page);
        expect(expected.raised).not.toBe(expected.surface);
        expect(expected.elevation).not.toBe('none');

        for (const id of Object.values(ids)) {
            await expect.poll(() => readPaint(page, id)).toMatchObject({
                backgroundColor: expected.raised,
                boxShadow      : expected.elevation
            })
        }

        for (const id of [ids.container, ids.toolbar]) {
            await page.evaluate(id => Neo.worker.App.setConfigs({id, raised: false}), id);
            await expect.poll(() => readPaint(page, id)).toMatchObject({
                backgroundColor: expected.surface,
                boxShadow      : 'none'
            });

            await page.evaluate(id => Neo.worker.App.setConfigs({id, raised: true}), id);
            await expect.poll(() => readPaint(page, id)).toMatchObject({
                backgroundColor: expected.raised,
                boxShadow      : expected.elevation
            })
        }

        expect(await page.locator(`#${ids.container}`).evaluate(el => el.dataset.mountToken)).toBe('alive')
    }
});

test('Panel docked toolbars on all four sides take raised independently, and nested containers obey ground/bar rules', async ({page}) => {
    await bootViewport(page);

    const ids = await page.evaluate(async () => {
        const panel = await Neo.worker.App.createNeoInstance({
            importPath: '../container/Panel.mjs',
            ntype     : 'panel',
            parentId  : 'component-test-viewport',
            height    : 220,
            style     : {'--neo-toolbar-background-color': 'var(--neo-color-background-surface)'},
            width     : 320,
            headers   : [
                {dock: 'top',    id: 'dock-bar-top',    text: 'Top'},
                {dock: 'right',  id: 'dock-bar-right',  text: 'Right'},
                {dock: 'bottom', id: 'dock-bar-bottom', text: 'Bottom'},
                {dock: 'left',   id: 'dock-bar-left',   text: 'Left'}
            ],
            items: [{ntype: 'component', text: 'Panel body'}]
        });

        const raisedHost = await Neo.worker.App.createNeoInstance({
            importPath: '../container/Base.mjs',
            ntype     : 'container',
            parentId  : 'component-test-viewport',
            height    : 120,
            raised    : true,
            width     : 260,
            items     : [{
                ntype : 'container',
                id    : 'nested-layout-plain',
                height: 40
            }, {
                ntype : 'container',
                id    : 'nested-layout-scoped',
                height: 40,
                theme : 'neo-theme-neo-dark'
            }, {
                ntype : 'container',
                id    : 'nested-raised-child',
                height: 40,
                raised: true
            }]
        });

        const hostBar = await Neo.worker.App.createNeoInstance({
            importPath: '../toolbar/Base.mjs',
            ntype     : 'toolbar',
            parentId  : 'component-test-viewport',
            style     : {'--neo-toolbar-background-color': 'var(--neo-color-background-surface)'},
            width     : 260,
            items     : [{
                ntype : 'container',
                id    : 'bar-nested-plain',
                height: 28,
                width : 80
            }, {
                ntype : 'container',
                id    : 'bar-nested-raised',
                height: 28,
                raised: true,
                width : 80
            }]
        });

        return {
            bars      : ['dock-bar-top', 'dock-bar-right', 'dock-bar-bottom', 'dock-bar-left'],
            hostBar   : hostBar.id,
            panel     : panel.id,
            raisedHost: raisedHost.id
        }
    });

    for (const theme of THEMES) {
        await page.evaluate(theme => {
            Neo.worker.App.setConfigs({id: 'component-test-viewport', theme});
            Neo.worker.App.setConfigs({id: 'nested-layout-scoped', theme})
        }, theme);
        await expect(page.locator('#component-test-viewport')).toHaveClass(new RegExp(theme));

        const expected = await readThemeRoles(page);

        for (const activeId of ids.bars) {
            await page.evaluate(id => Neo.worker.App.setConfigs({id, raised: true}), activeId);

            await expect.poll(() => readPaint(page, activeId)).toMatchObject({
                backgroundColor: expected.raised,
                boxShadow      : expected.elevation
            });

            for (const siblingId of ids.bars.filter(id => id !== activeId)) {
                await expect.poll(() => readPaint(page, siblingId)).toMatchObject({
                    backgroundColor: expected.surface,
                    boxShadow      : 'none'
                })
            }

            await page.evaluate(id => Neo.worker.App.setConfigs({id, raised: false}), activeId)
        }

        await expect.poll(() => readPaint(page, 'nested-layout-plain')).toMatchObject({
            backgroundColor: 'rgba(0, 0, 0, 0)',
            boxShadow      : 'none'
        });
        await expect.poll(() => readPaint(page, 'nested-layout-scoped')).toMatchObject({
            backgroundColor: 'rgba(0, 0, 0, 0)',
            boxShadow      : 'none'
        });
        await expect.poll(() => readPaint(page, 'nested-raised-child')).toMatchObject({
            backgroundColor: expected.raised,
            boxShadow      : expected.elevation
        });

        await expect.poll(() => readPaint(page, 'bar-nested-plain')).toMatchObject({
            backgroundColor: 'rgba(0, 0, 0, 0)',
            boxShadow      : 'none'
        });
        await expect.poll(() => readPaint(page, 'bar-nested-raised')).toMatchObject({
            backgroundColor: expected.raised,
            boxShadow      : expected.elevation
        })
    }
});
