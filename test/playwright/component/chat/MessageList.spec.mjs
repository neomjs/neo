/* global ChatMessageListTestApp */
import {test, expect} from '@playwright/test';

const
    LIST_ID = 'chat-message-list-under-test',
    ROWS_ID = 'chat-message-rows-under-test';

/**
 * Finds the message row currently sitting under the top visible edge of the scroll viewport.
 * @param {Object} page
 * @returns {Promise<{recordId: String, topOffset: Number}|null>}
 */
const readTopVisibleRow = page => page.evaluate(rowsId => {
    const list = document.getElementById(rowsId);

    if (!list) {
        return null
    }

    const listRect = list.getBoundingClientRect(),
          rows     = [...list.querySelectorAll('li.neo-chat-message-row')];

    for (const row of rows) {
        const rect = row.getBoundingClientRect();

        if (rect.bottom > listRect.top + 1) {
            return {
                recordId : row.dataset.recordId,
                topOffset: rect.top - listRect.top
            }
        }
    }

    return null
}, ROWS_ID);

/**
 * Reads the visual offset (relative to the scroll viewport top) of a specific mounted message record id.
 * @param {Object} page
 * @param {String} recordId
 * @returns {Promise<Number|null>}
 */
const readRowTopById = (page, recordId) => page.evaluate(([rowsId, id]) => {
    const list = document.getElementById(rowsId),
          row  = list?.querySelector(`li.neo-chat-message-row[data-record-id="${id}"]`);

    if (!list || !row) {
        return null
    }

    return row.getBoundingClientRect().top - list.getBoundingClientRect().top
}, [ROWS_ID, recordId]);

/**
 * Reads the number of mounted semantic message rows (excluding spacers) currently in the DOM.
 * @param {Object} page
 * @returns {Promise<Number>}
 */
const mountedRowCount = page => page.evaluate(
    rowsId => document.querySelectorAll(`#${rowsId} > li.neo-chat-message-row`).length,
    ROWS_ID
);

/**
 * Waits animation frames so main-thread ResizeObserver + App Worker VDOM updates settle.
 * @param {Object} page
 * @param {Number} [frames=4]
 */
const settleFrames = (page, frames=4) => page.evaluate(
    count => new Promise(resolve => {
        let left = count;

        const step = () => {
            if (--left <= 0) {
                resolve()
            } else {
                requestAnimationFrame(step)
            }
        };

        requestAnimationFrame(step)
    }),
    frames
);

/**
 * Runs a continuous upward mouse-wheel gesture while recording every animation frame for holes,
 * backward jumps, and mounted-row bounds.
 * @param {Object} page
 * @param {Number} [notches=24]
 * @returns {Promise<{frames: Number, holes: Number, jumpsBack: Number, maxMounted: Number, minMounted: Number}>}
 */
async function driveContinuousWheelUp(page, notches=24) {
    const box = await page.locator(`#${ROWS_ID}`).boundingBox();

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

    await page.evaluate(rowsId => {
        const list = document.getElementById(rowsId);

        window.__wheelProbe = {
            active       : true,
            frames       : 0,
            holes        : 0,
            jumpsBack    : 0,
            lastAnchorId : null,
            lastAnchorTop: null,
            maxMounted   : 0,
            minMounted   : Infinity
        };

        const tick = () => {
            const p = window.__wheelProbe;

            if (!p.active) {
                return
            }

            p.frames++;

            const listRect = list.getBoundingClientRect(),
                  rows     = [...list.querySelectorAll('li.neo-chat-message-row')];

            p.maxMounted = Math.max(p.maxMounted, rows.length);
            p.minMounted = Math.min(p.minMounted, rows.length);

            if (rows.length === 0) {
                p.holes++
            } else {
                const firstRect = rows[0].getBoundingClientRect(),
                      lastRect  = rows[rows.length - 1].getBoundingClientRect();

                // Check whether mounted rows cover the visible viewport without leaving a blank hole
                if (firstRect.top > listRect.top + 8 || lastRect.bottom < listRect.bottom - 8) {
                    p.holes++
                }

                // Track whether the previously visible anchor row ever snapped backward (upward) while wheeling up
                if (p.lastAnchorId) {
                    const prev = rows.find(r => r.dataset.recordId === p.lastAnchorId);

                    if (prev) {
                        const nextTop = prev.getBoundingClientRect().top - listRect.top;

                        if (nextTop < p.lastAnchorTop - 4) {
                            p.jumpsBack++
                        }

                        p.lastAnchorTop = nextTop
                    } else {
                        p.lastAnchorId  = null;
                        p.lastAnchorTop = null
                    }
                }

                if (!p.lastAnchorId) {
                    const mid = rows.find(r => {
                        const rect = r.getBoundingClientRect();

                        return rect.top >= listRect.top && rect.top < listRect.bottom - 40
                    });

                    if (mid) {
                        p.lastAnchorId  = mid.dataset.recordId;
                        p.lastAnchorTop = mid.getBoundingClientRect().top - listRect.top
                    }
                }
            }

            requestAnimationFrame(tick)
        };

        requestAnimationFrame(tick)
    }, ROWS_ID);

    for (let i = 0; i < notches; i++) {
        await page.mouse.wheel(0, -120);
        await settleFrames(page, 2)
    }

    await settleFrames(page, 4);

    return page.evaluate(() => {
        window.__wheelProbe.active = false;
        return {
            frames    : window.__wheelProbe.frames,
            holes     : window.__wheelProbe.holes,
            jumpsBack : window.__wheelProbe.jumpsBack,
            maxMounted: window.__wheelProbe.maxMounted,
            minMounted: window.__wheelProbe.minMounted
        }
    })
}

