/**
 * @file test/playwright/unit/canvas/GraphSceneUpdateNodes.spec.mjs
 * @summary Pins `Neo.canvas.GraphScene#updateNodes` against a recording WebGL2 context: partial node, bead and
 * cluster uploads, derived geometry, atomic refusal, restore after context loss and frame batching.
 */

import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'CanvasGraphSceneUpdateNodesTest'}});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import GraphScene      from '../../../../src/canvas/GraphScene.mjs';

/**
 * A WebGL2 stand-in that keeps each buffer's bytes and records every upload so tests can measure what crossed
 * the boundary and read back what the GPU holds.
 * @returns {Object}
 */
function recordingGl() {
    let   nextId  = 1;
    const buffers = new Map(), records = {bufferData: [], bufferSubData: []};
    let   bound   = {array: null, element: null};

    const gl = {
        ARRAY_BUFFER        : 0x8892,
        BLEND               : 0x0BE2,
        COLOR_BUFFER_BIT    : 0x4000,
        COMPILE_STATUS      : 0x8B81,
        DEPTH_TEST          : 0x0B71,
        DYNAMIC_DRAW        : 0x88E8,
        ELEMENT_ARRAY_BUFFER: 0x8893,
        FLOAT               : 0x1406,
        FRAGMENT_SHADER     : 0x8B30,
        LINES               : 0x0001,
        LINE_STRIP          : 0x0003,
        LINK_STATUS         : 0x8B82,
        MAX_VIEWPORT_DIMS   : 0x0D3A,
        ONE                 : 1,
        ONE_MINUS_SRC_ALPHA : 0x0303,
        POINTS              : 0x0000,
        RENDERER            : 0x1F01,
        STATIC_DRAW         : 0x88E4,
        TRIANGLES           : 0x0004,
        UNSIGNED_INT        : 0x1405,
        VERTEX_SHADER       : 0x8B31,
        canvas              : {height: 400, width: 800},

        attachShader               : () => {},
        bindBuffer(target, buffer) {bound[target === gl.ELEMENT_ARRAY_BUFFER ? 'element' : 'array'] = buffer},
        bindTexture    : () => {},
        bindVertexArray: () => {},
        blendFunc      : () => {},
        bufferData(target, data) {
            const buffer = bound[target === gl.ELEMENT_ARRAY_BUFFER ? 'element' : 'array'],
                  bytes  = data instanceof ArrayBuffer ? new Uint8Array(data.slice(0)) : new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));

            buffers.set(buffer, bytes);
            records.bufferData.push({buffer, byteLength: bytes.byteLength})
        },
        bufferSubData(target, offset, data) {
            const buffer = bound[target === gl.ELEMENT_ARRAY_BUFFER ? 'element' : 'array'],
                  bytes  = buffers.get(buffer),
                  copied = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);

            if (!bytes) {
                throw new Error('bufferSubData on an uninitialized buffer')
            }

            bytes.set(copied, offset);
            records.bufferSubData.push({buffer, byteLength: copied.byteLength, offset})
        },
        clear                   : () => {},
        clearColor              : () => {},
        compileShader           : () => {},
        createBuffer            : () => ({id: nextId++}),
        createProgram           : () => ({id: nextId++}),
        createShader            : () => ({id: nextId++}),
        createTexture           : () => ({id: nextId++}),
        createVertexArray       : () => ({id: nextId++}),
        deleteBuffer            : buffer => {buffers.delete(buffer)},
        deleteTexture           : () => {},
        deleteVertexArray       : () => {},
        disable                 : () => {},
        disableVertexAttribArray: () => {},
        drawArrays              : () => {},
        drawElements            : () => {},
        enable                  : () => {},
        enableVertexAttribArray : () => {},
        getExtension            : () => null,
        getParameter            : key => key === gl.MAX_VIEWPORT_DIMS ? [4096, 4096] : 'Stub Renderer',
        getProgramInfoLog       : () => '',
        getProgramParameter     : () => true,
        getShaderInfoLog        : () => '',
        getShaderParameter      : () => true,
        getUniformLocation      : (program, name) => name,
        linkProgram             : () => {},
        pixelStorei             : () => {},
        shaderSource            : () => {},
        texImage2D              : () => {},
        texParameteri           : () => {},
        texSubImage2D           : () => {},
        uniform1f               : () => {},
        uniform1i               : () => {},
        uniformMatrix4fv        : () => {},
        useProgram              : () => {},
        vertexAttribPointer     : () => {},
        viewport                : () => {}
    };

    return {buffers, gl, records}
}

