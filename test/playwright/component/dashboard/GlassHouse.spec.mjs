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
        await page.getByRole('button', {name: 'Export .mjs'}).click();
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
    })
});
