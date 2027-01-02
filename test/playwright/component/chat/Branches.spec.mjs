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
 * Waits for the App worker on the current page.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<import('@playwright/test').Worker>}
 */
async function getAppWorker(page) {
    await expect.poll(() => page.workers().some(worker => worker.url().includes('/worker/App'))).toBe(true);
    return page.workers().find(worker => worker.url().includes('/worker/App'))
}

/**
 * Computes WCAG contrast ratios for targeted selectors.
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

test.describe('Neo.chat.Branches & Neo.chat.BranchSwitcher browser contract', () => {
    test('BranchSwitcher renders accessible Version X of Y, navigates via keyboard without losing focus, and restores last open leaf', async ({page}) => {
        await page.goto('test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});

        const appWorker = await getAppWorker(page);

        const id = await appWorker.evaluate(async () => {
            const [{default: ChatContainer}, {default: Session}] = await Promise.all([
                import('../chat/Container.mjs'),
                import('../chat/Session.mjs')
            ]);

            const session = Neo.create(Session, {agent: {run: () => Promise.resolve()}});

            session.store.add([
                {id: 'q1', parentId: null, role: 'user', parts: [{id: 'p-q1', text: 'Question version 1', type: 'text'}], status: 'complete'},
                {id: 'a1', parentId: 'q1', role: 'assistant', parts: [{id: 'p-a1', text: 'Answer for version 1', type: 'text'}], status: 'complete'},
                {id: 'q2', parentId: null, role: 'user', parts: [{id: 'p-q2', text: 'Question version 2', type: 'text'}], status: 'complete'},
                {id: 'a2-1', parentId: 'q2', role: 'assistant', parts: [{id: 'p-a2-1', text: 'Answer 2 first try', type: 'text'}], status: 'complete'},
                {id: 'a2-2', parentId: 'q2', role: 'assistant', parts: [{id: 'p-a2-2', text: 'Answer 2 second try', type: 'text'}], status: 'complete'},
                {id: 'q3', parentId: null, role: 'user', parts: [{id: 'p-q3', text: 'Question version 3', type: 'text'}], status: 'complete'},
                {id: 'a3', parentId: 'q3', role: 'assistant', parts: [{id: 'p-a3', text: 'Answer for version 3', type: 'text'}], status: 'complete'}
            ]);

            globalThis.__branchBrowserSession = session;

            const vp  = Neo.getComponent('component-test-viewport'),
                  cmp = vp.add({flex: 1, module: ChatContainer, session});

            return cmp.id
        });
        createdIds.push(id);

        const container = page.locator(`#${id}`),
              qSwitcher = container.locator('.neo-chat-message-view[data-role="user"] .neo-chat-branch-switcher'),
              aSwitcher = container.locator('.neo-chat-message-view[data-role="assistant"] .neo-chat-branch-switcher');

        // Starts on version 3 of 3; single-answer a3 hides its switcher
        await expect(qSwitcher).toBeVisible();
        await expect(qSwitcher).toHaveAttribute('role', 'group');
        await expect(qSwitcher).toHaveAttribute('aria-label', 'Message versions');
        await expect(qSwitcher.locator('.neo-chat-branch-switcher-label')).toHaveText('Version 3 of 3');
        await expect(qSwitcher.locator('.neo-chat-branch-switcher-next')).toBeDisabled();
        await expect(qSwitcher.locator('.neo-chat-branch-switcher-previous')).toBeEnabled();
        await expect(qSwitcher.locator('.neo-chat-branch-switcher-previous')).toHaveAttribute('aria-label', 'Previous version');
        await expect(aSwitcher).toBeHidden();

        // WCAG contrast >= 4.5:1 on switcher label in light and dark themes
        for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
            await appWorker.evaluate(nextTheme => {
                Neo.getComponent('component-test-viewport').theme = nextTheme
            }, theme);

            await expect(page.locator(`#component-test-viewport.${theme}`)).toBeVisible();
            const contrast = await measureContrast(page, {
                label: `#${id} .neo-chat-message-view[data-role="user"] .neo-chat-branch-switcher-label`
            });
            expect(contrast.label, `${theme} switcher label contrast`).toBeGreaterThanOrEqual(4.5)
        }

        // Keyboard Enter on Previous steps to Version 2 of 3 (exposing both answers below q2)
        const prevBtn = qSwitcher.locator('.neo-chat-branch-switcher-previous'),
              nextBtn = qSwitcher.locator('.neo-chat-branch-switcher-next');

        await prevBtn.focus();
        await page.keyboard.press('Enter');

        await expect(qSwitcher.locator('.neo-chat-branch-switcher-label')).toHaveText('Version 2 of 3');
        await expect(container.locator('.neo-chat-message-view[data-role="user"]')).toContainText('Question version 2');
        await expect(aSwitcher).toBeVisible();
        await expect(aSwitcher.locator('.neo-chat-branch-switcher-label')).toHaveText('Version 2 of 2');
        await expect(container.locator('.neo-chat-message-view[data-role="assistant"]')).toContainText('Answer 2 second try');

        // Switch answer below q2 to first try via Space key, verifying focus stays inside answer switcher at boundary
        const ansPrev = aSwitcher.locator('.neo-chat-branch-switcher-previous'),
              ansNext = aSwitcher.locator('.neo-chat-branch-switcher-next');

        await ansPrev.focus();
        await page.keyboard.press('Space');

        await expect(aSwitcher.locator('.neo-chat-branch-switcher-label')).toHaveText('Version 1 of 2');
        await expect(container.locator('.neo-chat-message-view[data-role="assistant"]')).toContainText('Answer 2 first try');
        await expect(ansPrev).toBeDisabled();
        await expect(ansNext).toBeFocused();

        // ArrowLeft on question switcher moves to Version 1 of 3 and moves focus to enabled Next at left boundary
        await prevBtn.focus();
        await page.keyboard.press('ArrowLeft');

        await expect(qSwitcher.locator('.neo-chat-branch-switcher-label')).toHaveText('Version 1 of 3');
        await expect(container.locator('.neo-chat-message-view[data-role="user"]')).toContainText('Question version 1');
        await expect(container.locator('.neo-chat-message-view[data-role="assistant"]')).toContainText('Answer for version 1');
        await expect(prevBtn).toBeDisabled();
        await expect(nextBtn).toBeFocused();

        // ArrowRight returns to Version 2 of 3 and restores Answer 2 first try (the last leaf open below q2)
        await page.keyboard.press('ArrowRight');

        await expect(qSwitcher.locator('.neo-chat-branch-switcher-label')).toHaveText('Version 2 of 3');
        await expect(aSwitcher.locator('.neo-chat-branch-switcher-label')).toHaveText('Version 1 of 2');
        await expect(container.locator('.neo-chat-message-view[data-role="assistant"]')).toContainText('Answer 2 first try');

        // RTL mirrors chevron glyphs horizontally and keeps switcher geometry overflow-free
        await page.evaluate(() => { document.documentElement.dir = 'rtl' });
        const rtlMetrics = await page.evaluate(containerId => {
            const switcher = document.querySelector(`#${containerId} .neo-chat-message-view[data-role="user"] .neo-chat-branch-switcher`),
                  glyph    = switcher?.querySelector('.neo-chat-branch-switcher-previous .neo-button-glyph'),
                  rect     = switcher?.getBoundingClientRect();

            return {
                overflowX: switcher ? switcher.scrollWidth > switcher.clientWidth + 1 : true,
                transform: glyph ? getComputedStyle(glyph).transform : null,
                width    : rect?.width || 0
            }
        }, id);

        expect(rtlMetrics.transform).toBe('matrix(-1, 0, 0, 1, 0, 0)');
        expect(rtlMetrics.overflowX).toBe(false);
        expect(rtlMetrics.width).toBeGreaterThan(0);
        await page.evaluate(() => { document.documentElement.dir = 'ltr' });

        await appWorker.evaluate(() => {
            globalThis.__branchBrowserSession?.destroy();
            delete globalThis.__branchBrowserSession
        })
    });

    test('two containers sharing one Session isolate Branch B streaming, updateKey, and polite announcements from Branch A', async ({page}) => {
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

            globalThis.__dualRuns = [];

            const session = Neo.create(Session, {
                agent: {
                    run(input, {onEvents}) {
                        return new Promise(resolve => {
                            globalThis.__dualRuns.push({
                                emit(events) {
                                    onEvents(Array.isArray(events) ? events : [events])
                                },
                                finish: resolve,
                                input
                            })
                        })
                    }
                }
            });

            session.store.add([
                {id: 'q1', parentId: null, role: 'user', parts: [{id: 'p1', text: 'Original question', type: 'text'}], status: 'complete'},
                {id: 'a1', parentId: 'q1', role: 'assistant', parts: [{id: 'p2', text: 'Original answer on A', type: 'text'}], status: 'complete'}
            ]);

            const vp = Neo.getComponent('component-test-viewport'),
                  cA = vp.add({flex: 1, module: ChatContainer, session}),
                  cB = vp.add({flex: 1, module: ChatContainer, session});

            globalThis.__dualBranch = {cA, cB, session};
            return [cA.id, cB.id]
        });
        createdIds.push(...ids);

        const [idA, idB] = ids,
              viewA      = page.locator(`#${idA}`),
              viewB      = page.locator(`#${idB}`);

        await expect(viewA.locator('.neo-chat-message-view')).toHaveCount(2);
        await expect(viewB.locator('.neo-chat-message-view')).toHaveCount(2);

        // Focus Copy button on Window A's answer row and observe Window A's polite live region
        const copyBtnA = viewA.locator('.neo-chat-message-view[data-role="assistant"] .neo-chat-message-copy');
        await copyBtnA.focus();
        await expect(copyBtnA).toBeFocused();

        await page.evaluate(containerId => {
            const announcer = document.querySelector(`#${containerId} .neo-chat-message-list-announcer`);
            window.__announcerMutationsA = [];
            window.__announcerObserverA  = new MutationObserver(() => {
                window.__announcerMutationsA.push(announcer.textContent)
            });
            window.__announcerObserverA.observe(announcer, {characterData: true, childList: true, subtree: true})
        }, idA);

        // Window B edits q1 -> q2 and starts streaming an answer (with synthetic reasoning id -> updateKey adoption)
        await appWorker.evaluate(() => {
            const {cB, session} = globalThis.__dualBranch,
                  q2            = cB.branches.edit('q1', 'Edited question on B');

            globalThis.__dualRunPromise = session.retry(q2.id)
        });

        // Window A shows off-path banner while Branch B runs, keeps Send (not Stop) on A, and updates q1's switcher to Version 1 of 2
        await expect(viewA.locator('.neo-chat-container-error.neo-chat-container-off-path')).toBeVisible();
        await expect(viewA.locator('.neo-chat-container-error .neo-empty-state-action')).toContainText('View active branch');
        await expect(viewA.locator('.neo-chat-message-view[data-role="user"] .neo-chat-branch-switcher-label')).toHaveText('Version 1 of 2');
        await expect(viewA.locator('.neo-chat-composer-send')).toHaveAttribute('aria-label', 'Send');
        await expect(viewB.locator('.neo-chat-composer-send')).toHaveAttribute('aria-label', 'Stop');

        // Emit reasoning under temp id, then adopt canonical id via Store#updateKey and complete on Branch B
        await appWorker.evaluate(() => {
            const run = globalThis.__dualRuns[0],
                  tid = globalThis.__dualBranch.session.threadId;

            run.emit([
                {runId: run.input.runId, threadId: tid, type: 'RUN_STARTED'},
                {messageId: 'tmp-stream-b', type: 'REASONING_START'},
                {delta: 'Checking Branch B', messageId: 'tmp-stream-b', type: 'REASONING_MESSAGE_CONTENT'}
            ])
        });

        await expect(viewB.locator('.neo-chat-message-view')).toHaveCount(2);

        await appWorker.evaluate(() => {
            const run = globalThis.__dualRuns[0],
                  tid = globalThis.__dualBranch.session.threadId;

            run.emit([
                {messageId: 'tmp-stream-b', type: 'REASONING_END'},
                {messageId: 'a2-final', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                {delta: 'Completed answer on Branch B.', messageId: 'a2-final', type: 'TEXT_MESSAGE_CONTENT'},
                {messageId: 'a2-final', type: 'TEXT_MESSAGE_END'},
                {runId: run.input.runId, threadId: tid, type: 'RUN_FINISHED'}
            ]);
            run.finish()
        });

        // Window B displays and announces the completed answer; Window A stays silent and keeps focus intact
        await expect(viewB.locator('.neo-chat-message-view[data-role="assistant"]')).toContainText('Completed answer on Branch B.');
        await expect(viewB.locator('.neo-chat-message-list-announcer')).toContainText('Completed answer on Branch B.');
        await expect(viewA.locator('.neo-chat-container-error')).toBeHidden();
        await expect(viewA.locator('.neo-chat-message-view[data-role="assistant"]')).toContainText('Original answer on A');
        await expect(copyBtnA).toBeFocused();

        const mutationsOnA = await page.evaluate(() => {
            window.__announcerObserverA?.disconnect();
            delete window.__announcerObserverA;
            return window.__announcerMutationsA
        });
        expect(mutationsOnA).toEqual([]);

        // Sending from Window A's composer continues Branch A while retaining Branch B's answer
        const textareaA = viewA.locator('textarea.neo-textfield-input');
        await textareaA.click();
        await page.keyboard.type('Follow-up on A');
        await page.keyboard.press('Enter');

        await expect.poll(() => appWorker.evaluate(() => globalThis.__dualRuns.length)).toBe(2);

        await appWorker.evaluate(() => {
            const run = globalThis.__dualRuns[1],
                  tid = globalThis.__dualBranch.session.threadId;

            run.emit([
                {runId: run.input.runId, threadId: tid, type: 'RUN_STARTED'},
                {messageId: 'a1-follow-browser', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                {delta: 'Continued on Branch A.', messageId: 'a1-follow-browser', type: 'TEXT_MESSAGE_CONTENT'},
                {messageId: 'a1-follow-browser', type: 'TEXT_MESSAGE_END'},
                {runId: run.input.runId, threadId: tid, type: 'RUN_FINISHED'}
            ]);
            run.finish()
        });

        await expect(viewA.locator('.neo-chat-message-view')).toHaveCount(4);
        await expect(viewA.locator('.neo-chat-message-view').last()).toContainText('Continued on Branch A.');
        await expect(viewB.locator('.neo-chat-message-view')).toHaveCount(2);
        await expect(viewB.locator('.neo-chat-message-view[data-role="assistant"]')).toContainText('Completed answer on Branch B.');

        await appWorker.evaluate(() => {
            globalThis.__dualBranch?.session?.destroy();
            delete globalThis.__dualBranch;
            delete globalThis.__dualRuns;
            delete globalThis.__dualRunPromise
        })
    });

    test('late first parent without a sibling fork renders question before answer in both views and sends all three messages', async ({page}) => {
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

        for (const order of ['ordered', 'late-parent']) {
            const ids = await appWorker.evaluate(async arrivalOrder => {
                const [{default: ChatContainer}, {default: Session}] = await Promise.all([
                    import('../chat/Container.mjs'),
                    import('../chat/Session.mjs')
                ]);

                const capturedInputs = [],
                      session        = Neo.create(Session, {
                          agent: {
                              run(input) {
                                  capturedInputs.push(input);
                                  return Promise.resolve()
                              }
                          }
                      }),
                      vp             = Neo.getComponent('component-test-viewport'),
                      cA             = vp.add({flex: 1, module: ChatContainer, session}),
                      cB             = vp.add({flex: 1, module: ChatContainer, session}),
                      question       = {
                          id      : 'question',
                          parentId: null,
                          parts   : [{id: 'p-q', text: 'Question first', type: 'text'}],
                          role    : 'user',
                          status  : 'complete'
                      },
                      answer         = {
                          id      : 'answer',
                          parentId: 'question',
                          parts   : [{id: 'p-a', text: 'Answer second', type: 'text'}],
                          role    : 'assistant',
                          status  : 'complete'
                      };

                let missingBefore;

                if (arrivalOrder === 'ordered') {
                    session.store.add(question);
                    session.store.add(answer);
                    missingBefore = [cA.branches.missingParents, cB.branches.missingParents]
                } else {
                    session.store.add(answer);
                    missingBefore = [cA.branches.missingParents, cB.branches.missingParents];
                    session.store.add(question)
                }

                cA.branches.select('answer');
                cB.branches.select('answer');

                globalThis.__lateParentState = {
                    cA,
                    cB,
                    capturedInputs,
                    missingAfter : [cA.branches.missingParents, cB.branches.missingParents],
                    missingBefore,
                    session
                };

                return [cA.id, cB.id]
            }, order);
            createdIds.push(...ids);

            const [idA, idB] = ids,
                  viewA      = page.locator(`#${idA}`),
                  viewB      = page.locator(`#${idB}`);

            const state = await appWorker.evaluate(() => ({
                activeLeafA  : globalThis.__lateParentState.cA.branches.activeLeafId,
                activeLeafB  : globalThis.__lateParentState.cB.branches.activeLeafId,
                missingAfter : globalThis.__lateParentState.missingAfter,
                missingBefore: globalThis.__lateParentState.missingBefore
            }));

            if (order === 'late-parent') {
                expect(state.missingBefore).toEqual([
                    [{messageId: 'answer', parentId: 'question'}],
                    [{messageId: 'answer', parentId: 'question'}]
                ])
            } else {
                expect(state.missingBefore).toEqual([[], []])
            }

            expect(state.missingAfter).toEqual([[], []]);
            expect(state.activeLeafA).toBe('answer');
            expect(state.activeLeafB).toBe('answer');

            for (const view of [viewA, viewB]) {
                const rows = view.locator('.neo-chat-message-view');
                await expect(rows).toHaveCount(2);
                await expect(rows.nth(0)).toHaveAttribute('data-role', 'user');
                await expect(rows.nth(0)).toContainText('Question first');
                await expect(rows.nth(1)).toHaveAttribute('data-role', 'assistant');
                await expect(rows.nth(1)).toContainText('Answer second')
            }

            const textareaA = viewA.locator('textarea.neo-textfield-input');
            await textareaA.click();
            await page.keyboard.type('What next?');
            await page.keyboard.press('Enter');

            await expect.poll(() => appWorker.evaluate(() => globalThis.__lateParentState.capturedInputs.length)).toBe(1);

            const sentContents = await appWorker.evaluate(() =>
                globalThis.__lateParentState.capturedInputs[0].messages.map(m => m.content)
            );
            expect(sentContents).toEqual(['Question first', 'Answer second', 'What next?']);

            for (const id of ids.reverse()) {
                const result = await page.evaluate(targetId => Neo.worker.App.destroyNeoInstance(targetId), id);
                expect(result.success).toBe(true);
                createdIds = createdIds.filter(item => item !== id)
            }

            await appWorker.evaluate(() => {
                globalThis.__lateParentState?.session?.destroy();
                delete globalThis.__lateParentState
            })
        }
    })
});
