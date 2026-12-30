import {test, expect} from '@playwright/test';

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
 * Computes WCAG contrast ratios on the rendered DOM tree.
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

test.describe('Neo.chat.part.Reasoning browser contract', () => {
    test('AC-1..AC-5: closed height stays constant over 100 updates, Markdown is lazy, elapsed uses timestamps, and announcements fire only on start/end', async ({page}) => {
        await page.setViewportSize({width: 720, height: 680});

        await page.evaluate(async () => {
            await Neo.worker.App.setConfigs({
                id    : 'component-test-viewport',
                layout: {align: 'stretch', ntype: 'vbox'},
                style : {gap: '16px', padding: '24px'},
                theme : 'neo-theme-neo-light'
            })
        });

        const startedAt = new Date(Date.now() - 12_000).toISOString();

        const reasoningId = await page.evaluate(async startIso => {
            const result = await Neo.worker.App.createNeoInstance({
                flex      : 'none',
                importPath: '../chat/part/Reasoning.mjs',
                ntype     : 'chat-part-reasoning',
                parentId  : 'component-test-viewport',
                part      : {
                    endedAt  : null,
                    id       : 'r-browser-1',
                    startedAt: startIso,
                    text     : 'Step 0: initializing plan',
                    type     : 'reasoning'
                }
            });

            if (!result.success) throw new Error(result.error.message);
            return result.id
        }, startedAt);
        createdIds.push(reasoningId);

        const root    = page.locator(`#${reasoningId}`),
              toggle  = root.locator('.neo-chat-part-reasoning-toggle'),
              label   = root.locator('.neo-chat-part-reasoning-label'),
              preview = root.locator('.neo-chat-part-reasoning-preview'),
              live    = root.locator('.neo-chat-part-reasoning-live');

        await expect(root).toBeVisible();
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(toggle).toHaveAccessibleName('Thinking');
        await expect(label).toContainText(/Thinking for 1[2-5] s/);
        await expect(preview).toHaveText('Step 0: initializing plan');
        await expect(live).toHaveText('Thinking');
        await expect(root.locator('.neo-markdown-vdom')).toHaveCount(0);

        // Record initial closed height and attach live-region MutationObserver
        const initialHeight = await root.evaluate(el => el.getBoundingClientRect().height);

        await page.evaluate(id => {
            const liveEl = document.querySelector(`#${id} .neo-chat-part-reasoning-live`);
            window.__liveChanges = [];
            window.__liveObserver = new MutationObserver(() => {
                window.__liveChanges.push(liveEl.textContent)
            });
            window.__liveObserver.observe(liveEl, {characterData: true, childList: true, subtree: true})
        }, reasoningId);

        await expect.poll(() => page.workers().some(w => w.url().includes('/worker/App'))).toBe(true);
        const appWorker = page.workers().find(w => w.url().includes('/worker/App'));

        // Stream 100 updates with multi-line, markdown, and very long unbroken lines
        const finalText = await appWorker.evaluate(({id, startIso}) => {
            const cmp  = Neo.getComponent(id);
            let   text = 'Step 0: initializing plan';

            for (let i = 1; i <= 100; i++) {
                const suffix = i % 10 === 0 ? ' — ' + 'verifying-long-dependency-graph-edge-'.repeat(6) : '';
                text        += `\n### Step ${i}\n**Inspecting candidate ${i}${suffix}\n\n`;
                cmp.part     = {endedAt: null, id: 'r-browser-1', startedAt: startIso, text, type: 'reasoning'}
            }

            return text
        }, {id: reasoningId, startIso: startedAt});

        await expect(preview).toContainText('Inspecting candidate 100');
        await expect(preview).not.toContainText('**');
        await expect(toggle).toHaveAccessibleName('Thinking');

        // AC-1: height after 100 updates equals height before
        const heightAfter100 = await root.evaluate(el => el.getBoundingClientRect().height);
        expect(Math.abs(heightAfter100 - initialHeight)).toBeLessThanOrEqual(0.5);

        // AC-2: still zero Markdown component instances before first open
        await expect(root.locator('.neo-markdown-vdom')).toHaveCount(0);
        const bodyCountBeforeOpen = await appWorker.evaluate(id => Neo.getComponent(id).getReference('body').items.length, reasoningId);
        expect(bodyCountBeforeOpen).toBe(0);

        // AC-5: zero announcements during all 100 intermediate updates
        expect(await page.evaluate(() => window.__liveChanges)).toEqual([]);

        // AC-3: finish reasoning with exact 48 s span (independent of ticks)
        const endedAt = new Date(Date.parse(startedAt) + 48_000).toISOString();

        await appWorker.evaluate(({endIso, id, startIso, text}) => {
            Neo.getComponent(id).part = {
                endedAt  : endIso,
                id       : 'r-browser-1',
                startedAt: startIso,
                text,
                type     : 'reasoning'
            }
        }, {endIso: endedAt, id: reasoningId, startIso: startedAt, text: finalText});

        await expect(label).toHaveText('Thought for 48 s');
        await expect(toggle).toHaveAccessibleName('Thought for 48 s');
        await expect(preview).toHaveCount(0);
        await expect(root.locator('.neo-chat-part-reasoning-ellipsis')).toHaveCount(0);
        await expect.poll(() => page.evaluate(() => window.__liveChanges)).toEqual(['Thought for 48 s']);

        // AC-2: first click lazily creates the Markdown component with virtualize: false
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await expect(root.locator('.neo-markdown-vdom')).toHaveCount(1);
        await expect(root.locator('.neo-markdown-vdom h3').first()).toHaveText('Step 1');

        const mdMeta = await appWorker.evaluate(id => {
            const items = Neo.getComponent(id).getReference('body').items;

            return {
                count     : items.length,
                firstId   : items[0]?.id ?? null,
                virtualize: items[0]?.virtualize ?? null
            }
        }, reasoningId);

        expect(mdMeta.count).toBe(1);
        expect(mdMeta.virtualize).toBe(false);

        // Close and reopen reuses the same Markdown instance and produces zero extra announcements
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(root.locator('.neo-markdown-vdom')).toHaveCount(0);

        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await expect(root.locator('.neo-markdown-vdom')).toHaveCount(1);

        const reusedId = await appWorker.evaluate(id => Neo.getComponent(id).getReference('body').items[0]?.id ?? null, reasoningId);
        expect(reusedId).toBe(mdMeta.firstId);
        expect(await page.evaluate(() => window.__liveChanges)).toEqual(['Thought for 48 s']);

        // AC-4: part without startedAt displays "Thinking" without a number
        await appWorker.evaluate(id => {
            Neo.getComponent(id).set({
                expanded: false,
                part    : {endedAt: null, id: 'r-no-ts', startedAt: null, text: 'Untimed thought', type: 'reasoning'}
            })
        }, reasoningId);

        await expect(label).toHaveText('Thinking');
        await expect(preview).toHaveText('Untimed thought')
    });

    test('AC-6: prefers-reduced-motion switches preview fading and dot animations off', async ({page}) => {
        await page.setViewportSize({width: 720, height: 500});
        await page.emulateMedia({reducedMotion: 'no-preference'});

        await page.evaluate(async () => {
            await Neo.worker.App.setConfigs({
                id    : 'component-test-viewport',
                layout: {align: 'stretch', ntype: 'vbox'},
                style : {padding: '24px'},
                theme : 'neo-theme-neo-light'
            })
        });

        const reasoningId = await page.evaluate(async () => {
            const result = await Neo.worker.App.createNeoInstance({
                flex      : 'none',
                importPath: '../chat/part/Reasoning.mjs',
                ntype     : 'chat-part-reasoning',
                parentId  : 'component-test-viewport',
                part      : {
                    endedAt  : null,
                    id       : 'r-motion',
                    startedAt: new Date(Date.now() - 8000).toISOString(),
                    text     : 'Checking reduced motion behavior',
                    type     : 'reasoning'
                }
            });

            if (!result.success) throw new Error(result.error.message);
            return result.id
        });
        createdIds.push(reasoningId);

        const preview = page.locator(`#${reasoningId} .neo-chat-part-reasoning-preview`);
        await expect(preview).toBeVisible();

        const normalStyles = await page.evaluate(id => {
            const prevCss = getComputedStyle(document.querySelector(`#${id} .neo-chat-part-reasoning-preview`)),
                  dotCss  = getComputedStyle(document.querySelector(`#${id} .neo-chat-part-reasoning-dot`));

            return {
                dotAnimation    : dotCss.animationName,
                previewAnimation: prevCss.animationName,
                previewMask     : prevCss.maskImage
            }
        }, reasoningId);

        expect(normalStyles.previewAnimation).toBe('neo-chat-part-reasoning-fade');
        expect(normalStyles.previewMask).not.toBe('none');
        expect(normalStyles.dotAnimation).toBe('neo-chat-part-reasoning-dot-pulse');

        await page.emulateMedia({reducedMotion: 'reduce'});

        const reducedStyles = await page.evaluate(id => {
            const prevCss = getComputedStyle(document.querySelector(`#${id} .neo-chat-part-reasoning-preview`)),
                  dotCss  = getComputedStyle(document.querySelector(`#${id} .neo-chat-part-reasoning-dot`));

            return {
                dotAnimation     : dotCss.animationName,
                previewAnimation : prevCss.animationName,
                previewMask      : prevCss.maskImage,
                previewOpacity   : prevCss.opacity,
                previewTransition: prevCss.transitionDuration
            }
        }, reasoningId);

        expect(reducedStyles.previewAnimation).toBe('none');
        expect(reducedStyles.previewMask).toBe('none');
        expect(reducedStyles.previewOpacity).toBe('1');
        expect(reducedStyles.previewTransition).toBe('0s');
        expect(reducedStyles.dotAnimation).toBe('none')
    });

    for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
        test(`${theme}: MessageView renders active, collapsed, and expanded Reasoning parts with WCAG AA contrast`, async ({page}) => {
            await page.setViewportSize({width: 820, height: 720});

            await page.evaluate(async activeTheme => {
                await Neo.worker.App.setConfigs({
                    id    : 'component-test-viewport',
                    layout: {align: 'stretch', ntype: 'vbox'},
                    style : {gap: '16px', padding: '24px'},
                    theme : activeTheme
                })
            }, theme);

            const now = Date.now();

            const msgId = await page.evaluate(async ts => {
                const result = await Neo.worker.App.createNeoInstance({
                    flex      : 'none',
                    importPath: '../chat/MessageView.mjs',
                    ntype     : 'chat-message-view',
                    parentId  : 'component-test-viewport',
                    record    : {
                        createdAt: new Date(ts).toISOString(),
                        id       : 'msg-reasoning-demo',
                        parts    : [
                            {
                                endedAt  : new Date(ts - 10_000).toISOString(),
                                id       : 'r-done-collapsed',
                                startedAt: new Date(ts - 58_000).toISOString(),
                                text     : 'Verified cache keys and dependency graph.\nAll preconditions satisfied.',
                                type     : 'reasoning'
                            },
                            {
                                endedAt  : null,
                                id       : 'r-active',
                                startedAt: new Date(ts - 12_000).toISOString(),
                                text     : 'Comparing layout metrics across light and dark tokens\nChecking final response formatting',
                                type     : 'reasoning'
                            },
                            {
                                id  : 't-answer',
                                text: '### Summary\n\nThe reasoning stays tucked above the answer while still accessible with one click.',
                                type: 'text'
                            }
                        ],
                        role  : 'assistant',
                        status: 'streaming'
                    }
                });

                if (!result.success) throw new Error(result.error.message);
                return result.id
            }, now);
            createdIds.push(msgId);

            const root      = page.locator(`#${msgId}`),
                  parts     = root.locator('.neo-chat-part-reasoning'),
                  collapsed = parts.nth(0),
                  active    = parts.nth(1);

            await expect(parts).toHaveCount(2);
            await expect(collapsed.locator('.neo-chat-part-reasoning-label')).toHaveText('Thought for 48 s');
            await expect(active.locator('.neo-chat-part-reasoning-label')).toContainText(/Thinking for 1[2-5] s/);
            await expect(active.locator('.neo-chat-part-reasoning-preview')).toHaveText('Checking final response formatting');

            // Expand first reasoning card to check expanded Markdown contrast as well
            await collapsed.locator('.neo-chat-part-reasoning-toggle').click();
            await expect(collapsed.locator('.neo-markdown-vdom')).toBeVisible();

            const ratios = await measureContrast(page, {
                activeLabel  : `#${msgId} .neo-chat-part-reasoning:nth-of-type(2) .neo-chat-part-reasoning-toggle`,
                collapsedBody: `#${msgId} .neo-chat-part-reasoning:nth-of-type(1) .neo-chat-part-reasoning-body`,
                collapsedHdr : `#${msgId} .neo-chat-part-reasoning:nth-of-type(1) .neo-chat-part-reasoning-toggle`,
                preview      : `#${msgId} .neo-chat-part-reasoning:nth-of-type(2) .neo-chat-part-reasoning-preview`
            });

            expect(ratios.activeLabel).toBeGreaterThanOrEqual(4.5);
            expect(ratios.collapsedBody).toBeGreaterThanOrEqual(4.5);
            expect(ratios.collapsedHdr).toBeGreaterThanOrEqual(4.5);
            expect(ratios.preview).toBeGreaterThanOrEqual(4.5)
        })
    }
});
