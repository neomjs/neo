import fs                                    from 'node:fs';
import path                                  from 'node:path';
import {fileURLToPath}                       from 'node:url';
import {test, expect}                        from '../../fixtures.mjs';
import {readThemeDeclarations, resolveValue} from '../../../../buildScripts/util/check-theme-palette.mjs';

/**
 * @summary Whitebox E2E witness that the theme Workstation wears paints a floating component in every window: the
 * Close action's tooltip paints theme Blue Slate's tooltip values in the populated pop-out and in the main window, in
 * both schemes, on a fresh hover after each runtime switch.
 *
 * The pop-out loads no `Workspace.css`, and the main window has no tooltip rule of its own any more, so both windows
 * hold one expectation: the tooltip's roles (`background-surface-raised`, `text-default`) as theme Blue Slate's
 * `Global.css` declares them. The spec reads those values from the file, not from the running page, so a window that
 * never loaded the theme fails. Each reading also reports the role on the tooltip element, which tells a missing theme
 * from a missing binding.
 *
 * Runs in Playwright's default headless mode; the pop-out is a real second window either way.
 *
 * Run: NEO_AGENTOS_RUNTIME_ROOT=<abs path to neo-agent-brain> NEO_E2E_PORT=8153 \
 *      npx playwright test workstation/WorkstationProductPaletteNL -c test/playwright/playwright.config.e2e.mjs --workers=1
 */
const
    ITEM    = 'metrics', // the active leaf of the boot document's right-top tabs
    root    = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..'),
    theme   = readThemeDeclarations(fs.readFileSync(path.join(root, 'resources/css/theme-blue-slate/Global.css'), 'utf8')),
    asArray = value => Array.isArray(value) ? value : (value?.instances ?? value?.items ?? []),
    flatten = entries => asArray(entries).map(entry => ({id: entry.id, ...(entry.properties ?? entry)}));

/**
 * @summary What a role resolves to for one theme class and scheme, as theme Blue Slate's `Global.css` declares it.
 * @param {String} themeClass
 * @param {String} role
 * @returns {String}
 */
function themeRole(themeClass, role) {
    return resolveValue(`var(${role})`, new Map(theme.get(themeClass)), themeClass.endsWith('dark') ? 'dark' : 'light')
}

/**
 * @summary A colour as the page serializes a computed colour, so a declared value and a painted one compare.
 * @param {import('@playwright/test').Page} page
 * @param {String} color
 * @returns {Promise<String>}
 */
function computed(page, color) {
    return page.evaluate(value => {
        const probe = document.createElement('i');

        probe.style.color = value;
        document.body.append(probe);

        const result = getComputedStyle(probe).color;

        probe.remove();
        return result
    }, color)
}

/**
 * @summary Hovers a window's Close action afresh and reads its tooltip: painted colours, the role on the element and
 * the theme class the tooltip carries.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<Object>}
 */
async function readCloseTooltip(page) {
    const
        close   = page.locator('.workstation-viewport').getByRole('button', {name: /^close$/i}).first(),
        tooltip = page.locator('.neo-tooltip').filter({hasText: /^Close$/});

    await page.mouse.move(1, 1);
    await expect(tooltip).toBeHidden({timeout: 10000});
    await close.hover();
    await expect(tooltip).toBeVisible({timeout: 10000});

    return tooltip.evaluate(element => {
        const style = getComputedStyle(element);

        return {
            background: style.backgroundColor,
            color     : style.color,
            role      : style.getPropertyValue('--neo-color-background-surface-raised').trim(),
            theme     : [...element.classList].find(name => name.startsWith('neo-theme-'))
        }
    })
}

test.describe('Workstation — the theme paints the tooltip in every window (#22726)', () => {
    test.setTimeout(180000);
    test.use({viewport: {width: 1600, height: 900}});

    test('the main and the pop-out tooltip paint the theme after each switch', async ({page, neuralLink}) => {
        await page.goto('/apps/workstation/index.html');
        await page.waitForSelector('.workstation-dock-host',              {timeout: 60000});
        await page.waitForSelector('.neo-tab-header-button.neo-draggable', {timeout: 60000});

        const
            app         = await neuralLink.connectToApp('Workstation'),
            workspaceId = flatten(await app.findInstances({className: 'Workstation.view.Workspace'}, ['id']))[0]?.id,
            dockModel   = (await app.getComponent(workspaceId, ['dockModel'])).dockModel,
            nodeId      = Object.entries(dockModel.nodes || {}).find(([, node]) => node.type === 'tabs' && node.items?.includes(ITEM))?.[0],
            chrome      = await app.callMethod(workspaceId, 'getTabChromeIdentity', [nodeId]),
            action      = await app.callMethod(chrome.containerId, 'getAction', ['pop-out']),
            paneId      = await app.callMethod(workspaceId, 'getPaneIdentity', [ITEM]),
            popupOpened = page.waitForEvent('popup', {timeout: 30000});

        expect(action?.id, 'pop-out resolves on the live tab owner').toBeTruthy();

        // The pane owns DOM in the opener once its tab is active; the pop-out action then shows.
        await page.locator(`#${chrome.buttons[ITEM]}`).click();
        await expect(page.locator(`#${paneId}`)).toBeVisible({timeout: 10000});
        await expect(page.locator(`#${action.id}`)).toBeVisible({timeout: 10000});
        await page.locator(`#${action.id}`).click();

        const popup = await popupOpened;

        await popup.waitForSelector('.workstation-viewport', {timeout: 30000});
        await expect(popup.locator(`#${paneId}`), 'the pop-out renders the populated pane').toBeVisible({timeout: 15000});

        const receipts = [];

        for (const themeClass of ['neo-theme-blue-slate-dark', 'neo-theme-blue-slate-light', 'neo-theme-blue-slate-dark']) {
            if (receipts.length) {
                await page.locator('.workstation-theme-button').click()
            }

            for (const win of [page, popup]) {
                await expect.poll(() => win.evaluate(() =>
                    [...document.querySelector('.workstation-viewport').classList].find(name => name.startsWith('neo-theme-'))),
                {message: `the ${win === page ? 'main window' : 'pop-out'} switched to ${themeClass}`, timeout: 30000}).toBe(themeClass)
            }

            const
                expected = {background: themeRole(themeClass, '--neo-color-background-surface-raised'), color: themeRole(themeClass, '--neo-color-text-default')},
                main     = await readCloseTooltip(page),
                popOut   = await readCloseTooltip(popup),
                receipt  = {expected, main, popOut, theme: themeClass};

            receipts.push(receipt);

            for (const [name, win, reading] of [['main', page, main], ['pop-out', popup, popOut]]) {
                expect(reading.theme, `${themeClass}: the ${name} tooltip carries the live theme`).toBe(themeClass);
                expect(await computed(win, reading.role),
                    `${themeClass}: the ${name} tooltip's raised-surface role is the theme's, so the theme loaded there`)
                    .toBe(await computed(win, expected.background));
                expect(reading.background, `${themeClass}: the ${name} tooltip paints the theme's raised surface`)
                    .toBe(await computed(win, expected.background));
                expect(reading.color, `${themeClass}: and its default ink`).toBe(await computed(win, expected.color))
            }
        }

        console.log(`WORKSTATION_THEME_TOOLTIP ${JSON.stringify(receipts)}`);
        await test.info().attach('workstation-theme-tooltip', {body: JSON.stringify(receipts, null, 2), contentType: 'application/json'});

        expect(await app.callMethod(workspaceId, 'closeTearOutVessel', [{itemId: ITEM, windowName: `tearout-${ITEM}`}])).toBe(true)
    })
});