/**
 * @summary Builds a scene of `count` nodes along the x axis, optional edges, paths and fixed-size clusters.
 * @param {Object} options
 * @param {Number} [options.clusterSize]
 * @param {Number} [options.count=8]
 * @param {Number} [options.edgeCount=0]
 * @param {Array<Number[]>} [options.paths]
 * @returns {Object}
 */
function makeScene({clusterSize, count = 8, edgeCount = 0, paths}) {
    const positions = new Float32Array(count * 3), colors = new Float32Array(count * 3).fill(0.5), sizes = new Float32Array(count).fill(4);
    const edges     = new Uint32Array(edgeCount * 2);

    for (let node = 0; node < count; node++) {
        positions[node * 3] = node;
        edges[node * 2]     = node % count;
        edges[node * 2 + 1] = (node + 1) % count
    }

    const scene = {colors, edges, positions, sizes};

    if (clusterSize) {
        scene.clusters = Uint32Array.from({length: count}, (item, node) => Math.floor(node / clusterSize))
    }

    if (paths) {
        scene.paths = paths
    }

    return scene
}

/**
 * @summary Mounts a renderer on the recording context and uploads its scene.
 * @param {Object} scene
 * @returns {{gl: Object, renderer: Object, state: Object}}
 */
function mount(scene) {
    const state = recordingGl(), renderer = Neo.create(GraphScene);

    renderer.isPaused = true;
    renderer.context  = state.gl;
    renderer.initGl();
    renderer.updateSize({height: 400, width: 800, devicePixelRatio: 1});
    renderer.setScene(scene);

    return {gl: state.gl, renderer, state}
}

