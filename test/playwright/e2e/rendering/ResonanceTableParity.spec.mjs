/**
 * @file test/playwright/e2e/rendering/ResonanceTableParity.spec.mjs
 * @summary Differential GPU (`STEP_FS` WebGL2 `RGBA16F`) vs CPU (`WaveSolver#stepCpu`) parity test running
 * on a real Chromium WebGL2 context across identical initial state, medium (obstacles, refractive lens,
 * absorbing sponge), emitters (interior + boundary-adjacent), pointer impulses, multi-substep evolution,
 * and `clearWave()`.
 */

import {expect, test} from '../../fixtures.mjs';

test.describe('examples/worker/resonanceTable — GPU vs CPU PDE differential parity', () => {
    test.setTimeout(30000);

    test('WaveSolver GPU STEP_FS and CPU stepCpu match across boundaries, obstacles, lens, sponge, emitters, impulse, multi-substep, and clearWave', async ({page}) => {
        const errors = [];
        page.on('console',   msg => msg.type() === 'error' && !msg.location().url.endsWith('/favicon.ico') && errors.push(msg.text()));
        page.on('pageerror', err => errors.push(String(err)));

        await page.goto('/examples/worker/resonanceTable/index.html');
        await expect(page.locator('.resonance-bench-canvas')).toBeVisible({timeout: 15000});
        await page.waitForFunction(() => typeof globalThis.Neo?.gatekeep === 'function', null, {timeout: 15000});

        const result = await page.evaluate(async () => {
            const {default: WaveSolver} = await import('/examples/worker/resonanceTable/canvas/WaveSolver.mjs');

            const canvas = document.createElement('canvas');
            canvas.width  = 64;
            canvas.height = 40;
            const gl = canvas.getContext('webgl2', {alpha: false, antialias: false});

            if (!gl) {
                return {skipped: 'no-webgl2'}
            }

            const hasFloat = Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
            if (!hasFloat) {
                return {skipped: 'no-float-fbo'}
            }

            const W       = 64,
                  H       = 40,
                  count   = W * H,
                  compile = ({fsSrc, gl: ctx, vsSrc}) => {
                      const vs   = ctx.createShader(ctx.VERTEX_SHADER),
                            fs   = ctx.createShader(ctx.FRAGMENT_SHADER),
                            prog = ctx.createProgram();
                      ctx.shaderSource(vs, vsSrc);
                      ctx.compileShader(vs);
                      ctx.shaderSource(fs, fsSrc);
                      ctx.compileShader(fs);
                      ctx.attachShader(prog, vs);
                      ctx.attachShader(prog, fs);
                      ctx.linkProgram(prog);
                      ctx.deleteShader(vs);
                      ctx.deleteShader(fs);
                      return prog
                  };

            const gpu = Neo.create(WaveSolver);
            const cpu = Neo.create(WaveSolver);

            gpu.setup({compileProgram: compile, forceCpu: false, gl, gridH: H, gridW: W});
            cpu.setup({compileProgram: compile, forceCpu: true,  gl, gridH: H, gridW: W});

            if (!gpu.useGpuFbo || cpu.useGpuFbo) {
                gpu.release();
                cpu.release();
                return {error: `unexpected backend flags gpu=${gpu.useGpuFbo} cpu=${cpu.useGpuFbo}`}
            }

            // Scene exercising every medium class + boundary-adjacent emitter:
            // - Double-slit baffle (solid obstacle)
            // - Biconvex refractive glass lens (n = 1.75)
            // - Parabolic mirror (curved obstacle)
            // - Interior emitter + boundary-adjacent emitter (hits x=0..3 and sponge border)
            const elements = [
                {amplitude: 1.30, frequency: 0.42, id: 'em-int', kind: 'emitter', phase: 0.2, radius: 22, x: 180, y: 310},
                {amplitude: 1.15, frequency: 0.35, id: 'em-edge', kind: 'emitter', phase: 1.1, radius: 24, x: 25,  y: 35},
                {angle: 0, id: 'baffle-1', kind: 'baffle', length: 420, slitCount: 2, slitGap: 110, slitWidth: 50, thickness: 28, x: 420, y: 310},
                {angle: 12, height: 260, id: 'lens-1', kind: 'lens', refractiveIndex: 1.75, width: 130, x: 640, y: 310},
                {angle: 0, aperture: 260, depth: 75, id: 'mirror-1', kind: 'mirror', thickness: 24, x: 860, y: 310}
            ];

            // Exercise lower damping clamp (0.0001 < 0.0005 floor) + sponge upper damping.
            gpu.damping = 0.0001;
            cpu.damping = 0.0001;

            gpu.syncScene(elements);
            cpu.syncScene(elements);

            // Seed identical non-zero initial state across ALL cells (including boundaries and obstacle overlap!).
            const initTex = new Float32Array(count * 4);

            for (let y = 0; y < H; y++) {
                for (let x = 0; x < W; x++) {
                    const idx = y * W + x;
                    const u0  = Math.sin(x * 0.27 + y * 0.19) * 0.45;
                    const up0 = Math.cos(x * 0.21 - y * 0.23) * 0.35;
                    const en0 = u0 * u0 * 0.5;

                    cpu.cpuCurr[idx]   = u0;
                    cpu.cpuPrev[idx]   = up0;
                    cpu.cpuEnergy[idx] = en0;

                    initTex[idx * 4]     = u0;
                    initTex[idx * 4 + 1] = up0;
                    initTex[idx * 4 + 2] = en0;
                    initTex[idx * 4 + 3] = u0 - up0
                }
            }

            // Upload exact initial state into gpu ping-pong state texture (RGBA32F->RGBA16F via FLOAT upload).
            gl.bindTexture(gl.TEXTURE_2D, gpu.stateTexs[gpu.pingIdx]);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, W, H, gl.RGBA, gl.FLOAT, initTex);

            // Add strong pointer impulse near the boundary/emitter to exercise impulse geometry + post-injection clamp.
            const impulse = {radius: 36, strength: 2.2, x: 185, y: 305};
            gpu.addImpulse(impulse);
            cpu.addImpulse(impulse);

            const readGpuState = () => {
                const out = new Float32Array(count * 4);
                gl.bindFramebuffer(gl.FRAMEBUFFER, gpu.fbos[gpu.pingIdx]);
                gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, out);
                gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                return out
            };

            const compareAll = label => {
                const gpuOut   = readGpuState();
                let   maxDiffU = 0,
                    maxDiffPrev     = 0,
                    maxDiffEnergy   = 0,
                    maxDiffVel      = 0,
                    maxBoundaryDiff = 0,
                    maxObstacleDiff = 0,
                    maxLensDiff     = 0,
                    maxSpongeDiff   = 0,
                    nonZeroCells    = 0,
                    obstacleCells   = 0,
                    lensCells       = 0,
                    spongeCells     = 0;

                for (let y = 0; y < H; y++) {
                    for (let x = 0; x < W; x++) {
                        const idx   = y * W + x;
                        const mIdx  = idx * 4;
                        const gU    = gpuOut[mIdx];
                        const gPrev = gpuOut[mIdx + 1];
                        const gEn   = gpuOut[mIdx + 2];
                        const gVel  = gpuOut[mIdx + 3];

                        const cU    = cpu.cpuCurr[idx];
                        const cPrev = cpu.cpuPrev[idx];
                        const cEn   = cpu.cpuEnergy[idx];
                        const cVel  = cU - cPrev;

                        const dU   = Math.abs(gU - cU);
                        const dP   = Math.abs(gPrev - cPrev);
                        const dE   = Math.abs(gEn - cEn);
                        const dV   = Math.abs(gVel - cVel);
                        const dMax = Math.max(dU, dP, dE, dV);

                        if (dU > maxDiffU) maxDiffU = dU;
                        if (dP > maxDiffPrev) maxDiffPrev = dP;
                        if (dE > maxDiffEnergy) maxDiffEnergy = dE;
                        if (dV > maxDiffVel) maxDiffVel = dV;

                        if (Math.abs(cU) > 0.01) nonZeroCells++;

                        const isBoundary = x === 0 || x === W - 1 || y === 0 || y === H - 1;
                        if (isBoundary && dMax > maxBoundaryDiff) maxBoundaryDiff = dMax;

                        if (cpu.mediumData[mIdx] > 127) {
                            obstacleCells++;
                            if (dMax > maxObstacleDiff) maxObstacleDiff = dMax
                        }
                        if (cpu.mediumData[mIdx + 3] === 170) {
                            lensCells++;
                            if (dMax > maxLensDiff) maxLensDiff = dMax
                        }
                        if (cpu.mediumData[mIdx + 2] > 0 && cpu.mediumData[mIdx] <= 127) {
                            spongeCells++;
                            if (dMax > maxSpongeDiff) maxSpongeDiff = dMax
                        }
                    }
                }

                return {
                    label,
                    lensCells,
                    maxBoundaryDiff,
                    maxDiffEnergy,
                    maxDiffPrev,
                    maxDiffU,
                    maxDiffVel,
                    maxLensDiff,
                    maxObstacleDiff,
                    maxSpongeDiff,
                    nonZeroCells,
                    obstacleCells,
                    spongeCells,
                    stepCountGpu: gpu.stepCount,
                    stepCountCpu: cpu.stepCount
                }
            };

            // Stage 1: single substep (with pointer impulse + boundary/obstacle initial state).
            gpu.step(1);
            cpu.step(1);
            const after1 = compareAll('after-1-substep-with-impulse');

            // Stage 2: multi-substep wave propagation (5 more substeps = 6 total) + second boundary impulse.
            const edgeImpulse = {radius: 28, strength: 1.8, x: 15, y: 15};
            gpu.addImpulse(edgeImpulse);
            cpu.addImpulse(edgeImpulse);
            gpu.step(5);
            cpu.step(5);
            const after6 = compareAll('after-6-substeps-with-edge-impulse');

            // Stage 3: clearWave resets both backends identically to zero.
            gpu.clearWave();
            cpu.clearWave();
            const afterClear = compareAll('after-clearWave');

            gpu.release();
            cpu.release();

            return {after1, after6, afterClear}
        });

        expect(result.error, result.error).toBeUndefined();
        expect(result.skipped, `WebGL2 float FBO required: ${result.skipped}`).toBeUndefined();

        // Confirm every physics region was actually populated and active during the differential run.
        expect(result.after1.nonZeroCells).toBeGreaterThan(100);
        expect(result.after1.obstacleCells).toBeGreaterThan(20);
        expect(result.after1.lensCells).toBeGreaterThan(20);
        expect(result.after1.spongeCells).toBeGreaterThan(100);

        // Tight HALF_FLOAT parity across ALL 4 channels and EVERY region after 1 substep (with impulse) and 6 substeps.
        for (const stage of [result.after1, result.after6]) {
            expect(stage.stepCountGpu).toBe(stage.stepCountCpu);
            expect(stage.maxDiffU, `${stage.label} u`).toBeLessThan(0.015);
            expect(stage.maxDiffPrev, `${stage.label} uPrev`).toBeLessThan(0.015);
            expect(stage.maxDiffEnergy, `${stage.label} energy`).toBeLessThan(0.015);
            expect(stage.maxDiffVel, `${stage.label} vel`).toBeLessThan(0.02);
            expect(stage.maxBoundaryDiff, `${stage.label} boundary`).toBeLessThan(0.015);
            expect(stage.maxObstacleDiff, `${stage.label} obstacle`).toBe(0);
            expect(stage.maxLensDiff, `${stage.label} lens`).toBeLessThan(0.015);
            expect(stage.maxSpongeDiff, `${stage.label} sponge`).toBeLessThan(0.015)
        }

        // clearWave leaves exact 0 across every cell on both backends.
        expect(result.afterClear.nonZeroCells).toBe(0);
        expect(result.afterClear.maxDiffU).toBe(0);
        expect(result.afterClear.maxDiffPrev).toBe(0);
        expect(result.afterClear.maxDiffEnergy).toBe(0);
        expect(result.afterClear.maxDiffVel).toBe(0);
        expect(result.afterClear.stepCountGpu).toBe(0);
        expect(result.afterClear.stepCountCpu).toBe(0);
        expect(errors, `unexpected browser errors: ${errors.join('; ')}`).toEqual([])
    })
});
