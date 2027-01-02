import {test, expect} from '@playwright/test';

let createdIds = [];

const longReply = Array.from({length: 80}, (_, index) => `Reply line ${index + 1}`).join('\n');

test.beforeEach(() => {
    createdIds = []
});

test.afterEach(async ({page}) => {
    for (const id of createdIds.reverse()) {
        const result = await page.evaluate(targetId => Neo.worker.App.destroyNeoInstance(targetId), id);
        expect(result.success).toBe(true)
    }

    createdIds = [];

    const appWorker = page.workers().find(worker => worker.url().includes('/worker/App'));

    if (appWorker) {
        await appWorker.evaluate(() => {
            const fixture = globalThis.__interruptFocusFixture;

            if (fixture) {
                for (const session of fixture.sessions) {
                    if (!session.isDestroyed) session.destroy()
                }

                delete globalThis.__interruptFocusFixture
            }
        })
    }
});

/**
 * Opens the empty component test viewport at the requested size.
 * @param {import('@playwright/test').Page} page
 * @param {Object} [viewport={}]
 * @param {Number} [viewport.height=480]
 * @param {Number} [viewport.width=390]
 * @returns {Promise<void>}
 */
async function openTestPage(page, viewport={}) {
    const {height=480, width=390} = viewport;

    await page.setViewportSize({height, width});
    await page.goto('test/playwright/component/apps/empty-viewport/index.html');
    await page.waitForSelector('#component-test-viewport', {state: 'attached'})
}

/**
 * Resolves the App worker handle for the mounted Playwright test page.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<import('@playwright/test').Worker>}
 */
async function getAppWorker(page) {
    await expect.poll(() => page.workers().some(worker => worker.url().includes('/worker/App'))).toBe(true);
    return page.workers().find(worker => worker.url().includes('/worker/App'))
}

/**
 * Mounts one or more chat containers sharing a preloaded session and records resume inputs.
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Worker} appWorker
 * @param {Object} options
 * @param {Object[]} options.records
 * @param {String} [options.replyText]
 * @param {Number} [options.views=1]
 * @returns {Promise<String[]>}
 */
async function mountChat(page, appWorker, options) {
    const style = {height: '100vh', width: '100vw'},
          views = options.views ?? 1;

    if (views > 1) {
        Object.assign(style, {gap: '12px', padding: '12px'})
    }

    await page.evaluate(async config => {
        await Neo.worker.App.setConfigs({
            id    : 'component-test-viewport',
            layout: config.views > 1
                ? {align: 'stretch', ntype: 'hbox'}
                : {align: 'stretch', ntype: 'vbox'},
            style: config.style,
            theme: 'neo-theme-neo-light'
        })
    }, {style, views});

    return appWorker.evaluate(async config => {
        const [{default: ChatContainer}, {default: Session}] = await Promise.all([
            import('../chat/Container.mjs'),
            import('../chat/Session.mjs')
        ]);

        const fixture = globalThis.__interruptFocusFixture = {
            containers: [],
            runs      : [],
            sessions  : []
        };

        const session = Neo.create(Session, {
            agent: {
                run(input, {onEvents}) {
                    fixture.runs.push(input);

                    if (typeof config.replyText === 'string') {
                        const messageId = `focus-reply-${fixture.runs.length}`;

                        onEvents([
                            {messageId, role: 'assistant', type: 'TEXT_MESSAGE_START'},
                            {delta: config.replyText, messageId, type: 'TEXT_MESSAGE_CONTENT'},
                            {messageId, type: 'TEXT_MESSAGE_END'},
                            {type: 'RUN_FINISHED'}
                        ])
                    }

                    return Promise.resolve()
                }
            }
        });

        fixture.sessions.push(session);

        for (const recordConfig of config.records) {
            const record = JSON.parse(JSON.stringify(recordConfig));

            for (const part of record.parts || []) {
                if (Number.isFinite(part.expiresInMs)) {
                    part.expiresAt = new Date(Date.now() + part.expiresInMs).toISOString();
                    delete part.expiresInMs
                }
            }

            session.store.add(record)
        }

        const vp = Neo.getComponent('component-test-viewport');

        for (let i = 0; i < config.views; i++) {
            fixture.containers.push(vp.add({flex: 1, module: ChatContainer, session}))
        }

        return fixture.containers.map(container => container.id)
    }, {...options, views})
}

