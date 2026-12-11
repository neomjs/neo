/**
 * @file test/playwright/unit/examples/worker/ResonanceTableDesk.spec.mjs
 * @summary Unit coverage for Resonance Table Across-the-Desk multi-window wave propagation:
 * - AC-1: Desk mode switching, popup spawning (`slit`, `lens`, `hydrophone`), popup isolation, and `closeAllPopups`;
 * - AC-2: Unified desktop PDE wave fronts crossing physical inter-window desktop gaps through a Slit Barrier into a Hydrophone;
 * - AC-3: Live `WindowPosition` drags updating unified world coordinates & shifting received RMS without resetting the wave field;
 * - AC-4: Clean popup unregister via surviving carrier window, stale-surface eviction, and zero orphaned loops or leaked resources.
 */

import {setup} from '../../../setup.mjs';

setup({appConfig: {name: 'ResonanceTableDeskUnitTest'}});

import {expect, test}     from '@playwright/test';
import Neo                from '../../../../../src/Neo.mjs';
import * as core          from '../../../../../src/core/_export.mjs';
import DeskCoordinator    from '../../../../../examples/worker/resonanceTable/DeskCoordinator.mjs';
import DeskRenderer       from '../../../../../examples/worker/resonanceTable/canvas/DeskRenderer.mjs';
import InstanceManager    from '../../../../../src/manager/Instance.mjs';
import ViewportController from '../../../../../examples/worker/resonanceTable/ViewportController.mjs';
import WaveSolver         from '../../../../../examples/worker/resonanceTable/canvas/WaveSolver.mjs';
import WindowManager      from '../../../../../src/manager/Window.mjs';

/**
 * @summary Creates a counting WebGL2 stub supporting both CPU-fallback and GPU-FBO paths in Node unit tests.
 * @param {Object} [options={}]
 * @param {Boolean} [options.floatExt=false]
 * @returns {{gl: Object, liveCounts: Function}}
 */
