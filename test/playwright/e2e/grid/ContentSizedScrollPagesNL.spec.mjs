import {expect, test} from '../../fixtures.mjs';

/**
 * @summary Real-browser whitebox witness for content-sized vertical scroll paging past `maxScrollHeight`.
 *
 * Uses the `grid-wrap-text` fixture (300 variable-height wrapped-text rows) with a lowered `maxScrollHeight`
 * so the grid enters paged mode immediately while most rows remain unmeasured. Exercises both continuous wheel
 * scrolling across multiple page boundaries during live measurement and a scrollbar thumb drag to a requested
 * row, verifying after each step that the top rendered DOM row matches `rowGeometry.rowAt(view.scrollTop)` and
 * counting `scrollCorrection` metas delivered to `GridRowScrollPinning` per scrolled logical distance.
 *
 * @see Neo.grid.RowScroll#applyCorrection
 * @see Neo.main.addon.GridRowScrollPinning#onDeltaUpdate
 */
test.describe('Grid content-sized scroll pages (Neural Link)', () => {
    test.use({viewport: {width: 1200, height: 800}});
    test.setTimeout(90000);

    /**
     * Reads the top visible row index (0-based, derived from `aria-rowindex - 2`) inside the view box,
     * plus the view node's physical `scrollTop` and `data-scroll-epoch`.
     * @param {import('@playwright/test').Page} page
     * @param {String} viewId
     * @returns {Promise<{epoch: Number, physicalScrollTop: Number, topRowIndex: Number|null}>}
     */
    const inspectRenderedTopRow = (page, viewId) => page.evaluate(viewId => {
        const view = document.getElementById(viewId);

        if (!view) {
            return {epoch: 0, physicalScrollTop: 0, topRowIndex: null}
        }

        const viewRect = view.getBoundingClientRect(),
              body     = view.querySelector('.neo-grid-body:not(.neo-locked-start):not(.neo-locked-end)') || view.querySelector('.neo-grid-body'),
              rows     = [...(body?.querySelectorAll('.neo-grid-row[aria-rowindex]') || [])]
                  .filter(row => row.style.display !== 'none' && row.dataset.recordId)
                  .map(row => {
                      const rect = row.getBoundingClientRect();

                      return {
                          bottom  : rect.bottom,
                          rowIndex: Number(row.getAttribute('aria-rowindex')) - 2,
                          top     : rect.top
                      }
                  })
                  .sort((a, b) => a.top - b.top);

        // The row spanning the viewport top edge (allowing 1px subpixel tolerance)
        const hit = rows.find(row => row.top <= viewRect.top + 1.5 && row.bottom > viewRect.top + 1)
            || rows.find(row => row.bottom > viewRect.top);

        return {
            epoch            : Number(view.dataset.scrollEpoch || 0),
            physicalScrollTop: view.scrollTop,
            topRowIndex      : hit ? hit.rowIndex : null
        }
    }, viewId);

    test('wheel-scrolls across page boundaries while measuring and thumb-drags to a target row with exact top-row parity', async ({page, neuralLink}, testInfo) => {
        await page.goto('/test/playwright/component/apps/grid-wrap-text/index.html');

        const app = await neuralLink.connectToApp('Test.Playwright.GridWrapText');

        await page.waitForSelector('#grid-wrap-text .neo-grid-cell-text', {state: 'visible', timeout: 30000});

        const [grid] = await app.queryComponent(
                  {id: 'grid-wrap-text'},
                  ['id', 'verticalScrollbar.id', 'view.id']
              ),
              {properties} = grid,
              scrollbarId  = properties['verticalScrollbar.id'],
              viewId       = properties['view.id'],
              view         = props => app.getComponent(viewId, props);

        // Wait until the lazily imported ContentSizedRows plugin has installed rowGeometry
        await expect.poll(async () => (await view(['rowGeometry.id']))['rowGeometry.id'], {
            message: 'ContentSizedRows plugin installs rowGeometry',
            timeout: 15000
        }).toBeTruthy();

        const rowGeometryId = (await view(['rowGeometry.id']))['rowGeometry.id'];

        // Lower maxScrollHeight so the 300 wrapped rows (~20k+ logical px) page immediately while most rows are unmeasured
        const CAP = 8000;

        await app.setProperties(viewId, {maxScrollHeight: CAP});
        await expect.poll(async () => (await view(['paged'])).paged, {
            message: 'content-sized grid enters paged mode past lowered maxScrollHeight',
            timeout: 15000
        }).toBe(true);

        const initial       = await view(['maxScrollHeight', 'pageOffset', 'paged', 'rowGeometry.measuredMean', 'rowGeometry.totalHeight', 'scrollTop']),
              firstRecordId = await page.evaluate(id => document.querySelector(`#${id} .neo-grid-row[data-record-id]`)?.dataset.recordId, viewId),
              idMatch       = firstRecordId?.match(/^(.*?)(\d+)$/),
              idPrefix      = idMatch ? idMatch[1] : '',
              firstNum      = idMatch ? Number(idMatch[2]) : 1,
              recordIdFor   = index => idPrefix ? `${idPrefix}${firstNum + index}` : index + 1,
              probeIndexes  = [0, 15, 30, 45, 60, 75, 100, 150, 200, 250],
              countMeasured = async () => {
                  let hits = 0;

                  for (const idx of probeIndexes) {
                      if (await app.callMethod(rowGeometryId, 'hasHeight', [recordIdFor(idx)])) {
                          hits++
                      }
                  }

                  return hits
              },
              knownBefore = await countMeasured();

        expect(initial.maxScrollHeight).toBe(CAP);
        expect(initial.paged).toBe(true);
        expect(await app.callMethod(rowGeometryId, 'hasHeight', [recordIdFor(200)]), 'deep row 200 is unmeasured before scrolling').toBe(false);
        expect(knownBefore, 'most probed rows are still unmeasured before wheeling').toBeLessThan(probeIndexes.length);

        // Instrument the main-thread DeltaUpdates stream for every scrollCorrection meta targeting this view
        await page.evaluate(targetViewId => {
            window.__pagedScrollCorrections = [];

            Neo.main.DeltaUpdates.on('update', data => {
                const vm = data?.meta?.[targetViewId];

                if (vm?.scrollCorrection) {
                    window.__pagedScrollCorrections.push({
                        scrollCorrection: vm.scrollCorrection,
                        scrollEpoch     : vm.scrollEpoch,
                        scrollTop       : vm.scrollTop
                    })
                }
            })
        }, viewId);

        const assertTopRowMatchesLogical = async label => {
            await expect(async () => {
                const state       = await view(['pageOffset', 'paged', 'scrollTop']),
                      expectedRow = await app.callMethod(rowGeometryId, 'indexAt', [state.scrollTop]),
                      dom         = await inspectRenderedTopRow(page, viewId);

                expect(dom.topRowIndex, `${label}: top rendered row matches indexAt(logical scrollTop=${state.scrollTop})`)
                    .toBe(expectedRow)
            }).toPass({timeout: 10000})
        };

        // --- Phase 1: Wheel-scroll down across at least two page boundaries while rows are still being measured ---
        const viewBox      = await page.locator(`#${viewId}`).boundingBox(),
              seenPages    = new Set([0]),
              startLogical = initial.scrollTop;

        await page.mouse.move(viewBox.x + viewBox.width / 2, viewBox.y + viewBox.height / 2);

        for (let step = 1; step <= 8; step++) {
            const prevLogical = (await view(['scrollTop'])).scrollTop;

            await page.mouse.wheel(0, 360);

            await expect.poll(async () => (await view(['scrollTop'])).scrollTop, {
                message: `wheel step ${step} advances logical scrollTop`,
                timeout: 10000
            }).toBeGreaterThan(prevLogical + 50);

            await assertTopRowMatchesLogical(`wheel step ${step}`);

            const afterStep = await view(['pageOffset', 'paged', 'scrollTop']);

            expect(afterStep.paged, `wheel step ${step} stays paged`).toBe(true);
            seenPages.add(afterStep.pageOffset)
        }

        const afterWheel      = await view(['pageOffset', 'scrollTop']),
              knownAfterWheel = await countMeasured(),
              wheelDistance   = afterWheel.scrollTop - startLogical,
              wheelMetas      = await page.evaluate(() => window.__pagedScrollCorrections.length);

        expect(seenPages.size, 'wheel scroll crossed at least two page boundaries (3+ distinct pageOffsets)').toBeGreaterThanOrEqual(3);
        expect(afterWheel.pageOffset, 'wheel scroll moved past page 0').toBeGreaterThan(0);
        expect(knownAfterWheel, 'rows were measured live during paged wheel scroll').toBeGreaterThan(knownBefore);
        expect(wheelMetas, 'composed scrollCorrection metas were shipped to main thread').toBeGreaterThan(0);

        // --- Phase 2: Drag the scrollbar thumb to a requested row deep in the paged range ---
        const targetRow      = 200,
              extent         = await app.callMethod(viewId, 'getScrollExtent', []),
              viewHeight     = await app.callMethod(viewId, 'getAvailableHeight', []),
              targetLogical  = await app.callMethod(rowGeometryId, 'offsetAt', [targetRow]),
              physicalRange  = CAP - viewHeight,
              logicalRange   = extent - viewHeight,
              targetPhysical = Math.round(targetLogical * physicalRange / logicalRange),
              scrollbarBox   = await page.locator(`#${scrollbarId}`).boundingBox();

        expect(extent).toBeGreaterThan(CAP);
        expect(targetLogical).toBeGreaterThan(CAP);

        await page.mouse.move(scrollbarBox.x + scrollbarBox.width / 2, scrollbarBox.y + 4);
        await page.mouse.down();
        await expect.poll(async () => (await view(['isThumbDragging'])).isThumbDragging, {
            message: 'view enters thumb-drag state',
            timeout: 10000
        }).toBe(true);

        await page.evaluate(({id, value}) => {
            document.getElementById(id).scrollTop = value
        }, {id: scrollbarId, value: targetPhysical});

        await expect.poll(async () => (await view(['pageOffset'])).pageOffset, {
            message: 'thumb drag advances pageOffset deep into the paged range',
            timeout: 10000
        }).toBeGreaterThan(afterWheel.pageOffset);

        await page.mouse.up();
        await expect.poll(async () => (await view(['isThumbDragging'])).isThumbDragging, {
            message: 'view leaves thumb-drag state on mouseup',
            timeout: 10000
        }).toBe(false);

        await assertTopRowMatchesLogical(`thumb drag to row ${targetRow}`);

        const afterDrag      = await view(['pageOffset', 'paged', 'scrollTop']),
              knownAfterDrag = await countMeasured(),
              landedRow      = await app.callMethod(rowGeometryId, 'indexAt', [afterDrag.scrollTop]),
              totalMetas     = await page.evaluate(() => window.__pagedScrollCorrections.length);

        expect(afterDrag.paged).toBe(true);
        expect(afterDrag.pageOffset).toBeGreaterThan(0);
        // Thumb drag lands in the neighborhood of the requested row (measured rows above shift extent slightly as they settle)
        expect(Math.abs(landedRow - targetRow), `thumb drag landed at row ${landedRow} near target ${targetRow}`).toBeLessThanOrEqual(25);

        testInfo.annotations.push({
            type       : 'scroll-correction-rate',
            description: `${wheelMetas} metas over ${Math.round(wheelDistance)}px (${(wheelMetas / (wheelDistance / 1000)).toFixed(2)}/1000px), ${seenPages.size} distinct pages, drag landed at row ${landedRow} (pageOffset ${afterDrag.pageOffset}, totalMetas ${totalMetas})`
        })
    })
});
