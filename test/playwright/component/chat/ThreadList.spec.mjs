import {test, expect} from '@playwright/test';

const LIST_ID = 'chat-thread-list-comp';

let createdIds = [];

test.beforeEach(async ({page}) => {
    createdIds = [];
    await page.goto('test/playwright/component/apps/empty-viewport/index.html');
    await page.waitForSelector('#component-test-viewport', {state: 'attached'})
});

test.afterEach(async ({page}) => {
    for (const id of createdIds.reverse()) {
        await page.evaluate(targetId => Neo.worker.App.destroyNeoInstance(targetId), id).catch(() => {})
    }
});

/**
 * Computes WCAG contrast ratios on rendered light/dark DOM elements.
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
            return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.722 * 0 + 0.0722 * ch(b)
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
 * Helper to mount a Neo.chat.ThreadList in the component viewport.
 * @param {import('@playwright/test').Page} page
 * @param {Object} [options]
 * @returns {Promise<{appWorker: import('@playwright/test').Worker, id: String}>}
 */
async function mountThreadList(page, {data, height=384, id=LIST_ID, theme='neo-theme-neo-light', width=340}={}) {
    await page.evaluate(async activeTheme => {
        await Neo.worker.App.setConfigs({
            id    : 'component-test-viewport',
            layout: {align: 'start', ntype: 'vbox'},
            style : {padding: '16px'},
            theme : activeTheme
        })
    }, theme);

    const createdId = await page.evaluate(async cfg => {
        const result = await Neo.worker.App.createNeoInstance({
            flex      : 'none',
            height    : cfg.height,
            id        : cfg.id,
            importPath: '../chat/ThreadList.mjs',
            ntype     : 'chat-thread-list',
            parentId  : 'component-test-viewport',
            store     : {data: cfg.data},
            width     : cfg.width
        });

        if (!result.success) throw new Error(result.error.message);
        return result.id
    }, {data, height, id, width});

    createdIds.push(createdId);

    await page.waitForSelector(`#${createdId} .neo-chat-thread-row`);
    await expect.poll(() => page.workers().some(worker => worker.url().includes('/worker/App'))).toBe(true);

    return {
        appWorker: page.workers().find(worker => worker.url().includes('/worker/App')),
        id       : createdId
    }
}