test.describe('Neo.chat.MessageList — variable-height 10k virtualization, scroll pinning, and a11y', () => {
    test.beforeEach(async ({page}) => {
        await page.goto('test/playwright/component/apps/chat-message-list/index.html');
        await page.waitForSelector(`#${ROWS_ID} > li.neo-chat-message-row`, {state: 'attached', timeout: 15000});
        await settleFrames(page, 6)
    });

    test('AC-1: 10,000 mixed-height messages keep mounted DOM rows bounded while scrolling from end to start', async ({page}) => {
        const positions = [1.0, 0.75, 0.5, 0.25, 0.0];

        let maxObservedRows = 0;

        for (const fraction of positions) {
            await page.evaluate(([rowsId, ratio]) => {
                const el = document.getElementById(rowsId);

                el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) * ratio)
            }, [ROWS_ID, fraction]);

            await settleFrames(page, 6);

            const count = await mountedRowCount(page);

            maxObservedRows = Math.max(maxObservedRows, count);

            expect(count, `mounted rows at ratio ${fraction} must stay strictly bounded`).toBeGreaterThan(0);
            expect(count, `mounted rows at ratio ${fraction} must never scale with 10,000 messages`).toBeLessThanOrEqual(40)
        }

        expect(maxObservedRows).toBeLessThanOrEqual(40)
    });

    test('AC-2: real upward scroll turns followEnd false; 200 streaming growth updates cause <= 1 px drift; returning to end re-enables followEnd', async ({page}) => {
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.scrollToEnd());
        await settleFrames(page, 6);

        await expect.poll(() => page.evaluate(
            listId => Neo.worker.App.getConfigs({id: listId, keys: 'followEnd'}),
            LIST_ID
        )).toBe(true);

        await page.evaluate(rowsId => {
            const el = document.getElementById(rowsId);

            el.scrollTop = Math.max(0, el.scrollTop - 1200)
        }, ROWS_ID);

        await settleFrames(page, 6);

        await expect.poll(() => page.evaluate(
            listId => Neo.worker.App.getConfigs({id: listId, keys: 'followEnd'}),
            LIST_ID
        )).toBe(false);

        const before = await readTopVisibleRow(page);

        expect(before).not.toBeNull();

        for (let i = 0; i < 200; i++) {
            await page.evaluate(() => ChatMessageListTestApp.HarnessApi.appendStreamingToken({count: 1}))
        }

        await settleFrames(page, 6);

        const afterTop = await readRowTopById(page, before.recordId);

        expect(afterTop, 'the anchored row must stay mounted and visible').not.toBeNull();
        expect(Math.abs(afterTop - before.topOffset), 'top visible row must not drift by more than 1 px')
            .toBeLessThanOrEqual(1);

        const jumpBtn = page.locator(`#${LIST_ID} .neo-chat-jump-to-latest`);

        await expect(jumpBtn).toBeVisible();

        await page.evaluate(rowsId => {
            const el = document.getElementById(rowsId);

            el.scrollTop = el.scrollHeight
        }, ROWS_ID);

        await expect.poll(() => page.evaluate(
            listId => Neo.worker.App.getConfigs({id: listId, keys: 'followEnd'}),
            LIST_ID
        )).toBe(true);
        await expect(jumpBtn).toBeHidden()
    });

    test('AC-3: at the end (followEnd: true), 200 streaming growth updates keep the last line visible', async ({page}) => {
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.scrollToEnd());
        await settleFrames(page, 6);

        await expect.poll(() => page.evaluate(
            listId => Neo.worker.App.getConfigs({id: listId, keys: 'followEnd'}),
            LIST_ID
        )).toBe(true);

        for (let i = 0; i < 200; i++) {
            await page.evaluate(() => ChatMessageListTestApp.HarnessApi.appendStreamingToken({count: 1}))
        }

        await settleFrames(page, 6);

        await expect.poll(async () => page.evaluate(rowsId => {
            const list = document.getElementById(rowsId),
                  rows = [...list.querySelectorAll('li.neo-chat-message-row')],
                  last = rows[rows.length - 1];

            if (!list || !last) {
                return 9999
            }

            return Math.abs(last.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom)
        }, ROWS_ID)).toBeLessThanOrEqual(24)
    });

    test('AC-4: scrolling near top fires reachStart and inserting 50 variable-height messages above keeps the row within 1 px', async ({page}) => {
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.scrollToMessage({id: 'msg-2'}));
        await settleFrames(page, 6);

        await page.evaluate(rowsId => {
            const el = document.getElementById(rowsId);

            el.scrollTop = 40
        }, ROWS_ID);

        await settleFrames(page, 6);

        await expect.poll(() => page.evaluate(() => ChatMessageListTestApp.HarnessApi.getReachStartCount()))
            .toBeGreaterThanOrEqual(1);

        const before = await readTopVisibleRow(page);

        expect(before).not.toBeNull();

        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.prependOlderBatch({count: 50}));
        await settleFrames(page, 8);

        await expect.poll(async () => {
            const afterTop = await readRowTopById(page, before.recordId);

            return afterTop === null ? 9999 : Math.abs(afterTop - before.topOffset)
        }, {timeout: 5000}).toBeLessThanOrEqual(1)
    });

    test('AC-5: changing viewport width re-measures rows and keeps the row being read within 1 px', async ({page}) => {
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.scrollToMessage({id: 'msg-120'}));
        await settleFrames(page, 6);

        const before = await readTopVisibleRow(page);

        expect(before).not.toBeNull();

        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.setContainerWidth({width: 340}));
        await settleFrames(page, 8);

        await expect.poll(async () => {
            const afterTop = await readRowTopById(page, before.recordId);

            return afterTop === null ? 9999 : Math.abs(afterTop - before.topOffset)
        }, {timeout: 5000}).toBeLessThanOrEqual(1)
    });

    test('AC-6: list exposes role="log", announces finished messages only, and keyboard reaches messages', async ({page}) => {
        const logLocator = page.getByRole('log');

        await expect(logLocator).toBeVisible();
        await expect(logLocator).toHaveAttribute('aria-live', 'off');

        const announcer = page.locator(`#${LIST_ID} .neo-chat-message-list-announcer`);

        await expect(announcer).toHaveAttribute('aria-live', 'polite');

        // Streaming token update must NOT announce.
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.appendStreamingToken({count: 1}));
        await settleFrames(page, 4);
        await expect(announcer).toHaveText('');

        // Finishing the message announces it once with localized role label.
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.finishLastMessage());
        await expect(announcer).toContainText('Assistant:');
        await expect(announcer).toContainText('msg-9999');

        // Keyboard reaches messages from start to end across virtualized pool boundaries.
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.scrollToMessage({id: 'msg-0'}));
        await settleFrames(page, 6);

        const firstRow = page.locator(`#${ROWS_ID} li.neo-chat-message-row[data-record-id="msg-0"]`);

        await firstRow.focus();
        await expect(firstRow).toBeFocused();

        await page.keyboard.press('ArrowDown');
        await expect(page.locator(`#${ROWS_ID} li.neo-chat-message-row[data-record-id="msg-1"]`)).toBeFocused();

        await page.keyboard.press('End');
        await expect(page.locator(`#${ROWS_ID} li.neo-chat-message-row[data-record-id="msg-9999"]`)).toBeFocused();

        await page.keyboard.press('Home');
        await expect(page.locator(`#${ROWS_ID} li.neo-chat-message-row[data-record-id="msg-0"]`)).toBeFocused();

        // Home at top fires reachStart even without mouse scroll.
        await expect.poll(() => page.evaluate(() => ChatMessageListTestApp.HarnessApi.getReachStartCount()))
            .toBeGreaterThanOrEqual(1);

        // Jump to latest button returns to bottom, clears unseen count, and moves focus onto last message.
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.appendNewMessages({count: 2}));
        const jumpBtn = page.locator(`#${LIST_ID} .neo-chat-jump-to-latest`);

        await expect(jumpBtn).toContainText('2 new');
        await jumpBtn.focus();
        await page.keyboard.press('Enter');
        await expect(jumpBtn).toBeHidden();
        await expect.poll(() => page.evaluate(() => document.activeElement?.dataset?.recordId ?? null))
            .not.toBeNull()
    });

    test('the same polite region publishes each finished reply once, even when the words repeat', async ({page}) => {
        const app       = page.workers().find(worker => worker.url().includes('/worker/App.mjs')),
              announcer = page.locator(`#${LIST_ID} .neo-chat-message-list-announcer`),
              published = () => page.evaluate(() => window.announcements),
              reply     = (id, text, status='complete') => ({id, parts: [{text, type: 'text'}], role: 'assistant', status}),
              append    = record => app.evaluate(([id, message]) => {
                  Neo.getComponent(id).store.add(message)
              }, [LIST_ID, record]);

        await expect(announcer).toHaveText('');
        await announcer.evaluate(node => {
            window.announcements = [];
            new MutationObserver(() => {
                if (node.textContent) {
                    window.announcements.push(node.textContent)
                }
            }).observe(node, {characterData: true, childList: true, subtree: true})
        });

        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.prependOlderBatch({count: 2}));
        await append(reply('first', 'Hel', 'streaming'));
        await app.evaluate(id => {
            Neo.getComponent(id).store.get('first').set({parts: [{text: 'Hello', type: 'text'}]})
        }, LIST_ID);
        await settleFrames(page);
        expect(await published()).toEqual([]);

        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.finishLastMessage());
        await expect.poll(published).toEqual(['Assistant: Hello']);
        await app.evaluate(id => {
            Neo.getComponent(id).store.get('first').set({parts: [{text: 'Edited', type: 'text'}], status: 'complete'})
        }, LIST_ID);
        await append(reply('retry', 'Hello'));
        await expect.poll(published).toEqual(['Assistant: Hello', 'Assistant: Hello']);
        await append(reply('different', 'Bye'));
        const expected = ['Assistant: Hello', 'Assistant: Hello', 'Assistant: Bye'];

        await expect.poll(published).toEqual(expected);
        await expect(announcer).toHaveRole('status');

        // Switch before the duplicate's clear can settle. Neither the retry nor the next Store's history may speak.
        await app.evaluate(([id, retry, history]) => {
            const list = Neo.getComponent(id);

            list.store.add(retry);
            list.store = {data: [history], module: list.store.constructor}
        }, [LIST_ID, reply('pending', 'Bye'), reply('history', 'Earlier')]);
        await expect(page.locator(`#${ROWS_ID} li[data-record-id="history"]`)).toBeAttached();
        await settleFrames(page);
        await expect(announcer).toHaveText('');
        expect(await published()).toEqual(expected)
    });

    test('real wheel gesture on plain rows keeps every frame hole-free, monotonic, and bounded', async ({page}) => {
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.scrollToEnd());
        await settleFrames(page, 6);

        const metrics = await driveContinuousWheelUp(page, 24);

        expect(metrics.frames).toBeGreaterThan(20);
        expect(metrics.holes).toBe(0);
        expect(metrics.jumpsBack).toBe(0);
        expect(metrics.minMounted).toBeGreaterThan(0);
        expect(metrics.maxMounted).toBeLessThanOrEqual(40)
    });

    test('measures unscaled layout heights and preserves scroll anchor under a CSS-scaled ancestor', async ({page}) => {
        const app = page.workers().find(worker => worker.url().includes('/worker/App.mjs'));

        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.scrollToMessage({id: 'msg-10'}));
        await settleFrames(page, 6);

        const before = await readTopVisibleRow(page);

        expect(before).not.toBeNull();

        await page.evaluate(listId => {
            Object.assign(document.getElementById(listId).style, {transform: 'scale(0.5)', transformOrigin: 'top left'})
        }, LIST_ID);
        await settleFrames(page, 4);

        const scaled = await page.evaluate(rowsId => {
            const row = document.querySelector(`#${rowsId} > li.neo-chat-message-row[data-record-id="msg-10"]`);

            return {layoutHeight: row.offsetHeight, visualHeight: row.getBoundingClientRect().height}
        }, ROWS_ID);

        expect(scaled.visualHeight).toBeLessThan(scaled.layoutHeight * 0.6);

        // Prepending older rows invokes measureMountedSlotsAndAnchor() on staying slots while the ancestor is scaled.
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.prependOlderBatch({count: 50}));
        await settleFrames(page, 8);

        await page.evaluate(listId => {
            Object.assign(document.getElementById(listId).style, {transform: '', transformOrigin: ''})
        }, LIST_ID);
        await settleFrames(page, 6);

        const domHeights = await page.evaluate(rowsId => [...document.querySelectorAll(`#${rowsId} > li.neo-chat-message-row`)].map(row => ({
            layoutHeight: row.offsetHeight,
            recordId    : row.dataset.recordId
        })), ROWS_ID);

        const geometryHeights = await app.evaluate(([rowsId, ids]) => {
            const rows = Neo.getComponent(rowsId);

            return ids.map(id => {
                const record = rows.store.get(id);

                return record ? rows.geometry.heightAt(rows.store.indexOf(record)) : -1
            })
        }, [ROWS_ID, domHeights.map(item => item.recordId)]);

        expect(domHeights.length).toBeGreaterThan(0);

        for (let i = 0; i < domHeights.length; i++) {
            const {layoutHeight, recordId} = domHeights[i];

            expect(
                Math.abs(geometryHeights[i] - layoutHeight),
                `${recordId}: RowGeometry height (${geometryHeights[i]}) must match unscaled layout height (${layoutHeight})`
            ).toBeLessThanOrEqual(1.5)
        }

        const afterTop = await readRowTopById(page, before.recordId);

        expect(afterTop, 'anchored row must remain mounted after removing ancestor transform').not.toBeNull();
        expect(Math.abs(afterTop - before.topOffset)).toBeLessThanOrEqual(1)
    })
});

