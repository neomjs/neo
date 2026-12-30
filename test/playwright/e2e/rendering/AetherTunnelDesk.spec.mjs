import {expect, test}                                      from '../../fixtures.mjs';
import {attachPageSharedAppWorker, attachPageSharedWorker} from '../../sharedWorkerAppWorker.mjs';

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

/**
 * @summary Waits until the Canvas SharedWorker's `DeskRenderer` reflects the latest `DeskCoordinator`
 * `settingsRevision`, `worldRect`, and optional window `viewRect` so deterministic steps run against synced geometry.
 * @param {Object} appWorker
 * @param {Object} canvasWorker
 * @param {String} [trackedWindowId]
 */
async function waitForDeskStateSynced(appWorker, canvasWorker, trackedWindowId = null) {
    const expected = await appWorker.evaluate(winId => {
        const
            coord = Neo.examples.worker.aetherTunnel.DeskCoordinator,
            entry = winId ? coord.windows.get(winId) : null;

        return {
            settingsRevision: coord.settingsRevision,
            trackedCanvasId : entry?.canvasId || null,
            trackedViewRect : entry?.viewRect ? {...entry.viewRect} : null,
            worldRect       : coord.worldRect ? {...coord.worldRect} : null
        }
    }, trackedWindowId);

    await expect.poll(() => canvasWorker.evaluate(exp => {
        const renderer = Neo.examples.worker.aetherTunnel.canvas.DeskRenderer;

        if (!renderer || renderer.settingsRevision !== exp.settingsRevision) {
            return false
        }

        if (exp.worldRect) {
            const wr = renderer.worldRect;

            if (!wr || wr.x !== exp.worldRect.x || wr.y !== exp.worldRect.y ||
                wr.width !== exp.worldRect.width || wr.height !== exp.worldRect.height) {
                return false
            }
        }

        if (exp.trackedCanvasId && exp.trackedViewRect) {
            const vr = renderer.surfaces.get(exp.trackedCanvasId)?.viewRect;

            if (!vr || vr.x !== exp.trackedViewRect.x || vr.y !== exp.trackedViewRect.y ||
                vr.width !== exp.trackedViewRect.width || vr.height !== exp.trackedViewRect.height) {
                return false
            }
        }

        return true
    }, expected), {timeout: 10000}).toBe(true)
}

/**
 * @summary Pauses `DeskRenderer`'s wall-clock loop, advances fixed `0.016 s` solver steps inside the
 * Canvas SharedWorker without intermediate blits (stopping early once an optional `stopRule` holds),
 * samples and paints one frame, and flushes telemetry into the App Worker.
 * @param {Object}  appWorker
 * @param {Object}  canvasWorker
 * @param {Number}  maxSteps
 * @param {Object}  [options]
 * @param {Number}  [options.checkEvery=0]
 * @param {Number}  [options.minSteps=0]
 * @param {Boolean} [options.restartLoop=false]
 * @param {Object}  [options.stopRule=null]
 */
