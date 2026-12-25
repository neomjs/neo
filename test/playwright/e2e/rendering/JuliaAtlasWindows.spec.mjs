import {expect, test}              from '../../fixtures.mjs';
import {attachPageSharedAppWorker} from '../../sharedWorkerAppWorker.mjs';
import {countPixelsUnlikeDominant} from '../utils/pngPixels.mjs';

const URL = '/examples/component/juliaAtlas/index.html?theme=neo-theme-julia-dark';

test.describe('examples/component/juliaAtlas — Multi-Window SharedWorker Portal', () => {
    test.setTimeout(60000);

    test('detaches Julia plane into Window B sharing workers, syncs landmarks, drags, and theme live, and restores split mode on close', async ({browser, page}) => {
        const errors      = [];
        const watchErrors = target => {
            target.on('console', msg => {
                if (msg.type() === 'error' && !msg.location().url.endsWith('/favicon.ico')) {
                    errors.push(msg.text())
                }
            });
            target.on('pageerror', err => errors.push(String(err)))
        };

        watchErrors(page);

        await page.setViewportSize({width: 1280, height: 840});
        await page.goto(URL);

        const mainCanvas = page.locator('.neo-julia-atlas-canvas[data-drawn="true"]');
        await expect(mainCanvas, 'Window A split canvas painted').toBeVisible({timeout: 25000});

        const worker = await attachPageSharedAppWorker({browser, page});
        expect(worker, 'Window A attached to SharedWorker App Worker').toBeTruthy();

        let popup       = null,
            popupWorker = null;

        try {
            // Confirm Window A paints real fractal pixels before detaching
            await expect.poll(
                async () => countPixelsUnlikeDominant(await mainCanvas.screenshot()).unlike,
                {timeout: 15000}
            ).toBeGreaterThan(500);

            const detachBtn = page.getByRole('button', {name: 'Detach Julia Plane'});
            await expect(detachBtn).toBeVisible();

            // Detach Julia plane into Window B
            [popup] = await Promise.all([
                page.waitForEvent('popup'),
                detachBtn.click()
            ]);

            watchErrors(popup);
            await popup.waitForURL(/view=julia/, {timeout: 15000});
            expect(popup.url()).toContain('ownerWindowId=');

            await popup.setViewportSize({width: 640, height: 640});

            const popupViewport = popup.locator('.neo-julia-atlas-companion-viewport');
            const popupCanvas   = popup.locator('.neo-julia-atlas-canvas[data-drawn="true"]');

            await expect(popupViewport, 'Window B companion viewport mounted').toBeVisible({timeout: 25000});
            await expect(popupCanvas, 'Window B Julia canvas painted').toBeVisible({timeout: 25000});
            await expect(popup.locator('.neo-julia-atlas-title')).toHaveText('Julia Plane');

            // Verify both windows share the exact same SharedWorker App Worker instance
            popupWorker = await attachPageSharedAppWorker({browser, page: popup});
            expect(popupWorker?.targetId, 'Window B shares Window A App SharedWorker').toBe(worker.targetId);
            await popupWorker.close();
            popupWorker = null;

            // Verify Window A switched to full-bleed Mandelbrot mode without unmounting
            await expect(page.getByRole('button', {name: 'Re-dock Julia'})).toBeVisible({timeout: 10000});

            await expect.poll(() => worker.evaluate(() => {
                const coord   = Neo.examples.component.juliaAtlas.AtlasCoordinator;
                const session = [...coord.sessions.values()][0];
                const canvas  = session && coord.getCanvas(session.owner);
                return {
                    companionCount: coord.windows.size,
                    ownerMode     : canvas?.mode || null
                }
            }), {timeout: 10000}).toEqual({companionCount: 2, ownerMode: 'mandelbrot'});

            // Verify BOTH Window A and Window B render rich non-blank fractal pixels
            await expect.poll(
                async () => countPixelsUnlikeDominant(await mainCanvas.screenshot()).unlike,
                {timeout: 15000}
            ).toBeGreaterThan(500);

            await expect.poll(
                async () => countPixelsUnlikeDominant(await popupCanvas.screenshot()).unlike,
                {timeout: 15000}
            ).toBeGreaterThan(500);

            const beforeLandmarkPng = await popupCanvas.screenshot();

            // Switching a landmark in Window A updates Window B's HUD and repaints Window B's Julia plane
            await page.getByRole('button', {name: 'Cantor Dust'}).click();
            await expect(popup.locator('.neo-julia-atlas-status')).toContainText('Cantor dust', {timeout: 10000});
            await expect(popup.locator('.neo-julia-atlas-coords')).toContainText('0.3550', {timeout: 10000});

            await expect.poll(
                async () => !(await popupCanvas.screenshot()).equals(beforeLandmarkPng),
                {timeout: 10000}
            ).toBe(true);

            // Dragging c in Window A's Mandelbrot plane updates Window B live
            const coordsBeforeDrag = await popup.locator('.neo-julia-atlas-coords').textContent();
            const box              = await mainCanvas.boundingBox();

            expect(box).toBeTruthy();
            await page.mouse.move(box.x + box.width * 0.42, box.y + box.height * 0.46);
            await page.mouse.down();
            await page.mouse.move(box.x + box.width * 0.56, box.y + box.height * 0.34, {steps: 6});
            await page.mouse.up();

            await expect.poll(
                async () => popup.locator('.neo-julia-atlas-coords').textContent(),
                {timeout: 10000}
            ).not.toBe(coordsBeforeDrag);

            // Hover Scrub in Window A drives Window B live without holding mouse buttons
            const coordsBeforeHover = await popup.locator('.neo-julia-atlas-coords').textContent();
            await page.getByRole('button', {name: 'Hover Scrub'}).click();
            await page.mouse.move(box.x + box.width * 0.32, box.y + box.height * 0.58, {steps: 4});

            await expect.poll(
                async () => popup.locator('.neo-julia-atlas-coords').textContent(),
                {timeout: 10000}
            ).not.toBe(coordsBeforeHover);

            // Theme toggle in Window A synchronizes Window B's theme live
            const mainViewport = page.locator('.neo-julia-atlas-viewport');
            await expect(mainViewport).toHaveClass(/neo-theme-julia-dark/);
            await expect(popupViewport).toHaveClass(/neo-theme-julia-dark/);

            await page.locator('.neo-julia-atlas-theme-switcher').click();
            await expect(mainViewport).toHaveClass(/neo-theme-julia-light/, {timeout: 15000});
            await expect(popupViewport).toHaveClass(/neo-theme-julia-light/, {timeout: 15000});

            // Closing Window B cleanly restores Window A back to split mode with zero errors
            await popup.close();
            popup = null;

            await expect(page.getByRole('button', {name: 'Detach Julia Plane'})).toBeVisible({timeout: 10000});

            await expect.poll(() => worker.evaluate(() => {
                const coord   = Neo.examples.component.juliaAtlas.AtlasCoordinator;
                const session = [...coord.sessions.values()][0];
                const canvas  = session && coord.getCanvas(session.owner);
                return {
                    ownerMode  : canvas?.mode || null,
                    windowCount: coord.windows.size
                }
            }), {timeout: 10000}).toEqual({ownerMode: 'split', windowCount: 1});

            await expect.poll(
                async () => countPixelsUnlikeDominant(await mainCanvas.screenshot()).unlike,
                {timeout: 15000}
            ).toBeGreaterThan(500);

            expect(errors, 'zero console or page errors across multi-window lifecycle').toEqual([])
        } finally {
            if (popupWorker) {
                await popupWorker.close().catch(() => {})
            }
            if (popup && !popup.isClosed()) {
                await popup.close().catch(() => {})
            }
            await worker?.close().catch(() => {})
        }
    });

    test('closes Window B cleanly when Window A reloads or closes, and allows one fresh detach after reload', async ({browser, context}) => {
        const errors      = [];
        const watchErrors = target => {
            target.on('console', msg => {
                if (msg.type() === 'error' && !msg.location().url.endsWith('/favicon.ico')) {
                    errors.push(msg.text())
                }
            });
            target.on('pageerror', err => errors.push(String(err)))
        };

        const mainPage = await context.newPage();
        watchErrors(mainPage);

        let popup1 = null,
            popup2 = null,
            worker = null;

        try {
            await mainPage.setViewportSize({width: 1280, height: 840});
            await mainPage.goto(URL);

            const mainCanvas = mainPage.locator('.neo-julia-atlas-canvas[data-drawn="true"]');
            await expect(mainCanvas, 'Window A painted before reload test').toBeVisible({timeout: 25000});

            const detachBtn = mainPage.getByRole('button', {name: 'Detach Julia Plane'});
            await expect(detachBtn).toBeVisible();

            [popup1] = await Promise.all([
                mainPage.waitForEvent('popup'),
                detachBtn.click()
            ]);

            watchErrors(popup1);
            await popup1.waitForURL(/view=julia/, {timeout: 15000});
            await expect(popup1.locator('.neo-julia-atlas-canvas[data-drawn="true"]')).toBeVisible({timeout: 25000});
            await expect(mainPage.getByRole('button', {name: 'Re-dock Julia'})).toBeVisible({timeout: 10000});

            // Reloading Window A MUST close Window B cleanly with no orphan popup left behind
            const popup1Closed = popup1.waitForEvent('close', {timeout: 15000});
            await mainPage.reload();
            await popup1Closed;
            expect(popup1.isClosed(), 'Window B closed on Window A reload').toBe(true);
            popup1 = null;

            await expect(mainCanvas, 'Window A repainted in split mode after reload').toBeVisible({timeout: 25000});
            await expect(detachBtn, 'Window A restored Detach button after reload').toBeVisible({timeout: 10000});

            worker = await attachPageSharedAppWorker({browser, page: mainPage});
            expect(worker).toBeTruthy();

            await expect.poll(() => worker.evaluate(() => {
                const coord = Neo.examples.component.juliaAtlas.AtlasCoordinator;
                return {sessions: coord.sessions.size, windows: coord.windows.size}
            }), {timeout: 10000}).toEqual({sessions: 1, windows: 1});

            // Detaching again after reload opens ONE fresh Window B without duplicating
            [popup2] = await Promise.all([
                mainPage.waitForEvent('popup'),
                detachBtn.click()
            ]);

            watchErrors(popup2);
            await popup2.waitForURL(/view=julia/, {timeout: 15000});
            await expect(popup2.locator('.neo-julia-atlas-canvas[data-drawn="true"]')).toBeVisible({timeout: 25000});

            await expect.poll(() => worker.evaluate(() => {
                const coord = Neo.examples.component.juliaAtlas.AtlasCoordinator;
                return {sessions: coord.sessions.size, windows: coord.windows.size}
            }), {timeout: 10000}).toEqual({sessions: 1, windows: 2});

            // Closing Window A MUST also close the fresh Window B cleanly
            await worker.close();
            worker = null;

            const popup2Closed = popup2.waitForEvent('close', {timeout: 15000});
            await mainPage.close();
            await popup2Closed;
            expect(popup2.isClosed(), 'Window B closed on Window A close').toBe(true);
            popup2 = null;

            expect(errors, 'zero console or page errors across reload and close teardown').toEqual([])
        } finally {
            if (worker) {
                await worker.close().catch(() => {})
            }
            if (popup1 && !popup1.isClosed()) {
                await popup1.close().catch(() => {})
            }
            if (popup2 && !popup2.isClosed()) {
                await popup2.close().catch(() => {})
            }
            if (!mainPage.isClosed()) {
                await mainPage.close().catch(() => {})
            }
        }
    })
});
