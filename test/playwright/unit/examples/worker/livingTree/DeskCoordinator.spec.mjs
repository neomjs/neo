/**
 * @file test/playwright/unit/examples/worker/livingTree/DeskCoordinator.spec.mjs
 * @summary Holds where the Living Tree stands on the desktop, as the canvas worker is told: one window has the tree in its stage, a
 * window that comes or leaves moves it, a window that only moves does not, and the history goes to the worker once.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'LivingTreeDeskTest'}});

import {expect, test}                            from '@playwright/test';
import Neo                                       from '../../../../../../src/Neo.mjs';
import * as core                                 from '../../../../../../src/core/_export.mjs';
import WindowManager                             from '../../../../../../src/manager/Window.mjs';
import {emptyTree, feed, history, openTreeState} from './fixtures/history.mjs';

const
    TreeState       = await openTreeState(),
    DeskCoordinator = (await import('../../../../../../examples/worker/livingTree/DeskCoordinator.mjs')).default,
    {tickets}       = TreeState.stores;

test.describe('Neo.examples.worker.livingTree.DeskCoordinator', () => {
    const
        calls    = [],
        seen     = new Set(),
        renderer = {
            clearGraph: data => calls.push(['clearGraph', data]),
            setScene  : async data => calls.push(['setScene', data]),
            setWindows: async data => calls.push(['setWindows', data])
        },
        said     = name => calls.filter(([method]) => method === name).map(([, data]) => data),
        latest   = () => said('setWindows').at(-1);
    let prefersReducedMotion;

    /**
     * @summary A window comes to the desk with a canvas as large as itself.
     * @param {String} windowId
     * @param {Object} innerRect
     * @param {Object} [data]
     * @returns {Promise<Object>}
     */
    function join(windowId, innerRect, data) {
        seen.add(windowId);
        WindowManager.add({id: windowId, innerRect});

        return DeskCoordinator.registerWindow({
            canvas    : {id: `canvas-${windowId}`, renderer},
            canvasRect: {height: innerRect.height, left: 0, top: 0, width: innerRect.width},
            windowId,
            ...data
        })
    }

    /**
     * @summary The main window with the room for the tree on its right, and a second one further to the right.
     * @returns {Promise<void>}
     */
    async function joinBoth() {
        await join('main', {height: 800, width: 1000, x: 0, y: 0}, {isPrimary: true, stage: {height: 800, width: 600, x: 400, y: 0}});
        await join('view', {height: 600, width: 500, x: 1100, y: 100})
    }

    function move(windowId, x, y) {
        const record = WindowManager.get(windowId);

        record.innerRect = {...record.innerRect, x, y};
        WindowManager.fire('positionchange', {windowId})
    }

    test.beforeEach(() => {
        ({prefersReducedMotion} = Neo.config);
        Neo.config.prefersReducedMotion = false
    });

    test.afterEach(() => {
        [...DeskCoordinator.windows.getRange()].forEach(entry => DeskCoordinator.unregisterWindow(entry.windowId));
        seen.forEach(windowId => WindowManager.unregister(windowId));
        seen.clear();
        Object.assign(DeskCoordinator, {frame: null, isPlanted: false, isWaiting: false, seats: '', worldRect: null});
        emptyTree(TreeState);
        calls.length = 0;
        Neo.config.prefersReducedMotion = prefersReducedMotion
    });

    test('lays the world on a single window, and the frame on its stage, which go where it goes', async () => {
        await join('main', {height: 800, width: 1200, x: 100, y: 120}, {isPrimary: true, stage: {height: 700, width: 600, x: 500, y: 40}});

        expect(latest()).toMatchObject({
            canvasId: 'living-tree',
            frame   : {height: 700, width: 600, x: 600, y: 160},
            glide   : 0,
            windowId: 'main',
            windows : [{canvasId: 'canvas-main', height: 800, pixelRatio: 1, width: 1200, windowId: 'main', x: 100, y: 120}],
            world   : {height: 800, width: 1200, x: 100, y: 120}
        });

        move('main', 400, 300);
        expect(latest()).toMatchObject({frame: {x: 900, y: 340}, glide: 0, world: {x: 400, y: 300}});

        // A smaller canvas without a stage has the tree all over
        DeskCoordinator.updateCanvasRect({canvasRect: {height: 600, left: 0, top: 0, width: 900}, stage: null, windowId: 'main'});
        expect(latest()).toMatchObject({frame: {height: 600, width: 900, x: 400, y: 300}, glide: 0})
    });

    for (const [motion, isReduced, glide] of [['glides there in 700 ms', false, 700], ['jumps there without motion', true, 0]]) {
        test(`stands in the middle of two windows, and ${motion}`, async () => {
            Neo.config.prefersReducedMotion = isReduced;
            await joinBoth();

            const {frame, windows, world} = latest();

            expect(latest().glide).toBe(glide);
            // Around the stage of the first one and all of the second
            expect(frame).toEqual({height: 800, width: 1200, x: 400, y: 0});

            for (const {height, width, x, y} of windows) {
                expect([world.x <= x, world.y <= y, world.x + world.width >= x + width, world.y + world.height >= y + height]).toEqual(Array(4).fill(true))
            }
        })
    }

    test('changes neither frame when one of two windows only moves', async () => {
        await joinBoth();

        const {frame} = latest();

        move('view', 900, 300);
        expect(latest()).toMatchObject({frame, windows: [{x: 0, y: 0}, {x: 900, y: 300}]});
        expect(latest().glide).toBeFalsy();

        move('main', -50, 80);
        expect(latest()).toMatchObject({frame, windows: [{x: -50, y: 80}, {x: 900, y: 300}]});
        expect(latest().glide).toBeFalsy()
    });

    test('gives the frame back when a window closes', async () => {
        await joinBoth();
        calls.length = 0;

        DeskCoordinator.onWindowDisconnect({windowId: 'view'});

        expect(said('clearGraph')).toEqual([{canvasId: 'canvas-view', windowId: 'main'}]);
        expect(latest()).toMatchObject({frame: {height: 800, width: 600, x: 400, y: 0}, glide: 700, world: {height: 800, width: 1000, x: 0, y: 0}});
        expect(latest().windows).toHaveLength(1)
    });

    test('names the ratio of every monitor, and limits the picture to maxPixels', async () => {
        await join('main', {height: 800, width: 1000, x: 0, y: 0}, {dpr: 2, isPrimary: true});
        expect(latest().pixelRatio, 'a small picture may be sharper than the monitor').toBeGreaterThan(2);

        await join('view', {height: 1440, width: 2560, x: 1600, y: 0}, {dpr: 1});

        const {pixelRatio, windows, world} = latest(),
              pixels                       = world.width * world.height * pixelRatio ** 2;

        expect(windows.map(item => item.pixelRatio)).toEqual([2, 1]);

        expect(pixelRatio).toBeLessThan(2);
        expect(pixels).toBeLessThanOrEqual(DeskCoordinator.maxPixels + 1);
        expect(pixels).toBeGreaterThan(DeskCoordinator.maxPixels - 1)
    });

    test('sends the history to the worker once, however often plant() is called', async () => {
        const errors  = [],
              {error} = console;

        Neo.config.prefersReducedMotion = true;
        await join('main', {height: 800, width: 1000, x: 0, y: 0}, {isPrimary: true});

        // A second window can join before the file has arrived
        console.error = (...args) => errors.push(args.slice(0, 2).join(' '));

        try {
            DeskCoordinator.plant();
            DeskCoordinator.plant();
            expect(said('setScene')).toEqual([]);

            feed(tickets, history)
        } finally {
            console.error = error
        }

        expect(errors).toEqual([]);

        await DeskCoordinator.plant();
        await new Promise(resolve => setTimeout(resolve));

        expect(said('setScene')).toEqual([{...history, canvasId: 'living-tree', windowId: 'main'}]);
        // The tree grows once it is there
        expect(TreeState.getData('time')).toBe(1)
    });

    test('runs no telemetry timer', async () => {
        await joinBoth();

        expect(DeskCoordinator.telemetryIntervalMs).toBe(0);
        expect(DeskCoordinator.telemetryTimer).toBeNull()
    });

    test('hands the theme on to a new window as it is', () => {
        const themes = ['neo-theme-vega-dark', 'neo-theme-vega-light'];

        expect(themes.map(theme => DeskCoordinator.formatThemeParam(theme))).toEqual(themes)
    })
});