test.describe('Neo.chat.ThreadList browser contract', () => {
    test('AC-1: selection and DOM focus stay on the active thread when another thread becomes waiting and jumps to the top', async ({page}) => {
        const now  = Date.parse('2026-12-29T12:05:00Z'),
              data = [
                  {id: 'th-1', status: 'running', title: 'Alpha build',    updatedAt: now - 60_000},
                  {id: 'th-2', status: 'idle',    title: 'Design review',  updatedAt: now - 120_000},
                  {id: 'th-3', status: 'idle',    title: 'Release notes',  updatedAt: now - 180_000},
                  {id: 'th-4', status: 'failed',  title: 'Nightly runner', updatedAt: now - 240_000},
                  {id: 'th-5', status: 'idle',    title: 'Deploy staging', updatedAt: now - 300_000}
              ];

        const {appWorker, id} = await mountThreadList(page, {data});

        // Select and focus 'Release notes' (index 2)
        const targetItem = page.locator(`#${id} .neo-list-item[data-record-id="th-3"]`);
        await targetItem.click();

        await expect(targetItem).toHaveAttribute('aria-selected', 'true');
        await expect.poll(() => page.evaluate(() => document.activeElement?.dataset?.recordId ?? null)).toBe('th-3');

        // Transition 'Deploy staging' (index 4) to 'waiting' -> jumps to top (index 0), shifting th-3 to index 3
        await appWorker.evaluate(listId => {
            const list = Neo.getComponent(listId);
            list.store.get('th-5').status = 'waiting'
        }, id);

        await expect.poll(() => page.evaluate(listId => {
            const items = [...document.querySelectorAll(`#${listId} .neo-list-item`)];
            return items.map(el => el.dataset.recordId)
        }, id)).toEqual(['th-5', 'th-1', 'th-2', 'th-3', 'th-4']);

        // BOTH selection and DOM focus remain on 'th-3' at its new slot
        await expect(page.locator(`#${id} .neo-list-item[data-record-id="th-3"]`)).toHaveAttribute('aria-selected', 'true');
        await expect(page.locator(`#${id} .neo-list-item[data-record-id="th-2"]`)).toHaveAttribute('aria-selected', 'false');
        await expect.poll(() => page.evaluate(() => document.activeElement?.dataset?.recordId ?? null)).toBe('th-3')
    });

    test('AC-4: keyboard-only rename (Enter/Escape/blur), pin/unpin, delete + Undo restoring exact place, and overflow menu', async ({page}) => {
        const now  = Date.parse('2026-12-29T12:05:00Z'),
              data = [
                  {id: 'k-1', status: 'idle',    title: 'First thread',  updatedAt: now - 60_000},
                  {id: 'k-2', status: 'running', title: 'Second thread', updatedAt: now - 120_000},
                  {id: 'k-3', status: 'idle',    title: 'Third thread',  updatedAt: now - 180_000}
              ];

        const {id} = await mountThreadList(page, {data});

        // Focus Second thread
        const secondRow = page.locator(`#${id} .neo-list-item[data-record-id="k-2"]`);
        await secondRow.click();
        await expect.poll(() => page.evaluate(() => document.activeElement?.dataset?.recordId ?? null)).toBe('k-2');

        // 1. F2 opens inline rename input, Enter commits and returns focus to row
        await page.keyboard.press('F2');
        const input = page.locator(`#${id} .neo-chat-thread-rename-input`);
        await expect(input).toBeVisible();
        await expect(input).toBeFocused();
        await input.fill('Renamed thread');
        await page.keyboard.press('Enter');

        await expect(input).toHaveCount(0);
        await expect(page.locator(`#${id} .neo-list-item[data-record-id="k-2"] .neo-chat-thread-title`)).toHaveText('Renamed thread');
        await expect.poll(() => page.evaluate(() => document.activeElement?.dataset?.recordId ?? null)).toBe('k-2');

        // 2. Escape cancels without modifying title
        await page.keyboard.press('F2');
        await expect(input).toBeFocused();
        await input.fill('Should discard');
        await page.keyboard.press('Escape');
        await expect(input).toHaveCount(0);
        await expect(page.locator(`#${id} .neo-list-item[data-record-id="k-2"] .neo-chat-thread-title`)).toHaveText('Renamed thread');
        await expect.poll(() => page.evaluate(() => document.activeElement?.dataset?.recordId ?? null)).toBe('k-2');

        // 3. Blur commits inline rename
        await page.keyboard.press('F2');
        await expect(input).toBeFocused();
        await input.fill('Blur committed');
        await page.locator('#component-test-viewport').click({position: {x: 5, y: 5}});
        await expect(input).toHaveCount(0);
        await expect(page.locator(`#${id} .neo-list-item[data-record-id="k-2"] .neo-chat-thread-title`)).toHaveText('Blur committed');

        // 4. Keyboard P pins and promotes to top, P again unpins
        await page.locator(`#${id} .neo-list-item[data-record-id="k-2"]`).click();
        await expect.poll(() => page.evaluate(() => document.activeElement?.dataset?.recordId ?? null)).toBe('k-2');
        await page.keyboard.press('p');

        await expect.poll(() => page.evaluate(listId =>
            [...document.querySelectorAll(`#${listId} .neo-list-item`)].map(el => el.dataset.recordId)
        , id)).toEqual(['k-2', 'k-1', 'k-3']);

        await page.keyboard.press('p');
        await expect.poll(() => page.evaluate(listId =>
            [...document.querySelectorAll(`#${listId} .neo-list-item`)].map(el => el.dataset.recordId)
        , id)).toEqual(['k-1', 'k-2', 'k-3']);

        // 5. Keyboard Delete removes row and shows Undo toast; Undo restores exact place
        await expect.poll(() => page.evaluate(() => document.activeElement?.dataset?.recordId ?? null)).toBe('k-2');
        await page.keyboard.press('Delete');

        await expect.poll(() => page.evaluate(listId =>
            [...document.querySelectorAll(`#${listId} .neo-list-item`)].map(el => el.dataset.recordId)
        , id)).toEqual(['k-1', 'k-3']);

        const undoBtn = page.locator('.neo-toast .neo-toast-action');
        await expect(undoBtn).toBeVisible();
        await expect(undoBtn).toHaveText('Undo');
        await undoBtn.click();

        await expect.poll(() => page.evaluate(listId =>
            [...document.querySelectorAll(`#${listId} .neo-list-item`)].map(el => el.dataset.recordId)
        , id)).toEqual(['k-1', 'k-2', 'k-3']);

        // 6. Overflow button opens Neo.menu.List and pins k-3
        await page.locator(`#${id} .neo-list-item[data-record-id="k-3"] .neo-chat-thread-actions-btn`).click();
        const pinMenuItem = page.locator('.neo-menu-list .neo-list-item').filter({hasText: 'Pin'});
        await expect(pinMenuItem).toBeVisible();
        await pinMenuItem.click();

        await expect.poll(() => page.evaluate(listId =>
            [...document.querySelectorAll(`#${listId} .neo-list-item`)].map(el => el.dataset.recordId)
        , id)).toEqual(['k-3', 'k-1', 'k-2'])
    });

    test('AC-4 (pooled swap & swipe): pooled record swap commits pending rename onto previous record, and swipe delete supports Undo', async ({page}) => {
        const now  = Date.parse('2026-12-29T12:05:00Z'),
              data = Array.from({length: 20}, (_, i) => ({
                  id       : `sw-${i}`,
                  status   : 'idle',
                  title    : `Thread ${i}`,
                  updatedAt: now - i * 60_000
              }));

        const {appWorker, id} = await mountThreadList(page, {data, height: 192, width: 340});

        // Start inline rename on sw-0 and type a new title without pressing Enter or blurring
        const firstRow = page.locator(`#${id} .neo-list-item[data-record-id="sw-0"]`);
        await firstRow.click();
        await page.keyboard.press('F2');

        const input = page.locator(`#${id} .neo-chat-thread-rename-input`);
        await expect(input).toBeFocused();
        await input.fill('Saved before scroll swap');

        // Scroll far down so slot-0 recycles to a different record while inline rename is open
        await appWorker.evaluate(listId => {
            const list = Neo.getComponent(listId);
            list.onScrollCapture({scrollLeft: 0, scrollTop: 640, target: {id: list.id}})
        }, id);

        await expect.poll(() => appWorker.evaluate(listId => Neo.getComponent(listId).store.get('sw-0')?.title, id))
            .toBe('Saved before scroll swap');

        // Scroll back to top and verify SwipeActions delete + Undo restores sw-1 in place
        await appWorker.evaluate(listId => {
            const list = Neo.getComponent(listId);
            list.onScrollCapture({scrollLeft: 0, scrollTop: 0, target: {id: list.id}})
        }, id);

        await expect(page.locator(`#${id} .neo-list-item[data-record-id="sw-1"]`)).toBeVisible();

        await appWorker.evaluate(listId => {
            const list    = Neo.getComponent(listId),
                  plugin  = list.getPlugin('plugin-list-swipe-actions'),
                  rowNode = list.getVdomRoot().cn.find(n => n?.data?.recordId === 'sw-1'),
                  binding = plugin.getBinding({
                      path: [{
                          id  : rowNode.id,
                          data: {
                              poolIndex  : String(rowNode.data.poolIndex),
                              recordId   : String(rowNode.data.recordId),
                              slotBinding: String(rowNode.data.slotBinding)
                          }
                      }]
                  });

            plugin.commit(binding)
        }, id);

        await expect(page.locator(`#${id} .neo-list-item[data-record-id="sw-1"]`)).toHaveCount(0);

        const undoBtn = page.locator('.neo-toast .neo-toast-action');
        await expect(undoBtn).toBeVisible();
        await undoBtn.click();

        await expect(page.locator(`#${id} .neo-list-item[data-record-id="sw-1"]`)).toBeVisible()
    });

    test('AC-5: relative time in the DOM stays accurate after 1 hour with one shared clock tick', async ({page}) => {
        const createdAt = Date.parse('2026-12-29T12:00:00Z'),
              data      = [
                  {id: 'rt-1', status: 'idle', title: 'Clock check', updatedAt: createdAt}
              ];

        const {appWorker, id} = await mountThreadList(page, {data});

        await appWorker.evaluate(({listId, start}) => {
            const list = Neo.getComponent(listId);
            globalThis.__threadClock = start;
            list.nowFn               = () => globalThis.__threadClock;
            list.refreshRelativeTimes()
        }, {listId: id, start: createdAt + 4 * 60_000});

        const timeEl = page.locator(`#${id} .neo-chat-thread-time`);
        await expect(timeEl).toHaveText('4 min. ago');

        await appWorker.evaluate(listId => {
            globalThis.__threadClock += 3600 * 1000;
            Neo.getComponent(listId).refreshRelativeTimes()
        }, id);

        await expect(timeEl).toHaveText('1 hr. ago')
    });

    for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
        test(`AC-3 (${theme}): non-color states, WCAG AA contrast >= 4.5:1, and reduced motion`, async ({page}) => {
            const now  = Date.parse('2026-12-29T12:05:00Z'),
                  data = [
                      {id: 's-wait', pinned: true, status: 'waiting', title: 'Approve deploy',   unread: true,  updatedAt: now - 120_000},
                      {id: 's-run',  status: 'running', title: 'Indexing docs',   unread: false, updatedAt: now - 240_000},
                      {id: 's-fail', status: 'failed',  title: 'Migration check', unread: true,  updatedAt: now - 600_000},
                      {id: 's-idle', preview: 'First words preview fallback', status: 'idle', title: '', unread: false, updatedAt: now - 3600_000}
                  ];

            const {id} = await mountThreadList(page, {data, height: 320, theme, width: 340});

            await expect(page.locator('#component-test-viewport')).toHaveClass(new RegExp(theme));

            // Wait for ThreadList stylesheet to apply
            await expect.poll(() => page.evaluate(listId => {
                const badge = document.querySelector(`#${listId} .neo-chat-thread-status[data-status="running"]`);
                return badge ? getComputedStyle(badge).borderStyle : ''
            }, id)).toBe('dashed');

            // Non-color distinction: distinct labels + border styles across all 4 states
            const stateSummary = await page.evaluate(listId =>
                [...document.querySelectorAll(`#${listId} .neo-chat-thread-status`)].map(el => ({
                    borderStyle: getComputedStyle(el).borderStyle,
                    iconCls    : el.querySelector('.neo-chat-thread-status-icon')?.className || '',
                    label      : el.querySelector('.neo-chat-thread-status-label')?.textContent || '',
                    status     : el.dataset.status
                }))
            , id);

            expect(stateSummary.map(s => [s.status, s.label, s.borderStyle])).toEqual([
                ['waiting', 'Waiting', 'solid'],
                ['running', 'Running', 'dashed'],
                ['failed',  'Failed',  'double'],
                ['idle',    'Idle',    'solid']
            ]);
            expect(new Set(stateSummary.map(s => s.iconCls)).size).toBe(4);

            // WCAG AA >= 4.5:1 contrast across titles, status badges, and timestamps
            const ratios = await measureContrast(page, {
                failedStatus : `#${id} .neo-chat-thread-status[data-status="failed"]`,
                idleStatus   : `#${id} .neo-chat-thread-status[data-status="idle"]`,
                runningStatus: `#${id} .neo-chat-thread-status[data-status="running"]`,
                time         : `#${id} .neo-chat-thread-time`,
                title        : `#${id} .neo-list-item[data-record-id="s-run"] .neo-chat-thread-title`,
                unreadTitle  : `#${id} .neo-list-item[data-record-id="s-wait"] .neo-chat-thread-title`,
                waitingStatus: `#${id} .neo-chat-thread-status[data-status="waiting"]`
            });

            for (const [key, ratio] of Object.entries(ratios)) {
                expect(ratio, `${theme} ${key} contrast`).toBeGreaterThanOrEqual(4.5)
            }

            // Reduced motion disables spinner animation
            await page.emulateMedia({reducedMotion: 'reduce'});

            const animName = await page.evaluate(listId => {
                const icon = document.querySelector(`#${listId} .neo-chat-thread-status[data-status="running"] .neo-chat-thread-status-icon`);
                return getComputedStyle(icon).animationName
            }, id);

            expect(animName).toBe('none')
        })
    }
});
