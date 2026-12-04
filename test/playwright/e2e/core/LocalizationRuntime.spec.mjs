import {test, expect} from '../../fixtures.mjs';

const ENTRY = '/test/playwright/e2e/core/fixtures/localization-runtime/index.html';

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
 * @summary Mounted Chromium E2E suite verifying Engine runtime localization contracts:
 * - Same-name two-app SharedWorker isolation with zero cross-app deltas (AC-6a)
 * - Explicitly shared companion provider synchronization (AC-6b)
 * - Pooled `Grid.Row` recycling from record A to record B across live locale switches + `destroy()` 0-leak teardown (AC-3, AC-6c)
 * - Popup close + surviving component cross-window move + subsequent switch & normal rerender (AC-6d)
 * - Owning view `lang` updates, explicit `dir` preservation, and untouched host `document.documentElement` (AC-6e)
 * - Opt-in VDom Worker (`useVdomWorker: true`) zero `i18n` payload/VNode/DOM leakage + `static: true` dev diagnostic (AC-4, AC-5)
 *
 * Run: npx playwright test test/playwright/e2e/core/LocalizationRuntime.spec.mjs -c test/playwright/playwright.config.e2e.mjs
 */
test.describe('Neo.localization runtime & App-Worker VDOM i18n boundary (#23255)', () => {
    test.setTimeout(90000);
    test.use({viewport: {width: 960, height: 700}});

    test('same-name SharedWorker isolation, companion sharing, pooled Grid.Row recycling, cross-window move, lang/dir, and opt-in VDom Worker zero-leakage', async ({browser, context, page}) => {
        const consoleErrors = [];

        page.on('console', msg => msg.type() === 'error' && consoleErrors.push(`pageA: ${msg.text()}`));
        page.on('pageerror', err => consoleErrors.push(`pageA: ${err.message}`));

        // 1. Boot Primary A (same appName, unset dir, 80-row pooled grid, static: true probe)
        await page.goto(`${ENTRY}?mode=primary&tag=A&grid=1&staticProbe=1`);
        await expect(page.locator('#loc-heading-A')).toHaveText('Workspace A', {timeout: 30000});
        await expect(page.locator('#loc-heading-A')).toHaveAttribute('aria-label', 'Workspace region A');
        await expect(page.locator('#loc-count-A')).toHaveText('2 bookings');
        await expect(page.locator('#loc-override-A')).toHaveText('Pinned A');
        await expect(page.locator('#loc-grid-A .loc-status-badge').first()).toBeVisible({timeout: 30000});

        // Verify opt-in VDom Worker active, zero i18n leaked in DOM or worker payload, and static: true diagnostic fired
        const initStateA = await evaluateInAppWorker(browser, 'globalThis.__locTestApi.getState("A")');
        expect(initStateA.hasVdomWorker).toBe(true);
        expect(initStateA.payloadAudit.createCalls).toBeGreaterThan(0);
        expect(initStateA.payloadAudit.leakedInCreate).toBe(0);
        expect(initStateA.payloadAudit.leakedInUpdate).toBe(0);
        expect(initStateA.diagnostics.some(d => d.code === 'I18N_STATIC_ANCESTOR' && d.nodeId === 'loc-static-leaf-A')).toBe(true);
        expect(await page.locator('[i18n]').count()).toBe(0);

        // Verify Primary A root lang="en", unset dir stays omitted, and host document.documentElement untouched
        await expect(page.locator('#loc-root-A')).toHaveAttribute('lang', 'en');
        expect(await page.locator('#loc-root-A').getAttribute('dir')).toBeNull();
        expect(await page.evaluate(() => ({
            dir : document.documentElement.getAttribute('dir'),
            lang: document.documentElement.getAttribute('lang')
        }))).toEqual({dir: null, lang: null});

        // 2. Boot Primary B with the EXACT SAME appName inside the SAME SharedWorker, plus explicit dir="rtl"
        const pageB = await context.newPage();
        pageB.on('console', msg => msg.type() === 'error' && consoleErrors.push(`pageB: ${msg.text()}`));
        pageB.on('pageerror', err => consoleErrors.push(`pageB: ${err.message}`));

        let companion = null;

        try {
            await pageB.goto(`${ENTRY}?mode=primary&tag=B&dir=rtl`);
            await expect(pageB.locator('#loc-heading-B')).toHaveText('Workspace B', {timeout: 30000});
            await expect(pageB.locator('#loc-root-B')).toHaveAttribute('lang', 'en');
            await expect(pageB.locator('#loc-root-B')).toHaveAttribute('dir', 'rtl');

            // Confirm both primaries share one App SharedWorker and identical appName
            const sameNameCheck = await evaluateInAppWorker(browser, `(() => {
                const apps = [...new Set(Object.values(Neo.apps || {}))].filter(a => a.name === 'LocalizationRuntimeFixture');
                return {count: apps.length, windowIds: apps.map(a => a.windowId)}
            })()`);
            expect(sameNameCheck.count).toBe(2);

            // Install main-thread delta counters on Primary A before switching Primary B
            await page.evaluate(() => {
                window.__deltasOnA = 0;
                window.__deltaListenerA = () => {window.__deltasOnA++};
                Neo.main.DeltaUpdates.on('update', window.__deltaListenerA)
            });

            // Switch Primary B to de-AT: Primary B updates (regional app-exact heading + app-base count),
            // explicit dir="rtl" preserved, Level-1 override preserved, Primary A receives 0 cross-app deltas
            const stateBInit = await evaluateInAppWorker(browser, 'globalThis.__locTestApi.getState("B")');
            await evaluateInAppWorker(browser, 'globalThis.__locTestApi.setLocale("B", "de-AT")');

            await expect(pageB.locator('#loc-heading-B')).toHaveText('Werkstatt B');
            await expect(pageB.locator('#loc-heading-B')).toHaveAttribute('aria-label', 'Arbeitsbereichsregion B');
            await expect(pageB.locator('#loc-count-B')).toHaveText('2 Buchungen');
            await expect(pageB.locator('#loc-override-B')).toHaveText('Pinned B');
            await expect(pageB.locator('#loc-root-B')).toHaveAttribute('lang', 'de-AT');
            await expect(pageB.locator('#loc-root-B')).toHaveAttribute('dir', 'rtl');

            // Primary A stayed in English with 0 cross-app deltas, and host documentElement untouched on both pages
            await expect(page.locator('#loc-heading-A')).toHaveText('Workspace A');
            expect(await page.evaluate(() => window.__deltasOnA)).toBe(0);
            expect(await pageB.evaluate(() => ({
                dir : document.documentElement.getAttribute('dir'),
                lang: document.documentElement.getAttribute('lang')
            }))).toEqual({dir: null, lang: null});

            await page.evaluate(() => {
                Neo.main.DeltaUpdates.un('update', window.__deltaListenerA);
                delete window.__deltaListenerA
            });

            // 3. Open companion window explicitly sharing Primary B's locale provider ({parent: primaryBProvider})
            companion = await context.newPage();
            companion.on('console', msg => msg.type() === 'error' && consoleErrors.push(`companion: ${msg.text()}`));
            companion.on('pageerror', err => consoleErrors.push(`companion: ${err.message}`));

            await companion.goto(`${ENTRY}?mode=companion&ownerWindowId=${encodeURIComponent(stateBInit.windowId)}`);
            await expect(companion.locator('#loc-heading-companion')).toHaveText('Werkstatt Companion', {timeout: 30000});
            await expect(companion.locator('#loc-root-companion')).toHaveAttribute('lang', 'de-AT');
            await expect(companion.locator('#loc-movable-card .loc-movable-text')).toHaveText('Bewegliches Panel');

            // Switch Primary B to fr-CA -> Primary B and Companion stay synchronized
            await evaluateInAppWorker(browser, 'globalThis.__locTestApi.setLocale("B", "fr-CA")');
            await expect(pageB.locator('#loc-heading-B')).toHaveText('Espace B');
            await expect(pageB.locator('#loc-count-B')).toHaveText('2 réservations');
            await expect(pageB.locator('#loc-root-B')).toHaveAttribute('lang', 'fr-CA');
            await expect(pageB.locator('#loc-root-B')).toHaveAttribute('dir', 'rtl');
            await expect(companion.locator('#loc-heading-companion')).toHaveText('Espace Companion');
            await expect(companion.locator('#loc-root-companion')).toHaveAttribute('lang', 'fr-CA');
            await expect(companion.locator('#loc-movable-card .loc-movable-text')).toHaveText('Panneau mobile');

            // 4. Move surviving card from Companion to Primary B, close Companion popup, switch locale, then normal rerender
            await evaluateInAppWorker(browser, 'globalThis.__locTestApi.moveCardToPrimary("B")');
            await expect(pageB.locator('#loc-dock-B #loc-movable-card .loc-movable-text')).toHaveText('Panneau mobile', {timeout: 30000});

            await companion.close({runBeforeUnload: true});
            companion = null;

            await expect.poll(() => evaluateInAppWorker(browser, 'Boolean(Neo.getComponent("loc-root-companion"))')).toBe(false);

            // Switch Primary B to 'de' -> moved surviving card updates cleanly in Primary B with zero dead-window errors
            await evaluateInAppWorker(browser, 'globalThis.__locTestApi.setLocale("B", "de")');
            await expect(pageB.locator('#loc-dock-B #loc-movable-card .loc-movable-text')).toHaveText('Bewegliches Panel');
            await expect(pageB.locator('#loc-dock-B #loc-movable-card .loc-movable-text')).toHaveAttribute('aria-label', 'Bewegliche Panelregion');

            // Trigger an unrelated normal rerender on moved card -> German translation survives intact
            await evaluateInAppWorker(browser, 'globalThis.__locTestApi.rerenderMovedCard()');
            await expect(pageB.locator('#loc-dock-B #loc-movable-card')).toHaveClass(/loc-rerendered/);
            await expect(pageB.locator('#loc-dock-B #loc-movable-card .loc-movable-text')).toHaveText('Bewegliches Panel');
            expect(await pageB.locator('[i18n]').count()).toBe(0);

            // 5. Pooled Grid.Row recycling in Primary A: scroll from record A (Guest 1) to record B (Guest 45+),
            //    switch Primary A to 'de', verify recycled rows paint B's current German text & ARIA, then destroy grid (0 leaks)
            const initialFirstGuest = await page.locator('#loc-grid-A .loc-status-badge').first().getAttribute('data-record-name');
            expect(initialFirstGuest).toBe('Guest 1');
            await expect(page.locator('#loc-grid-A .loc-status-badge').first()).toHaveText('Active: Guest 1');

            // Scroll grid down ~1600px (~row 45) to recycle pooled Grid.Row instances onto later records
            await page.evaluate(() => {
                const view = document.querySelector('#loc-grid-A .neo-grid-view');
                view.scrollTop = 1620
            });

            await expect.poll(async () => {
                const names = await page.locator('#loc-grid-A .loc-status-badge').evaluateAll(els =>
                    els.map(el => el.getAttribute('data-record-name')).filter(Boolean)
                );
                return names.some(name => Number(name.replace('Guest ', '')) >= 40)
            }, {timeout: 15000}).toBe(true);

            // Switch Primary A to German while pooled rows hold recycled Guest 40+ records
            await evaluateInAppWorker(browser, 'globalThis.__locTestApi.setLocale("A", "de")');

            await expect(page.locator('#loc-heading-A')).toHaveText('Arbeitsbereich A');
            await expect(page.locator('#loc-root-A')).toHaveAttribute('lang', 'de');

            await expect.poll(async () => {
                const badges = await page.locator('#loc-grid-A .loc-status-badge').evaluateAll(els => els.map(el => ({
                    aria: el.getAttribute('aria-label'),
                    name: el.getAttribute('data-record-name'),
                    text: el.textContent
                })));

                if (badges.length === 0) {
                    return false
                }

                return badges.every(b => {
                    const num            = Number(b.name.replace('Guest ', '')),
                          expectedPrefix = num % 2 === 0 ? 'Ausstehend: ' : 'Aktiv: ';
                    return num >= 30 && b.text === `${expectedPrefix}${b.name}` && b.aria === `Status für ${b.name}`
                })
            }, {timeout: 15000}).toBe(true);

            expect(await page.locator('[i18n]').count()).toBe(0);

            // Destroy mounted grid -> 0 leaked Grid.Row entries remain in Primary A's locale provider
            const beforeDestroy = await evaluateInAppWorker(browser, 'globalThis.__locTestApi.getState("A")');
            expect(beforeDestroy.componentNtypes.filter(n => n === 'grid-row').length).toBeGreaterThan(0);

            await evaluateInAppWorker(browser, 'globalThis.__locTestApi.destroyGrid("A")');
            await expect(page.locator('#loc-grid-A')).toHaveCount(0);

            const afterDestroy = await evaluateInAppWorker(browser, 'globalThis.__locTestApi.getState("A")');
            expect(afterDestroy.componentNtypes.filter(n => n === 'grid-row')).toEqual([]);
            expect(afterDestroy.componentCount).toBe(4); // heading + count + override + static probe (plain sibling excluded)

            // Final audit: zero i18n leaked into VDom Worker payloads across the entire run, global Neo.config.locale untouched
            expect(afterDestroy.payloadAudit.updateBatchCalls).toBeGreaterThan(0);
            expect(afterDestroy.payloadAudit.leakedInCreate).toBe(0);
            expect(afterDestroy.payloadAudit.leakedInUpdate).toBe(0);
            expect(afterDestroy.globalLocale).toBe('default')
        } finally {
            if (companion && !companion.isClosed()) {
                await companion.close({runBeforeUnload: true})
            }
            if (!pageB.isClosed()) {
                await pageB.close({runBeforeUnload: true})
            }
        }

        expect(consoleErrors).toEqual([])
    });

    test('default App-Worker diff + DomApiRenderer resolves and strips VDOM i18n with zero leakage', async ({page}) => {
        const consoleErrors = [];

        page.on('console', msg => msg.type() === 'error' && consoleErrors.push(msg.text()));
        page.on('pageerror', err => consoleErrors.push(err.message));

        await page.route('**/fixtures/localization-runtime/neo-config.json*', async route => {
            const response = await route.fetch(),
                  config   = await response.json();

            await route.fulfill({
                body       : JSON.stringify({
                    ...config,
                    useDomApiRenderer: true,
                    useSharedWorkers : false,
                    useVdomWorker    : false
                }),
                contentType: 'application/json',
                status     : 200
            })
        });

        await page.goto(`${ENTRY}?mode=primary&tag=DomApi`);
        await expect(page.locator('#loc-heading-DomApi')).toHaveText('Workspace DomApi', {timeout: 30000});
        await expect(page.locator('#loc-heading-DomApi')).toHaveAttribute('aria-label', 'Workspace region DomApi');
        await expect(page.locator('#loc-root-DomApi')).toHaveAttribute('lang', 'en');
        expect(await page.locator('[i18n]').count()).toBe(0);
        expect(await page.evaluate(() => ({
            hasApp : Boolean(Neo.worker.Manager.getWorker('app')),
            hasVdom: Boolean(Neo.worker.Manager.getWorker('vdom'))
        }))).toEqual({hasApp: true, hasVdom: false});

        expect(consoleErrors).toEqual([])
    })
});
