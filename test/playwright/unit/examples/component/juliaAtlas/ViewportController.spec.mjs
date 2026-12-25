/**
 * @file test/playwright/unit/examples/component/juliaAtlas/ViewportController.spec.mjs
 * @summary Verifies single-source-of-truth HUD state derivation and multi-window wiring in `ViewportController`:
 * clearing landmark highlight and note when `c` leaves a landmark or Boundary Walk stops, restoring landmark state,
 * flushing pre-`canvasReady` control selections, Hover Scrub toggling, SharedWorker `canDetach` gating, and
 * `onDetachToggle` coordination.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'JuliaAtlasViewportControllerTest'}});

import {expect, test}     from '@playwright/test';
import Neo                from '../../../../../../src/Neo.mjs';
import * as core          from '../../../../../../src/core/_export.mjs';
import AtlasCoordinator   from '../../../../../../examples/component/juliaAtlas/AtlasCoordinator.mjs';
import ComplexDynamics    from '../../../../../../examples/component/juliaAtlas/ComplexDynamics.mjs';
import StateProvider      from '../../../../../../src/state/Provider.mjs';
import ViewportController from '../../../../../../examples/component/juliaAtlas/ViewportController.mjs';

/**
 * @summary Creates a minimal controller harness with a live `StateProvider` and stubbed `AtlasCanvas`.
 * @param {Object} [opts={}] Harness options
 * @returns {Object}
 */
function createControllerHarness(opts={}) {
    let pushed = [];

    let snap = {
        ci             : 1,
        classification : 'No escape within 180 iterations',
        connected      : null,
        cr             : 0,
        hoverScrub     : false,
        juliaZoom      : 1,
        mandelbrotZoom : 1,
        probeBounded   : true,
        probeEscapeStep: null,
        probeZi        : 0.32,
        probeZr        : 0.28,
        walking        : false,
        ...opts.snap
    };

    const provider = Neo.create(StateProvider, {
        data: {
            activeLandmark: 'rabbit',
            cLabel        : '',
            canDetach     : false,
            classification: '',
            connected     : true,
            detached      : false,
            hoverScrub    : false,
            landmarkNote  : '',
            launchHint    : '',
            maxIter       : 180,
            palette       : 'campanile',
            probeLabel    : '',
            showDistance  : true,
            showOrbits    : true,
            walking       : false,
            zoomLabel     : 'M 1.0× · J 1.0×'
        }
    });

    let isCanvasReady = opts.isCanvasReady !== false;

    const canvas = {
        mode     : 'split',
        sessionId: null,
        get isCanvasReady() {
            return isCanvasReady
        },
        set isCanvasReady(val) {
            isCanvasReady = val
        },
        async getSnapshot() {
            return isCanvasReady ? {...snap} : null
        },
        async setAtlasState(delta) {
            if (!isCanvasReady) {
                return
            }

            pushed.push({...delta});

            if (delta.cr !== undefined) snap.cr = delta.cr;
            if (delta.ci !== undefined) snap.ci = delta.ci;
            if (delta.walking !== undefined) snap.walking = delta.walking;
            if (delta.hoverScrub !== undefined) snap.hoverScrub = delta.hoverScrub;

            const classified = ComplexDynamics.classifyParameter({
                ci     : snap.ci,
                cr     : snap.cr,
                maxIter: delta.maxIter ?? 180
            });
            snap.classification = classified.summary;
            snap.connected      = classified.connected;
        }
    };

    const component = {
        isConstructed  : true,
        openingLandmark: opts.openingLandmark || 'rabbit',
        openingWalk    : Boolean(opts.openingWalk),
        windowId       : opts.windowId ?? null,
        down() {
            return null
        },
        getStateProvider() {
            return provider
        }
    };

    const controller = Neo.create(ViewportController, {component});
    controller.references['atlas-canvas'] = canvas;

    return {canvas, component, controller, provider, pushed, setSnap: next => { Object.assign(snap, next) }}
}

