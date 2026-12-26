import {test, expect} from '@playwright/test';

const APP_URL = '/examples/dashboard/glassHouse/index.html';

test.describe('The Glass House — A2UI 1.0 x Neural Link Studio', () => {
    test('boots with 2,000-row live surface, survives WriteGuard collision + TransactionService undo/redo with zero remounts, and exports ESM', async ({page}) => {
        const errors = [];

        page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
        page.on('console', msg => {
            if (msg.type() === 'error') {
                errors.push(`console.error: ${msg.text()}`)
            }
        });

        await page.setViewportSize({height: 900, width: 1440});
        await page.goto(`${APP_URL}?theme=neo-theme-neo-dark`);

        // Frame 1: studio header + mixed A2UI Basic + Neo Enterprise live surface rendered immediately.
        await expect(page.locator('.neo-example-glasshouse-brand')).toContainText('The Glass House');
        await expect(page.locator('.gh-text-h2')).toHaveText('Live Telemetry Control Surface', {timeout: 15000});
        await expect(page.locator('.gh-a2ui-grid .neo-grid-row').first()).toBeVisible({timeout: 15000});
        await expect(page.locator('.neo-example-glasshouse-pill').first()).toHaveText('Remounts: 0');

        // Type an unsaved operator draft before agents mutate the live surface.
        const noteInput = page.locator('.gh-a2ui-textfield input').first();
        await noteInput.fill('Keep my draft across possession');
        await expect(noteInput).toHaveValue('Keep my draft across possession');

        const stepBtn = page.getByRole('button', {name: /^Step \d+\/6$/});

        // Step 2: GPT commits triage transaction and retains WriteGuard subtree lock.
        await stepBtn.click();
        await expect(page.locator('.gh-text-h2')).toHaveText('Incident Triage — eu-central p99 elevated');
        await expect(page.locator('.neo-example-glasshouse-lock-banner')).toContainText('GPT opens a real Neural Link transaction');
        await expect(page.locator('.neo-example-glasshouse-pill').nth(1)).toHaveText('Locked: gpt');
        await expect(noteInput).toHaveValue('Keep my draft across possession');

        // Step 3: Gemini overlapping write is genuinely refused by real WriteGuard.
        await stepBtn.click();
        await expect(page.locator('.neo-example-glasshouse-lock-banner')).toContainText('WriteGuard refused Gemini');
        await expect(page.locator('.neo-example-glasshouse-lock-banner')).toContainText('Write denied');
        await expect(page.locator('.gh-text-h2')).toHaveText('Incident Triage — eu-central p99 elevated');

        // Step 4: GPT releases its WriteGuard lease.
        await stepBtn.click();
        await expect(page.locator('.neo-example-glasshouse-pill').nth(1)).toHaveText('Locks: 0');

        // Step 5: Gemini acquires freed subtree and commits remediation transaction.
        await stepBtn.click();
        await expect(page.locator('.gh-text-h2')).toHaveText('Cluster Stabilized — Worker Pool Rebalanced');
        await expect(page.getByRole('button', {name: 'Undo Gemini (1)'})).toBeEnabled();

        // Step 6: Claude streams incremental A2UI updateDataModel patch — zero remounts, draft intact.
        await stepBtn.click();
        await expect(page.locator('.gh-text-caption')).toContainText('0 remounts');
        await expect(page.locator('.neo-example-glasshouse-pill').first()).toHaveText('Remounts: 0');
        await expect(noteInput).toHaveValue('Keep my draft across possession');

        // Real TransactionService atomic Undo & Redo for Gemini.
        await page.getByRole('button', {name: 'Undo Gemini (1)'}).click();
        await expect(page.locator('.gh-text-h2')).toHaveText('Incident Triage — eu-central p99 elevated');
        await expect(page.getByRole('button', {name: 'Redo Gemini (1)'})).toBeEnabled();

        await page.getByRole('button', {name: 'Redo Gemini (1)'}).click();
        await expect(page.locator('.gh-text-h2')).toHaveText('Cluster Stabilized — Worker Pool Rebalanced');

        // Switch right-pane tab to A2UI Stream & Export.
        await page.getByRole('tab', {name: 'A2UI Stream & Export'}).click();
        await page.getByRole('button', {name: 'Apply JSONL'}).click();
        await expect(page.locator('.gh-text-h2')).toHaveText('Custom A2UI Patch — Zero Remounts');
        await expect(page.locator('.neo-example-glasshouse-stream-status')).toContainText('0 diagnostics');
        await expect(noteInput).toHaveValue('Keep my draft across possession');

        // Malformed JSONL diagnostic test + HTML-escaping on untrusted diagnostic text.
        await page.getByRole('button', {name: 'Malformed'}).click();
        await page.getByRole('button', {name: 'Apply JSONL'}).click();
        await expect(page.locator('.neo-example-glasshouse-stream-status')).toContainText('2 diagnostic(s)');

        await page.locator('.neo-example-glasshouse-jsonl-field textarea').fill(
            '{"version":"1.0","updateDataModel":{"path":"/__proto__/<img class=xss-probe src=x>","surfaceId":"ops","value":1}}'
        );
        await page.getByRole('button', {name: 'Apply JSONL'}).click();
        await expect(page.locator('.neo-example-glasshouse-stream-status')).toContainText('1 diagnostic(s)');
        await expect(page.locator('.neo-example-glasshouse-stream-status img.xss-probe')).toHaveCount(0);

        // Standalone ESM export.
        await page.getByRole('button', {name: '.mjs', exact: true}).click();
        await expect(page.locator('.neo-example-glasshouse-export-field textarea')).toHaveValue(/Neo\.setupClass\(OpsSurface\)/);

        // Reset sweeps TransactionService stacks back to 0 committed entries and cleanly re-projects the initial surface.
        await page.getByRole('tab', {name: 'Possession & Locks'}).click();
        await page.getByRole('button', {name: 'Reset'}).click();
        await expect(page.getByRole('button', {name: 'Undo Gemini (0)'})).toBeDisabled();
        await expect(page.locator('.gh-text-h2')).toHaveText('Live Telemetry Control Surface');
        await expect(page.locator('.gh-a2ui-grid .neo-grid-row').first()).toBeVisible();

        // Theme switch neo-theme-neo-dark -> neo-theme-neo-light.
        await page.getByRole('button', {name: /Switch to Neo Light/}).click();
        await expect(page.locator('.neo-example-glasshouse')).toHaveClass(/neo-theme-neo-light/);

        expect(errors).toEqual([])
    });

    test('a write lock holds when its pane is popped out', async ({context, page}) => {
        const
            banner  = page.locator('.neo-example-glasshouse-lock-banner'),
            stepBtn = page.getByRole('button', {name: /^Step \d+\/6$/}),
            tab     = page.getByRole('tab', {name: /^Live Surface/}),
            triaged = 'Incident Triage — eu-central p99 elevated';

        await page.setViewportSize({height: 900, width: 1440});
        await page.goto(`${APP_URL}?theme=neo-theme-neo-dark`);
        await expect(page.locator('.gh-text-h2')).toHaveText('Live Telemetry Control Surface', {timeout: 15000});

        await stepBtn.click();
        await expect(page.locator('.gh-text-h2')).toHaveText(triaged);

        await tab.click();

        const [popup] = await Promise.all([
            context.waitForEvent('page'),
            page.locator('.neo-dashboard-dock-tabs').filter({has: tab}).getByRole('button', {name: 'pop out', exact: true}).click()
        ]);

        await expect(popup.locator('.gh-text-h2')).toHaveText(triaged);

        await stepBtn.click();
        await expect(banner).toContainText('WriteGuard refused Gemini');
        await expect(popup.locator('.gh-text-h2')).toHaveText(triaged)
    });

    test('escapes untrusted #session= A2UI action markup in the event tape as plain text', async ({page}) => {
        const errors = [];

        page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
        page.on('console', msg => {
            if (msg.type() === 'error') {
                errors.push(`console.error: ${msg.text()}`)
            }
        });

        const payload = JSON.stringify({
            jsonl: [
                JSON.stringify({version: '1.0', createSurface: {catalogId: 'https://a2ui.org/specification/v0_10/basic_catalog.json', root: 'root', surfaceId: 'ops'}}),
                JSON.stringify({
                    version         : '1.0',
                    updateComponents: {
                        surfaceId : 'ops',
                        components: [
                            {children: ['xss-btn'], component: 'Column', id: 'root'},
                            {
                                action   : {name: '<img class="tape-xss-probe" src=x onerror="window.__ghTapeXss=1">', target: '<b>ops</b>'},
                                component: 'Button',
                                id       : 'xss-btn',
                                label    : 'Trigger Adversarial Action'
                            }
                        ]
                    }
                })
            ].join('\n'),
            meta   : null,
            title  : 'XSS Escape Proof',
            version: 1
        });
        const encoded = Buffer.from(payload, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');

        await page.setViewportSize({height: 900, width: 1440});
        await page.goto(`${APP_URL}?theme=neo-theme-neo-light#session=${encoded}`);

        const triggerBtn = page.getByRole('button', {name: 'Trigger Adversarial Action'});
        await expect(triggerBtn).toBeVisible({timeout: 15000});
        await triggerBtn.click();

        const tape = page.locator('.neo-example-glasshouse-tape');
        await expect(tape).toContainText('<img class="tape-xss-probe" src=x onerror="window.__ghTapeXss=1">');
        await expect(tape).toContainText('<b>ops</b>');
        await expect(tape.locator('img.tape-xss-probe')).toHaveCount(0);
        await expect(tape.locator('b')).toHaveCount(0);
        expect(await page.evaluate(() => window.__ghTapeXss)).toBeUndefined();
        expect(errors).toEqual([])
    });

    test('tear-out route (?tearout=surface) boots cleanly as an empty render target', async ({page}) => {
        const errors = [];

        page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));

        await page.goto(`${APP_URL}?tearout=surface&theme=neo-theme-neo-dark`);
        await expect(page.locator('.neo-example-glasshouse.tear-out-target')).toBeVisible({timeout: 15000});
        expect(errors).toEqual([])
    });

    test('a popped-out Live Surface stays in the running session while the studio page reloads', async ({context, page}) => {
        const
            errors = [],
            pills  = page.locator('.neo-example-glasshouse-pill'),
            popOut = async name => {
                const tab = page.getByRole('tab', {name});

                await tab.click();

                const [popup] = await Promise.all([
                    context.waitForEvent('page'),
                    page.locator('.neo-dashboard-dock-tabs').filter({has: tab}).getByRole('button', {name: 'pop out', exact: true}).click()
                ]);

                popup.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
                return popup
            };

        page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));

        await page.setViewportSize({height: 900, width: 1440});
        await page.goto(`${APP_URL}?theme=neo-theme-neo-dark`);
        await expect(page.locator('.gh-text-h2')).toHaveText('Live Telemetry Control Surface', {timeout: 15000});
        await page.locator('.gh-a2ui-textfield input').first().fill('Written before the reload');

        const stepBtn = page.getByRole('button', {name: /^Step \d+\/6$/});

        for (const next of ['Step 3/6', 'Step 4/6', 'Step 5/6']) {
            await stepBtn.click();
            await expect(stepBtn).toHaveText(next)
        }

        const surface  = await popOut(/^Live Surface/),
              headline = surface.locator('.gh-text-h2');

        await expect(headline).toHaveText('Incident Triage — eu-central p99 elevated');

        await page.reload();

        // The edited scene is still there.
        await expect(stepBtn).toHaveText('Step 5/6');
        await expect(headline).toHaveText('Incident Triage — eu-central p99 elevated');
        await expect(surface.locator('.gh-a2ui-textfield input').first()).toHaveValue('Written before the reload');
        await expect(surface.locator('.gh-a2ui-grid .neo-grid-row').first()).toBeVisible();

        // The reloaded page goes on with the session, in the other window.
        await stepBtn.click();
        await expect(headline).toHaveText('Cluster Stabilized — Worker Pool Rebalanced');

        // So do the buttons of a pane in a window of its own.
        const cockpit = await popOut(/^Possession/);
        await cockpit.getByRole('button', {name: 'Undo Gemini (1)'}).click();
        await expect(headline).toHaveText('Incident Triage — eu-central p99 elevated');
        await expect(pills.first()).toHaveText('Remounts: 0');

        await surface.close({runBeforeUnload: true});
        await expect(page.locator('.gh-text-h2')).toHaveText('Incident Triage — eu-central p99 elevated');
        expect(errors).toEqual([])
    });

    test('#23536: visitor form edit and Neural Link peer edit survive JSON Blueprint export into a side-by-side Live Copy beside the original, alongside Live toJSON() and VDOM/VNode', async ({page}) => {
        const errors = [];

        page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
        page.on('console', msg => {
            if (msg.type() === 'error') {
                errors.push(`console.error: ${msg.text()}`)
            }
        });

        await page.setViewportSize({height: 900, width: 1440});
        await page.goto(`${APP_URL}?theme=neo-theme-neo-dark`);

        const originalPane = page.locator('.neo-example-glasshouse-surface-host:not(.neo-example-glasshouse-live-copy-host)');
        await expect(originalPane.locator('.gh-text-h2')).toHaveText('Live Telemetry Control Surface', {timeout: 15000});
        await expect(originalPane.locator('.gh-a2ui-grid .neo-grid-row').first()).toBeVisible({timeout: 15000});

        // 1. Visitor types directly into Operator Note.
        const origNoteInput = originalPane.locator('.gh-a2ui-textfield input').first();
        await origNoteInput.fill('Visitor edit: hold eu-central drain');
        await expect(origNoteInput).toHaveValue('Visitor edit: hold eu-central drain');

        // 2. Rival peers mutate different fields via real Neural Link transactions (Steps 2 -> 5 set headline, badge, sparkline, and threshold = 25).
        const stepBtn = page.getByRole('button', {name: /^Step \d+\/6$/});
        for (let i = 0; i < 4; i++) {
            await stepBtn.click();
            await expect(page.locator('.neo-example-glasshouse-pill').first()).toHaveText('Remounts: 0')
        }

        await expect(originalPane.locator('.gh-text-h2')).toHaveText('Cluster Stabilized — Worker Pool Rebalanced');
        await expect(origNoteInput).toHaveValue('Visitor edit: hold eu-central drain');
        await expect(originalPane.locator('.gh-a2ui-numberfield input').first()).toHaveValue('25');

        // 3. Switch to A2UI Stream & Export and verify all 4 live export modes.
        await page.getByRole('tab', {name: 'A2UI Stream & Export'}).click();
        const exportArea = page.locator('.neo-example-glasshouse-export-field textarea');

        // Export JSON Blueprint ({modules, items})
        await page.getByRole('button', {name: 'Export JSON'}).click();
        await expect(exportArea).toHaveValue(/"format": "neo\.json-blueprint\.v1"/);
        const blueprintText = await exportArea.inputValue();
        const blueprintObj  = JSON.parse(blueprintText);
        expect(blueprintObj.modules).toContain('src/form/field/Text.mjs');
        expect(blueprintText).toContain('Visitor edit: hold eu-central drain');
        expect(blueprintText).toContain('Cluster Stabilized — Worker Pool Rebalanced');
        expect(blueprintText).toContain('"value": 25');

        // Live toJSON() via ComponentService#getComponentTree({lean: false}) + stateProvider.toJSON()
        await page.getByRole('button', {name: 'toJSON()', exact: true}).click();
        await expect(exportArea).toHaveValue(/"format": "neo\.live\.toJSON\.v1"/);
        const liveTreeObj = JSON.parse(await exportArea.inputValue());
        expect(liveTreeObj.tree.className).toBe('Neo.container.Base');
        expect(liveTreeObj.stateProvider.className).toBe('Neo.state.Provider');
        expect(JSON.stringify(liveTreeObj)).toContain('Visitor edit: hold eu-central drain');

        // Live persistent VDOM / VNode JSON trees via ComponentService#getVdomVnode()
        await page.getByRole('button', {name: 'VDOM/VNode', exact: true}).click();
        await expect(exportArea).toHaveValue(/"format": "neo\.live\.vdom-vnode\.v1"/);
        const vdomObj = JSON.parse(await exportArea.inputValue());
        expect(vdomObj.vdom.id).toBeTruthy();
        expect(vdomObj.vnode).toBeTruthy();

        // Upgraded .mjs export reflects live mutated state
        await page.getByRole('button', {name: '.mjs', exact: true}).click();
        await expect(exportArea).toHaveValue(/Visitor edit: hold eu-central drain/);
        await expect(exportArea).toHaveValue(/Cluster Stabilized — Worker Pool Rebalanced/);

        // 4. Spawn Live Copy right beside the original so visitor & peer edits can be compared side by side.
        await page.getByRole('button', {name: 'Spawn Live Copy'}).click();

        const liveCopyPane = page.locator('.neo-example-glasshouse-live-copy-host');
        await expect(liveCopyPane).toBeVisible({timeout: 15000});
        await expect(liveCopyPane.locator('.gh-text-h2')).toHaveText('Cluster Stabilized — Worker Pool Rebalanced');
        await expect(liveCopyPane.locator('.gh-a2ui-textfield input').first()).toHaveValue('Visitor edit: hold eu-central drain');
        await expect(liveCopyPane.locator('.gh-a2ui-numberfield input').first()).toHaveValue('25');
        await expect(liveCopyPane.locator('.gh-a2ui-badge')).toContainText('Nominal (p99 14ms)');
        await expect(liveCopyPane.locator('.gh-a2ui-grid .neo-grid-row').first()).toBeVisible({timeout: 15000});

        // Confirm original and Live Copy are visible side by side simultaneously inside 1440x900.
        const origBox = await originalPane.boundingBox();
        const copyBox = await liveCopyPane.boundingBox();
        expect(origBox).not.toBeNull();
        expect(copyBox).not.toBeNull();
        expect(origBox.width).toBeGreaterThan(250);
        expect(copyBox.width).toBeGreaterThan(250);
        expect(copyBox.x).toBeGreaterThanOrEqual(origBox.x + origBox.width - 4);
        expect(copyBox.x + copyBox.width).toBeLessThanOrEqual(1440);
        await expect(page.locator('.neo-example-glasshouse-pill').first()).toHaveText('Remounts: 0');

        expect(errors).toEqual([])
    });

    test('preserves pane subclass cls, tab-body padding, and vertical child gaps across Glass House panes', async ({page}) => {
        const errors = [];

        page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
        page.on('console', msg => {
            if (msg.type() === 'error') {
                errors.push(`console.error: ${msg.text()}`)
            }
        });

        await page.setViewportSize({height: 900, width: 1440});
        await page.goto(`${APP_URL}?theme=neo-theme-neo-dark`);

        await expect(page.locator('.gh-a2ui-grid .neo-grid-row').first()).toBeVisible({timeout: 15000});

        const readPaneMetrics = selector => page.locator(selector).evaluate(el => {
            const cs = getComputedStyle(el);

            return {
                paddingTop : parseFloat(cs.paddingTop),
                paddingLeft: parseFloat(cs.paddingLeft),
                rowGap     : parseFloat(cs.rowGap)
            }
        });

        const surfaceMetrics = await readPaneMetrics('.neo-example-glasshouse-surface-host');
        expect(surfaceMetrics.paddingTop).toBeGreaterThanOrEqual(12);
        expect(surfaceMetrics.paddingLeft).toBeGreaterThanOrEqual(14);

        const surfaceChildGap = await page.locator('.neo-example-glasshouse-surface-host .gh-a2ui-surface').evaluate(el => {
            return parseFloat(getComputedStyle(el).rowGap)
        });
        expect(surfaceChildGap).toBeGreaterThanOrEqual(10);

        await expect(page.locator('.neo-example-glasshouse-inspector')).toBeVisible();
        const inspectorMetrics = await readPaneMetrics('.neo-example-glasshouse-inspector');
        expect(inspectorMetrics.paddingTop).toBeGreaterThanOrEqual(12);
        expect(inspectorMetrics.paddingLeft).toBeGreaterThanOrEqual(14);
        expect(inspectorMetrics.rowGap).toBeGreaterThanOrEqual(10);

        const inspectorChildSelectors = [
            '.neo-example-glasshouse-writers',
            '.neo-example-glasshouse-lock-banner',
            '.neo-example-glasshouse-tx-bar',
            '.neo-example-glasshouse-tape'
        ];
        const inspectorBoxes = [];
        for (const sel of inspectorChildSelectors) {
            const box = await page.locator(sel).boundingBox();
            expect(box, `missing boundingBox for ${sel}`).not.toBeNull();
            inspectorBoxes.push(box)
        }
        for (let i = 1; i < inspectorBoxes.length; i++) {
            const gap = inspectorBoxes[i].y - (inspectorBoxes[i - 1].y + inspectorBoxes[i - 1].height);
            expect(gap).toBeGreaterThan(0)
        }

        await page.getByRole('tab', {name: 'A2UI Stream & Export'}).click();
        await expect(page.locator('.neo-example-glasshouse-stream')).toBeVisible();
        const streamMetrics = await readPaneMetrics('.neo-example-glasshouse-stream');
        expect(streamMetrics.paddingTop).toBeGreaterThanOrEqual(12);
        expect(streamMetrics.paddingLeft).toBeGreaterThanOrEqual(14);
        expect(streamMetrics.rowGap).toBeGreaterThanOrEqual(10);

        const streamChildGaps = await page.locator('.neo-example-glasshouse-stream').evaluate(el => {
            const children = [...el.children].map(c => c.getBoundingClientRect());
            return children.slice(1).map((rect, idx) => rect.top - children[idx].bottom)
        });
        expect(streamChildGaps.length).toBeGreaterThanOrEqual(2);
        for (const gap of streamChildGaps) {
            expect(gap).toBeGreaterThan(0)
        }

        expect(errors).toEqual([])
    })
});
