import {test, expect} from '../../fixtures.mjs';

const ENTRY = '/test/playwright/e2e/grid/fixtures/search-toolbar-localization/index.html';

/**
 * @summary Evaluates an expression inside the App SharedWorker through the browser CDP target.
 * @param {import('@playwright/test').Browser} browser
 * @param {String} expression
 * @returns {Promise<*>}
 */
async function evaluateInAppWorker(browser, expression) {
    const cdp           = await browser.newBrowserCDPSession(),
          {targetInfos} = await cdp.send('Target.getTargets'),
          worker        = targetInfos.find(info => info.type === 'shared_worker' && /worker\/App\.mjs/.test(info.url));

    if (!worker) {
        await cdp.detach();
        return null
    }

    const {sessionId} = await cdp.send('Target.attachToTarget', {targetId: worker.targetId, flatten: false}),
          reply       = new Promise(resolve => cdp.on('Target.receivedMessageFromTarget', ({message}) => {
              const data = JSON.parse(message);
              data.id === 1 && resolve(data.result)
          }));

    await cdp.send('Target.sendMessageToTarget', {
        sessionId,
        message: JSON.stringify({
            id    : 1,
            method: 'Runtime.evaluate',
            params: {expression, returnByValue: true}
        })
    });

    const {result} = await reply;

    await cdp.detach();

    return result.value
}

/**
 * @summary Mounted Chromium E2E suite proving `Neo.grid.SearchToolbar` localization, in-place filter-chip
 * reconciliation, live-open and lazily opened shared `Neo.tooltip.Base` synchronization across two locale roots
 * in one window, partial override precedence, regional fallback, and same-name SharedWorker isolation.
 *
 * Run: npx playwright test test/playwright/e2e/grid/SearchToolbarLocalization.spec.mjs -c test/playwright/playwright.config.e2e.mjs
 */