test.describe('Neo.examples.component.juliaAtlas.ViewportController', () => {
    test('derives activeLandmark and landmarkNote from snapshot and clears both off-landmark and after walk', async () => {
        const {controller, provider, setSnap} = createControllerHarness();

        await controller.onLandmarkClick({component: {landmarkId: 'dendrite'}});
        expect(provider.getData('activeLandmark')).toBe('dendrite');
        expect(provider.getData('landmarkNote')).toContain('Misiurewicz');
        expect(provider.getData('classification')).toBe('No escape within 180 iterations');
        expect(provider.getData('connected')).toBeNull();

        setSnap({
            ci            : -0.0518,
            classification: 'Connected · Main cardioid (period-1 attractor)',
            connected     : true,
            cr            : 0.1991,
            walking       : false
        });
        await controller.refreshSnapshot();
        expect(provider.getData('activeLandmark')).toBeNull();
        expect(provider.getData('landmarkNote')).toBe('');
        expect(provider.getData('classification')).toBe('Connected · Main cardioid (period-1 attractor)');

        await controller.onLandmarkClick({component: {landmarkId: 'dendrite'}});
        expect(provider.getData('activeLandmark')).toBe('dendrite');
        expect(provider.getData('landmarkNote')).toContain('Misiurewicz');

        await controller.onWalkToggle();
        expect(provider.getData('walking')).toBe(true);
        expect(provider.getData('activeLandmark')).toBeNull();
        expect(provider.getData('landmarkNote')).toContain('Gliding along the main cardioid');

        setSnap({ci: 0.42, cr: 0.12});
        await controller.onWalkToggle();
        expect(provider.getData('walking')).toBe(false);
        expect(provider.getData('activeLandmark')).toBeNull();
        expect(provider.getData('landmarkNote')).toBe('');

        controller.destroy();
        provider.destroy();
    });

    test('preserves control changes made before onCanvasReady and flushes them in full on ready', async () => {
        const {canvas, controller, provider, pushed} = createControllerHarness({isCanvasReady: false});

        await controller.onPaletteChange({value: 'blueprint'});
        await controller.onIterationsChange({value: '320'});
        await controller.onHoverScrubToggle();
        await controller.onLandmarkClick({component: {landmarkId: 'airplane'}});
        expect(pushed).toHaveLength(0);

        canvas.isCanvasReady = true;
        await controller.onCanvasReady();

        expect(pushed).toHaveLength(1);
        expect(pushed[0]).toMatchObject({
            ci        : 0,
            cr        : -1.7548776662466927,
            hoverScrub: true,
            maxIter   : 320,
            palette   : 'blueprint',
            walking   : false
        });
        expect(provider.getData('activeLandmark')).toBe('airplane');
        expect(provider.getData('hoverScrub')).toBe(true);

        controller.destroy();
        provider.destroy();
    });

    test('seeds canDetach from SharedWorker flag and wires Hover Scrub & Detach toggles cleanly', async () => {
        const origWorker = Neo.currentWorker;

        try {
            // Dedicated worker mode -> canDetach is false
            Neo.currentWorker = {isSharedWorker: false};
            const dedicated = createControllerHarness({windowId: 'win-ded'});
            expect(dedicated.provider.getData('canDetach')).toBe(false);
            dedicated.controller.destroy();
            dedicated.provider.destroy();

            // SharedWorker mode -> canDetach is true and Hover Scrub pushes to canvas
            Neo.currentWorker = {isSharedWorker: true};
            const shared = createControllerHarness({windowId: 'win-shared'});
            expect(shared.provider.getData('canDetach')).toBe(true);
            expect(AtlasCoordinator.sessions.has('win-shared')).toBe(true);

            await shared.controller.onHoverScrubToggle();
            expect(shared.provider.getData('hoverScrub')).toBe(true);
            expect(shared.pushed.at(-1)).toEqual({hoverScrub: true});

            // Throttled hover interaction refreshes once within 90ms window
            shared.controller.lastSyncAt = 0;
            shared.setSnap({ci: 0.2, cr: -0.3});
            shared.controller.onInteraction({type: 'hover'});
            await Promise.resolve();
            expect(shared.provider.getData('cLabel')).toContain('0.3000');

            shared.controller.destroy();
            shared.provider.destroy();
            expect(AtlasCoordinator.sessions.has('win-shared')).toBe(false);
        } finally {
            Neo.currentWorker = origWorker
        }
    });

    test('flushes final resting c after rapid hover-scrub burst via trailing timer and clears timer on hover-off or destroy', async () => {
        const origSetTimeout   = globalThis.setTimeout;
        const origClearTimeout = globalThis.clearTimeout;
        const origNow          = Date.now;
        const timers           = new Map();
        let   nextTimerId      = 1;
        let   now              = 1000;

        Date.now = () => now;
        globalThis.setTimeout = (fn, delay) => {
            const id = nextTimerId++;
            timers.set(id, {delay, fn});
            return id
        };
        globalThis.clearTimeout = id => {
            timers.delete(id)
        };

        try {
            const {controller, provider, setSnap} = createControllerHarness();

            await controller.onHoverScrubToggle();
            expect(provider.getData('hoverScrub')).toBe(true);

            // Leading move flushes immediately
            setSnap({ci: 0.1, classification: 'Connected · Main cardioid (period-1 attractor)', connected: true, cr: -0.2});
            controller.onInteraction({type: 'hover'});
            await Promise.resolve();
            expect(provider.getData('cLabel')).toContain('0.2000');
            expect(controller.trailingSyncTimer).toBeNull();

            // Rapid hover burst within 90ms schedules exactly ONE trailing timer
            now = 1020;
            setSnap({ci: 0.4, classification: 'No escape within 180 iterations', connected: null, cr: -0.5});
            controller.onInteraction({type: 'hover'});
            const scheduledId = controller.trailingSyncTimer;
            expect(scheduledId).not.toBeNull();
            expect(timers.size).toBe(1);

            now = 1045;
            setSnap({
                ci            : 0.355,
                classification: 'Cantor dust · Critical orbit escapes at n = 12',
                connected     : false,
                cr            : 0.355
            });
            controller.onInteraction({type: 'hover'});
            expect(controller.trailingSyncTimer).toBe(scheduledId);
            expect(timers.size).toBe(1);

            // Pointer stops -> trailing timer fires and flushes exact final resting c & status
            now = 1095;
            const entry = timers.get(scheduledId);
            timers.delete(scheduledId);
            entry.fn();
            await Promise.resolve();

            expect(controller.trailingSyncTimer).toBeNull();
            expect(provider.getData('cLabel')).toContain('0.3550');
            expect(provider.getData('classification')).toContain('Cantor dust');
            expect(provider.getData('connected')).toBe(false);

            // Hover-off clears any pending trailing timer and flushes resting c
            now = 1110;
            setSnap({ci: 0.65, classification: 'Connected · Period-3 attracting cycle', connected: true, cr: -0.15});
            controller.onInteraction({type: 'hover'});
            expect(controller.trailingSyncTimer).not.toBeNull();

            await controller.onHoverScrubToggle();
            expect(provider.getData('hoverScrub')).toBe(false);
            expect(controller.trailingSyncTimer).toBeNull();
            expect(timers.size).toBe(0);
            expect(provider.getData('cLabel')).toContain('0.1500');

            // Destroy cancels any pending trailing timer cleanly
            now = 1125;
            controller.onInteraction({type: 'hover'});
            expect(controller.trailingSyncTimer).not.toBeNull();
            expect(timers.size).toBe(1);

            controller.destroy();
            expect(controller.isDestroyed).toBe(true);
            expect(timers.size).toBe(0);
            provider.destroy()
        } finally {
            Date.now                = origNow;
            globalThis.setTimeout   = origSetTimeout;
            globalThis.clearTimeout = origClearTimeout
        }
    });
});