test.describe('Neo.canvas.GraphScene — updateNodes', () => {
    test('changing 100 of 100,000 nodes sends less than 1 percent of a full upload', () => {
        const count             = 100000, edgeCount = 1000000;
        const {renderer, state} = mount(makeScene({clusterSize: 100, count, edgeCount}));
        const full              = state.records.bufferData.reduce((sum, call) => sum + call.byteLength, 0);

        state.records.bufferSubData.length = 0;
        state.records.bufferData.length    = 0;

        const indices = Array.from({length: 100}, (item, index) => index * 1000);

        renderer.updateNodes({
            colors   : new Float32Array(100 * 3).fill(0.25),
            indices,
            positions: new Float32Array(100 * 3).fill(0.75),
            sizes    : new Float32Array(100).fill(9)
        });

        const sent = state.records.bufferSubData.reduce((sum, call) => sum + call.byteLength, 0);

        expect(state.records.bufferData.length, 'no full upload').toBe(0);
        expect(sent / full).toBeLessThan(0.01);
        expect(renderer.getStats().uploaded.nodes).toBe(count);

        renderer.destroy()
    });

    test('camera, labels, names, level and flight survive an update', () => {
        const
            previous  = globalThis.OffscreenCanvas,
            context2d = {measureText: () => ({width: 10}), clearRect() {}, fillText() {}, strokeText() {}};

        globalThis.OffscreenCanvas = class {
            getContext() {
                return context2d
            }
        };

        let renderer;

        try {
            ({renderer} = mount({
                ...makeScene({count: 4}),
                labels: {nodes: [0], texts: ['a']},
                names : {texts: ['n0', 'n1', 'n2', 'n3']}
            }));

            renderer.camera  = {dist: 5, pitch: 0.4, target: [1, 2, 3], touched: true, yaw: 1.1};
            renderer.lodLevel = 'near';
            renderer.flyTo({index: 0, distance: 0.7, duration: 100});

            const
                camera = {...renderer.camera, target: [...renderer.camera.target]},
                flight = renderer.flightPlan,
                labels = renderer.surfaces.labels,
                names  = renderer.scene.names,
                level  = renderer.getLodLevel();

            renderer.updateNodes({indices: [0], positions: [9, 9, 9]});

            expect(renderer.camera).toEqual(camera);
            expect(renderer.flightPlan).toBe(flight);
            expect(renderer.surfaces.labels).toBe(labels);
            expect(renderer.scene.labels.texts).toEqual(['a']);
            expect(renderer.scene.names).toBe(names);
            expect(renderer.getLodLevel()).toBe(level);
            expect(renderer.lodLevel).toBe('near')
        } finally {
            globalThis.OffscreenCanvas = previous;
            renderer?.destroy()
        }
    });

    test('position and colour reach the beads of a changed node\'s path legs', () => {
        const {renderer, state} = mount(makeScene({count: 4, paths: [[0, 1, 2], [2, 3]]}));

        const beadBuffer = renderer.surfaces.beads.buffers;
        const positions  = new Float32Array(state.buffers.get(beadBuffer[0]).buffer.slice());
        const colors     = new Float32Array(state.buffers.get(beadBuffer[1]).buffer.slice());

        renderer.updateNodes({colors: [0.1, 0.2, 0.3], indices: [1], positions: [1.5, 2, 3]});

        const expectedPositions = GraphScene.sampleLegs({beadsPerLeg: 18, paths: renderer.scene.paths, values: renderer.scene.positions, width: 3}),
              expectedColors    = GraphScene.sampleLegs({beadsPerLeg: 18, paths: renderer.scene.paths, values: renderer.scene.colors, width: 3});

        expect([...new Float32Array(state.buffers.get(beadBuffer[0]).buffer)]).toEqual([...expectedPositions]);
        expect([...new Float32Array(state.buffers.get(beadBuffer[1]).buffer)]).toEqual([...expectedColors]);
        expect([...positions]).not.toEqual([...new Float32Array(state.buffers.get(beadBuffer[0]).buffer)]);
        expect([...colors]).not.toEqual([...new Float32Array(state.buffers.get(beadBuffer[1]).buffer)]);

        // node 1 sits in legs 0 and 1 only: 2 legs * 18 beads
        const sent = buffer => state.records.bufferSubData
            .filter(call => call.buffer === buffer)
            .reduce((sum, call) => sum + call.byteLength, 0);

        expect([sent(beadBuffer[0]), sent(beadBuffer[1])]).toEqual([2 * 18 * 12, 2 * 18 * 12]);
        expect(state.records.bufferSubData.filter(call => call.buffer === beadBuffer[0]).length).toBe(1);

        renderer.destroy()
    });

    test('position, colour and size each reach a changed node\'s cluster centroid, tone and span alone', () => {
        const {renderer, state} = mount(makeScene({clusterSize: 2, count: 4}));
        const clusterBuffers    = renderer.surfaces.clusters.buffers;
        const centroids         = new Float32Array(state.buffers.get(clusterBuffers[0]).buffer.slice());
        const tones             = new Float32Array(state.buffers.get(clusterBuffers[1]).buffer.slice());
        const spans             = new Float32Array(state.buffers.get(clusterBuffers[2]).buffer.slice());

        expect(Math.max(...centroids)).toBe(2.5);
        expect(Math.max(...tones)).toBe(0.5);
        expect(Math.max(...spans)).toBeCloseTo(4 * Math.SQRT2, 6);

        // position alone
        renderer.updateNodes({indices: [0], positions: [10, 0, 0]});
        expect(renderer.scene.lod.centroids[0]).toBeCloseTo((10 + 1) / 2, 6);
        expect(renderer.scene.lod.colors[0]).toBeCloseTo(0.5, 6);
        expect(renderer.scene.lod.sizes[0]).toBeCloseTo(4 * Math.SQRT2, 6);
        expect(new Float32Array(state.buffers.get(clusterBuffers[0]).buffer)[0]).toBeCloseTo(5.5, 6);

        // colour alone
        renderer.updateNodes({colors: [0.25, 0.25, 0.25], indices: [0]});
        expect(renderer.scene.lod.colors[0]).toBeCloseTo(0.375, 6);
        expect(renderer.scene.lod.centroids[0]).toBeCloseTo(5.5, 6);
        expect(renderer.scene.lod.sizes[0]).toBeCloseTo(4 * Math.SQRT2, 6);
        expect(new Float32Array(state.buffers.get(clusterBuffers[1]).buffer)[0]).toBeCloseTo(0.375, 6);

        // size alone
        renderer.updateNodes({indices: [0], sizes: [12]});
        expect(renderer.scene.lod.sizes[0]).toBeCloseTo(8 * Math.SQRT2, 6);
        expect(renderer.scene.lod.centroids[0]).toBeCloseTo(5.5, 6);
        expect(renderer.scene.lod.colors[0]).toBeCloseTo(0.375, 6);
        expect(new Float32Array(state.buffers.get(clusterBuffers[2]).buffer)[0]).toBeCloseTo(8 * Math.SQRT2, 6);

        renderer.destroy()
    });

    test('a change with one bad index throws and changes neither the scene nor the GPU', () => {
        const {renderer, state} = mount(makeScene({count: 4}));

        renderer.updateNodes({indices: [0], positions: [5, 5, 5]});

        const
            positions  = renderer.scene.positions.slice(),
            colors     = renderer.scene.colors.slice(),
            sizes      = renderer.scene.sizes.slice(),
            writes     = state.records.bufferSubData.length,
            generation = renderer.sceneGeneration;

        expect(() => renderer.updateNodes({indices: [0, 99], positions: new Float32Array(6).fill(1)})).toThrow(/every update index/);
        expect(() => renderer.updateNodes({indices: [0, -1], positions: new Float32Array(6).fill(1)})).toThrow(/every update index/);
        expect(() => renderer.updateNodes({indices: [0], positions: new Float32Array(6).fill(1)})).toThrow(/3 position values/);
        expect(() => renderer.updateNodes({indices: [0], colors: new Float32Array(6)})).toThrow(/3 colour values/);
        expect(() => renderer.updateNodes({indices: [0, 1], sizes: new Float32Array(1)})).toThrow(/2 size values/);

        expect([...renderer.scene.positions]).toEqual([...positions]);
        expect(renderer.scene.positions[0]).toBe(5);
        expect([...renderer.scene.colors]).toEqual([...colors]);
        expect([...renderer.scene.sizes]).toEqual([...sizes]);
        expect(state.records.bufferSubData.length).toBe(writes);
        expect(renderer.sceneGeneration).toBe(generation);

        renderer.destroy()
    });

    test('after a lost context the restored scene uploads the updated nodes', () => {
        const {renderer, state} = mount(makeScene({count: 4})),
              nodeBuffer        = renderer.surfaces.nodes.buffers[0];

        renderer.updateNodes({indices: [2], positions: [7, 8, 9]});
        renderer.onContextLost({preventDefault: () => {}});

        expect(renderer.contextLost).toBe(true);
        expect(renderer.surfaces).toBeNull();

        renderer.onContextRestored();

        const restored = renderer.surfaces.nodes.buffers[0];
        const uploaded = new Float32Array(state.buffers.get(restored).buffer);

        expect([...uploaded.subarray(2 * 3, 2 * 3 + 3)]).toEqual([7, 8, 9]);
        expect(restored).not.toBe(nodeBuffer);

        renderer.destroy()
    });

    test('ten updates in one task draw one frame', async () => {
        const {renderer} = mount(makeScene({count: 4}));

        renderer.program  = null;
        renderer.surfaces = null;
        renderer.context  = {
            canvas         : {height: 400, width: 800},
            clear          : () => {},
            clearColor     : () => {},
            clientWaitSync : () => 'reached',
            deleteSync     : () => {},
            fenceSync      : () => 1,
            TIMEOUT_EXPIRED: 'waits'
        };
        renderer.isPaused = false;

        const frames = renderer.getStats().frames;

        for (let i = 0; i < 10; i++) {
            renderer.updateNodes({indices: [0], positions: [i, 0, 0]})
        }

        expect(renderer.getStats().owed).toBe(true);
        await expect.poll(() => renderer.getStats().frames, {message: 'one frame draws'}).toBe(frames + 1);
        await new Promise(resolve => setTimeout(resolve, 50));
        expect(renderer.getStats().frames).toBe(frames + 1);

        renderer.destroy()
    });

    test('with paths, only beads of legs touching a changed node are sent; a node shared by a thousand legs updates all', () => {
        // 1000 legs radiating from node 0 plus 10 unrelated legs
        const paths = Array.from({length: 1000}, (item, leg) => [0, leg + 1]);
        const scene = makeScene({count: 3000, paths});

        paths.forEach((path, leg) => {
            if (leg < 10) {
                scene.paths.push([2001 + leg * 2, 2002 + leg * 2])
            }
        });

        const {renderer, state} = mount(scene),
              beadBuffer        = renderer.surfaces.beads.buffers;
        const {beadsPerLeg} = renderer.sceneStyle;

        state.records.bufferSubData.length = 0;

        renderer.updateNodes({indices: [0], positions: [42, 0, 0]});

        const positionWrites = state.records.bufferSubData.filter(call => call.buffer === beadBuffer[0]);

        expect(positionWrites.length).toBe(1);
        expect(positionWrites[0].offset).toBe(0);
        expect(positionWrites[0].byteLength).toBe(1000 * beadsPerLeg * 12);

        // a node outside the 1000 shared legs sends only its own leg
        state.records.bufferSubData.length = 0;
        renderer.updateNodes({indices: [2001], positions: [1, 2, 3]});

        const singleWrites = state.records.bufferSubData.filter(call => call.buffer === beadBuffer[0]);

        expect(singleWrites.length).toBe(1);
        expect(singleWrites[0].byteLength).toBe(beadsPerLeg * 12);
        expect(singleWrites[0].offset).toBe(1000 * beadsPerLeg * 12);

        const expected = GraphScene.sampleLegs({beadsPerLeg, paths: renderer.scene.paths, values: renderer.scene.positions, width: 3});

        expect([...new Float32Array(state.buffers.get(beadBuffer[0]).buffer)]).toEqual([...expected]);

        renderer.destroy()
    });
});
