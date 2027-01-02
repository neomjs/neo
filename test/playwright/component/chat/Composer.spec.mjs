/* global CompositionEvent */
import {test, expect}      from '@playwright/test';
import {recordValueWrites} from '../../util/valueWrites.mjs';

let createdIds = [];

test.beforeEach(async ({page}) => {
    createdIds = [];
    await page.goto('test/playwright/component/apps/empty-viewport/index.html');
    await page.waitForSelector('#component-test-viewport', {state: 'attached'});
});

test.afterEach(async ({page}) => {
    for (const id of createdIds.reverse()) {
        const result = await page.evaluate(targetId => Neo.worker.App.destroyNeoInstance(targetId), id);
        expect(result.success).toBe(true)
    }
});

/**
 * Mounts a Neo.chat.Composer inside the empty-viewport harness and returns its id plus the App worker handle.
 * @param {import('@playwright/test').Page} page
 * @param {Object} [config={}]
 * @returns {Promise<{appWorker: import('@playwright/test').Worker, id: String}>}
 */
async function mountComposer(page, config={}) {
    const id = await page.evaluate(async cfg => {
        const result = await Neo.worker.App.createNeoInstance({
            flex      : 'none',
            importPath: '../chat/Composer.mjs',
            ntype     : 'chat-composer',
            parentId  : 'component-test-viewport',
            ...cfg
        });

        if (!result.success) {
            throw new Error(result.error.message)
        }

        return result.id
    }, config);

    createdIds.push(id);
    await expect(page.locator(`#${id}`)).toBeVisible();
    await expect.poll(() => page.workers().some(worker => worker.url().includes('/worker/App'))).toBe(true);

    const appWorker = page.workers().find(worker => worker.url().includes('/worker/App'));

    // Wait for main-thread preventDefault key registration and local domListeners to settle
    await expect.poll(() => appWorker.evaluate(targetId => {
        const cmp = Neo.getComponent(targetId);
        return Boolean(cmp?.mounted && cmp.registeredPreventKeysId)
    }, id)).toBe(true);

    return {appWorker, id}
}

/**
 * Computes WCAG contrast ratios on the rendered light/dark DOM tree.
 * @param {import('@playwright/test').Page} page
 * @param {Object<String, String>} selectors
 * @returns {Promise<Object<String, Number>>}
 */
async function measureContrast(page, selectors) {
    return page.evaluate(targets => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext('2d', {willReadFrequently: true});

        const parseColor = str => {
            ctx.clearRect(0, 0, 1, 1);
            ctx.fillStyle = str;
            ctx.fillRect(0, 0, 1, 1);
            const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
            return [r, g, b, a / 255]
        };
        const effectiveBg = node => {
            const layers = [];

            for (let cur = node; cur; cur = cur.parentElement) {
                const rgba = parseColor(getComputedStyle(cur).backgroundColor);
                layers.push(rgba);
                if (rgba[3] >= 1) break
            }

            let [r, g, b] = [255, 255, 255];

            for (let i = layers.length - 1; i >= 0; i--) {
                const [lr, lg, lb, la] = layers[i];
                r = lr * la + r * (1 - la);
                g = lg * la + g * (1 - la);
                b = lb * la + b * (1 - la)
            }

            return [r, g, b, 1]
        };
        const lum = ([r, g, b]) => {
            const ch = v => {
                v /= 255;
                return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
            };
            return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)
        };
        const contrast = (fg, bg) => {
            const l1 = lum(fg), l2 = lum(bg);
            return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
        };

        const out = {};

        for (const [key, selector] of Object.entries(targets)) {
            const el = document.querySelector(selector);
            const bg = effectiveBg(el);
            const fg = parseColor(getComputedStyle(el).color);
            out[key] = contrast(fg, bg)
        }

        return out
    }, selectors)
}

