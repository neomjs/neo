import {test, expect} from '@playwright/test';

let createdIds = [];

test.afterEach(async ({page}) => {
    if (createdIds.length === 0) {
        return
    }

    for (const id of createdIds.reverse()) {
        const result = await page.evaluate(targetId => Neo.worker.App.destroyNeoInstance(targetId), id);
        expect(result.success).toBe(true)
    }

    createdIds = []
});

/**
 * Computes WCAG contrast ratios on rendered DOM elements.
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

/**
 * Waits for the App worker on the current page.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<import('@playwright/test').Worker>}
 */
async function getAppWorker(page) {
    await expect.poll(() => page.workers().some(worker => worker.url().includes('/worker/App'))).toBe(true);
    return page.workers().find(worker => worker.url().includes('/worker/App'))
}

test.describe('Neo.chat.Container browser contract', () => {
    test('AC-1 & AC-3: standalone replay page runs declaratively and signals waitingFirstToken within 100 ms', async ({page}) => {
        await page.goto('examples/chat/container/index.html');

        const containerEl = page.locator('.neo-chat-container');
        await expect(containerEl).toBeVisible();
        await expect(page.locator('.neo-chat-container-empty .neo-empty-state-title')).toHaveText('Start a conversation');
        await expect(page.locator('.neo-chat-container-suggestion')).toHaveCount(2);

        const appWorker = await getAppWorker(page);

        // Measure real browser click -> visible status latency in-page (excluding Playwright CDP IPC jitter)
        await page.evaluate(() => {
            window.__neoStatusTiming = new Promise(resolve => {
                const container = document.querySelector('.neo-chat-container');
                let   clickAt   = null;

                const isStatusVisible = () => {
                    const el = container?.querySelector('.neo-chat-container-status');
                    return el && !el.hidden && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().height > 0
                };

                const finish = () => {
                    if (clickAt !== null && isStatusVisible()) {
                        observer.disconnect();
                        resolve(performance.now() - clickAt)
                    }
                };

                document.addEventListener('click', () => {
                    if (clickAt === null) {
                        clickAt = performance.now();
                        finish()
                    }
                }, {capture: true});

                const observer = new MutationObserver(finish);
                observer.observe(container, {attributes: true, childList: true, subtree: true})
            })
        });

        await page.locator('.neo-chat-container-suggestion').first().click();

        // Status indicator must report activity within 100 ms of sending (measured in-page)
        const inPageMs = await page.evaluate(() => window.__neoStatusTiming);
        expect(inPageMs).toBeLessThan(100);

        // Choosing a suggestion moves keyboard focus into the composer field rather than falling back to body
        const textarea = page.locator('.neo-chat-composer textarea.neo-textfield-input');
        await expect(textarea).toBeFocused();

        // Speed up playback after verifying the initial < 100 ms waiting indicator
        await appWorker.evaluate(() => {
            const cmp = Neo.manager.Component.findFirst({ntype: 'chat-container'});
            cmp.session.agent.speed = 8
        });

        // Replay finishes streaming long-answer.jsonl into the message list
        await expect(containerEl).toHaveAttribute('data-state', 'idle', {timeout: 10000});
        await expect(page.locator('.neo-chat-message-view')).toHaveCount(2);
        await expect(page.locator('.neo-chat-container-suggestions')).toBeHidden();

        // Send a second turn via the composer -> replays tool-calls.jsonl
        await textarea.click();
        await page.keyboard.type('Inspect tool calls');
        await page.keyboard.press('Enter');

        await expect(containerEl).toHaveAttribute('data-state', 'idle', {timeout: 10000});
        await expect(page.locator('.neo-chat-part-tool-call').first()).toBeVisible()
    });

    test('AC-2: two containers sharing one Session mirror tokens and destroying one does not end the answer', async ({page}) => {
        await page.goto('test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});

        const appWorker = await getAppWorker(page);

        await page.evaluate(async () => {
            await Neo.worker.App.setConfigs({
                id    : 'component-test-viewport',
                layout: {align: 'stretch', ntype: 'hbox'},
                style : {gap: '12px', padding: '12px'}
            })
        });

        const ids = await appWorker.evaluate(async () => {
            const [{default: ChatContainer}, {default: Session}] = await Promise.all([
                import('../chat/Container.mjs'),
                import('../chat/Session.mjs')
            ]);

            globalThis.__sharedRun = null;

            const session = Neo.create(Session, {
                agent: {
                    run(input, {onEvents, signal}) {
                        return new Promise(resolve => {
                            globalThis.__sharedRun = {
                                aborted: false,
                                emit(events) {
                                    onEvents(Array.isArray(events) ? events : [events])
                                },
                                finish: resolve,
                                input
                            };
                            signal?.addEventListener('abort', () => {
                                globalThis.__sharedRun.aborted = true;
                                resolve()
                            }, {once: true})
                        })
                    }
                }
            });
            globalThis.__sharedSession = session;

            const vp = Neo.getComponent('component-test-viewport');
            const c1 = vp.add({flex: 1, module: ChatContainer, session});
            const c2 = vp.add({flex: 1, module: ChatContainer, session});

            return [c1.id, c2.id]
        });

        createdIds.push(...ids);

        const [id1, id2] = ids;
        await expect(page.locator(`#${id1}`)).toBeVisible();
        await expect(page.locator(`#${id2}`)).toBeVisible();

        // Send in container 1 -> appears in both and both enter waitingFirstToken immediately
        const textarea1 = page.locator(`#${id1} textarea.neo-textfield-input`);
        await textarea1.click();
        await page.keyboard.type('Synced prompt');
        await page.keyboard.press('Enter');

        await expect(page.locator(`#${id1}`)).toHaveAttribute('data-state', 'waitingFirstToken');
        await expect(page.locator(`#${id2}`)).toHaveAttribute('data-state', 'waitingFirstToken');
        await expect(page.locator(`#${id2} .neo-chat-message-view`)).toContainText('Synced prompt');

        // Emit first token -> visible in both
        await appWorker.evaluate(() => {
            const run = globalThis.__sharedRun;
            run.emit([
                {runId: run.input.runId, threadId: globalThis.__sharedSession.threadId, type: 'RUN_STARTED'},
                {messageId: 'shared-a1', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                {delta: 'Token one ', messageId: 'shared-a1', type: 'TEXT_MESSAGE_CONTENT'}
            ])
        });

        await expect(page.locator(`#${id1} .neo-chat-part-text`).last()).toContainText('Token one');
        await expect(page.locator(`#${id2} .neo-chat-part-text`).last()).toContainText('Token one');

        // Destroy container 1 mid-answer -> container 2 keeps receiving tokens and completes
        const destroyRes = await page.evaluate(targetId => Neo.worker.App.destroyNeoInstance(targetId), id1);
        expect(destroyRes.success).toBe(true);
        createdIds = [id2];

        await appWorker.evaluate(() => {
            const run = globalThis.__sharedRun;
            run.emit([
                {delta: 'and token two!', messageId: 'shared-a1', type: 'TEXT_MESSAGE_CONTENT'},
                {messageId: 'shared-a1', type: 'TEXT_MESSAGE_END'},
                {runId: run.input.runId, threadId: globalThis.__sharedSession.threadId, type: 'RUN_FINISHED'}
            ]);
            run.finish()
        });

        await expect(page.locator(`#${id2}`)).toHaveAttribute('data-state', 'idle');
        await expect(page.locator(`#${id2} .neo-chat-part-text`).last()).toContainText('Token one and token two!');
        expect(await appWorker.evaluate(() => globalThis.__sharedRun.aborted)).toBe(false);

        await appWorker.evaluate(() => {
            globalThis.__sharedSession?.destroy();
            delete globalThis.__sharedSession;
            delete globalThis.__sharedRun
        })
    });

    test('AC-4 & AC-5: failed run keeps typed draft and messages with Try again; session swap replaces messages and drafts', async ({page}) => {
        await page.goto('test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});

        const appWorker = await getAppWorker(page);

        const id = await appWorker.evaluate(async () => {
            const [{default: ChatContainer}, {default: Session}] = await Promise.all([
                import('../chat/Container.mjs'),
                import('../chat/Session.mjs')
            ]);

            let attempts = 0;

            const sessionA = Neo.create(Session, {
                agent: {
                    run(input, {onEvents}) {
                        attempts++;

                        if (attempts === 1) {
                            return Promise.reject(new Error('POST https://agents.example.com/v1/chat answered with status 503. Extra detail omitted.'))
                        }

                        onEvents([
                            {runId: input.runId, threadId: sessionA.threadId, type: 'RUN_STARTED'},
                            {messageId: 'rec-a2', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                            {delta: 'Retry succeeded cleanly.', messageId: 'rec-a2', type: 'TEXT_MESSAGE_CONTENT'},
                            {messageId: 'rec-a2', type: 'TEXT_MESSAGE_END'},
                            {runId: input.runId, threadId: sessionA.threadId, type: 'RUN_FINISHED'}
                        ]);
                        return Promise.resolve()
                    }
                }
            });

            const sessionB = Neo.create(Session, {
                agent: {run: () => Promise.resolve()}
            });
            sessionB.store.add({
                id    : 'b-msg-1',
                parts : [{id: 'b-p1', text: 'Second session transcript', type: 'text'}],
                role  : 'assistant',
                status: 'complete'
            });

            globalThis.__swapSessions = {sessionA, sessionB};

            const vp  = Neo.getComponent('component-test-viewport');
            const cmp = vp.add({flex: 1, module: ChatContainer, session: sessionA});

            return cmp.id
        });
        createdIds.push(id);

        const textarea = page.locator(`#${id} textarea.neo-textfield-input`);
        await textarea.click();
        await page.keyboard.type('First request');
        await page.keyboard.press('Enter');

        // Failure banner uses dedicated compact error slot (flex: none), keeps URL sentence intact, and keeps a typed follow-up draft
        const errorBanner = page.locator(`#${id} .neo-chat-container-error`);
        await expect(page.locator(`#${id}`)).toHaveAttribute('data-state', 'failed');
        await expect(page.locator(`#${id} .neo-chat-message-view`).first()).toContainText('First request');
        await expect(errorBanner).toBeVisible();
        await expect(errorBanner.locator('.neo-empty-state-description')).toHaveText('POST https://agents.example.com/v1/chat answered with status 503.');

        const errorBox = await errorBanner.boundingBox();
        expect(errorBox.height).toBeLessThan(180);

        await textarea.click();
        await page.keyboard.type('Unsent follow-up draft');
        await expect(textarea).toHaveValue('Unsent follow-up draft');

        // Clicking "Try again" retries cleanly, preserves typed draft, and moves keyboard focus back to the composer field
        await errorBanner.locator('.neo-empty-state-action').click();

        await expect(page.locator(`#${id}`)).toHaveAttribute('data-state', 'idle');
        await expect(page.locator(`#${id} .neo-chat-message-view`).last()).toContainText('Retry succeeded cleanly.');
        await expect(textarea).toHaveValue('Unsent follow-up draft');
        await expect(textarea).toBeFocused();

        // Swap to session B -> messages and draft switch cleanly
        await appWorker.evaluate(targetId => {
            Neo.getComponent(targetId).session = globalThis.__swapSessions.sessionB
        }, id);

        await expect(page.locator(`#${id} .neo-chat-message-view`)).toHaveCount(1);
        await expect(page.locator(`#${id} .neo-chat-message-view`)).toContainText('Second session transcript');
        await expect(textarea).toHaveValue('');

        // Swap back to session A -> restores original draft and transcript
        await appWorker.evaluate(targetId => {
            Neo.getComponent(targetId).session = globalThis.__swapSessions.sessionA
        }, id);

        await expect(textarea).toHaveValue('Unsent follow-up draft');
        await expect(page.locator(`#${id} .neo-chat-message-view`).last()).toContainText('Retry succeeded cleanly.');

        await appWorker.evaluate(() => {
            globalThis.__swapSessions?.sessionA?.destroy();
            globalThis.__swapSessions?.sessionB?.destroy();
            delete globalThis.__swapSessions
        })
    });

    test('session swap keeps a recycled interrupt card interactive when message and interrupt ids repeat', async ({page}) => {
        await page.goto('test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});

        const appWorker = await getAppWorker(page);

        const id = await appWorker.evaluate(async () => {
            const [{default: ChatContainer}, {default: Session}] = await Promise.all([
                import('../chat/Container.mjs'),
                import('../chat/Session.mjs')
            ]);

            const makeSession = () => Neo.create(Session, {agent: {run: () => Promise.resolve()}});

            // Distinct sessions with distinct record objects but EQUAL message and interrupt ids
            const sessionA = makeSession();
            sessionA.store.add({
                id    : 'shared-msg-1',
                parts : [{id: 'shared-int-1', message: 'Session A: proceed with the rollout?', reason: 'confirmation', resolution: null, type: 'interrupt'}],
                role  : 'assistant',
                status: 'complete'
            });

            const sessionB = makeSession();
            sessionB.store.add({
                id    : 'shared-msg-1',
                parts : [{id: 'shared-int-1', message: 'Session B: proceed with the rollback?', reason: 'confirmation', resolution: null, type: 'interrupt'}],
                role  : 'assistant',
                status: 'complete'
            });

            globalThis.__lockSwapSessions = {sessionA, sessionB};

            const vp  = Neo.getComponent('component-test-viewport'),
                  cmp = vp.add({flex: 1, module: ChatContainer, session: sessionA});

            return cmp.id
        });
        createdIds.push(id);

        const card = page.locator(`#${id} .neo-chat-part-interrupt`);
        await expect(card).toBeVisible();
        await expect(card).toHaveAttribute('data-state', 'active');

        const cardId = await appWorker.evaluate(() => Neo.manager.Component.findFirst({ntype: 'chat-part-interrupt'})?.id);

        // Answer session A's question -> the card locks and session A applies the resolution in place
        await card.locator('.neo-chat-part-interrupt-yes').click();
        await expect(card).toHaveAttribute('data-state', 'resolved');

        const resolutionA = await appWorker.evaluate(() => {
            const record = globalThis.__lockSwapSessions.sessionA.store.get('shared-msg-1');
            return record?.parts?.[0]?.resolution ?? null
        });
        expect(resolutionA).toMatchObject({payload: {approved: true}, status: 'resolved'});

        // Swap to session B: the pooled row and its interrupt card are recycled onto session B's record
        await appWorker.evaluate(targetId => {
            Neo.getComponent(targetId).session = globalThis.__lockSwapSessions.sessionB
        }, id);

        await expect(card).toHaveAttribute('data-state', 'active');

        const recycledId = await appWorker.evaluate(() => Neo.manager.Component.findFirst({ntype: 'chat-part-interrupt'})?.id);
        expect(recycledId).toBe(cardId);

        // Session B's unanswered card must render enabled permission buttons
        await expect(card.locator('.neo-chat-part-interrupt-no')).toBeEnabled();
        await expect(card.locator('.neo-chat-part-interrupt-yes')).toBeEnabled();

        // Answering works and lands in session B's store, not session A's
        await card.locator('.neo-chat-part-interrupt-no').click();
        await expect(card).toHaveAttribute('data-state', 'resolved');

        const resolutionB = await appWorker.evaluate(() => {
            const record = globalThis.__lockSwapSessions.sessionB.store.get('shared-msg-1');
            return record?.parts?.[0]?.resolution ?? null
        });
        expect(resolutionB).toMatchObject({payload: {approved: false}, status: 'resolved'});

        await appWorker.evaluate(() => {
            globalThis.__lockSwapSessions?.sessionA?.destroy();
            globalThis.__lockSwapSessions?.sessionB?.destroy();
            delete globalThis.__lockSwapSessions
        })
    });

    test('renders semantic roles on notice, suggestions, and status in DOM and keeps runtime header items visible after locale switch', async ({page}) => {
        await page.goto('test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});

        const appWorker = await getAppWorker(page);
        const id        = await appWorker.evaluate(async () => {
            const [{default: ChatContainer}, {default: LocaleProvider}, {default: Session}] = await Promise.all([
                import('../chat/Container.mjs'),
                import('../localization/Provider.mjs'),
                import('../chat/Session.mjs')
            ]);

            const localeProvider = Neo.create(LocaleProvider, {locale: 'en'}),
                  session        = Neo.create(Session, {agent: {run: () => Promise.resolve()}}),
                  vp             = Neo.getComponent('component-test-viewport'),
                  cmp            = vp.add({
                      flex       : 1,
                      localeProvider,
                      module     : ChatContainer,
                      session,
                      suggestions: [{label: 'Ask something'}]
                  });

            // Runtime header item added via getHeader().add() and shown
            cmp.getHeader().add({cls: ['runtime-header-badge'], ntype: 'component', text: 'Thread header'});
            cmp.getHeader().hidden = false;

            // Mount notice and status so their live-region DOM nodes can be verified directly
            cmp.getNotice().set({hidden: false, text: 'Popup blocked'});
            cmp.getStatusIndicator().set({hidden: false, text: 'Working'});

            globalThis.__roleAndHeader = {cmp, localeProvider, session};
            return cmp.id
        });
        createdIds.push(id);

        // Verify semantic ARIA roles reach the rendered DOM (not stripped by component.Base#role_ = null)
        await expect(page.locator(`#${id} .neo-chat-container-suggestions`)).toHaveAttribute('role', 'group');
        await expect(page.locator(`#${id} .neo-chat-container-notice`)).toHaveAttribute('role', 'status');
        await expect(page.locator(`#${id} .neo-chat-container-status`)).toHaveAttribute('role', 'status');

        // Runtime header item stays visible across a live locale switch
        const header = page.locator(`#${id} .neo-chat-container-header`);
        await expect(header).toBeVisible();
        await expect(header.locator('.runtime-header-badge')).toHaveText('Thread header');

        await appWorker.evaluate(() => {
            globalThis.__roleAndHeader.localeProvider.locale = 'de'
        });

        await expect(header).toBeVisible();
        await expect(header.locator('.runtime-header-badge')).toHaveText('Thread header');

        await appWorker.evaluate(() => {
            globalThis.__roleAndHeader?.localeProvider?.destroy();
            globalThis.__roleAndHeader?.session?.destroy();
            delete globalThis.__roleAndHeader
        })
    });

    for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
        test(`AC-6 (${theme}): zero overflow from 320px phone (including open keyboard height) to desktop, and >= 4.5:1 WCAG contrast`, async ({page}) => {
            await page.goto('examples/chat/container/index.html');
            await expect(page.locator('.neo-chat-container')).toBeVisible();

            const appWorker = await getAppWorker(page);

            await appWorker.evaluate(activeTheme => {
                const vp = Neo.manager.Component.findFirst({ntype: 'viewport'});
                vp.theme = activeTheme
            }, theme);

            await expect(page.locator(`.neo-viewport.${theme}`)).toBeVisible();

            // Check WCAG AA contrast on empty state, suggestions, and composer
            const ratios = await measureContrast(page, {
                emptyDesc : '.neo-chat-container-empty .neo-empty-state-description',
                emptyTitle: '.neo-chat-container-empty .neo-empty-state-title',
                suggestion: '.neo-chat-container-suggestion .neo-button-text'
            });

            for (const [key, ratio] of Object.entries(ratios)) {
                expect(ratio, `${theme} ${key} contrast`).toBeGreaterThanOrEqual(4.5)
            }

            // Responsive checks: 320px phone, 320x340 phone with software keyboard open, 1280x800 desktop
            const viewports = [
                {height: 568, name: 'phone-320',          width: 320},
                {height: 340, name: 'phone-keyboard-320', width: 320},
                {height: 800, name: 'desktop-1280',       width: 1280}
            ];

            for (const vp of viewports) {
                await page.setViewportSize({height: vp.height, width: vp.width});

                const metrics = await page.evaluate(() => {
                    const root     = document.querySelector('.neo-chat-container'),
                          composer = document.querySelector('.neo-chat-composer'),
                          rootRect = root.getBoundingClientRect(),
                          compRect = composer.getBoundingClientRect();

                    return {
                        composerBottom: compRect.bottom,
                        composerHeight: compRect.height,
                        composerRight : compRect.right,
                        docScrollWidth: document.documentElement.scrollWidth,
                        rootRight     : rootRect.right
                    }
                });

                expect(metrics.docScrollWidth, `${theme} ${vp.name} horizontal overflow`).toBeLessThanOrEqual(vp.width);
                expect(metrics.rootRight,      `${theme} ${vp.name} root width`).toBeLessThanOrEqual(vp.width + 0.5);
                expect(metrics.composerRight,  `${theme} ${vp.name} composer right`).toBeLessThanOrEqual(vp.width + 0.5);
                expect(metrics.composerBottom, `${theme} ${vp.name} composer visible above keyboard`).toBeLessThanOrEqual(vp.height + 1);
                expect(metrics.composerHeight, `${theme} ${vp.name} composer non-zero height`).toBeGreaterThan(40)
            }
        })
    }

    test('streaming answer updates the mounted reasoning row after Store#updateKey', async ({page}) => {
        await page.goto('test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});

        const appWorker = await getAppWorker(page);

        const id = await appWorker.evaluate(async () => {
            const [{default: ChatContainer}, {default: Session}] = await Promise.all([
                import('../chat/Container.mjs'),
                import('../chat/Session.mjs')
            ]);

            globalThis.__rekeyRun = null;

            const session = Neo.create(Session, {
                agent: {
                    run(input, {onEvents}) {
                        return new Promise(resolve => {
                            globalThis.__rekeyRun = {
                                emit(events) {
                                    onEvents(Array.isArray(events) ? events : [events])
                                },
                                finish: resolve
                            }
                        })
                    }
                }
            });

            const vp = Neo.getComponent('component-test-viewport');
            const c  = vp.add({height: 500, module: ChatContainer, session, width: 600});

            globalThis.__rekeySession = session;
            return c.id
        });

        createdIds.push(id);

        const container = page.locator(`#${id}`);
        const textarea  = container.locator('textarea.neo-textfield-input');

        await textarea.click();
        await page.keyboard.type('Explain isolation');
        await page.keyboard.press('Enter');

        // Mount reasoning row under a temporary message id first.
        await appWorker.evaluate(() => {
            globalThis.__rekeyRun.emit([
                {messageId: 'r-temp-1', type: 'REASONING_START'},
                {delta: 'Checking worker model', messageId: 'r-temp-1', type: 'REASONING_MESSAGE_CONTENT'}
            ])
        });

        const assistantRow = container.locator('.neo-chat-message-view').nth(1);
        await expect(assistantRow).toBeVisible();

        // Now deliver text under the final message id, triggering Store#updateKey.
        await appWorker.evaluate(() => {
            globalThis.__rekeyRun.emit([
                {type: 'REASONING_END', messageId: 'r-temp-1'},
                {messageId: 'msg-final-1', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                {delta: 'First part. ', messageId: 'msg-final-1', type: 'TEXT_MESSAGE_CONTENT'}
            ])
        });

        await expect(assistantRow).toContainText('First part.');
        await expect(container.locator('.neo-chat-message-view')).toHaveCount(2);

        await appWorker.evaluate(() => {
            globalThis.__rekeyRun.emit([
                {delta: 'Second part.', messageId: 'msg-final-1', type: 'TEXT_MESSAGE_CONTENT'}
            ])
        });

        await expect(assistantRow).toContainText('First part. Second part.');
        await expect(container.locator('[data-record-id="msg-final-1"]')).toHaveCount(1);
        await expect(container.locator('[data-record-id="r-temp-1"]')).toHaveCount(0);

        await appWorker.evaluate(() => {
            globalThis.__rekeyRun.emit([
                {messageId: 'msg-final-1', type: 'TEXT_MESSAGE_END'},
                {type: 'RUN_FINISHED'}
            ]);
            globalThis.__rekeyRun.finish();
            globalThis.__rekeySession?.destroy();
            delete globalThis.__rekeyRun;
            delete globalThis.__rekeySession
        })
    });

    test('AC-2: staged approval after Store#updateKey renders immediately without resize and one click resumes once', async ({page}) => {
        await page.goto('test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});

        const appWorker = await getAppWorker(page);

        const id = await appWorker.evaluate(async () => {
            const [{default: ChatContainer}, {default: Session}] = await Promise.all([
                import('../chat/Container.mjs'),
                import('../chat/Session.mjs')
            ]);

            globalThis.__approvalResumes = 0;
            globalThis.__approvalRun     = null;

            const session = Neo.create(Session, {
                agent: {
                    run(input, {onEvents}) {
                        if (input?.resume) {
                            globalThis.__approvalResumes++;
                            onEvents([
                                {messageId: 'msg-resumed', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                                {delta: 'Migration applied.', messageId: 'msg-resumed', type: 'TEXT_MESSAGE_CONTENT'},
                                {messageId: 'msg-resumed', type: 'TEXT_MESSAGE_END'},
                                {type: 'RUN_FINISHED'}
                            ]);
                            return Promise.resolve()
                        }

                        return new Promise(resolve => {
                            globalThis.__approvalRun = {
                                emit(events) {
                                    onEvents(Array.isArray(events) ? events : [events])
                                },
                                finish: resolve
                            }
                        })
                    }
                }
            });

            const vp = Neo.getComponent('component-test-viewport');
            const c  = vp.add({height: 500, module: ChatContainer, session, width: 600});

            globalThis.__approvalSession = session;
            return c.id
        });

        createdIds.push(id);

        const container = page.locator(`#${id}`);
        const textarea  = container.locator('textarea.neo-textfield-input');

        await textarea.click();
        await page.keyboard.type('Apply migration');
        await page.keyboard.press('Enter');

        // Stage 1: reasoning row mounts under a temporary id.
        await appWorker.evaluate(() => {
            globalThis.__approvalRun.emit([
                {messageId: 'r-approval-tmp', type: 'REASONING_START'},
                {delta: 'Checking staging target', messageId: 'r-approval-tmp', type: 'REASONING_MESSAGE_CONTENT'}
            ])
        });

        await expect(container.locator('.neo-chat-message-view')).toHaveCount(2);

        // Stage 2: final message id + interrupt arrive without any resize or scroll.
        await appWorker.evaluate(() => {
            globalThis.__approvalRun.emit([
                {messageId: 'r-approval-tmp', type: 'REASONING_END'},
                {messageId: 'msg-approval-final', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                {delta: 'Ready to apply migration.', messageId: 'msg-approval-final', type: 'TEXT_MESSAGE_CONTENT'},
                {messageId: 'msg-approval-final', type: 'TEXT_MESSAGE_END'},
                {
                    outcome: {
                        interrupts: [{
                            id     : 'int-approve-staged',
                            message: 'Apply migration 2026.05.1?',
                            reason : 'confirmation'
                        }],
                        type: 'interrupt'
                    },
                    type: 'RUN_FINISHED'
                }
            ]);
            globalThis.__approvalRun.finish()
        });

        const card = container.locator('.neo-chat-part-interrupt');
        await expect(card).toBeVisible();
        await expect(card).toContainText('Apply migration 2026.05.1?');

        const yesBtn = card.locator('.neo-chat-part-interrupt-yes');
        await expect(yesBtn).toBeEnabled();
        await yesBtn.click();

        await expect(container).toContainText('Migration applied.');

        const resumes = await appWorker.evaluate(() => {
            const count = globalThis.__approvalResumes;
            globalThis.__approvalSession?.destroy();
            delete globalThis.__approvalRun;
            delete globalThis.__approvalSession;
            delete globalThis.__approvalResumes;
            return count
        });

        expect(resumes).toBe(1)
    })
});