test.describe('Neo.grid.SearchToolbar localization & shared Tooltip live sync', () => {
    test.setTimeout(90000);
    test.use({viewport: {width: 1100, height: 760}});

    test('live locale switches preserve query/input/chip focus and DOM identity, sync open scope menu and open/lazy shared tooltips, honor overrides/regional fallback, and isolate same-name SharedWorker apps', async ({browser, context, page}) => {
        const consoleErrors = [];

        page.on('console', msg => msg.type() === 'error' && consoleErrors.push(`pageA: ${msg.text()}`));
        page.on('pageerror', err => consoleErrors.push(`pageA: ${err.message}`));

        // 1. Boot Primary A with Level-1 partial placeholder override + same-window second locale root
        await page.goto(`${ENTRY}?tag=A&override=1&multiApp=1`);

        const toolbar    = page.locator('#stl-toolbar-A'),
              input      = toolbar.locator('input'),
              caseButton = toolbar.locator('button[aria-pressed]'),
              scopeBtn   = toolbar.getByRole('button', {name: 'Grid columns', exact: true}),
              clearBtn   = toolbar.locator('.neo-grid-filter-clear'),
              chip       = toolbar.locator('.neo-grid-filter-entries button').first();

        await expect(input).toBeVisible({timeout: 30000});
        await expect(input).toHaveAttribute('placeholder', 'Find bookings');
        await expect(input).toHaveAttribute('aria-label', 'Search records');
        await expect(scopeBtn).toBeVisible();
        await expect(caseButton).toHaveText('Aa');
        await expect(caseButton).toHaveAttribute('aria-label', 'Match case');
        await expect(clearBtn).toHaveText('Clear filters');
        await expect(chip).toHaveAttribute('aria-label', 'Remove Title filter');
        await expect(toolbar).toContainText('Application restriction: State');

        // 2. Type query, toggle case pressed state, and focus <input> before switching locale
        await caseButton.click();
        await expect(caseButton).toHaveAttribute('aria-pressed', 'true');

        await input.click();
        await input.fill('Falcon');
        await expect(input).toHaveValue('Falcon');

        await page.evaluate(() => {
            window.__searchInputRef = document.querySelector('#stl-toolbar-A input')
        });
        expect(await page.evaluate(() => document.activeElement === window.__searchInputRef)).toBe(true);

        // Switch en -> de-AT (regional fallback to Engine de + app-exact clear override + Level-1 placeholder override)
        await evaluateInAppWorker(browser, 'globalThis.__stlTestApi.setLocale("A", "de-AT")');

        // Input value, exact DOM node identity, and focus survive; aria-label translates while placeholder override persists
        await expect(input).toHaveAttribute('aria-label', 'Datensätze durchsuchen');
        await expect(input).toHaveAttribute('placeholder', 'Find bookings');
        await expect(input).toHaveValue('Falcon');
        expect(await page.evaluate(() => ({
            sameNode   : document.querySelector('#stl-toolbar-A input') === window.__searchInputRef,
            stillActive: document.activeElement === window.__searchInputRef
        }))).toEqual({sameNode: true, stillActive: true});

        // Case button label, aria-label, and pressed state; scope button; app-exact clear button; restriction; chip
        await expect(caseButton).toHaveText('Gg');
        await expect(caseButton).toHaveAttribute('aria-label', 'Groß-/Kleinschreibung beachten');
        await expect(caseButton).toHaveAttribute('aria-pressed', 'true');
        await expect(toolbar.getByRole('button', {name: 'Tabellenspalten', exact: true})).toBeVisible();
        await expect(clearBtn).toHaveText('Filter leeren (AT)');
        await expect(toolbar).toContainText('Anwendungsbeschränkung: State');
        await expect(chip).toHaveAttribute('aria-label', 'Filter Title entfernen');

        // 3. Focus filter chip -> capture exact DOM node identity -> switch de-AT -> fr -> de -> verify DOM identity & activeElement survive
        await chip.focus();
        await page.evaluate(() => {
            window.__chipBtnRef = document.querySelector('#stl-toolbar-A .neo-grid-filter-entries button')
        });
        expect(await page.evaluate(() => document.activeElement === window.__chipBtnRef)).toBe(true);

        await evaluateInAppWorker(browser, 'globalThis.__stlTestApi.setLocale("A", "fr")');
        await expect(chip).toHaveAttribute('aria-label', 'Supprimer le filtre Title');
        await expect(chip).toContainText('Title : Falcon');
        expect(await page.evaluate(() => ({
            sameNode   : document.querySelector('#stl-toolbar-A .neo-grid-filter-entries button') === window.__chipBtnRef,
            stillActive: document.activeElement === window.__chipBtnRef
        }))).toEqual({sameNode: true, stillActive: true});

        // 4. Open scope menu while in French, then switch fr -> de WHILE THE MENU IS STILL OPEN
        await toolbar.getByRole('button', {name: 'Colonnes de la grille', exact: true}).click();
        const scopeMenu = page.locator('.neo-grid-search-scope-menu').filter({visible: true});

        await expect(scopeMenu).toBeVisible();
        await expect(scopeMenu).toContainText('Tous les champs');
        await expect(scopeMenu).toContainText('Tous les champs inclut des valeurs hors de cette grille');
        await expect(scopeMenu).toContainText('Opened (non recherchable)');

        await evaluateInAppWorker(browser, 'globalThis.__stlTestApi.setLocale("A", "de")');
        await expect(scopeMenu).toContainText('Tabellenspalten');
        await expect(scopeMenu).toContainText('Alle Datensatzfelder');
        await expect(scopeMenu).toContainText('Durchsucht auch Felder, die in dieser Tabelle nicht angezeigt werden');
        await expect(scopeMenu).toContainText('Opened (nicht durchsuchbar)');
        await expect(scopeMenu).toContainText('Suche in: Title, State');

        // Close scope menu via Escape and reopen to confirm reopened state stays German
        await page.keyboard.press('Escape');
        await expect(scopeMenu).toBeHidden();
        await toolbar.getByRole('button', {name: 'Tabellenspalten', exact: true}).click();
        await expect(scopeMenu).toBeVisible();
        await expect(scopeMenu).toContainText('Alle Datensatzfelder');
        await page.keyboard.press('Escape');
        await expect(scopeMenu).toBeHidden();

        // 5. Hover Match case button -> wait for shared Tooltip to paint in German ->
        //    switch de -> fr WITHOUT moving pointer -> already-open Tooltip updates immediately in place!
        await caseButton.hover();
        const sharedTooltip = page.locator('.neo-tooltip');

        await expect(sharedTooltip).toBeVisible();
        await expect(sharedTooltip).toHaveText('Groß-/Kleinschreibung beachten');

        await evaluateInAppWorker(browser, 'globalThis.__stlTestApi.setLocale("A", "fr")');
        await expect(sharedTooltip).toBeVisible();
        await expect(sharedTooltip).toHaveText('Respecter la casse');

        // Move pointer away (tooltip hides), switch fr -> en while closed, then re-hover -> subsequently opened tooltip renders English
        await page.mouse.move(5, 5);
        await expect(sharedTooltip).toBeHidden();

        await evaluateInAppWorker(browser, 'globalThis.__stlTestApi.setLocale("A", "en")');
        await caseButton.hover();
        await expect(sharedTooltip).toBeVisible();
        await expect(sharedTooltip).toHaveText('Match case');

        // 6. Two locale roots in one window sharing the window-scoped Tooltip singleton:
        //    Primary A is in English, while sibling root #stl-peer-A hosts a second GridContainer in French
        const peerToolbar    = page.locator('#stl-peer-toolbar-A'),
              peerCaseButton = peerToolbar.locator('button[aria-pressed]');

        await peerCaseButton.hover();
        await expect(sharedTooltip).toBeVisible();
        await expect(sharedTooltip).toHaveText('Respecter la casse');

        // Live switch on the same-window peer root updates the already-open shared tooltip while Primary A stays English
        await evaluateInAppWorker(browser, 'globalThis.__stlTestApi.setPeerLocale("A", "de")');
        await expect(sharedTooltip).toHaveText('Groß-/Kleinschreibung beachten');
        await expect(clearBtn).toHaveText('Clear filters');

        // Hovering Primary A's Match case button re-targets the SAME shared singleton to Primary A's English tooltip
        await caseButton.hover();
        await expect(sharedTooltip).toHaveText('Match case');

        // Leaving retires tooltip while peer root keeps only its own SearchToolbar and grid.View registered (zero tooltip leaks)
        await page.mouse.move(5, 5);
        await expect(sharedTooltip).toBeHidden();
        await expect.poll(() => evaluateInAppWorker(browser, 'globalThis.__stlTestApi.getState("A")?.peerComponentCount')).toBe(2);

        // 7. Same-name SharedWorker two-app isolation: open Page B in the same SharedWorker & switch Page B to German
        const pageB = await context.newPage();
        pageB.on('console', msg => msg.type() === 'error' && consoleErrors.push(`pageB: ${msg.text()}`));
        pageB.on('pageerror', err => consoleErrors.push(`pageB: ${err.message}`));

        try {
            await pageB.goto(`${ENTRY}?tag=B`);
            const toolbarB = pageB.locator('#stl-toolbar-B');

            await expect(toolbarB.locator('input')).toBeVisible({timeout: 30000});
            await expect(toolbarB.locator('.neo-grid-filter-clear')).toHaveText('Clear filters');

            const workerCheck = await evaluateInAppWorker(browser, 'globalThis.__stlTestApi.getState("B")');
            expect(workerCheck.appCount).toBe(2);

            await page.evaluate(() => {
                window.__deltasOnA = 0;
                window.__deltaListenerA = () => {window.__deltasOnA++};
                Neo.main.DeltaUpdates.on('update', window.__deltaListenerA)
            });

            await evaluateInAppWorker(browser, 'globalThis.__stlTestApi.setLocale("B", "de")');

            await expect(toolbarB.locator('input')).toHaveAttribute('placeholder', 'Datensätze suchen');
            await expect(toolbarB.locator('input')).toHaveAttribute('aria-label', 'Datensätze durchsuchen');
            await expect(toolbarB.locator('.neo-grid-filter-clear')).toHaveText('Filter zurücksetzen');
            await expect(toolbarB.getByRole('button', {name: 'Tabellenspalten', exact: true})).toBeVisible();

            // Primary A remained in English with zero cross-app deltas
            await expect(clearBtn).toHaveText('Clear filters');
            await expect(input).toHaveAttribute('aria-label', 'Search records');
            expect(await page.evaluate(() => window.__deltasOnA)).toBe(0);

            await page.evaluate(() => {
                Neo.main.DeltaUpdates.un('update', window.__deltaListenerA);
                delete window.__deltaListenerA
            })
        } finally {
            if (!pageB.isClosed()) {
                await pageB.close({runBeforeUnload: true})
            }
        }

        expect(consoleErrors).toEqual([])
    });

    test('detached overlays under document.body carry their locale owner lang and dir, follow live switches, isolate across owners/unowned targets, and leave documentElement untouched', async ({browser, page}) => {
        const consoleErrors = [];

        page.on('console', msg => msg.type() === 'error' && consoleErrors.push(`page: ${msg.text()}`));
        page.on('pageerror', err => consoleErrors.push(`page: ${err.message}`));

        await page.goto(`${ENTRY}?tag=A&multiApp=1`);

        const toolbar       = page.locator('#stl-toolbar-A'),
              caseButton    = toolbar.locator('button[aria-pressed]'),
              peerCaseBtn   = page.locator('#stl-peer-toolbar-A button[aria-pressed]'),
              unownedBtn    = page.locator('#stl-unowned-A'),
              sharedTooltip = page.locator('.neo-tooltip'),
              scopeMenu     = page.locator('.neo-grid-search-scope-menu').filter({visible: true});

        await expect(toolbar.locator('input')).toBeVisible({timeout: 30000});

        const initialDocState = await page.evaluate(() => ({
            dir      : document.documentElement.getAttribute('dir'),
            direction: getComputedStyle(document.documentElement).direction,
            lang     : document.documentElement.getAttribute('lang')
        }));

        // 1. Set Primary A to {locale: 'de', dir: 'rtl'} -> shared tooltip carries lang="de" and computed dir "rtl"
        await evaluateInAppWorker(browser, 'globalThis.__stlTestApi.setOwnerState("A", "primary", {dir: "rtl", locale: "de"})');
        await caseButton.hover();
        await expect(sharedTooltip).toBeVisible();
        await expect(sharedTooltip).toHaveText('Groß-/Kleinschreibung beachten');

        const tooltipDeRtl = await page.evaluate(() => {
            const el = document.querySelector('.neo-tooltip');
            return {
                dir      : el?.getAttribute('dir'),
                direction: el ? getComputedStyle(el).direction : null,
                lang     : el?.getAttribute('lang'),
                parentTag: el?.parentElement?.tagName
            }
        });
        expect(tooltipDeRtl).toEqual({
            dir      : 'rtl',
            direction: 'rtl',
            lang     : 'de',
            parentTag: 'BODY'
        });

        // Switch Primary A to {locale: 'en', dir: null} while the shared tooltip is shown
        await evaluateInAppWorker(browser, 'globalThis.__stlTestApi.setOwnerState("A", "primary", {dir: null, locale: "en"})');
        await expect(sharedTooltip).toHaveText('Match case');
        await expect.poll(() => page.evaluate(() => {
            const el = document.querySelector('.neo-tooltip');
            return {
                dir      : el?.getAttribute('dir'),
                direction: el ? getComputedStyle(el).direction : null,
                lang     : el?.getAttribute('lang')
            }
        })).toEqual({
            dir      : null,
            direction: initialDocState.direction,
            lang     : 'en'
        });

        await page.mouse.move(5, 5);
        await expect(sharedTooltip).toBeHidden();

        // 2. Set Primary A back to {locale: 'de', dir: 'rtl'}, open scope menu -> carries lang="de" & direction="rtl"
        await evaluateInAppWorker(browser, 'globalThis.__stlTestApi.setOwnerState("A", "primary", {dir: "rtl", locale: "de"})');
        await toolbar.getByRole('button', {name: 'Tabellenspalten', exact: true}).click();
        await expect(scopeMenu).toBeVisible();

        const menuDeRtl = await page.evaluate(() => {
            const el = document.querySelector('.neo-grid-search-scope-menu');
            return {
                dir      : el?.getAttribute('dir'),
                direction: el ? getComputedStyle(el).direction : null,
                lang     : el?.getAttribute('lang'),
                parentTag: el?.parentElement?.tagName
            }
        });
        expect(menuDeRtl).toEqual({
            dir      : 'rtl',
            direction: 'rtl',
            lang     : 'de',
            parentTag: 'BODY'
        });

        // Switch Primary A to {locale: 'en', dir: null} while the scope menu stays shown
        await evaluateInAppWorker(browser, 'globalThis.__stlTestApi.setOwnerState("A", "primary", {dir: null, locale: "en"})');
        await expect(scopeMenu).toContainText('All record fields');
        await expect.poll(() => page.evaluate(() => {
            const el = document.querySelector('.neo-grid-search-scope-menu');
            return {
                dir      : el?.getAttribute('dir'),
                direction: el ? getComputedStyle(el).direction : null,
                lang     : el?.getAttribute('lang')
            }
        })).toEqual({
            dir      : null,
            direction: initialDocState.direction,
            lang     : 'en'
        });

        await page.keyboard.press('Escape');
        await expect(scopeMenu).toBeHidden();

        // 3. Two locale owners in one window + unowned target: shared tooltip follows hovered owner and drops attrs on unowned target
        await evaluateInAppWorker(browser, 'globalThis.__stlTestApi.setOwnerState("A", "primary", {dir: "rtl", locale: "de"})');
        await evaluateInAppWorker(browser, 'globalThis.__stlTestApi.setOwnerState("A", "peer", {dir: "ltr", locale: "fr"})');

        await caseButton.hover();
        await expect(sharedTooltip).toBeVisible();
        await expect(sharedTooltip).toHaveText('Groß-/Kleinschreibung beachten');
        await expect.poll(() => page.evaluate(() => {
            const el = document.querySelector('.neo-tooltip');
            return {dir: el?.getAttribute('dir'), direction: el ? getComputedStyle(el).direction : null, lang: el?.getAttribute('lang')}
        })).toEqual({dir: 'rtl', direction: 'rtl', lang: 'de'});

        await peerCaseBtn.hover();
        await expect(sharedTooltip).toHaveText('Respecter la casse');
        await expect.poll(() => page.evaluate(() => {
            const el = document.querySelector('.neo-tooltip');
            return {dir: el?.getAttribute('dir'), direction: el ? getComputedStyle(el).direction : null, lang: el?.getAttribute('lang')}
        })).toEqual({dir: 'ltr', direction: 'ltr', lang: 'fr'});

        await unownedBtn.hover();
        await expect(sharedTooltip).toHaveText('Unowned tooltip');
        await expect.poll(() => page.evaluate(() => {
            const el = document.querySelector('.neo-tooltip');
            return {dir: el?.getAttribute('dir'), direction: el ? getComputedStyle(el).direction : null, lang: el?.getAttribute('lang')}
        })).toEqual({dir: null, direction: initialDocState.direction, lang: null});

        // 4. document.documentElement remains untouched throughout
        const finalDocState = await page.evaluate(() => ({
            dir : document.documentElement.getAttribute('dir'),
            lang: document.documentElement.getAttribute('lang')
        }));
        expect(finalDocState).toEqual({
            dir : initialDocState.dir,
            lang: initialDocState.lang
        });

        expect(consoleErrors).toEqual([])
    })
});
