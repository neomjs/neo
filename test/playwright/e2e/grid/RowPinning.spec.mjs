import {expect, test} from '../../fixtures.mjs';

test.describe('Desktop (1920x1080): BigData Grid Row Pinning Validation', () => {
    test.use({ viewport: { width: 1920, height: 1080 } });

    test.beforeEach(async ({ page }) => {
        await page.goto('/examples/grid/bigData/index.html');

        // Wait for the grid to be visible
        await page.waitForSelector('.neo-grid-container', { state: 'visible', timeout: 30000 });

        // Wait for the initial data generation to paint rows
        await page.waitForSelector('.neo-grid-body [role="row"]', { state: 'visible', timeout: 30000 });

        const controlsContainer = page.locator('.neo-examples-bigdata-controls-container'),
              controlsButton    = page.locator('.controls-container-button');

        // Open the settings panel and wait for its 250ms slide transition to settle inside the viewport
        await controlsButton.click();
        await expect(controlsContainer).toHaveClass(/neo-expanded/);
        await expect.poll(async () => {
            const box = await controlsContainer.boundingBox();
            return box !== null && Math.round(box.x + box.width) <= 1920
        }, {message: 'the settings panel settled inside the viewport'}).toBe(true);

        // Increase scale to 100k rows via the ComboBox
        // The Neo.mjs ComboBox has an input hint and the actual input. We want the interactive one.
        const rowsInput = page.locator('label:has-text("Amount Rows")').locator('..').locator('.neo-textfield-input').last();

        // Click to open the dropdown
        await rowsInput.click();

        const extentBefore = await page.evaluate(() => document.querySelector('.neo-grid-view')?.scrollHeight ?? 0),
              option100k   = page.locator('.neo-list-item:has-text("100000")');

        // Wait for the list to appear and click the 100000 option
        await expect(option100k).toBeVisible();
        await option100k.click();

        // Wait for the massive data generation to complete. Generation runs in the App
        // Worker and takes as long as it takes; while it runs, the main thread still
        // shows the old dataset's extent — already past 10x the viewport and perfectly
        // still — so neither depth nor stability alone can tell "generating" from
        // "done". The completion state is the extent MOVING off the pre-click value to
        // the new dataset's depth (the same depth the sibling pinning spec asserts of
        // its own setup as a non-vacuity check) and then holding still across
        // consecutive samples.
        let previousExtent = null,
            stableSamples  = 0;

        await expect.poll(async () => {
            const view = await page.evaluate(() => {
                const wrapper = document.querySelector('.neo-grid-view');

                return wrapper ? {depth: wrapper.scrollHeight / wrapper.clientHeight, height: wrapper.scrollHeight} : {depth: 0, height: 0}
            });

            stableSamples  = view.height === previousExtent ? stableSamples + 1 : 0;
            previousExtent = view.height;

            return view.height > extentBefore && view.depth > 10 && stableSamples >= 2
        }, {message: 'the 100k-row generation completed (scroll extent moved to the new dataset and settled)', timeout: 60000, intervals: [500, 1000, 1000]}).toBe(true);

        // Close the settings panel and wait for it to slide back off-viewport
        await controlsButton.click();
        await expect(controlsContainer).not.toHaveClass(/neo-expanded/);
        await expect.poll(async () => {
            const box = await controlsContainer.boundingBox();
            return box !== null && Math.round(box.x) >= 1920
        }, {message: 'the settings panel settled off-viewport'}).toBe(true);
    });

    test('Scroll Telemetry: Visual Blanking and Jitter Detector', async ({ page }) => {
        test.setTimeout(120000);
        await page.mouse.move(960, 540); // Move to center of screen

        const evaluationPromise = page.evaluate(async () => {
            const wrapper       = document.querySelector('.neo-grid-view');
            const content       = document.querySelector('.neo-grid-body');
            let   telemetry     = [];
            let   blankFrames   = 0;
            let   bounces       = 0;
            let   isRunning     = true;
            let   lastFrameRows = [];
            window.__TELEMETRY = [];

            const monitor = () => {
                if (!isRunning) return;

                const wrapperRect = wrapper.getBoundingClientRect();
                const rows        = Array.from(document.querySelectorAll('.neo-grid-row'));

                let isBlank    = false;
                let rowsTop    = 0;
                let rowsBottom = 0;

                if (rows.length === 0) {
                    isBlank = true;
                } else {
                    const rowRects = rows.map(r => r.getBoundingClientRect());
                    rowsTop = Math.min(...rowRects.map(r => r.top));
                    rowsBottom = Math.max(...rowRects.map(r => r.bottom));

                    if (rowsBottom < wrapperRect.top || rowsTop > wrapperRect.bottom) {
                        isBlank = true;
                    } else {
                        // Detect holes/blank areas
                        let topGap    = rowsTop - wrapperRect.top;
                        let bottomGap = wrapperRect.bottom - rowsBottom;
                        if (topGap > 100 || bottomGap > 100) {
                            isBlank = true;
                        }
                    }

                    if (lastFrameRows.length > 0) {
                        const trackingRow = rows.find(r =>
                            lastFrameRows.some(lastR => lastR.id === r.id && lastR.dataset.recordId === r.dataset.recordId)
                        );

                        if (trackingRow && trackingRow.id && window.__TELEMETRY && window.__TELEMETRY.length > 1) {
                            const currentTop    = trackingRow.getBoundingClientRect().top;
                            const lastFrameData = window.__TELEMETRY[window.__TELEMETRY.length - 2] || {};
                            const lastTopObj    = (lastFrameData.rows || []).find(r => r.id === trackingRow.id);

                            if (lastTopObj) {
                                const lastTop       = lastTopObj.top;
                                const lastScrollTop = lastFrameData.wrapperScrollTop || wrapper.scrollTop;
                                const scrollDelta   = wrapper.scrollTop - lastScrollTop;
                                const moveDelta     = currentTop - lastTop;

                                let isBounce = false;
                                // If scrolling down (scrollDelta > 0), row should move up visually (moveDelta <= 0).
                                // If scrolling up (scrollDelta < 0), row should move down visually (moveDelta >= 0).
                                if (scrollDelta > 0 && moveDelta > 2) {
                                    isBounce = true;
                                } else if (scrollDelta < 0 && moveDelta < -2) {
                                    isBounce = true;
                                }

                                if (isBounce && window.__COUNT_BOUNCES !== false) {
                                    bounces++;
                                    const myBody = trackingRow.closest('.neo-grid-body');
                                    window.__DEBUG_BOUNCES = window.__DEBUG_BOUNCES || [];
                                    window.__DEBUG_BOUNCES.push(`Row ${trackingRow.id}: currentTop=${currentTop}, lastTop=${lastTop}, moveDelta=${moveDelta}, wrapperScrollTop=${wrapper.scrollTop}, scrollDelta=${scrollDelta}, bodyId=${myBody ? myBody.id : '?'}, offset=${myBody ? myBody.style.getPropertyValue('--neo-grid-row-pin-offset') : '?'}, transform=${trackingRow.style.transform}`);
                                }
                            }
                        }
                    }

                    lastFrameRows = rows.map(r => ({
                        id     : r.id,
                        dataset: { recordId: r.dataset.recordId },
                        top    : r.getBoundingClientRect().top
                    }));
                    window.__TELEMETRY.push({ rows: lastFrameRows, wrapperScrollTop: wrapper.scrollTop });
                }

                if (isBlank) {
                    blankFrames++;
                    window.__DEBUG_BLANKS = window.__DEBUG_BLANKS || [];
                    window.__DEBUG_BLANKS.push({
                        time     : performance.now(),
                        scrollTop: wrapper.scrollTop,
                        offset   : content.style.getPropertyValue('--neo-grid-row-pin-offset'),
                        rowsTop, rowsBottom,
                        wrapperTop: wrapperRect.top, wrapperBottom: wrapperRect.bottom,
                        numRows   : rows.length
                    });
                }

                if (window.__RESET_METRICS) {
                    blankFrames = 0;
                    bounces = 0;
                    window.__DEBUG_BLANKS = [];
                    window.__DEBUG_BOUNCES = [];
                    window.__RESET_METRICS = false;
                }

                telemetry.push({
                    time     : performance.now(),
                    scrollTop: wrapper.scrollTop,
                    transform: content.style.getPropertyValue('--neo-grid-row-pin-offset'),
                    isBlank,
                    bounces
                });

                requestAnimationFrame(monitor);
            };

            requestAnimationFrame(monitor);

            // Let it run while playwright scrolls. The rAF monitor above is what `blankFrames` and
            // `bounces` are counted from, and both are asserted once `evaluationPromise` is awaited
            // further down — after the wheel profiles have run.
            // wall-clock-under-test: the telemetry window, not a wait for a state change. It has to
            // outlast the whole gesture sequence driven from outside this `page.evaluate`, which is
            // what makes it a duration rather than a condition.
            await new Promise(r => setTimeout(r, 12000));
            isRunning = false;

            return { telemetry, blankFrames, bounces, debugBounces: window.__DEBUG_BOUNCES, debugBlanks: window.__DEBUG_BLANKS };
        });

        console.log('--- Profile 1: Slow Wheel (2-3 rows) ---');
        for(let i=0; i<10; i++) {
            await page.mouse.wheel(0, 100);
            await page.waitForTimeout(100);
        }

        await page.waitForTimeout(500);

        console.log('--- Profile 2: Up/Down Ping-Pong ---');
        for(let i=0; i<5; i++) {
            await page.mouse.wheel(0, 500);
            await page.waitForTimeout(100);
            await page.mouse.wheel(0, -500);
            await page.waitForTimeout(100);
        }

        await page.waitForTimeout(500);

        console.log('--- Profile 3: Accelerated Wheel ---');
        let delta = 100;
        for(let i=0; i<8; i++) {
            await page.mouse.wheel(0, delta);
            delta *= 1.5;
            await page.waitForTimeout(100);
        }

        await page.waitForTimeout(500);

        // --- Authentic Drag Profiles ---

        console.log('--- Profile 4: Authentic High-Frequency Native Drag (100px/sec thumb equivalent) ---');
        const wrappers = page.locator('.neo-grid-view');
        // If there are multiple grid views for any reason, grab the right one
        const wrapperNode = await wrappers.count() > 1 ? wrappers.nth(1) : wrappers.first();
        const box         = await wrapperNode.boundingBox();

        // Emulate the human pointer exactly at the vertical scrollbar thumb location.
        const startX = box.x + box.width - 5;
        const startY = box.y + 40;

        // 1. Position mouse on the thumb
        await page.mouse.move(startX, startY);

        // 2. Start telemetry and press mouse down
        await page.evaluate(() => {
            window.__RESET_METRICS = true;
            return Promise.resolve();
        });
        await page.mouse.down();

        // 3. Perform a 2.5-second continuous smooth drag down by 500 pixels
        await page.mouse.move(startX, startY + 500, { steps: 150 });

        // 4. Ping-Pong back up by 300 pixels
        await page.mouse.move(startX, startY + 200, { steps: 90 });

        // 5. Massive snap drag down to force massive deltaY
        await page.mouse.move(startX, startY + 900, { steps: 20 });

        // 6. Release mouse and finish sequence
        await page.mouse.up();
        await page.waitForTimeout(500);

        console.log('--- Profile 5: OS Compositor Saturation (Raw ScrollTop Flood) ---');
        const saturationMetrics = await page.evaluate(async () => {
            const wrapper   = document.querySelector('.neo-grid-view');
            const scrollbar = document.querySelector('.neo-grid-vertical-scrollbar');
            if(!wrapper || !scrollbar) return {error: 'Grid components not found'};

            window.__RESET_METRICS = true;
            window.__COUNT_BOUNCES = false;
            const box = scrollbar.getBoundingClientRect();
            // Activate the same dedicated scrollbar target that GridRowScrollPinning listens to.
            const evt = new MouseEvent('mousedown', {
                clientX   : box.right - 5,
                clientY   : box.top + 40,
                bubbles   : true,
                cancelable: true
            });
            scrollbar.dispatchEvent(evt);

            let currentScroll = wrapper.scrollTop;
            for (let i = 0; i < 90; i++) {
                currentScroll += 4000;
                wrapper.scrollTop = currentScroll;
                wrapper.dispatchEvent(new Event('scroll'));
                await new Promise(r => requestAnimationFrame(r));
            }

            for (let i = 0; i < 90; i++) {
                currentScroll -= 4000;
                wrapper.scrollTop = Math.max(0, currentScroll);
                wrapper.dispatchEvent(new Event('scroll'));
                await new Promise(r => requestAnimationFrame(r));
            }

            window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
            window.__COUNT_BOUNCES = true;
            return {};
        });

        expect(saturationMetrics?.error).toBeUndefined();

        // wall-clock-under-test: a post-flood settle second inside the telemetry window.
        // The rAF monitor counts blank frames and bounces over elapsed time, so this
        // second is observation time the measurement is made of, not a wait for a state.
        await page.waitForTimeout(1000);

        const { telemetry, blankFrames, bounces, debugBounces, debugBlanks } = await evaluationPromise;

        console.log(`Total Frames Measured: ${telemetry.length}`);
        console.log(`Total Blank Frames (White Flash): ${blankFrames}`);
        console.log(`Total Jitter Bounces Detected: ${bounces}`);
        if (debugBounces && debugBounces.length > 0) {
            console.log('--- DEBUG BOUNCES ---');
            debugBounces.forEach(b => console.log(b));
            console.log('---------------------');
        }
        if (debugBlanks && debugBlanks.length > 0) {
            console.log('--- DEBUG BLANKS ---');
            debugBlanks.forEach(b => console.log(JSON.stringify(b)));
            console.log('---------------------');
        }
        // Assertions
        expect(blankFrames).toBe(0);
        expect(bounces).toBe(0);
    });
});