async function stepDeskSimulation(appWorker, canvasWorker, maxSteps, {
    checkEvery  = 0,
    minSteps    = 0,
    restartLoop = false,
    stopRule    = null
} = {}) {
    await canvasWorker.evaluate(async ({checkEvery, maxSteps, minSteps, resume, stopRule}) => {
        const
            renderer = Neo.examples.worker.aetherTunnel.canvas.DeskRenderer,
            ruleMet  = () => {
                if (!stopRule) return false;

                if (stopRule.kind === 'inline-wake') {
                    const m = renderer.windowMetrics?.[stopRule.windowId];
                    return Boolean(m && m.inWake && m.peakCurl > 0.25)
                }

                if (stopRule.kind === 'calm-flush') {
                    const m = renderer.windowMetrics?.[stopRule.windowId];
                    return Boolean(
                        m &&
                        m.regime === 'Calm Laminar' &&
                        m.peakCurl < stopRule.inlineCurl * 0.45 &&
                        m.velocityDeficit < stopRule.inlineDeficit
                    )
                }

                if (stopRule.kind === 'venturi-cd') {
                    return (renderer.lastTelemetry?.cd || 0) > 0.25
                }

                return false
            };

        renderer.stopLoop();
        renderer.ensureMaster();

        let sampled = false;

        for (let i = 0; i < maxSteps; i++) {
            if (renderer.fallback) {
                renderer.stepCpu(0.016);
                renderer.steps++
            } else {
                renderer.stepGpu(0.016)
            }

            sampled = false;

            const done = i + 1;

            if (stopRule && checkEvery > 0 && done >= minSteps && done % checkEvery === 0) {
                renderer.sampleDeskTelemetry(performance.now());
                sampled = true;

                if (ruleMet()) {
                    break
                }
            }

            if (done % 20 === 0) {
                await new Promise(resolve => setTimeout(resolve, 0))
            }
        }

        const now = performance.now();

        if (!sampled) {
            renderer.sampleDeskTelemetry(now)
        }
        renderer.renderFrame(now, false);

        if (resume) {
            renderer.startLoop()
        }
    }, {checkEvery, maxSteps, minSteps, resume: restartLoop, stopRule});

    await appWorker.evaluate(() => Neo.examples.worker.aetherTunnel.DeskCoordinator.pollTelemetry())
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

        const worker       = await attachPageSharedAppWorker({browser, page}),
              canvasWorker = await attachPageSharedWorker({browser, name: 'canvas', page});

        expect(worker).toBeTruthy();
        expect(canvasWorker).toBeTruthy();

        const popups = [];
        context.on('page', p => {
            watchErrors(p);
            popups.push(p)
        });

        try {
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

            // All 3 Desk canvases proved live rendering; pause background rAF while wiring deterministic geometry steps
            // so software GL (SwiftShader) does not burn CPU or shed stray obstacle vortices during popup checks.
            await canvasWorker.evaluate(() => Neo.examples.worker.aetherTunnel.canvas.DeskRenderer?.stopLoop());

            // Verify all 4 OS windows share the exact same App & Canvas SharedWorker instances
            const [wakeWorker, telWorker, obsWorker, wakeCanvasWorker] = await Promise.all([
                attachPageSharedAppWorker({browser, page: wakePage}),
                attachPageSharedAppWorker({browser, page: telPage}),
                attachPageSharedAppWorker({browser, page: obsPage}),
                attachPageSharedWorker({browser, name: 'canvas', page: wakePage})
            ]);

            try {
                expect(wakeWorker?.targetId).toBe(worker.targetId);
                expect(telWorker?.targetId).toBe(worker.targetId);
                expect(obsWorker?.targetId).toBe(worker.targetId);
                expect(wakeCanvasWorker?.targetId).toBe(canvasWorker.targetId)
            } finally {
                await Promise.all([
                    wakeWorker?.close(),
                    telWorker?.close(),
                    obsWorker?.close(),
                    wakeCanvasWorker?.close()
                ])
            }

            // Wait for all 4 windows to register in DeskCoordinator
            await expect.poll(async () => worker.evaluate(() => {
                const wins = [...Neo.examples.worker.aetherTunnel.DeskCoordinator.windows.getRange()];
                return wins.length === 4 && wins.filter(w => w.role !== 'telemetry').every(w => w.canvasRect && w.canvasRect.width > 0)
            }), {timeout: 20000}).toBe(true);

            const ids = await worker.evaluate(() => {
                const map = {};
                for (const entry of Neo.examples.worker.aetherTunnel.DeskCoordinator.windows.getRange()) {
                    map[entry.role] = entry.windowId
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
                return Neo.examples.worker.aetherTunnel.DeskCoordinator.windows.count
            }), {timeout: 15000}).toBe(3);

            // Switch to High-Lift / Steep AoA (16°) so strong vortices shed across the desktop gap
            await page.getByRole('button', {name: '+4°'}).click();
            await page.getByRole('button', {name: '+4°'}).click();
            await page.getByRole('button', {name: '+4°'}).click();

            // AC-2: Place Intake (0,0) -> 40 px desktop gap -> Wake Chamber inline downstream (540,0)
            await moveDeskWindow(worker, ids.intake, {chromeTop: 0, innerHeight: 380, innerWidth: 500, screenLeft: 0,   screenTop: 0});
            await moveDeskWindow(worker, ids.wake,   {chromeTop: 0, innerHeight: 380, innerWidth: 420, screenLeft: 540, screenTop: 0});

            await waitForDeskStateSynced(worker, canvasWorker, ids.wake);
            await stepDeskSimulation(worker, canvasWorker, 90, {
                checkEvery: 12,
                minSteps  : 36,
                stopRule  : {kind: 'inline-wake', windowId: ids.wake}
            });

            await expect.poll(async () => {
                const
                    curl   = parseFloat(await wakePage.locator('.aether-desk-window').getAttribute('data-wake-curl') || '0'),
                    inWake = await wakePage.locator('.aether-desk-window').getAttribute('data-wake-in');

                return curl > 0.15 && inWake === 'true'
            }, {timeout: 10000}).toBe(true);

            // Live Desk Smoke witness: confirm rendered smoke ribbons cross from Intake into the Wake Chamber
            const [intakeSmoke, wakeSmoke] = await Promise.all([
                measureRenderedDeskSmoke(page),
                measureRenderedDeskSmoke(wakePage)
            ]);

            expect(intakeSmoke.meanExcess, 'Intake DeskCanvas rendered smoke').toBeGreaterThan(12);
            expect(wakeSmoke.meanExcess,   'Wake Chamber DeskCanvas rendered smoke').toBeGreaterThan(10);
            expect(wakeSmoke.litFraction,  'Wake Chamber DeskCanvas smoke coverage').toBeGreaterThan(0.2);

            const
                inlineCurl    = parseFloat(await wakePage.locator('.aether-desk-window').getAttribute('data-wake-curl')),
                inlineDeficit = parseFloat(await wakePage.locator('.aether-desk-window').getAttribute('data-wake-deficit')),
                inlineRect    = await wakePage.locator('.aether-desk-window').getAttribute('data-desk-rect');

            // Slide Wake Chamber vertically out of the wake band -> drops into Calm Laminar across deterministic steps
            await moveDeskWindow(worker, ids.wake, {chromeTop: 0, innerHeight: 380, innerWidth: 420, screenLeft: 540, screenTop: 380});

            await waitForDeskStateSynced(worker, canvasWorker, ids.wake);
            await stepDeskSimulation(worker, canvasWorker, 160, {
                checkEvery: 12,
                minSteps  : 12,
                stopRule  : {inlineCurl, inlineDeficit, kind: 'calm-flush', windowId: ids.wake}
            });

            await expect.poll(async () => {
                return await wakePage.locator('.aether-desk-window').getAttribute('data-desk-rect')
            }, {timeout: 10000}).not.toBe(inlineRect);

            await expect.poll(async () => {
                const
                    curl    = parseFloat(await wakePage.locator('.aether-desk-window').getAttribute('data-wake-curl')    || '99'),
                    deficit = parseFloat(await wakePage.locator('.aether-desk-window').getAttribute('data-wake-deficit') || '99'),
                    regime  = await wakePage.locator('.aether-desk-window').getAttribute('data-wake-regime');

                return curl < inlineCurl * 0.5 && deficit < inlineDeficit && regime === 'Calm Laminar'
            }, {timeout: 10000}).toBe(true);

            // AC-3: Return Wake Chamber inline and tilt Angle of Attack in Window 1 -> updates detached Telemetry & Wake live
            await moveDeskWindow(worker, ids.wake, {chromeTop: 0, innerHeight: 380, innerWidth: 420, screenLeft: 540, screenTop: 0});

            const revBeforeTilt = parseInt(await telPage.locator('.aether-desk-window').getAttribute('data-telemetry-rev') || '0', 10);

            await page.getByRole('button', {name: '+4°'}).click();
            await waitForDeskStateSynced(worker, canvasWorker, ids.wake);
            await stepDeskSimulation(worker, canvasWorker, 4, {restartLoop: true});

            await expect.poll(async () => {
                const
                    angle = await telPage.locator('.aether-desk-window').getAttribute('data-telemetry-angle'),
                    rev   = parseInt(await telPage.locator('.aether-desk-window').getAttribute('data-telemetry-rev') || '0', 10),
                    cl    = await telPage.locator('.aether-desk-window').getAttribute('data-telemetry-cl');

                return angle === '20' && rev > revBeforeTilt && cl !== null
            }, {timeout: 10000}).toBe(true);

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
                return Neo.examples.worker.aetherTunnel.DeskCoordinator.windows.count
            }), {timeout: 15000}).toBe(1);

            await page.getByRole('button', {name: 'Bench'}).click();
            await expect(page.locator('.aether-tunnel-canvas')).toBeVisible({timeout: 15000});
            await expect.poll(async () => worker.evaluate(() => {
                const coord = Neo.examples.worker.aetherTunnel.DeskCoordinator;
                return coord.windows.count === 0 && coord.telemetryTimer === null
            }), {timeout: 15000}).toBe(true);

            expect(errors, 'zero console or page errors across multi-window lifecycle').toEqual([])
        } finally {
            await canvasWorker?.close();
            await worker?.close();

            for (const p of popups) {
                if (!p.isClosed()) {
                    await p.close().catch(() => {})
                }
            }
        }
    });

    test('unified WebGL2 GpuFluidSolver stays bounded across airfoil and cylinder regimes and preserves wake desktop Y across remapWorldRect', async ({page}) => {
        // Isolate standalone OffscreenCanvas WebGL2 solver verification from the live Bench viewport so
        // ViewportController's 10 Hz page-clock VDOM updates (neo-label-1) and the Bench CanvasWorker
        // WebGL2 context cannot wedge or contend with software-GL bursts on the Main thread.
        await page.route('**/aether-gpu-harness.html', route => route.fulfill({
            body       : '<!DOCTYPE html><html><body></body></html>',
            contentType: 'text/html',
            status     : 200
        }));
        await page.goto('/examples/worker/aetherTunnel/aether-gpu-harness.html');

        const report = await page.evaluate(async () => {
            await import('/src/Neo.mjs');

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
                stepsPerRegime = isSoftwareGl ? 180 : 7500,
                yieldInterval  = isSoftwareGl ? 10  : 100,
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

                    // Hardware GL runs 7,500 fixed 0.016 s steps (120 s); software GL (SwiftShader CI) runs 180 steps (>1 chord transit).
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

    test('Venturi Nozzle carries into Desk mode with active highlight and non-zero Cd, and ?mode=desk keeps Bench alive on return', async ({browser, context, page}) => {
        const
            errors = [],
            popups = [];

        let appWorker    = null,
            canvasWorker = null;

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

            appWorker    = await attachPageSharedAppWorker({browser, page});
            canvasWorker = await attachPageSharedWorker({browser, name: 'canvas', page});
            expect(appWorker).toBeTruthy();
            expect(canvasWorker).toBeTruthy();

            await waitForDeskStateSynced(appWorker, canvasWorker);
            await stepDeskSimulation(appWorker, canvasWorker, 30, {
                checkEvery : 6,
                minSteps   : 6,
                restartLoop: true,
                stopRule   : {kind: 'venturi-cd'}
            });

            await canvasWorker.close();
            await appWorker.close();
            canvasWorker = null;
            appWorker    = null;

            await expect.poll(async () => {
                const text = await page.locator('.aether-desk-pill').textContent() || '';
                const m    = text.match(/Cd\s+([0-9.]+)/);
                return m ? parseFloat(m[1]) : 0
            }, {timeout: 10000}).toBeGreaterThan(0.2);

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
            await canvasWorker?.close();
            await appWorker?.close();

            for (const p of popups) {
                if (!p.isClosed()) {
                    await p.close().catch(() => {})
                }
            }
        }
    })
});