test.describe('Neo.chat.Composer browser contract', () => {
    test('Enter during synthetic and real Chromium CDP IME composition confirms text without sending', async ({page}) => {
        const {appWorker, id} = await mountComposer(page);

        await appWorker.evaluate(targetId => {
            globalThis.__composerSent = [];
            Neo.getComponent(targetId).on('send', data => {
                globalThis.__composerSent.push({fileCount: data.files.length, text: data.text})
            })
        }, id);

        const textarea = page.locator(`#${id} textarea.neo-textfield-input`);
        await textarea.click();
        await page.keyboard.type('nihongo');

        // 1. Synthetic composition events + keyCode 229 Enter must neither preventDefault nor send
        const syntheticResults = await textarea.evaluate(el => {
            el.dispatchEvent(new CompositionEvent('compositionstart', {bubbles: true, data: ''}));

            const composingEnter = new KeyboardEvent('keydown', {
                bubbles    : true,
                cancelable : true,
                isComposing: true,
                key        : 'Enter'
            });
            el.dispatchEvent(composingEnter);

            const legacyImeEnter = new KeyboardEvent('keydown', {
                bubbles   : true,
                cancelable: true,
                key       : 'Enter',
                keyCode   : 229
            });
            Object.defineProperty(legacyImeEnter, 'keyCode', {value: 229});
            el.dispatchEvent(legacyImeEnter);

            el.dispatchEvent(new CompositionEvent('compositionend', {bubbles: true, data: '日本語'}));

            // Safari can fire compositionend BEFORE the confirming Enter keydown (isComposing: false, keyCode: 229)
            const safariPostEndImeEnter = new KeyboardEvent('keydown', {
                bubbles    : true,
                cancelable : true,
                isComposing: false,
                key        : 'Enter',
                keyCode    : 229
            });
            Object.defineProperty(safariPostEndImeEnter, 'keyCode', {value: 229});
            el.dispatchEvent(safariPostEndImeEnter);

            return {
                composingPrevented    : composingEnter.defaultPrevented,
                legacyPrevented       : legacyImeEnter.defaultPrevented,
                safariPostEndPrevented: safariPostEndImeEnter.defaultPrevented
            }
        });

        expect(syntheticResults).toEqual({
            composingPrevented    : false,
            legacyPrevented       : false,
            safariPostEndPrevented: false
        });
        expect(await appWorker.evaluate(() => globalThis.__composerSent)).toEqual([]);

        // 2. Real Chromium IME composition via CDP Input.imeSetComposition + Enter confirm
        await textarea.fill('');
        await textarea.click();

        const cdp = await page.context().newCDPSession(page);

        await cdp.send('Input.imeSetComposition', {
            selectionEnd  : 4,
            selectionStart: 4,
            text          : 'にほんご'
        });

        await cdp.send('Input.dispatchKeyEvent', {
            code                 : 'Enter',
            key                  : 'Enter',
            type                 : 'rawKeyDown',
            windowsVirtualKeyCode: 229
        });
        await cdp.send('Input.dispatchKeyEvent', {
            code                 : 'Enter',
            key                  : 'Enter',
            type                 : 'keyUp',
            windowsVirtualKeyCode: 229
        });
        await cdp.send('Input.insertText', {text: '日本語'});
        await cdp.detach();

        await expect(textarea).toHaveValue('日本語');
        expect(await appWorker.evaluate(() => globalThis.__composerSent)).toEqual([]);

        // 3. Plain Enter AFTER composition commits sends the confirmed text and clears the field
        await page.keyboard.press('Enter');

        await expect.poll(() => appWorker.evaluate(() => globalThis.__composerSent)).toEqual([
            {fileCount: 0, text: '日本語'}
        ]);
        await expect(textarea).toHaveValue('')
    });

    test('Shift+Enter breaks the line at the caret mid-text, and sendOnEnter: false uses Ctrl+Enter', async ({page}) => {
        const {appWorker, id} = await mountComposer(page);

        await appWorker.evaluate(targetId => {
            globalThis.__composerSent = [];
            Neo.getComponent(targetId).on('send', data => {
                globalThis.__composerSent.push(data.text)
            })
        }, id);

        const textarea = page.locator(`#${id} textarea.neo-textfield-input`);
        await textarea.click();
        await page.keyboard.type('hello world');

        // Move caret into the middle of the text (after "hello") and press Shift+Enter
        await textarea.evaluate(el => {
            el.setSelectionRange(5, 5)
        });
        await page.keyboard.press('Shift+Enter');

        await expect(textarea).toHaveValue('hello\n world');
        expect(await appWorker.evaluate(() => globalThis.__composerSent)).toEqual([]);

        // Plain Enter sends the multi-line message without adding a trailing newline
        await page.keyboard.press('Enter');
        await expect.poll(() => appWorker.evaluate(() => globalThis.__composerSent)).toEqual(['hello\n world']);
        await expect(textarea).toHaveValue('');

        // Switch sendOnEnter to false: plain Enter inserts a newline, Ctrl+Enter sends
        await appWorker.evaluate(targetId => {
            Neo.getComponent(targetId).sendOnEnter = false
        }, id);

        await textarea.click();
        await page.keyboard.type('alpha');
        await page.keyboard.press('Enter');
        await page.keyboard.type('beta');

        await expect(textarea).toHaveValue('alpha\nbeta');
        expect(await appWorker.evaluate(() => globalThis.__composerSent)).toEqual(['hello\n world']);

        await page.keyboard.press('Control+Enter');
        await expect.poll(() => appWorker.evaluate(() => globalThis.__composerSent)).toEqual([
            'hello\n world',
            'alpha\nbeta'
        ]);
        await expect(textarea).toHaveValue('')
    });

    test('grows up to maxHeight then scrolls internally while keeping buttons anchored, and shrinks back after send', async ({page}) => {
        const {id} = await mountComposer(page, {maxHeight: 120, width: 520});

        const textarea = page.locator(`#${id} textarea.neo-textfield-input`);
        await textarea.click();

        const initialBox = await textarea.boundingBox();

        // Grow to 4 lines
        await page.keyboard.type('Line 1');
        for (let i = 2; i <= 4; i++) {
            await page.keyboard.press('Shift+Enter');
            await page.keyboard.type(`Line ${i}`)
        }

        await expect.poll(async () => (await textarea.boundingBox()).height).toBeGreaterThan(initialBox.height + 20);

        // Exceed maxHeight (15 lines) -> clamped at ~120px and scrollable, with buttons anchored below
        for (let i = 5; i <= 15; i++) {
            await page.keyboard.press('Shift+Enter');
            await page.keyboard.type(`Line ${i} with enough text to keep growing`)
        }

        await expect.poll(() => page.evaluate(targetId => {
            const root   = document.getElementById(targetId),
                  ta     = root.querySelector('textarea.neo-textfield-input'),
                  send   = root.querySelector('.neo-chat-composer-send'),
                  attach = root.querySelector('.neo-chat-composer-attach-label'),
                  rRect  = root.getBoundingClientRect(),
                  tRect  = ta.getBoundingClientRect(),
                  sRect  = send.getBoundingClientRect(),
                  aRect  = attach.getBoundingClientRect();

            return {
                attachInside: aRect.top >= tRect.bottom - 1 && aRect.bottom <= rRect.bottom + 1,
                clamped     : ta.clientHeight <= 122,
                scrolls     : ta.scrollHeight > ta.clientHeight + 20,
                sendInside  : sRect.top >= tRect.bottom - 1 && sRect.bottom <= rRect.bottom + 1
            }
        }, id)).toEqual({
            attachInside: true,
            clamped     : true,
            scrolls     : true,
            sendInside  : true
        });

        // Sending clears the text and shrinks the auto-growing textarea back near its initial height
        await page.locator(`#${id} .neo-chat-composer-send`).click();
        await expect(textarea).toHaveValue('');
        await expect.poll(async () => (await textarea.boundingBox()).height).toBeLessThan(initialBox.height + 20)
    });

    test('sends the next message as typed: after the clearing on send, no render writes into the field', async ({page}) => {
        const {appWorker, id} = await mountComposer(page);

        await appWorker.evaluate(targetId => {
            globalThis.__composerSent = [];
            Neo.getComponent(targetId).on('send', ({text}) => {globalThis.__composerSent.push(text)})
        }, id);

        const textarea = page.locator(`#${id} textarea.neo-textfield-input`);

        await textarea.click();
        await page.keyboard.type('Sort by throughput.');

        const valueWrites = await recordValueWrites(page);

        await page.keyboard.press('Enter');
        await expect(textarea).toHaveValue('');

        // A look at the answer, and back to the field. Both render it
        await textarea.blur();
        await expect(page.locator(`#${id} .neo-chat-composer-field`)).not.toHaveClass(/neo-focus/);
        await textarea.focus();
        await page.keyboard.type('Undo that change.');
        await page.keyboard.press('Enter');

        await expect.poll(() => appWorker.evaluate(() => globalThis.__composerSent)).toEqual(['Sort by throughput.', 'Undo that change.']);
        await expect(textarea).toHaveValue('');
        expect(await valueWrites(), 'one blank for each message').toEqual(['', ''])
    });

    test('restores text and files across draft switches and handles pasted screenshots, text, mixed clipboard, and dropped files', async ({page}) => {
        const {appWorker, id} = await mountComposer(page, {width: 560});

        const root     = page.locator(`#${id}`),
              textarea = root.locator('textarea.neo-textfield-input'),
              sendBtn  = root.locator('.neo-chat-composer-send');

        // Empty composer cannot send
        await expect(sendBtn).toBeDisabled();

        // Wait for local paste/drop DOM listeners to register on Main
        await expect.poll(() => appWorker.evaluate(targetId => {
            const map = Neo.manager.DomEvent.items?.[targetId];
            return Boolean(map?.paste?.[0]?.mounted && map?.drop?.[0]?.mounted)
        }, id)).toBe(true);

        // 1. Pasted screenshot becomes a file with an image thumbnail; default is prevented
        const imgPastePrevented = await textarea.evaluate(el => {
            const dt   = new DataTransfer(),
                  png  = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
                  file = new File([png], 'screenshot.png', {type: 'image/png'});
            dt.items.add(file);
            const evt = new ClipboardEvent('paste', {bubbles: true, cancelable: true, clipboardData: dt});
            el.dispatchEvent(evt);
            return evt.defaultPrevented
        });
        expect(imgPastePrevented).toBe(true);

        await expect(root.locator('.neo-chat-composer-file-item')).toHaveCount(1);
        await expect(root.locator('.neo-chat-composer-file-name')).toHaveText('screenshot.png');
        await expect(root.locator('img.neo-chat-composer-file-thumb')).toHaveAttribute('src', /^blob:/);
        // File alone enables Send without text
        await expect(sendBtn).toBeEnabled();

        // 2. Pasted text stays text (default NOT prevented, no new file chip)
        const textPastePrevented = await textarea.evaluate(el => {
            const dt = new DataTransfer();
            dt.setData('text/plain', 'plain clipboard text');
            const evt = new ClipboardEvent('paste', {bubbles: true, cancelable: true, clipboardData: dt});
            el.dispatchEvent(evt);
            return evt.defaultPrevented
        });
        expect(textPastePrevented).toBe(false);
        await expect(root.locator('.neo-chat-composer-file-item')).toHaveCount(1);

        // 3. Mixed clipboard (text + image) leaves default unprevented for text AND attaches the image
        const mixedPastePrevented = await textarea.evaluate(el => {
            const dt   = new DataTransfer(),
                  file = new File(['img2'], 'diagram.png', {type: 'image/png'});
            dt.setData('text/plain', 'caption alongside screenshot');
            dt.items.add(file);
            const evt = new ClipboardEvent('paste', {bubbles: true, cancelable: true, clipboardData: dt});
            el.dispatchEvent(evt);
            return evt.defaultPrevented
        });
        expect(mixedPastePrevented).toBe(false);
        await expect(root.locator('.neo-chat-composer-file-item')).toHaveCount(2);

        // 4. Dropped non-image file attaches cleanly
        const dropPrevented = await root.evaluate(el => {
            const dt   = new DataTransfer(),
                  file = new File(['spec body'], 'architecture.md', {type: 'text/markdown'});
            dt.items.add(file);
            const evt = new DragEvent('drop', {bubbles: true, cancelable: true, dataTransfer: dt});
            el.dispatchEvent(evt);
            return evt.defaultPrevented
        });
        expect(dropPrevented).toBe(true);
        await expect(root.locator('.neo-chat-composer-file-item')).toHaveCount(3);

        // 5. Switch drafts back and forth in the App worker preserving text and exact File attachments
        await textarea.click();
        await page.keyboard.type('Thread A draft');

        await appWorker.evaluate(targetId => {
            const cmp = Neo.getComponent(targetId);
            globalThis.__draftA = cmp.draft;
            cmp.draft = {
                files: [new File(['b'], 'thread-b.txt', {type: 'text/plain'})],
                text : 'Thread B draft'
            }
        }, id);

        await expect(textarea).toHaveValue('Thread B draft');
        await expect(root.locator('.neo-chat-composer-file-item')).toHaveCount(1);
        await expect(root.locator('.neo-chat-composer-file-name')).toHaveText('thread-b.txt');

        // Switch back to Draft A
        await appWorker.evaluate(targetId => {
            Neo.getComponent(targetId).draft = globalThis.__draftA
        }, id);

        await expect(textarea).toHaveValue('Thread A draft');
        await expect(root.locator('.neo-chat-composer-file-item')).toHaveCount(3);
        await expect(root.locator('.neo-chat-composer-file-name').first()).toHaveText('screenshot.png')
    });

    test('exposes accessible names, enforces field -> files -> send Tab order, and toggles Stop while running', async ({page}) => {
        const {appWorker, id} = await mountComposer(page, {width: 560});

        await appWorker.evaluate(targetId => {
            const cmp = Neo.getComponent(targetId);
            globalThis.__stopCount = 0;
            cmp.on('stop', () => globalThis.__stopCount++);
            cmp.draft = {
                files: [new File(['notes'], 'notes.txt', {type: 'text/plain'})],
                text : 'Ready to review'
            }
        }, id);

        const root      = page.locator(`#${id}`),
              textarea  = root.locator('textarea.neo-textfield-input'),
              removeBtn = root.locator('.neo-chat-composer-file-remove'),
              fileInput = root.locator('input.neo-chat-composer-file-input'),
              sendBtn   = root.locator('.neo-chat-composer-send');

        await expect(textarea).toHaveAttribute('aria-label', 'Message');
        await expect(removeBtn).toHaveAttribute('aria-label', 'Remove notes.txt');
        await expect(fileInput).toHaveAttribute('aria-label', 'Attach files');
        await expect(sendBtn).toHaveAttribute('aria-label', 'Send');

        // Verify strict Tab order: field -> files (remove, attach) -> send
        await textarea.focus();
        const tabChain = [];

        const recordActive = () => page.evaluate(() => {
            const el = document.activeElement;
            return el ? `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}` : null
        });

        tabChain.push(await recordActive());
        for (let i = 0; i < 3; i++) {
            await page.keyboard.press('Tab');
            tabChain.push(await recordActive())
        }

        expect(tabChain[0]).toContain('textarea.neo-textfield-input');
        expect(tabChain[1]).toContain('button.neo-chat-composer-file-remove');
        expect(tabChain[2]).toContain('input.neo-chat-composer-file-input');
        expect(tabChain[3]).toContain('button.neo-chat-composer-send');

        // Running switches Send -> Stop and emits stop without clearing draft
        await appWorker.evaluate(targetId => {
            Neo.getComponent(targetId).running = true
        }, id);

        await expect(sendBtn).toBeEnabled();
        await expect(sendBtn).toHaveAttribute('aria-label', 'Stop');
        await expect(sendBtn).toContainText('Stop');

        await sendBtn.click();
        await expect.poll(() => appWorker.evaluate(() => globalThis.__stopCount)).toBe(1);
        await expect(textarea).toHaveValue('Ready to review')
    });

    for (const [source, prefix] of [['typed', 'Stock 1 '], ['line break', 'Stock 1\n'], ['restored', '  Stock 1  ']]) {
        test(`continues the exact ${source} draft after leaving the field`, async ({page}) => {
            const {appWorker, id} = await mountComposer(page, {fieldConfig: {placeholderText: 'Ask here', rows: 3}}),
                  field           = page.locator(`#${id} textarea.neo-textfield-input`),
                  read            = () => appWorker.evaluate(targetId => Neo.getComponent(targetId).draft.text, id);

            await appWorker.evaluate(({targetId, text}) => {
                const composer = Neo.getComponent(targetId);
                globalThis.__composerSent = [];
                composer.on('send', data => globalThis.__composerSent.push(data.text));
                if (text) composer.draft = {files: [], text}
            }, {targetId: id, text: source === 'restored' ? prefix : ''});

            await expect(field).toHaveAttribute('placeholder', 'Ask here');
            await field.focus();
            if (source !== 'restored') {
                await page.keyboard.type('Stock 1');
                await page.keyboard.press(source === 'typed' ? 'Space' : 'Shift+Enter')
            }

            await expect(field).toHaveValue(prefix);
            await expect.poll(read).toBe(prefix);
            await field.press('Tab');
            await expect.poll(() => appWorker.evaluate(async targetId => {
                const field = Neo.getComponent(targetId).getField();
                if (field.containsFocus) return null;
                await field.promiseUpdate();
                return field.getInputEl().value
            }, id)).toBe(prefix);
            await expect(field).toHaveValue(prefix);
            await expect.poll(read).toBe(prefix);
            await page.keyboard.press('Shift+Tab');
            await expect(field).toBeFocused();
            await field.press('End');
            await page.keyboard.type('remaining');
            await expect(field).toHaveValue(prefix + 'remaining');
            await expect.poll(read).toBe(prefix + 'remaining');
            await field.press('Enter');
            await expect.poll(() => appWorker.evaluate(() => globalThis.__composerSent)).toEqual([prefix + 'remaining']);
            await expect(field).toHaveValue('')
        })
    }

    test('a replacement draft wins over earlier whitespace, and blank text cannot be sent', async ({page}) => {
        const {appWorker, id} = await mountComposer(page),
              field           = page.locator(`#${id} textarea.neo-textfield-input`),
              send            = page.locator(`#${id} .neo-chat-composer-send`),
              replace         = text => appWorker.evaluate(({targetId, text}) => {
                  Neo.getComponent(targetId).draft = {files: [], text}
              }, {targetId: id, text});

        await field.fill('  same  ');
        await expect.poll(() => appWorker.evaluate(targetId => Neo.getComponent(targetId).draft.text, id)).toBe('  same  ');
        await field.press('Tab');
        await replace('same');
        await expect(field).toHaveValue('same');
        await replace('   ');
        await expect(field).toHaveValue('   ');
        await expect(send).toBeDisabled();
        await field.press('Enter');
        await field.press('Tab');
        await expect(field).toHaveValue('   ');
        await appWorker.evaluate(targetId => Neo.getComponent(targetId).clear(), id);
        await expect(field).toHaveValue('');
        await expect(send).toBeDisabled()
    });

    test('keeps draftChange consistent with trailing spaces and clear(), and hides the files slot when files: false', async ({page}) => {
        const {appWorker, id} = await mountComposer(page, {files: false, width: 520});

        await appWorker.evaluate(targetId => {
            const cmp = Neo.getComponent(targetId);
            globalThis.__draftEvents = [];
            cmp.on('draftChange', data => {
                globalThis.__draftEvents.push({fileCount: data.draft.files.length, text: data.draft.text})
            })
        }, id);

        const root     = page.locator(`#${id}`),
              textarea = root.locator('textarea.neo-textfield-input'),
              sendBtn  = root.locator('.neo-chat-composer-send');

        // files: false hides the attachment slot from the DOM at construction time
        await expect(root).toHaveClass(/neo-chat-composer-no-files/);
        await expect(root.locator('.neo-chat-composer-files')).toHaveCount(0);

        // Typing 'Hello' then a trailing space emits draftChange matching composer.draft
        await textarea.click();
        await page.keyboard.type('Hello');
        await expect.poll(() => appWorker.evaluate(targetId => ({
            draft: Neo.getComponent(targetId).draft.text,
            last : globalThis.__draftEvents.at(-1)?.text
        }), id)).toEqual({draft: 'Hello', last: 'Hello'});

        await page.keyboard.type(' ');
        await expect.poll(() => appWorker.evaluate(targetId => ({
            draft: Neo.getComponent(targetId).draft.text,
            last : globalThis.__draftEvents.at(-1)?.text
        }), id)).toEqual({draft: 'Hello ', last: 'Hello '});

        // clear() empties DOM and emits draftChange matching empty draft
        await appWorker.evaluate(targetId => {
            Neo.getComponent(targetId).clear()
        }, id);

        await expect(textarea).toHaveValue('');
        await expect(sendBtn).toBeDisabled();
        await expect.poll(() => appWorker.evaluate(targetId => ({
            draft: Neo.getComponent(targetId).draft.text,
            last : globalThis.__draftEvents.at(-1)?.text
        }), id)).toEqual({draft: '', last: ''})
    });

    for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
        test(`${theme}: meets >= 4.5:1 WCAG AA contrast, honors reduced motion, and has zero overflow at 390px`, async ({page}) => {
            await page.emulateMedia({reducedMotion: 'reduce'});
            await page.setViewportSize({width: 390, height: 844});

            await page.evaluate(async activeTheme => {
                await Neo.worker.App.setConfigs({
                    id    : 'component-test-viewport',
                    layout: {align: 'stretch', ntype: 'vbox'},
                    style : {gap: '16px', padding: '16px'},
                    theme : activeTheme
                })
            }, theme);

            const {appWorker, id} = await mountComposer(page, {maxHeight: 140});

            await appWorker.evaluate(targetId => {
                const cmp = Neo.getComponent(targetId);
                cmp.draft = {
                    files: [
                        new File(['long'], 'very-long-deployment-report-2026-final.pdf', {type: 'application/pdf'})
                    ],
                    text : 'Reviewing mobile composer layout with long attachment names.'
                }
            }, id);

            await expect(page.locator(`#${id} .neo-chat-composer-file-item`)).toHaveCount(1);
            await expect(page.locator(`#${id} .neo-chat-composer-send`)).toBeEnabled();

            // Contrast in Send mode
            const sendRatios = await measureContrast(page, {
                attachText: `#${id} .neo-chat-composer-attach-label`,
                chipName  : `#${id} .neo-chat-composer-file-name`,
                fieldText : `#${id} textarea.neo-textfield-input`,
                sendText  : `#${id} .neo-chat-composer-send .neo-button-text`
            });

            for (const [key, ratio] of Object.entries(sendRatios)) {
                expect(ratio, `${theme} ${key} contrast`).toBeGreaterThanOrEqual(4.5)
            }

            // Contrast in Stop mode
            await appWorker.evaluate(targetId => {
                Neo.getComponent(targetId).running = true
            }, id);
            await expect(page.locator(`#${id} .neo-chat-composer-stop`)).toBeVisible();

            const stopRatios = await measureContrast(page, {
                stopText: `#${id} .neo-chat-composer-stop .neo-button-text`
            });
            expect(stopRatios.stopText, `${theme} stopText contrast`).toBeGreaterThanOrEqual(4.5);

            // Reduced motion disables CSS transitions and 390px viewport has zero horizontal overflow
            const layoutMetrics = await page.evaluate(targetId => {
                const root = document.getElementById(targetId),
                      rect = root.getBoundingClientRect();

                return {
                    composerRight     : rect.right,
                    docScrollWidth    : document.documentElement.scrollWidth,
                    transitionDuration: getComputedStyle(root).transitionDuration
                }
            }, id);

            expect(layoutMetrics.transitionDuration).toBe('0s');
            expect(layoutMetrics.docScrollWidth).toBeLessThanOrEqual(390);
            expect(layoutMetrics.composerRight).toBeLessThanOrEqual(390.5)
        })
    }
});