/**
 * Waits until the App worker has registered focus inside a card's actions or form container.
 * @param {import('@playwright/test').Worker} appWorker
 * @param {import('@playwright/test').Locator} card
 * @param {'actions'|'form'} [kind='actions']
 * @returns {Promise<void>}
 */
async function waitForControlFocus(appWorker, card, kind='actions') {
    const cardId = await card.getAttribute('id');

    expect(cardId).toBeTruthy();

    await expect.poll(() => appWorker.evaluate(([id, focusKind]) => {
        const component = Neo.getComponent(id);

        if (!component) return false;

        return focusKind === 'form'
            ? Boolean(component.getFormContainer()?.containsFocus)
            : Boolean(component.getReference('actions')?.containsFocus)
    }, [cardId, kind])).toBe(true)
}

/**
 * Reads the focused element's visibility and containment relative to a transcript viewport.
 * @param {import('@playwright/test').Page} page
 * @param {String} containerId
 * @returns {Promise<Object>}
 */
function readTranscriptFocus(page, containerId) {
    return page.evaluate(id => {
        const container = document.getElementById(id),
              rows      = container?.querySelector('.neo-chat-message-rows'),
              active    = document.activeElement;

        if (!rows || !active) {
            return {
                composerFocused: Boolean(active?.closest?.('.neo-chat-composer')),
                connected      : Boolean(active?.isConnected),
                inRows         : false,
                inert          : false,
                intersects     : false,
                recordId       : null,
                visible        : false
            }
        }

        const rect     = active.getBoundingClientRect(),
              rowsRect = rows.getBoundingClientRect(),
              style    = getComputedStyle(active),
              row      = active.closest('.neo-chat-message-row');

        return {
            composerFocused: Boolean(active.closest('.neo-chat-composer')),
            connected      : active.isConnected,
            inRows         : active === rows || rows.contains(active),
            inert          : Boolean(active.closest('[inert]')),
            intersects     : rect.bottom > rowsRect.top && rect.top < rowsRect.bottom &&
                rect.right > rowsRect.left && rect.left < rowsRect.right,
            recordId: row?.dataset.recordId ?? null,
            visible : active.isConnected && style.display !== 'none' &&
                style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
        }
    }, containerId)
}

/**
 * Waits for a visible, non-inert transcript focus target and returns its state.
 * @param {import('@playwright/test').Page} page
 * @param {String} containerId
 * @returns {Promise<Object>}
 */
async function waitForTranscriptFocus(page, containerId) {
    await expect.poll(async () => {
        const focus = await readTranscriptFocus(page, containerId);
        return focus.connected && focus.inRows && focus.intersects && focus.visible && !focus.inert
    }).toBe(true);

    const focus = await readTranscriptFocus(page, containerId);

    expect(focus.composerFocused).toBe(false);

    return focus
}

/**
 * Reads the composer field's value, selection range, and focus state.
 * @param {import('@playwright/test').Page} page
 * @param {String} containerId
 * @returns {Promise<Object|null>}
 */
function readComposer(page, containerId) {
    return page.evaluate(id => {
        const field = document.getElementById(id)?.querySelector('.neo-chat-composer textarea.neo-textfield-input');

        if (!field) return null;

        return {
            end    : field.selectionEnd,
            focused: document.activeElement === field,
            start  : field.selectionStart,
            value  : field.value
        }
    }, containerId)
}

