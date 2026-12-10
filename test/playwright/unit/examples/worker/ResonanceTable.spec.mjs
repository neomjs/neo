/**
 * @file test/playwright/unit/examples/worker/ResonanceTable.spec.mjs
 * @summary Unit regression coverage for Resonance Table:
 * - `BenchCanvas#pushScene` and `ViewportController#applyPreset` preserving `clearWave` across not-ready and ready paths;
 * - `WaveSolver#stepCpu` boundary stencil, damping clamps, post-injection clamping, obstacle zeroing, emitter cap, and `clearWave`;
 * - `BenchRenderer` + `WaveSolver` WebGL buffer/VAO/program/shader/texture/framebuffer cleanup symmetry across `clearGraph → reinit → clearGraph`.
 */

import {setup} from '../../../setup.mjs';

setup({appConfig: {name: 'ResonanceTableUnitTest'}});

import {expect, test}     from '@playwright/test';
import Neo                from '../../../../../src/Neo.mjs';
import * as core          from '../../../../../src/core/_export.mjs';
import BenchCanvas        from '../../../../../examples/worker/resonanceTable/BenchCanvas.mjs';
import Presets            from '../../../../../examples/worker/resonanceTable/Presets.mjs';
import ViewportController from '../../../../../examples/worker/resonanceTable/ViewportController.mjs';
import BenchRenderer      from '../../../../../examples/worker/resonanceTable/canvas/BenchRenderer.mjs';
import WaveSolver         from '../../../../../examples/worker/resonanceTable/canvas/WaveSolver.mjs';

/**
 * @summary Creates a counting mock WebGL2RenderingContext tracking every created and deleted resource handle.
 * @param {Object} [options={}]
 * @param {Boolean} [options.floatExt=true] Whether `EXT_color_buffer_float` is exposed.
 * @param {Number|null} [options.failFboAt=null] 1-based FBO creation index at which `checkFramebufferStatus` returns incomplete.
 * @returns {{gl: Object, liveCounts: Function, stats: Object}}
 */
