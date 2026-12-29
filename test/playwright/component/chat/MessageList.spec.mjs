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
 * Waits two animation frames so main-thread ResizeObserver + App Worker VDOM updates settle.
 * @param {Object} page
 */
const settleFrames = page => page.evaluate(
    () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 60))))
);

test.describe('Neo.chat.MessageList — variable-height 10k virtualization, scroll pinning, and a11y', () => {
    test.beforeEach(async ({page}) => {
        await page.goto('test/playwright/component/apps/chat-message-list/index.html');
        await page.waitForSelector(`#${ROWS_ID} > li.neo-chat-message-row`, {state: 'attached', timeout: 15000});
        await settleFrames(page)
    });

    test('AC-1: 10,000 mixed-height messages keep mounted DOM rows bounded while scrolling from end to start', async ({page}) => {
        const positions = [1.0, 0.75, 0.5, 0.25, 0.0];

        let maxObservedRows = 0;

        for (const fraction of positions) {
            await page.evaluate(([rowsId, ratio]) => {
                const el = document.getElementById(rowsId);

                el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) * ratio)
            }, [ROWS_ID, fraction]);

            await settleFrames(page);

            const count = await mountedRowCount(page);

            maxObservedRows = Math.max(maxObservedRows, count);

            // Viewport is 500px; even all 1-line (~38px) visible rows (~14) + 2*4 buffer + hysteresis stays <= 35.
            expect(count, `mounted rows at ratio ${fraction} must stay strictly bounded`).toBeGreaterThan(0);
            expect(count, `mounted rows at ratio ${fraction} must never scale with 10,000 messages`).toBeLessThanOrEqual(40)
        }

        expect(maxObservedRows).toBeLessThanOrEqual(40)
    });

    test('AC-2: real upward scroll turns followEnd false; 200 streaming growth updates cause <= 1 px drift; returning to end re-enables followEnd', async ({page}) => {
        // Start pinned at the end, then scroll upward via real DOM scrolling to disengage followEnd.
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.scrollToEnd());
        await settleFrames(page);

        await expect.poll(() => page.evaluate(
            listId => Neo.worker.App.getConfigs({id: listId, keys: 'followEnd'}),
            LIST_ID
        )).toBe(true);

        await page.evaluate(rowsId => {
            const el = document.getElementById(rowsId);

            el.scrollTop = Math.max(0, el.scrollTop - 1200)
        }, ROWS_ID);

        await settleFrames(page);

        await expect.poll(() => page.evaluate(
            listId => Neo.worker.App.getConfigs({id: listId, keys: 'followEnd'}),
            LIST_ID
        )).toBe(false);

        const before = await readTopVisibleRow(page);

        expect(before).not.toBeNull();

        // Grow the last message across 200 updates in realistic streaming batches.
        for (let i = 0; i < 200; i++) {
            await page.evaluate(() => ChatMessageListTestApp.HarnessApi.appendStreamingToken({count: 1}))
        }

        await settleFrames(page);

        const afterTop = await readRowTopById(page, before.recordId);

        expect(afterTop, 'the anchored row must stay mounted and visible').not.toBeNull();
        expect(Math.abs(afterTop - before.topOffset), 'top visible row must not drift by more than 1 px')
            .toBeLessThanOrEqual(1);

        // "Jump to latest" button is visible while scrolled up.
        const jumpBtn = page.locator(`#${LIST_ID} .neo-chat-jump-to-latest`);

        await expect(jumpBtn).toBeVisible();

        // Scrolling back down to the real bottom re-enables followEnd and hides the button.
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

        await settleFrames(page);

        await expect.poll(() => page.evaluate(
            listId => Neo.worker.App.getConfigs({id: listId, keys: 'followEnd'}),
            LIST_ID
        )).toBe(true);

        for (let i = 0; i < 200; i++) {
            await page.evaluate(() => ChatMessageListTestApp.HarnessApi.appendStreamingToken({count: 1}))
        }

        await settleFrames(page);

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
        // Scroll near top (msg-2), then nudge native scroll inside reachStartThreshold so reachStart fires.
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.scrollToMessage({id: 'msg-2'}));

        await settleFrames(page);

        await page.evaluate(rowsId => {
            const el = document.getElementById(rowsId);

            el.scrollTop = 40
        }, ROWS_ID);

        await settleFrames(page);

        await expect.poll(() => page.evaluate(() => ChatMessageListTestApp.HarnessApi.getReachStartCount()))
            .toBeGreaterThanOrEqual(1);

        const before = await readTopVisibleRow(page);

        expect(before).not.toBeNull();

        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.prependOlderBatch({count: 50}));

        await settleFrames(page);
        await settleFrames(page);

        await expect.poll(async () => {
            const afterTop = await readRowTopById(page, before.recordId);

            return afterTop === null ? 9999 : Math.abs(afterTop - before.topOffset)
        }, {timeout: 5000}).toBeLessThanOrEqual(1)
    });

    test('AC-5: changing viewport width re-measures rows and keeps the row being read within 1 px', async ({page}) => {
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.scrollToMessage({id: 'msg-120'}));

        await settleFrames(page);

        const before = await readTopVisibleRow(page);

        expect(before).not.toBeNull();

        // Narrow container width (simulating phone rotation) so wrapped line heights increase significantly.
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.setContainerWidth({width: 340}));

        await settleFrames(page);
        await settleFrames(page);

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
        await settleFrames(page);
        await expect(announcer).toHaveText('');

        // Finishing the message announces it once.
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.finishLastMessage());
        await expect(announcer).toContainText('msg-9999');

        // Keyboard reaches messages from start to end across virtualized pool boundaries.
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.scrollToMessage({id: 'msg-0'}));
        await settleFrames(page);

        const firstRow = page.locator(`#${ROWS_ID} li.neo-chat-message-row[data-record-id="msg-0"]`);

        await firstRow.focus();
        await expect(firstRow).toBeFocused();

        await page.keyboard.press('ArrowDown');
        await expect(page.locator(`#${ROWS_ID} li.neo-chat-message-row[data-record-id="msg-1"]`)).toBeFocused();

        await page.keyboard.press('End');
        await expect(page.locator(`#${ROWS_ID} li.neo-chat-message-row[data-record-id="msg-9999"]`)).toBeFocused();

        await page.keyboard.press('Home');
        await expect(page.locator(`#${ROWS_ID} li.neo-chat-message-row[data-record-id="msg-0"]`)).toBeFocused();

        // Jump to latest button returns to bottom and clears unseen count.
        await page.evaluate(() => ChatMessageListTestApp.HarnessApi.appendNewMessages({count: 2}));
        const jumpBtn = page.locator(`#${LIST_ID} .neo-chat-jump-to-latest`);

        await expect(jumpBtn).toContainText('2 new');
        await jumpBtn.click();
        await expect(jumpBtn).toBeHidden()
    })
});
