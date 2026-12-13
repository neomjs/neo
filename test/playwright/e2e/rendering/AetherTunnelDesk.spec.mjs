import {expect, test}              from '../../fixtures.mjs';
import {attachPageSharedAppWorker} from '../../sharedWorkerAppWorker.mjs';

const URL = '/examples/worker/aetherTunnel/index.html';

/**
 * @summary Measures rendered smoke luminance above the dark canvas background directly from a live `.aether-desk-canvas` frame.
 * @param {Object} targetPage Playwright Page hosting a `.aether-desk-canvas`
 * @returns {Promise<{litFraction: Number, maxExcess: Number, meanExcess: Number}>}
 */
async function measureRenderedDeskSmoke(targetPage) {
    const png = await targetPage.locator('.aether-desk-canvas').screenshot();

    return await targetPage.evaluate(async bytes => {
        const
            blob  = new Blob([new Uint8Array(bytes)], {type: 'image/png'}),
            bmp   = await createImageBitmap(blob),
            probe = document.createElement('canvas');

        probe.width  = 64;
        probe.height = 36;

        const ctx = probe.getContext('2d');
        ctx.drawImage(bmp, 0, 0, probe.width, probe.height);
        bmp.close();

        const data      = ctx.getImageData(0, 0, probe.width, probe.height).data;
        let   sumExcess = 0, litPixels = 0, maxExcess = 0;
        const n         = probe.width * probe.height;

        for (let i = 0; i < data.length; i += 4) {
            const excess = Math.max(0, data[i] - 24) + Math.max(0, data[i + 1] - 48) + Math.max(0, data[i + 2] - 72);

            sumExcess += excess;
            if (excess > maxExcess) maxExcess = excess;
            if (excess > 45) litPixels++
        }

        return {
            litFraction: Number((litPixels / n).toFixed(3)),
            maxExcess  : Math.round(maxExcess),
            meanExcess : Number((sumExcess / (n * 3)).toFixed(2))
        }
    }, [...png])
}

/**
 * @summary Publishes a window's OS frame geometry through `Neo.manager.Window#onWindowPositionChange`
 * so `DeskCoordinator` updates its desktop `viewRect` deterministically across headless Chromium windows.
 * @param {Object} worker Playwright CDP SharedWorker handle
 * @param {String} windowId
 * @param {{chromeTop?: Number, innerHeight: Number, innerWidth: Number, screenLeft: Number, screenTop: Number}} geom
 */
async function moveDeskWindow(worker, windowId, {chromeTop = 44, innerHeight, innerWidth, screenLeft, screenTop}) {
    await worker.evaluate(({chromeTop, innerHeight, innerWidth, screenLeft, screenTop, windowId}) => {
        Neo.manager.Window.onWindowPositionChange({
            innerHeight,
            innerWidth,
            outerHeight   : innerHeight + chromeTop,
            outerWidth    : innerWidth,
            screenLeft,
            screenTop,
            viewportOffset: {x: 0, y: chromeTop},
            windowId
        })
    }, {chromeTop, innerHeight, innerWidth, screenLeft, screenTop, windowId})
}