for (const scenario of [{
    action         : 'deny',
    activation     : 'Enter',
    expectedPayload: {approved: false},
    name           : 'Deny'
}, {
    action         : 'allow',
    activation     : 'Space',
    expectedPayload: {approved: true, scope: 'once'},
    name           : 'Allow once'
}]) {
    test(`${scenario.name} hands keyboard focus to a visible transcript target; Enter and End stay safe`, async ({page}) => {
        await openTestPage(page);

        const appWorker     = await getAppWorker(page);
        const [containerId] = await mountChat(page, appWorker, {
            records: [
                {
                    id    : 'focus-u1',
                    parts : [{id: 'focus-u1-p', text: 'Refund order A-104.', type: 'text'}],
                    role  : 'user',
                    status: 'complete'
                },
                {
                    id      : 'focus-a1',
                    parentId: 'focus-u1',
                    parts   : [
                        {
                            args      : '{"order":"A-104"}',
                            id        : 'tc-refund',
                            name      : 'refund_order',
                            parsedArgs: {order: 'A-104'},
                            result    : '{"ok":true}',
                            status    : 'done',
                            type      : 'toolCall'
                        },
                        {
                            id        : 'int-deny',
                            message   : 'Issue the refund?',
                            reason    : 'tool_call',
                            resolution: null,
                            toolCallId: 'tc-refund',
                            type      : 'interrupt'
                        }
                    ],
                    role  : 'assistant',
                    status: 'complete'
                }
            ],
            replyText: longReply
        });

        createdIds.push(containerId);

        const container = page.locator(`#${containerId}`),
              card      = container.locator('.neo-chat-part-interrupt'),
              toggle    = container.locator('button.neo-chat-part-tool-call-toggle'),
              textarea  = container.locator('textarea.neo-textfield-input'),
              deny      = card.locator('.neo-chat-part-interrupt-deny'),
              action    = scenario.action === 'deny'
                  ? deny
                  : card.locator('button.neo-chat-part-interrupt-allow');

        await expect(card).toBeVisible();
        await expect(toggle).toBeVisible();

        await textarea.fill('unsent draft');
        await toggle.focus();
        await page.keyboard.press('Tab');
        await expect(deny).toBeFocused();

        if (scenario.action === 'allow') {
            await page.keyboard.press('Tab')
        }

        await expect(action).toBeFocused();
        await waitForControlFocus(appWorker, card, 'actions');

        await page.keyboard.press(scenario.activation);
        await expect(card).toHaveAttribute('data-state', 'resolved');
        await expect(container.locator('.neo-chat-part-text').last()).toContainText('Reply line 80');

        await waitForTranscriptFocus(page, containerId);
        expect(await toggle.getAttribute('aria-expanded')).toBe('false');

        await page.keyboard.press('Enter');
        await page.keyboard.press('End');

        await expect.poll(async () => (await readTranscriptFocus(page, containerId)).recordId).toBe('focus-reply-1');
        await waitForTranscriptFocus(page, containerId);

        expect(await toggle.getAttribute('aria-expanded')).toBe('false');
        expect(await textarea.inputValue()).toBe('unsent draft');

        const runs = await appWorker.evaluate(() => globalThis.__interruptFocusFixture.runs.map(run => run.resume));

        expect(runs).toEqual([[{
            interruptId: 'int-deny',
            payload    : scenario.expectedPayload,
            status     : 'resolved'
        }]])
    })
}

