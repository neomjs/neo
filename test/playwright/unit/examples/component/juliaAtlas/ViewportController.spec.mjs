/**
 * @file test/playwright/unit/examples/component/juliaAtlas/ViewportController.spec.mjs
 * @summary Verifies single-source-of-truth HUD state derivation in `ViewportController`:
 * clearing landmark highlight and note when `c` leaves a landmark or Boundary Walk stops,
 * restoring landmark state when re-clicked, and flushing pre-`canvasReady` control selections.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'JuliaAtlasViewportControllerTest'}});

import {expect, test}     from '@playwright/test';
import Neo                from '../../../../../../src/Neo.mjs';
import * as core          from '../../../../../../src/core/_export.mjs';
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
            classification: '',
            connected     : true,
            landmarkNote  : '',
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
        down() {
            return null
        },
        getStateProvider() {
            return provider
        }
    };

    const controller = Neo.create(ViewportController, {component});
    controller.references['atlas-canvas'] = canvas;

    return {canvas, controller, provider, pushed, setSnap: next => { Object.assign(snap, next) }}
}

test.describe('Neo.examples.component.juliaAtlas.ViewportController', () => {
    test('derives activeLandmark and landmarkNote from snapshot and clears both off-landmark and after walk', async () => {
        const {controller, provider, setSnap} = createControllerHarness();

        // Pick Dendrite -> highlighted with its note
        await controller.onLandmarkClick({component: {landmarkId: 'dendrite'}});
        expect(provider.getData('activeLandmark')).toBe('dendrite');
        expect(provider.getData('landmarkNote')).toContain('Misiurewicz');
        expect(provider.getData('classification')).toBe('No escape within 180 iterations');
        expect(provider.getData('connected')).toBeNull();

        // Drag on M moves c off Dendrite -> both activeLandmark and landmarkNote clear cleanly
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

        // Re-clicking Dendrite immediately restores c = i and its highlight/note
        await controller.onLandmarkClick({component: {landmarkId: 'dendrite'}});
        expect(provider.getData('activeLandmark')).toBe('dendrite');
        expect(provider.getData('landmarkNote')).toContain('Misiurewicz');

        // Starting Boundary Walk clears activeLandmark and shows walk note; stopping off-landmark clears walk note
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

        // Simulate user changing palette, depth, and landmark before canvasReady
        await controller.onPaletteChange({value: 'blueprint'});
        await controller.onIterationsChange({value: '320'});
        await controller.onLandmarkClick({component: {landmarkId: 'airplane'}});
        expect(pushed).toHaveLength(0);

        // Now mark canvas ready and fire onCanvasReady
        canvas.isCanvasReady = true;
        await controller.onCanvasReady();

        expect(pushed).toHaveLength(1);
        expect(pushed[0]).toMatchObject({
            ci     : 0,
            cr     : -1.7548776662466927,
            maxIter: 320,
            palette: 'blueprint',
            walking: false
        });
        expect(provider.getData('activeLandmark')).toBe('airplane');

        controller.destroy();
        provider.destroy();
    });
});
