/**
 * @file test/playwright/unit/canvas/ClearGraphOwnership.spec.mjs
 * @summary Guards the `clearGraph(data)` ownership check across `Neo.canvas.GraphScene`, `Neo.canvas.Header`,
 * and `Neo.canvas.RoundTable`: a mismatched `canvasId` or `windowId` must leave the live graph intact, and
 * a matching call must tear it down and cancel any pending frame.
 *
 * @see Neo.canvas.Base#matchesGraph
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

test.describe('canvas clearGraph ownership guard', () => {
    test('GraphScene: mismatched canvasId or windowId is a no-op; matching call clears and cancels the frame', () => {
        const renderer = Neo.create(GraphScene);

        try {
            renderer.canvasId = 'c1';
            renderer.windowId = 'w1';
            renderer.scene    = {count: 1};
            renderer.program  = {};
            renderer.animationId = setTimeout(() => {}, 10000);

            renderer.clearGraph({canvasId: 'other'});
            expect(renderer.scene).toEqual({count: 1});
            expect(renderer.program).toEqual({});
            expect(renderer.canvasId).toBe('c1');
            expect(renderer.animationId).not.toBeNull();

            renderer.clearGraph({windowId: 'other'});
            expect(renderer.scene).toEqual({count: 1});
            expect(renderer.animationId).not.toBeNull();

            renderer.clearGraph({canvasId: 'c1', windowId: 'w1'});
            expect(renderer.scene).toBeNull();
            expect(renderer.program).toBeNull();
            expect(renderer.canvasId).toBeNull();
            expect(renderer.windowId).toBeNull();
            expect(renderer.animationId).toBeNull()
        } finally {
            renderer.destroy()
        }
    });

    test('GraphScene: clearGraph() with no data still clears unconditionally', () => {
        const renderer = Neo.create(GraphScene);

        try {
            renderer.canvasId = 'c1';
            renderer.scene    = {count: 1};
            renderer.animationId = setTimeout(() => {}, 10000);

            renderer.clearGraph();

            expect(renderer.scene).toBeNull();
            expect(renderer.animationId).toBeNull()
        } finally {
            renderer.destroy()
        }
    });

    test('Header: mismatched canvasId or windowId leaves navRects, particles and the frame intact', () => {
        header.canvasId  = 'c1';
        header.windowId  = 'w1';
        header.navRects  = [1];
        header.particles = [1];
        header.animationId = setTimeout(() => {}, 10000);

        header.clearGraph({canvasId: 'other'});
        expect(header.navRects).toEqual([1]);
        expect(header.particles).toEqual([1]);
        expect(header.animationId).not.toBeNull();

        header.clearGraph({windowId: 'other'});
        expect(header.navRects).toEqual([1]);
        expect(header.animationId).not.toBeNull();

        header.clearGraph({canvasId: 'c1', windowId: 'w1'});
        expect(header.navRects).toEqual([]);
        expect(header.particles).toEqual([]);
        expect(header.canvasId).toBeNull();
        expect(header.animationId).toBeNull()
    });

    test('RoundTable: mismatched canvasId or windowId leaves record, glows and the frame intact', () => {
        roundTable.canvasId  = 'c1';
        roundTable.windowId  = 'w1';
        roundTable.record    = {version: 1};
        roundTable.glows.set('a', 1);
        roundTable.animationId = setTimeout(() => {}, 10000);

        roundTable.clearGraph({canvasId: 'other'});
        expect(roundTable.record).toEqual({version: 1});
        expect(roundTable.glows.size).toBe(1);
        expect(roundTable.animationId).not.toBeNull();

        roundTable.clearGraph({windowId: 'other'});
        expect(roundTable.record).toEqual({version: 1});
        expect(roundTable.animationId).not.toBeNull();

        roundTable.clearGraph({canvasId: 'c1', windowId: 'w1'});
        expect(roundTable.record).toBeNull();
        expect(roundTable.glows.size).toBe(0);
        expect(roundTable.canvasId).toBeNull();
        expect(roundTable.animationId).toBeNull()
    })
});
