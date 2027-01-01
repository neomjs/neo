import http           from 'node:http';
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

/**
 * Reads a request body before the loopback server answers.
 * @param {http.IncomingMessage} req Node HTTP request
 * @returns {Promise<String>} UTF-8 request body
 */
function readRequestBody(req) {
    return new Promise((resolve, reject) => {
        let chunks = [];
        req.on('data', chunk => chunks.push(chunk));
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        req.on('error', reject)
    })
}

/**
 * Formats events as SSE frames.
 * @param {Object[]} events Events to serialize
 * @param {Boolean} [includeDone=false] Whether to append the OpenAI done sentinel
 * @returns {String} SSE payload
 */
function toSse(events, includeDone=false) {
    let lines = events.map(event => `data: ${JSON.stringify(event)}\n\n`);
    if (includeDone) lines.push('data: [DONE]\n\n');
    return lines.join('')
}

/**
 * Answers a retry with a minimal successful stream for the selected real adapter.
 * @param {String} adapterName Adapter class name
 * @param {http.ServerResponse} res Node HTTP response
 * @param {Object} body Parsed request body
 * @returns {void}
 */
function answerRefusalRetry(adapterName, res, body) {
    res.writeHead(200, {'Content-Type': 'text/event-stream'});

    if (adapterName === 'AgUi') {
        let messageId = `message-${body.runId}`;
        res.end(toSse([
            {runId: body.runId, threadId: body.threadId, type: 'RUN_STARTED'},
            {messageId, role: 'assistant', type: 'TEXT_MESSAGE_START'},
            {delta: 'Recovered answer.', messageId, type: 'TEXT_MESSAGE_CONTENT'},
            {messageId, type: 'TEXT_MESSAGE_END'},
            {runId: body.runId, threadId: body.threadId, type: 'RUN_FINISHED'}
        ]));
        return
    }

    let id = `cmpl-${body.runId}`;
    res.end(toSse([{
        id,
        choices: [{index: 0, delta: {content: 'Recovered answer.'}, finish_reason: 'stop'}]
    }], true))
}

/**
 * Starts a CORS-enabled loopback server which refuses the first POST and answers the retry.
 * @param {String} adapterName Adapter class name
 * @param {Object} refusal Refusal response configuration
 * @param {Object[]} requests Parsed POST bodies
 * @returns {Promise<{close: Function, url: String}>} Server cleanup and endpoint
 */
async function startRefusalServer(adapterName, refusal, requests) {
    const server = http.createServer(async (req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] || 'content-type, authorization');
        res.setHeader('Access-Control-Allow-Private-Network', 'true');
        res.setHeader('Cache-Control', 'no-store');

        if (req.method === 'OPTIONS') {
            res.writeHead(204);
            res.end();
            return
        }

        try {
            const body = JSON.parse(await readRequestBody(req));
            requests.push(body);

            if (requests.length === 1) {
                res.writeHead(404, {'Content-Type': refusal.contentType});
                res.end(refusal.body);
                return
            }

            answerRefusalRetry(adapterName, res, body)
        } catch {
            res.writeHead(500, {'Content-Type': 'text/plain'});
            res.end('Internal test server error')
        }
    });

    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
            server.off('error', reject);
            resolve()
        })
    });

    return {
        close: async () => {
            server.closeAllConnections();
            await new Promise(resolve => server.close(resolve))
        },
        url: `http://127.0.0.1:${server.address().port}/chat`
    }
}

