/**
 * @file test/playwright/unit/canvas/GraphSceneRegistry.spec.mjs
 * @summary Unit tests for `Neo.canvas.GraphSceneRegistry`: multi-canvas instance isolation,
 * routing by `canvasId`, `windowId` ownership guard on cleanup, initialization-failure safety,
 * and resource teardown on destruction.
 */
import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'CanvasGraphSceneRegistryTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import GraphScene     from '../../../../src/canvas/GraphScene.mjs';
import registry       from '../../../../src/canvas/GraphSceneRegistry.mjs';

const makeScene = (xOffset = 0, edge = [0, 1]) => ({
    edges    : [edge[0], edge[1]],
    positions: [xOffset, 0, 0, xOffset + 2, 0, 0, xOffset + 4, 0, 0]
});

test.describe('Neo.canvas.GraphSceneRegistry', () => {
    test.beforeEach(() => {
        Neo.currentWorker.canvasWindowMap ??= {}
    });

    test.afterEach(() => {
        for (const canvasId of [...registry.instances.keys()]) {
            registry.clearGraph({canvasId})
        }
    });

    test('creates independent GraphScene instances per canvasId and isolates setScene, focus, and camera operations', () => {
        registry.initGraph({canvasId: 'c1', windowId: 'w1'});
        registry.initGraph({canvasId: 'c2', windowId: 'w1'});

        expect(registry.instances.size).toBe(2);

        const g1 = registry.getInstance({canvasId: 'c1'}),
              g2 = registry.getInstance({canvasId: 'c2'});

        expect(g1).not.toBe(g2);

        registry.setScene({canvasId: 'c1', windowId: 'w1', ...makeScene(0,  [0, 1])});
        registry.setScene({canvasId: 'c2', windowId: 'w1', ...makeScene(10, [1, 2])});

        expect(registry.getStats({canvasId: 'c1'}).counts.nodes).toBe(3);
        expect(registry.getStats({canvasId: 'c2'}).counts.nodes).toBe(3);
        expect(Array.from(g1.scene.positions.subarray(0, 3))).toEqual([0, 0, 0]);
        expect(Array.from(g2.scene.positions.subarray(0, 3))).toEqual([10, 0, 0]);

        // Focus routing: c1 focuses [0, 1], c2 remains unfocused; clearing c1 with only routing keys resets to empty;
        // returns plain Arrays for worker RMA serialization
        const focused1 = registry.setFocus({canvasId: 'c1', depth: 1, nodes: [0], windowId: 'w1'});
        expect(Array.isArray(focused1)).toBe(true);
        expect(focused1).toEqual([0, 1]);
        expect(registry.getStats({canvasId: 'c1'}).focus.nodes).toBe(2);
        expect(registry.getStats({canvasId: 'c2'}).focus).toBeNull();

        const cleared1 = registry.setFocus({canvasId: 'c1', windowId: 'w1'});
        expect(Array.isArray(cleared1)).toBe(true);
        expect(cleared1).toEqual([]);
        expect(registry.getStats({canvasId: 'c1'}).focus).toBeNull();

        // Camera routing: flyTo and frameScene on c1 update only c1's camera
        registry.flyTo({canvasId: 'c1', duration: 0, index: 2});
        expect(g1.camera.target).toEqual([4, 0, 0]);
        expect(g2.camera.target).toEqual([0, 0, 0]);

        registry.frameScene({canvasId: 'c1', duration: 0});
        expect(g1.camera.target).toEqual([2, 0, 0]);
        expect(g2.camera.target).toEqual([0, 0, 0]);

        // Missing canvasId is a safe no-op
        expect(registry.getStats({canvasId: 'missing'})).toBeNull();
        expect(registry.pick({canvasId: 'missing', x: 0, y: 0})).toBe(-1);
        expect(Array.from(registry.setFocus({canvasId: 'missing', nodes: [0]}))).toEqual([])
    });

    test('clearing one canvas leaves the other functional and rejects stale windowId cleanup', () => {
        registry.initGraph({canvasId: 'c1', windowId: 'w2'});
        registry.initGraph({canvasId: 'c2', windowId: 'w1'});

        registry.setScene({canvasId: 'c1', windowId: 'w2', ...makeScene(0)});
        registry.setScene({canvasId: 'c2', windowId: 'w1', ...makeScene(10)});

        // Stale windowId ('w1') cannot clear 'c1' owned by 'w2'
        registry.clearGraph({canvasId: 'c1', windowId: 'w1'});
        expect(registry.instances.has('c1')).toBe(true);
        expect(registry.getStats({canvasId: 'c1'}).counts.nodes).toBe(3);

        // Matching cleanup removes 'c1', destroys its renderer, and leaves 'c2' intact
        const g1 = registry.getInstance({canvasId: 'c1'});
        registry.clearGraph({canvasId: 'c1', windowId: 'w2'});

        expect(registry.instances.has('c1')).toBe(false);
        expect(g1.isDestroyed).toBe(true);
        expect(registry.instances.has('c2')).toBe(true);
        expect(registry.getStats({canvasId: 'c2'}).counts.nodes).toBe(3)
    });

    test('initialization failure does not leave a broken entry in instances', () => {
        const originalInit = GraphScene.prototype.initGraph;

        GraphScene.prototype.initGraph = () => {
            throw new Error('simulated init failure')
        };

        try {
            expect(() => registry.initGraph({canvasId: 'broken', windowId: 'w1'})).toThrow('simulated init failure');
            expect(registry.instances.has('broken')).toBe(false)
        } finally {
            GraphScene.prototype.initGraph = originalInit
        }
    });
});
