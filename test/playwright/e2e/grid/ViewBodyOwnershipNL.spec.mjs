/**
 * @file test/playwright/e2e/grid/ViewBodyOwnershipNL.spec.mjs
 * @summary Multi-thread acceptance checks for top-down grid ownership:
 * - Cold Scheduler and Gantt with leading columns before the time axis: live pointer-down resize,
 *   horizontal scroll, lock change changing the region set, and retired-body no-op isolation.
 * - Mounted component cell recycled onto another record and remounted receives one native click once
 *   for the current record (never for the previous record).
 *
 * @see Neo.grid.Container
 * @see Neo.grid.View
 * @see Neo.timeline.Column
 * @see Neo.timeline.TimeAxisHeader
 */
import {expect, test}            from '../../fixtures.mjs';
import {measureFinishStartLinks} from '../utils/ganttLinkGeometry.mjs';

/**
 * @summary Evaluates `fn(target, arg)` inside the live App Worker against the first instance of `className`.
 * @param {import('@playwright/test').Page} page
 * @param {String} className
 * @param {Function} fn
 * @param {*} [arg]
 * @returns {Promise<*>}
 */
async function inAppWorker(page, className, fn, arg) {
    await expect.poll(() => page.workers().some(worker => worker.url().includes('worker/App'))).toBe(true);

    return page.workers().find(worker => worker.url().includes('worker/App')).evaluate(([cls, source, value]) => {
        const instance = [...globalThis.Neo.manager.Instance.items.values()].find(item => item.className === cls);

        return (0, eval)(`(${source})`)(instance, value)
    }, [className, fn.toString(), arg])
}

/**
 * @summary Presses the right resize handle of the header button matching `label` and drags by `deltaX`,
 * leaving the pointer down so assertions observe live resize state.
 * @param {import('@playwright/test').Page} page
 * @param {String} label
 * @param {Number} deltaX
 */
async function dragHeaderEdge(page, label, deltaX) {
    const
        buttonId = await page.evaluate(text =>
            [...document.querySelectorAll('.neo-grid-header-button')]
                .find(button => button.innerText.trim() === text)?.id,
        label),
        button = page.locator(`[id="${buttonId}"]`),
        box    = await button.boundingBox(),
        x      = box.x + box.width - 3,
        y      = box.y + box.height / 2,
        handle = button.locator('.neo-resizable-right');

    await expect(async () => {
        await page.mouse.move(x - 30, y);
        await page.mouse.move(x, y, {steps: 4});
        await expect(handle).toHaveCount(1, {timeout: 250})
    }).toPass();

    const hb = await handle.boundingBox();

    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await page.mouse.move(hb.x + hb.width / 2 + deltaX, hb.y + hb.height / 2, {steps: 10})
}