test('refusal server returns a generic 500 without error details for malformed JSON', async () => {
    const requests = [],
          server   = await startRefusalServer('AgUi', {body: 'unused', contentType: 'text/plain'}, requests);

    try {
        const response = await fetch(server.url, {body: '{', method: 'POST'}),
              text     = await response.text();

        expect(response.status).toBe(500);
        expect(text).toBe('Internal test server error');
        expect(text).not.toContain('SyntaxError');
        expect(text).not.toContain('Container.spec.mjs');
        expect(requests).toHaveLength(0)
    } finally {
        await server.close()
    }
});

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

    for (const width of [390, 1600]) {
        test(`typing leaves a conversation at its end, ${width} px wide`, async ({page}) => {
            await page.setViewportSize({height: 900, width});
            await page.goto('test/playwright/component/apps/empty-viewport/index.html');
            await page.waitForSelector('#component-test-viewport', {state: 'attached'});

            const appWorker = await getAppWorker(page);

            const id = await appWorker.evaluate(async () => {
                const [{default: ChatContainer}, {default: Session}] = await Promise.all([
                    import('../chat/Container.mjs'),
                    import('../chat/Session.mjs')
                ]);

                const session = Neo.create(Session, {agent: {run: () => Promise.resolve()}});

                session.store.add(Array.from({length: 24}, (_, i) => ({
                    id    : `msg-${i}`,
                    parts : [{id: `msg-${i}-p0`, text: `Message ${i}, two lines.\nThis is the second one.`, type: 'text'}],
                    role  : i % 2 ? 'assistant' : 'user',
                    status: 'complete'
                })));

                return Neo.getComponent('component-test-viewport').add({flex: 1, module: ChatContainer, session}).id
            });

            createdIds.push(id);

            const list       = page.locator(`#${id} .neo-chat-message-rows`),
                  textarea   = page.locator(`#${id} textarea.neo-textfield-input`),
                  fromTheEnd = () => list.evaluate(node => Math.round(node.scrollHeight - node.clientHeight - node.scrollTop));

            await expect.poll(() => list.evaluate(node => node.scrollTop)).toBeGreaterThan(200);
            await expect.poll(fromTheEnd).toBe(0);

            await textarea.click();
            await page.keyboard.type('Show me the orders');
            await expect.poll(() => appWorker.evaluate(targetId => Neo.getComponent(targetId).getComposer().getText(), id)).toBe('Show me the orders');

            expect(await fromTheEnd()).toBe(0);
            expect(await appWorker.evaluate(targetId => Neo.getComponent(targetId).getList().getList().followEnd, id)).toBe(true);
            await expect(page.locator(`#${id} .neo-chat-jump-to-latest`)).toBeHidden()
        })
    }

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

    for (const adapterName of ['AgUi', 'OpenAiCompatible']) {
        for (const refusal of [{
            body       : 'Model missing. Choose another.',
            contentType: 'text/plain',
            name       : 'plain-text'
        }, {
            body       : JSON.stringify({error: {message: 'Model missing. Choose another.'}}),
            contentType: 'application/json',
            name       : 'JSON'
        }]) {
            test(`real ${adapterName} ${refusal.name} refusal renders detail and Try again retries once`, async ({page}) => {
                let appWorker,
                    requests = [],
                    server   = await startRefusalServer(adapterName, refusal, requests);

                try {
                    await page.goto('test/playwright/component/apps/empty-viewport/index.html');
                    await page.waitForSelector('#component-test-viewport', {state: 'attached'});
                    appWorker = await getAppWorker(page);

                    const id = await appWorker.evaluate(async ({adapterName, url}) => {
                        const [{default: ChatContainer}, {default: Session}, {default: AgUi}, {default: OpenAiCompatible}] = await Promise.all([
                            import('../chat/Container.mjs'),
                            import('../chat/Session.mjs'),
                            import('../chat/agent/AgUi.mjs'),
                            import('../chat/agent/OpenAiCompatible.mjs')
                        ]);

                        const Adapter = adapterName === 'AgUi' ? AgUi : OpenAiCompatible,
                              agent   = Neo.create(Adapter, {url}),
                              session = Neo.create(Session, {agent});

                        globalThis.__refusalBrowser = {agent, session};

                        const vp  = Neo.getComponent('component-test-viewport'),
                              cmp = vp.add({flex: 1, module: ChatContainer, session});

                        return cmp.id
                    }, {adapterName, url: server.url});

                    createdIds.push(id);

                    const container   = page.locator(`#${id}`),
                          textarea    = page.locator(`#${id} textarea.neo-textfield-input`),
                          errorBanner = page.locator(`#${id} .neo-chat-container-error`),
                          description = errorBanner.locator('.neo-empty-state-description');

                    await textarea.click();
                    await page.keyboard.type('Question');
                    await page.keyboard.press('Enter');

                    await expect(container).toHaveAttribute('data-state', 'failed');
                    await expect(errorBanner).toBeVisible();
                    await expect(description).toContainText('HTTP 404');
                    await expect(description).toContainText('Model missing');
                    await expect(description).not.toContainText('HTTP error!');
                    if (refusal.contentType === 'application/json') {
                        await expect(description).not.toContainText('{"error"')
                    }

                    await textarea.click();
                    await page.keyboard.type('Keep this draft');
                    await expect(textarea).toHaveValue('Keep this draft');

                    const retry = errorBanner.locator('.neo-empty-state-action');
                    await expect(retry).toContainText('Try again');
                    await retry.click();

                    await expect(container).toHaveAttribute('data-state', 'idle');
                    await expect(container.locator('.neo-chat-message-view').last()).toContainText('Recovered answer.');
                    await expect(textarea).toHaveValue('Keep this draft');
                    await expect(textarea).toBeFocused();
                    await expect(errorBanner).toBeHidden();

                    expect(requests).toHaveLength(2);
                    expect(requests[1].messages).toHaveLength(1);
                    expect(requests[1].messages[0]).toMatchObject({content: 'Question', role: 'user'});
                    expect(await appWorker.evaluate(targetId => Neo.getComponent(targetId).getErrorState().hidden, id)).toBe(true)
                } finally {
                    if (appWorker) {
                        await appWorker.evaluate(() => {
                            const fixture = globalThis.__refusalBrowser;
                            if (fixture) {
                                if (!fixture.session.isDestroyed) fixture.session.destroy();
                                if (!fixture.agent.isDestroyed) fixture.agent.destroy()
                            }
                            delete globalThis.__refusalBrowser
                        })
                    }
                    await server.close()
                }
            });
        }
    }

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

    test('a reasoning row re-keyed by the first text batch grows visibly while running, and a staged approval prompt stays reachable', async ({page}) => {
        await page.goto('test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});

        const appWorker = await getAppWorker(page);

        const id = await appWorker.evaluate(async () => {
            const [{default: ChatContainer}, {default: Session}] = await Promise.all([
                import('../chat/Container.mjs'),
                import('../chat/Session.mjs')
            ]);

            globalThis.__stagedRuns = [];

            const session = Neo.create(Session, {
                agent: {
                    run(input, {onEvents, signal}) {
                        return new Promise(resolve => {
                            globalThis.__stagedRuns.push({input, onEvents, resolve})
                        })
                    }
                }
            });
            globalThis.__stagedSession = session;

            const vp  = Neo.getComponent('component-test-viewport'),
                  cmp = vp.add({flex: 1, module: ChatContainer, session});

            return cmp.id
        });
        createdIds.push(id);

        const containerEl   = page.locator(`#${id}`),
              textarea      = page.locator(`#${id} textarea.neo-textfield-input`),
              assistantRows = page.locator(`#${id} .neo-chat-message-view.neo-chat-role-assistant`);
        await expect(containerEl).toBeVisible();
        await textarea.click();
        await page.keyboard.type('How do Neo.mjs workers keep the main thread free?');
        await page.keyboard.press('Enter');
        await expect.poll(() => appWorker.evaluate(() => globalThis.__stagedRuns.length)).toBe(1);

        // Batch 1: reasoning delta only. Its synthetic carrier id is on screen before any answer text arrives.
        await appWorker.evaluate(() => {
            const run = globalThis.__stagedRuns[0];
            run.onEvents([
                {runId: run.input.runId, threadId: globalThis.__stagedSession.threadId, type: 'RUN_STARTED'},
                {messageId: 'reason-long-1', type: 'REASONING_START'},
                {messageId: 'reason-long-1', role: 'reasoning', type: 'REASONING_MESSAGE_START'},
                {delta: 'Outline batch coalescing.', messageId: 'reason-long-1', type: 'REASONING_MESSAGE_CONTENT'}
            ])
        });
        await expect(containerEl).toHaveAttribute('data-state', 'running');
        await expect(assistantRows).toHaveCount(1);
        await expect(assistantRows.first()).toContainText('Outline batch coalescing.');

        // Batch 2: text starts under the final id, adopting the reasoning carrier record
        await appWorker.evaluate(() => {
            const run = globalThis.__stagedRuns[0];
            run.onEvents([
                {messageId: 'msg-long-1', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                {delta: 'Coalescing streaming deltas ', messageId: 'msg-long-1', type: 'TEXT_MESSAGE_CONTENT'}
            ])
        });
        await expect(containerEl).toHaveAttribute('data-state', 'running');
        await expect(assistantRows).toHaveCount(1);
        await expect(assistantRows.first()).toContainText('Coalescing streaming deltas');

        // The mounted slot, its DOM id, and its measured geometry all follow the record to its final id
        const rekeyed = await appWorker.evaluate(() => {
            const rows = Neo.manager.Component.findFirst({ntype: 'chat-container'}).getList().getList();
            return {
                finalSlot: rows.recordSlotMap.get('msg-long-1') ?? null,
                oldInMap : rows.recordSlotMap.has('reason-long-1'),
                hasHeight: rows.geometry.hasHeight('msg-long-1'),
                oldHeight: rows.geometry.hasHeight('reason-long-1')
            };
        });

        expect(rekeyed.finalSlot).not.toBeNull();
        expect(rekeyed.oldInMap).toBe(false);
        expect(rekeyed.hasHeight).toBe(true);
        expect(rekeyed.oldHeight).toBe(false);

        await expect(page.locator(`#${id} li.neo-chat-message-row[data-record-id="msg-long-1"]`)).toHaveCount(1);
        await expect(page.locator(`#${id} li.neo-chat-message-row[data-record-id="reason-long-1"]`)).toHaveCount(0);

        // Batch 3: a second partial answer grows in the same visible article before finish
        await appWorker.evaluate(() => {
            const run = globalThis.__stagedRuns[0];
            run.onEvents([
                {delta: 'avoids redundant layout work.', messageId: 'msg-long-1', type: 'TEXT_MESSAGE_CONTENT'}
            ])
        });
        await expect.poll(() => page.evaluate(sel => document.querySelector(sel)?.innerText ?? '', `#${id} .neo-chat-message-view.neo-chat-role-assistant`))
            .toContain('Coalescing streaming deltas avoids redundant layout work.');
        await expect(containerEl).toHaveAttribute('data-state', 'running');
        await appWorker.evaluate(() => {
            const run = globalThis.__stagedRuns[0];
            run.onEvents([
                {messageId: 'msg-long-1', type: 'TEXT_MESSAGE_END'},
                {runId: run.input.runId, threadId: globalThis.__stagedSession.threadId, type: 'RUN_FINISHED'}
            ]);
            run.resolve()
        });
        await expect(containerEl).toHaveAttribute('data-state', 'idle');
        await expect(assistantRows).toHaveCount(1);
        await expect(assistantRows.first()).toContainText('Coalescing streaming deltas avoids redundant layout work.');

        // Second turn: approval recording delivered in stages, no resize, scroll or new message before clicking
        await textarea.click();
        await page.keyboard.type('Apply the migration');
        await page.keyboard.press('Enter');
        await expect.poll(() => appWorker.evaluate(() => globalThis.__stagedRuns.length)).toBe(2);
        await appWorker.evaluate(() => {
            const run = globalThis.__stagedRuns[1];
            run.onEvents([
                {runId: run.input.runId, threadId: globalThis.__stagedSession.threadId, type: 'RUN_STARTED'},
                {messageId: 'reason-approval-1', type: 'REASONING_START'},
                {messageId: 'reason-approval-1', role: 'reasoning', type: 'REASONING_MESSAGE_START'},
                {delta: 'Applying a cluster migration changes live staging state.', messageId: 'reason-approval-1', type: 'REASONING_MESSAGE_CONTENT'},
                {messageId: 'reason-approval-1', type: 'REASONING_MESSAGE_END'},
                {messageId: 'reason-approval-1', type: 'REASONING_END'}
            ])
        });
        await appWorker.evaluate(() => {
            const run = globalThis.__stagedRuns[1];
            run.onEvents([
                {messageId: 'msg-approval-1', role: 'assistant', type: 'TEXT_MESSAGE_START'},
                {delta: 'I have prepared migration `2026.05.1` for cluster `staging-eu-1`. ', messageId: 'msg-approval-1', type: 'TEXT_MESSAGE_CONTENT'},
                {delta: 'Please approve execution before I apply the schema change.', messageId: 'msg-approval-1', type: 'TEXT_MESSAGE_CONTENT'},
                {messageId: 'msg-approval-1', type: 'TEXT_MESSAGE_END'},
                {toolCallId: 'tc-apply-migration', toolCallName: 'apply_migration', parentMessageId: 'msg-approval-1', type: 'TOOL_CALL_START'},
                {delta: '{"cluster":"staging-eu-1","version":"2026.05.1","dryRun":false}', toolCallId: 'tc-apply-migration', type: 'TOOL_CALL_ARGS'},
                {toolCallId: 'tc-apply-migration', type: 'TOOL_CALL_END'}
            ])
        });
        await appWorker.evaluate(() => {
            const run = globalThis.__stagedRuns[1];
            run.onEvents([
                {type: 'STATE_DELTA', delta: [{op: 'replace', path: '/phase', value: 'awaiting_approval'}]},
                {
                    type   : 'RUN_FINISHED',
                    outcome: {
                        type      : 'interrupt',
                        interrupts: [{
                            id            : 'int-approve-migration',
                            reason        : 'approval_required',
                            message       : 'Apply migration 2026.05.1 to staging-eu-1?',
                            toolCallId    : 'tc-apply-migration',
                            responseSchema: {type: 'object', properties: {approved: {type: 'boolean'}}, required: ['approved']},
                            metadata      : {risk: 'medium'}
                        }]
                    },
                    metadata: {finishReason: 'interrupt'}
                }
            ]);
            run.resolve()
        });
        await expect(containerEl).toHaveAttribute('data-state', 'waiting');

        const card = page.locator(`#${id} .neo-chat-part-interrupt`);
        await expect(card).toBeVisible();
        await expect(card).toHaveAttribute('data-state', 'active');
        await expect(card).toContainText('Apply migration 2026.05.1 to staging-eu-1?');
        await expect(card.locator('.neo-chat-part-interrupt-cancel')).toBeEnabled();
        await expect(card.locator('.neo-chat-part-interrupt-submit')).toBeEnabled();

        // Answering resumes exactly once, without any resize, scroll, or new message first
        await card.locator('.neo-checkbox-label').click();
        await card.locator('.neo-chat-part-interrupt-submit').click();
        await expect(card).toHaveAttribute('data-state', 'resolved');
        await expect.poll(() => appWorker.evaluate(() => globalThis.__stagedRuns.length)).toBe(3);

        const resume = await appWorker.evaluate(() => globalThis.__stagedRuns[2].input.resume);
        expect(resume).toEqual([{interruptId: 'int-approve-migration', payload: {approved: true}, status: 'resolved'}]);
        await appWorker.evaluate(() => {
            const run = globalThis.__stagedRuns[2];
            run.onEvents([{runId: run.input.runId, threadId: globalThis.__stagedSession.threadId, type: 'RUN_FINISHED'}]);
            run.resolve()
        });
        await expect(containerEl).toHaveAttribute('data-state', 'idle');
        await appWorker.evaluate(() => {
            globalThis.__stagedSession?.destroy();
            delete globalThis.__stagedSession;
            delete globalThis.__stagedRuns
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
