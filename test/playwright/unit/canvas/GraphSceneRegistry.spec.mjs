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
    let canvasWindowMap;

    test.beforeEach(() => {
        canvasWindowMap = Neo.currentWorker.canvasWindowMap;
        Neo.currentWorker.canvasWindowMap = {}
    });

    test.afterEach(() => {
        for (const canvasId of [...registry.instances.keys()]) {
            registry.clearGraph({canvasId})
        }

        Neo.currentWorker.canvasWindowMap = canvasWindowMap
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

    test('unregisterWindow and unregister evict departed-window instances without touching active windows', () => {
        registry.initGraph({canvasId: 'c1', windowId: 'w1'});
        registry.initGraph({canvasId: 'c2', windowId: 'w1'});
        registry.initGraph({canvasId: 'c3', windowId: 'w2'});

        const g1 = registry.getInstance({canvasId: 'c1'}),
              g2 = registry.getInstance({canvasId: 'c2'}),
              g3 = registry.getInstance({canvasId: 'c3'});

        // Stale windowId unregister must not evict c3 owned by w2
        registry.unregister({canvasId: 'c3', windowId: 'w1'});
        expect(registry.instances.has('c3')).toBe(true);
        expect(Boolean(g3.isDestroyed)).toBe(false);

        // Departed window w1 evicts both c1 and c2, leaving w2's c3 active
        registry.unregisterWindow('w1');
        expect(registry.instances.has('c1')).toBe(false);
        expect(registry.instances.has('c2')).toBe(false);
        expect(g1.isDestroyed).toBe(true);
        expect(g2.isDestroyed).toBe(true);
        expect(registry.instances.has('c3')).toBe(true);
        expect(Boolean(g3.isDestroyed)).toBe(false)
    });

    test('setSceneStyle re-uploads bead buffers only when beadSize or beadsPerLeg change', () => {
        registry.initGraph({canvasId: 'c1', windowId: 'w1'});
        const g1 = registry.getInstance({canvasId: 'c1'});

        let nextId = 1, deletedBuffers = [], deletedVaos = [];
        g1.context = {
            ARRAY_BUFFER            : 1,
            COLOR_BUFFER_BIT        : 16384,
            DYNAMIC_DRAW            : 2,
            FLOAT                   : 3,
            STATIC_DRAW             : 4,
            bindBuffer              : () => {},
            bindVertexArray         : () => {},
            bufferData              : () => {},
            clear                   : () => {},
            clearColor              : () => {},
            createBuffer            : () => ({id: nextId++}),
            createVertexArray       : () => ({vao: nextId++}),
            deleteBuffer            : buf => deletedBuffers.push(buf),
            deleteVertexArray       : vao => deletedVaos.push(vao),
            disableVertexAttribArray: () => {},
            enableVertexAttribArray : () => {},
            vertexAttribPointer     : () => {}
        };
        g1.program  = null;
        g1.surfaces = {
            beads: {buffers: [{id: 'old-buf'}], count: 18, vao: {vao: 'old-vao'}},
            nodes: {buffers: [], count: 2, vao: {vao: 'nodes-vao'}},
            paths: []
        };
        g1.scene = {
            colors   : new Float32Array([1, 1, 1, 1, 1, 1]),
            count    : 2,
            edges    : new Uint32Array([0, 1]),
            paths    : [new Uint32Array([0, 1])],
            positions: new Float32Array([0, 0, 0, 2, 0, 0]),
            sizes    : new Float32Array([4, 4])
        };

        // Changing only alpha does NOT re-upload bead buffers
        g1.setSceneStyle({nodeAlpha: 0.5});
        expect(deletedBuffers).toHaveLength(0);
        expect(g1.surfaces.beads.count).toBe(18);

        // Changing beadsPerLeg disposes old bead buffers/VAO and uploads new count
        g1.setSceneStyle({beadsPerLeg: 6, beadSize: 12});
        expect(deletedBuffers).toEqual([{id: 'old-buf'}]);
        expect(deletedVaos).toEqual([{vao: 'old-vao'}]);
        expect(g1.surfaces.beads.count).toBe(6);
        expect(g1.surfaces.beads.buffers.length).toBeGreaterThan(0)
    });

    test('getNeighbours, getPath, and getViewState answer read-only queries without mutating focus, camera, or frames', () => {
        registry.initGraph({canvasId: 'c1', windowId: 'w1'});
        const g1 = registry.getInstance({canvasId: 'c1'});

        // Chain 0 - 1 - 2 - 3 plus isolated node 4 (behind camera at z = 50)
        registry.setScene({
            canvasId : 'c1',
            edges    : [0, 1, 1, 2, 2, 3],
            positions: [
                0, 0, 0,
                0.2, 0, 0,
                0.4, 0, 0,
                0.6, 0, 0,
                0, 0, 50
            ],
            windowId: 'w1'
        });
        g1.camera = {dist: 3, pitch: 0, target: [0, 0, 0], touched: true, yaw: 0};

        const beforeCamera = {...g1.camera, target: [...g1.camera.target]};
        const beforeFrames = g1.frames;

        // Read-only neighbourhood at depth 1 and depth 2
        expect(registry.getNeighbours({canvasId: 'c1', depth: 1, index: 1})).toEqual({
            depth    : 1,
            nodes    : [0, 2],
            total    : 2,
            truncated: false
        });
        expect(registry.getNeighbours({canvasId: 'c1', depth: 2, index: 0, limit: 1})).toEqual({
            depth    : 2,
            nodes    : [1],
            total    : 2,
            truncated: true
        });
        expect(registry.getNeighbours({canvasId: 'c1', depth: 0, index: 1})).toEqual({
            depth    : 0,
            nodes    : [],
            total    : 0,
            truncated: false
        });
        expect(registry.getNeighbours({canvasId: 'c1', index: 99})).toEqual({
            depth    : 1,
            nodes    : [],
            total    : 0,
            truncated: false
        });

        // Read-only shortest path: connected, self, disconnected, out-of-range
        expect(registry.getPath({canvasId: 'c1', from: 0, to: 3})).toEqual([0, 1, 2, 3]);
        expect(registry.getPath({canvasId: 'c1', from: 2, to: 2})).toEqual([2]);
        expect(registry.getPath({canvasId: 'c1', from: 0, to: 4})).toEqual([]);
        expect(registry.getPath({canvasId: 'c1', from: 0, to: 99})).toEqual([]);

        // Read-only view snapshot: node 0 is at orbit target (screen center), node 4 is behind camera
        const view = registry.getViewState({canvasId: 'c1', limit: 3});
        expect(view.camera).toEqual(beforeCamera);
        expect(view.focusCount).toBe(0);
        expect(view.lod).toBe('full');
        expect(view.visibleCount).toBe(4);
        expect(view.visibleNodes).toEqual([0, 1, 2]);
        expect(view.visibleNodes).not.toContain(4);

        // Zero side effects on focus, camera, or frames
        expect(g1.focus).toBeNull();
        expect(g1.focused).toBeNull();
        expect(g1.focusDims).toBeNull();
        expect(g1.camera).toEqual(beforeCamera);
        expect(g1.frames).toBe(beforeFrames);

        // Missing canvas returns safe empty/null values
        expect(registry.getNeighbours({canvasId: 'missing', index: 0})).toEqual({depth: 1, nodes: [], total: 0, truncated: false});
        expect(registry.getPath({canvasId: 'missing', from: 0, to: 1})).toEqual([]);
        expect(registry.getViewState({canvasId: 'missing'})).toBeNull()
    })
});