function createTrackingGl({failFboAt = null, floatExt = true} = {}) {
    let nextId       = 1,
        fboCreateNum = 0;

    const
        live = {
            buffers     : new Set(),
            framebuffers: new Set(),
            programs    : new Set(),
            shaders     : new Set(),
            textures    : new Set(),
            vertexArrays: new Set()
        },
        created = {
            buffers     : 0,
            framebuffers: 0,
            programs    : 0,
            shaders     : 0,
            textures    : 0,
            vertexArrays: 0
        },
        deleted = {
            buffers     : 0,
            framebuffers: 0,
            programs    : 0,
            shaders     : 0,
            textures    : 0,
            vertexArrays: 0
        },
        alloc = (kind, prefix) => {
            const handle = {id: `${prefix}-${nextId++}`, kind};
            live[kind].add(handle);
            created[kind]++;
            return handle
        },
        free = (kind, handle) => {
            if (!handle) {
                throw new Error(`delete called with null/undefined for ${kind}`)
            }
            if (!live[kind].has(handle)) {
                throw new Error(`double or unknown delete for ${kind}: ${JSON.stringify(handle)}`)
            }
            live[kind].delete(handle);
            deleted[kind]++
        };

    const gl = {
        ARRAY_BUFFER        : 0x8892,
        BLEND               : 0x0BE2,
        CLAMP_TO_EDGE       : 0x812F,
        COLOR_ATTACHMENT0   : 0x8CE0,
        COLOR_BUFFER_BIT    : 0x4000,
        COMPILE_STATUS      : 0x8B81,
        DYNAMIC_DRAW        : 0x88E8,
        FLOAT               : 0x1406,
        FRAGMENT_SHADER     : 0x8B30,
        FRAMEBUFFER         : 0x8D40,
        FRAMEBUFFER_COMPLETE: 0x8CD5,
        HALF_FLOAT          : 0x140B,
        LINEAR              : 0x2601,
        LINK_STATUS         : 0x8B82,
        ONE_MINUS_SRC_ALPHA : 0x0303,
        RGBA                : 0x1908,
        RGBA16F             : 0x881A,
        RGBA8               : 0x8058,
        SRC_ALPHA           : 0x0302,
        STATIC_DRAW         : 0x88E4,
        TEXTURE0            : 0x84C0,
        TEXTURE1            : 0x84C1,
        TEXTURE_2D          : 0x0DE1,
        TEXTURE_MAG_FILTER  : 0x2800,
        TEXTURE_MIN_FILTER  : 0x2801,
        TEXTURE_WRAP_S      : 0x2802,
        TEXTURE_WRAP_T      : 0x2803,
        TRIANGLES           : 0x0004,
        TRIANGLE_STRIP      : 0x0005,
        UNSIGNED_BYTE       : 0x1401,
        VERTEX_SHADER       : 0x8B31,

        activeTexture          : () => {},
        attachShader           : () => {},
        bindBuffer             : () => {},
        bindFramebuffer        : () => {},
        bindTexture            : () => {},
        bindVertexArray        : () => {},
        blendFunc              : () => {},
        bufferData             : () => {},
        checkFramebufferStatus : () => (failFboAt !== null && fboCreateNum === failFboAt) ? 0x8CD6 : 0x8CD5,
        clear                  : () => {},
        clearColor             : () => {},
        compileShader          : () => {},
        createBuffer           : () => alloc('buffers', 'buf'),
        createFramebuffer      : () => { fboCreateNum++; return alloc('framebuffers', 'fbo') },
        createProgram          : () => alloc('programs', 'prog'),
        createShader           : () => alloc('shaders', 'shader'),
        createTexture          : () => alloc('textures', 'tex'),
        createVertexArray      : () => alloc('vertexArrays', 'vao'),
        deleteBuffer           : handle => free('buffers', handle),
        deleteFramebuffer      : handle => free('framebuffers', handle),
        deleteProgram          : handle => free('programs', handle),
        deleteShader           : handle => free('shaders', handle),
        deleteTexture          : handle => free('textures', handle),
        deleteVertexArray      : handle => free('vertexArrays', handle),
        disable                : () => {},
        drawArrays             : () => {},
        enable                 : () => {},
        enableVertexAttribArray: () => {},
        framebufferTexture2D   : () => {},
        getExtension           : name => (floatExt && name === 'EXT_color_buffer_float') ? {} : null,
        getProgramInfoLog      : () => '',
        getProgramParameter    : () => true,
        getShaderInfoLog       : () => '',
        getShaderParameter     : () => true,
        getUniformLocation     : (_, name) => ({uniform: name}),
        linkProgram            : () => {},
        shaderSource           : () => {},
        texImage2D             : () => {},
        texParameteri          : () => {},
        texSubImage2D          : () => {},
        uniform1f              : () => {},
        uniform1i              : () => {},
        uniform2f              : () => {},
        uniform4f              : () => {},
        uniform4fv             : () => {},
        useProgram             : () => {},
        vertexAttribPointer    : () => {},
        viewport               : () => {}
    };

    const liveCounts = () => ({
        buffers     : live.buffers.size,
        framebuffers: live.framebuffers.size,
        programs    : live.programs.size,
        shaders     : live.shaders.size,
        textures    : live.textures.size,
        vertexArrays: live.vertexArrays.size
    });

    return {gl, liveCounts, stats: {created, deleted}}
}

