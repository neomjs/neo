/**
 * @file test/playwright/unit/canvas/ClearGraphOwnership.spec.mjs
 * @summary Guards the `clearGraph(data)` ownership check across `Neo.canvas.GraphScene`, `Neo.canvas.Header`,
 * and `Neo.canvas.RoundTable`: a mismatched `canvasId` or `windowId` must leave the live graph and its pending
 * frame intact, and a matching call must tear it down and cancel the frame.
 *
 * @see Neo.canvas.Base#matchesGraph
 * @see Neo.canvas.Base#cancelFrame
 * @see Neo.canvas.GraphScene#clearGraph
 * @see Neo.canvas.Header#clearGraph
 * @see Neo.canvas.RoundTable#clearGraph
 */
import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'CanvasClearGraphOwnershipTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import GraphScene     from '../../../../src/canvas/GraphScene.mjs';
import header         from '../../../../src/canvas/Header.mjs';
import roundTable     from '../../../../src/canvas/RoundTable.mjs';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test.describe('canvas clearGraph ownership guard', () => {
    test('GraphScene: mismatched canvasId or windowId is a no-op; matching call clears and cancels the frame', async () => {
        const renderer = Neo.create(GraphScene);
        let   frames   = 0;

        try {
            renderer.canvasId = 'c1';
            renderer.windowId = 'w1';
            renderer.scene    = {count: 1};
            renderer.program  = {};

            renderer.animationId = setTimeout(() => frames++, 20);
            renderer.clearGraph({canvasId: 'other'});
            await wait(60);

            expect(frames, 'another canvas leaves, the frame runs').toBe(1);
            expect(renderer.scene).toEqual({count: 1});
            expect(renderer.canvasId).toBe('c1');

            renderer.animationId = setTimeout(() => frames++, 20);
            renderer.clearGraph({windowId: 'other'});
            await wait(60);

            expect(frames, 'another window leaves, the frame runs').toBe(2);
            expect(renderer.scene).toEqual({count: 1});

            renderer.animationId = setTimeout(() => frames++, 20);
            renderer.clearGraph({canvasId: 'c1', windowId: 'w1'});
            await wait(60);

            expect(frames, 'its own canvas leaves, the frame never runs').toBe(2);
            expect(renderer.scene).toBeNull();
            expect(renderer.program).toBeNull();
            expect(renderer.canvasId).toBeNull();
            expect(renderer.windowId).toBeNull();
            expect(renderer.animationId).toBeNull()
        } finally {
            renderer.destroy()
        }
    });

    test('GraphScene: clearGraph() with no data still clears unconditionally', async () => {
        const renderer = Neo.create(GraphScene);
        let   frames   = 0;

        try {
            renderer.canvasId    = 'c1';
            renderer.scene       = {count: 1};
            renderer.animationId = setTimeout(() => frames++, 20);

            renderer.clearGraph();
            await wait(60);

            expect(frames).toBe(0);
            expect(renderer.scene).toBeNull();
            expect(renderer.animationId).toBeNull()
        } finally {
            renderer.destroy()
        }
    });

    test('Header: mismatched canvasId or windowId leaves navRects, particles and the frame intact', async () => {
        let frames = 0;

        header.canvasId  = 'c1';
        header.windowId  = 'w1';
        header.navRects  = [1];
        header.particles = [1];

        header.animationId = setTimeout(() => frames++, 20);
        header.clearGraph({canvasId: 'other'});
        await wait(60);

        expect(frames, 'another canvas leaves, the frame runs').toBe(1);
        expect(header.navRects).toEqual([1]);
        expect(header.particles).toEqual([1]);

        header.animationId = setTimeout(() => frames++, 20);
        header.clearGraph({windowId: 'other'});
        await wait(60);

        expect(frames, 'another window leaves, the frame runs').toBe(2);
        expect(header.navRects).toEqual([1]);

        header.animationId = setTimeout(() => frames++, 20);
        header.clearGraph({canvasId: 'c1', windowId: 'w1'});
        await wait(60);

        expect(frames, 'its own canvas leaves, the frame never runs').toBe(2);
        expect(header.navRects).toEqual([]);
        expect(header.particles).toEqual([]);
        expect(header.canvasId).toBeNull();
        expect(header.animationId).toBeNull()
    });

    test('RoundTable: mismatched canvasId or windowId leaves record, glows and the frame intact', async () => {
        let frames = 0;

        roundTable.canvasId = 'c1';
        roundTable.windowId = 'w1';
        roundTable.record   = {version: 1};
        roundTable.glows.set('a', 1);

        roundTable.animationId = setTimeout(() => frames++, 20);
        roundTable.clearGraph({canvasId: 'other'});
        await wait(60);

        expect(frames, 'another canvas leaves, the frame runs').toBe(1);
        expect(roundTable.record).toEqual({version: 1});
        expect(roundTable.glows.size).toBe(1);

        roundTable.animationId = setTimeout(() => frames++, 20);
        roundTable.clearGraph({windowId: 'other'});
        await wait(60);

        expect(frames, 'another window leaves, the frame runs').toBe(2);
        expect(roundTable.record).toEqual({version: 1});

        roundTable.animationId = setTimeout(() => frames++, 20);
        roundTable.clearGraph({canvasId: 'c1', windowId: 'w1'});
        await wait(60);

        expect(frames, 'its own canvas leaves, the frame never runs').toBe(2);
        expect(roundTable.record).toBeNull();
        expect(roundTable.glows.size).toBe(0);
        expect(roundTable.canvasId).toBeNull();
        expect(roundTable.animationId).toBeNull()
    })
});
