/**
 * @file test/playwright/unit/examples/worker/ResonanceTable.spec.mjs
 * @summary Unit regression coverage for Resonance Table:
 * - `BenchCanvas#pushScene` and `ViewportController#applyPreset` preserving `clearWave` across not-ready and ready paths;
 * - `WaveSolver#stepCpu` boundary stencil, damping clamps, post-injection clamping, obstacle zeroing, emitter cap, and `clearWave`;
 * - `BenchRenderer` + `WaveSolver` WebGL buffer/VAO/program/shader/texture/framebuffer cleanup symmetry across `clearGraph → reinit → clearGraph`.
 */

import {setup} from '../../../setup.mjs';

setup({appConfig: {name: 'ResonanceTableUnitTest'}});

import fs                                 from 'node:fs';
import path                               from 'node:path';
import vm                                 from 'node:vm';
import {expect, test}                     from '@playwright/test';
import Neo                                from '../../../../../src/Neo.mjs';
import * as core                          from '../../../../../src/core/_export.mjs';
import AudioSynth                         from '../../../../../examples/worker/resonanceTable/AudioSynth.mjs';
import BenchCanvas                        from '../../../../../examples/worker/resonanceTable/BenchCanvas.mjs';
import ElementStore                       from '../../../../../examples/worker/resonanceTable/ElementStore.mjs';
import Presets                            from '../../../../../examples/worker/resonanceTable/Presets.mjs';
import TelemetryGrid                      from '../../../../../examples/worker/resonanceTable/TelemetryGrid.mjs';
import ViewportController                 from '../../../../../examples/worker/resonanceTable/ViewportController.mjs';
import BenchRenderer                      from '../../../../../examples/worker/resonanceTable/canvas/BenchRenderer.mjs';
import OscilloscopeRenderer               from '../../../../../examples/worker/resonanceTable/canvas/OscilloscopeRenderer.mjs';
import WaveSolver                         from '../../../../../examples/worker/resonanceTable/canvas/WaveSolver.mjs';
import {decodeSceneHash, encodeSceneHash} from '../../../../../examples/worker/resonanceTable/urlCodec.mjs';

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
        controller.syncTelemetryGrid  = () => {};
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