test.describe('Resonance Table — BenchCanvas clearWave preservation', () => {
    /**
     * @summary Builds a real `BenchCanvas` instance wired to a recording renderer stub.
     * @param {Boolean} isCanvasReady
     * @returns {{calls: Object, canvas: Object}}
     */
    function createCanvasHost(isCanvasReady) {
        const calls = {
            clearWave    : [],
            setPlaying   : [],
            setScene     : [],
            setSimOptions: [],
            setTheme     : [],
            whenDrawn    : []
        };

        const rendererStub = {
            clearWave    : async args => calls.clearWave.push(args),
            pause        : async () => {},
            setPlaying   : async args => calls.setPlaying.push(args),
            setScene     : async args => calls.setScene.push(args),
            setSimOptions: async args => calls.setSimOptions.push(args),
            setTheme     : async args => calls.setTheme.push(args),
            whenDrawn    : async args => calls.whenDrawn.push(args)
        };

        const canvas = Neo.create(BenchCanvas, {
            appName  : 'ResonanceTableUnitTest',
            initAsync: async () => {},
            windowId : 1
        });

        Object.defineProperty(canvas, 'renderer', {
            configurable: true,
            value       : rendererStub
        });

        if (isCanvasReady) {
            canvas.isCanvasReady = true
        }

        return {calls, canvas}
    }

    test('preserves clearWave=true across not-ready pushScene and flushes it on afterSetIsCanvasReady', async () => {
        const {calls, canvas} = createCanvasHost(false);
        const preset          = Presets.buildPreset('double-slit');

        try {
            canvas.pushScene({clearWave: true, elements: preset.elements, selectedId: preset.selectedId});

            expect(calls.setScene).toHaveLength(0);
            expect(canvas.pendingScene.clearWave).toBe(true);

            // Subsequent non-clearing scene edit before readiness must keep clearWave sticky until flushed.
            canvas.pushScene({clearWave: false, elements: preset.elements, selectedId: 'emitter-1'});
            expect(canvas.pendingScene.clearWave).toBe(true);
            expect(canvas.pendingScene.selectedId).toBe('emitter-1');

            // Transition via reactive config setter to flush deferred scene.
            canvas.isCanvasReady = true;
            await expect.poll(() => calls.setScene.length).toBe(1);

            expect(calls.setScene[0]).toMatchObject({
                canvasId  : canvas.getCanvasId(),
                clearWave : true,
                selectedId: 'emitter-1',
                windowId  : 1
            });
            expect(canvas.pendingScene.clearWave).toBe(false)
        } finally {
            canvas.destroy()
        }
    });

    test('forwards clearWave directly on the ready path and clears pendingScene.clearWave', async () => {
        const {calls, canvas} = createCanvasHost(true);
        const preset          = Presets.buildPreset('parabolic-focus');

        try {
            await canvas.pushScene({clearWave: true, elements: preset.elements, selectedId: preset.selectedId});
            await canvas.pushScene({clearWave: false, elements: preset.elements, selectedId: 'emitter-1'});

            expect(calls.setScene).toHaveLength(2);
            expect(calls.setScene[0].clearWave).toBe(true);
            expect(calls.setScene[1].clearWave).toBe(false);
            expect(canvas.pendingScene.clearWave).toBe(false)
        } finally {
            canvas.destroy()
        }
    });

    test('ViewportController.applyPreset reaches renderer.setScene({clearWave: true}) on both deferred-ready and ready hosts', async () => {
        const deferredHost = createCanvasHost(false);
        const controller   = Neo.create(ViewportController, {component: {on: () => {}, parent: null, un: () => {}}});

        controller.getReference       = ref => ref === 'bench-canvas' ? deferredHost.canvas : null;
        controller.syncElementButtons = () => {};
        controller.syncInspector      = () => {};
        controller.syncPresetButtons  = () => {};
        controller.syncVizButtons     = () => {};

        try {
            // Deferred-ready path: preset selected before canvas readiness.
            controller.applyPreset('whispering-gallery');
            expect(deferredHost.calls.setScene).toHaveLength(0);
            expect(deferredHost.canvas.pendingScene.clearWave).toBe(true);

            deferredHost.canvas.isCanvasReady = true;
            await expect.poll(() => deferredHost.calls.setScene.length).toBe(1);
            expect(deferredHost.calls.setScene[0].clearWave).toBe(true);

            // Ready path: switching preset while canvas is live immediately requests clearWave: true.
            controller.applyPreset('refractive-lens');
            expect(deferredHost.calls.setScene).toHaveLength(2);
            expect(deferredHost.calls.setScene[1].clearWave).toBe(true)
        } finally {
            controller.destroy();
            deferredHost.canvas.destroy()
        }
    })
});