test.describe('Grid ownership multi-thread acceptance (App Worker & Main)', () => {
    test('cold Scheduler with leading columns stays synced across live resize, scroll, lock change, and retired-body mutation', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/examples/scheduler/resourceColumns/index.html?theme=neo-theme-neo-dark');
        await expect(page.locator('.neo-timeline-bar').first()).toBeVisible();

        const startWidthBefore = await inAppWorker(page, 'Neo.scheduler.Container', s => s.bodyStart.availableWidth);

        // 1. Live resize of leading column while pointer stays down
        await dragHeaderEdge(page, 'Technician', 45);

        try {
            await expect.poll(() => inAppWorker(page, 'Neo.scheduler.Container', s => s.bodyStart.availableWidth))
                .toBeGreaterThan(startWidthBefore + 25);

            const liveResizeState = await inAppWorker(page, 'Neo.scheduler.Container', s => {
                const col = s.timelineColumn,
                      hdr = col.headerComponent;

                return {
                    axisLeftMatch: col.axisLeft === hdr.axisLeft,
                    viewportDiff : Math.abs(col.effectiveViewportWidth - hdr.effectiveViewportWidth)
                }
            });

            expect(liveResizeState.axisLeftMatch).toBe(true);
            expect(liveResizeState.viewportDiff).toBeLessThanOrEqual(1)
        } finally {
            await page.mouse.up()
        }

        // 2. Horizontal scroll
        const scrolled = await page.locator('.neo-grid-horizontal-scrollbar').evaluate(el => {
            el.scrollLeft = 240;
            return el.scrollLeft
        });

        expect(scrolled).toBeGreaterThan(0);
        await expect.poll(() => inAppWorker(page, 'Neo.scheduler.Container', s => s.timelineColumn.scrollLeft)).toBe(scrolled);
        await expect.poll(() => inAppWorker(page, 'Neo.scheduler.Container', s => s.timelineColumn.headerComponent.scrollLeft)).toBe(scrolled);

        // 3. Lock change retiring bodyStart + verify retired body mutation has zero effect
        await inAppWorker(page, 'Neo.scheduler.Container', s => {
            globalThis.__retiredSchedulerBodyStart = s.bodyStart;
            globalThis.__retiredSchedulerAvailCfg  = s.bodyStart.getConfig('availableWidth');

            s.columns.items.forEach(col => {
                if (col.locked === 'start') {
                    col.locked = null
                }
            })
        });

        await expect.poll(() => inAppWorker(page, 'Neo.scheduler.Container', s => ({
            hasBodyStart : Boolean(s.bodyStart),
            timelineX    : s.body.columnPositions.get(s.timelineDataField)?.x || 0,
            axisLeftMatch: s.timelineColumn.axisLeft === s.timelineColumn.headerComponent.axisLeft
        }))).toMatchObject({hasBodyStart: false, axisLeftMatch: true});

        const timelineXAfterUnlock = await inAppWorker(page, 'Neo.scheduler.Container', s =>
            s.body.columnPositions.get(s.timelineDataField)?.x || 0
        );
        expect(timelineXAfterUnlock).toBeGreaterThan(0);

        const retiredEffect = await inAppWorker(page, 'Neo.scheduler.Container', s => {
            const col   = s.timelineColumn,
                  hdr   = col.headerComponent,
                  origP = hdr.project,
                  origR = col.refreshMountedRows;
            let   projects  = 0,
                  refreshes = 0;

            hdr.project            = (...args) => { projects++;  return origP.apply(hdr, args) };
            col.refreshMountedRows = (...args) => { refreshes++; return origR.apply(col, args) };

            try {
                // Force a direct notification on the retired body's availableWidth config controller
                globalThis.__retiredSchedulerAvailCfg?.set(9999);
            } finally {
                hdr.project            = origP;
                col.refreshMountedRows = origR;
                delete globalThis.__retiredSchedulerBodyStart;
                delete globalThis.__retiredSchedulerAvailCfg
            }

            return {projects, refreshes}
        });

        expect(retiredEffect).toEqual({projects: 0, refreshes: 0})
    });

    test('cold Gantt with leading column stays synced across live resize, scroll, lock change, and retired-body mutation', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/examples/gantt/basic/index.html?theme=neo-theme-neo-light');
        await expect(page.locator('.neo-timeline-bar[data-event-id="survey"]')).toBeVisible();

        const measureLinks = () => page.evaluate(measureFinishStartLinks, {required: []}).then(
            ({checked, off, missing}) => checked && !off.length && !missing.length ? 'on bars' : JSON.stringify({checked, off, missing})
        );

        await expect.poll(measureLinks).toBe('on bars');

        const startWidthBefore = await inAppWorker(page, 'Neo.gantt.Container', g => g.bodyStart.availableWidth);

        // 1. Live resize of leading Task column with pointer still down
        await dragHeaderEdge(page, 'Task', 60);

        try {
            await expect.poll(() => inAppWorker(page, 'Neo.gantt.Container', g => g.bodyStart.availableWidth))
                .toBeGreaterThan(startWidthBefore + 40);
            await expect.poll(() => inAppWorker(page, 'Neo.gantt.Container', g => {
                const col = g.timelineColumn,
                      hdr = col.headerComponent;

                return col.axisLeft === hdr.axisLeft &&
                    Math.abs(g.dependencyLayer.viewportWidth - col.effectiveViewportWidth) <= 1
            })).toBe(true);
            await expect.poll(measureLinks).toBe('on bars')
        } finally {
            await page.mouse.up()
        }

        // 2. Horizontal scroll
        const scrolled = await page.locator('.neo-grid-horizontal-scrollbar').evaluate(el => {
            el.scrollLeft = 180;
            return el.scrollLeft
        });

        expect(scrolled).toBeGreaterThan(0);
        await expect.poll(() => inAppWorker(page, 'Neo.gantt.Container', g => g.timelineColumn.scrollLeft)).toBe(scrolled);
        await expect.poll(() => inAppWorker(page, 'Neo.gantt.Container', g => g.timelineColumn.headerComponent.scrollLeft)).toBe(scrolled);
        await expect.poll(measureLinks).toBe('on bars');

        // 3. Lock change retiring bodyStart + verify retired body mutation has zero effect
        await inAppWorker(page, 'Neo.gantt.Container', g => {
            globalThis.__retiredGanttBodyStart = g.bodyStart;
            globalThis.__retiredGanttAvailCfg  = g.bodyStart.getConfig('availableWidth');
            g.columns.get('title').locked      = null
        });

        await expect.poll(() => inAppWorker(page, 'Neo.gantt.Container', g => ({
            hasBodyStart : Boolean(g.bodyStart),
            timelineX    : g.body.columnPositions.get(g.timelineDataField)?.x || 0,
            axisLeftMatch: g.timelineColumn.axisLeft === g.timelineColumn.headerComponent.axisLeft
        }))).toMatchObject({hasBodyStart: false, axisLeftMatch: true});

        await expect.poll(measureLinks).toBe('on bars');

        const retiredEffect = await inAppWorker(page, 'Neo.gantt.Container', g => {
            const col   = g.timelineColumn,
                  hdr   = col.headerComponent,
                  origP = hdr.project,
                  origR = col.refreshMountedRows;
            let   projects  = 0,
                  refreshes = 0;

            hdr.project            = (...args) => { projects++;  return origP.apply(hdr, args) };
            col.refreshMountedRows = (...args) => { refreshes++; return origR.apply(col, args) };

            try {
                globalThis.__retiredGanttAvailCfg?.set(9999);
            } finally {
                hdr.project            = origP;
                col.refreshMountedRows = origR;
                delete globalThis.__retiredGanttBodyStart;
                delete globalThis.__retiredGanttAvailCfg
            }

            return {projects, refreshes}
        });

        expect(retiredEffect).toEqual({projects: 0, refreshes: 0})
    });

    test('Main: a mounted component cell recycled onto another record and remounted receives one native click once for the current record', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/examples/grid/bigData/');
        await page.waitForSelector('.neo-grid-body [role="row"] button', {timeout: 60000});

        const initial = await page.evaluate(() => {
            const row = document.querySelector('.neo-grid-body [role="row"]');
            return {
                rowId     : row.id,
                recordId  : row.dataset.recordId,
                buttonText: row.querySelector('button')?.textContent.trim()
            }
        });

        expect(initial.rowId).toBeTruthy();
        expect(initial.recordId).toBeTruthy();

        const counterABefore = await inAppWorker(page, 'Neo.examples.grid.bigData.GridContainer', (grid, id) => {
            const record = grid.store.items.find(item => String(grid.body.getRecordId(item)) === String(id));
            return record?.counter
        }, initial.recordId);

        expect(typeof counterABefore).toBe('number');

        // 1. Scroll vertically past the row pool so the same pooled row recycles onto another record
        const viewBox = await page.locator('.neo-grid-view').boundingBox();
        await page.mouse.move(viewBox.x + viewBox.width / 2, viewBox.y + viewBox.height / 2);

        for (let i = 0; i < 12; i++) {
            await page.mouse.wheel(0, 600)
        }

        // Wait for the 12-wheel burst AND the App Worker's View projection to settle so trailing wheel
        // events cannot recycle the pooled row again between capturing `recycled` and remounting its cell.
        let prevScrollTop = -1;
        await expect.poll(async () => {
            const state = await page.evaluate(rowId => {
                const view = document.querySelector('.neo-grid-view'),
                      row  = document.getElementById(rowId);

                return {
                    recordId : row?.dataset.recordId || null,
                    scrollTop: view ? Math.round(view.scrollTop) : 0
                }
            }, initial.rowId);

            const workerState = await inAppWorker(page, 'Neo.examples.grid.bigData.GridContainer', grid => ({
                scrollTop: Math.round(grid.view.scrollTop),
                updating : grid.view.isVdomUpdating
            }));

            const settled = state.recordId !== null
                && state.recordId !== initial.recordId
                && state.scrollTop > 0
                && state.scrollTop === prevScrollTop
                && !workerState.updating
                && Math.abs(workerState.scrollTop - state.scrollTop) <= 1;

            prevScrollTop = state.scrollTop;
            return settled
        }).toBe(true);

        const recycled = await page.evaluate(rowId => {
            const row = document.getElementById(rowId);
            return {
                recordId  : row.dataset.recordId,
                buttonText: row.querySelector('button')?.textContent.trim()
            }
        }, initial.rowId);

        expect(recycled.recordId).not.toBe(initial.recordId);
        expect(recycled.buttonText).toBeTruthy();

        // 2. Opt the component column into removeDom pooling, scroll horizontally past it to unmount
        //    its DOM node, then scroll back to remount it on the recycled row
        await inAppWorker(page, 'Neo.examples.grid.bigData.GridContainer', grid => {
            grid.columns.get('countAction').hideMode = 'removeDom';
            grid.view.createViewData(false, false)
        });

        const hScroll = page.locator('.neo-grid-horizontal-scrollbar');
        await hScroll.evaluate(el => {
            el.scrollLeft = 2500;
            el.dispatchEvent(new Event('scroll'))
        });
        await expect(page.locator(`[id="${initial.rowId}"] button`)).toHaveCount(0);

        await hScroll.evaluate(el => {
            el.scrollLeft = 0;
            el.dispatchEvent(new Event('scroll'))
        });
        const remountedButton = page.locator(`[id="${initial.rowId}"] button`);
        await expect(remountedButton).toBeVisible();
        await expect(remountedButton).toHaveText(recycled.buttonText);

        const counterBBefore = await inAppWorker(page, 'Neo.examples.grid.bigData.GridContainer', (grid, id) => {
            const record = grid.store.items.find(item => String(grid.body.getRecordId(item)) === String(id));
            return record?.counter
        }, recycled.recordId);

        // 3. One native click on the recycled & remounted button must increment ONLY the current record once
        await remountedButton.click();

        await expect.poll(() => inAppWorker(page, 'Neo.examples.grid.bigData.GridContainer', (grid, [idA, idB]) => {
            const recA = grid.store.items.find(item => String(grid.body.getRecordId(item)) === String(idA)),
                  recB = grid.store.items.find(item => String(grid.body.getRecordId(item)) === String(idB));

            return {counterA: recA?.counter, counterB: recB?.counter}
        }, [initial.recordId, recycled.recordId])).toEqual({
            counterA: counterABefore,
            counterB: counterBBefore + 1
        })
    })
});
