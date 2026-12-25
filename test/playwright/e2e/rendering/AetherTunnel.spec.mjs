import {expect, test}              from '../../fixtures.mjs';
import {attachPageSharedAppWorker} from '../../sharedWorkerAppWorker.mjs';
import {readGlState}               from '../utils/glState.mjs';

const URL = '/examples/worker/aetherTunnel/index.html';

test.describe('examples/worker/aetherTunnel — WebGL2 wind tunnel, telemetry, share URL, and 3s main-thread freeze proof', () => {
    test.setTimeout(60000);

    test('boots WebGL2 tunnel, switches obstacles/modes, updates Cl/Cd telemetry, round-trips share URL, preserves Pause, and survives 3s main-thread freeze', async ({page, browser}) => {
        const errors = [];

        page.on('console',   msg => msg.type() === 'error' && !msg.location().url.endsWith('/favicon.ico') && errors.push(msg.text()));
        page.on('pageerror', err => errors.push(String(err)));

        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(`${URL}?theme=neo-theme-neo-dark`);

        const tunnelCanvas = page.locator('.aether-tunnel-canvas[data-drawn="true"]'),
              polarCanvas  = page.locator('.aether-polar-canvas[data-drawn="true"]'),
              viewport     = page.locator('.aether-tunnel-viewport');

        await expect(tunnelCanvas, 'WebGL2 wind tunnel painted frame 1').toBeVisible({timeout: 30000});
        await expect(polarCanvas,  'Lift/Drag polar plot painted frame 1').toBeVisible({timeout: 30000});
        await expect(viewport).toHaveClass(/\bneo-theme-neo-dark\b/);
        await expect(page.locator('.aether-page-clock')).toContainText(/Main Thread \d\d:\d\d:\d\d\.\d/, {timeout: 15000});
        await expect(page.locator('.aether-worker-badge')).toContainText(/Canvas Worker · \d+ fps · \d+ steps/, {timeout: 15000});

        const worker = await attachPageSharedAppWorker({browser, page});
        expect(worker).toBeTruthy();

        // Verify non-blank composited OffscreenCanvas pixels (at least two distinct luminance levels)
        const png      = await tunnelCanvas.screenshot(),
              nonBlank = await page.evaluate(async bytes => {
                  const
                      blob  = new Blob([new Uint8Array(bytes)], {type: 'image/png'}),
                      bmp   = await createImageBitmap(blob),
                      probe = document.createElement('canvas');

                  probe.width  = 64;
                  probe.height = 36;

                  const ctx = probe.getContext('2d');
                  ctx.drawImage(bmp, 0, 0, probe.width, probe.height);
                  bmp.close();

                  const data = ctx.getImageData(0, 0, probe.width, probe.height).data;
                  let   min  = 255, max = 0;

                  for (let i = 0; i < data.length; i += 4) {
                      const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
                      if (lum < min) min = lum;
                      if (lum > max) max = lum
                  }

                  return max - min >= 16
              }, [...png]);
        expect(nonBlank, 'wind tunnel canvas renders non-blank visual flow').toBe(true);

        // 1. Switch obstacles & visualization modes and confirm worker state tracks them
        await page.getByRole('button', {name: 'Cylinder', exact: true}).click();
        await page.getByRole('button', {name: 'Vorticity Curl', exact: true}).click();
        await expect.poll(async () => worker.evaluate(() => {
            const vp = Neo.manager.Instance.find({className: 'Neo.examples.worker.aetherTunnel.Viewport'})[0];
            return {mode: vp?.settings?.mode, obstacle: vp?.settings?.obstacle}
        })).toEqual({mode: 'vorticity', obstacle: 'cylinder'});

        // 2. Switch back to Airfoil + Smoke Streamlines, read initial Cl/Cd, then move AoA via Deep Stall preset
        await page.getByRole('button', {name: 'Airfoil', exact: true}).click();
        await page.getByRole('button', {name: 'Smoke Streamlines', exact: true}).click();

        const aeroReadout = page.locator('.aether-aero-pill');
        await expect(aeroReadout).toContainText(/Cl -?\d+\.\d+ · Cd -?\d+\.\d+/, {timeout: 20000});

        const lowAoaTelemetry = await worker.evaluate(() => {
            const vp = Neo.manager.Instance.find({className: 'Neo.examples.worker.aetherTunnel.Viewport'})[0];
            return {angle: vp?.settings?.angle, cl: vp?.latestTelemetry?.cl, cd: vp?.latestTelemetry?.cd}
        });

        await page.getByRole('button', {name: 'Deep Stall 22°', exact: true}).click();
        await expect.poll(async () => worker.evaluate(() => {
            const vp = Neo.manager.Instance.find({className: 'Neo.examples.worker.aetherTunnel.Viewport'})[0];
            return {
                angle    : vp?.settings?.angle,
                available: vp?.latestTelemetry?.available === true,
                cd       : vp?.latestTelemetry?.cd,
                cl       : vp?.latestTelemetry?.cl,
                revMatch : vp?.latestTelemetry?.settingsRevision === vp?.settingsRevision
            }
        }), {timeout: 20000}).toMatchObject({angle: 22, available: true, revMatch: true});

        const highAoaTelemetry = await worker.evaluate(() => {
            const vp = Neo.manager.Instance.find({className: 'Neo.examples.worker.aetherTunnel.Viewport'})[0];
            return {cl: vp?.latestTelemetry?.cl, cd: vp?.latestTelemetry?.cd}
        });
        expect(
            highAoaTelemetry.cl !== lowAoaTelemetry.cl || highAoaTelemetry.cd !== lowAoaTelemetry.cd,
            'Cl/Cd telemetry responds when Angle of Attack changes'
        ).toBe(true);

        // 3. URL hash share round-trip preserves obstacle, AoA, and mode on reload
        await page.getByRole('button', {name: 'Velocity Magnitude', exact: true}).click();
        await expect.poll(async () => worker.evaluate(() => {
            const vp = Neo.manager.Instance.find({className: 'Neo.examples.worker.aetherTunnel.Viewport'})[0];
            return vp?.settings?.mode
        })).toBe('velocity');

        await page.getByRole('button', {name: 'Copy Share Link', exact: true}).click();
        const hint = page.locator('.aether-hint');
        await expect(hint).toHaveAttribute('data-share-hash', /^#aether=/, {timeout: 10000});
        const shareHash = await hint.getAttribute('data-share-hash');

        await page.goto(`${URL}?theme=neo-theme-neo-dark${shareHash}`);
        await expect(tunnelCanvas).toBeVisible({timeout: 30000});

        const reloadedWorker = await attachPageSharedAppWorker({browser, page});
        await expect.poll(async () => reloadedWorker.evaluate(() => {
            const vp = Neo.manager.Instance.find({className: 'Neo.examples.worker.aetherTunnel.Viewport'})[0];
            return {angle: vp?.settings?.angle, mode: vp?.settings?.mode, obstacle: vp?.settings?.obstacle}
        })).toEqual({angle: 22, mode: 'velocity', obstacle: 'airfoil'});

        // 4. Pause disables Freeze and declines direct invocation without unpausing
        const freezeBtn = page.getByRole('button', {name: 'Freeze Main Thread (3s)', exact: true});
        await expect(freezeBtn).toBeEnabled();

        await page.getByRole('button', {name: 'Pause', exact: true}).click();
        await expect(freezeBtn, 'Freeze button disables while tunnel is paused').toBeDisabled();

        const pausedSnap = await reloadedWorker.evaluate(async () => {
            const vp     = Neo.manager.Instance.find({className: 'Neo.examples.worker.aetherTunnel.Viewport'})[0],
                  ctrl   = vp?.getController(),
                  canvas = vp?.getReference('tunnel'),
                  before = await canvas?.getStats();

            await ctrl.onFreezeClick({component: vp.getReference('freeze-btn')});

            const after = await canvas?.getStats();

            return {afterSteps: after?.steps || 0, beforeSteps: before?.steps || 0, playing: vp?.settings?.playing}
        });

        expect(pausedSnap.playing,    'Pause state remains intact after declined Freeze').toBe(false);
        expect(pausedSnap.afterSteps, 'Solver steps do not advance while paused').toBe(pausedSnap.beforeSteps);

        await page.getByRole('button', {name: 'Play', exact: true}).click();
        await expect(freezeBtn, 'Freeze button re-enables once Play resumes').toBeEnabled();

        // 5. Main-thread 3s freeze proof: page rAF stalls while Canvas Worker steps & paints strictly inside proven overlap
        const stepsBefore = await reloadedWorker.evaluate(async () => {
            const vp     = Neo.manager.Instance.find({className: 'Neo.examples.worker.aetherTunnel.Viewport'})[0],
                  canvas = vp?.getReference('tunnel'),
                  stats  = await canvas?.getStats();

            return stats?.steps || 0
        });

        await page.evaluate(() => {
            window.__aetherGap = {last: performance.now(), max: 0};
            const tick = now => {
                window.__aetherGap.max  = Math.max(window.__aetherGap.max, now - window.__aetherGap.last);
                window.__aetherGap.last = now;
                requestAnimationFrame(tick)
            };
            requestAnimationFrame(tick)
        });

        await freezeBtn.click();
        await expect(hint).toHaveAttribute('data-freeze-result', /overlapMs/, {timeout: 20000});

        const
            freezeResult = JSON.parse(await hint.getAttribute('data-freeze-result')),
            pageGap      = await page.evaluate(() => window.__aetherGap.max);

        expect(freezeResult.blockedMs,   'main thread blocked for the full 3 s window').toBeGreaterThanOrEqual(2900);
        expect(freezeResult.overlapMs,   'proven inside-stall interval [tResolve-blocked, tDispatch+blocked] spans >= 2.4 s').toBeGreaterThanOrEqual(2400);
        expect(pageGap,                  'page requestAnimationFrame stalled during the 3 s main-thread block').toBeGreaterThanOrEqual(2400);
        expect(freezeResult.clockWrites, 'App Worker delivered 10 Hz clock ticks strictly inside the proven stall interval').toBeGreaterThanOrEqual(18);
        expect(freezeResult.clockGap,    'Canvas Worker received App Worker clock continuously with < 800 ms max gap inside stall').toBeLessThan(800);
        expect(freezeResult.blockFrames, 'Canvas Worker painted live WebGL2 frames strictly inside the proven stall interval').toBeGreaterThanOrEqual(10);
        expect(freezeResult.blockSteps,  'Canvas Worker advanced Navier-Stokes steps strictly inside the proven stall interval').toBeGreaterThanOrEqual(10);
        expect(freezeResult.stepCount,   'cumulative solver step count advanced past pre-freeze baseline').toBeGreaterThan(stepsBefore);

        // 6. Dark <-> Light ThemeSwitcher transitions cleanly
        await page.locator('.neo-themeswitcher').first().click();
        await expect(viewport).toHaveClass(/\bneo-theme-neo-light\b/);
        await page.locator('.neo-themeswitcher').first().click();
        await expect(viewport).toHaveClass(/\bneo-theme-neo-dark\b/);

        expect(errors).toEqual([])
    });

    test('reads lift that grows with the angle and a steady stall state once the flow settled', async ({page, browser}) => {
        test.setTimeout(180000);

        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(`${URL}?theme=neo-theme-neo-dark`);
        await expect(page.locator('.aether-tunnel-canvas[data-drawn="true"]')).toBeVisible({timeout: 30000});

        const
            worker  = await attachPageSharedAppWorker({browser, page}),
            {state} = await readGlState(page),
            // Solver steps of 0.016 s. A GPU covers 6 s to 26 s of flow. Software GL draws about 10 steps a second in CI,
            // so it reads a short window right after the flow has separated, where both readings already tell right from wrong.
            [first, last] = state === 'accelerated' ? [375, 1625] : [125, 175],
            settledRun    = async (preset, angle) => {
                await page.getByRole('button', {name: preset, exact: true}).click();

                const samples = await worker.evaluate(async ({angle, first, last}) => {
                    const
                        vp   = Neo.manager.Instance.find({className: 'Neo.examples.worker.aetherTunnel.Viewport'})[0],
                        wait = () => new Promise(resolve => setTimeout(resolve, 100)),
                        list = [];

                    // The step count restarts with the preset, so a reading at its angle rules out the previous run's count
                    while (vp.latestTelemetry?.angle !== angle) {
                        await wait()
                    }

                    for (let steps = 0; steps < last; await wait()) {
                        ({steps} = await vp.getReference('tunnel').getStats());

                        if (steps >= first) {
                            const {cl, stall} = vp.latestTelemetry;
                            list.push({cl, stall})
                        }
                    }

                    return list
                }, {angle, first, last});

                return {
                    medianCl: samples.map(sample => sample.cl).sort((a, b) => a - b)[samples.length >> 1],
                    stalled : samples.filter(sample => sample.stall).length / samples.length
                }
            };

        const {fallback} = await worker.evaluate(() =>
            Neo.manager.Instance.find({className: 'Neo.examples.worker.aetherTunnel.Viewport'})[0].getReference('tunnel').getStats());

        expect(fallback, 'runs on the WebGL2 solver').toBe(false);

        const
            highLift = await settledRun('High-Lift 12°', 12),
            cruise   = await settledRun('Cruise 4°', 4),
            stall    = await settledRun('Deep Stall 22°', 22);

        expect(cruise.stalled,   'Cruise never reads STALL').toBe(0);
        expect(highLift.stalled, 'High-Lift never reads STALL').toBe(0);
        expect(stall.stalled,    'Deep Stall always reads STALL').toBe(1);
        expect(cruise.medianCl,   'cambered airfoil lifts at 4°').toBeGreaterThan(0);
        expect(highLift.medianCl, 'and lifts more at 12°').toBeGreaterThan(cruise.medianCl)
    });

    test('renders cleanly on a phone viewport (390 × 844) without horizontal overflow or console errors', async ({page}) => {
        const errors = [];

        page.on('console',   msg => msg.type() === 'error' && !msg.location().url.endsWith('/favicon.ico') && errors.push(msg.text()));
        page.on('pageerror', err => errors.push(String(err)));

        await page.setViewportSize({width: 390, height: 844});
        await page.goto(`${URL}?theme=neo-theme-neo-dark`);

        await expect(page.locator('.aether-tunnel-canvas[data-drawn="true"]')).toBeVisible({timeout: 30000});
        await expect(page.getByRole('button', {name: 'Freeze Main Thread (3s)', exact: true})).toBeVisible();
        await expect(page.locator('.aether-polar-canvas')).toBeVisible();
        await expect(page.locator('.aether-telemetry-grid')).toBeVisible();

        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, 'no horizontal overflow on 390 px mobile viewport').toBeLessThanOrEqual(1);

        expect(errors).toEqual([])
    })
});