test.describe('Neo.chat.MessageList with real MessageView rows and real browser input', () => {
    test('continuous wheel up, focused Copy button across row shifts, and focus/selection across tail append', async ({page}) => {
        const pageErrors = [];

        page.on('pageerror', err => pageErrors.push(err.message));

        await page.goto('test/playwright/component/apps/chat-message-list/index.html?mode=messageView');
        await page.waitForSelector(`#${ROWS_ID} > li.neo-chat-message-row .neo-chat-message-view`, {state: 'attached', timeout: 15000});
        await settleFrames(page, 8);

        // 1. Continuous wheel up inspected on every animation frame (0 holes, 0 jumps back, bounded rows)
        const wheelMetrics = await driveContinuousWheelUp(page, 24);

        expect(wheelMetrics.frames).toBeGreaterThan(20);
        expect(wheelMetrics.holes).toBe(0);
        expect(wheelMetrics.jumpsBack).toBe(0);
        expect(wheelMetrics.maxMounted).toBeLessThanOrEqual(40);

        // 2. Focus on Copy button of msg-313 survives a 360 px wheel shift, and Enter copies msg-313
        await page.evaluate(() => {
            window.__copiedText = null;
            Object.defineProperty(navigator, 'clipboard', {
                configurable: true,
                value       : {
                    writeText: async text => {
                        window.__copiedText = text
                    }
                }
            })
        });

        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.scrollToMessage({id: 'msg-313'}));
        await settleFrames(page, 6);

        const copyBtn313 = page.locator(`#${ROWS_ID} li.neo-chat-message-row[data-record-id="msg-313"] .neo-chat-message-copy`);

        await expect(copyBtn313).toBeVisible();
        await copyBtn313.focus();
        await expect(copyBtn313).toBeFocused();

        const box = await page.locator(`#${ROWS_ID}`).boundingBox();

        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.wheel(0, -180);
        await settleFrames(page, 4);
        await page.mouse.wheel(0, -180);
        await settleFrames(page, 6);

        const activeOwnerRecord = await page.evaluate(
            () => document.activeElement?.closest('li.neo-chat-message-row')?.dataset?.recordId ?? null
        );

        expect(activeOwnerRecord).toBe('msg-313');

        await page.keyboard.press('Enter');
        await expect.poll(() => page.evaluate(() => window.__copiedText)).toContain('msg-313');

        // 3. Focus and text selection inside msg-9998 survive appending a new message at the tail
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.scrollToEnd());
        await settleFrames(page, 6);

        await page.evaluate(rowsId => {
            const row  = document.querySelector(`#${rowsId} li.neo-chat-message-row[data-record-id="msg-9998"]`),
                  text = row?.querySelector('.neo-chat-part-text');

            row?.focus();

            if (text && text.firstChild) {
                const range = document.createRange();

                range.selectNodeContents(text);
                const sel = window.getSelection();

                sel.removeAllRanges();
                sel.addRange(range)
            }
        }, ROWS_ID);

        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.appendNewMessages({count: 1}));
        await settleFrames(page, 6);

        const survived = await page.evaluate(() => ({
            activeRecord: document.activeElement?.closest('li.neo-chat-message-row')?.dataset?.recordId ?? null,
            selectedText: window.getSelection()?.toString() || ''
        }));

        expect(survived.activeRecord).toBe('msg-9998');
        expect(survived.selectedText).toContain('msg-9998');
        expect(pageErrors).toEqual([])
    });

    test('keyboard starts at the active or in-view row, opens tall 200-line MessageView at its start with native paging, and Jump to latest focuses the last message', async ({page}) => {
        await page.goto('test/playwright/component/apps/chat-message-list/index.html?mode=messageView');
        await page.waitForSelector(`#${ROWS_ID} > li.neo-chat-message-row .neo-chat-message-view`, {state: 'attached', timeout: 15000});
        await settleFrames(page, 8);

        // 1. Tab into list sitting at its end lands on an in-view row (never jumps up to offscreen buffer or stops following)
        const scrollBeforeTab = await page.evaluate(rowsId => document.getElementById(rowsId).scrollTop, ROWS_ID);

        await page.locator('#before-list-btn').focus();
        await page.keyboard.press('Tab');
        await settleFrames(page, 4);

        const afterTabAtEnd = await page.evaluate(rowsId => {
            const list     = document.getElementById(rowsId),
                  listRect = list.getBoundingClientRect(),
                  row      = document.activeElement?.closest('li.neo-chat-message-row'),
                  rowRect  = row?.getBoundingClientRect();

            return {
                activeRecord: row?.dataset?.recordId ?? null,
                inView      : Boolean(rowRect && rowRect.bottom > listRect.top && rowRect.top < listRect.bottom),
                scrollTop   : list.scrollTop
            }
        }, ROWS_ID);

        expect(afterTabAtEnd.activeRecord).not.toBeNull();
        expect(afterTabAtEnd.inView).toBe(true);
        // Tab lands on an in-view control (the browser may nudge a partially-visible top card's Copy button into view),
        // never jumping ~986 px up into the hidden offscreen buffer.
        expect(Math.abs(afterTabAtEnd.scrollTop - scrollBeforeTab)).toBeLessThanOrEqual(80);

        // 2. Focus msg-5, jump to end, then Tab + ArrowDown stays at the end (never jumps back to msg-6)
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.scrollToMessage({id: 'msg-5'}));
        await settleFrames(page, 6);
        await page.locator(`#${ROWS_ID} li.neo-chat-message-row[data-record-id="msg-5"]`).focus();

        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.scrollToEnd());
        await settleFrames(page, 6);

        await page.locator('#before-list-btn').focus();
        await page.keyboard.press('Tab');
        await settleFrames(page, 4);
        await page.keyboard.press('ArrowDown');
        await settleFrames(page, 4);

        const afterStaleTab = await page.evaluate(
            () => Number(document.activeElement?.closest('li.neo-chat-message-row')?.dataset?.logicalIndex ?? -1)
        );

        expect(afterStaleTab).toBeGreaterThanOrEqual(9990);

        // 3. Click msg-313, then ArrowDown lands on msg-314
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.scrollToMessage({id: 'msg-313'}));
        await settleFrames(page, 6);

        await page.locator(`#${ROWS_ID} li.neo-chat-message-row[data-record-id="msg-313"]`).click();
        await settleFrames(page, 4);
        await page.keyboard.press('ArrowDown');
        await settleFrames(page, 4);

        await expect.poll(() => page.evaluate(
            () => document.activeElement?.closest('li.neo-chat-message-row')?.dataset?.recordId ?? null
        )).toBe('msg-314');

        // 4. Tall 200-line MessageView answer (msg-300) opens at its START and pages natively with PageDown/PageUp
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.scrollToMessage({id: 'msg-299'}));
        await settleFrames(page, 6);
        await page.locator(`#${ROWS_ID} li.neo-chat-message-row[data-record-id="msg-299"]`).focus();
        await page.keyboard.press('ArrowDown');
        await settleFrames(page, 6);

        const tallStart = await page.evaluate(rowsId => {
            const list = document.getElementById(rowsId),
                  row  = list.querySelector('li.neo-chat-message-row[data-record-id="msg-300"]');

            return {
                activeRecord: document.activeElement?.closest('li.neo-chat-message-row')?.dataset?.recordId ?? null,
                height      : row ? row.getBoundingClientRect().height : 0,
                scrollTop   : list.scrollTop,
                topOffset   : row ? row.getBoundingClientRect().top - list.getBoundingClientRect().top : 9999
            }
        }, ROWS_ID);

        expect(tallStart.activeRecord).toBe('msg-300');
        expect(tallStart.height).toBeGreaterThan(1000);
        expect(Math.abs(tallStart.topOffset)).toBeLessThanOrEqual(4);

        await page.keyboard.press('PageDown');
        await expect.poll(() => page.evaluate(rowsId => document.getElementById(rowsId).scrollTop, ROWS_ID))
            .toBeGreaterThan(tallStart.scrollTop + 250);

        // Wait for Chromium's native smooth PageDown scroll animation to finish before pressing PageUp
        let afterPageDown = await page.evaluate(rowsId => document.getElementById(rowsId).scrollTop, ROWS_ID);

        await expect.poll(async () => {
            await settleFrames(page, 2);
            const cur    = await page.evaluate(rowsId => document.getElementById(rowsId).scrollTop, ROWS_ID);
            const stable = Math.abs(cur - afterPageDown) < 1;

            afterPageDown = cur;
            return stable
        }).toBe(true);

        await page.keyboard.press('PageUp');
        await expect.poll(() => page.evaluate(rowsId => document.getElementById(rowsId).scrollTop, ROWS_ID))
            .toBeLessThan(afterPageDown - 200);

        // 5. Keyboard "Jump to latest" focuses the last message instead of document.body
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.appendNewMessages({count: 2}));
        const jumpBtn = page.locator(`#${LIST_ID} .neo-chat-jump-to-latest`);

        await expect(jumpBtn).toBeVisible();
        await jumpBtn.focus();
        await page.keyboard.press('Enter');
        await expect(jumpBtn).toBeHidden();
        await settleFrames(page, 4);

        const afterJump = await page.evaluate(() => ({
            recordId: document.activeElement?.closest('li.neo-chat-message-row')?.dataset?.recordId ?? null,
            tagName : document.activeElement?.tagName ?? null
        }));

        expect(afterJump.tagName).not.toBe('BODY');
        expect(afterJump.recordId).not.toBeNull()
    });

    test('every message in view is non-inert and clickable on initial open and after Jump to latest', async ({page}) => {
        const pageErrors = [];

        page.on('pageerror', error => pageErrors.push(error.message));

        await page.goto('test/playwright/component/apps/chat-message-list/index.html?mode=messageView');
        await page.waitForSelector(`#${ROWS_ID} > li.neo-chat-message-row .neo-chat-message-view`, {state: 'attached', timeout: 15000});
        await settleFrames(page, 8);

        await page.evaluate(() => {
            window.__copiedText = '';
            Object.defineProperty(navigator, 'clipboard', {
                configurable: true,
                value       : {
                    writeText: async text => {
                        window.__copiedText = text
                    }
                }
            })
        });

        const verifyAllVisibleRowsCopy = async phase => {
            const visibleRows = await page.evaluate(rowsId => {
                const list     = document.getElementById(rowsId),
                      listRect = list.getBoundingClientRect();

                return [...list.querySelectorAll(':scope > li.neo-chat-message-row')].map(row => {
                    const copyBtn = row.querySelector('.neo-chat-message-copy'),
                          btnRect = copyBtn?.getBoundingClientRect();

                    return {
                        copyVisible: Boolean(btnRect && btnRect.height > 0 && btnRect.top >= listRect.top - 1 && btnRect.bottom <= listRect.bottom + 1),
                        inert      : row.inert === true || row.hasAttribute('inert'),
                        recordId   : row.dataset.recordId
                    }
                }).filter(item => item.copyVisible)
            }, ROWS_ID);

            expect(visibleRows.length, `${phase}: at least two messages visible in viewport`).toBeGreaterThanOrEqual(2);
            expect(visibleRows.filter(row => row.inert), `${phase}: zero visible messages marked inert`).toEqual([]);

            for (const {recordId} of visibleRows) {
                await page.evaluate(() => { window.__copiedText = '' });
                await page.locator(`#${ROWS_ID} li.neo-chat-message-row[data-record-id="${recordId}"] .neo-chat-message-copy`).click();
                await expect.poll(() => page.evaluate(() => window.__copiedText), {message: `${phase}: Copy clicked on ${recordId}`}).toContain(recordId)
            }
        };

        await verifyAllVisibleRowsCopy('initial open');

        // Scroll away, append new messages so "Jump to latest" appears, click it, and verify every visible message again
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.scrollToMessage({id: 'msg-310'}));
        await settleFrames(page, 6);
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.appendNewMessages({count: 2}));

        const jumpBtn = page.locator(`#${LIST_ID} .neo-chat-jump-to-latest`);

        await expect(jumpBtn).toBeVisible();
        await jumpBtn.click();
        await expect(jumpBtn).toBeHidden();
        await settleFrames(page, 8);

        await verifyAllVisibleRowsCopy('after Jump to latest');
        expect(pageErrors).toEqual([])
    });

    test('focus on Copy survives 240-480 px wheel scroll and continuous PageDown/PageUp/Space/ArrowDown never drop focus to BODY', async ({page}) => {
        const pageErrors = [];

        page.on('pageerror', error => pageErrors.push(error.message));

        await page.goto('test/playwright/component/apps/chat-message-list/index.html?mode=messageView');
        await page.waitForSelector(`#${ROWS_ID} > li.neo-chat-message-row .neo-chat-message-view`, {state: 'attached', timeout: 15000});
        await settleFrames(page, 8);

        await page.evaluate(() => {
            window.__copiedText = '';
            Object.defineProperty(navigator, 'clipboard', {
                configurable: true,
                value       : {
                    writeText: async text => {
                        window.__copiedText = text
                    }
                }
            })
        });

        // 1. Focus Copy on msg-313, wheel 240 px and 480 px so msg-313 moves into offscreen buffer; Enter still copies msg-313
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.scrollToMessage({id: 'msg-313'}));
        await settleFrames(page, 6);

        const copyBtn = page.locator(`#${ROWS_ID} li.neo-chat-message-row[data-record-id="msg-313"] .neo-chat-message-copy`);

        await copyBtn.focus();
        await expect(copyBtn).toBeFocused();
        await settleFrames(page, 3);

        const box = await page.locator(`#${ROWS_ID}`).boundingBox();

        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

        for (const delta of [240, 240]) {
            await page.mouse.wheel(0, delta);
            await settleFrames(page, 6);
            await page.evaluate(() => { window.__copiedText = '' });

            const activeState = await page.evaluate(rowsId => ({
                inList  : document.getElementById(rowsId).contains(document.activeElement),
                recordId: document.activeElement?.closest('li.neo-chat-message-row')?.dataset?.recordId ?? null,
                tagName : document.activeElement?.tagName ?? null
            }), ROWS_ID);

            expect(activeState.tagName).toBe('BUTTON');
            expect(activeState.inList).toBe(true);
            expect(activeState.recordId).toBe('msg-313');

            await page.keyboard.press('Enter');
            await expect.poll(() => page.evaluate(() => window.__copiedText)).toContain('msg-313')
        }

        // 2. Continuous PageDown from Copy, then ArrowDown, PageUp, and Space must never drop focus to document.body
        const scrollBeforePageDown = await page.evaluate(rowsId => document.getElementById(rowsId).scrollTop, ROWS_ID);

        for (let step = 0; step < 5; step++) {
            await page.keyboard.press('PageDown');
            await settleFrames(page, 6);

            const focusInsideList = await page.evaluate(rowsId => ({
                inList : document.getElementById(rowsId).contains(document.activeElement),
                tagName: document.activeElement?.tagName ?? null
            }), ROWS_ID);

            expect(focusInsideList.tagName, `PageDown step ${step + 1} did not drop to BODY`).not.toBe('BODY');
            expect(focusInsideList.inList, `PageDown step ${step + 1} kept focus inside list`).toBe(true)
        }

        const scrollAfterPageDown = await page.evaluate(rowsId => document.getElementById(rowsId).scrollTop, ROWS_ID);

        expect(scrollAfterPageDown).toBeGreaterThan(scrollBeforePageDown + 1200);

        // ArrowDown from list container moves focus onto an in-view message row
        await page.keyboard.press('ArrowDown');
        await settleFrames(page, 4);

        const afterArrow = await page.evaluate(rowsId => {
            const list     = document.getElementById(rowsId),
                  listRect = list.getBoundingClientRect(),
                  row      = document.activeElement?.closest('li.neo-chat-message-row'),
                  rowRect  = row?.getBoundingClientRect();

            return {
                inView  : Boolean(rowRect && rowRect.bottom > listRect.top && rowRect.top < listRect.bottom),
                recordId: row?.dataset?.recordId ?? null
            }
        }, ROWS_ID);

        expect(afterArrow.recordId).not.toBeNull();
        expect(afterArrow.inView).toBe(true);

        // Continuous PageUp and Space keep moving and never drop focus to document.body
        for (let step = 0; step < 4; step++) {
            await page.keyboard.press('PageUp');
            await settleFrames(page, 6);
            expect(await page.evaluate(rowsId => document.getElementById(rowsId).contains(document.activeElement), ROWS_ID)).toBe(true)
        }

        const scrollAfterPageUp = await page.evaluate(rowsId => document.getElementById(rowsId).scrollTop, ROWS_ID);

        expect(scrollAfterPageUp).toBeLessThan(scrollAfterPageDown - 800);

        for (let step = 0; step < 4; step++) {
            await page.keyboard.press('Space');
            await settleFrames(page, 6);
            expect(await page.evaluate(rowsId => document.getElementById(rowsId).contains(document.activeElement), ROWS_ID)).toBe(true)
        }

        const scrollAfterSpace = await page.evaluate(rowsId => document.getElementById(rowsId).scrollTop, ROWS_ID);

        expect(scrollAfterSpace).toBeGreaterThan(scrollAfterPageUp + 800);
        expect(pageErrors).toEqual([])
    });

    test('short conversation shorter than the viewport fires reachStart automatically', async ({page}) => {
        await page.goto('test/playwright/component/apps/chat-message-list/index.html?mode=short');
        await page.waitForSelector(`#${ROWS_ID} > li.neo-chat-message-row`, {state: 'attached', timeout: 15000});

        await expect.poll(() => page.evaluate(() => ChatMessageListTestApp.HarnessApi.getReachStartCount()))
            .toBeGreaterThanOrEqual(1)
    })
});