test.describe('Resonance Table — WaveSolver CPU PDE contract invariants', () => {
    test('steps boundary cells using CLAMP_TO_EDGE instead of leaving stale cpuNext values', () => {
        const {gl}   = createTrackingGl({floatExt: false});
        const solver = Neo.create(WaveSolver);

        solver.setup({compileProgram: () => null, forceCpu: true, gl, gridH: 4, gridW: 4});
        solver.damping = 0.0001; // below GPU lower clamp 0.0005

        // Open water across all 16 cells (med.r=0, med.g=255 -> cSq=0.44, med.b=0 -> sponge=0).
        for (let i = 0; i < 16; i++) {
            solver.mediumData[i * 4]     = 0;
            solver.mediumData[i * 4 + 1] = 255;
            solver.mediumData[i * 4 + 2] = 0;
            solver.mediumData[i * 4 + 3] = 0
        }

        // Seed distinct values in cpuCurr, cpuPrev, and a poisoned sentinel in cpuNext.
        solver.cpuCurr.fill(0.5);
        solver.cpuCurr[0] = 1.0; // top-left boundary corner (0, 0)
        solver.cpuPrev.fill(0.25);
        solver.cpuNext.fill(99.0);

        solver.stepCpu(1);

        // At corner (0, 0): u=1.0, up=0.25, clamped neighbors uL=1.0, uD=1.0, uR=0.5, uU=0.5 -> lap = -1.0.
        // Effective damping clamps up to 0.0005, cSq = 0.44.
        const expectedCorner = (2 - 0.0005) * 1.0 - (1 - 0.0005) * 0.25 + 0.44 * (-1.0);
        expect(solver.cpuCurr[0]).toBeCloseTo(expectedCorner, 5);
        // Rightmost/bottommost boundary corner (3, 3): u=0.5, all neighbors=0.5 -> lap=0.
        const expectedFarCorner = (2 - 0.0005) * 0.5 - (1 - 0.0005) * 0.25;
        expect(solver.cpuCurr[15]).toBeCloseTo(expectedFarCorner, 5);

        solver.release()
    });

    test('zeros obstacle curr/prev/energy after step and clamps combined emitter+impulse output to [-2.5, 2.5]', () => {
        const {gl}   = createTrackingGl({floatExt: false});
        const solver = Neo.create(WaveSolver);

        solver.setup({compileProgram: () => null, forceCpu: true, gl, gridH: 16, gridW: 24});

        for (let i = 0; i < 24 * 16; i++) {
            solver.mediumData[i * 4]     = 0;
            solver.mediumData[i * 4 + 1] = 255;
            solver.mediumData[i * 4 + 2] = 0;
            solver.mediumData[i * 4 + 3] = 0
        }

        // Place an obstacle over cell (5, 5) that previously held active displacement/energy.
        const obsIdx = 5 * 24 + 5;
        solver.mediumData[obsIdx * 4] = 255;
        solver.cpuCurr[obsIdx]   = 1.2;
        solver.cpuPrev[obsIdx]   = 0.8;
        solver.cpuEnergy[obsIdx] = 0.9;

        // Place a strong emitter and strong impulse on the same open cell (12, 8) to force post-injection saturation.
        const targetX = ((12 + 0.5) / 24) * Presets.TANK_WIDTH;
        const targetY = (1 - (8 + 0.5) / 16) * Presets.TANK_HEIGHT;

        solver.emitters = [{amplitude: 3.0, frequency: Math.PI / (2 * 0.65), kind: 'emitter', phase: 0, radius: 40, x: targetX, y: targetY}];
        solver.addImpulse({radius: 50, strength: 4.0, x: targetX, y: targetY});

        solver.stepCpu(1);

        // Obstacle cell matches GPU outState = vec4(0, 0, 0, 0): curr=0, prev=0, energy=0.
        expect(solver.cpuCurr[obsIdx]).toBe(0);
        expect(solver.cpuPrev[obsIdx]).toBe(0);
        expect(solver.cpuEnergy[obsIdx]).toBe(0);

        // Saturated open cell must be clamped to exactly 2.5 AFTER emitter + impulse injection.
        const targetIdx = 8 * 24 + 12;
        expect(solver.cpuCurr[targetIdx]).toBe(2.5);
        expect(solver.pendingImpulse).toBeNull();

        // clearWave resets pending impulse, counters, and all fields.
        solver.addImpulse({radius: 20, strength: 1.5, x: targetX, y: targetY});
        solver.clearWave();
        expect(solver.pendingImpulse).toBeNull();
        expect(solver.simTime).toBe(0);
        expect(solver.stepCount).toBe(0);
        expect(solver.cpuCurr[targetIdx]).toBe(0);
        expect(solver.cpuPrev[targetIdx]).toBe(0);
        expect(solver.cpuEnergy[targetIdx]).toBe(0);

        solver.release()
    })
});

