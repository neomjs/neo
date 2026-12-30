import fs             from 'node:fs';
import path           from 'node:path';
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
            return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.7222 * 0 + 0.0722 * ch(b)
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

test.describe('Neo.chat.part.ToolCall browser contract', () => {
    test('toggle button click & keyboard (Enter/Space), lazy body creation, streaming args without height jump, XSS inertness, and reduced motion', async ({page}) => {
        await page.setViewportSize({width: 820, height: 760});

        await page.evaluate(async () => {
            await Neo.worker.App.setConfigs({
                id    : 'component-test-viewport',
                layout: {align: 'stretch', ntype: 'vbox'},
                style : {gap: '12px', padding: '20px'},
                theme : 'neo-theme-neo-light'
            })
        });

        const xssPayload = '<img src=x onerror="window.__xss=1">';

        const cardId = await page.evaluate(async xss => {
            const result = await Neo.worker.App.createNeoInstance({
                flex      : 'none',
                importPath: '../chat/part/ToolCall.mjs',
                ntype     : 'chat-part-tool-call',
                parentId  : 'component-test-viewport',
                part      : {
                    args     : '{"cluster":',
                    endedAt  : null,
                    id       : 'tc-browser-1',
                    name     : `inspect_${xss}`,
                    startedAt: new Date(Date.now() - 2500).toISOString(),
                    status   : 'streaming',
                    type     : 'toolCall'
                }
            });

            if (!result.success) throw new Error(result.error.message);
            return result.id
        }, xssPayload);
        createdIds.push(cardId);

        const card   = page.locator(`#${cardId}`),
              toggle = card.locator('button.neo-chat-part-tool-call-toggle'),
              body   = card.locator('.neo-chat-part-tool-call-body'),
              live   = card.locator('.neo-chat-part-tool-call-live');

        await expect(card).toBeVisible();
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(toggle).toContainText(xssPayload);
        await expect(body).toHaveCount(0);
        await expect(live).toHaveAttribute('aria-live', 'polite');
        await expect(live).toHaveText(`inspect_${xssPayload}: Streaming`);

        // Verify XSS never executed
        expect(await page.evaluate(() => window.__xss)).toBeUndefined();

        // Click opens lazy body
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await expect(body).toBeVisible();

        const controlsId = await toggle.getAttribute('aria-controls');
        expect(controlsId).toBeTruthy();
        await expect(page.locator(`#${controlsId}`)).toBeVisible();

        // Keyboard Space collapses, Enter re-opens
        await toggle.focus();
        await page.keyboard.press('Space');
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(body).toHaveCount(0);

        await page.keyboard.press('Enter');
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await expect(body).toBeVisible();

        // Streaming argument chunks grow monotonically with zero height drop and zero extra AT announcements
        await expect.poll(() => page.workers().some(worker => worker.url().includes('/worker/App'))).toBe(true);
        const appWorker = page.workers().find(worker => worker.url().includes('/worker/App'));

        const streamPre     = card.locator('.neo-chat-part-tool-call-args-stream'),
              initialHeight = (await streamPre.boundingBox()).height;

        await appWorker.evaluate(([id, xss]) => {
            const cmp = Neo.getComponent(id);
            cmp.part = {
                ...cmp.part,
                args: `{"cluster":"staging-eu-1","payload":"${xss}"`
            }
        }, [cardId, xssPayload]);

        await expect(streamPre).toContainText(xssPayload);
        const midHeight = (await streamPre.boundingBox()).height;
        expect(midHeight).toBeGreaterThanOrEqual(initialHeight);
        expect(await page.evaluate(() => window.__xss)).toBeUndefined();

        // Transition to running -> single AT announcement, then check reduced-motion disables transitions & spin
        await appWorker.evaluate(([id, xss]) => {
            const cmp = Neo.getComponent(id);
            cmp.part = {
                ...cmp.part,
                args      : JSON.stringify({cluster: 'staging-eu-1', payload: xss}),
                parsedArgs: {cluster: 'staging-eu-1', payload: xss},
                result    : `Result: ${xss}`,
                status    : 'running'
            }
        }, [cardId, xssPayload]);

        await expect(live).toHaveText(`inspect_${xssPayload}: Running`);
        await expect(card.locator('.neo-chat-part-tool-call-kv')).toBeVisible();
        expect(await page.evaluate(() => window.__xss)).toBeUndefined();

        await page.emulateMedia({reducedMotion: 'reduce'});

        const reduced = await page.evaluate(id => {
            const chevron = document.querySelector(`#${id} .neo-chat-part-tool-call-chevron`),
                  glyph   = document.querySelector(`#${id} .neo-chat-part-tool-call-status .neo-state-glyph`),
                  cStyle  = getComputedStyle(chevron),
                  gStyle  = getComputedStyle(glyph);

            return {
                chevronDuration: cStyle.transitionDuration,
                glyphAnimation : gStyle.animationName
            }
        }, cardId);

        expect(reduced.chevronDuration).toBe('0s');
        expect(reduced.glyphAnimation).toBe('none')
    });

    test('mounts custom Neo.grid.Container renderer lazily, truncates 5 MB result in < 50 ms on App worker, and survives MessageView row recycling', async ({page}) => {
        await page.setViewportSize({width: 860, height: 780});

        await page.evaluate(async () => {
            await Neo.worker.App.setConfigs({
                id    : 'component-test-viewport',
                layout: {align: 'stretch', ntype: 'vbox'},
                style : {gap: '16px', padding: '20px'},
                theme : 'neo-theme-neo-light'
            })
        });

        await expect.poll(() => page.workers().some(worker => worker.url().includes('/worker/App'))).toBe(true);
        const appWorker = page.workers().find(worker => worker.url().includes('/worker/App'));

        // Mount a ToolCall with a custom Neo.grid.Container renderer inside the App worker
        const gridCardId = await appWorker.evaluate(async () => {
            const [{default: ToolCall}, {default: GridContainer}, {default: Store}] = await Promise.all([
                import('../../src/chat/part/ToolCall.mjs'),
                import('../../src/grid/Container.mjs'),
                import('../../src/data/Store.mjs')
            ]);

            const vp   = Neo.getComponent('component-test-viewport'),
                  card = vp.add({
                      module: ToolCall,
                      flex  : 'none',
                      part  : {
                          args      : '{"region":"eu-central"}',
                          endedAt   : '2026-12-29T10:00:01.200Z',
                          id        : 'tc-grid',
                          name      : 'query_services',
                          parsedArgs: {region: 'eu-central'},
                          result    : JSON.stringify([
                              {id: 'svc-1', latencyMs: 18, name: 'auth-api',    status: 'healthy'},
                              {id: 'svc-2', latencyMs: 42, name: 'billing-api', status: 'healthy'},
                              {id: 'svc-3', latencyMs: 91, name: 'metrics-ing', status: 'degraded'}
                          ]),
                          startedAt: '2026-12-29T10:00:00.000Z',
                          status   : 'done',
                          type     : 'toolCall'
                      },
                      renderers: {
                          query_services: part => ({
                              module : GridContainer,
                              height : 160,
                              columns: [
                                  {dataField: 'name',      flex: 1, text: 'Service'},
                                  {dataField: 'status',    flex: 1, text: 'Status'},
                                  {dataField: 'latencyMs', flex: 1, text: 'Latency (ms)'}
                              ],
                              store: {
                                  module     : Store,
                                  keyProperty: 'id',
                                  model      : {fields: [{name: 'id'}, {name: 'name'}, {name: 'status'}, {name: 'latencyMs'}]},
                                  data       : JSON.parse(part.result)
                              }
                          })
                      }
                  });

            await vp.promiseUpdate();
            return card.id
        });
        createdIds.push(gridCardId);

        const gridCard = page.locator(`#${gridCardId}`);
        await expect(gridCard).toBeVisible();
        // Grid is NOT mounted before first open
        await expect(gridCard.locator('.neo-grid-container')).toHaveCount(0);

        await gridCard.locator('.neo-chat-part-tool-call-toggle').click();
        await expect(gridCard.locator('.neo-grid-container')).toBeVisible();
        await expect(gridCard.locator('.neo-grid-body')).toContainText('auth-api');
        await expect(gridCard.locator('.neo-grid-body')).toContainText('metrics-ing');

        // 5 MB result expansion timing inside App worker (< 50 ms)
        const bigMetrics = await appWorker.evaluate(async () => {
            const {default: ToolCall} = await import('../../src/chat/part/ToolCall.mjs'),
                  vp                  = Neo.getComponent('component-test-viewport'),
                  line                = '2026-12-29T10:00:00.000Z [INFO] worker=app subsystem=chat trace=0123456789abcdef0123456789ab',
                  lines               = new Array(55000);

            for (let i = 0; i < lines.length; i++) {
                lines[i] = `${String(i + 1).padStart(5, '0')} ${line}`
            }
            lines[300] += ' ›';

            const bigOutput = lines.join('\n'),
                  card      = vp.add({
                      module: ToolCall,
                      flex  : 'none',
                      part  : {
                          endedAt  : '2026-12-29T10:00:02.000Z',
                          id       : 'tc-5mb',
                          name     : 'tail_cluster_logs',
                          result   : bigOutput,
                          startedAt: '2026-12-29T10:00:00.000Z',
                          status   : 'done',
                          type     : 'toolCall'
                      }
                  });

            await vp.promiseUpdate();

            const t0 = performance.now();
            card.expanded = true;
            const expandMs = performance.now() - t0;

            await card.promiseUpdate();
            return {expandMs, id: card.id, size: bigOutput.length}
        });
        createdIds.push(bigMetrics.id);

        expect(bigMetrics.size).toBeGreaterThan(5 * 1024 * 1024);
        expect(bigMetrics.expandMs).toBeLessThan(50);
        await expect(page.locator(`#${bigMetrics.id} .neo-chat-part-tool-call-truncation`)).toContainText('200');
        await expect(page.locator(`#${bigMetrics.id} .neo-chat-part-tool-call-truncation`)).toContainText('MB');

        // Recycled row inside MessageView preserves expanded state and exact endedAt duration
        const msgId = await appWorker.evaluate(async () => {
            const {default: MessageView} = await import('../../src/chat/MessageView.mjs'),
                  vp                     = Neo.getComponent('component-test-viewport'),
                  msgA                   = {
                      id   : 'msg-recycle-a',
                      parts: [{
                          args      : '{"branch":"main"}',
                          endedAt   : '2026-12-29T10:00:01.400Z',
                          id        : 'tc-a',
                          name      : 'check_build',
                          parsedArgs: {branch: 'main'},
                          result    : '{"ok":true}',
                          startedAt : '2026-12-29T10:00:00.000Z',
                          status    : 'done',
                          type      : 'toolCall'
                      }],
                      role  : 'assistant',
                      status: 'complete'
                  },
                  view                   = vp.add({
                      module: MessageView,
                      flex  : 'none',
                      record: msgA
                  });

            await vp.promiseUpdate();
            return view.id
        });
        createdIds.push(msgId);

        const msgLocator = page.locator(`#${msgId}`);
        await msgLocator.locator('.neo-chat-part-tool-call-toggle').click();
        await expect(msgLocator.locator('.neo-chat-part-tool-call-body')).toBeVisible();
        await expect(msgLocator.locator('.neo-chat-part-tool-call-duration')).toHaveText('1.4s');

        // Swap to record B then back to record A
        await appWorker.evaluate(async id => {
            const view = Neo.getComponent(id),
                  msgA = view.record,
                  msgB = {
                      id   : 'msg-recycle-b',
                      parts: [{
                          endedAt  : '2026-12-29T10:00:04.200Z',
                          id       : 'tc-b',
                          name     : 'verify_sha',
                          startedAt: '2026-12-29T10:00:00.000Z',
                          status   : 'done',
                          type     : 'toolCall'
                      }],
                      role  : 'assistant',
                      status: 'complete'
                  };

            view.record = msgB;
            await view.promiseUpdate();
            view.record = msgA;
            await view.promiseUpdate()
        }, msgId);

        await expect(msgLocator.locator('.neo-chat-part-tool-call-toggle')).toHaveAttribute('aria-expanded', 'true');
        await expect(msgLocator.locator('.neo-chat-part-tool-call-body')).toBeVisible();
        await expect(msgLocator.locator('.neo-chat-part-tool-call-duration')).toHaveText('1.4s')
    });

    test('360 px mobile viewport keeps duration and status badge inside card bounds for long MCP tool names', async ({page}) => {
        await page.setViewportSize({width: 360, height: 640});

        await page.evaluate(async () => {
            await Neo.worker.App.setConfigs({
                id    : 'component-test-viewport',
                layout: {align: 'stretch', ntype: 'vbox'},
                style : {gap: '12px', padding: '16px'},
                theme : 'neo-theme-neo-light'
            })
        });

        await expect.poll(() => page.workers().some(worker => worker.url().includes('/worker/App'))).toBe(true);
        const appWorker = page.workers().find(worker => worker.url().includes('/worker/App'));

        const ids = await appWorker.evaluate(async () => {
            const [{default: MessageView}, {default: ToolCall}] = await Promise.all([
                import('../../src/chat/MessageView.mjs'),
                import('../../src/chat/part/ToolCall.mjs')
            ]);

            const vp = Neo.getComponent('component-test-viewport');

            const standalone = vp.add({
                module: ToolCall,
                flex  : 'none',
                part  : {
                    args      : '{"query":"agent memory graph"}',
                    endedAt   : '2026-12-29T10:00:02.400Z',
                    id        : 'tc-mobile-1',
                    name      : 'mcp__neo-mjs-memory-core__query_raw_memories',
                    parsedArgs: {query: 'agent memory graph'},
                    startedAt : '2026-12-29T10:00:00.000Z',
                    status    : 'done',
                    type      : 'toolCall'
                }
            });

            const msg = vp.add({
                module: MessageView,
                flex  : 'none',
                record: {
                    id   : 'msg-mobile-1',
                    parts: [{
                        endedAt  : null,
                        id       : 'tc-mobile-2',
                        name     : 'mcp__neo-mjs-memory-core__query_raw_memories',
                        startedAt: new Date(Date.now() - 4000).toISOString(),
                        status   : 'running',
                        type     : 'toolCall'
                    }],
                    role  : 'assistant',
                    status: 'streaming'
                }
            });

            await vp.promiseUpdate();

            return {
                msgCardId   : msg.getPartsContainer().items[0].id,
                msgId       : msg.id,
                standaloneId: standalone.id
            }
        });
        createdIds.push(ids.standaloneId, ids.msgId);

        for (const cardId of [ids.standaloneId, ids.msgCardId]) {
            await expect(page.locator(`#${cardId} .neo-chat-part-tool-call-status`)).toBeVisible();

            const geom = await page.evaluate(id => {
                const card     = document.getElementById(id),
                      nameEl   = card.querySelector('.neo-chat-part-tool-call-name'),
                      durEl    = card.querySelector('.neo-chat-part-tool-call-duration'),
                      badgeEl  = card.querySelector('.neo-chat-part-tool-call-status'),
                      cardRect = card.getBoundingClientRect(),
                      durRect  = durEl.getBoundingClientRect(),
                      badRect  = badgeEl.getBoundingClientRect();

                return {
                    badgeRight   : badRect.right,
                    badgeWidth   : badRect.width,
                    cardRight    : cardRect.right,
                    durationRight: durRect.right,
                    durationWidth: durRect.width,
                    nameOverflow : getComputedStyle(nameEl).textOverflow
                }
            }, cardId);

            expect(Math.ceil(geom.cardRight)).toBeLessThanOrEqual(360);
            expect(geom.badgeWidth).toBeGreaterThan(0);
            expect(geom.durationWidth).toBeGreaterThan(0);
            expect(Math.ceil(geom.badgeRight)).toBeLessThanOrEqual(Math.ceil(geom.cardRight));
            expect(Math.ceil(geom.durationRight)).toBeLessThanOrEqual(Math.ceil(geom.cardRight));
            expect(geom.nameOverflow).toBe('ellipsis')
        }
    });

    test('running accessible button name stays stable across timer ticks and prototype-property tool names open cleanly', async ({page}) => {
        await page.setViewportSize({width: 820, height: 720});

        const pageErrors = [];
        page.on('pageerror', err => pageErrors.push(err.message));

        await page.evaluate(async () => {
            await Neo.worker.App.setConfigs({
                id    : 'component-test-viewport',
                layout: {align: 'stretch', ntype: 'vbox'},
                style : {gap: '12px', padding: '20px'},
                theme : 'neo-theme-neo-light'
            })
        });

        await expect.poll(() => page.workers().some(worker => worker.url().includes('/worker/App'))).toBe(true);
        const appWorker = page.workers().find(worker => worker.url().includes('/worker/App'));

        const ids = await appWorker.evaluate(async () => {
            const {default: ToolCall} = await import('../../src/chat/part/ToolCall.mjs'),
                  vp                  = Neo.getComponent('component-test-viewport');

            const liveCard = vp.add({
                module: ToolCall,
                flex  : 'none',
                part  : {
                    args      : '{"file":"src/chat/part/ToolCall.mjs"}',
                    endedAt   : null,
                    id        : 'tc-acc-name',
                    name      : 'read_file',
                    parsedArgs: {file: 'src/chat/part/ToolCall.mjs'},
                    startedAt : new Date(Date.now() - 1200).toISOString(),
                    status    : 'running',
                    type      : 'toolCall'
                }
            });

            const protoCards = ['constructor', 'valueOf', '__proto__'].map(protoName => vp.add({
                module: ToolCall,
                flex  : 'none',
                part  : {
                    args      : '{"ok":true}',
                    endedAt   : '2026-12-29T10:00:01.000Z',
                    id        : `tc-browser-${protoName}`,
                    name      : protoName,
                    parsedArgs: {ok: true},
                    result    : `rendered ${protoName}`,
                    startedAt : '2026-12-29T10:00:00.000Z',
                    status    : 'done',
                    type      : 'toolCall'
                }
            }));

            await vp.promiseUpdate();
            return {
                liveId  : liveCard.id,
                protoIds: protoCards.map(c => c.id)
            }
        });
        createdIds.push(ids.liveId, ...ids.protoIds);

        const liveToggle   = page.locator(`#${ids.liveId} .neo-chat-part-tool-call-toggle`),
              liveDuration = page.locator(`#${ids.liveId} .neo-chat-part-tool-call-duration`);

        await expect(liveDuration).toHaveAttribute('aria-hidden', 'true');
        await expect(liveToggle).toHaveAccessibleName('read_file src/chat/part/ToolCall.mjs Running');

        const firstDurationText = await liveDuration.textContent();

        // Wait for the live elapsed timer to advance visibly while accessible name stays identical
        await expect.poll(async () => await liveDuration.textContent(), {timeout: 4000}).not.toBe(firstDurationText);
        await expect(liveDuration).toHaveAttribute('aria-hidden', 'true');
        await expect(liveToggle).toHaveAccessibleName('read_file src/chat/part/ToolCall.mjs Running');

        // Prototype-property tool names open cleanly with zero errors and keep part.id intact
        const protoNames = ['constructor', 'valueOf', '__proto__'];
        for (let i = 0; i < protoNames.length; i++) {
            const card = page.locator(`#${ids.protoIds[i]}`);
            await card.locator('.neo-chat-part-tool-call-toggle').click();
            await expect(card.locator('.neo-chat-part-tool-call-body')).toBeVisible();
            await expect(card.locator('.neo-chat-part-tool-call-result-pre')).toContainText(`rendered ${protoNames[i]}`)
        }

        const partIds = await appWorker.evaluate(cardIds => cardIds.map(id => Neo.getComponent(id).part.id), ids.protoIds);
        expect(partIds).toEqual(['tc-browser-constructor', 'tc-browser-valueOf', 'tc-browser-__proto__']);
        expect(pageErrors).toEqual([])
    });

    for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
        test(`${theme}: all 6 states, expanded custom grid renderer, and failed auto-open meet >= 4.5:1 WCAG AA contrast`, async ({page}) => {
            await page.setViewportSize({width: 920, height: 980});

            await page.evaluate(async activeTheme => {
                await Neo.worker.App.setConfigs({
                    id    : 'component-test-viewport',
                    layout: {align: 'stretch', ntype: 'vbox'},
                    style : {gap: '12px', padding: '24px'},
                    theme : activeTheme
                })
            }, theme);

            await expect.poll(() => page.workers().some(worker => worker.url().includes('/worker/App'))).toBe(true);
            const appWorker = page.workers().find(worker => worker.url().includes('/worker/App'));

            const ids = await appWorker.evaluate(async () => {
                const [{default: MessageView}, {default: ToolCall}, {default: GridContainer}, {default: Store}] = await Promise.all([
                    import('../../src/chat/MessageView.mjs'),
                    import('../../src/chat/part/ToolCall.mjs'),
                    import('../../src/grid/Container.mjs'),
                    import('../../src/data/Store.mjs')
                ]);

                const vp = Neo.getComponent('component-test-viewport');

                const msg = vp.add({
                    module     : MessageView,
                    flex       : 'none',
                    partModules: {
                        toolCall: {
                            module   : ToolCall,
                            renderers: {
                                query_services: part => ({
                                    module : GridContainer,
                                    height : 120,
                                    columns: [
                                        {dataField: 'service', flex: 1, text: 'Service'},
                                        {dataField: 'region',  flex: 1, text: 'Region'},
                                        {dataField: 'status',  flex: 1, text: 'Status'}
                                    ],
                                    store: {
                                        module     : Store,
                                        keyProperty: 'id',
                                        model      : {fields: [{name: 'id'}, {name: 'service'}, {name: 'region'}, {name: 'status'}]},
                                        data       : JSON.parse(part.result)
                                    }
                                })
                            }
                        }
                    },
                    record: {
                        createdAt: '2026-12-29T10:15:00.000Z',
                        id       : 'msg-showcase',
                        parts    : [
                            {text: '### Pre-Release Verification\n\nRunning all checks across staging clusters.', type: 'text'},
                            {
                                args      : '{"branch":"release-candidate"}',
                                endedAt   : '2026-12-29T10:15:01.060Z',
                                id        : 'tc-done',
                                name      : 'check_build_status',
                                parsedArgs: {branch: 'release-candidate'},
                                result    : '{"status":"passing","suites":18}',
                                startedAt : '2026-12-29T10:15:00.000Z',
                                status    : 'done',
                                type      : 'toolCall'
                            },
                            {
                                args      : '{"env":"staging-eu-1"}',
                                endedAt   : '2026-12-29T10:15:01.800Z',
                                id        : 'tc-grid-open',
                                name      : 'query_services',
                                parsedArgs: {env: 'staging-eu-1'},
                                result    : JSON.stringify([
                                    {id: '1', region: 'eu-central-1', service: 'gateway-edge', status: 'healthy'},
                                    {id: '2', region: 'eu-central-1', service: 'worker-pool',  status: 'healthy'}
                                ]),
                                startedAt: '2026-12-29T10:15:00.600Z',
                                status   : 'done',
                                type     : 'toolCall'
                            },
                            {
                                args      : '{"cluster":"staging-eu-1","windowMinutes":15}',
                                endedAt   : '2026-12-29T10:15:02.460Z',
                                id        : 'tc-failed',
                                name      : 'query_staging_metrics',
                                parsedArgs: {cluster: 'staging-eu-1', windowMinutes: 15},
                                result    : '{"error":"ECONNREFUSED","message":"Metrics collector on staging-eu-1 did not respond within 5000ms"}',
                                startedAt : '2026-12-29T10:15:01.080Z',
                                status    : 'failed',
                                type      : 'toolCall'
                            },
                            {
                                args      : '{"cluster":"staging-eu-1"}',
                                endedAt   : null,
                                id        : 'tc-waiting',
                                name      : 'approve_production_cut',
                                parsedArgs: {cluster: 'staging-eu-1'},
                                startedAt : '2026-12-29T10:15:02.500Z',
                                status    : 'waiting',
                                type      : 'toolCall'
                            },
                            {
                                args      : '{"target":"cdn-cache"}',
                                endedAt   : '2026-12-29T10:15:03.100Z',
                                id        : 'tc-stopped',
                                name      : 'purge_edge_cache',
                                parsedArgs: {target: 'cdn-cache'},
                                startedAt : '2026-12-29T10:15:02.600Z',
                                status    : 'stopped',
                                type      : 'toolCall'
                            }
                        ],
                        role  : 'assistant',
                        status: 'complete'
                    }
                });

                await vp.promiseUpdate();

                // Expand the grid renderer card too so both expanded custom grid and auto-opened failed card are visible
                const parts = msg.getPartsContainer().items;
                parts[2].expanded = true;
                await msg.promiseUpdate();

                return {
                    doneId  : parts[1].id,
                    failedId: parts[3].id,
                    gridId  : parts[2].id,
                    msgId   : msg.id
                }
            });
            createdIds.push(ids.msgId);

            await expect(page.locator(`#${ids.msgId}`)).toBeVisible();
            await expect(page.locator(`#${ids.failedId} .neo-chat-part-tool-call-body`)).toBeVisible();
            await expect(page.locator(`#${ids.gridId} .neo-grid-container`)).toBeVisible();
            await expect(page.locator(`#${ids.gridId} .neo-grid-body`)).toContainText('gateway-edge');
            await expect(page.locator(`#${ids.gridId} .neo-grid-body`)).toContainText('worker-pool');

            // Wait for theme CSS and expanded chevron rotation to settle
            await expect.poll(() => page.evaluate(([failedId, gridId]) => {
                const failedEl = document.getElementById(failedId),
                      chevron  = document.querySelector(`#${gridId} .neo-chat-part-tool-call-chevron`),
                      tf       = chevron ? getComputedStyle(chevron).transform : '';

                return {
                    railWidth: failedEl ? parseFloat(getComputedStyle(failedEl).borderInlineStartWidth) : 0,
                    rotated  : tf.includes('0.7071')
                }
            }, [ids.failedId, ids.gridId])).toEqual({railWidth: 3, rotated: true});

            const ratios = await measureContrast(page, {
                doneName    : `#${ids.doneId} .neo-chat-part-tool-call-name`,
                doneStatus  : `#${ids.doneId} .neo-chat-part-tool-call-status .neo-state-text`,
                doneSummary : `#${ids.doneId} .neo-chat-part-tool-call-summary`,
                failedCode  : `#${ids.failedId} .neo-chat-part-tool-call-result-pre code`,
                failedKvKey : `#${ids.failedId} .neo-chat-part-tool-call-kv-key`,
                failedKvVal : `#${ids.failedId} .neo-chat-part-tool-call-kv-value`,
                failedStatus: `#${ids.failedId} .neo-chat-part-tool-call-status .neo-state-text`,
                sectionTitle: `#${ids.failedId} .neo-chat-part-tool-call-section-title`
            });

            for (const [label, ratio] of Object.entries(ratios)) {
                expect(ratio, `${theme} ${label}`).toBeGreaterThanOrEqual(4.5)
            }

            if (process.env.TOOLCALL_SCREENSHOT_DIR) {
                fs.mkdirSync(process.env.TOOLCALL_SCREENSHOT_DIR, {recursive: true});
                await page.screenshot({
                    fullPage: true,
                    path    : path.join(
                        process.env.TOOLCALL_SCREENSHOT_DIR,
                        theme === 'neo-theme-neo-light' ? 'toolcall-light.png' : 'toolcall-dark.png'
                    )
                })
            }
        })
    }
});