test.describe('Neo.chat.MessageList places real MessageView rows by role', () => {
    const messages = [
        {id: 'short',  role: 'user',      text: 'Short one?'},
        {id: 'answer', role: 'assistant', text: 'Yes.'},
        {id: 'prose',  role: 'user',      text: 'A long question which wraps. '.repeat(20)},
        {id: 'code',   role: 'user',      text: `\`\`\`js\nconst line = '${'x'.repeat(300)}';\n\`\`\``}
    ].map(({text, ...message}) => ({...message, parts: [{text, type: 'text'}], status: 'complete'}));

    /**
     * Opens the harness with a list as wide as the page, which holds only the messages above.
     * @param {Object} page
     * @param {Number} width
     * @param {String} [dir='ltr']
     */
    const openMessages = async (page, width, dir='ltr') => {
        await page.setViewportSize({height: 720, width});
        await page.goto('test/playwright/component/apps/chat-message-list/index.html?mode=messageView');
        await page.waitForSelector(`#${ROWS_ID} .neo-chat-message-view`, {state: 'attached', timeout: 15000});
        await page.evaluate(value => {document.documentElement.dir = value}, dir);

        await page.workers().find(worker => worker.url().includes('/worker/App.mjs')).evaluate(([id, data]) => {
            const list = Neo.getComponent(id);

            list.set({store: {data, module: list.store.constructor}, width: '100%'})
        }, [LIST_ID, messages]);

        await expect(page.locator(`#${ROWS_ID} > li.neo-chat-message-row`)).toHaveCount(messages.length)
    };

    /**
     * Measures a message against the content box of its row. Off screen its text is not laid out, so it scrolls first.
     * @param {Object} page
     * @param {String} id
     * @returns {Promise<{endGap: Number, fitWidth: Number, maxWidth: Number, overflow: Number, rowWidth: Number, startGap: Number, width: Number}>}
     */
    const measureMessage = async (page, id) => {
        const view = page.locator(`#${ROWS_ID} li[data-record-id="${id}"] .neo-chat-message-view`);

        await view.scrollIntoViewIfNeeded();
        await settleFrames(page, 6);

        return view.evaluate(node => {
            const row      = node.closest('li'),
                  css      = getComputedStyle(row),
                  rowRect  = row.getBoundingClientRect(),
                  rect     = node.getBoundingClientRect(),
                  textRect = node.querySelector('.neo-chat-part-text > *').getBoundingClientRect(),
                  left     = rect.left - rowRect.left - parseFloat(css.paddingLeft),
                  right    = rowRect.right - parseFloat(css.paddingRight) - rect.right,
                  rowWidth = rowRect.width - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight),
                  isRtl    = css.direction === 'rtl';

            node.style.cssText = 'max-width: none; width: max-content';
            const fitWidth = node.getBoundingClientRect().width;
            node.style.cssText = '';

            return {
                endGap  : isRtl ? left : right,
                fitWidth,
                maxWidth: rowWidth * parseFloat(css.getPropertyValue('--neo-chat-message-user-max-width')) / 100,
                overflow: Math.max(rect.left - textRect.left, textRect.right - rect.right, node.scrollWidth - node.clientWidth),
                rowWidth,
                startGap: isRtl ? right : left,
                width   : rect.width
            }
        })
    };

    for (const width of [390, 1280]) {
        for (const dir of ['ltr', 'rtl']) {
            test(`user messages end at the padding of their row, ${width} px wide, ${dir}`, async ({page}) => {
                await openMessages(page, width, dir);

                for (const id of ['short', 'prose', 'code']) {
                    const {endGap, startGap} = await measureMessage(page, id);

                    expect(endGap, `${id}: gap at the end side`).toBeCloseTo(0, 0);
                    expect(startGap, `${id}: gap at the start side`).toBeGreaterThan(20)
                }
            })
        }

        test(`user messages fit their content up to the maximum width, ${width} px wide`, async ({page}) => {
            await openMessages(page, width);

            const short = await measureMessage(page, 'short');

            expect(short.fitWidth).toBeLessThan(short.maxWidth);
            expect(short.width, 'short: as wide as its content').toBeCloseTo(short.fitWidth, 0);

            for (const id of ['prose', 'code']) {
                const long = await measureMessage(page, id);

                expect(long.fitWidth).toBeGreaterThan(long.maxWidth);
                expect(long.width, `${id}: stops at the maximum width`).toBeCloseTo(long.maxWidth, 0);
                expect(long.overflow, `${id}: stays inside the message`).toBeLessThanOrEqual(0)
            }
        });

        test(`assistant messages keep the full width of their row, ${width} px wide`, async ({page}) => {
            await openMessages(page, width);

            const answer = await measureMessage(page, 'answer');

            expect(answer.width).toBeCloseTo(answer.rowWidth, 0)
        })
    }
});
