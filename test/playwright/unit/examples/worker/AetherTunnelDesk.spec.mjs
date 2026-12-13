import {setup} from '../../../setup.mjs';

const appName = 'AetherTunnelDeskUnitTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name: appName
    }
});

import {expect, test}  from '@playwright/test';
import Neo             from '../../../../../src/Neo.mjs';
import * as core       from '../../../../../src/core/_export.mjs';
import AeroTelemetry   from '../../../../../examples/worker/aetherTunnel/canvas/AeroTelemetry.mjs';
import DeskCanvas      from '../../../../../examples/worker/aetherTunnel/DeskCanvas.mjs';
import DeskCoordinator from '../../../../../examples/worker/aetherTunnel/DeskCoordinator.mjs';
import DeskRenderer    from '../../../../../examples/worker/aetherTunnel/canvas/DeskRenderer.mjs';
import DeskWindow      from '../../../../../examples/worker/aetherTunnel/DeskWindow.mjs';
import FluidSolver     from '../../../../../examples/worker/aetherTunnel/canvas/FluidSolver.mjs';
import PolarRenderer   from '../../../../../examples/worker/aetherTunnel/canvas/PolarRenderer.mjs';
import TunnelViewport  from '../../../../../examples/worker/aetherTunnel/Viewport.mjs';
import WindowManager   from '../../../../../src/manager/Window.mjs';
import {PRESETS}       from '../../../../../examples/worker/aetherTunnel/presets.mjs';

function resetCoordinator() {
    for (let winId of Array.from(DeskCoordinator.windows.keys())) {
        DeskCoordinator.unregisterWindow(winId)
    }

    if (DeskCoordinator.telemetryTimer !== null) {
        clearInterval(DeskCoordinator.telemetryTimer);
        DeskCoordinator.telemetryTimer = null
    }

    DeskCoordinator.nextPopupSeq           = 0;
    DeskCoordinator.openGeneration         = 0;
    DeskCoordinator.ownerViewport          = null;
    DeskCoordinator.ownerWindowId          = null;
    DeskCoordinator.pendingRoleCounts.clear();
    DeskCoordinator.worldRect              = null;
    DeskCoordinator.sameOriginDetected     = false;
    DeskCoordinator.latestPrimaryTelemetry = null;
    DeskCoordinator.recordedRuns           = [];
    DeskCoordinator.spawnedWindowNames.clear()
}

