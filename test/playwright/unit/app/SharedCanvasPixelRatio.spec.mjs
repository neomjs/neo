/**
 * @file test/playwright/unit/app/SharedCanvasPixelRatio.spec.mjs
 * @summary Pins whose pixel ratio a canvas draws at: the one of the window it lives in, never the one of the window
 * that started the shared App Worker. It sends its size again when that window moves to another monitor, follows itself
 * into another window, and lets go once destroyed.
 */

import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'SharedCanvasPixelRatioTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import SharedCanvas   from '../../../../src/app/SharedCanvas.mjs';

/**
 * A host without its worker and DOM seams: no renderer module to load, no canvas to transfer, one measured size.
 * @class Neo.test.app.PixelRatioHost
 * @extends Neo.app.SharedCanvas
 */
class PixelRatioHost extends SharedCanvas {
    static config = {
        className         : 'Neo.test.app.PixelRatioHost',
        monitorSize       : false,
        offscreen         : false,
        rendererClassName : 'Neo.test.app.PixelRatioRenderer',
        rendererImportPath: null
    }

    async getDomRect() {
        return {height: 100, width: 200}
    }
}

Neo.setupClass(PixelRatioHost);

/**
 * An app as far as a canvas uses one: it fires what its window reports.
 * @class Neo.test.app.PixelRatioApp
 * @extends Neo.core.Base
 */
class PixelRatioApp extends core.Base {
    static observable = true
    static config = {className: 'Neo.test.app.PixelRatioApp'}
}

Neo.setupClass(PixelRatioApp);

test.describe('Neo.app.SharedCanvas: a canvas draws at the pixel ratio of its own window', () => {
    const LAPTOP = 'ratio-laptop', MONITOR = 'ratio-monitor';

    let host, previous, sizes;

    /**
     * @summary What the App Worker does when a window reports another ratio.
     * @param {String} windowId
     * @param {Number} devicePixelRatio
     * @returns {Promise<void>} Once a size message would have been sent
     */
    const setRatio = async (windowId, devicePixelRatio) => {
        Neo.windowConfigs[windowId].devicePixelRatio = devicePixelRatio;
        Neo.apps[windowId].fire('pixelratiochange', {devicePixelRatio});
        await host.timeout(5)
    };

    /**
     * @summary The canvas arrives at its worker, which sends the first size.
     * @returns {Promise<void>}
     */
    const registerCanvas = async () => {
        host.offscreenRegistered = true;
        await expect.poll(() => sizes.length).toBeGreaterThan(0);
        sizes.length = 0
    };

    test.beforeEach(async () => {
        previous = {canvasWorker: Neo.worker.Canvas, configs: Neo.windowConfigs, ratio: Neo.config.devicePixelRatio};
        sizes    = [];

        Neo.ns('Neo.test.app', true).PixelRatioRenderer = {
            clearGraph() {}, initGraph() {}, pause() {}, resume() {}, setTheme() {},
            updateSize: ({devicePixelRatio, windowId}) => {sizes.push([windowId, devicePixelRatio])}
        };

        Neo.worker.Canvas = {unregisterCanvas() {}};

        // the laptop's window started the worker, so Neo.config is its config
        Neo.config.devicePixelRatio = 2;
        Neo.windowConfigs           = {[LAPTOP]: {devicePixelRatio: 2}, [MONITOR]: {devicePixelRatio: 1}};

        [LAPTOP, MONITOR].forEach(windowId => {Neo.apps[windowId] = Neo.create(PixelRatioApp)});

        host = Neo.create(PixelRatioHost, {windowId: MONITOR});
        await registerCanvas()
    });

    test.afterEach(() => {
        host.isDestroyed || host.destroy();
        delete Neo.apps[LAPTOP];
        delete Neo.apps[MONITOR];
        Neo.windowConfigs           = previous.configs;
        Neo.config.devicePixelRatio = previous.ratio;
        Neo.worker.Canvas           = previous.canvasWorker
    });

    test('the size message carries the ratio of the window the canvas is in', async () => {
        await host.updateSize();
        expect(sizes).toEqual([[MONITOR, 1]])
    });

    test('another ratio of that window sends the size again, one of another window does not', async () => {
        await setRatio(MONITOR, 1.5);
        expect(sizes).toEqual([[MONITOR, 1.5]]);

        await setRatio(LAPTOP, 3);
        expect(sizes, 'the laptop is not its window').toHaveLength(1)
    });

    test('a canvas that moved into another window listens there and no longer here', async () => {
        host.windowId = LAPTOP;
        await registerCanvas();

        await setRatio(MONITOR, 3);
        expect(sizes).toEqual([]);

        await setRatio(LAPTOP, 2.5);
        expect(sizes).toEqual([[LAPTOP, 2.5]])
    });

    test('a canvas that is not ready yet sends nothing, and a destroyed one lets go of its window', async () => {
        host.isCanvasReady = false;
        await setRatio(MONITOR, 3);
        expect(sizes).toEqual([]);

        const app   = Neo.apps[MONITOR];
        let   calls = 0;

        host.onPixelRatioChange = () => {calls++};
        host.destroy();
        app.fire('pixelratiochange', {devicePixelRatio: 4});
        expect(calls).toBe(0)
    })
});