test('shared Session hands the answering view to its transcript and mirrors the resolved card', async ({page}) => {
    await openTestPage(page, {height: 720, width: 900});

    const appWorker = await getAppWorker(page);
    const ids       = await mountChat(page, appWorker, {
        records: [
            {
                id    : 'answer-u1',
                parts : [{id: 'answer-u1-p', text: 'Refund order A-104.', type: 'text'}],
                role  : 'user',
                status: 'complete'
            },
            {
                id      : 'answer-a1',
                parentId: 'answer-u1',
                parts   : [
                    {
                        args      : '{"order":"A-104"}',
                        id        : 'tc-answer',
                        name      : 'refund_order',
                        parsedArgs: {order: 'A-104'},
                        result    : '{"ok":true}',
                        status    : 'done',
                        type      : 'toolCall'
                    },
                    {
                        id        : 'int-answer',
                        message   : 'Refund A-104?',
                        reason    : 'tool_call',
                        resolution: null,
                        toolCallId: 'tc-answer',
                        type      : 'interrupt'
                    }
                ],
                role  : 'assistant',
                status: 'complete'
            }
        ],
        replyText: 'Request settled.',
        views    : 2
    });

    createdIds.push(...ids);

    const [view1Id, view2Id] = ids,
          view1              = page.locator(`#${view1Id}`),
          view2              = page.locator(`#${view2Id}`),
          view1Card          = view1.locator('.neo-chat-part-interrupt'),
          view2Card          = view2.locator('.neo-chat-part-interrupt'),
          toggle1            = view1.locator('button.neo-chat-part-tool-call-toggle'),
          allow1             = view1Card.locator('button.neo-chat-part-interrupt-allow');

    await expect(view1Card).toHaveAttribute('data-state', 'active');
    await expect(view2Card).toHaveAttribute('data-state', 'active');

    await toggle1.focus();
    await page.keyboard.press('Tab');
    await expect(view1Card.locator('.neo-chat-part-interrupt-deny')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(allow1).toBeFocused();
    await waitForControlFocus(appWorker, view1Card, 'actions');

    await page.keyboard.press('Enter');

    await expect(view1Card).toHaveAttribute('data-state', 'resolved');
    await expect(view2Card).toHaveAttribute('data-state', 'resolved');
    await expect(view1.locator('.neo-chat-part-text').last()).toContainText('Request settled.');
    await waitForTranscriptFocus(page, view1Id);
    expect((await readTranscriptFocus(page, view2Id)).inRows).toBe(false);

    await expect.poll(() => appWorker.evaluate(() => globalThis.__interruptFocusFixture.runs.length)).toBe(1);

    const resume = await appWorker.evaluate(() => globalThis.__interruptFocusFixture.runs[0].resume);
    expect(resume).toEqual([{
        interruptId: 'int-answer',
        payload    : {approved: true, scope: 'once'},
        status     : 'resolved'
    }])
});

test('shared Session hands the other focused view to its own transcript', async ({page}) => {
    await openTestPage(page, {height: 640, width: 900});

    const appWorker = await getAppWorker(page);
    const ids       = await mountChat(page, appWorker, {
        records: [
            {
                id    : 'other-u1',
                parts : [{id: 'other-u1-p', text: 'Refund order A-104.', type: 'text'}],
                role  : 'user',
                status: 'complete'
            },
            {
                id      : 'other-a1',
                parentId: 'other-u1',
                parts   : [
                    {
                        args      : '{"order":"A-104"}',
                        id        : 'tc-other',
                        name      : 'refund_order',
                        parsedArgs: {order: 'A-104'},
                        result    : '{"ok":true}',
                        status    : 'done',
                        type      : 'toolCall'
                    },
                    {
                        id        : 'int-other',
                        message   : 'Refund A-104?',
                        reason    : 'tool_call',
                        resolution: null,
                        toolCallId: 'tc-other',
                        type      : 'interrupt'
                    }
                ],
                role  : 'assistant',
                status: 'complete'
            }
        ],
        replyText: 'Request settled.',
        views    : 2
    });

    createdIds.push(...ids);

    const [view1Id, view2Id] = ids,
          view1Card          = page.locator(`#${view1Id} .neo-chat-part-interrupt`),
          view2              = page.locator(`#${view2Id}`),
          view2Card          = view2.locator('.neo-chat-part-interrupt'),
          toggle2            = view2.locator('button.neo-chat-part-tool-call-toggle'),
          allow2             = view2Card.locator('button.neo-chat-part-interrupt-allow');

    await expect(view1Card).toBeVisible();
    await expect(view2Card).toBeVisible();

    await toggle2.focus();
    await page.keyboard.press('Tab');
    await expect(view2Card.locator('.neo-chat-part-interrupt-deny')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(allow2).toBeFocused();
    await waitForControlFocus(appWorker, view2Card, 'actions');

    // Answer from view 1 without moving DOM focus out of view 2's departing Allow once button.
    await view1Card.locator('button.neo-chat-part-interrupt-allow').evaluate(button => button.click());

    await expect(view1Card).toHaveAttribute('data-state', 'resolved');
    await expect(view2Card).toHaveAttribute('data-state', 'resolved');
    await waitForTranscriptFocus(page, view2Id);
    expect((await readTranscriptFocus(page, view1Id)).inRows).toBe(false);

    await expect.poll(() => appWorker.evaluate(() => globalThis.__interruptFocusFixture.runs.length)).toBe(1);

    const resume = await appWorker.evaluate(() => globalThis.__interruptFocusFixture.runs[0].resume);
    expect(resume).toEqual([{
        interruptId: 'int-other',
        payload    : {approved: true, scope: 'once'},
        status     : 'resolved'
    }])
});

test('two requests keep the second reachable, preserve Deny before Allow, and send one resume after both', async ({page}) => {
    await openTestPage(page);

    const appWorker     = await getAppWorker(page);
    const [containerId] = await mountChat(page, appWorker, {
        records: [
            {
                id    : 'pair-u1',
                parts : [{id: 'pair-u1-p', text: 'Refund both orders.', type: 'text'}],
                role  : 'user',
                status: 'complete'
            },
            {
                id      : 'pair-a1',
                parentId: 'pair-u1',
                parts   : [
                    {
                        args      : '{"order":"A-104"}',
                        id        : 'tc-pair-1',
                        name      : 'refund_order',
                        parsedArgs: {order: 'A-104'},
                        result    : '{"ok":true}',
                        status    : 'done',
                        type      : 'toolCall'
                    },
                    {
                        id        : 'int-pair-1',
                        message   : 'Refund A-104?',
                        reason    : 'tool_call',
                        resolution: null,
                        toolCallId: 'tc-pair-1',
                        type      : 'interrupt'
                    },
                    {
                        args      : '{"order":"B-209"}',
                        id        : 'tc-pair-2',
                        name      : 'refund_order',
                        parsedArgs: {order: 'B-209'},
                        result    : '{"ok":true}',
                        status    : 'done',
                        type      : 'toolCall'
                    },
                    {
                        id        : 'int-pair-2',
                        message   : 'Refund B-209?',
                        reason    : 'tool_call',
                        resolution: null,
                        toolCallId: 'tc-pair-2',
                        type      : 'interrupt'
                    }
                ],
                role  : 'assistant',
                status: 'complete'
            }
        ],
        replyText: 'Both requests settled.'
    });

    createdIds.push(containerId);

    const container = page.locator(`#${containerId}`),
          card1     = container.locator('.neo-chat-part-interrupt').nth(0),
          card2     = container.locator('.neo-chat-part-interrupt').nth(1),
          toggle1   = container.locator('button.neo-chat-part-tool-call-toggle').nth(0),
          toggle2   = container.locator('button.neo-chat-part-tool-call-toggle').nth(1),
          deny1     = card1.locator('.neo-chat-part-interrupt-deny'),
          deny2     = card2.locator('.neo-chat-part-interrupt-deny'),
          allow2    = card2.locator('button.neo-chat-part-interrupt-allow');

    await expect(card1).toHaveAttribute('data-state', 'active');
    await expect(card2).toHaveAttribute('data-state', 'active');

    await toggle1.focus();
    await page.keyboard.press('Tab');
    await expect(deny1).toBeFocused();
    await waitForControlFocus(appWorker, card1, 'actions');

    await page.keyboard.press('Enter');

    await expect(card1).toHaveAttribute('data-state', 'resolved');
    await expect(card2).toHaveAttribute('data-state', 'active');
    await waitForTranscriptFocus(page, containerId);
    expect(await appWorker.evaluate(() => globalThis.__interruptFocusFixture.runs.length)).toBe(0);

    // Let the first resolution's focus-departure observers retire before answering the second card.
    // out-waits: DomAccess#settleFocusDeparture default 200ms timeout
    await page.waitForTimeout(300);
    await toggle2.focus();
    await page.keyboard.press('Tab');
    await expect(deny2).toBeFocused();
    await expect(allow2).not.toBeFocused();
    await page.keyboard.press('Tab');
    await expect(allow2).toBeFocused();
    await waitForControlFocus(appWorker, card2, 'actions');

    expect(await appWorker.evaluate(() => globalThis.__interruptFocusFixture.runs.length)).toBe(0);

    await page.keyboard.press('Enter');

    await expect(card2).toHaveAttribute('data-state', 'resolved');
    await expect(container.locator('.neo-chat-part-text').last()).toContainText('Both requests settled.');
    await waitForTranscriptFocus(page, containerId);

    await expect.poll(() => appWorker.evaluate(() => globalThis.__interruptFocusFixture.runs.length)).toBe(1);

    const resume = await appWorker.evaluate(() => globalThis.__interruptFocusFixture.runs[0].resume);
    expect(resume).toEqual([{
        interruptId: 'int-pair-1',
        payload    : {approved: false},
        status     : 'resolved'
    }, {
        interruptId: 'int-pair-2',
        payload    : {approved: true, scope: 'once'},
        status     : 'resolved'
    }])
});

test('shared Session hands a focused form field in another view to that view transcript', async ({page}) => {
    await openTestPage(page, {height: 640, width: 900});

    const appWorker = await getAppWorker(page);
    const ids       = await mountChat(page, appWorker, {
        records: [
            {
                id    : 'form-u1',
                parts : [{id: 'form-u1-p', text: 'Request release notes.', type: 'text'}],
                role  : 'user',
                status: 'complete'
            },
            {
                id      : 'form-a1',
                parentId: 'form-u1',
                parts   : [{
                    id            : 'int-form',
                    message       : 'Which release branch?',
                    reason        : 'input_required',
                    resolution    : null,
                    responseSchema: null,
                    type          : 'interrupt'
                }],
                role  : 'assistant',
                status: 'complete'
            }
        ],
        replyText: 'Form answer received.',
        views    : 2
    });

    createdIds.push(...ids);

    const [view1Id, view2Id] = ids,
          view1Card          = page.locator(`#${view1Id} .neo-chat-part-interrupt`),
          view2Card          = page.locator(`#${view2Id} .neo-chat-part-interrupt`),
          field              = view2Card.locator('input.neo-textfield-input');

    await expect(view1Card).toBeVisible();
    await expect(view2Card).toBeVisible();
    await expect(field).toBeVisible();

    await field.click();
    await page.keyboard.type('half-typed');
    await expect(field).toBeFocused();
    await waitForControlFocus(appWorker, view2Card, 'form');

    await appWorker.evaluate(async id => {
        await Neo.getComponent(id).controller.resolve({
            interruptId: 'int-form',
            payload    : {text: 'submitted from view1'},
            status     : 'resolved'
        })
    }, view1Id);

    await expect(view1Card).toHaveAttribute('data-state', 'resolved');
    await expect(view2Card).toHaveAttribute('data-state', 'resolved');
    await expect(field).toHaveCount(0);

    await waitForTranscriptFocus(page, view2Id);
    expect((await readTranscriptFocus(page, view1Id)).inRows).toBe(false);

    await expect.poll(() => appWorker.evaluate(() => globalThis.__interruptFocusFixture.runs.length)).toBe(1);

    const resume = await appWorker.evaluate(() => globalThis.__interruptFocusFixture.runs[0].resume);
    expect(resume).toEqual([{
        interruptId: 'int-form',
        payload    : {text: 'submitted from view1'},
        status     : 'resolved'
    }])
});

test('resolving an interrupt leaves unrelated composer focus, text, and cursor untouched', async ({page}) => {
    await openTestPage(page);

    const appWorker     = await getAppWorker(page);
    const [containerId] = await mountChat(page, appWorker, {
        records: [
            {
                id    : 'typing-u1',
                parts : [{id: 'typing-u1-p', text: 'Refund order A-104.', type: 'text'}],
                role  : 'user',
                status: 'complete'
            },
            {
                id      : 'typing-a1',
                parentId: 'typing-u1',
                parts   : [
                    {
                        args      : '{"order":"A-104"}',
                        id        : 'tc-typing',
                        name      : 'refund_order',
                        parsedArgs: {order: 'A-104'},
                        result    : '{"ok":true}',
                        status    : 'done',
                        type      : 'toolCall'
                    },
                    {
                        id        : 'int-typing',
                        message   : 'Issue the refund?',
                        reason    : 'tool_call',
                        resolution: null,
                        toolCallId: 'tc-typing',
                        type      : 'interrupt'
                    }
                ],
                role  : 'assistant',
                status: 'complete'
            }
        ],
        replyText: 'Decision recorded.'
    });

    createdIds.push(containerId);

    const container = page.locator(`#${containerId}`),
          card      = container.locator('.neo-chat-part-interrupt'),
          textarea  = container.locator('textarea.neo-textfield-input');

    await expect(card).toBeVisible();
    await textarea.click();
    await page.keyboard.type('already typing');
    await textarea.evaluate(element => element.setSelectionRange(4, 4));
    await expect(textarea).toBeFocused();

    const before = await readComposer(page, containerId);
    expect(before).toEqual({end: 4, focused: true, start: 4, value: 'already typing'});

    await appWorker.evaluate(async id => {
        await Neo.getComponent(id).controller.resolve({
            interruptId: 'int-typing',
            payload    : {approved: false},
            status     : 'resolved'
        })
    }, containerId);

    await expect(card).toHaveAttribute('data-state', 'resolved');
    await expect(container.locator('.neo-chat-part-text').last()).toContainText('Decision recorded.');

    await expect.poll(() => readComposer(page, containerId)).toEqual(before);

    await page.keyboard.type('X');
    expect(await readComposer(page, containerId)).toEqual({
        end    : 5,
        focused: true,
        start  : 5,
        value  : 'alreXady typing'
    })
});

test('expiry while a choice has focus hands to transcript; Go on without it sends one cancellation', async ({page}) => {
    await openTestPage(page);

    const appWorker     = await getAppWorker(page);
    const [containerId] = await mountChat(page, appWorker, {
        records: [
            {
                id    : 'expiry-u1',
                parts : [{id: 'expiry-u1-p', text: 'Refund order A-104.', type: 'text'}],
                role  : 'user',
                status: 'complete'
            },
            {
                id      : 'expiry-a1',
                parentId: 'expiry-u1',
                parts   : [
                    {
                        args      : '{"order":"A-104"}',
                        id        : 'tc-expiry',
                        name      : 'refund_order',
                        parsedArgs: {order: 'A-104'},
                        result    : '{"ok":true}',
                        status    : 'done',
                        type      : 'toolCall'
                    },
                    {
                        expiresInMs: 1800,
                        id         : 'int-expiry',
                        message    : 'Issue the refund?',
                        reason     : 'tool_call',
                        resolution : null,
                        toolCallId : 'tc-expiry',
                        type       : 'interrupt'
                    }
                ],
                role  : 'assistant',
                status: 'complete'
            }
        ],
        replyText: 'Continued after expiry.'
    });

    createdIds.push(containerId);

    const container = page.locator(`#${containerId}`),
          card      = container.locator('.neo-chat-part-interrupt'),
          toggle    = container.locator('button.neo-chat-part-tool-call-toggle'),
          deny      = card.locator('.neo-chat-part-interrupt-deny'),
          textarea  = container.locator('textarea.neo-textfield-input');

    await expect(card).toHaveAttribute('data-state', 'active');
    await expect(deny).toBeVisible();

    await textarea.fill('unsent draft');
    await toggle.focus();
    await page.keyboard.press('Tab');
    await expect(deny).toBeFocused();
    await waitForControlFocus(appWorker, card, 'actions');

    await expect(card).toHaveAttribute('data-state', 'expired', {timeout: 4000});
    await expect(card.locator('.neo-chat-part-interrupt-continue')).toContainText('Go on without it');

    await waitForTranscriptFocus(page, containerId);
    await page.keyboard.press('Enter');

    await expect(card).toHaveAttribute('data-state', 'expired');
    expect(await appWorker.evaluate(() => globalThis.__interruptFocusFixture.runs.length)).toBe(0);

    await card.locator('.neo-chat-part-interrupt-continue').click();
    await expect(card).toHaveAttribute('data-state', 'resolved');

    await waitForTranscriptFocus(page, containerId);

    await expect.poll(() => appWorker.evaluate(() => globalThis.__interruptFocusFixture.runs.length)).toBe(1);

    const resume = await appWorker.evaluate(() => globalThis.__interruptFocusFixture.runs[0].resume);
    expect(resume).toEqual([{
        interruptId: 'int-expiry',
        status     : 'cancelled'
    }]);
    expect(await textarea.inputValue()).toBe('unsent draft')
});

test('moving focus to the composer before expiry keeps focus, draft, and cursor in place', async ({page}) => {
    await openTestPage(page);

    const appWorker     = await getAppWorker(page);
    const [containerId] = await mountChat(page, appWorker, {
        records: [
            {
                id    : 'draft-u1',
                parts : [{id: 'draft-u1-p', text: 'Refund order A-104.', type: 'text'}],
                role  : 'user',
                status: 'complete'
            },
            {
                id      : 'draft-a1',
                parentId: 'draft-u1',
                parts   : [
                    {
                        args      : '{"order":"A-104"}',
                        id        : 'tc-draft',
                        name      : 'refund_order',
                        parsedArgs: {order: 'A-104'},
                        result    : '{"ok":true}',
                        status    : 'done',
                        type      : 'toolCall'
                    },
                    {
                        expiresInMs: 1800,
                        id         : 'int-draft-expiry',
                        message    : 'Issue the refund?',
                        reason     : 'tool_call',
                        resolution : null,
                        toolCallId : 'tc-draft',
                        type       : 'interrupt'
                    }
                ],
                role  : 'assistant',
                status: 'complete'
            }
        ]
    });

    createdIds.push(containerId);

    const container = page.locator(`#${containerId}`),
          card      = container.locator('.neo-chat-part-interrupt'),
          textarea  = container.locator('textarea.neo-textfield-input');

    await expect(card).toHaveAttribute('data-state', 'active');

    await textarea.click();
    await page.keyboard.type('hello world');
    await textarea.evaluate(element => element.setSelectionRange(5, 5));
    await expect(textarea).toBeFocused();

    const before = await readComposer(page, containerId);
    expect(before).toEqual({end: 5, focused: true, start: 5, value: 'hello world'});

    await expect(card).toHaveAttribute('data-state', 'expired', {timeout: 4000});
    await expect.poll(() => readComposer(page, containerId)).toEqual(before);

    await page.keyboard.type('X');
    expect(await readComposer(page, containerId)).toEqual({
        end    : 6,
        focused: true,
        start  : 6,
        value  : 'helloX world'
    });

    expect(await appWorker.evaluate(() => globalThis.__interruptFocusFixture.runs.length)).toBe(0)
});

test.describe('touch tap', () => {
    test.use({hasTouch: true});

    test('tapping Deny resolves without forcing composer focus', async ({page}) => {
        await openTestPage(page);

        const appWorker     = await getAppWorker(page);
        const [containerId] = await mountChat(page, appWorker, {
            records: [
                {
                    id    : 'tap-u1',
                    parts : [{id: 'tap-u1-p', text: 'Refund order A-104.', type: 'text'}],
                    role  : 'user',
                    status: 'complete'
                },
                {
                    id      : 'tap-a1',
                    parentId: 'tap-u1',
                    parts   : [
                        {
                            args      : '{"order":"A-104"}',
                            id        : 'tc-tap',
                            name      : 'refund_order',
                            parsedArgs: {order: 'A-104'},
                            result    : '{"ok":true}',
                            status    : 'done',
                            type      : 'toolCall'
                        },
                        {
                            id        : 'int-tap',
                            message   : 'Issue the refund?',
                            reason    : 'tool_call',
                            resolution: null,
                            toolCallId: 'tc-tap',
                            type      : 'interrupt'
                        }
                    ],
                    role  : 'assistant',
                    status: 'complete'
                }
            ],
            replyText: 'Tapped answer recorded.'
        });

        createdIds.push(containerId);

        const container = page.locator(`#${containerId}`),
              card      = container.locator('.neo-chat-part-interrupt'),
              deny      = card.locator('.neo-chat-part-interrupt-deny');

        await expect(deny).toBeVisible();
        await deny.tap();
        await expect(card).toHaveAttribute('data-state', 'resolved');
        await expect(container.locator('.neo-chat-part-text').last()).toContainText('Tapped answer recorded.');

        const composerFocused = await page.evaluate(() => Boolean(document.activeElement?.closest?.('.neo-chat-composer')));

        expect(composerFocused).toBe(false);
        expect(await appWorker.evaluate(() => globalThis.__interruptFocusFixture.runs.length)).toBe(1)
    })
});