test.describe('Aether Tunnel Across the Desk — unit physics, coordinator, multi-surface polar, and lifecycle', () => {
    test.afterEach(() => {
        resetCoordinator();
        DeskRenderer.clearGraph();
        PolarRenderer.clearGraph();
        PolarRenderer.snapshot = null;
        PolarRenderer.theme    = 'dark'
    });

    test('FluidSolver.buildMultiMask rasterizes multiple obstacles and DeskRenderer.computeCropRect maps desktop coords to y-up UV', () => {
        const
            singleAirfoil = FluidSolver.buildMultiMask({
                height   : 80,
                obstacles: [{angle: 12, chord: 0.16, cx: 0.25, cy: 0.5, profile: '2412', shape: 'airfoil'}],
                width    : 160
            }),
            dualMask      = FluidSolver.buildMultiMask({
                height   : 80,
                obstacles: [
                    {angle: 12, chord: 0.16, cx: 0.25, cy: 0.5, profile: '2412', shape: 'airfoil'},
                    {cx: 0.68, cy: 0.5, radius: 0.08, shape: 'cylinder'}
                ],
                width    : 160
            }),
            count         = m => m.reduce((sum, v) => sum + (v ? 1 : 0), 0);

        expect(count(singleAirfoil)).toBeGreaterThan(25);
        expect(count(dualMask)).toBeGreaterThan(count(singleAirfoil) + 25);

        // Verify y-down desktop rectangle maps accurately to y-up WebGL UV slice
        const
            world = {height: 800, width: 1600, x: 0, y: 0},
            topW  = DeskRenderer.computeCropRect({height: 200, width: 400, x: 200, y: 100}, world),
            botW  = DeskRenderer.computeCropRect({height: 200, width: 400, x: 1000, y: 500}, world);

        expect(topW).toEqual([0.125, 0.625, 0.25, 0.25]);
        expect(botW).toEqual([0.625, 0.125, 0.25, 0.25])
    });

    test('downstream Wake Chamber observes shed vortices inline and drops immediately when moved vertically out of the wake (AC-2)', () => {
        const
            cpu       = Neo.create(FluidSolver, {height: 80, width: 160}),
            telemetry = Neo.create(AeroTelemetry, {sampleIntervalMs: 50}),
            worldRect = {height: 760, width: 1180, x: 0, y: 0},
            intakeVr  = {height: 280, width: 420, x: 100, y: 240},
            wakeInVr  = {height: 280, width: 340, x: 560, y: 240},
            wakeOutVr = {height: 280, width: 340, x: 560, y: 470};

        try {
            DeskRenderer.set({
                cpu,
                fallback        : true,
                settings        : {...PRESETS.karman, obstacle: 'cylinder', wind: 1.6},
                settingsRevision: 1,
                telemetry,
                worldRect
            });

            DeskRenderer.surfaces.set('intake-c', {
                canvas  : null,
                canvasId: 'intake-c',
                ctx     : null,
                dpr     : 1,
                drawn   : false,
                paused  : false,
                role    : 'intake',
                viewRect: intakeVr,
                waitGen : 0,
                waiters : [],
                windowId: 'w-intake'
            });
            DeskRenderer.surfaces.set('wake-c', {
                canvas  : null,
                canvasId: 'wake-c',
                ctx     : null,
                dpr     : 1,
                drawn   : false,
                paused  : false,
                role    : 'wake',
                viewRect: wakeInVr,
                waitGen : 0,
                waiters : [],
                windowId: 'w-wake'
            });

            const intakeCrop = DeskRenderer.computeCropRect(intakeVr, worldRect);

            DeskRenderer.obstacles = [{
                cx    : intakeCrop[0] + 0.28 * intakeCrop[2],
                cy    : intakeCrop[1] + 0.5 * intakeCrop[3],
                radius: 0.11 * intakeCrop[3],
                shape : 'cylinder'
            }];
            DeskRenderer.uploadMask();
            cpu.reset(1.6);

            for (let i = 0; i < 112; i++) {
                DeskRenderer.stepCpu(0.016);
                DeskRenderer.steps++
            }

            DeskRenderer.sampleDeskTelemetry(500);

            const
                inlinePacket  = DeskRenderer.getDeskTelemetry(),
                inlineMetrics = inlinePacket.windowMetrics['w-wake'];

            expect(inlinePacket.primaryTelemetry?.available).toBe(true);
            expect(inlinePacket.primaryTelemetry.cd).toBeGreaterThan(0.1);
            expect(inlineMetrics).toBeTruthy();
            expect(inlineMetrics.inWake).toBe(true);
            expect(inlineMetrics.regime).toBe('Vortex Wake');
            expect(inlineMetrics.velocityDeficit).toBeGreaterThan(0.15);
            expect(inlineMetrics.peakCurl).toBeGreaterThan(0.15);

            // Move Wake Chamber vertically out of the wake band inside the same worldRect
            DeskRenderer.surfaces.get('wake-c').viewRect = wakeOutVr;
            DeskRenderer.sampleDeskTelemetry(700);

            const
                offsetPacket  = DeskRenderer.getDeskTelemetry(),
                offsetMetrics = offsetPacket.windowMetrics['w-wake'];

            expect(offsetMetrics).toBeTruthy();
            expect(offsetMetrics.peakCurl).toBeLessThan(inlineMetrics.peakCurl);
            expect(offsetMetrics.velocityDeficit).toBeLessThan(inlineMetrics.velocityDeficit);
            expect(offsetMetrics.inWake).toBe(false);
            expect(offsetMetrics.regime).toBe('Calm Laminar')
        } finally {
            DeskRenderer.clearGraph();
            if (!telemetry.isDestroyed) telemetry.destroy();
            if (!cpu.isDestroyed) cpu.destroy()
        }
    });

    test('remaps in-flight flow and pins desktop smoke inlets across a worldRect bounds expansion', () => {
        const
            cpu         = Neo.create(FluidSolver, {height: 80, width: 160}),
            telemetry   = Neo.create(AeroTelemetry, {sampleIntervalMs: 50}),
            worldBefore = {height: 520, width: 1120, x: 0, y: 0},
            worldAfter  = {height: 1040, width: 1120, x: 0, y: 0},
            intakeVr    = {height: 280, width: 420, x: 100, y: 120},
            wakeBefore  = {height: 280, width: 340, x: 560, y: 120},
            wakeAfter   = {height: 280, width: 340, x: 560, y: 660};

        const measureWakeCenterY = (worldRect, desktopX) => {
            const nx    = (desktopX - worldRect.x) / worldRect.width;
            let   bestY = null, maxDef = -Infinity;

            for (let wy = intakeVr.y + 20; wy <= intakeVr.y + intakeVr.height - 20; wy += 4) {
                const ny  = 1 - (wy - worldRect.y) / worldRect.height;
                const u   = cpu.sample({field: cpu.u, x: nx, y: ny});
                const def = 1.6 - u;

                if (def > maxDef) {
                    maxDef = def;
                    bestY  = wy
                }
            }

            return {bestY, maxDef}
        };

        try {
            DeskRenderer.set({
                cpu,
                fallback        : true,
                hasWorldRect    : true,
                settings        : {...PRESETS.karman, obstacle: 'cylinder', wind: 1.6},
                settingsRevision: 1,
                telemetry,
                worldRect       : {...worldBefore}
            });

            DeskRenderer.surfaces.set('intake-r', {
                canvas: null, canvasId: 'intake-r', ctx: null, dpr: 1, drawn: false,
                paused: false, role: 'intake', viewRect: intakeVr, waitGen: 0, waiters: [], windowId: 'w-intake'
            });
            DeskRenderer.surfaces.set('wake-r', {
                canvas: null, canvasId: 'wake-r', ctx: null, dpr: 1, drawn: false,
                paused: false, role: 'wake', viewRect: wakeBefore, waitGen: 0, waiters: [], windowId: 'w-wake'
            });

            const intakeCrop = DeskRenderer.computeCropRect(intakeVr, worldBefore);

            DeskRenderer.obstacles = [{
                cx    : intakeCrop[0] + 0.28 * intakeCrop[2],
                cy    : intakeCrop[1] + 0.5 * intakeCrop[3],
                radius: 0.11 * intakeCrop[3],
                shape : 'cylinder'
            }];
            DeskRenderer.uploadMask();
            cpu.reset(1.6);

            for (let i = 0; i < 90; i++) {
                DeskRenderer.stepCpu(0.016);
                DeskRenderer.steps++
            }

            const
                inletsBeforeY = DeskRenderer.computeSmokeInlets().map(item => Math.round(worldBefore.y + (1 - item.y) * worldBefore.height)),
                beforeCenter  = measureWakeCenterY(worldBefore, 680);

            expect(beforeCenter.maxDef).toBeGreaterThan(0.2);

            // Expand worldRect downward to 2x height (like dragging Wake Chamber from top 22 to top 560)
            const intakeCropAfter = DeskRenderer.computeCropRect(intakeVr, worldAfter);

            DeskRenderer.setDeskState({
                obstacles: [{
                    cx    : intakeCropAfter[0] + 0.28 * intakeCropAfter[2],
                    cy    : intakeCropAfter[1] + 0.5 * intakeCropAfter[3],
                    radius: 0.11 * intakeCropAfter[3],
                    shape : 'cylinder'
                }],
                surfaces : [
                    {canvasId: 'intake-r', dpr: 1, role: 'intake', viewRect: intakeVr},
                    {canvasId: 'wake-r',   dpr: 1, role: 'wake',   viewRect: wakeAfter}
                ],
                worldRect: worldAfter
            });

            const
                inletsAfterY = DeskRenderer.computeSmokeInlets().map(item => Math.round(worldAfter.y + (1 - item.y) * worldAfter.height)),
                afterCenter  = measureWakeCenterY(worldAfter, 680);

            // Wake centerline at desktop x=680 must stay pinned in desktop pixels immediately after bounds change
            expect(Math.abs(afterCenter.bestY - beforeCenter.bestY)).toBeLessThanOrEqual(16);

            // Every prior desktop smoke inlet Y must stay pinned at the exact same desktop Y
            for (const yPx of inletsBeforeY) {
                expect(inletsAfterY).toContain(yPx)
            }
        } finally {
            DeskRenderer.clearGraph();
            if (!telemetry.isDestroyed) telemetry.destroy();
            if (!cpu.isDestroyed) cpu.destroy()
        }
    });

    test('draws Venturi nozzle walls, computes non-zero Venturi Cd in Desk mode, and highlights Venturi button', () => {
        const
            cpu       = Neo.create(FluidSolver, {height: 80, width: 160}),
            telemetry = Neo.create(AeroTelemetry, {sampleIntervalMs: 50}),
            worldRect = {height: 600, width: 1200, x: 0, y: 0},
            intakeVr  = {height: 360, width: 520, x: 120, y: 120},
            ops       = [],
            mockCtx   = {
                arc        : () => ops.push('arc'),
                beginPath  : () => ops.push('beginPath'),
                closePath  : () => ops.push('closePath'),
                fill       : () => ops.push('fill'),
                lineTo     : () => ops.push('lineTo'),
                moveTo     : () => ops.push('moveTo'),
                restore    : () => ops.push('restore'),
                rotate     : () => ops.push('rotate'),
                save       : () => ops.push('save'),
                setLineDash: () => {},
                stroke     : () => ops.push('stroke'),
                translate  : () => ops.push('translate')
            };

        try {
            const crop = DeskRenderer.computeCropRect(intakeVr, worldRect);

            DeskRenderer.set({
                cpu,
                fallback        : true,
                hasWorldRect    : true,
                settings        : {...PRESETS.venturi},
                settingsRevision: 1,
                telemetry,
                worldRect
            });
            DeskRenderer.surfaces.set('intake-v', {
                canvas  : {height: 360, width: 520},
                canvasId: 'intake-v',
                ctx     : mockCtx,
                dpr     : 1,
                drawn   : false,
                paused  : false,
                role    : 'intake',
                viewRect: intakeVr,
                waitGen : 0,
                waiters : [],
                windowId: 'w-intake-v'
            });
            DeskRenderer.obstacles = [{
                cx   : crop[0] + 0.46 * crop[2],
                cy   : crop[1] + 0.5 * crop[3],
                halfY: 0.5 * crop[3],
                shape: 'venturi',
                spanX: 0.17 * crop[2]
            }];
            DeskRenderer.uploadMask();
            cpu.reset(PRESETS.venturi.wind);

            for (let i = 0; i < 60; i++) {
                DeskRenderer.stepCpu(0.016);
                DeskRenderer.steps++
            }

            DeskRenderer.sampleDeskTelemetry(500);

            const packet = DeskRenderer.getDeskTelemetry();

            expect(packet.primaryTelemetry?.available).toBe(true);
            expect(packet.primaryTelemetry.cd, 'Desk Venturi nozzle must accelerate flow and report non-zero Cd').toBeGreaterThan(0.2);

            DeskRenderer.drawOverlay(DeskRenderer.surfaces.get('intake-v'));
            expect(ops.filter(o => o === 'fill').length, 'Venturi overlay must draw upper and lower walls').toBe(2);
            expect(ops.filter(o => o === 'stroke').length).toBe(2)
        } finally {
            DeskRenderer.clearGraph();
            if (!telemetry.isDestroyed) telemetry.destroy();
            if (!cpu.isDestroyed) cpu.destroy()
        }
    });

    test('destroys CPU solver on releaseMaster, prunes closed PolarRenderer surfaces, clears DeskCanvas pointer on leave/cancel, measures unclamped FPS, syncs intake buttons, and centers/offsets popups', async () => {
        // releaseMaster destroys CPU FluidSolver & AeroTelemetry instances across repeated Bench-Desk round trips
        for (let round = 0; round < 3; round++) {
            const
                cpu = Neo.create(FluidSolver, {height: 40, width: 80}),
                tel = Neo.create(AeroTelemetry),
                cId = cpu.id,
                tId = tel.id;

            DeskRenderer.set({cpu, fallback: true, telemetry: tel});
            DeskRenderer.releaseMaster();

            expect(Neo.get(cId), `round ${round + 1}: cpu FluidSolver must be destroyed`).toBeNull();
            expect(Neo.get(tId), `round ${round + 1}: AeroTelemetry must be destroyed`).toBeNull()
        }

        // DeskCanvas cancels active stir on pointerleave and pointercancel
        const
            stirs  = [],
            canvas = Neo.create(DeskCanvas, {appName, parentId: 'test-root', windowId: 'w-ptr'});

        try {
            canvas.canvasRect = {height: 300, left: 0, top: 0, width: 400};
            canvas.on('deskStir', data => stirs.push(data));

            canvas.onPointerDown({clientX: 100, clientY: 100});
            expect(canvas.pointerDown).toBe(true);
            expect(stirs).toHaveLength(1);

            canvas.onPointerUp();
            canvas.onPointerMove({clientX: 150, clientY: 100});
            expect(stirs).toHaveLength(1);

            const listenerKeys = (canvas.domListeners || []).flatMap(entry => Object.keys(entry));
            expect(listenerKeys).toContain('pointercancel');
            expect(listenerKeys).toContain('pointerleave')
        } finally {
            canvas.destroy()
        }

        // PolarRenderer.draw prunes stale surfaces absent from canvasWindowMap
        const origWorker = Neo.currentWorker;
        Neo.currentWorker = {canvasWindowMap: {'polar-keep': {'w-keep': {}}}};
        try {
            const dummyCtx = {
                arc        : () => {}, beginPath: () => {}, fill: () => {}, fillRect: () => {}, fillText: () => {},
                lineTo     : () => {}, moveTo: () => {}, restore: () => {}, save: () => {}, scale: () => {},
                setLineDash: () => {}, stroke: () => {}, strokeRect: () => {}
            };

            PolarRenderer.surfaces.set('polar-keep',  {canvas: {height: 200, width: 400}, canvasId: 'polar-keep',  ctx: dummyCtx, dpr: 1, drawn: false, waitGen: 0, waiters: [], windowId: 'w-keep'});
            PolarRenderer.surfaces.set('polar-stale', {canvas: {height: 200, width: 400}, canvasId: 'polar-stale', ctx: dummyCtx, dpr: 1, drawn: false, waitGen: 0, waiters: [], windowId: 'w-closed'});

            PolarRenderer.draw();
            expect(PolarRenderer.surfaces.has('polar-keep')).toBe(true);
            expect(PolarRenderer.surfaces.has('polar-stale')).toBe(false)
        } finally {
            Neo.currentWorker = origWorker;
            PolarRenderer.clearGraph()
        }

        // DeskRenderer computes unclamped FPS (slow 200 ms frames drop below 31) and DeskWindow syncs intake controls on external telemetry settings
        const slowCpu = Neo.create(FluidSolver, {height: 40, width: 80});
        try {
            DeskRenderer.set({cpu: slowCpu, fallback: true, fps: 0, lastFrameMs: 0, worldRect: {height: 300, width: 600, x: 0, y: 0}});
            DeskRenderer.surfaces.set('fps-s', {canvas: null, canvasId: 'fps-s', ctx: null, dpr: 1, drawn: false, paused: false, role: 'intake', viewRect: {height: 300, width: 600, x: 0, y: 0}, waitGen: 0, waiters: [], windowId: 'w-fps'});
            DeskRenderer.renderFrame(1000, false);
            for (let t = 1200; t <= 3000; t += 200) {
                DeskRenderer.renderFrame(t, false)
            }
            expect(DeskRenderer.getDeskTelemetry().fps).toBeLessThan(15)
        } finally {
            DeskRenderer.clearGraph();
            if (!slowCpu.isDestroyed) slowCpu.destroy()
        }

        const intakeWin = Neo.create(DeskWindow, {appName, deskRole: 'intake', isPrimary: true, parentId: 'test-root', windowId: 'w-sync'});
        try {
            intakeWin.onTelemetryUpdate({
                fallback        : false,
                fps             : 0,
                primaryTelemetry: null,
                sameOrigin      : false,
                settings        : {...PRESETS.karman, angle: 0, mode: 'vorticity', obstacle: 'cylinder'},
                settingsRevision: 2,
                steps           : 0,
                viewRect        : null,
                wakeMetrics     : null,
                windowCount     : 2
            });

            expect(intakeWin.getReference('desk-obs-cylinder').cls).toContain('aether-choice-active');
            expect(intakeWin.getReference('desk-obs-airfoil').cls).not.toContain('aether-choice-active');
            expect(intakeWin.getReference('desk-mode-vorticity').cls).toContain('aether-choice-active');
            expect(intakeWin.getReference('desk-mode-smoke').cls).not.toContain('aether-choice-active');
            expect(intakeWin.getReference('desk-status').text).toBe('— fps · 2w');

            intakeWin.onTelemetryUpdate({
                fallback        : false,
                fps             : 48,
                primaryTelemetry: null,
                sameOrigin      : false,
                settings        : {...PRESETS.venturi},
                settingsRevision: 3,
                steps           : 10,
                viewRect        : null,
                wakeMetrics     : null,
                windowCount     : 2
            });
            expect(intakeWin.getReference('desk-obs-venturi').cls).toContain('aether-choice-active');
            expect(intakeWin.getReference('desk-obs-cylinder').cls).not.toContain('aether-choice-active');
            expect(intakeWin.getReference('desk-status').text).toBe('48 fps · 2w')
        } finally {
            intakeWin.destroy()
        }

        // Wake opens centered on Window 1's airfoil centerline and repeated + Wake offsets instead of stacking
        const
            prevGetWindowData = Neo.Main.getWindowData,
            prevWindowOpen    = Neo.Main.windowOpen,
            prevWindowClose   = Neo.Main.windowClose,
            openedFeatures    = [];

        try {
            Neo.Main.getWindowData = async () => ({outerHeight: 1080, outerWidth: 1280, screenLeft: 20, screenTop: 22});
            Neo.Main.windowOpen    = async ({windowFeatures}) => { openedFeatures.push(windowFeatures); return true };
            Neo.Main.windowClose   = () => {};

            await DeskCoordinator.openDeskWindow({openerWindowId: 'w-1', role: 'wake', theme: 'neo-theme-neo-dark'});
            await DeskCoordinator.openDeskWindow({openerWindowId: 'w-1', role: 'wake', theme: 'neo-theme-neo-dark'});

            expect(openedFeatures).toHaveLength(2);
            expect(openedFeatures[0]).toContain('left=1336');
            expect(openedFeatures[0]).toContain('top=372');
            expect(openedFeatures[1]).toContain('left=1372');
            expect(openedFeatures[1]).toContain('top=408')
        } finally {
            Neo.Main.getWindowData = prevGetWindowData;
            Neo.Main.windowOpen    = prevWindowOpen;
            Neo.Main.windowClose   = prevWindowClose
        }
    });

    test('DeskCoordinator excludes detached Telemetry windows from worldRect, updates AoA across wake + telemetry, and cleans up cleanly (AC-1, AC-3, AC-4)', async () => {
        const
            prevGetWindowData = Neo.Main.getWindowData,
            prevWindowOpen    = Neo.Main.windowOpen,
            prevWindowClose   = Neo.Main.windowClose,
            closedNames       = [],
            rendererCalls     = [];

        let openResolver = null;

        try {
            const mockRenderer = {
                addSplat        : payload => rendererCalls.push(['addSplat', payload]),
                clearGraph      : payload => rendererCalls.push(['clearGraph', payload]),
                getDeskTelemetry: async () => ({
                    fallback        : false,
                    fps             : 60,
                    primaryTelemetry: {
                        angle           : DeskCoordinator.settings.angle,
                        available       : true,
                        cd              : 0.14,
                        cl              : DeskCoordinator.settings.angle > 10 ? 1.32 : 0.45,
                        ldRatio         : DeskCoordinator.settings.angle > 10 ? 9.4 : 7.5,
                        obstacle        : DeskCoordinator.settings.obstacle,
                        peakLd          : {angle: 12, cd: 0.14, cl: 1.32, ldRatio: 9.4},
                        polarPoints     : [{angle: DeskCoordinator.settings.angle, cd: 0.14, cl: 1.32, ldRatio: 9.4, stall: false}],
                        profile         : DeskCoordinator.settings.profile,
                        reynolds        : 240000,
                        settings        : {...DeskCoordinator.settings},
                        settingsRevision: DeskCoordinator.settingsRevision,
                        stall           : false,
                        strouhal        : 0
                    },
                    settingsRevision: DeskCoordinator.settingsRevision,
                    steps           : 45,
                    surfaceCount    : 2,
                    windowMetrics   : {
                        'w-wake': {
                            flowAngleDeg   : -6,
                            inWake         : true,
                            meanSpeed      : 0.92,
                            peakCurl       : 0.21,
                            regime         : 'Vortex Wake',
                            rmsCurl        : 0.08,
                            velocityDeficit: 0.24
                        }
                    }
                }),
                resetFlow   : payload => rendererCalls.push(['resetFlow', payload]),
                setDeskState: payload => rendererCalls.push(['setDeskState', payload]),
                setTheme    : payload => rendererCalls.push(['setTheme', payload])
            };

            const
                intakeEvents    = [],
                wakeEvents      = [],
                telemetryEvents = [],
                recordedEvents  = [];

            DeskCoordinator.syncFromBench({...PRESETS.cruise});

            await DeskCoordinator.registerWindow({
                canvas     : {id: 'c-intake', renderer: mockRenderer},
                canvasRect : {height: 320, left: 0, top: 64, width: 480},
                dpr        : 1,
                isPrimary  : true,
                onTelemetry: info => intakeEvents.push(info),
                role       : 'intake',
                windowId   : 'w-intake'
            });
            await DeskCoordinator.registerWindow({
                canvas     : {id: 'c-wake', renderer: mockRenderer},
                canvasRect : {height: 320, left: 0, top: 40, width: 400},
                dpr        : 1,
                isPrimary  : false,
                onTelemetry: info => wakeEvents.push(info),
                role       : 'wake',
                windowId   : 'w-wake'
            });

            // Both windows start at (0,0) -> sameOrigin auto-staggers Wake downstream horizontally
            expect(DeskCoordinator.sameOriginDetected).toBe(true);
            expect(DeskCoordinator.getWindowEntry('w-wake').virtualOffset.x).toBeGreaterThan(400);
            expect(DeskCoordinator.getWindowEntry('w-wake').virtualOffset.y).toBe(0);

            const worldBeforeTelemetry = {...DeskCoordinator.worldRect};

            // Register a detached Telemetry window positioned far away — must NOT expand worldRect
            await DeskCoordinator.registerWindow({
                canvas       : null,
                isPrimary    : false,
                onRunRecorded: snap => recordedEvents.push(snap),
                onTelemetry  : info => telemetryEvents.push(info),
                role         : 'telemetry',
                windowId     : 'w-telemetry'
            });

            WindowManager.onWindowPositionChange({
                innerHeight: 520, innerWidth: 560, outerHeight: 560, outerWidth: 560,
                screenLeft : 2400, screenTop: 1800, viewportOffset: {x: 0, y: 40}, windowId: 'w-telemetry'
            });

            expect(DeskCoordinator.worldRect).toEqual(worldBeforeTelemetry);

            // Real diverging OS positions clear auto-offsets
            WindowManager.onWindowPositionChange({
                innerHeight: 400, innerWidth: 500, outerHeight: 440, outerWidth: 500,
                screenLeft : 60, screenTop: 120, viewportOffset: {x: 0, y: 40}, windowId: 'w-intake'
            });
            WindowManager.onWindowPositionChange({
                innerHeight: 380, innerWidth: 420, outerHeight: 420, outerWidth: 420,
                screenLeft : 600, screenTop: 120, viewportOffset: {x: 0, y: 40}, windowId: 'w-wake'
            });

            expect(DeskCoordinator.sameOriginDetected).toBe(false);
            expect(DeskCoordinator.getWindowEntry('w-wake').virtualOffset).toEqual({x: 0, y: 0});

            // AC-3: Tilt AoA in Window 1 -> pushes updated obstacle angle to DeskRenderer and streams to Wake + Telemetry
            DeskCoordinator.updateSettings({angle: 16});

            const lastDeskState = rendererCalls.filter(([name]) => name === 'setDeskState').at(-1)[1];
            expect(lastDeskState.obstacles[0].angle).toBe(16);
            expect(lastDeskState.settings.angle).toBe(16);

            await DeskCoordinator.pollTelemetry();

            expect(telemetryEvents.at(-1).primaryTelemetry.angle).toBe(16);
            expect(telemetryEvents.at(-1).primaryTelemetry.cl).toBe(1.32);
            expect(wakeEvents.at(-1).wakeMetrics.regime).toBe('Vortex Wake');

            // Recording from detached telemetry stores snapshot and notifies telemetry listener
            const recorded = DeskCoordinator.recordCurrentRun();
            expect(recorded?.angle).toBe(16);
            expect(recordedEvents.length).toBe(1);

            // AC-1 + AC-4: openGeneration cancels late-resolving popup opens after closeAllPopups
            Neo.Main.getWindowData = async () => ({outerHeight: 400, outerWidth: 500, screenLeft: 60, screenTop: 120});
            Neo.Main.windowOpen    = () => new Promise(resolve => {
                openResolver = resolve
            });
            Neo.Main.windowClose   = ({names}) => closedNames.push(...names);

            const pendingOpen = DeskCoordinator.openDeskWindow({openerWindowId: 'w-intake', role: 'obstacle', theme: 'neo-theme-neo-dark'});

            await new Promise(resolve => setTimeout(resolve, 10));
            DeskCoordinator.closeAllPopups('w-intake');
            openResolver(true);

            expect(await pendingOpen).toBeNull();
            expect(closedNames.some(name => name.startsWith('aether-desk-obstacle-'))).toBe(true);

            // AC-4: Closing windows unregisters them, evicts canvas surfaces, and stops polling timer
            DeskCoordinator.unregisterWindow('w-wake');
            expect(rendererCalls.some(([name, p]) => name === 'clearGraph' && p.canvasId === 'c-wake')).toBe(true);
            expect(DeskCoordinator.windows.size).toBe(2);
            expect(DeskCoordinator.telemetryTimer).not.toBeNull();

            DeskCoordinator.unregisterWindow('w-intake');
            expect(DeskCoordinator.telemetryTimer).toBeNull();
            expect(DeskCoordinator.worldRect).toBeNull();

            DeskCoordinator.unregisterWindow('w-telemetry');
            expect(DeskCoordinator.windows.size).toBe(0)
        } finally {
            Neo.Main.getWindowData = prevGetWindowData;
            Neo.Main.windowOpen    = prevWindowOpen;
            Neo.Main.windowClose   = prevWindowClose
        }
    });

    test('PolarRenderer isolates multi-window surfaces so closing detached Telemetry keeps bench PolarCanvas intact', async () => {
        const makeMockCtx = log => ({
            arc        : (...args) => log.push(['arc', args]),
            beginPath  : () => log.push(['beginPath']),
            fill       : () => log.push(['fill']),
            fillRect   : (...args) => log.push(['fillRect', args]),
            fillText   : (...args) => log.push(['fillText', args]),
            lineTo     : (...args) => log.push(['lineTo', args]),
            moveTo     : (...args) => log.push(['moveTo', args]),
            restore    : () => log.push(['restore']),
            save       : () => log.push(['save']),
            scale      : (...args) => log.push(['scale', args]),
            setLineDash: (...args) => log.push(['setLineDash', args]),
            stroke     : () => log.push(['stroke']),
            strokeRect : (...args) => log.push(['strokeRect', args])
        });

        const
            benchLog = [],
            popupLog = [];

        PolarRenderer.surfaces.set('polar-bench', {
            canvas  : {height: 200, width: 400},
            canvasId: 'polar-bench',
            ctx     : makeMockCtx(benchLog),
            dpr     : 1,
            drawn   : false,
            size    : null,
            waitGen : 0,
            waiters : [],
            windowId: 'w-1'
        });
        PolarRenderer.surfaces.set('polar-popup', {
            canvas  : {height: 220, width: 520},
            canvasId: 'polar-popup',
            ctx     : makeMockCtx(popupLog),
            dpr     : 1,
            drawn   : false,
            size    : null,
            waitGen : 0,
            waiters : [],
            windowId: 'w-2'
        });

        try {
            PolarRenderer.setSnapshot({
                angle      : 12,
                available  : true,
                cd         : 0.14,
                cl         : 1.28,
                ldRatio    : 9.1,
                obstacle   : 'airfoil',
                peakLd     : {angle: 12, cd: 0.14, cl: 1.28, ldRatio: 9.1},
                polarPoints: [{angle: 12, cd: 0.14, cl: 1.28, ldRatio: 9.1, stall: false}],
                profile    : '2412',
                stall      : false
            });

            expect(await PolarRenderer.whenDrawn({canvasId: 'polar-bench'})).toBe(true);
            expect(await PolarRenderer.whenDrawn({canvasId: 'polar-popup'})).toBe(true);
            expect(benchLog.length).toBeGreaterThan(10);
            expect(popupLog.length).toBeGreaterThan(10);

            // Closing popup surface must NOT disturb bench surface
            PolarRenderer.clearGraph({canvasId: 'polar-popup', windowId: 'w-2'});
            expect(PolarRenderer.surfaces.has('polar-popup')).toBe(false);
            expect(PolarRenderer.surfaces.has('polar-bench')).toBe(true);

            benchLog.length = 0;
            popupLog.length = 0;
            PolarRenderer.theme = 'light';

            expect(benchLog.length).toBeGreaterThan(10);
            expect(popupLog.length).toBe(0)
        } finally {
            PolarRenderer.clearGraph()
        }
    });

    test('DeskWindow builds role-specific HUDs and Viewport switches cleanly between Bench and Desk mode', () => {
        const
            prevWindowOpen  = Neo.Main.windowOpen,
            prevWindowClose = Neo.Main.windowClose,
            openedRoles     = [],
            viewport        = Neo.create(TunnelViewport, {appName, parentId: 'test-root', windowId: 'w-main'});

        try {
            viewport.timeout = () => new Promise(() => {});

            Neo.Main.windowOpen  = async ({url}) => {
                openedRoles.push(new URL(url, 'https://local/').searchParams.get('desk'));
                return true
            };
            Neo.Main.windowClose = () => {};

            expect(viewport.getReference('across-desk-button')).toBeTruthy();

            viewport.enterDeskMode({spawnPopups: true});
            expect(viewport.deskMode).toBe(true);
            expect(viewport.getReference('header').hidden).toBe(true);
            expect(viewport.getReference('main').hidden).toBe(true);
            expect(viewport.deskWindow?.deskRole).toBe('intake');
            expect(viewport.deskWindow?.getReference('spawn-wake-btn')).toBeTruthy();
            expect(viewport.deskWindow?.getReference('spawn-obstacle-btn')).toBeTruthy();
            expect(viewport.deskWindow?.getReference('spawn-telemetry-btn')).toBeTruthy();

            // Return cleanly to Bench mode
            viewport.onExitDeskMode();
            expect(viewport.deskMode).toBe(false);
            expect(viewport.deskWindow).toBeNull();
            expect(viewport.getReference('header').hidden).toBe(false);
            expect(viewport.getReference('main').hidden).toBe(false);

            // Detached Telemetry DeskWindow mounts PolarCanvas + TelemetryGrid and registers immediately
            const telWin = Neo.create(DeskWindow, {appName, deskRole: 'telemetry', isPrimary: false, parentId: 'test-root', windowId: 'w-tel'});

            try {
                expect(telWin.getReference('desk-polar')).toBeTruthy();
                expect(telWin.getReference('desk-telemetry-grid')).toBeTruthy();
                expect(DeskCoordinator.windows.has('w-tel')).toBe(true)
            } finally {
                telWin.destroy()
            }

            expect(DeskCoordinator.windows.has('w-tel')).toBe(false);

            // Booting directly into ?mode=desk still arms pollTelemetry so exiting back to Bench keeps telemetry alive
            const prevUrl     = Neo.config.url;
            let   pollStarted = false;
            Neo.config.url  = 'http://localhost/examples/worker/aetherTunnel/index.html?mode=desk';
            const deskBootVp = Neo.create(TunnelViewport, {
                appName,
                parentId: 'test-root',
                pollTelemetry() {
                    pollStarted = true
                },
                windowId: 'w-mode-desk'
            });

            try {
                expect(deskBootVp.deskMode).toBe(true);
                expect(pollStarted, '?mode=desk boot must still start Bench pollTelemetry loop').toBe(true);

                deskBootVp.onExitDeskMode();
                expect(deskBootVp.deskMode).toBe(false);
                expect(deskBootVp.getReference('main').hidden).toBe(false)
            } finally {
                Neo.config.url = prevUrl;
                deskBootVp.destroy()
            }
        } finally {
            Neo.Main.windowOpen  = prevWindowOpen;
            Neo.Main.windowClose = prevWindowClose;
            viewport.destroy()
        }
    })
});