function createTrackingGl({floatExt = false} = {}) {
    let nextId = 1;

    const
        live = {
            buffers     : new Set(),
            framebuffers: new Set(),
            programs    : new Set(),
            shaders     : new Set(),
            textures    : new Set(),
            vertexArrays: new Set()
        },
        alloc = (kind, prefix) => {
            const handle = {id: `${prefix}-${nextId++}`, kind};
            live[kind].add(handle);
            return handle
        },
        free = (kind, handle) => {
            if (!handle || !live[kind].has(handle)) {
                throw new Error(`invalid or double delete for ${kind}: ${JSON.stringify(handle)}`)
            }
            live[kind].delete(handle)
        };

    const gl = {
        ARRAY_BUFFER           : 0x8892,
        BLEND                  : 0x0BE2,
        CLAMP_TO_EDGE          : 0x812F,
        COLOR_ATTACHMENT0      : 0x8CE0,
        COLOR_BUFFER_BIT       : 0x4000,
        COMPILE_STATUS         : 0x8B81,
        FLOAT                  : 0x1406,
        FRAGMENT_SHADER        : 0x8B30,
        FRAMEBUFFER            : 0x8D40,
        FRAMEBUFFER_COMPLETE   : 0x8CD5,
        HALF_FLOAT             : 0x140B,
        LINEAR                 : 0x2601,
        LINK_STATUS            : 0x8B82,
        RGBA                   : 0x1908,
        RGBA16F                : 0x881A,
        RGBA8                  : 0x8058,
        STATIC_DRAW            : 0x88E4,
        TEXTURE0               : 0x84C0,
        TEXTURE1               : 0x84C1,
        TEXTURE_2D             : 0x0DE1,
        TEXTURE_MAG_FILTER     : 0x2800,
        TEXTURE_MIN_FILTER     : 0x2801,
        TEXTURE_WRAP_S         : 0x2802,
        TEXTURE_WRAP_T         : 0x2803,
        TRIANGLE_STRIP         : 0x0005,
        UNSIGNED_BYTE          : 0x1401,
        VERTEX_SHADER          : 0x8B31,
        activeTexture          : () => {},
        attachShader           : () => {},
        bindBuffer             : () => {},
        bindFramebuffer        : () => {},
        bindTexture            : () => {},
        bindVertexArray        : () => {},
        bufferData             : () => {},
        checkFramebufferStatus : () => 0x8CD5,
        clear                  : () => {},
        clearColor             : () => {},
        compileShader          : () => {},
        createBuffer           : () => alloc('buffers', 'buf'),
        createFramebuffer      : () => alloc('framebuffers', 'fbo'),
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
        enableVertexAttribArray: () => {},
        framebufferTexture2D   : () => {},
        getExtension           : name => (floatExt && name === 'EXT_color_buffer_float') ? {} : null,
        getProgramParameter    : () => true,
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

    return {gl, liveCounts}
}

/**
 * @summary Creates a minimal WebGL2 stub sufficient for `WaveSolver` CPU-fallback stepping in Node.
 * @returns {Object}
 */
function createCpuGlStub() {
    return createTrackingGl({floatExt: false}).gl
}

/**
 * @summary Resets `DeskCoordinator` and `DeskRenderer` singleton state cleanly between tests.
 */
function resetSingletons() {
    for (let id of Array.from(DeskCoordinator.windows.keys())) {
        DeskCoordinator.unregisterWindow(id)
    }

    if (DeskCoordinator.telemetryTimer !== null) {
        clearInterval(DeskCoordinator.telemetryTimer);
        DeskCoordinator.telemetryTimer = null
    }

    DeskCoordinator.nextPopupSeq       = 0;
    DeskCoordinator.openGeneration     = 0;
    DeskCoordinator.ownerViewport      = null;
    DeskCoordinator.ownerWindowId      = null;
    DeskCoordinator.sameOriginDetected = false;
    DeskCoordinator.spawnedWindowNames.clear();
    DeskCoordinator.worldRect          = null;

    DeskRenderer.clearGraph();
    DeskRenderer.pausedSurfaces.clear();
    DeskRenderer.isPaused = false
}

test.describe('Resonance Table — Across the Desk multi-window wave propagation', () => {
    test.afterEach(() => {
        resetSingletons()
    });

    test('AC-1: openDeskWindow builds staggered role popup URLs and closeAllPopups closes every spawned window', async () => {
        const opened   = [];
        const closed   = [];
        const origMain = Neo.Main;

        Neo.Main = {
            getWindowData: async () => ({outerWidth: 520, screenLeft: 100, screenTop: 80}),
            windowClose  : async data => { closed.push(data) },
            windowOpen   : async data => { opened.push(data); return true }
        };

        try {
            await DeskCoordinator.openDeskWindow({openerWindowId: 'win-1', role: 'slit',       theme: 'neo-theme-neo-dark'});
            await DeskCoordinator.openDeskWindow({openerWindowId: 'win-1', role: 'lens',       theme: 'neo-theme-neo-light'});
            await DeskCoordinator.openDeskWindow({openerWindowId: 'win-1', role: 'hydrophone', theme: 'neo-theme-neo-dark'});

            expect(opened).toHaveLength(3);
            expect(opened[0].url).toBe('./index.html?desk=slit&owner=win-1&theme=dark');
            expect(opened[1].url).toBe('./index.html?desk=lens&owner=win-1&theme=light');
            expect(opened[2].url).toBe('./index.html?desk=hydrophone&owner=win-1&theme=dark');
            expect(opened[0].windowFeatures).toContain('left=654');
            expect(opened[2].windowFeatures).toContain('left=1048');
            expect(DeskCoordinator.spawnedWindowNames.size).toBe(3);

            DeskCoordinator.closeAllPopups('win-1');

            expect(closed).toHaveLength(1);
            expect(closed[0].windowId).toBe('win-1');
            expect(closed[0].names).toHaveLength(3);
            expect(DeskCoordinator.spawnedWindowNames.size).toBe(0)
        } finally {
            Neo.Main = origMain
        }
    });

    test('AC-2: unified PDE wave fronts propagate across physical desktop gaps through Slit Barrier into Hydrophone', async () => {
        const syncedStates = [];
        const rendererStub = {
            clearGraph  : () => {},
            setDeskState: state => syncedStates.push(state),
            setTheme    : () => {}
        };
        const makeWin = (id, x, y, width=360, height=360) => {
            WindowManager.add({id, innerRect: {height, width, x, y}});
            return {
                canvas    : {id: `canvas-${id}`, renderer: rendererStub},
                canvasRect: {height: height - 56, left: 0, top: 56, width},
                windowId  : id
            }
        };

        try {
            const wSrc  = makeWin('desk-src',  60,  100, 360, 360);
            const wSlit = makeWin('desk-slit', 460, 100, 360, 360); // 40 px physical desktop gap
            const wHyd  = makeWin('desk-hyd',  860, 100, 360, 360); // 40 px physical desktop gap

            await DeskCoordinator.registerWindow({...wSrc,  isPrimary: true, role: 'source'});
            await DeskCoordinator.registerWindow({...wSlit, role: 'slit'});
            await DeskCoordinator.registerWindow({...wHyd,  role: 'hydrophone'});

            const state = syncedStates.at(-1);
            expect(state.surfaces).toHaveLength(3);
            expect(state.elements.map(el => el.kind)).toEqual(['emitter', 'baffle', 'probe']);

            // Verify physical desktop gaps exist between Source -> Slit -> Hydrophone viewRects.
            const [s0, s1, s2] = state.surfaces;
            expect(s1.viewRect.x - (s0.viewRect.x + s0.viewRect.width)).toBe(40);
            expect(s2.viewRect.x - (s1.viewRect.x + s1.viewRect.width)).toBe(40);

            // Step the real generalized WaveSolver over the unified desktop worldRect.
            const gl     = createCpuGlStub();
            const grid   = DeskRenderer.computeGridSize(state.worldRect.width, state.worldRect.height);
            const solver = Neo.create(WaveSolver, {
                damping    : state.damping,
                worldHeight: state.worldRect.height,
                worldWidth : state.worldRect.width
            });

            try {
                solver.setup({compileProgram: () => ({}), forceCpu: true, gl, gridH: grid.gridH, gridW: grid.gridW});

                const relElements = state.elements.map(el => ({
                    ...el,
                    x: el.x - state.worldRect.x,
                    y: el.y - state.worldRect.y
                }));

                solver.syncScene(relElements);
                solver.step(420);

                // Measure live hydrophone RMS on the far side of BOTH desktop gaps + Double-Slit Barrier.
                const relProbe      = relElements.find(el => el.kind === 'probe');
                const centerReading = solver.sampleProbes([relProbe])[0];

                expect(centerReading.rms, 'wave energy must cross both desktop gaps and slits into Hydrophone').toBeGreaterThan(0.03);
                expect(centerReading.rmsDb).toBeGreaterThan(-35);

                // Scan along vertical axis in the Hydrophone window to confirm real diffraction fringe modulation.
                const scan = [];
                for (let dy = -120; dy <= 120; dy += 12) {
                    scan.push({...relProbe, id: `scan-${dy}`, y: relProbe.y + dy})
                }

                const samples = solver.sampleProbes(scan);
                const peak    = Math.max(...samples.map(s => s.rms));
                const trough  = Math.min(...samples.map(s => s.rms));

                expect(peak, 'diffracted interference antinode must strongly exceed dark fringe node').toBeGreaterThan(trough * 1.6)
            } finally {
                solver.release();
                solver.destroy()
            }
        } finally {
            WindowManager.unregister('desk-src');
            WindowManager.unregister('desk-slit');
            WindowManager.unregister('desk-hyd')
        }
    });

    test('AC-3: dragging Hydrophone via WindowPosition updates unified coordinates without resetting wave field', async () => {
        const syncedStates = [];
        const rendererStub = {
            clearGraph  : () => {},
            setDeskState: state => syncedStates.push(state),
            setTheme    : () => {}
        };

        WindowManager.add({id: 'drag-src', innerRect: {height: 360, width: 360, x: 100, y: 120}});
        WindowManager.add({id: 'drag-hyd', innerRect: {height: 360, width: 360, x: 520, y: 120}});

        try {
            await DeskCoordinator.registerWindow({
                canvas    : {id: 'c-drag-src', renderer: rendererStub},
                canvasRect: {height: 300, left: 0, top: 60, width: 360},
                isPrimary : true,
                role      : 'source',
                windowId  : 'drag-src'
            });
            await DeskCoordinator.registerWindow({
                canvas    : {id: 'c-drag-hyd', renderer: rendererStub},
                canvasRect: {height: 300, left: 0, top: 60, width: 360},
                role      : 'hydrophone',
                windowId  : 'drag-hyd'
            });

            const before           = syncedStates.at(-1);
            const beforeProbe      = before.elements.find(el => el.kind === 'probe');
            const initialWorldRect = {...before.worldRect};

            // Drag the Hydrophone window +75 px vertically and +35 px horizontally by its OS title bar.
            const winRecord = WindowManager.get('drag-hyd');
            winRecord.innerRect = {height: 360, width: 360, x: 555, y: 195};
            WindowManager.fire('positionchange', {windowId: 'drag-hyd'});

            const after      = syncedStates.at(-1);
            const afterProbe = after.elements.find(el => el.kind === 'probe');

            expect(afterProbe.x).toBe(beforeProbe.x + 35);
            expect(afterProbe.y).toBe(beforeProbe.y + 75);
            expect(after.resetWave, 'smooth drag inside padded margin must NOT reset live wave field').toBe(false);
            expect(after.worldRect).toEqual(initialWorldRect)
        } finally {
            WindowManager.unregister('drag-src');
            WindowManager.unregister('drag-hyd')
        }
    });

    test('AC-4: closing a popup unregisters via surviving carrier window and stops DeskRenderer loop cleanly', async () => {
        const clearCalls      = [];
        const primaryRenderer = {
            clearGraph  : data => clearCalls.push({via: 'primary', ...data}),
            setDeskState: () => {},
            setTheme    : () => {}
        };
        const deadPopupRenderer = {
            clearGraph  : () => { throw new Error('dead popup port must not be used when carrier survives') },
            setDeskState: () => {},
            setTheme    : () => {}
        };

        WindowManager.add({id: 'close-src',  innerRect: {height: 360, width: 360, x: 100, y: 100}});
        WindowManager.add({id: 'close-slit', innerRect: {height: 360, width: 360, x: 500, y: 100}});

        try {
            await DeskCoordinator.registerWindow({
                canvas    : {id: 'c-close-src', renderer: primaryRenderer},
                canvasRect: {height: 300, left: 0, top: 60, width: 360},
                isPrimary : true,
                role      : 'source',
                windowId  : 'close-src'
            });
            await DeskCoordinator.registerWindow({
                canvas    : {id: 'c-close-slit', renderer: deadPopupRenderer},
                canvasRect: {height: 300, left: 0, top: 60, width: 360},
                role      : 'slit',
                windowId  : 'close-slit'
            });

            expect(DeskCoordinator.windows.size).toBe(2);
            expect(DeskCoordinator.telemetryTimer).not.toBeNull();

            // Simulate popup close disconnect event.
            DeskCoordinator.onWindowDisconnect({windowId: 'close-slit'});

            expect(DeskCoordinator.windows.size).toBe(1);
            expect(clearCalls).toEqual([{canvasId: 'c-close-slit', via: 'primary', windowId: 'close-src'}]);

            // Close the primary window too: timer and worldRect clean up completely.
            DeskCoordinator.unregisterWindow('close-src');
            expect(DeskCoordinator.windows.size).toBe(0);
            expect(DeskCoordinator.telemetryTimer).toBeNull();
            expect(DeskCoordinator.worldRect).toBeNull();

            // Exercise DeskRenderer clearGraph stopping an ACTUALLY RUNNING loop cleanly when last surface departs.
            const {gl} = createTrackingGl({floatExt: false});
            DeskRenderer.masterGl = gl;
            DeskRenderer.surfaces.set('surf-a', {
                canvas       : null,
                canvasId     : 'surf-a',
                ctx          : null,
                dpr          : 1,
                mountedDrawn : false,
                paused       : false,
                viewRect     : {height: 300, width: 360, x: 0, y: 0},
                waitGen      : 0,
                waitResolvers: [],
                windowId     : 'close-src'
            });
            DeskRenderer.setDeskState({
                damping  : 0.0014,
                elements : [],
                surfaces : [{canvasId: 'surf-a', dpr: 1, viewRect: {height: 300, width: 360, x: 0, y: 0}}],
                worldRect: {height: 620, width: 1000, x: 0, y: 0}
            });
            expect(DeskRenderer.rafId, 'loop must be actively scheduled before closing last surface').not.toBeNull();
            const solverId = DeskRenderer.solver.id;

            DeskRenderer.clearGraph({canvasId: 'surf-a'});
            expect(DeskRenderer.surfaces.size).toBe(0);
            expect(DeskRenderer.rafId).toBeNull();
            expect(DeskRenderer.solver).toBeNull();
            expect(Neo.get(solverId), 'released solver must be destroyed from Neo instance registry').toBeNull()
        } finally {
            WindowManager.unregister('close-src');
            WindowManager.unregister('close-slit')
        }
    });

    test('AC-1 & AC-3: same-origin fallback assigns staggered non-overlapping slots and nudgeVirtualOffset moves coordinates live', async () => {
        const syncedStates = [];
        const rendererStub = {
            clearGraph  : () => {},
            setDeskState: state => syncedStates.push(state),
            setTheme    : () => {}
        };

        WindowManager.add({id: 'wl-src', innerRect: {height: 360, width: 420, x: 0, y: 0}});
        WindowManager.add({id: 'wl-hyd', innerRect: {height: 360, width: 360, x: 0, y: 0}});

        try {
            await DeskCoordinator.registerWindow({
                canvas    : {id: 'c-wl-src', renderer: rendererStub},
                canvasRect: {height: 300, left: 0, top: 60, width: 420},
                isPrimary : true,
                role      : 'source',
                windowId  : 'wl-src'
            });
            await DeskCoordinator.registerWindow({
                canvas    : {id: 'c-wl-hyd', renderer: rendererStub},
                canvasRect: {height: 300, left: 0, top: 60, width: 360},
                role      : 'hydrophone',
                windowId  : 'wl-hyd'
            });

            expect(DeskCoordinator.sameOriginDetected).toBe(true);
            const s1 = syncedStates.at(-1);
            expect(s1.surfaces[1].viewRect.x).toBeGreaterThan(s1.surfaces[0].viewRect.x + s1.surfaces[0].viewRect.width);

            const beforeX = s1.elements.find(el => el.kind === 'probe').x;
            DeskCoordinator.nudgeVirtualOffset({dx: 40, dy: -20, windowId: 'wl-hyd'});
            const s2 = syncedStates.at(-1);
            expect(s2.elements.find(el => el.kind === 'probe').x).toBe(beforeX + 40)
        } finally {
            WindowManager.unregister('wl-src');
            WindowManager.unregister('wl-hyd')
        }
    });

    test('AC-1: ViewportController.enterDeskMode pauses bench, hides bench UI, mounts DeskWindow, and onExitDeskMode restores bench', () => {
        const added        = [];
        const removed      = [];
        const playingCalls = [];
        const origMain     = Neo.Main;
        const opened       = [];

        Neo.Main = {
            getWindowData: async () => ({outerWidth: 540, screenLeft: 40, screenTop: 40}),
            windowClose  : async () => {},
            windowOpen   : async data => { opened.push(data); return true }
        };

        const headerStub    = {hidden: false};
        const workspaceStub = {hidden: false};
        const benchStub     = {setPlaying: flag => playingCalls.push(flag)};
        const clsList       = new Set();
        const viewportStub  = {
            add        : cfg => { const item = {cfg, isDestroyed: false}; added.push(item); return item },
            addCls     : c => clsList.add(c),
            isDestroyed: false,
            on         : () => {},
            parent     : null,
            remove     : item => removed.push(item),
            removeCls  : c => clsList.delete(c),
            theme      : 'neo-theme-neo-dark',
            un         : () => {},
            windowId   : 'vc-win-1'
        };

        const controller = Neo.create(ViewportController, {component: viewportStub});
        controller.benchBuilt   = true;
        controller.getReference = ref => {
            if (ref === 'bench-header')    return headerStub;
            if (ref === 'bench-workspace') return workspaceStub;
            if (ref === 'bench-canvas')    return benchStub;
            return null
        };

        try {
            controller.enterDeskMode({role: 'source', spawnPopups: true});

            expect(controller.deskMode).toBe(true);
            expect(headerStub.hidden).toBe(true);
            expect(workspaceStub.hidden).toBe(true);
            expect(playingCalls).toEqual([false]);
            expect(clsList.has('resonance-desk-mode')).toBe(true);
            expect(added).toHaveLength(1);
            expect(added[0].cfg.deskRole).toBe('source');
            expect(added[0].cfg.isPrimary).toBe(true);

            controller.onExitDeskMode();

            expect(controller.deskMode).toBe(false);
            expect(headerStub.hidden).toBe(false);
            expect(workspaceStub.hidden).toBe(false);
            expect(playingCalls).toEqual([false, true]);
            expect(removed).toHaveLength(1);
            expect(clsList.has('resonance-desk-mode')).toBe(false)
        } finally {
            controller.destroy();
            Neo.Main = origMain
        }
    });

    test('RA-1: preserves in-flight wave field, phase clock, and energized probe across a 1-px bounds crossing', async () => {
        const {gl} = createTrackingGl({floatExt: false});
        DeskRenderer.masterGl = gl;

        const rendererProxy = {
            clearGraph  : data => DeskRenderer.clearGraph(data),
            setDeskState: state => DeskRenderer.setDeskState(state),
            setTheme    : data => DeskRenderer.setTheme(data)
        };
        const makeWin = (id, x, y, width=360, height=360) => {
            WindowManager.add({id, innerRect: {height, width, x, y}});
            return {
                canvas    : {id: `c-bound-${id}`, renderer: rendererProxy},
                canvasRect: {height: height - 56, left: 0, top: 56, width},
                windowId  : id
            }
        };

        try {
            const wSrc  = makeWin('b-src',  60,  120, 400, 360);
            const wSlit = makeWin('b-slit', 500, 120, 360, 360);
            const wHyd  = makeWin('b-hyd',  900, 120, 360, 360);

            await DeskCoordinator.registerWindow({...wSrc,  isPrimary: true, role: 'source'});
            await DeskCoordinator.registerWindow({...wSlit, role: 'slit'});
            await DeskCoordinator.registerWindow({...wHyd,  role: 'hydrophone'});

            // Energize the shared PDE field across both desktop gaps into the Hydrophone probe.
            DeskRenderer.solver.step(420);

            const initialWorld = {...DeskCoordinator.worldRect};
            // Position Hydrophone at the exact last pixel inside EDGE_TRIGGER (50 px from right boundary).
            const edgeX = initialWorld.x + initialWorld.width - 50 - 360;
            WindowManager.get('b-hyd').innerRect = {height: 360, width: 360, x: edgeX, y: 120};
            WindowManager.fire('positionchange', {windowId: 'b-hyd'});

            // Step so the probe at edgeX is strongly energized right before the 1-px crossing.
            DeskRenderer.solver.step(90);

            const sampleProbe = () => {
                const probe = DeskRenderer.worldElements.find(el => el.kind === 'probe');
                return DeskRenderer.solver.sampleProbes([{
                    ...probe,
                    x: probe.x - DeskRenderer.worldRect.x,
                    y: probe.y - DeskRenderer.worldRect.y
                }])[0]
            };

            const beforeSolverId = DeskRenderer.solver.id;
            const beforeStep     = DeskRenderer.solver.stepCount;
            const beforeSimTime  = DeskRenderer.solver.simTime;
            const beforeReading  = sampleProbe();

            expect(beforeReading.rms, 'probe must be energized before 1-px bounds crossing').toBeGreaterThan(0.02);

            // Cross the padded boundary by exactly 1 px (edgeX -> edgeX + 1), forcing worldRect expansion.
            WindowManager.get('b-hyd').innerRect = {height: 360, width: 360, x: edgeX + 1, y: 120};
            WindowManager.fire('positionchange', {windowId: 'b-hyd'});

            expect(DeskCoordinator.worldRect.width).toBeGreaterThan(initialWorld.width);
            expect(DeskRenderer.solver.id).not.toBe(beforeSolverId);
            expect(Neo.get(beforeSolverId), 'replaced solver must be destroyed from Neo registry').toBeNull();

            // Immediately after remap, solver clock and overlapping wave energy survive intact.
            expect(DeskRenderer.solver.stepCount).toBe(beforeStep);
            expect(DeskRenderer.solver.simTime).toBeCloseTo(beforeSimTime, 6);
            expect(sampleProbe().rms, 'energized probe must stay live immediately after 1-px remap').toBeGreaterThan(beforeReading.rms * 0.65);

            // Stepping forward continues monotonically without dropping RMS to 0.
            DeskRenderer.solver.step(3);
            expect(DeskRenderer.solver.stepCount).toBe(beforeStep + 3);
            expect(DeskRenderer.solver.simTime).toBeGreaterThan(beforeSimTime);
            expect(sampleProbe().rms, 'energized probe must stay live across post-remap step').toBeGreaterThan(0.015)
        } finally {
            WindowManager.unregister('b-src');
            WindowManager.unregister('b-slit');
            WindowManager.unregister('b-hyd')
        }
    });

    test('RA-2: clears automatic same-origin offsets when real coordinates diverge while preserving manual offsets', async () => {
        const syncedStates = [];
        const rendererStub = {
            clearGraph  : () => {},
            setDeskState: state => syncedStates.push(state),
            setTheme    : () => {}
        };

        WindowManager.add({id: 'so-src',  innerRect: {height: 360, width: 400, x: 80, y: 100}});
        WindowManager.add({id: 'so-slit', innerRect: {height: 360, width: 360, x: 80, y: 100}});
        WindowManager.add({id: 'so-hyd',  innerRect: {height: 360, width: 360, x: 80, y: 100}});

        try {
            await DeskCoordinator.registerWindow({
                canvas    : {id: 'c-so-src', renderer: rendererStub},
                canvasRect: {height: 300, left: 0, top: 60, width: 400},
                isPrimary : true,
                role      : 'source',
                windowId  : 'so-src'
            });
            await DeskCoordinator.registerWindow({
                canvas    : {id: 'c-so-slit', renderer: rendererStub},
                canvasRect: {height: 300, left: 0, top: 60, width: 360},
                role      : 'slit',
                windowId  : 'so-slit'
            });
            await DeskCoordinator.registerWindow({
                canvas    : {id: 'c-so-hyd', renderer: rendererStub},
                canvasRect: {height: 300, left: 0, top: 60, width: 360},
                role      : 'hydrophone',
                windowId  : 'so-hyd'
            });

            // All three at x=80 triggers same-origin fallback auto-stagger.
            expect(DeskCoordinator.sameOriginDetected).toBe(true);
            const staggered = syncedStates.at(-1).surfaces.map(s => s.viewRect.x);
            expect(staggered[0]).toBe(80);
            expect(staggered[1]).toBeGreaterThan(80);
            expect(staggered[2]).toBeGreaterThan(staggered[1]);

            // Real OS coordinates arrive: 80 / 500 / 900 -> auto-offsets clear to exact physical positions.
            WindowManager.get('so-slit').innerRect = {height: 360, width: 360, x: 500, y: 100};
            WindowManager.fire('positionchange', {windowId: 'so-slit'});
            WindowManager.get('so-hyd').innerRect  = {height: 360, width: 360, x: 900, y: 100};
            WindowManager.fire('positionchange', {windowId: 'so-hyd'});

            expect(DeskCoordinator.sameOriginDetected).toBe(false);
            const physical = syncedStates.at(-1).surfaces.map(s => s.viewRect.x);
            expect(physical).toEqual([80, 500, 900]);

            // Deliberate manual offset survives same-origin collapse and divergence while auto-offset still clears.
            WindowManager.get('so-slit').innerRect = {height: 360, width: 360, x: 80, y: 100};
            WindowManager.fire('positionchange', {windowId: 'so-slit'});
            WindowManager.get('so-hyd').innerRect  = {height: 360, width: 360, x: 80, y: 100};
            WindowManager.fire('positionchange', {windowId: 'so-hyd'});
            expect(DeskCoordinator.sameOriginDetected).toBe(true);

            DeskCoordinator.nudgeVirtualOffset({dx: 40, dy: 0, windowId: 'so-slit'});
            const manualSlitOffsetX = DeskCoordinator.getWindowEntry('so-slit').virtualOffset.x;

            WindowManager.get('so-slit').innerRect = {height: 360, width: 360, x: 500, y: 100};
            WindowManager.fire('positionchange', {windowId: 'so-slit'});
            WindowManager.get('so-hyd').innerRect  = {height: 360, width: 360, x: 900, y: 100};
            WindowManager.fire('positionchange', {windowId: 'so-hyd'});

            expect(DeskCoordinator.sameOriginDetected).toBe(false);
            const afterManual = syncedStates.at(-1).surfaces.map(s => s.viewRect.x);
            expect(afterManual).toEqual([80, 500 + manualSlitOffsetX, 900])
        } finally {
            WindowManager.unregister('so-src');
            WindowManager.unregister('so-slit');
            WindowManager.unregister('so-hyd')
        }
    });

    test('RA-3: surface-aware pause and resume keep visible peers advancing and restart loop cleanly', async () => {
        const {gl}    = createTrackingGl({floatExt: false});
        const draws   = {slit: 0, src: 0};
        const makeCtx = key => ({
            arc         : () => {},
            beginPath   : () => {},
            drawImage   : () => {},
            fill        : () => {},
            fillRect    : () => { draws[key]++ },
            lineTo      : () => {},
            moveTo      : () => {},
            restore     : () => {},
            save        : () => {},
            setTransform: () => {},
            stroke      : () => {},
            strokeRect  : () => {},
            translate   : () => {},
            rotate      : () => {}
        });

        DeskRenderer.masterGl = gl;
        DeskRenderer.surfaces.set('p-src', {
            canvas       : {height: 300, width: 360},
            canvasId     : 'p-src',
            ctx          : makeCtx('src'),
            dpr          : 1,
            mountedDrawn : false,
            paused       : false,
            viewRect     : {height: 300, width: 360, x: 0, y: 0},
            waitGen      : 0,
            waitResolvers: [],
            windowId     : 'w-src'
        });
        DeskRenderer.surfaces.set('p-slit', {
            canvas       : {height: 300, width: 360},
            canvasId     : 'p-slit',
            ctx          : makeCtx('slit'),
            dpr          : 1,
            mountedDrawn : false,
            paused       : false,
            viewRect     : {height: 300, width: 360, x: 400, y: 0},
            waitGen      : 0,
            waitResolvers: [],
            windowId     : 'w-slit'
        });

        const origWorker = Neo.currentWorker;
        Neo.currentWorker = {
            canvasWindowMap: {
                'p-slit': {'w-slit': {}},
                'p-src' : {'w-src' : {}}
            }
        };

        try {
            DeskRenderer.setDeskState({
                damping : 0.0014,
                elements: [],
                surfaces: [
                    {canvasId: 'p-src',  dpr: 1, viewRect: {height: 300, width: 360, x: 0,   y: 0}},
                    {canvasId: 'p-slit', dpr: 1, viewRect: {height: 300, width: 360, x: 400, y: 0}}
                ],
                worldRect: {height: 620, width: 1000, x: 0, y: 0}
            });

            // Wait for at least one live tick with both surfaces active.
            await expect.poll(() => DeskRenderer.solver.stepCount, {timeout: 2000}).toBeGreaterThan(0);

            // Pause ONLY the slit host: visible source peer and shared solver must KEEP advancing.
            DeskRenderer.pause({canvasId: 'p-slit', windowId: 'w-slit'});
            expect(DeskRenderer.isPaused).toBe(false);
            expect(DeskRenderer.rafId).not.toBeNull();

            const stepAtSlitPause = DeskRenderer.solver.stepCount;
            const slitDrawsPaused = draws.slit;
            const srcDrawsPaused  = draws.src;

            await expect.poll(() => DeskRenderer.solver.stepCount, {timeout: 2000}).toBeGreaterThan(stepAtSlitPause + 3);
            expect(draws.src).toBeGreaterThan(srcDrawsPaused);
            expect(draws.slit, 'paused surface must skip redundant blits').toBe(slitDrawsPaused);

            // Pausing the remaining visible surface stops the shared loop cleanly.
            DeskRenderer.pause({canvasId: 'p-src', windowId: 'w-src'});
            expect(DeskRenderer.isPaused).toBe(true);
            expect(DeskRenderer.rafId).toBeNull();

            const stepAllPaused = DeskRenderer.solver.stepCount;

            // Resuming just the slit host restarts the shared loop and advances solver stepCount again.
            DeskRenderer.resume({canvasId: 'p-slit', windowId: 'w-slit'});
            expect(DeskRenderer.isPaused).toBe(false);
            expect(DeskRenderer.rafId).not.toBeNull();

            await expect.poll(() => DeskRenderer.solver.stepCount, {timeout: 2000}).toBeGreaterThan(stepAllPaused + 3);
            expect(draws.slit).toBeGreaterThan(slitDrawsPaused);

            // Closing the remaining active surfaces while the loop is actively running cancels rafId and tears down solver.
            const liveSolverId = DeskRenderer.solver.id;
            DeskRenderer.clearGraph({canvasId: 'p-src'});
            expect(DeskRenderer.rafId).not.toBeNull();

            DeskRenderer.clearGraph({canvasId: 'p-slit'});
            expect(DeskRenderer.surfaces.size).toBe(0);
            expect(DeskRenderer.rafId).toBeNull();
            expect(DeskRenderer.solver).toBeNull();
            expect(Neo.get(liveSolverId)).toBeNull()
        } finally {
            Neo.currentWorker = origWorker
        }
    });

    test('RA-4: destroys replaced WaveSolver instances and releases all GPU handles across repeated resizes and teardown', () => {
        const {gl, liveCounts} = createTrackingGl({floatExt: true});
        DeskRenderer.masterGl = gl;

        const seenIds = [];

        DeskRenderer.setDeskState({
            damping  : 0.0014,
            elements : [],
            surfaces : [],
            worldRect: {height: 620, width: 1000, x: 0, y: 0}
        });
        seenIds.push(DeskRenderer.solver.id);
        expect(Neo.get(seenIds[0])).toBe(DeskRenderer.solver);

        // Repeated bounds shifts/expansions force solver replacement (including GPU REMAP_FS path).
        for (const rect of [
            {height: 620, width: 1300, x: -40,  y: 0},
            {height: 760, width: 1650, x: -120, y: -60},
            {height: 680, width: 1200, x: 40,   y: 20}
        ]) {
            const prevId = DeskRenderer.solver.id;
            DeskRenderer.setDeskState({damping: 0.0014, elements: [], surfaces: [], worldRect: rect});
            expect(DeskRenderer.solver.id).not.toBe(prevId);
            expect(Neo.get(prevId), `replaced solver ${prevId} must be destroyed`).toBeNull();
            seenIds.push(DeskRenderer.solver.id)
        }

        const lastId = seenIds.at(-1);
        expect(Neo.get(lastId)).toBe(DeskRenderer.solver);

        DeskRenderer.clearGraph();
        expect(DeskRenderer.solver).toBeNull();
        expect(Neo.get(lastId), 'final solver must be destroyed on releaseMaster').toBeNull();
        expect(liveCounts()).toEqual({
            buffers     : 0,
            framebuffers: 0,
            programs    : 0,
            shaders     : 0,
            textures    : 0,
            vertexArrays: 0
        })
    });

    test('RA-5: fences pending opens across exit, ignores refused opens, and closes late acknowledgments', async () => {
        const opened   = [];
        const closed   = [];
        const origMain = Neo.Main;

        // Case 1: exit happens while getWindowData is still pending -> windowOpen must never fire.
        let resolveData;
        Neo.Main = {
            getWindowData: () => new Promise(resolve => { resolveData = resolve }),
            windowClose  : async data => { closed.push(data) },
            windowOpen   : async data => { opened.push(data); return true }
        };

        try {
            const pendingOpen = DeskCoordinator.openDeskWindow({openerWindowId: 'win-1', role: 'lens', theme: 'neo-theme-neo-dark'});

            DeskCoordinator.closeAllPopups('win-1');
            resolveData({outerWidth: 520, screenLeft: 100, screenTop: 80});

            expect(await pendingOpen).toBeNull();
            expect(opened).toHaveLength(0);
            expect(DeskCoordinator.spawnedWindowNames.size).toBe(0);

            // Case 2: browser refuses/blocks popup (windowOpen -> false) -> must not retain popup name.
            Neo.Main = {
                getWindowData: async () => ({outerWidth: 520, screenLeft: 100, screenTop: 80}),
                windowClose  : async data => { closed.push(data) },
                windowOpen   : async data => { opened.push(data); return false }
            };

            const refused = await DeskCoordinator.openDeskWindow({openerWindowId: 'win-1', role: 'slit', theme: 'neo-theme-neo-dark'});
            expect(refused).toBeNull();
            expect(opened).toHaveLength(1);
            expect(DeskCoordinator.spawnedWindowNames.size).toBe(0);

            // Case 3: exit occurs while windowOpen is awaiting acknowledgment -> late true ack immediately closes popup.
            let resolveOpen;
            let lateWinName;
            Neo.Main = {
                getWindowData: async () => ({outerWidth: 520, screenLeft: 100, screenTop: 80}),
                windowClose  : async data => { closed.push(data) },
                windowOpen   : data => new Promise(resolve => {
                    lateWinName = data.windowName;
                    opened.push(data);
                    resolveOpen = resolve
                })
            };

            const lateOpen = DeskCoordinator.openDeskWindow({openerWindowId: 'win-1', role: 'hydrophone', theme: 'neo-theme-neo-dark'});
            await expect.poll(() => Boolean(resolveOpen), {timeout: 2000}).toBe(true);

            DeskCoordinator.closeAllPopups('win-1');
            resolveOpen(true);

            expect(await lateOpen).toBeNull();
            expect(DeskCoordinator.spawnedWindowNames.size).toBe(0);
            expect(closed).toContainEqual({names: [lateWinName], windowId: 'win-1'})
        } finally {
            Neo.Main = origMain
        }
    });

    test('RA-6: keeps default vertical slit barrier solid at large 7680x1000 span including exact between-cell positions', () => {
        const gl     = createCpuGlStub();
        const grid   = DeskRenderer.computeGridSize(7680, 1000);
        const solver = Neo.create(WaveSolver, {worldHeight: 1000, worldWidth: 7680});

        expect(grid).toEqual({gridH: 96, gridW: 400});

        const countSolidCells = () => {
            let count = 0;
            for (let i = 0; i < solver.gridW * solver.gridH; i++) {
                if (solver.mediumData[i * 4] === 255) {
                    count++
                }
            }
            return count
        };

        try {
            solver.setup({compileProgram: () => ({}), forceCpu: true, gl, gridH: grid.gridH, gridW: grid.gridW});

            const baseSlit = {...DeskCoordinator.DESK_ROLES.slit.element, id: 'wide-slit', y: 500};

            // Sweep across a full horizontal cell pitch (19.2 px) starting at exact between-cell x=3840.
            for (let x = 3840; x <= 3860; x += 2) {
                solver.syncScene([{...baseSlit, x}]);
                expect(countSolidCells(), `solid barrier cells at x=${x} must never collapse to zero`).toBeGreaterThanOrEqual(16)
            }

            // At exact between-cell x=3840, verify both slit apertures (y = 500 +- 46) stay open while septum (y = 500) is solid.
            solver.syncScene([{...baseSlit, x: 3840}]);

            const obstacleAt = (worldX, worldY) => {
                const gx = Math.max(0, Math.min(solver.gridW - 1, Math.floor((worldX / 7680) * solver.gridW)));
                const gy = Math.max(0, Math.min(solver.gridH - 1, Math.floor((1 - worldY / 1000) * solver.gridH)));
                return solver.mediumData[(gy * solver.gridW + gx) * 4]
            };

            expect(obstacleAt(3830.4, 500), 'central septum between slits must be solid').toBe(255);
            expect(obstacleAt(3830.4, 500 - 46), 'upper slit aperture must remain open').toBe(0);
            expect(obstacleAt(3830.4, 500 + 46), 'lower slit aperture must remain open').toBe(0);
            expect(obstacleAt(3830.4, 500 - 110), 'upper barrier wing must be solid').toBe(255);
            expect(obstacleAt(3830.4, 500 + 110), 'lower barrier wing must be solid').toBe(255)
        } finally {
            solver.release();
            solver.destroy()
        }
    })
});
