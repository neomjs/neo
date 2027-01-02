import {test, expect} from '../../fixtures.mjs';

/**
 * @summary Enables `dir="rtl"` on the root document before any Neo thread boots.
 * @param {import('@playwright/test').Page} page
 */
async function enableRtl(page) {
    await page.addInitScript(() => {
        const apply = () => {
            if (document.documentElement) {
                document.documentElement.dir = 'rtl'
            }
        };
        apply();
        new MutationObserver(apply).observe(document, {childList: true});
        document.addEventListener('DOMContentLoaded', apply, {once: true})
    });
    await page.setViewportSize({width: 1280, height: 800})
}

/**
 * @summary Measures all rendered SVG dependency paths against their source/target bar rects in RTL via `getScreenCTM()`.
 * @param {import('@playwright/test').Page} page
 * @param {String[]} [expectedTypes]
 * @returns {Promise<{checked: Number, maxGap: Number, off: Array, types: String[]}>}
 */
function measureRtlDependencyLinks(page) {
    return page.evaluate(() => {
        const
            off   = [],
            types = new Set();
        let checked = 0,
            maxGap  = 0;

        for (const path of document.querySelectorAll('path[data-dependency-id]')) {
            const
                {dependencyId, fromId, toId, type} = path.dataset,
                rect                               = id => document.querySelector(`.neo-timeline-bar[data-event-id="${CSS.escape(id)}"]`)?.getBoundingClientRect(),
                source                             = rect(fromId),
                target                             = rect(toId),
                matrix                             = path.getScreenCTM(),
                length                             = path.getTotalLength();

            if (!source || !target || !matrix || !length) {
                continue
            }

            const
                point            = d => path.getPointAtLength(d).matrixTransform(matrix),
                first            = point(0),
                last             = point(length),
                previous         = point(Math.max(0, length - 1)),
                entersVertically = type === 'FS' && Math.abs(previous.y - last.y) > 0.5,
                expectedFirstX   = (type === 'SS' || type === 'SF') ? source.right : source.left,
                expectedLastX    = (type === 'FF' || type === 'SF')
                    ? target.left
                    : entersVertically
                        ? target.right - Math.min(12, target.width / 2)
                        : target.right,
                expectedFirstY   = source.top + source.height / 2,
                expectedLastY    = entersVertically
                    ? (source.top < target.top ? target.top : target.bottom)
                    : target.top + target.height / 2,
                dx               = Math.max(Math.abs(first.x - expectedFirstX), Math.abs(last.x - expectedLastX)),
                // SF departures from tasks with incoming start arrivals offset vertically up to 8px inside the bar
                dyFirst          = Math.abs(first.y - expectedFirstY),
                dyLast           = Math.abs(last.y - expectedLastY),
                dy               = type === 'SF' ? Math.max(Math.max(0, dyFirst - 8.5), dyLast) : Math.max(dyFirst, dyLast);

            types.add(type);
            if (dx > 2 || dy >= 0.5) {
                off.push({dependencyId, type, dx, dy, first, last, expectedFirstX, expectedLastX, expectedFirstY, expectedLastY})
            }
            maxGap = Math.max(maxGap, dx, dy);
            checked++
        }

        return {checked, maxGap, off, types: [...types].sort()}
    })
}

/**
 * @summary Reads an event or task record's `[startDate, endDate]` timestamps from the active App Worker.
 * @param {import('@playwright/test').Page} page
 * @param {String} containerClass
 * @param {String} recordId
 * @returns {Promise<{startMs: Number, endMs: Number}>}
 */
async function readRecordTimes(page, containerClass, recordId) {
    await expect.poll(() => page.workers().some(worker => worker.url().includes('worker/App'))).toBe(true);

    return page.workers().find(worker => worker.url().includes('worker/App')).evaluate(({containerClass, recordId}) => {
        const
            container = [...globalThis.Neo.manager.Instance.items.values()]
                .find(inst => inst.className === containerClass),
            record    = container?.resolveTaskRecord?.(recordId) || container?.resolveEventRecord?.(recordId);

        return {
            startMs: record?.startDate ? new Date(record.startDate).getTime() : null,
            endMs  : record?.endDate   ? new Date(record.endDate).getTime()   : null
        }
    }, {containerClass, recordId})
}

