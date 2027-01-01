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
 * Computes WCAG contrast ratios on the rendered light/dark DOM tree.
 * @param {import('@playwright/test').Page} page
 * @param {String[]} selectors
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

test.describe('Neo.chat.MessageView browser contract', () => {
    test('renders user and assistant messages with non-color distinction, Unknown part disclosure, Copy, and Retry', async ({page}) => {
        await page.setViewportSize({width: 820, height: 720});

        // Capture clipboard writes from the Main thread
        await page.evaluate(() => {
            window.__copiedTexts = [];
            Object.defineProperty(navigator, 'clipboard', {
                configurable: true,
                value       : {
                    writeText: async text => {
                        window.__copiedTexts.push(text)
                    }
                }
            })
        });

        await page.evaluate(async () => {
            await Neo.worker.App.setConfigs({
                id    : 'component-test-viewport',
                layout: {align: 'stretch', ntype: 'vbox'},
                style : {gap: '16px', padding: '24px'},
                theme : 'neo-theme-neo-light'
            })
        });

        const userMsgId = await page.evaluate(async () => {
            const result = await Neo.worker.App.createNeoInstance({
                flex      : 'none',
                importPath: '../chat/MessageView.mjs',
                ntype     : 'chat-message-view',
                parentId  : 'component-test-viewport',
                record    : {
                    createdAt: '2026-12-29T10:15:00.000Z',
                    id       : 'msg-user-1',
                    parts    : [{text: 'Summarize the Berlin deployment checklist and show the tool output.', type: 'text'}],
                    role     : 'user',
                    status   : 'complete'
                }
            });

            if (!result.success) throw new Error(result.error.message);
            return result.id
        });
        createdIds.push(userMsgId);

        const assistantMsgId = await page.evaluate(async () => {
            const result = await Neo.worker.App.createNeoInstance({
                flex      : 'none',
                importPath: '../chat/MessageView.mjs',
                ntype     : 'chat-message-view',
                parentId  : 'component-test-viewport',
                record    : {
                    createdAt: '2026-12-29T10:15:08.000Z',
                    id       : 'msg-assistant-1',
                    parts    : [
                        {
                            text: '### Deployment Readiness\n\nAll checks are **green** for `berlin-prod`.\n\n- Theme build passed\n- Unit & component tests verified',
                            type: 'text'
                        },
                        {
                            args  : '{"env":"berlin-prod"}',
                            id    : 'cw-deploy-1',
                            name  : 'verify_release',
                            status: 'done',
                            type  : 'customWidget'
                        }
                    ],
                    role  : 'assistant',
                    status: 'streaming'
                }
            });

            if (!result.success) throw new Error(result.error.message);
            return result.id
        });
        createdIds.push(assistantMsgId);

        const userRoot      = page.locator(`#${userMsgId}`),
              assistantRoot = page.locator(`#${assistantMsgId}`);

        await expect(userRoot).toBeVisible();
        await expect(assistantRoot).toBeVisible();

        // Non-color distinction: explicit role labels, attributes, structural alignment & leading accent rail
        await expect(userRoot).toHaveAttribute('data-role', 'user');
        await expect(assistantRoot).toHaveAttribute('data-role', 'assistant');
        await expect(userRoot.locator('.neo-chat-message-role')).toHaveText('You');
        await expect(assistantRoot.locator('.neo-chat-message-role')).toHaveText('Assistant');
        await expect(assistantRoot.locator('.neo-chat-message-status')).toHaveText('Streaming');
        await expect(assistantRoot.locator('time.neo-chat-message-timestamp')).toBeVisible();

        const geometry = await page.evaluate(([uId, aId]) => {
            const uEl     = document.getElementById(uId),
                  aEl     = document.getElementById(aId),
                  uRect   = uEl.getBoundingClientRect(),
                  aRect   = aEl.getBoundingClientRect(),
                  aCss    = getComputedStyle(aEl),
                  txtRect = aEl.querySelector('.neo-chat-part-text').getBoundingClientRect(),
                  unkRect = aEl.querySelector('.neo-chat-part-unknown').getBoundingClientRect(),
                  ftrRect = aEl.querySelector('.neo-chat-message-footer').getBoundingClientRect();

            return {
                assistantRailWidth: parseFloat(aCss.borderInlineStartWidth),
                partsNonOverlap   : txtRect.bottom <= unkRect.top + 1 && unkRect.bottom <= ftrRect.top + 1,
                userAlignedRight  : uRect.left > aRect.left + 20,
                userNarrower      : uRect.width < aRect.width - 20
            }
        }, [userMsgId, assistantMsgId]);

        expect(geometry.assistantRailWidth).toBeGreaterThanOrEqual(3);
        expect(geometry.partsNonOverlap).toBe(true);
        expect(geometry.userAlignedRight).toBe(true);
        expect(geometry.userNarrower).toBe(true);

        // Unknown part starts collapsed and expands/collapses on click
        const toggleBtn = assistantRoot.locator('.neo-chat-part-unknown-toggle'),
              jsonBody  = assistantRoot.locator('.neo-chat-part-unknown-body');

        await expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
        await expect(toggleBtn).toContainText('customWidget');
        await expect(jsonBody).toHaveCount(0);

        await toggleBtn.click();
        await expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
        await expect(jsonBody).toBeVisible();
        await expect(jsonBody).toContainText('"verify_release"');

        await toggleBtn.click();
        await expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
        await expect(jsonBody).toHaveCount(0);

        // Copy button writes the Markdown source to navigator.clipboard
        await assistantRoot.locator('.neo-chat-message-copy').click();
        await expect.poll(() => page.evaluate(() => window.__copiedTexts)).toEqual([
            '### Deployment Readiness\n\nAll checks are **green** for `berlin-prod`.\n\n- Theme build passed\n- Unit & component tests verified'
        ]);

        // Retry button fires the `retry` event on the MessageView instance inside the App worker
        await expect.poll(() => page.workers().some(worker => worker.url().includes('/worker/App'))).toBe(true);
        const appWorker = page.workers().find(worker => worker.url().includes('/worker/App'));

        await appWorker.evaluate(id => {
            globalThis.__chatRetryEvents = [];
            Neo.getComponent(id).on('retry', data => {
                globalThis.__chatRetryEvents.push(data.record?.id ?? null)
            })
        }, assistantMsgId);

        await assistantRoot.locator('.neo-chat-message-retry').click();
        await expect.poll(() => appWorker.evaluate(() => globalThis.__chatRetryEvents)).toEqual(['msg-assistant-1'])
    });

    for (const dir of ['ltr', 'rtl']) {
        test(`a user message alone in a flex column stands at the end side, ${dir}`, async ({page}) => {
            const id = await page.evaluate(async value => {
                document.documentElement.dir = value;

                await Neo.worker.App.setConfigs({
                    id    : 'component-test-viewport',
                    layout: {align: 'stretch', ntype: 'vbox'},
                    style : {padding: '24px'},
                    theme : 'neo-theme-neo-light'
                });

                const result = await Neo.worker.App.createNeoInstance({
                    flex      : 'none',
                    importPath: '../chat/MessageView.mjs',
                    ntype     : 'chat-message-view',
                    parentId  : 'component-test-viewport',
                    record    : {id: 'msg-alone', parts: [{text: 'Short one?', type: 'text'}], role: 'user', status: 'complete'}
                });

                if (!result.success) throw new Error(result.error.message);
                return result.id
            }, dir);
            createdIds.push(id);

            const readGaps = () => page.locator(`#${id}`).evaluate(node => {
                const rect   = node.getBoundingClientRect(),
                      parent = node.parentElement.getBoundingClientRect(),
                      gaps   = [rect.left - parent.left, parent.right - rect.right].map(Math.round);

                return getComputedStyle(node).direction === 'rtl' ? gaps.reverse() : gaps
            });

            await expect.poll(async () => (await readGaps())[1], {message: 'gap at the end side'}).toBe(24);
            expect((await readGaps())[0], 'gap at the start side').toBeGreaterThan(200)
        })
    }

    for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
        test(`${theme}: user and assistant message text and role labels meet >= 4.5:1 WCAG AA contrast`, async ({page}) => {
            await page.setViewportSize({width: 820, height: 680});

            await page.evaluate(async activeTheme => {
                await Neo.worker.App.setConfigs({
                    id    : 'component-test-viewport',
                    layout: {align: 'stretch', ntype: 'vbox'},
                    style : {gap: '16px', padding: '24px'},
                    theme : activeTheme
                })
            }, theme);

            const userMsgId = await page.evaluate(async () => {
                const result = await Neo.worker.App.createNeoInstance({
                    flex      : 'none',
                    importPath: '../chat/MessageView.mjs',
                    ntype     : 'chat-message-view',
                    parentId  : 'component-test-viewport',
                    record    : {
                        createdAt: '2026-12-29T10:15:00.000Z',
                        id       : 'msg-theme-u',
                        parts    : [{text: 'Can you summarize our **Neo.mjs** chat architecture?', type: 'text'}],
                        role     : 'user',
                        status   : 'complete'
                    }
                });

                if (!result.success) throw new Error(result.error.message);
                return result.id
            });
            createdIds.push(userMsgId);

            const assistantMsgId = await page.evaluate(async () => {
                const result = await Neo.worker.App.createNeoInstance({
                    flex      : 'none',
                    importPath: '../chat/MessageView.mjs',
                    ntype     : 'chat-message-view',
                    parentId  : 'component-test-viewport',
                    record    : {
                        createdAt: '2026-12-29T10:15:04.000Z',
                        id       : 'msg-theme-a',
                        parts    : [
                            {
                                text: '### MessageView Parts\n\nEach part maps via `partModules` with zero redraws on untouched siblings:\n\n```js\npartModules: {booking: {module: BookingPart}}\n```',
                                type: 'text'
                            },
                            {
                                id    : 'cw-search',
                                name  : 'search_docs',
                                status: 'done',
                                type  : 'customWidget'
                            }
                        ],
                        role  : 'assistant',
                        status: 'complete'
                    }
                });

                if (!result.success) throw new Error(result.error.message);
                return result.id
            });
            createdIds.push(assistantMsgId);

            await expect(page.locator(`#${userMsgId}`)).toBeVisible();
            await expect(page.locator(`#${assistantMsgId}`)).toBeVisible();
            await expect(page.locator('#component-test-viewport')).toHaveClass(new RegExp(theme));

            // Wait for theme stylesheet rules to apply (borderInlineStartWidth >= 3px proves MessageView.css + theme-base loaded)
            await expect.poll(() => page.evaluate(id => {
                const el = document.getElementById(id);
                return el ? parseFloat(getComputedStyle(el).borderInlineStartWidth) : 0
            }, assistantMsgId)).toBeGreaterThanOrEqual(3);

            const ratios = await measureContrast(page, {
                assistantRole: `#${assistantMsgId} .neo-chat-message-role`,
                assistantText: `#${assistantMsgId} .neo-chat-part-text p`,
                unknownToggle: `#${assistantMsgId} .neo-chat-part-unknown-toggle`,
                userRole     : `#${userMsgId} .neo-chat-message-role`,
                userText     : `#${userMsgId} .neo-chat-part-text p`
            });

            expect(ratios.userRole).toBeGreaterThanOrEqual(4.5);
            expect(ratios.userText).toBeGreaterThanOrEqual(4.5);
            expect(ratios.assistantRole).toBeGreaterThanOrEqual(4.5);
            expect(ratios.assistantText).toBeGreaterThanOrEqual(4.5);
            expect(ratios.unknownToggle).toBeGreaterThanOrEqual(4.5);

            // Unknown disclosure chevron respects prefers-reduced-motion via --neo-duration-fast
            await page.emulateMedia({reducedMotion: 'reduce'});

            const reducedMotion = await page.evaluate(id => {
                const chevron = document.querySelector(`#${id} .neo-chat-part-unknown-chevron`),
                      styles  = getComputedStyle(chevron);

                return {
                    durationToken     : styles.getPropertyValue('--neo-duration-fast').trim(),
                    matchesMedia      : window.matchMedia('(prefers-reduced-motion: reduce)').matches,
                    transitionDuration: styles.transitionDuration
                }
            }, assistantMsgId);

            expect(reducedMotion.matchesMedia).toBe(true);
            expect(reducedMotion.durationToken).toBe('0ms');
            expect(reducedMotion.transitionDuration).toBe('0s')
        })
    }
});
