import {test, expect} from '@playwright/test';

const
    MOD                 = process.platform === 'darwin' ? 'Meta' : 'Control',
    SURFACE_MODULE_PATH = '../../test/playwright/component/main/ClipboardSurface.mjs';

/**
 * @summary End-to-end 3-engine (`chromium`, `webkit`, `firefox`) verification of `Neo.main.addon.Clipboard`
 * using real keyboard gestures (`Cmd/Ctrl+C`, `Cmd/Ctrl+X`, `Cmd/Ctrl+V`) on `http://localhost` with zero
 * clipboard permission overrides.
 */
test.describe('Neo.main.addon.Clipboard (3-engine real clipboard)', () => {
    let pageErrors,
        surfaceId;

    test.beforeEach(async ({page}) => {
        pageErrors = [];
        surfaceId  = null;

        page.on('pageerror', error => {
            pageErrors.push(error.message)
        });

        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});

        expect(await page.evaluate(() => window.isSecureContext)).toBe(true);

        await page.evaluate(() => {
            globalThis.__unhandledClipboardRejections = 0;
            window.addEventListener('unhandledrejection', () => {
                globalThis.__unhandledClipboardRejections++
            });

            const heading = document.createElement('h1');
            heading.id          = 'outside-heading';
            heading.textContent = 'External heading text';
            document.body.appendChild(heading);

            const rich = document.createElement('div');
            rich.id              = 'outside-rich';
            rich.contentEditable = 'true';
            rich.textContent     = 'External rich text';
            document.body.appendChild(rich);

            const probe = document.createElement('textarea');
            probe.id    = 'clipboard-probe';
            document.body.appendChild(probe)
        });

        const loaded = await page.evaluate(
            path => Neo.worker.App.loadModule({path}),
            SURFACE_MODULE_PATH
        );
        expect(loaded.success).toBe(true);

        const created = await page.evaluate(() => Neo.worker.App.createNeoInstance({
            appName    : 'ComponentTestApp',
            className  : 'Test.Component.Main.ClipboardSurface',
            copyDelayMs: 100,
            copyText   : 'neo-worker-clipboard-alpha',
            cutMode    : 'cancel',
            parentId   : 'component-test-viewport'
        }));
        expect(created.success).toBe(true);
        surfaceId = created.id;

        await page.waitForSelector('.clipboard-row', {state: 'attached'});
        await expect.poll(() =>
            page.evaluate(id => Neo.worker.App.getConfigs({id, keys: 'addonRegistered'}), surfaceId)
        ).toBe(true)
    });

    test.afterEach(async ({page}) => {
        const unhandled = await page.evaluate(() => globalThis.__unhandledClipboardRejections || 0);
        expect(unhandled).toBe(0);
        expect(pageErrors).toEqual([]);

        if (surfaceId) {
            await page.evaluate(id => Neo.worker.App.destroyNeoInstance(id), surfaceId);
            surfaceId = null
        }
    });

    async function selectRowAndFocus(page) {
        await page.locator('.clipboard-row').click();
        await page.evaluate(() => {
            const
                row       = document.querySelector('.clipboard-row'),
                selection = window.getSelection(),
                range     = document.createRange();

            row.focus();
            range.selectNodeContents(row);
            selection.removeAllRanges();
            selection.addRange(range)
        })
    }

    async function readViaPasteIntoProbe(page) {
        const probe = page.locator('#clipboard-probe');
        await probe.fill('');
        await probe.focus();
        await page.keyboard.press(`${MOD}+v`);
        return await probe.inputValue()
    }

    test('async worker copy, cancelled cut, editable bypass, synchronous paste, and truthful fulfillWrite outcomes across engines', async ({browserName, page}) => {
        // 1. Outbound copy fulfilled asynchronously (100ms worker turn delay) writes the worker payload and resolves true
        await selectRowAndFocus(page);
        await page.keyboard.press(`${MOD}+c`);

        await expect.poll(() =>
            page.evaluate(id => Neo.worker.App.getConfigs({id, keys: 'lastFulfillResult'}), surfaceId)
        ).toBe(true);

        const copyCountAfterFirst = await page.evaluate(
            id => Neo.worker.App.getConfigs({id, keys: 'receivedEvents'}).then(evts => evts.filter(e => e.type === 'copy').length),
            surfaceId
        );
        expect(copyCountAfterFirst).toBe(1);

        // Verify on the real OS clipboard via paste
        await expect.poll(() => readViaPasteIntoProbe(page)).toBe('neo-worker-clipboard-alpha');

        // 2. Outbound cut cancelled from the App Worker preserves prior clipboard contents cleanly
        await selectRowAndFocus(page);
        await page.keyboard.press(`${MOD}+x`);

        // Note: on non-editable nodes some engines suppress native `cut` while others fire `cut` and run cancelWrite;
        // in both cases the prior clipboard payload MUST remain intact with zero unhandled rejections.
        await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 150)));
        expect(await readViaPasteIntoProbe(page)).toBe('neo-worker-clipboard-alpha');

        // 3. Editable <input type="text"> inside the registered container keeps native copy & paste untouched
        const editor = page.locator('.clipboard-editor');
        await editor.fill('native-editor-text');
        await editor.selectText();
        await page.keyboard.press(`${MOD}+c`);

        await expect.poll(() => readViaPasteIntoProbe(page)).toBe('native-editor-text');

        await editor.fill('');
        await editor.focus();
        await page.keyboard.press(`${MOD}+v`);
        await expect(editor).toHaveValue('native-editor-text');

        // 4. Inbound paste on the registered container delivers the clipboard text to the App Worker listener
        await selectRowAndFocus(page);
        await page.keyboard.press(`${MOD}+v`);

        await expect.poll(async () => {
            const events = await page.evaluate(
                id => Neo.worker.App.getConfigs({id, keys: 'receivedEvents'}),
                surfaceId
            );
            return events.find(entry => entry.type === 'paste')?.text ?? null
        }).toBe('native-editor-text');

        // 5. Omitting a declared MIME type ('text/html') aborts the write, resolves false, and preserves OS clipboard
        await page.evaluate(id => Neo.worker.App.setConfigs({
            copyDelayMs      : 30,
            copyItems        : null,
            copyText         : 'incomplete-should-not-overwrite',
            id,
            lastFulfillResult: null,
            mimeTypes        : ['text/plain', 'text/html']
        }), surfaceId);

        await expect.poll(() =>
            page.evaluate(id => Neo.worker.App.getConfigs({id, keys: 'addonRegistered'}), surfaceId)
        ).toBe(true);

        await selectRowAndFocus(page);
        await page.keyboard.press(`${MOD}+c`);

        await expect.poll(() =>
            page.evaluate(id => Neo.worker.App.getConfigs({id, keys: 'lastFulfillResult'}), surfaceId)
        ).toBe(false);
        expect(await readViaPasteIntoProbe(page)).toBe('native-editor-text');

        // 6. Requesting an unsupported MIME type ('text/csv') reports the real browser write outcome truthfully
        await page.evaluate(id => Neo.worker.App.setConfigs({
            copyItems        : {'text/csv': 'a,b\n1,2', 'text/plain': 'csv-plain-payload'},
            copyText         : null,
            id,
            lastFulfillResult: null,
            mimeTypes        : ['text/plain', 'text/csv']
        }), surfaceId);

        await expect.poll(() =>
            page.evaluate(id => Neo.worker.App.getConfigs({id, keys: 'addonRegistered'}), surfaceId)
        ).toBe(true);

        await selectRowAndFocus(page);
        await page.keyboard.press(`${MOD}+c`);

        await expect.poll(() =>
            page.evaluate(id => Neo.worker.App.getConfigs({id, keys: 'lastFulfillResult'}), surfaceId)
        ).not.toBeNull();

        const csvFulfillResult = await page.evaluate(
            id => Neo.worker.App.getConfigs({id, keys: 'lastFulfillResult'}),
            surfaceId
        );

        if (browserName === 'chromium') {
            expect(csvFulfillResult).toBe(false)
        }

        expect(await readViaPasteIntoProbe(page)).toBe(
            csvFulfillResult ? 'csv-plain-payload' : 'native-editor-text'
        )
    });

    test('empty DOM selection on a focused non-editable element bridges copy, cut, and paste across all three engines', async ({page}) => {
        await page.evaluate(id => Neo.worker.App.setConfigs({
            copyDelayMs      : 30,
            copyText         : 'empty-selection-copy',
            cutMode          : 'fulfill',
            cutText          : 'empty-selection-cut',
            id,
            lastFulfillResult: null
        }), surfaceId);

        const focusRowWithoutSelection = async () => {
            await page.evaluate(() => {
                const row = document.querySelector('.clipboard-row');

                window.getSelection().removeAllRanges();
                row.style.userSelect = 'none';
                row.focus()
            });
            expect(await page.evaluate(() => window.getSelection().toString())).toBe('')
        };

        // 1. Copy with empty DOM selection (Firefox dispatches event.target === document.body)
        await focusRowWithoutSelection();
        await page.keyboard.press(`${MOD}+c`);

        await expect.poll(() =>
            page.evaluate(id => Neo.worker.App.getConfigs({id, keys: 'lastFulfillResult'}), surfaceId)
        ).toBe(true);
        await expect.poll(() => readViaPasteIntoProbe(page)).toBe('empty-selection-copy');

        // 2. Cut with empty DOM selection
        await page.evaluate(id => Neo.worker.App.setConfigs({id, lastFulfillResult: null}), surfaceId);
        await focusRowWithoutSelection();
        await page.keyboard.press(`${MOD}+x`);

        await expect.poll(() =>
            page.evaluate(id => Neo.worker.App.getConfigs({id, keys: 'lastFulfillResult'}), surfaceId)
        ).toBe(true);
        await expect.poll(() => readViaPasteIntoProbe(page)).toBe('empty-selection-cut');

        // 3. Paste with empty DOM selection delivers OS clipboard text to the App Worker
        await focusRowWithoutSelection();
        await page.keyboard.press(`${MOD}+v`);

        await expect.poll(async () => {
            const events = await page.evaluate(
                id => Neo.worker.App.getConfigs({id, keys: 'receivedEvents'}),
                surfaceId
            );
            return events.find(entry => entry.type === 'paste')?.text ?? null
        }).toBe('empty-selection-cut');

        // 4. Real click on selectable heading outside registered root (leaving a collapsed caret on <h1> in Firefox),
        //    then real click on user-select: none row (no removeAllRanges): copy, cut, and paste all still arrive
        await page.evaluate(id => Neo.worker.App.setConfigs({
            copyText         : 'caret-outside-copy',
            cutText          : 'caret-outside-cut',
            id,
            lastFulfillResult: null
        }), surfaceId);

        const row = page.locator('.clipboard-row');
        await page.locator('#outside-heading').click();
        await row.click();
        await page.keyboard.press(`${MOD}+c`);

        await expect.poll(() =>
            page.evaluate(id => Neo.worker.App.getConfigs({id, keys: 'lastFulfillResult'}), surfaceId)
        ).toBe(true);
        await expect.poll(() => readViaPasteIntoProbe(page)).toBe('caret-outside-copy');

        await page.evaluate(id => Neo.worker.App.setConfigs({id, lastFulfillResult: null}), surfaceId);
        await page.locator('#outside-heading').click();
        await row.click();
        await page.keyboard.press(`${MOD}+x`);

        await expect.poll(() =>
            page.evaluate(id => Neo.worker.App.getConfigs({id, keys: 'lastFulfillResult'}), surfaceId)
        ).toBe(true);
        await expect.poll(() => readViaPasteIntoProbe(page)).toBe('caret-outside-cut');

        await page.locator('#outside-heading').click();
        await row.click();
        await page.keyboard.press(`${MOD}+v`);

        await expect.poll(async () => {
            const events = await page.evaluate(
                id => Neo.worker.App.getConfigs({id, keys: 'receivedEvents'}),
                surfaceId
            );
            return events.filter(entry => entry.type === 'paste').at(-1)?.text ?? null
        }).toBe('caret-outside-cut');

        // 5. External text selected in #outside-heading while row holds focus: native copy yields, paste still reaches row
        await page.evaluate(() => {
            const
                heading   = document.getElementById('outside-heading'),
                rowEl     = document.querySelector('.clipboard-row'),
                selection = window.getSelection(),
                range     = document.createRange();

            range.selectNodeContents(heading);
            selection.removeAllRanges();
            selection.addRange(range);
            rowEl.focus()
        });
        await page.keyboard.press(`${MOD}+c`);
        await expect.poll(() => readViaPasteIntoProbe(page)).toBe('External heading text');

        await page.evaluate(() => {
            const
                heading   = document.getElementById('outside-heading'),
                rowEl     = document.querySelector('.clipboard-row'),
                selection = window.getSelection(),
                range     = document.createRange();

            range.selectNodeContents(heading);
            selection.removeAllRanges();
            selection.addRange(range);
            rowEl.focus()
        });
        await page.keyboard.press(`${MOD}+v`);

        await expect.poll(async () => {
            const events = await page.evaluate(
                id => Neo.worker.App.getConfigs({id, keys: 'receivedEvents'}),
                surfaceId
            );
            const pastes = events.filter(entry => entry.type === 'paste');
            return pastes.length === 3 ? pastes[2].text : null
        }).toBe('External heading text');

        // 6. Real Firefox leftover caret inside an external [contenteditable] after clicking a user-select: none row:
        //    copy, cut, and paste all arrive at the focused row and the rich text keeps its content;
        //    when the rich text itself holds focus, native copy/paste stay untouched.
        await page.evaluate(id => Neo.worker.App.setConfigs({
            copyText         : 'rich-caret-copy',
            cutText          : 'rich-caret-cut',
            id,
            lastFulfillResult: null
        }), surfaceId);

        const rich = page.locator('#outside-rich');
        await rich.click();
        await page.keyboard.type('!');
        const richTextBefore = await rich.textContent();
        expect(richTextBefore).toContain('!');

        await row.click();
        await page.keyboard.press(`${MOD}+c`);
        await expect.poll(() =>
            page.evaluate(id => Neo.worker.App.getConfigs({id, keys: 'lastFulfillResult'}), surfaceId)
        ).toBe(true);
        await expect.poll(() => readViaPasteIntoProbe(page)).toBe('rich-caret-copy');

        await page.evaluate(id => Neo.worker.App.setConfigs({id, lastFulfillResult: null}), surfaceId);
        await rich.click();
        await row.click();
        await page.keyboard.press(`${MOD}+x`);
        await expect.poll(() =>
            page.evaluate(id => Neo.worker.App.getConfigs({id, keys: 'lastFulfillResult'}), surfaceId)
        ).toBe(true);
        await expect.poll(() => readViaPasteIntoProbe(page)).toBe('rich-caret-cut');

        await rich.click();
        await row.click();
        await page.keyboard.press(`${MOD}+v`);

        await expect.poll(async () => {
            const events = await page.evaluate(
                id => Neo.worker.App.getConfigs({id, keys: 'receivedEvents'}),
                surfaceId
            );
            const pastes = events.filter(entry => entry.type === 'paste');
            return pastes.length === 4 ? pastes[3].text : null
        }).toBe('rich-caret-cut');
        await expect(rich).toHaveText(richTextBefore);

        // Focused external [contenteditable]: addon stays out and native paste appends inside rich text
        await rich.click();
        await page.keyboard.press(`${MOD}+v`);
        await expect(rich).toContainText('rich-caret-cut')
    });
});