test.describe('Resonance Table #23861 — Hydrophone probes, oscilloscope, audio synth & URL codec', () => {
    test('AC-1 & AC-2: Double-Slit PDE produces strong antinode >> node RMS contrast and feeds ElementStore + OscilloscopeRenderer', () => {
        const {gl}   = createTrackingGl({floatExt: false});
        const preset = Presets.buildPreset('double-slit');
        const solver = Neo.create(WaveSolver, {damping: preset.damping, gl});
        const store  = Neo.create(ElementStore);

        try {
            solver.setup({compileProgram: () => ({}), forceCpu: true, gl});
            solver.syncScene(preset.elements);
            solver.step(320);

            // Scan across the interference screen at x = 650 mm to measure real bright antinode vs dark node RMS.
            const scanProbes = [];
            for (let y = 170; y <= 450; y += 8) {
                scanProbes.push({channel: 'A', id: `scan-${y}`, label: `Scan ${y}`, x: 650, y});
            }

            const samples = solver.sampleProbes(scanProbes);
            const central = samples.find(s => Math.abs(s.y - 310) <= 4);
            const darkest = samples.reduce((min, s) => s.rms < min.rms ? s : min, samples[0]);

            expect(central.rms, 'central Double-Slit antinode must carry strong wave energy').toBeGreaterThan(0.10);
            expect(central.rms, 'antinode RMS must strongly exceed destructive fringe node RMS').toBeGreaterThan(darkest.rms * 2.5);
            expect(central.rmsDb).toBeGreaterThan(darkest.rmsDb + 8);

            // Feed live probe telemetry into ElementStore and OscilloscopeRenderer (2D mock context).
            const probeSamples = solver.sampleProbes(preset.elements.filter(el => el.kind === 'probe'));
            const probeById    = Object.fromEntries(probeSamples.map(p => [p.id, p]));

            store.syncElements({elements: preset.elements, probeById});
            expect(store.count).toBe(preset.elements.length);
            expect(store.get('probe-a').kind).toBe('probe');
            expect(store.get('probe-a').paramText).toContain('dB');
            expect(store.get('probe-a').phaseText).toMatch(/^[+−]?\d+°$/);

            let strokeCalls = 0,
                textCalls   = 0;
            const ctxStub = {
                arc             : () => {},
                beginPath       : () => {},
                fill            : () => {},
                fillRect        : () => {},
                fillText        : () => { textCalls++ },
                lineTo          : () => {},
                moveTo          : () => {},
                quadraticCurveTo: () => {},
                restore         : () => {},
                save            : () => {},
                setTransform    : () => {},
                stroke          : () => { strokeCalls++ },
                strokeRect      : () => {}
            };

            OscilloscopeRenderer.canvas    = {height: 152, width: 320};
            OscilloscopeRenderer.context   = ctxStub;
            OscilloscopeRenderer.cssWidth  = 320;
            OscilloscopeRenderer.cssHeight = 152;
            OscilloscopeRenderer.dpr       = 1;

            OscilloscopeRenderer.ingestTelemetry({
                coherence   : 0.85,
                emitterHz   : 38,
                phaseDiffDeg: 18,
                probes      : [
                    {...probeSamples[0], history: [0.1, 0.4, 0.2, -0.3, -0.1, 0.35]},
                    {...probeSamples[1], history: [0.02, 0.05, 0.01, -0.04, -0.02, 0.03]}
                ]
            });

            expect(strokeCalls, 'oscilloscope must draw graticule, waveform traces, and Lissajous loop').toBeGreaterThan(4);
            expect(textCalls, 'oscilloscope must render Probe A/B dB and phase labels').toBeGreaterThanOrEqual(4)
        } finally {
            OscilloscopeRenderer.canvas  = null;
            OscilloscopeRenderer.context = null;
            store.destroy();
            solver.release();
            solver.destroy()
        }
    });

    test('AC-3: AudioSynth starts muted and ViewportController.onToggleAudio cleanly syncs audio state', () => {
        const synth      = Neo.create(AudioSynth, {appName: 'ResonanceTableUnitTest'});
        const controller = Neo.create(ViewportController, {component: {on: () => {}, parent: null, un: () => {}}});
        const btnState   = {iconCls: 'fa fa-volume-xmark', pressed: false, text: 'Listen'};
        const btnStub    = {set: patch => Object.assign(btnState, patch)};

        controller.getReference = ref => {
            if (ref === 'audio-synth')  return synth;
            if (ref === 'audio-toggle') return btnStub;
            return null
        };
        controller.lastTelemetry = {
            emitterHz   : 44,
            phaseDiffDeg: 30,
            probes      : [{rms: 0.42}, {rms: 0.06}]
        };

        try {
            expect(synth.getVdomRoot()['data-enabled']).toBe('false');
            expect(controller.audioEnabled).toBe(false);

            controller.onToggleAudio();
            expect(controller.audioEnabled).toBe(true);
            expect(btnState.pressed).toBe(true);
            expect(btnState.text).toBe('Listening');
            expect(synth.getVdomRoot()['data-enabled']).toBe('true');
            expect(synth.getVdomRoot()['data-freq']).toBe('44');
            expect(synth.getVdomRoot()['data-probe-a']).toBe('0.420');
            expect(synth.getVdomRoot()['data-probe-b']).toBe('0.060');

            controller.onToggleAudio();
            expect(controller.audioEnabled).toBe(false);
            expect(btnState.pressed).toBe(false);
            expect(btnState.text).toBe('Listen');
            expect(synth.getVdomRoot()['data-enabled']).toBe('false');

            // Main-thread shutdown/failure sync: AudioSynth change event resets Listen state so one click restores sound.
            synth.on('audioStateChange', data => controller.onAudioStateChange(data));
            controller.onToggleAudio();
            expect(controller.audioEnabled).toBe(true);
            expect(btnState.text).toBe('Listening');

            synth.onDomChange({value: 'closed'});
            expect(controller.audioEnabled).toBe(false);
            expect(btnState.pressed).toBe(false);
            expect(btnState.text).toBe('Listen');
            expect(synth.getVdomRoot()['data-enabled']).toBe('false');

            // Next single click immediately re-enables listening instead of requiring a second click.
            controller.onToggleAudio();
            expect(controller.audioEnabled).toBe(true);
            expect(btnState.pressed).toBe(true);
            expect(btnState.text).toBe('Listening');
            expect(synth.getVdomRoot()['data-enabled']).toBe('true');

            // Startup failure ('unavailable') also synchronizes the button back to Listen.
            synth.onDomChange({value: 'unavailable'});
            expect(controller.audioEnabled).toBe(false);
            expect(btnState.pressed).toBe(false);
            expect(btnState.text).toBe('Listen');
            expect(synth.getVdomRoot()['data-enabled']).toBe('false')
        } finally {
            controller.destroy();
            synth.destroy()
        }
    });

    test('wave-audio delayed resume() rejection from a superseded AudioContext preserves a live replacement context', async () => {
        const scriptPath   = path.resolve(process.cwd(), 'examples/worker/resonanceTable/resources/wave-audio.js');
        const source       = fs.readFileSync(scriptPath, 'utf8');
        const defined      = new Map();
        const winListeners = new Map();
        const docListeners = new Map();
        const contexts     = [];
        const queue        = [];

        class FakeAudioContext {
            constructor() {
                const spec = queue.shift() || {};

                this.closed      = false;
                this.currentTime = 0;
                this.destination = {};
                this.resumeCalls = 0;
                this.state       = spec.initialState || 'suspended';
                this.resumeImpl  = spec.resume || (() => Promise.resolve());
                contexts.push(this)
            }

            close() {
                this.closed = true;
                this.state  = 'closed';
                return Promise.resolve()
            }

            createBiquadFilter() {
                return {Q: {value: 0}, connect() {}, frequency: {value: 0}, type: ''}
            }

            createGain() {
                return {connect() {}, gain: {setTargetAtTime() {}, setValueAtTime() {}}}
            }

            createOscillator() {
                return {connect() {}, detune: {setTargetAtTime() {}}, disconnect() {}, frequency: {setTargetAtTime() {}}, start() {}, stop() {}, type: ''}
            }

            resume() {
                this.resumeCalls++;
                return this.resumeImpl(this)
            }
        }

        class FakeHTMLElement {
            constructor() {
                this.attrs     = new Map();
                this.events    = [];
                this.listeners = new Map()
            }

            addEventListener(type, fn) {
                (this.listeners.get(type) || this.listeners.set(type, []).get(type)).push(fn)
            }

            closest() {
                return null
            }

            dispatchEvent(ev) {
                this.events.push({state: this.getAttribute('data-audio-state'), type: ev.type, value: this.value});
                return true
            }

            getAttribute(name) {
                return this.attrs.has(name) ? this.attrs.get(name) : null
            }

            setAttribute(name, val) {
                const prev = this.getAttribute(name);
                const next = String(val);

                this.attrs.set(name, next);
                this.attributeChangedCallback?.(name, prev, next)
            }
        }

        const sandbox = {
            AbortController,
            Event         : class FakeEvent { constructor(type, init) { this.bubbles = Boolean(init?.bubbles); this.type = type } },
            HTMLElement   : FakeHTMLElement,
            Math,
            Number,
            customElements: {
                define(name, cls) { defined.set(name, cls) },
                get(name) { return defined.get(name) }
            },
            document: {
                addEventListener(type, fn) { (docListeners.get(type) || docListeners.set(type, []).get(type)).push(fn) },
                hidden: false
            },
            window: {
                AudioContext: FakeAudioContext,
                addEventListener(type, fn) { (winListeners.get(type) || winListeners.set(type, []).get(type)).push(fn) }
            }
        };

        vm.runInNewContext(source, sandbox);

        const WaveAudio = defined.get('wave-audio');
        const el        = new WaveAudio();

        el.connectedCallback();

        // 1. First context starts suspended with a deferred resume() rejection.
        let rejectCtx1;
        queue.push({initialState: 'suspended', resume: () => new Promise((_, reject) => { rejectCtx1 = reject })});
        queue.push({initialState: 'running'});

        el.unlock();
        el.setAttribute('data-enabled', 'true');
        expect(contexts).toHaveLength(1);
        expect(el.getAttribute('data-audio-state')).toBe('active');

        // pagehide closes ctx1; next activation opens live replacement ctx2.
        for (const fn of winListeners.get('pagehide') || []) fn();
        expect(contexts[0].closed).toBe(true);
        expect(el.getAttribute('data-audio-state')).toBe('closed');

        el.unlock();
        el.setAttribute('data-enabled', 'true');
        expect(contexts).toHaveLength(2);
        expect(el.audio).toBe(contexts[1]);
        expect(el.getAttribute('data-audio-state')).toBe('active');

        const eventsBeforeLateReject = el.events.length;

        // Late rejection of ctx1 must NOT close ctx2 or emit unavailable.
        rejectCtx1(new Error('stale ctx1 failure'));
        await Promise.resolve();
        await Promise.resolve();

        expect(el.audio).toBe(contexts[1]);
        expect(contexts[1].closed).toBe(false);
        expect(el.getAttribute('data-audio-state')).toBe('active');
        expect(el.events).toHaveLength(eventsBeforeLateReject);

        // 2. Live-context suspended resume() path (already-live branch) also ignores superseded rejection.
        let rejectCtx2;
        contexts[1].state      = 'suspended';
        contexts[1].resumeImpl = () => new Promise((_, reject) => { rejectCtx2 = reject });
        queue.push({initialState: 'running'});

        el.unlock();
        expect(contexts[1].resumeCalls).toBe(1);

        el.closeAudio('closed', true);
        el.unlock();
        el.setAttribute('data-enabled', 'true');
        expect(contexts).toHaveLength(3);
        expect(el.audio).toBe(contexts[2]);

        const eventsBeforeCtx2Reject = el.events.length;

        rejectCtx2(new Error('stale ctx2 failure'));
        await Promise.resolve();
        await Promise.resolve();

        expect(el.audio).toBe(contexts[2]);
        expect(contexts[2].closed).toBe(false);
        expect(el.getAttribute('data-audio-state')).toBe('active');
        expect(el.events).toHaveLength(eventsBeforeCtx2Reject);

        // 3. Rejection on the STILL-CURRENT context DOES close it and emit 'unavailable'.
        let rejectCtx3;
        contexts[2].state      = 'suspended';
        contexts[2].resumeImpl = () => new Promise((_, reject) => { rejectCtx3 = reject });

        el.unlock();
        rejectCtx3(new Error('active ctx3 failure'));
        await Promise.resolve();
        await Promise.resolve();

        expect(el.audio).toBeNull();
        expect(contexts[2].closed).toBe(true);
        expect(el.getAttribute('data-audio-state')).toBe('unavailable');
        expect(el.events.at(-1)).toMatchObject({state: 'unavailable', type: 'change', value: 'unavailable'})
    });

    test('AC-1 phase calibration: fixed 90° sinusoid pair stays exact across a full cycle and supported drive frequencies, and phase-only changes reach TelemetryGrid', () => {
        const {gl}   = createTrackingGl({floatExt: false});
        const solver = Neo.create(WaveSolver, {gl});
        const store  = Neo.create(ElementStore);
        const grid   = Neo.create(TelemetryGrid, {appName: 'ResonanceTableUnitTest'});
        const probes = [
            {channel: 'A', id: 'probe-a', kind: 'probe', label: 'Probe A', x: 300, y: 310},
            {channel: 'B', id: 'probe-b', kind: 'probe', label: 'Probe B', x: 700, y: 310}
        ];

        try {
            solver.setup({compileProgram: () => ({}), forceCpu: true, gl, gridH: 16, gridW: 24});
            const w    = solver.gridW,
                  h    = solver.gridH,
                  idxA = Math.round((1 - probes[0].y / Presets.TANK_HEIGHT) * (h - 1)) * w + Math.round((probes[0].x / Presets.TANK_WIDTH) * (w - 1)),
                  idxB = Math.round((1 - probes[1].y / Presets.TANK_HEIGHT) * (h - 1)) * w + Math.round((probes[1].x / Presets.TANK_WIDTH) * (w - 1));

            for (const freq of [0.12, 0.36, 0.38, 0.70]) {
                const dtOmega = freq * 0.65;
                solver.emitters = [{amplitude: 1, frequency: freq, kind: 'emitter', phase: 0, x: 150, y: 310}];

                for (let k = 0; k < 24; k++) {
                    const thetaA = (k / 24) * Math.PI * 2;
                    const thetaB = thetaA + Math.PI / 2;

                    solver.cpuCurr[idxA]   = Math.sin(thetaA);
                    solver.cpuPrev[idxA]   = Math.sin(thetaA - dtOmega);
                    solver.cpuEnergy[idxA] = 0.5;

                    solver.cpuCurr[idxB]   = Math.sin(thetaB);
                    solver.cpuPrev[idxB]   = Math.sin(thetaB - dtOmega);
                    solver.cpuEnergy[idxB] = 0.5;

                    const sampled = solver.sampleProbes(probes);
                    const rawDiff = sampled[1].phase - sampled[0].phase;
                    const diffDeg = Math.abs(Math.atan2(Math.sin(rawDiff), Math.cos(rawDiff))) * (180 / Math.PI);

                    expect(diffDeg, `freq=${freq} instant=${k} must report exact 90°`).toBeCloseTo(90, 3)
                }
            }

            // Equal RMS (-20.0 dB) with different phases must emit distinct phase fields and update on phase-only change.
            store.syncElements({
                elements : probes,
                probeById: {
                    'probe-a': {id: 'probe-a', phase: 0,           rms: 0.1, rmsDb: -20},
                    'probe-b': {id: 'probe-b', phase: Math.PI / 2, rms: 0.1, rmsDb: -20}
                }
            });

            expect(store.get('probe-a').paramText).toBe('-20.0 dB');
            expect(store.get('probe-b').paramText).toBe('-20.0 dB');
            expect(store.get('probe-a').phaseText).toBe('0°');
            expect(store.get('probe-b').phaseText).toBe('+90°');
            expect(grid.renderPhaseCell({record: store.get('probe-b'), value: store.get('probe-b').phaseText}).text).toBe('+90°');

            let recordChanges = 0;
            store.on('recordChange', () => recordChanges++);

            store.syncElements({
                elements : probes,
                probeById: {
                    'probe-a': {id: 'probe-a', phase: 0,            rms: 0.1, rmsDb: -20},
                    'probe-b': {id: 'probe-b', phase: -Math.PI / 4, rms: 0.1, rmsDb: -20}
                }
            });

            expect(recordChanges).toBe(1);
            expect(store.get('probe-b').phaseDeg).toBe(-45);
            expect(store.get('probe-b').phaseText).toBe('−45°');
            expect(grid.renderPhaseCell({record: store.get('probe-b'), value: store.get('probe-b').phaseText}).text).toBe('−45°')
        } finally {
            grid.destroy();
            store.destroy();
            solver.release();
            solver.destroy()
        }
    });

    test('Pause preserves waveform history, coherence, and LIVE badge across >48 paused redraws and resumes cleanly on play', () => {
        const {gl}   = createTrackingGl({floatExt: false});
        const preset = Presets.buildPreset('double-slit');

        BenchRenderer.clearGraph();
        OscilloscopeRenderer.telemetry = null;

        try {
            BenchRenderer.canvas     = {height: 600, width: 1000};
            BenchRenderer.context    = gl;
            BenchRenderer.elements   = preset.elements;
            BenchRenderer.selectedId = preset.selectedId;
            BenchRenderer.onGraphMounted();
            BenchRenderer.stopLoop();

            // Seed two quadrature (coherence ~0) 48-sample histories at fixed step 120 with balanced RMS.
            const solver = BenchRenderer.solver;
            const histA  = [];
            const histB  = [];

            for (let i = 0; i < 48; i++) {
                const a = (i / 48) * Math.PI * 4;
                histA.push(Math.sin(a) * 0.4);
                histB.push(Math.cos(a) * 0.4)
            }

            const w      = solver.gridW,
                  h      = solver.gridH,
                  probes = preset.elements.filter(el => el.kind === 'probe'),
                  idxA   = Math.round((1 - probes[0].y / Presets.TANK_HEIGHT) * (h - 1)) * w + Math.round((probes[0].x / Presets.TANK_WIDTH) * (w - 1)),
                  idxB   = Math.round((1 - probes[1].y / Presets.TANK_HEIGHT) * (h - 1)) * w + Math.round((probes[1].x / Presets.TANK_WIDTH) * (w - 1));

            solver.stepCount       = 120;
            solver.cpuCurr[idxA]   = 0.35;
            solver.cpuPrev[idxA]   = 0.25;
            solver.cpuEnergy[idxA] = 0.08;
            solver.cpuCurr[idxB]   = -0.35;
            solver.cpuPrev[idxB]   = -0.25;
            solver.cpuEnergy[idxB] = 0.08;

            BenchRenderer.probeHistories.set('probe-a', histA.slice());
            BenchRenderer.probeHistories.set('probe-b', histB.slice());
            BenchRenderer.lastSampledStep = 120;
            BenchRenderer.setPlaying({playing: false});

            const baseline   = BenchRenderer.collectTelemetry();
            const baseStatus = OscilloscopeRenderer.getInterferenceStatus(baseline.probes[0], baseline.probes[1]);

            expect(Math.abs(baseline.coherence)).toBeLessThan(0.05);
            expect(baseStatus.label).toBe('LIVE');

            // Redraw 60 paused frames (>48 HISTORY_LEN) at fixed step 120.
            for (let f = 0; f < 60; f++) {
                BenchRenderer.render()
            }

            const paused       = BenchRenderer.lastTelemetry;
            const pausedStatus = OscilloscopeRenderer.getInterferenceStatus(paused.probes[0], paused.probes[1]);
            const uniqueA      = new Set(paused.probes[0].history.map(v => v.toFixed(4))).size;
            const uniqueB      = new Set(paused.probes[1].history.map(v => v.toFixed(4))).size;

            expect(solver.stepCount).toBe(120);
            expect(paused.probes[0].history).toEqual(baseline.probes[0].history);
            expect(paused.probes[1].history).toEqual(baseline.probes[1].history);
            expect(uniqueA).toBeGreaterThan(10);
            expect(uniqueB).toBeGreaterThan(10);
            expect(paused.coherence).toBeCloseTo(baseline.coherence, 6);
            expect(pausedStatus.label).toBe('LIVE');

            // Resuming play advances solver stepCount and resumes appending fresh samples.
            BenchRenderer.setPlaying({playing: true});
            BenchRenderer.render();
            expect(solver.stepCount).toBeGreaterThan(120);
            expect(BenchRenderer.lastSampledStep).toBe(solver.stepCount)
        } finally {
            BenchRenderer.setPlaying({playing: true});
            BenchRenderer.clearGraph();
            OscilloscopeRenderer.telemetry = null
        }
    });

    test('AC-4: urlCodec round-trips preset + moved probe positions and rejects invalid hashes', () => {
        const preset   = Presets.buildPreset('refractive-lens');
        const elements = preset.elements.map(el => el.id === 'probe-a' ? {...el, x: 812, y: 277} : el);
        const hash     = encodeSceneHash({
            damping   : 0.0045,
            elements,
            presetId  : preset.id,
            selectedId: 'probe-a',
            vizMode   : 'energy'
        });

        expect(hash.startsWith('#scene=')).toBe(true);

        const decoded = decodeSceneHash(hash);
        expect(decoded).not.toBeNull();
        expect(decoded.presetId).toBe('refractive-lens');
        expect(decoded.vizMode).toBe('energy');
        expect(decoded.damping).toBe(0.0045);
        expect(decoded.selectedId).toBe('probe-a');
        expect(decoded.elements).toHaveLength(preset.elements.length);
        expect(decoded.elements.find(el => el.id === 'probe-a')).toMatchObject({channel: 'A', kind: 'probe', x: 812, y: 277});

        // Malformed inputs fail closed to null; out-of-range coordinates clamp safely.
        expect(decodeSceneHash('')).toBeNull();
        expect(decodeSceneHash('#other=abc')).toBeNull();
        expect(decodeSceneHash('#scene=!!!not-base64!!!')).toBeNull();

        const clamped = decodeSceneHash(encodeSceneHash({
            damping : 99,
            elements: [{channel: 'B', id: 'p1', kind: 'probe', label: 'P', x: 9999, y: -50}],
            presetId: 'double-slit',
            vizMode : 'invalid-mode'
        }));

        expect(clamped.damping).toBe(0.02);
        expect(clamped.vizMode).toBe('wave');
        expect(clamped.elements[0].x).toBe(960);
        expect(clamped.elements[0].y).toBe(40)
    });

    test('AC-1 (#23863): BenchRenderer finishBlock counts frames, PDE steps, and clock cadence strictly inside the proven stall interval and rejects delayed-start pre-block progress', () => {
        const {gl} = createTrackingGl({floatExt: false});

        BenchRenderer.clearGraph();
        BenchRenderer.context = gl;
        BenchRenderer.canvas  = {height: 240, width: 380};

        try {
            BenchRenderer.onGraphMounted();
            BenchRenderer.stopLoop();
            const preset = Presets.buildPreset('double-slit');
            BenchRenderer.setScene({clearWave: true, elements: preset.elements, selectedId: preset.selectedId});
            BenchRenderer.setPlaying({playing: true});

            const origNow = performance.now;
            const origin  = performance.timeOrigin || 0;
            let   nowMs   = 1000;
            performance.now = () => nowMs;

            try {
                // 1. Normal freeze: tDispatch=1000, blocked=3000, tResolve=4010 => proven [1010, 4000]
                BenchRenderer.announceBlock();

                // Pre-stall frame at 1005 must be excluded from [1010, 4000]
                nowMs = 1005;
                BenchRenderer.render();

                for (let i = 1; i <= 15; i++) {
                    nowMs = 1000 + i * 180;
                    BenchRenderer.setClock({text: `00:00:0${Math.floor(i / 5)}.${i % 10}`});
                    BenchRenderer.render()
                }

                // Post-stall frame at 4050 must be excluded from [1010, 4000]
                nowMs = 4050;
                BenchRenderer.render();

                const normalStats = BenchRenderer.finishBlock({end: origin + 4000, start: origin + 1010});
                expect(BenchRenderer.blockRecording).toBeNull();
                expect(normalStats.overlapMs).toBe(2990);
                expect(normalStats.blockFrames).toBe(15);
                expect(normalStats.blockSteps).toBe(30);
                expect(normalStats.clockWrites).toBe(15);
                expect(normalStats.clockGap).toBe(300);

                // 2. Extreme delayed-start negative control: worker paints 15 frames BEFORE a 3500ms-delayed block
                // tDispatch=5000, block runs [8500, 11500] with 0 worker frames => tResolve=11505, blocked=3000 => start=8505 > end=8000
                nowMs = 5000;
                BenchRenderer.announceBlock();

                for (let i = 1; i <= 15; i++) {
                    nowMs = 5000 + i * 180;
                    BenchRenderer.setClock({text: `00:00:1${i % 10}.0`});
                    BenchRenderer.render()
                }

                const delayedExtreme = BenchRenderer.finishBlock({end: origin + 8000, start: origin + 8505});
                expect(delayedExtreme.overlapMs).toBe(0);
                expect(delayedExtreme.blockFrames).toBe(0);
                expect(delayedExtreme.blockSteps).toBe(0);
                expect(delayedExtreme.clockWrites).toBe(0);

                // 3. Partial delayed-start negative control: 1500ms delivery delay, worker paints ONLY before stall ([12000..13400])
                // tDispatch=12000, block runs [13500, 16500] with 0 worker frames => tResolve=16505, blocked=3000 => [13505, 15000]
                nowMs = 12000;
                BenchRenderer.announceBlock();

                for (let i = 1; i <= 10; i++) {
                    nowMs = 12000 + i * 130;
                    BenchRenderer.setClock({text: `00:00:2${i % 10}.0`});
                    BenchRenderer.render()
                }

                const delayedPartial = BenchRenderer.finishBlock({end: origin + 15000, start: origin + 13505});
                expect(delayedPartial.overlapMs).toBe(1495);
                expect(delayedPartial.blockFrames).toBe(0);
                expect(delayedPartial.blockSteps).toBe(0);
                expect(delayedPartial.clockWrites).toBe(0);
                expect(delayedPartial.clockGap).toBe(1495)
            } finally {
                performance.now = origNow
            }
        } finally {
            BenchRenderer.setPlaying({playing: true});
            BenchRenderer.clearGraph();
            expect(BenchRenderer.blockRecording).toBeNull();
            expect(BenchRenderer.lastBlockStats).toEqual({clockGap: 0, clockWrites: 0, frames: 0, overlapMs: 0, steps: 0});
            OscilloscopeRenderer.telemetry = null
        }
    });

    test('AC-1 (#23863): Pause preserves unchanged stepCount through announceBlock/Freeze and resumes cleanly on Play', async () => {
        const {gl} = createTrackingGl({floatExt: false});

        BenchRenderer.clearGraph();
        BenchRenderer.context = gl;
        BenchRenderer.canvas  = {height: 240, width: 380};

        const origBlocker  = Neo.main?.addon?.MainThreadBlocker;
        const blockerCalls = [];
        const playingCalls = [];
        const playBtn      = {iconCls: 'fa fa-pause', isDestroyed: false, pressed: false, text: 'Pause', set(cfg) { Object.assign(this, cfg) }};
        const freezeBtn    = {disabled: false, isDestroyed: false};
        const caption      = {isDestroyed: false, text: '', vdom: {}};
        const fakeCanvas   = {
            announceBlock: async () => { BenchRenderer.announceBlock() },
            finishBlock  : async bounds => BenchRenderer.finishBlock(bounds),
            setPlaying   : playing => { playingCalls.push(playing); BenchRenderer.setPlaying({playing}) }
        };

        Neo.ns('Neo.main.addon', true);
        Neo.main.addon.MainThreadBlocker = {
            block: async opts => { blockerCalls.push(opts); return {duration: 3000} }
        };

        const ctrl = Neo.create(ViewportController, {
            blockDuration: 3000,
            component    : {isDestroyed: false, on: () => {}, parent: null, un: () => {}, windowId: 'win-pause-freeze'}
        });

        ctrl.getReference = ref => ({
            'bench-canvas'  : fakeCanvas,
            'freeze-btn'    : freezeBtn,
            'play-toggle'   : playBtn,
            'preset-caption': caption
        }[ref] || null);

        try {
            BenchRenderer.onGraphMounted();
            BenchRenderer.stopLoop();
            const preset = Presets.buildPreset('double-slit');
            BenchRenderer.setScene({clearWave: true, elements: preset.elements, selectedId: preset.selectedId});

            // Pause via controller: Freeze button disables and solver stepCount stays strictly frozen
            ctrl.onTogglePlay();
            expect(ctrl.isPlaying).toBe(false);
            expect(playBtn.text).toBe('Play');
            expect(freezeBtn.disabled).toBe(true);
            expect(playingCalls).toEqual([false]);

            const pausedSteps = BenchRenderer.solver.stepCount;

            // Even if Freeze is invoked programmatically while paused, controller declines without calling MainThreadBlocker
            await ctrl.onFreezeClick({component: freezeBtn});
            expect(blockerCalls).toEqual([]);
            expect(ctrl.isPlaying).toBe(false);
            expect(freezeBtn.disabled).toBe(true);
            expect(caption.text).toContain('paused');

            // And even if BenchRenderer.announceBlock + render() run while paused, solver NEVER advances
            BenchRenderer.announceBlock();
            for (let i = 0; i < 6; i++) {
                BenchRenderer.render()
            }
            const pausedStats = BenchRenderer.finishBlock({end: BenchRenderer.nowEpoch() + 500, start: BenchRenderer.nowEpoch() - 500});
            expect(BenchRenderer.solver.stepCount).toBe(pausedSteps);
            expect(pausedStats.blockSteps).toBe(0);

            // Resume via Play: Freeze button re-enables and solver advances cleanly
            ctrl.onTogglePlay();
            expect(ctrl.isPlaying).toBe(true);
            expect(playBtn.text).toBe('Pause');
            expect(freezeBtn.disabled).toBe(false);
            BenchRenderer.render();
            expect(BenchRenderer.solver.stepCount).toBeGreaterThan(pausedSteps)
        } finally {
            ctrl.destroy();
            BenchRenderer.setPlaying({playing: true});
            BenchRenderer.clearGraph();
            OscilloscopeRenderer.telemetry   = null;
            Neo.main.addon.MainThreadBlocker = origBlocker
        }
    });

    test('AC-1 (#23863): ViewportController onFreezeClick computes proven stall bounds [tResolve-blocked, tDispatch+blocked], rejects delayed delivery, restores watchdog, and clears clockTimer', async () => {
        const origBlocker  = Neo.main?.addon?.MainThreadBlocker;
        const origUpdates  = Neo.manager?.VDomUpdate;
        const origNow      = performance.now;
        const origin       = performance.timeOrigin || 0;
        const announced    = [];
        const finished     = [];
        const clockTexts   = [];
        const blockerCalls = [];
        const fakeButton   = {disabled: false, isDestroyed: false};
        const fakeCaption  = {isDestroyed: false, text: '', vdom: {}};
        const fakeClock    = {isDestroyed: false, text: ''};
        const fakeBadge    = {isDestroyed: false, text: ''};
        let   nowMs        = 10000;
        const fakeCanvas   = {
            announceBlock: async () => { announced.push(nowMs) },
            finishBlock  : async bounds => {
                finished.push(bounds);
                const overlapMs = bounds.end > bounds.start ? Math.round(bounds.end - bounds.start) : 0;
                return {
                    blockFrames: overlapMs > 0 ? 162 : 0,
                    blockSteps : overlapMs > 0 ? 486 : 0,
                    clockGap   : overlapMs > 0 ? 108 : 0,
                    clockWrites: overlapMs > 0 ? 29  : 0,
                    fps        : 58,
                    gpuFbo     : true,
                    gridH      : 224,
                    gridW      : 360,
                    overlapMs,
                    stepCount  : 1486
                }
            },
            setClock     : text => { clockTexts.push(text) }
        };
        const fakeUpdates     = {watchdogThreshold: 5000};
        let   thresholdDuring = 0;
        let   deliveryDelayMs = 6;

        performance.now = () => nowMs;
        Neo.ns('Neo.main.addon', true);
        Neo.main.addon.MainThreadBlocker = {
            block: async opts => {
                blockerCalls.push(opts);
                thresholdDuring = fakeUpdates.watchdogThreshold;
                nowMs          += deliveryDelayMs + 3004;
                return {duration: 3004}
            }
        };
        Neo.ns('Neo.manager', true);
        Neo.manager.VDomUpdate = fakeUpdates;

        const ctrl = Neo.create(ViewportController, {
            blockDuration: 3000,
            component    : {isDestroyed: false, on: () => {}, parent: null, un: () => {}, windowId: 'win-freeze-unit'}
        });

        const origTimeout = ctrl.timeout;
        ctrl.timeout      = async () => {};
        ctrl.getReference = ref => ({
            'bench-canvas'  : fakeCanvas,
            'freeze-btn'    : fakeButton,
            'page-clock'    : fakeClock,
            'preset-caption': fakeCaption,
            'worker-badge'  : fakeBadge
        }[ref] || null);

        try {
            ctrl.startPageClock();
            expect(ctrl.clockTimer).not.toBeNull();
            expect(fakeClock.text).toMatch(/^Main Thread \d{2}:\d{2}:\d{2}\.\d$/);
            expect(clockTexts.length).toBe(1);

            await ctrl.onFreezeClick({component: fakeButton});

            expect(announced).toEqual([10000]);
            expect(blockerCalls).toEqual([{duration: 3000, windowId: 'win-freeze-unit'}]);
            expect(finished).toEqual([{end: origin + 13004, start: origin + 10006}]);
            expect(thresholdDuring).toBe(6000);
            expect(fakeUpdates.watchdogThreshold).toBe(5000);
            expect(fakeButton.disabled).toBe(false);
            expect(ctrl.isFreezing).toBe(false);

            const parsed = JSON.parse(fakeCaption.vdom['data-freeze-result']);
            expect(parsed).toEqual({
                blockedMs  : 3004,
                blockFrames: 162,
                blockSteps : 486,
                clockGap   : 108,
                clockWrites: 29,
                fps        : 58,
                overlapMs  : 2998,
                stepCount  : 1486
            });
            expect(fakeCaption.text).toContain('162 frames & 486 PDE steps');
            expect(fakeBadge.text).toBe('Canvas Worker · 58 fps · 1486 steps · 360×224 GPU FBO');

            // Delayed-delivery negative control: 3500 ms delivery delay makes start > end => 0 ms overlap, 0 frames/steps
            deliveryDelayMs = 3500;
            await ctrl.onFreezeClick({component: fakeButton});
            const delayedParsed = JSON.parse(fakeCaption.vdom['data-freeze-result']);
            expect(delayedParsed.overlapMs).toBe(0);
            expect(delayedParsed.blockFrames).toBe(0);
            expect(delayedParsed.blockSteps).toBe(0);
            expect(fakeCaption.text).toContain('0 ms proven overlap');

            ctrl.stopPageClock();
            expect(ctrl.clockTimer).toBeNull();

            ctrl.startPageClock();
            expect(ctrl.clockTimer).not.toBeNull();
            ctrl.destroy();
            expect(ctrl.isDestroyed).toBe(true);
            expect(ctrl.clockTimer).toBeUndefined()
        } finally {
            performance.now = origNow;
            if (!ctrl.isDestroyed) {
                ctrl.timeout = origTimeout;
                ctrl.stopPageClock()
            }
            Neo.main.addon.MainThreadBlocker = origBlocker;
            Neo.manager.VDomUpdate           = origUpdates
        }
    })
});
