import {expect, test}              from '../../fixtures.mjs';
import {attachPageSharedAppWorker} from '../../sharedWorkerAppWorker.mjs';

const URL = '/examples/worker/resonanceTable/index.html';

test.describe('examples/worker/resonanceTable — WebGL2 wave tank, telemetry, share URL, and 3s main-thread freeze proof', () => {
    test.setTimeout(60000);

    test('boots WebGL2 tank, switches presets, streams hydrophone telemetry, round-trips share URL, survives 3s main-thread freeze, and switches theme with zero errors', async ({browser, page}) => {
        const errors = [];

        page.on('console',   msg => msg.type() === 'error' && !msg.location().url.endsWith('/favicon.ico') && errors.push(msg.text()));
        page.on('pageerror', err => errors.push(String(err)));

        await page.setViewportSize({width: 1280, height: 800});
        await page.goto(`${URL}?theme=neo-theme-neo-dark`);

        const benchCanvas = page.locator('.resonance-bench-canvas[data-drawn="true"]');

        await expect(benchCanvas, 'WebGL2 wave tank painted frame 1').toBeVisible({timeout: 30000});
        await expect(page.locator('.resonance-table-viewport')).toHaveClass(/\bneo-theme-neo-dark\b/);
        await expect(page.locator('.resonance-page-clock')).toHaveText(/^Main Thread \d{2}:\d{2}:\d{2}\.\d$/, {timeout: 10000});
        await expect(page.locator('.resonance-worker-badge')).toContainText(/fps · \d+ steps/, {timeout: 15000});

        const worker = await attachPageSharedAppWorker({browser, page});
        expect(worker).toBeTruthy();

        // 1. Non-blank rendered WebGL2 canvas + live hydrophone telemetry updates in App Worker and TelemetryGrid
        const canvasPng = await benchCanvas.screenshot();
        expect(canvasPng.byteLength, 'WebGL2 wave tank canvas renders non-blank interference texture').toBeGreaterThan(4000);

        await expect.poll(async () => worker.evaluate(() => {
            const ctrl = Neo.manager.Instance.find({className: 'Neo.examples.worker.resonanceTable.ViewportController'})[0],
                  tel  = ctrl?.lastTelemetry;

            return {
                activePresetId: ctrl?.activePresetId || null,
                hasSignal     : Boolean(tel?.probes?.some(p => p.rms > 0.001)),
                histLen       : tel?.probes?.[0]?.history?.length || 0,
                probeCount    : tel?.probes?.length || 0,
                stepCount     : tel?.stepCount || 0
            }
        }), {timeout: 15000}).toEqual({
            activePresetId: 'double-slit',
            hasSignal     : true,
            histLen       : expect.any(Number),
            probeCount    : 2,
            stepCount     : expect.any(Number)
        });

        const initialTelemetry = await worker.evaluate(() => {
            const ctrl = Neo.manager.Instance.find({className: 'Neo.examples.worker.resonanceTable.ViewportController'})[0];
            return {
                histLen  : ctrl?.lastTelemetry?.probes?.[0]?.history?.length || 0,
                stepCount: ctrl?.lastTelemetry?.stepCount || 0
            }
        });

        expect(initialTelemetry.histLen,   'rolling hydrophone waveform history populated').toBeGreaterThanOrEqual(16);
        expect(initialTelemetry.stepCount, 'PDE solver advanced past initial seeding').toBeGreaterThan(0);

        await expect(page.locator('.resonance-telemetry-grid .neo-grid-row', {hasText: 'Probe A'})).toContainText(/dB/);
        await expect(page.locator('.resonance-telemetry-grid .neo-grid-row', {hasText: 'Probe B'})).toContainText(/dB/);

        // 2. Preset switching + visualization mode toggle update App Worker scene state cleanly
        await page.getByRole('button', {name: 'Parabolic Focus'}).click();
        await expect.poll(async () => worker.evaluate(() => {
            const ctrl = Neo.manager.Instance.find({className: 'Neo.examples.worker.resonanceTable.ViewportController'})[0];
            return ctrl?.activePresetId
        })).toBe('parabolic-focus');
        await expect(page.locator('.resonance-telemetry-grid')).toContainText('Parabolic Dish');

        await page.getByRole('button', {name: 'Wave Lens'}).click();
        await page.getByRole('button', {name: 'Energy', exact: true}).click();
        await expect.poll(async () => worker.evaluate(() => {
            const ctrl = Neo.manager.Instance.find({className: 'Neo.examples.worker.resonanceTable.ViewportController'})[0];
            return {presetId: ctrl?.activePresetId, vizMode: ctrl?.vizMode}
        })).toEqual({presetId: 'refractive-lens', vizMode: 'energy'});

        // 3. Share URL hash round-trip across full reload
        await page.getByRole('button', {name: 'Copy Share Link'}).click();
        const caption = page.locator('.resonance-preset-caption');
        await expect(caption).toHaveAttribute('data-share-hash', /^#scene=/, {timeout: 10000});

        const shareHash = await caption.getAttribute('data-share-hash');
        await page.goto(`${URL}?theme=neo-theme-neo-dark${shareHash}`);
        await expect(page.locator('.resonance-bench-canvas[data-drawn="true"]')).toBeVisible({timeout: 30000});

        const reloadedWorker = await attachPageSharedAppWorker({browser, page});
        await expect.poll(async () => reloadedWorker.evaluate(() => {
            const ctrl = Neo.manager.Instance.find({className: 'Neo.examples.worker.resonanceTable.ViewportController'})[0];
            return {presetId: ctrl?.activePresetId, vizMode: ctrl?.vizMode}
        })).toEqual({presetId: 'refractive-lens', vizMode: 'energy'});

        // 4. Pause preserves paused solver state and disables Freeze until Play resumes
        const freezeBtn = page.getByRole('button', {name: 'Freeze Main Thread (3s)'});

        await page.getByRole('button', {name: 'Double-Slit'}).click();
        await expect.poll(async () => reloadedWorker.evaluate(() => {
            const ctrl = Neo.manager.Instance.find({className: 'Neo.examples.worker.resonanceTable.ViewportController'})[0];
            return ctrl?.activePresetId
        })).toBe('double-slit');

        await page.getByRole('button', {name: 'Pause'}).click();
        await expect(freezeBtn, 'Freeze button disables while simulation is paused').toBeDisabled();

        const pausedSnap = await reloadedWorker.evaluate(async () => {
            const ctrl   = Neo.manager.Instance.find({className: 'Neo.examples.worker.resonanceTable.ViewportController'})[0],
                  canvas = ctrl?.getReference('bench-canvas'),
                  before = await canvas?.getStats();

            await ctrl.onFreezeClick({component: ctrl.getReference('freeze-btn')});

            const after = await canvas?.getStats();

            return {afterSteps: after?.stepCount || 0, beforeSteps: before?.stepCount || 0, isPlaying: ctrl?.isPlaying}
        });

        expect(pausedSnap.isPlaying,   'Pause state remains intact after declined Freeze').toBe(false);
        expect(pausedSnap.afterSteps,  'PDE stepCount does not advance while paused').toBe(pausedSnap.beforeSteps);

        await page.getByRole('button', {name: 'Play'}).click();
        await expect(freezeBtn, 'Freeze button re-enables once Play resumes').toBeEnabled();

        // 5. Main-thread 3s freeze proof: page rAF stalls while Canvas Worker advances strictly inside proven stall overlap
        const stepsBefore = await reloadedWorker.evaluate(async () => {
            const ctrl   = Neo.manager.Instance.find({className: 'Neo.examples.worker.resonanceTable.ViewportController'})[0],
                  canvas = ctrl?.getReference('bench-canvas'),
                  stats  = await canvas?.getStats();

            return stats?.stepCount || 0
        });

        await page.evaluate(() => {
            window.__resonanceGap = {last: performance.now(), max: 0};
            const tick = now => {
                window.__resonanceGap.max  = Math.max(window.__resonanceGap.max, now - window.__resonanceGap.last);
                window.__resonanceGap.last = now;
                requestAnimationFrame(tick)
            };
            requestAnimationFrame(tick)
        });

        await freezeBtn.click();
        await expect(page.locator('.resonance-preset-caption')).toHaveAttribute('data-freeze-result', /overlapMs/, {timeout: 20000});

        const
            freezeResult = JSON.parse(await page.locator('.resonance-preset-caption').getAttribute('data-freeze-result')),
            pageGap      = await page.evaluate(() => window.__resonanceGap.max);

        expect(freezeResult.blockedMs,   'main thread blocked for the full 3 s window').toBeGreaterThanOrEqual(2900);
        expect(freezeResult.overlapMs,   'proven inside-stall interval [tResolve-blocked, tDispatch+blocked] spans >= 2.4 s').toBeGreaterThanOrEqual(2400);
        expect(pageGap,                  'page requestAnimationFrame stalled during the 3 s main-thread block').toBeGreaterThanOrEqual(2400);
        expect(freezeResult.clockWrites, 'App Worker delivered 10 Hz clock ticks strictly inside the proven stall interval').toBeGreaterThanOrEqual(18);
        expect(freezeResult.clockGap,    'Canvas Worker received App Worker clock continuously with < 800 ms max gap inside stall').toBeLessThan(800);
        expect(freezeResult.blockFrames, 'Canvas Worker painted live WebGL2 frames strictly inside the proven stall interval').toBeGreaterThanOrEqual(12);
        expect(freezeResult.blockSteps,  'Canvas Worker advanced PDE steps strictly inside the proven stall interval').toBeGreaterThanOrEqual(24);
        expect(freezeResult.stepCount,   'cumulative PDE step count advanced past pre-freeze baseline').toBeGreaterThan(stepsBefore);

        // 6. Dark <-> Light ThemeSwitcher transitions cleanly
        await page.locator('.neo-themeswitcher').first().click();
        await expect(page.locator('.resonance-table-viewport')).toHaveClass(/\bneo-theme-neo-light\b/);
        await page.locator('.neo-themeswitcher').first().click();
        await expect(page.locator('.resonance-table-viewport')).toHaveClass(/\bneo-theme-neo-dark\b/);

        expect(errors).toEqual([])
    });

    test('renders cleanly on a phone viewport (390 × 844) without horizontal overflow or console errors', async ({page}) => {
        const errors = [];

        page.on('console',   msg => msg.type() === 'error' && !msg.location().url.endsWith('/favicon.ico') && errors.push(msg.text()));
        page.on('pageerror', err => errors.push(String(err)));

        await page.setViewportSize({width: 390, height: 844});
        await page.goto(`${URL}?theme=neo-theme-neo-dark`);

        await expect(page.locator('.resonance-bench-canvas[data-drawn="true"]')).toBeVisible({timeout: 30000});
        await expect(page.getByRole('button', {name: 'Freeze Main Thread (3s)'})).toBeVisible();
        await expect(page.locator('.resonance-oscilloscope-canvas')).toBeVisible();
        await expect(page.locator('.resonance-telemetry-grid')).toBeVisible();

        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, 'no horizontal overflow on 390 px mobile viewport').toBeLessThanOrEqual(1);

        expect(errors).toEqual([])
    })
});
