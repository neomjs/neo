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
import ViewportController from '../../../../../examples/worker/resonanceTable/ViewportController.mjs';
import WaveSolver         from '../../../../../examples/worker/resonanceTable/canvas/WaveSolver.mjs';
import WindowManager      from '../../../../../src/manager/Window.mjs';

/**
 * @summary Creates a minimal WebGL2 stub sufficient for `WaveSolver` CPU-fallback stepping in Node.
 * @returns {Object}
 */
function createCpuGlStub() {
    let nextId = 1;
    return {
        CLAMP_TO_EDGE     : 33071,
        LINEAR            : 9729,
        RGBA              : 6408,
        RGBA8             : 32856,
        TEXTURE_2D        : 3553,
        TEXTURE_MAG_FILTER: 10240,
        TEXTURE_MIN_FILTER: 10241,
        TEXTURE_WRAP_S    : 10242,
        TEXTURE_WRAP_T    : 10243,
        UNSIGNED_BYTE     : 5121,
        bindTexture       : () => {},
        createTexture     : () => ({id: `tex-${nextId++}`}),
        deleteTexture     : () => {},
        getExtension      : () => null,
        texImage2D        : () => {},
        texParameteri     : () => {},
        texSubImage2D     : () => {}
    }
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
    DeskCoordinator.ownerViewport      = null;
    DeskCoordinator.ownerWindowId      = null;
    DeskCoordinator.sameOriginDetected = false;
    DeskCoordinator.spawnedWindowNames.clear();
    DeskCoordinator.worldRect          = null;

    DeskRenderer.clearGraph()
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
            windowOpen   : async data => { opened.push(data) }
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

            // Exercise DeskRenderer clearGraph stopping the loop cleanly when last surface departs.
            DeskRenderer.surfaces.set('surf-a', {
                canvas       : null,
                canvasId     : 'surf-a',
                ctx          : null,
                dpr          : 1,
                mountedDrawn : false,
                viewRect     : {height: 300, width: 360, x: 0, y: 0},
                waitGen      : 0,
                waitResolvers: [],
                windowId     : 'close-src'
            });
            DeskRenderer.clearGraph({canvasId: 'surf-a'});
            expect(DeskRenderer.surfaces.size).toBe(0);
            expect(DeskRenderer.rafId).toBeNull();
            expect(DeskRenderer.solver).toBeNull()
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
            windowOpen   : async data => { opened.push(data) }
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
    })
});