test.describe('Resonance Table — WebGL buffer & resource cleanup symmetry', () => {
    const mountCycle = ({failFboAt = null, floatExt = true}) => {
        const {gl, liveCounts, stats} = createTrackingGl({failFboAt, floatExt});
        const preset                  = Presets.buildPreset('double-slit');

        BenchRenderer.clearGraph();

        const runCycle = () => {
            BenchRenderer.canvas   = {height: 600, width: 1000};
            BenchRenderer.context  = gl;
            BenchRenderer.elements = preset.elements;
            BenchRenderer.selectedId = preset.selectedId;

            BenchRenderer.onGraphMounted();
            // Exercise display + shape overlay draw paths before teardown.
            BenchRenderer.render();
            BenchRenderer.clearGraph();
            // clearGraph stops the loop and frees every WebGL handle created on this context.
            expect(BenchRenderer.glProgs).toBeNull();
            expect(BenchRenderer.solver).toBeNull();
            expect(liveCounts()).toEqual({
                buffers     : 0,
                framebuffers: 0,
                programs    : 0,
                shaders     : 0,
                textures    : 0,
                vertexArrays: 0
            })
        };

        // Two full mount → render → clearGraph cycles (clearGraph → reinit → clearGraph).
        runCycle();
        runCycle();

        return {stats}
    };

    test('releases every created WebGL buffer, VAO, program, shader, texture, and FBO across GPU FBO reinit cycles', () => {
        const {stats} = mountCycle({floatExt: true});

        // 2 cycles × (displayBuf + shapeBuf + solver quadBuf) = 6 buffers created and 6 deleted.
        expect(stats.created.buffers).toBe(6);
        expect(stats.deleted.buffers).toBe(6);
        expect(stats.created.vertexArrays).toBe(6);
        expect(stats.deleted.vertexArrays).toBe(6);
        expect(stats.created.programs).toBe(6);
        expect(stats.deleted.programs).toBe(6);
        expect(stats.created.shaders).toBe(12);
        expect(stats.deleted.shaders).toBe(12);
        expect(stats.created.textures).toBe(6);
        expect(stats.deleted.textures).toBe(6);
        expect(stats.created.framebuffers).toBe(4);
        expect(stats.deleted.framebuffers).toBe(4)
    });

    test('releases every created WebGL buffer and resource across CPU fallback reinit cycles', () => {
        const {stats} = mountCycle({floatExt: false});

        // 2 cycles × (displayBuf + shapeBuf) = 4 buffers created and 4 deleted (solver uses CPU arrays).
        expect(stats.created.buffers).toBe(4);
        expect(stats.deleted.buffers).toBe(4);
        expect(stats.created.vertexArrays).toBe(4);
        expect(stats.deleted.vertexArrays).toBe(4);
        expect(stats.created.programs).toBe(4);
        expect(stats.deleted.programs).toBe(4);
        expect(stats.created.textures).toBe(4);
        expect(stats.deleted.textures).toBe(4);
        expect(stats.created.framebuffers).toBe(0);
        expect(stats.deleted.framebuffers).toBe(0)
    });

    test('releases partial GPU allocations cleanly when checkFramebufferStatus falls back to CPU mode', () => {
        const {stats} = mountCycle({failFboAt: 2, floatExt: true});

        // Partial GPU attempt on cycle 1 creates solver quadBuf/VAO/program/FBOs/textures, cleans them on fallback,
        // then cycle 2 succeeds cleanly with zero leaked handles across both cycles.
        expect(stats.created.buffers).toBe(stats.deleted.buffers);
        expect(stats.created.vertexArrays).toBe(stats.deleted.vertexArrays);
        expect(stats.created.programs).toBe(stats.deleted.programs);
        expect(stats.created.shaders).toBe(stats.deleted.shaders);
        expect(stats.created.textures).toBe(stats.deleted.textures);
        expect(stats.created.framebuffers).toBe(stats.deleted.framebuffers)
    })
});