test.describe('RTL support for Timeline, Gantt & Scheduler', () => {
    test('Scheduler plain arrows follow visual RTL order without editing either booking', async ({page}) => {
        await enableRtl(page);
        await page.goto('/examples/scheduler/basic/index.html');

        const first  = page.locator('.neo-timeline-bar[data-event-id="ev-1"]'),
              second = page.locator('.neo-timeline-bar[data-event-id="ev-2"]');

        await expect(first).toBeVisible();
        const initial = await Promise.all(['ev-1', 'ev-2'].map(id => readRecordTimes(page, 'Neo.scheduler.Container', id)));

        await first.focus();
        await page.keyboard.press('ArrowLeft');
        await expect(second).toBeFocused();
        await page.keyboard.press('ArrowRight');
        await expect(first).toBeFocused();
        expect(await Promise.all(['ev-1', 'ev-2'].map(id => readRecordTimes(page, 'Neo.scheduler.Container', id)))).toEqual(initial)
    });

    test('Gantt basic: locked column sits on the right, ticks/bars/milestones mirror RTL, and FS arrows stay exact before & after horizontal scroll', async ({page}) => {
        await enableRtl(page);
        await page.goto('/examples/gantt/basic/index.html');

        await expect(page.locator('.neo-timeline-bar[data-event-id="survey"]')).toBeVisible({timeout: 30000});
        await expect(page.locator('path[data-dependency-id]').first()).toBeVisible();
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

        const layout = await page.evaluate(() => {
            const
                timelineHeader = document.querySelector('.neo-timeline-header')?.getBoundingClientRect(),
                taskHeader     = [...document.querySelectorAll('.neo-grid-header-button')]
                    .find(el => el.textContent.trim() === 'Task')?.getBoundingClientRect(),
                lockedCell     = document.querySelector('.neo-grid-cell.neo-locked-start')?.getBoundingClientRect(),
                centerBody     = [...document.querySelectorAll('.neo-grid-body')]
                    .find(el => el.querySelector('.neo-gantt-dependency-layer')),
                centerBodyRect = centerBody?.getBoundingClientRect(),
                rawMinorTicks  = [...document.querySelectorAll('.neo-timeline-tick-minor')]
                    .map(el => ({index: Number(el.dataset.index), rect: el.getBoundingClientRect()}))
                    .sort((a, b) => a.index - b.index),
                survey         = document.querySelector('.neo-timeline-bar[data-event-id="survey"]')?.getBoundingClientRect(),
                design         = document.querySelector('.neo-timeline-bar[data-event-id="design"]')?.getBoundingClientRect(),
                milestone      = document.querySelector('.neo-timeline-bar[data-event-id="water-ready"]'),
                diamondRect    = milestone?.querySelector('.neo-gantt-milestone-diamond')?.getBoundingClientRect(),
                labelRect      = milestone?.querySelector('.neo-gantt-milestone-label')?.getBoundingClientRect();

            return {
                timelineHeader,
                taskHeader,
                lockedCell,
                centerBodyOverflowX: centerBody ? getComputedStyle(centerBody).overflowX : null,
                centerBodyRect,
                minorTickCount     : rawMinorTicks.length,
                ticksFlowRtl       : rawMinorTicks.every((t, i) => i === 0 || rawMinorTicks[i - 1].rect.left > t.rect.left),
                firstTickRightGap  : rawMinorTicks[0] && timelineHeader ? Math.abs(rawMinorTicks[0].rect.right - timelineHeader.right) : Infinity,
                surveyLeft         : survey?.left ?? null,
                designLeft         : design?.left ?? null,
                diamondLeft        : diamondRect?.left ?? null,
                milestoneLabelRight: labelRect?.right ?? null
            }
        });

        // Locked Task column sits on the right of the timeline chart
        expect(layout.taskHeader.left).toBeGreaterThanOrEqual(layout.timelineHeader.right - 2);
        expect(layout.lockedCell.left).toBeGreaterThanOrEqual(layout.centerBodyRect.right - 2);
        expect(layout.centerBodyOverflowX).toBe('clip');

        // Time axis ticks flow right-to-left and earliest tick aligns flush with timeline right edge
        expect(layout.minorTickCount).toBeGreaterThan(2);
        expect(layout.ticksFlowRtl).toBe(true);
        expect(layout.firstTickRightGap).toBeLessThanOrEqual(2);

        // Earlier bar ("survey") sits further right than later bar ("design")
        expect(layout.surveyLeft).toBeGreaterThan(layout.designLeft);

        // Milestone label sits to the left of its diamond
        expect(layout.milestoneLabelRight).toBeLessThanOrEqual(layout.diamondLeft + 1);

        // Initial FS dependency arrows align exactly with bar finish (left) -> target start (right)
        const initialLinks = await measureRtlDependencyLinks(page);
        expect(initialLinks.checked).toBeGreaterThanOrEqual(6);
        expect(initialLinks.off).toEqual([]);
        expect(initialLinks.maxGap).toBeLessThanOrEqual(2);

        // Scroll left in RTL (negative scrollLeft) and confirm arrows stay aligned & clipped inside center body
        await page.evaluate(() => {
            const scroller = document.querySelector('.neo-grid-horizontal-scrollbar');
            if (scroller) scroller.scrollLeft = -300
        });
        await expect.poll(async () => {
            return page.evaluate(() => document.querySelector('.neo-grid-horizontal-scrollbar')?.scrollLeft ?? 0)
        }).toBeLessThan(-100);
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

        const scrolledLinks = await measureRtlDependencyLinks(page);
        expect(scrolledLinks.checked).toBeGreaterThanOrEqual(5);
        expect(scrolledLinks.off).toEqual([]);
        expect(scrolledLinks.maxGap).toBeLessThanOrEqual(2)
    });

    test('Gantt dependencies: all four dependency types align in RTL and dragging the left finish terminal links tasks', async ({page}) => {
        await enableRtl(page);
        await page.goto('/examples/gantt/dependencies/index.html');

        await expect(page.locator('.neo-gantt-dependency-arrow')).toHaveCount(8, {timeout: 30000});
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

        const measured = await measureRtlDependencyLinks(page);
        expect(measured.checked).toBe(8);
        expect(measured.types).toEqual(['FF', 'FS', 'SF', 'SS']);
        expect(measured.off).toEqual([]);
        expect(measured.maxGap).toBeLessThanOrEqual(2);

        // Verify finish link terminal sits on the LEFT (finish) edge of the bar in RTL and creates a link on drop
        const translate = page.locator('.neo-timeline-bar[data-event-id="translate"]');
        const emails    = page.locator('.neo-timeline-bar[data-event-id="emails"]');

        await translate.hover();
        const terminal = translate.locator('.neo-gantt-link-terminal');
        await expect(terminal).toBeVisible();

        const
            barBox      = await translate.boundingBox(),
            terminalBox = await terminal.boundingBox(),
            emailsBox   = await emails.boundingBox();

        expect(terminalBox.x + terminalBox.width / 2).toBeLessThanOrEqual(barBox.x + 2);

        await page.mouse.move(terminalBox.x + terminalBox.width / 2, terminalBox.y + terminalBox.height / 2);
        await page.mouse.down();
        await page.mouse.move(emailsBox.x + emailsBox.width / 2, emailsBox.y + emailsBox.height / 2, {steps: 14});
        await expect(emails).toHaveClass(/neo-gantt-link-target/);
        await page.mouse.up();

        await expect(page.locator('[data-from-id="translate"][data-to-id="emails"][data-type="FS"]')).toHaveCount(1)
    });

    test('Gantt dependencies: lag labels read left to right and sit before the arrowheads of their mirrored routes', async ({page}) => {
        await enableRtl(page);
        await page.goto('/examples/gantt/dependencies/index.html');

        await expect(page.locator('.neo-gantt-dependency-lag')).toHaveCount(3, {timeout: 30000});
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

        const labels = await page.evaluate(() => [...document.querySelectorAll('.neo-gantt-dependency-lag')].map(label => {
            const arrow  = document.querySelector(`[data-dependency-id="${label.dataset.dependencyLag}"]`),
                  matrix = arrow.getScreenCTM(),
                  end    = arrow.getPointAtLength(arrow.getTotalLength()).matrixTransform(matrix),
                  box    = label.getBoundingClientRect();
            let mirrored = false;
            for (let node = label; node; node = node.parentElement) {
                if (new DOMMatrix(getComputedStyle(node).transform).a < 0) mirrored = true
            }
            // The order the glyphs are drawn in, left to right, as a reader sees them
            const text   = label.firstChild,
                  glyphs = [...text.data].map((char, i) => {
                      const range = document.createRange();
                      range.setStart(text, i);
                      range.setEnd(text, i + 1);
                      return {char, x: range.getBoundingClientRect().left}
                  }).sort((a, b) => a.x - b.x).map(({char}) => char).join('');
            return {id: label.dataset.dependencyLag, text: label.textContent, glyphs, mirrored, left: box.left, bottom: box.bottom, endX: end.x, endY: end.y}
        }));

        expect(labels.map(({id, text}) => `${id}:${text}`).sort()).toEqual(['bugs-submit:+1d', 'landing-golive:+2d', 'submit-golive:+1d']);
        for (const label of labels) {
            // Not inside the mirrored SVG, and on the inline-start side of the arrowhead, which is its right in RTL
            expect(label.mirrored, label.id).toBe(false);
            // On a right-to-left page the sign stays in front: `+1d`, never `1d+`
            expect(label.glyphs, label.id).toBe(label.text);
            expect(Math.abs(label.left - (label.endX + 12)), label.id).toBeLessThanOrEqual(1);
            expect(label.bottom, label.id).toBeLessThanOrEqual(label.endY)
        }
    });

    test('Gantt dependencies: a lag label stands beside the mirrored last run of a link into an adjacent task', async ({page}) => {
        await enableRtl(page);
        await page.goto('/examples/gantt/dependencies/index.html');
        await expect(page.locator('.neo-gantt-dependency-lag')).toHaveCount(3, {timeout: 30000});

        // A finish-to-start link into the next row turns down onto its target's top edge (final run is vertical)
        const id = await page.evaluate(() => [...document.querySelectorAll('.neo-gantt-dependency-arrow')]
            .find(path => {
                const len  = path.getTotalLength(),
                      prev = path.getPointAtLength(Math.max(0, len - 2)),
                      end  = path.getPointAtLength(len);
                return Math.abs(end.x - prev.x) < 0.5 && Math.abs(end.y - prev.y) > 0.5
            })?.dataset.dependencyId);
        expect(id).toBeTruthy();

        await expect.poll(() => page.workers().some(worker => worker.url().includes('worker/App'))).toBe(true);
        await page.workers().find(worker => worker.url().includes('worker/App')).evaluate(id => {
            const gantt = [...globalThis.Neo.manager.Instance.items.values()].find(item => item.ntype === 'gantt');
            gantt.dependencyStore.get(id).set({lag: 3, lagUnit: 'hour'})
        }, id);
        const label = page.locator(`[data-dependency-lag="${id}"]`);
        await expect(label).toHaveText('+3h');
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

        const {box, end} = await page.evaluate(id => {
            const arrow = document.querySelector(`[data-dependency-id="${id}"]`),
                  end   = arrow.getPointAtLength(arrow.getTotalLength()).matrixTransform(arrow.getScreenCTM()),
                  box   = document.querySelector(`[data-dependency-lag="${id}"]`).getBoundingClientRect();
            return {box: {left: box.left, bottom: box.bottom}, end: {x: end.x, y: end.y}}
        }, id);
        // 4 px to the right of the mirrored run, the inline-start side on this page, ending above its tip
        expect(Math.abs(box.left - (end.x + 4))).toBeLessThanOrEqual(1);
        expect(box.bottom).toBeLessThanOrEqual(end.y)
    });

    test('Scheduler dragAndResize: drag, start/end edge resize, and keyboard ArrowLeft/ArrowRight mirror cleanly in RTL', async ({page}) => {
        await enableRtl(page);
        await page.goto('/examples/scheduler/dragAndResize/index.html');

        const stop14 = page.locator('.neo-timeline-bar[data-event-id="stop-14"]');
        await expect(stop14).toBeVisible({timeout: 30000});
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

        const initial = await readRecordTimes(page, 'Neo.scheduler.Container', 'stop-14');
        expect(initial.startMs).toBe(Date.parse('2026-11-20T07:15:00.000Z'));
        expect(initial.endMs).toBe(Date.parse('2026-11-20T07:45:00.000Z'));

        // Verify resize handles swapped visually in RTL: end handle on left, start handle on right
        const startHandleBox = await stop14.locator('.neo-resizable-start').boundingBox();
        const endHandleBox   = await stop14.locator('.neo-resizable-end').boundingBox();
        expect(endHandleBox.x).toBeLessThan(startHandleBox.x);

        // 1. Drag leftward (-132px -> +60m at 2.2 px/min) moves startDate & endDate LATER
        const
            proxy       = page.locator('.neo-dragproxy'),
            waitSettled = async expectedStartPx => {
                await expect(proxy).toHaveCount(0);
                await expect.poll(async () => stop14.evaluate(el => parseFloat(el.style.insetInlineStart)))
                    .toBeCloseTo(expectedStartPx, 1)
            };

        const box1 = await stop14.boundingBox();
        await page.mouse.move(box1.x + box1.width / 2, box1.y + box1.height / 2);
        await page.mouse.down();
        await page.mouse.move(box1.x + box1.width / 2 - 132, box1.y + box1.height / 2, {steps: 10});
        await expect(proxy).toBeVisible();
        await page.mouse.up();

        await expect.poll(() => readRecordTimes(page, 'Neo.scheduler.Container', 'stop-14')).toEqual({
            startMs: Date.parse('2026-11-20T08:15:00.000Z'),
            endMs  : Date.parse('2026-11-20T08:45:00.000Z')
        });
        await waitSettled(75 * 2.2);

        // 2. Drag rightward (+66px -> -30m) moves startDate & endDate EARLIER
        const box2 = await stop14.boundingBox();
        await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2);
        await page.mouse.down();
        await page.mouse.move(box2.x + box2.width / 2 + 66, box2.y + box2.height / 2, {steps: 10});
        await expect(proxy).toBeVisible();
        await page.mouse.up();

        await expect.poll(() => readRecordTimes(page, 'Neo.scheduler.Container', 'stop-14')).toEqual({
            startMs: Date.parse('2026-11-20T07:45:00.000Z'),
            endMs  : Date.parse('2026-11-20T08:15:00.000Z')
        });
        await waitSettled(45 * 2.2);

        // 3. Resize .neo-resizable-end (left edge in RTL) leftward (-66px -> +30m) extends endDate later
        const endBox = await stop14.locator('.neo-resizable-end').boundingBox();
        await page.mouse.move(endBox.x + endBox.width / 2, endBox.y + endBox.height / 2);
        await page.mouse.down();
        await page.mouse.move(endBox.x + endBox.width / 2 - 66, endBox.y + endBox.height / 2, {steps: 10});
        await expect(proxy).toBeVisible();
        await page.mouse.up();

        await expect.poll(() => readRecordTimes(page, 'Neo.scheduler.Container', 'stop-14')).toEqual({
            startMs: Date.parse('2026-11-20T07:45:00.000Z'),
            endMs  : Date.parse('2026-11-20T08:45:00.000Z')
        });
        await waitSettled(45 * 2.2);

        // 4. Resize .neo-resizable-start (right edge in RTL) leftward (-66px -> +30m) moves startDate later
        const startBox = await stop14.locator('.neo-resizable-start').boundingBox();
        await page.mouse.move(startBox.x + startBox.width / 2, startBox.y + startBox.height / 2);
        await page.mouse.down();
        await page.mouse.move(startBox.x + startBox.width / 2 - 66, startBox.y + startBox.height / 2, {steps: 10});
        await expect(proxy).toBeVisible();
        await page.mouse.up();

        await expect.poll(() => readRecordTimes(page, 'Neo.scheduler.Container', 'stop-14')).toEqual({
            startMs: Date.parse('2026-11-20T08:15:00.000Z'),
            endMs  : Date.parse('2026-11-20T08:45:00.000Z')
        });
        await waitSettled(75 * 2.2);

        // 5. Keyboard ArrowRight moves earlier (-15m), ArrowLeft moves later (+15m). Earlier comes first: the van is at
        // its next stop from 08:45, and the example refuses two stops at a time
        await stop14.focus();
        await page.keyboard.press('Control+ArrowRight');

        await expect.poll(() => readRecordTimes(page, 'Neo.scheduler.Container', 'stop-14')).toEqual({
            startMs: Date.parse('2026-11-20T08:00:00.000Z'),
            endMs  : Date.parse('2026-11-20T08:30:00.000Z')
        });

        await page.keyboard.press('Control+ArrowLeft');

        await expect.poll(() => readRecordTimes(page, 'Neo.scheduler.Container', 'stop-14')).toEqual({
            startMs: Date.parse('2026-11-20T08:15:00.000Z'),
            endMs  : Date.parse('2026-11-20T08:45:00.000Z')
        })
    });

    test('Scheduler dragAndResize: keyboard move and resize follow live LTR -> RTL -> LTR direction changes with retained focus', async ({page}) => {
        await page.setViewportSize({width: 1280, height: 800});
        await page.goto('/examples/scheduler/dragAndResize/index.html');

        const stop14 = page.locator('.neo-timeline-bar[data-event-id="stop-14"]');
        await expect(stop14).toBeVisible({timeout: 30000});
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

        // 1. Focus stop-14 in LTR (07:15-07:45) and move/resize right
        await stop14.focus();
        await expect(stop14).toBeFocused();
        await page.keyboard.press('Control+ArrowRight');

        await expect.poll(() => readRecordTimes(page, 'Neo.scheduler.Container', 'stop-14')).toEqual({
            startMs: Date.parse('2026-11-20T07:30:00.000Z'),
            endMs  : Date.parse('2026-11-20T08:00:00.000Z')
        });

        await page.keyboard.press('Control+Shift+ArrowRight');

        await expect.poll(() => readRecordTimes(page, 'Neo.scheduler.Container', 'stop-14')).toEqual({
            startMs: Date.parse('2026-11-20T07:30:00.000Z'),
            endMs  : Date.parse('2026-11-20T08:15:00.000Z')
        });

        // 2. Flip document direction to RTL while stop-14 keeps focus (no focusin)
        await page.evaluate(() => {
            document.documentElement.dir = 'rtl'
        });
        await expect(stop14).toBeFocused();
        await expect.poll(() => stop14.evaluate(el => getComputedStyle(el).direction)).toBe('rtl');

        // ArrowLeft now advances LATER (+15m -> 07:45-08:30)
        await page.keyboard.press('Control+ArrowLeft');

        await expect.poll(() => readRecordTimes(page, 'Neo.scheduler.Container', 'stop-14')).toEqual({
            startMs: Date.parse('2026-11-20T07:45:00.000Z'),
            endMs  : Date.parse('2026-11-20T08:30:00.000Z')
        });

        // Shift+ArrowLeft extends endDate LATER (+15m -> 07:45-08:45); Shift+ArrowRight shrinks (-15m -> 07:45-08:30)
        await page.keyboard.press('Control+Shift+ArrowLeft');

        await expect.poll(() => readRecordTimes(page, 'Neo.scheduler.Container', 'stop-14')).toEqual({
            startMs: Date.parse('2026-11-20T07:45:00.000Z'),
            endMs  : Date.parse('2026-11-20T08:45:00.000Z')
        });

        await page.keyboard.press('Control+Shift+ArrowRight');

        await expect.poll(() => readRecordTimes(page, 'Neo.scheduler.Container', 'stop-14')).toEqual({
            startMs: Date.parse('2026-11-20T07:45:00.000Z'),
            endMs  : Date.parse('2026-11-20T08:30:00.000Z')
        });

        // 3. Flip back to LTR while stop-14 keeps focus: ArrowLeft now moves EARLIER (-15m -> 07:30-08:15)
        await page.evaluate(() => {
            document.documentElement.dir = 'ltr'
        });
        await expect(stop14).toBeFocused();
        await expect.poll(() => stop14.evaluate(el => getComputedStyle(el).direction)).toBe('ltr');

        await page.keyboard.press('Control+ArrowLeft');

        await expect.poll(() => readRecordTimes(page, 'Neo.scheduler.Container', 'stop-14')).toEqual({
            startMs: Date.parse('2026-11-20T07:30:00.000Z'),
            endMs  : Date.parse('2026-11-20T08:15:00.000Z')
        })
    })
});