test.describe('examples/worker/aetherTunnel — Across the Desk multi-window wake and telemetry', () => {
    test.setTimeout(90000);

    test('spawns Wake Chamber, Secondary Obstacle, and detached Telemetry popups sharing workers, propagates wake across desktop gaps, updates live on AoA tilt, and cleans up on popup close', async ({browser, context, page}) => {
        const
            errors      = [],
            watchErrors = target => {
                target.on('console',   msg => msg.type() === 'error' && !msg.location().url.endsWith('/favicon.ico') && errors.push(msg.text()));
                target.on('pageerror', err => errors.push(String(err)))
            };

        watchErrors(page);

        await page.setViewportSize({width: 1280, height: 800});
        await page.goto(`${URL}?theme=neo-theme-neo-dark`);
        await expect(page.locator('.aether-tunnel-canvas')).toBeVisible({timeout: 25000});
        await page.waitForFunction(() => typeof globalThis.Neo?.create === 'function', null, {timeout: 15000});

        const worker = await attachPageSharedAppWorker({browser, page});
        expect(worker).toBeTruthy();

        const popups = [];
        context.on('page', p => {
            watchErrors(p);
            popups.push(p)
        });

        // AC-1: Launch Across the Desk -> spawns Wake Chamber and detached Telemetry sharing App & Canvas Workers
        await page.getByRole('button', {name: 'Across the Desk'}).click();
        await expect(page.locator('.aether-desk-canvas[data-drawn="true"]'), 'Intake DeskCanvas painted').toBeVisible({timeout: 25000});

        await expect.poll(() => Boolean(
            popups.find(p => p.url().includes('desk=wake')) &&
            popups.find(p => p.url().includes('desk=telemetry'))
        ), {timeout: 20000}).toBe(true);

        const
            wakePage = popups.find(p => p.url().includes('desk=wake')),
            telPage  = popups.find(p => p.url().includes('desk=telemetry'));

        try {
            await page.setViewportSize({width: 540, height: 420});
            await wakePage.setViewportSize({width: 420, height: 380});
            await telPage.setViewportSize({width: 560, height: 500});

            await expect(wakePage.locator('.aether-desk-canvas[data-drawn="true"]'), 'Wake Chamber DeskCanvas painted').toBeVisible({timeout: 25000});
            await expect(telPage.locator('.aether-desk-polar'), 'Detached Telemetry PolarCanvas visible').toBeVisible({timeout: 25000});

            // Spawn Secondary Obstacle popup on demand as well (full AC-1 coverage)
            await page.getByRole('button', {name: '+ Obstacle'}).click();
            await expect.poll(() => Boolean(popups.find(p => p.url().includes('desk=obstacle'))), {timeout: 20000}).toBe(true);

            const obsPage = popups.find(p => p.url().includes('desk=obstacle'));
            await obsPage.setViewportSize({width: 420, height: 380});
            await expect(obsPage.locator('.aether-desk-canvas[data-drawn="true"]'), 'Secondary Obstacle DeskCanvas painted').toBeVisible({timeout: 25000});

            // Verify all 4 OS windows share the exact same App SharedWorker instance
            const [wakeWorker, telWorker, obsWorker] = await Promise.all([
                attachPageSharedAppWorker({browser, page: wakePage}),
                attachPageSharedAppWorker({browser, page: telPage}),
                attachPageSharedAppWorker({browser, page: obsPage})
            ]);

            expect(wakeWorker?.targetId).toBe(worker.targetId);
            expect(telWorker?.targetId).toBe(worker.targetId);
            expect(obsWorker?.targetId).toBe(worker.targetId);

            // Wait for all 4 windows to register in DeskCoordinator
            await expect.poll(async () => worker.evaluate(() => {
                const wins = [...Neo.examples.worker.aetherTunnel.DeskCoordinator.windows.values()];
                return wins.length === 4 && wins.filter(w => w.role !== 'telemetry').every(w => w.canvasRect && w.canvasRect.width > 0)
            }), {timeout: 20000}).toBe(true);

            const ids = await worker.evaluate(() => {
                const map = {};
                for (const [winId, entry] of Neo.examples.worker.aetherTunnel.DeskCoordinator.windows.entries()) {
                    map[entry.role] = winId
                }
                return map
            });

            expect(ids.intake).toBeTruthy();
            expect(ids.wake).toBeTruthy();
            expect(ids.obstacle).toBeTruthy();
            expect(ids.telemetry).toBeTruthy();

            // Close Secondary Obstacle first so Intake -> Wake Chamber gap is clean for AC-2 vertical wake sweep
            await obsPage.close();
            await expect.poll(async () => worker.evaluate(() => {
                return Neo.examples.worker.aetherTunnel.DeskCoordinator.windows.size
            }), {timeout: 15000}).toBe(3);

            // Switch to High-Lift / Steep AoA (16°) so strong vortices shed across the desktop gap
            await page.getByRole('button', {name: '+4°'}).click();
            await page.getByRole('button', {name: '+4°'}).click();
            await page.getByRole('button', {name: '+4°'}).click();

            // AC-2: Place Intake (0,0) -> 40 px desktop gap -> Wake Chamber inline downstream (540,0)
            await moveDeskWindow(worker, ids.intake, {chromeTop: 0, innerHeight: 380, innerWidth: 500, screenLeft: 0,   screenTop: 0});
            await moveDeskWindow(worker, ids.wake,   {chromeTop: 0, innerHeight: 380, innerWidth: 420, screenLeft: 540, screenTop: 0});

            await expect.poll(async () => {
                const
                    curl   = parseFloat(await wakePage.locator('.aether-desk-window').getAttribute('data-wake-curl') || '0'),
                    inWake = await wakePage.locator('.aether-desk-window').getAttribute('data-wake-in');

                return curl > 0.15 && inWake === 'true'
            }, {timeout: 20000}).toBe(true);

            // Live Desk Smoke witness: confirm rendered smoke ribbons cross from Intake into the Wake Chamber
            await expect.poll(async () => {
                const [intakeSmoke, wakeSmoke] = await Promise.all([
                    measureRenderedDeskSmoke(page),
                    measureRenderedDeskSmoke(wakePage)
                ]);

                return intakeSmoke.meanExcess > 12 && wakeSmoke.meanExcess > 10 && wakeSmoke.litFraction > 0.2
            }, {timeout: 15000}).toBe(true);

            const
                inlineCurl    = parseFloat(await wakePage.locator('.aether-desk-window').getAttribute('data-wake-curl')),
                inlineDeficit = parseFloat(await wakePage.locator('.aether-desk-window').getAttribute('data-wake-deficit')),
                inlineRect    = await wakePage.locator('.aether-desk-window').getAttribute('data-desk-rect');

            // Slide Wake Chamber vertically out of the wake band -> drops immediately into Calm Laminar
            await moveDeskWindow(worker, ids.wake, {chromeTop: 0, innerHeight: 380, innerWidth: 420, screenLeft: 540, screenTop: 380});

            await expect.poll(async () => {
                return await wakePage.locator('.aether-desk-window').getAttribute('data-desk-rect')
            }, {timeout: 10000}).not.toBe(inlineRect);

            await expect.poll(async () => {
                const
                    curl    = parseFloat(await wakePage.locator('.aether-desk-window').getAttribute('data-wake-curl')    || '99'),
                    deficit = parseFloat(await wakePage.locator('.aether-desk-window').getAttribute('data-wake-deficit') || '99'),
                    regime  = await wakePage.locator('.aether-desk-window').getAttribute('data-wake-regime');

                return curl < inlineCurl * 0.5 && deficit < inlineDeficit && regime === 'Calm Laminar'
            }, {timeout: 25000}).toBe(true);

            // AC-3: Return Wake Chamber inline and tilt Angle of Attack in Window 1 -> updates detached Telemetry & Wake live
            await moveDeskWindow(worker, ids.wake, {chromeTop: 0, innerHeight: 380, innerWidth: 420, screenLeft: 540, screenTop: 0});

            const revBeforeTilt = parseInt(await telPage.locator('.aether-desk-window').getAttribute('data-telemetry-rev') || '0', 10);

            await page.getByRole('button', {name: '+4°'}).click();

            await expect.poll(async () => {
                const
                    angle = await telPage.locator('.aether-desk-window').getAttribute('data-telemetry-angle'),
                    rev   = parseInt(await telPage.locator('.aether-desk-window').getAttribute('data-telemetry-rev') || '0', 10),
                    cl    = await telPage.locator('.aether-desk-window').getAttribute('data-telemetry-cl');

                return angle === '20' && rev > revBeforeTilt && cl !== null
            }, {timeout: 15000}).toBe(true);

            // Record Run inside the detached Telemetry window
            await expect(telPage.getByRole('button', {name: 'Record Run'})).toBeEnabled({timeout: 10000});
            await telPage.getByRole('button', {name: 'Record Run'}).click();
            await expect.poll(async () => {
                return await telPage.locator('.aether-desk-grid .neo-grid-row').count()
            }, {timeout: 10000}).toBeGreaterThanOrEqual(1);

            // AC-4: Closing popups cleanly unregisters them without errors or leaked loops
            await wakePage.close();
            await telPage.close();

            await expect.poll(async () => worker.evaluate(() => {
                return Neo.examples.worker.aetherTunnel.DeskCoordinator.windows.size
            }), {timeout: 15000}).toBe(1);

            await page.getByRole('button', {name: 'Bench'}).click();
            await expect(page.locator('.aether-tunnel-canvas')).toBeVisible({timeout: 15000});
            await expect.poll(async () => worker.evaluate(() => {
                const coord = Neo.examples.worker.aetherTunnel.DeskCoordinator;
                return coord.windows.size === 0 && coord.telemetryTimer === null
            }), {timeout: 15000}).toBe(true);

            expect(errors, 'zero console or page errors across multi-window lifecycle').toEqual([])
        } finally {
            for (const p of popups) {
                if (!p.isClosed()) {
                    await p.close().catch(() => {})
                }
            }
        }
    });

    test('unified WebGL2 GpuFluidSolver stays bounded across airfoil and cylinder regimes and preserves wake desktop Y across remapWorldRect', async ({page}) => {
        await page.goto(`${URL}?theme=neo-theme-neo-dark`);
        await expect(page.locator('.aether-tunnel-canvas')).toBeVisible({timeout: 25000});
        await page.waitForFunction(() => typeof globalThis.Neo?.create === 'function', null, {timeout: 15000});

        // Pause the live Bench loop so its background WebGL2 frames and PolarCanvas VDOM updates never compete on software GL.
        await page.getByRole('button', {name: 'Pause'}).click();

        const report = await page.evaluate(async () => {
            const
                [{default: GpuFluidSolver}, {default: FluidSolver}] = await Promise.all([
                    import('/examples/worker/aetherTunnel/canvas/GpuFluidSolver.mjs'),
                    import('/examples/worker/aetherTunnel/canvas/FluidSolver.mjs')
                ]);

            const
                canvas = new OffscreenCanvas(448, 224),
                gl     = canvas.getContext('webgl2', {alpha: false, antialias: false, depth: false, preserveDrawingBuffer: true});

            if (!gl) {
                return {skipped: true, reason: 'no webgl2'}
            }

            const
                dbg            = gl.getExtension('WEBGL_debug_renderer_info'),
                renderer       = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
                isSoftwareGl   = /swiftshader|llvmpipe|software/i.test(String(renderer || '')),
                stepsPerRegime = isSoftwareGl ? 360 : 7500,
                yieldInterval  = isSoftwareGl ? 30  : 500,
                solver         = Neo.create(GpuFluidSolver, {canvas, gl, withFallbackTex: false});

            if (!solver.setup({probeH: 8, probeW: 16, simH: isSoftwareGl ? 64 : 224, simW: isSoftwareGl ? 128 : 448})) {
                solver.destroy();
                return {skipped: true, reason: 'no float fbo'}
            }

            const
                readField = target => {
                    const buf = new Float32Array(target.width * target.height * 4);
                    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
                    gl.readPixels(0, 0, target.width, target.height, gl.RGBA, gl.FLOAT, buf);
                    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                    return buf
                },
                inject    = (state, aspect) => {
                    const colors = [[0.15, 0.75, 1.0], [0.95, 0.98, 1.0], [1.0, 0.35, 0.85]];
                    for (let i = 0; i < 9; i++) {
                        solver.splat({aspect, pair: state.dye, radius: 0.00035, value: colors[i % 3].map(v => v * 0.024), x: 0.015, y: 0.1 + i * 0.1})
                    }
                };

            try {
                const regimes = [
                    {name: 'airfoil-4',  obstacles: [{angle: 4,  chord: 0.18, cx: 0.22, cy: 0.5, profile: '2412', shape: 'airfoil'}], settings: {obstacle: 'airfoil',  viscosity: 0.35, vorticity: 18, wind: 1.0}, simH: isSoftwareGl ? 64 : 224, simW: isSoftwareGl ? 128 : 448},
                    {name: 'airfoil-16', obstacles: [{angle: 16, chord: 0.18, cx: 0.22, cy: 0.5, profile: '2412', shape: 'airfoil'}], settings: {obstacle: 'airfoil',  viscosity: 0.35, vorticity: 18, wind: 1.0}, simH: isSoftwareGl ? 64 : 128, simW: isSoftwareGl ? 128 : 256},
                    {name: 'cylinder',   obstacles: [{cx: 0.22, cy: 0.5, radius: 0.07, shape: 'cylinder'}],                            settings: {obstacle: 'cylinder', viscosity: 0.35, vorticity: 22, wind: 1.2}, simH: isSoftwareGl ? 64 : 128, simW: isSoftwareGl ? 128 : 256}
                ];
                const stability = [];

                for (const regime of regimes) {
                    const aspect = 2.2;
                    if (solver.state.simW !== regime.simW || solver.state.simH !== regime.simH) {
                        solver.setup({probeH: 8, probeW: 16, simH: regime.simH, simW: regime.simW})
                    }
                    solver.uploadMask(FluidSolver.buildMultiMask({aspect, height: regime.simH, obstacles: regime.obstacles, width: regime.simW}));
                    solver.resetFields(regime.settings.wind);

                    // Hardware GL runs 7,500 fixed 0.016 s steps (120 s); software GL (SwiftShader CI) runs 360 steps (>1 full tunnel transit).
                    for (let i = 0; i < stepsPerRegime; i++) {
                        solver.step({
                            aspect,
                            dt         : 0.016,
                            hasCylinder: regime.settings.obstacle === 'cylinder',
                            injectSmoke: () => inject(solver.state, aspect),
                            settings   : regime.settings
                        });
                        if (i % yieldInterval === yieldInterval - 1) {
                            await new Promise(resolve => setTimeout(resolve, 0))
                        }
                    }

                    const
                        velBuf = readField(solver.state.velocity.read),
                        dyeBuf = readField(solver.state.dye.read);

                    let maxSpeed = 0, maxDye = 0, nonFinite = 0;

                    for (let i = 0; i < velBuf.length; i += 4) {
                        const spd = Math.hypot(velBuf[i], velBuf[i + 1]);
                        const dye = Math.hypot(dyeBuf[i], dyeBuf[i + 1], dyeBuf[i + 2]);
                        if (!Number.isFinite(spd) || !Number.isFinite(dye)) {
                            nonFinite++
                        } else {
                            if (spd > maxSpeed) maxSpeed = spd;
                            if (dye > maxDye) maxDye = dye
                        }
                    }

                    stability.push({
                        maxDye  : Number(maxDye.toFixed(3)),
                        maxSpeed: Number(maxSpeed.toFixed(3)),
                        name    : regime.name,
                        nonFinite
                    })
                }

                // GPU remapWorldRect continuity: expand worldRect downward 520 -> 1040 px and verify wake centerline desktop Y stays pinned
                const
                    remapW     = isSoftwareGl ? 256 : 448,
                    remapH     = isSoftwareGl ? 128 : 224,
                    remapSteps = isSoftwareGl ? 120 : 220;

                solver.setup({probeH: 8, probeW: 16, simH: remapH, simW: remapW});
                const
                    worldBefore = {height: 520, width: 1120, x: 0, y: 0},
                    worldAfter  = {height: 1040, width: 1120, x: 0, y: 0},
                    cylObs      = [{cx: 0.25, cy: 0.5, radius: 0.075, shape: 'cylinder'}],
                    settings    = {obstacle: 'cylinder', viscosity: 0.35, vorticity: 22, wind: 1.4};

                solver.uploadMask(FluidSolver.buildMultiMask({aspect: worldBefore.width / worldBefore.height, height: remapH, obstacles: cylObs, width: remapW}));
                solver.resetFields(settings.wind);

                for (let i = 0; i < remapSteps; i++) {
                    solver.step({
                        aspect     : worldBefore.width / worldBefore.height,
                        dt         : 0.016,
                        hasCylinder: true,
                        injectSmoke: () => inject(solver.state, worldBefore.width / worldBefore.height),
                        settings
                    });
                    if (i % yieldInterval === yieldInterval - 1) {
                        await new Promise(resolve => setTimeout(resolve, 0))
                    }
                }

                const findWakeDesktopY = (velBuf, wr, desktopX) => {
                    const col   = Math.max(0, Math.min(remapW - 1, Math.round(((desktopX - wr.x) / wr.width) * remapW)));
                    let   bestY = null, maxDef = -Infinity;

                    for (let wy = 100; wy <= 420; wy += 4) {
                        const ny  = 1 - (wy - wr.y) / wr.height;
                        const row = Math.max(0, Math.min(remapH - 1, Math.round(ny * (remapH - 1))));
                        const u   = velBuf[(row * remapW + col) * 4];
                        const def = settings.wind - u;
                        if (def > maxDef) {
                            maxDef = def;
                            bestY  = wy
                        }
                    }

                    return {bestY, maxDef: Number(maxDef.toFixed(3))}
                };

                const beforeRemap = findWakeDesktopY(readField(solver.state.velocity.read), worldBefore, 660);

                solver.remapWorldRect({nextWorldRect: worldAfter, prevWorldRect: worldBefore, wind: settings.wind});

                const afterRemap = findWakeDesktopY(readField(solver.state.velocity.read), worldAfter, 660);

                return {afterRemap, beforeRemap, isSoftwareGl, renderer, skipped: false, stability, stepsPerRegime}
            } finally {
                solver.destroy()
            }
        });

        expect(report.skipped, `expected WebGL2 float FBO in Chromium: ${report.reason || ''}`).toBe(false);
        console.log('WebGL2 stability and remap witness:', JSON.stringify(report));

        for (const row of report.stability) {
            expect(row.nonFinite, `${row.name}: zero NaN/Inf after ${report.stepsPerRegime} steps`).toBe(0);
            expect(row.maxSpeed,  `${row.name}: top speed must stay bounded`).toBeLessThanOrEqual(2.5);
            expect(row.maxDye,    `${row.name}: tunnel smoke must remain visible`).toBeGreaterThan(0.05)
        }

        expect(report.beforeRemap.maxDef).toBeGreaterThan(0.2);
        expect(Math.abs(report.afterRemap.bestY - report.beforeRemap.bestY), 'GPU remapWorldRect must keep wake centerline pinned in desktop Y').toBeLessThanOrEqual(14)
    });

    test('Venturi Nozzle carries into Desk mode with active highlight and non-zero Cd, and ?mode=desk keeps Bench alive on return', async ({context, page}) => {
        const
            errors = [],
            popups = [];

        page.on('console',   msg => msg.type() === 'error' && !msg.location().url.endsWith('/favicon.ico') && errors.push(msg.text()));
        page.on('pageerror', err => errors.push(String(err)));
        context.on('page', p => popups.push(p));

        try {
            // Bench -> Venturi Nozzle -> Across the Desk
            await page.setViewportSize({width: 1280, height: 800});
            await page.goto(`${URL}?theme=neo-theme-neo-dark`);
            await expect(page.locator('.aether-tunnel-canvas')).toBeVisible({timeout: 25000});

            await page.getByRole('button', {name: 'Venturi Nozzle'}).click();
            await page.getByRole('button', {name: 'Across the Desk'}).click();
            await expect(page.locator('.aether-desk-canvas[data-drawn="true"]')).toBeVisible({timeout: 25000});

            await expect(page.getByRole('button', {name: 'Venturi'})).toHaveClass(/aether-choice-active/);

            await expect.poll(async () => {
                const text = await page.locator('.aether-desk-pill').textContent() || '';
                const m    = text.match(/Cd\s+([0-9.]+)/);
                return m ? parseFloat(m[1]) : 0
            }, {timeout: 20000}).toBeGreaterThan(0.2);

            await page.getByRole('button', {name: 'Bench'}).click();
            await expect(page.locator('.aether-tunnel-canvas')).toBeVisible({timeout: 15000});

            // Direct ?mode=desk link -> click Bench -> live telemetry pill updates and Record Run enables
            await page.goto(`${URL}?mode=desk&theme=neo-theme-neo-dark`);
            await expect(page.locator('.aether-desk-canvas[data-drawn="true"]')).toBeVisible({timeout: 25000});

            await page.getByRole('button', {name: 'Bench'}).click();
            await expect(page.locator('.aether-tunnel-canvas')).toBeVisible({timeout: 15000});

            await expect.poll(async () => {
                const text = await page.locator('.aether-aero-pill').first().textContent() || '';
                return /Cl\s+-?[0-9.]+\s+·\s+Cd\s+[0-9.]+/.test(text)
            }, {timeout: 20000}).toBe(true);

            await expect(page.getByRole('button', {name: 'Record Run'})).toBeEnabled({timeout: 15000});
            expect(errors).toEqual([])
        } finally {
            for (const p of popups) {
                if (!p.isClosed()) {
                    await p.close().catch(() => {})
                }
            }
        }
    })
});
