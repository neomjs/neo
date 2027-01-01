import fs             from 'node:fs';
import path           from 'node:path';
import {expect, test} from '../../fixtures.mjs';

const APP_URL     = '/test/playwright/component/apps/chat-popout/index.html',
      LONG_RECORD = path.resolve(import.meta.dirname, '../../../../resources/examples/chat/long-answer.jsonl');

/**
 * Extracts the exact assembled assistant text from a recorded AG-UI `.jsonl` file.
 * @param {String} filePath
 * @returns {String}
 */
function readRecordedText(filePath) {
    return fs.readFileSync(filePath, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map(line => JSON.parse(line))
        .filter(event => event.type === 'TEXT_MESSAGE_CONTENT')
        .map(event => event.delta)
        .join('')
}

/**
 * Reads the live SharedWorker conversation store snapshot and recorded move events via Neo RMA.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{messages: Array<{id: String, role: String, status: String, text: String}>, moveEvents: Array<{kind: String, messageId: String|null, messageStatus: String|null, sessionStatus: String|null, state: String|null, text: String, textLength: Number}>, sessionStatus: String|null, state: String|null}>}
 */
async function readConversationSnapshot(page) {
    return page.evaluate(() =>
        Neo.worker.App.getConfigs({id: 'chat-popout-viewport', keys: 'conversationSnapshot'})
    )
}

/**
 * Waits until the active assistant message has emitted a nonempty proper prefix of `expectedText` while still streaming.
 * @param {import('@playwright/test').Page} page
 * @param {String} expectedText
 * @param {Number} messageIndex
 */
async function waitForMidStreamPrefix(page, expectedText, messageIndex=1) {
    await expect.poll(async () => {
        const snap = await readConversationSnapshot(page),
              msg  = snap.messages[messageIndex];

        return snap.sessionStatus === 'running' &&
            msg?.role === 'assistant' &&
            msg?.status === 'streaming' &&
            msg.text.length > 0 &&
            msg.text.length < expectedText.length &&
            expectedText.startsWith(msg.text)
    }, {intervals: [50], timeout: 10000}).toBe(true)
}

test.describe('Neo.chat.Container multi-window popout', () => {
    test.setTimeout(90000);

    test('AC-1, AC-2, AC-3, AC-4 & detached completion: streaming, send, scroll, draft, open tool card, and theme survive both moves', async ({page}) => {
        const expectedMarkdown = readRecordedText(LONG_RECORD),
              errors           = {child: [], parent: []};
        let popup = null;

        page.on('pageerror', error => errors.parent.push(error.message));

        try {
            await page.setViewportSize({height: 620, width: 1024});
            await page.goto(APP_URL);

            const container = page.locator('.neo-chat-container'),
                  popoutBtn = container.getByRole('button', {name: 'Open in its own window'});

            await expect(container).toBeVisible({timeout: 30000});
            await expect(popoutBtn).toBeVisible();
            expect(await page.evaluate(() => Neo.config.useSharedWorkers)).toBe(true);

            // AC-1: start long-answer replay, wait for a nonempty streaming prefix, detach mid-stream, and verify exact finished text
            await container.locator('.neo-chat-container-suggestion').first().click();
            await waitForMidStreamPrefix(page, expectedMarkdown, 1);

            // Type an unsent follow-up draft while streaming before detaching
            const homeComposer = container.locator('.neo-chat-composer textarea.neo-textfield-input');
            await homeComposer.fill('Inspect tool calls from popup');

            // Trigger detach via keyboard Enter on "Open in its own window" -> popup composer receives focus
            await popoutBtn.focus();
            const [opened] = await Promise.all([
                page.waitForEvent('popup'),
                page.keyboard.press('Enter')
            ]);
            popup = opened;
            popup.on('pageerror', error => errors.child.push(error.message));

            await popup.waitForURL(/\/test\/playwright\/component\/apps\/chat-popout\/child\/index\.html\?id=/);
            await expect(popup.locator('.neo-chat-container-body')).toBeVisible({timeout: 15000});

            // Verify the actual popout event fired while the answer was still actively streaming a proper prefix
            const afterPopoutSnap = await readConversationSnapshot(page),
                  popoutEvent     = afterPopoutSnap.moveEvents.find(ev => ev.kind === 'popout');

            expect(popoutEvent).toBeTruthy();
            expect(popoutEvent.sessionStatus).toBe('running');
            expect(popoutEvent.messageStatus).toBe('streaming');
            expect(popoutEvent.textLength).toBeGreaterThan(0);
            expect(popoutEvent.textLength).toBeLessThan(expectedMarkdown.length);
            expect(expectedMarkdown.startsWith(popoutEvent.text)).toBe(true);

            // Wait for the first replay to finish while detached -> composer returns to Send and status clears
            const popupComposer = popup.locator('.neo-chat-composer textarea.neo-textfield-input'),
                  popupSendBtn  = popup.locator('.neo-chat-composer-send'),
                  popupStatus   = popup.locator('.neo-chat-container-status');

            await expect(popupComposer).toBeFocused({timeout: 10000});

            // Home shows placeholder with reload notice and Bring back button
            const placeholder = container.locator('.neo-chat-container-placeholder');
            await expect(placeholder).toBeVisible();
            await expect(placeholder).toContainText('Conversation is open in its own window');
            await expect(placeholder).toContainText('Reloading or closing this page closes the detached conversation.');
            await expect(placeholder.getByRole('button', {name: 'Bring back'})).toBeVisible();

            // AC-4: initial theme matches main window, and switching theme at home updates detached window live
            await expect(popup.locator('.neo-viewport')).toHaveClass(/neo-theme-neo-light/);
            await page.getByRole('button', {name: 'Switch theme'}).click();
            await expect(page.locator('.neo-viewport')).toHaveClass(/neo-theme-neo-dark/);
            await expect(popup.locator('.neo-viewport')).toHaveClass(/neo-theme-neo-dark/);

            await expect(popupSendBtn).toHaveAccessibleName('Send', {timeout: 15000});
            await expect(popupStatus).toBeHidden();
            await expect(popupComposer).toHaveValue('Inspect tool calls from popup');

            // Verify the actual completed assistant message matches the full recording character-for-character (zero loss/duplication)
            await expect.poll(async () => {
                const snap = await readConversationSnapshot(page);
                return snap.messages[1]?.status === 'complete' && snap.sessionStatus === 'idle'
            }, {timeout: 15000}).toBe(true);

            const firstSnap = await readConversationSnapshot(page);
            expect(firstSnap.messages).toHaveLength(2);
            expect(firstSnap.messages[1].id).toMatch(/:msg-long-1$/);
            expect(firstSnap.messages[1].role).toBe('assistant');
            expect(firstSnap.messages[1].status).toBe('complete');
            expect(firstSnap.messages[1].text).toBe(expectedMarkdown);
            expect(firstSnap.messages[1].text.length).toBe(1049);

            // Keep separate rendered DOM checks for what the reader actually sees in the detached window
            const renderedFirst = await popup.locator('.neo-chat-part-text').last().innerText(),
                  expectedLines = [
                      'Coalescing streaming deltas into frame-aligned batches avoids redundant layout work while keeping perceived latency low.',
                      '1. Queue and Flush Pattern',
                      'Buffer incoming chunks inside a plain array and drain them once per tick:',
                      'class BatchQueue {',
                      'onFlush(batch);',
                      '2. Delivery Trade-Offs',
                      'Jitter under load',
                      'Clock-paced batching ensures a throttled background tab catches up in one single ordered commit.'
                  ];

            for (const line of expectedLines) {
                expect(expectedMarkdown).toContain(line);
                expect(renderedFirst.split(line).length - 1, `exact single occurrence of "${line}"`).toBe(1)
            }

            // Send the second turn (tool-calls.jsonl) directly from the detached composer
            await popupComposer.focus();
            await popup.keyboard.press('Enter');
            await expect(popup.locator('.neo-chat-part-tool-call').first()).toBeVisible({timeout: 15000});
            await expect(popupSendBtn).toHaveAccessibleName('Send', {timeout: 15000});

            // AC-3: expand a tool card, type a draft, scroll up away from bottom, then close popup to return home
            const popupToolCard = popup.locator('.neo-chat-part-tool-call').first(),
                  popupToggle   = popupToolCard.locator('.neo-chat-part-tool-call-header, button').first();

            await popupToggle.click();
            await expect(popupToolCard).toHaveClass(/neo-expanded/);

            // Scroll the message list upward away from the bottom
            const popupList     = popup.locator('.neo-chat-message-rows');
            const scrollMetrics = await popupList.evaluate(el => {
                const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
                const target    = Math.max(40, Math.floor(maxScroll * 0.35));
                el.scrollTop    = target;
                el.dispatchEvent(new Event('scroll'));
                return {maxScroll, target}
            });
            expect(scrollMetrics.maxScroll).toBeGreaterThan(60);

            // Wait for scroll capture to reach the App worker (Jump to latest appears once followEnd disengages)
            await expect(popup.locator('.neo-chat-jump-to-latest')).toBeVisible({timeout: 5000});
            await popupComposer.fill('Draft surviving return');

            // AC-2: closing the detached window with its own close action brings conversation back intact and focuses home composer
            await popup.close();
            popup = null;

            await expect(placeholder).toBeHidden({timeout: 15000});
            await expect(container.locator('.neo-chat-container-body')).toBeVisible();
            await expect(homeComposer).toBeFocused({timeout: 10000});
            await expect(homeComposer).toHaveValue('Draft surviving return');
            await expect(container.locator('.neo-chat-part-tool-call').first()).toHaveClass(/neo-expanded/);

            // Verify scrolled-up position survived return home
            await expect.poll(async () => container.locator('.neo-chat-message-rows').evaluate(el => el.scrollTop), {timeout: 5000})
                .toBeGreaterThan(20);

            // Detach a second time to verify scroll, draft, and open tool card ALSO survive going out
            const [openedAgain] = await Promise.all([
                page.waitForEvent('popup'),
                popoutBtn.click()
            ]);
            popup = openedAgain;
            popup.on('pageerror', error => errors.child.push(error.message));

            await expect(popup.locator('.neo-chat-container-body')).toBeVisible({timeout: 15000});
            await expect(popup.locator('.neo-chat-composer textarea.neo-textfield-input')).toHaveValue('Draft surviving return');
            await expect(popup.locator('.neo-chat-part-tool-call').first()).toHaveClass(/neo-expanded/);
            await expect.poll(async () => popup.locator('.neo-chat-message-rows').evaluate(el => el.scrollTop), {timeout: 5000})
                .toBeGreaterThan(20);

            // Return via keyboard Enter on placeholder Bring back button -> home composer receives focus and sends turn 3
            const bringBackBtn = placeholder.getByRole('button', {name: 'Bring back'});
            await bringBackBtn.focus();
            await page.keyboard.press('Enter');
            await expect.poll(() => popup.isClosed(), {timeout: 10000}).toBe(true);
            popup = null;

            await expect(container.locator('.neo-chat-container-body')).toBeVisible({timeout: 15000});
            await expect(homeComposer).toBeFocused({timeout: 10000});
            await page.keyboard.press('Enter');

            // Wait for the third turn's assistant reply (message 7: 2 from turn 1 + 3 from tool-calls + 2 from turn 3) to complete
            await expect.poll(async () => {
                const snap = await readConversationSnapshot(page);
                return snap.messages.length === 7 &&
                    snap.messages[6]?.role === 'assistant' &&
                    snap.messages[6]?.status === 'complete' &&
                    snap.sessionStatus === 'idle' &&
                    snap.state === 'idle'
            }, {timeout: 15000}).toBe(true);

            const finalSnap = await readConversationSnapshot(page);
            expect(finalSnap.messages[5]).toMatchObject({
                role  : 'user',
                status: 'complete',
                text  : 'Draft surviving return'
            });
            expect(finalSnap.messages[6].id).toMatch(/:msg-long-1$/);
            expect(finalSnap.messages[6].id).not.toBe(firstSnap.messages[1].id);
            expect(finalSnap.messages[6].text).toBe(expectedMarkdown);
            await expect(container).toHaveAttribute('data-state', 'idle');
            await expect(container.locator('.neo-chat-part-text').last()).toContainText('Clock-paced batching ensures a throttled background tab catches up in one single ordered commit.');
            expect(errors).toEqual({child: [], parent: []})
        } finally {
            popup && !popup.isClosed() && await popup.close()
        }
    });

    test('AC-2 mid-run close: closing popup while streaming continues the run at home without losing tokens', async ({page}) => {
        const expectedMarkdown = readRecordedText(LONG_RECORD);
        let   popup            = null;

        try {
            await page.setViewportSize({height: 700, width: 1024});
            await page.goto(APP_URL);

            const container = page.locator('.neo-chat-container'),
                  popoutBtn = container.getByRole('button', {name: 'Open in its own window'});

            await expect(popoutBtn).toBeVisible({timeout: 30000});

            const [opened] = await Promise.all([
                page.waitForEvent('popup'),
                popoutBtn.click()
            ]);
            popup = opened;
            await expect(popup.locator('.neo-chat-container-body')).toBeVisible({timeout: 15000});

            // Start long-answer replay inside popup, wait for a nonempty streaming prefix, then close popup mid-stream
            await popup.locator('.neo-chat-container-suggestion').first().click();
            await waitForMidStreamPrefix(page, expectedMarkdown, 1);

            await popup.close();
            popup = null;

            // Run continues seamlessly at home and finishes with the exact complete recording
            await expect(container.locator('.neo-chat-container-body')).toBeVisible({timeout: 15000});
            await expect.poll(async () => {
                const snap = await readConversationSnapshot(page);
                return snap.messages[1]?.status === 'complete' && snap.sessionStatus === 'idle' && snap.state === 'idle'
            }, {timeout: 15000}).toBe(true);

            // Verify the actual popin event fired while the answer was still actively streaming a proper prefix
            const homeSnap   = await readConversationSnapshot(page),
                  popinEvent = homeSnap.moveEvents.find(ev => ev.kind === 'popin');

            expect(popinEvent).toBeTruthy();
            expect(popinEvent.sessionStatus).toBe('running');
            expect(popinEvent.messageStatus).toBe('streaming');
            expect(popinEvent.textLength).toBeGreaterThan(0);
            expect(popinEvent.textLength).toBeLessThan(expectedMarkdown.length);
            expect(expectedMarkdown.startsWith(popinEvent.text)).toBe(true);
            expect(homeSnap.messages[1].text).toBe(expectedMarkdown);
            await expect(container).toHaveAttribute('data-state', 'idle');
            await expect(container.locator('.neo-chat-part-text').last()).toContainText('2. Delivery Trade-Offs');
            await expect(container.locator('.neo-chat-part-text').last()).toContainText('Clock-paced batching ensures a throttled background tab catches up in one single ordered commit.')
        } finally {
            popup && !popup.isClosed() && await popup.close()
        }
    });

    test('AC-5, AC-6 & blocked popup: narrow viewport hides button, blocked popup explains why, and main reload closes popup cleanly', async ({page}) => {
        let popup = null;

        try {
            await page.setViewportSize({height: 700, width: 1024});
            await page.goto(APP_URL);

            const container = page.locator('.neo-chat-container'),
                  popoutBtn = container.getByRole('button', {name: 'Open in its own window'});

            await expect(popoutBtn).toBeVisible({timeout: 30000});

            // AC-6: narrower than 768 px hides the popout button
            await page.setViewportSize({height: 700, width: 767});
            await expect(popoutBtn).toBeHidden();

            await page.setViewportSize({height: 700, width: 390});
            await expect(popoutBtn).toBeHidden();

            await page.setViewportSize({height: 700, width: 1024});
            await expect(popoutBtn).toBeVisible();

            // Blocked popup keeps conversation in place and explains why
            await page.evaluate(() => {
                window.__origOpen = window.open;
                window.open = () => null
            });

            await popoutBtn.click();
            const notice = container.locator('.neo-chat-container-notice');
            await expect(notice).toBeVisible({timeout: 5000});
            await expect(notice).toHaveAttribute('role', 'status');
            await expect(notice).toContainText('blocked');
            await expect(container.locator('.neo-chat-container-body')).toBeVisible();

            // Continuing the conversation clears the blocked-popup notice without needing a popup to open
            await container.locator('.neo-chat-container-suggestion').first().click();
            await expect(notice).toBeHidden({timeout: 5000});

            // Trigger blocked notice once more, then unblock window.open and verify detach also clears it
            await popoutBtn.click();
            await expect(notice).toBeVisible({timeout: 5000});

            await page.evaluate(() => {
                window.open = window.__origOpen;
                delete window.__origOpen
            });

            // Detach cleanly, verify notice clears, then reload main window -> detached window closes cleanly
            const [opened] = await Promise.all([
                page.waitForEvent('popup'),
                popoutBtn.click()
            ]);
            popup = opened;

            await expect(popup.locator('.neo-chat-container-body')).toBeVisible({timeout: 15000});
            await expect(container.locator('.neo-chat-container-notice')).toBeHidden();
            await expect(container.locator('.neo-chat-container-placeholder')).toContainText('Reloading or closing this page closes the detached conversation.');

            // AC-5: reloading main window without a dock ends the detached conversation and shows a clear message in the detached window
            await page.reload();
            await expect(page.locator('.neo-chat-container-body')).toBeVisible({timeout: 15000});
            await expect(popup.locator('.neo-chat-container-detached-ended')).toBeVisible({timeout: 10000});
            await expect(popup.locator('.neo-chat-container-detached-ended')).toContainText('Main window closed or reloaded');
            await expect(popup.locator('.neo-chat-container-detached-ended')).toContainText('This conversation belonged to the main window. Close this window and continue there.')
        } finally {
            popup && !popup.isClosed() && await popup.close()
        }
    })
});
