/**
 * @file test/playwright/unit/examples/worker/livingTree/TreeScene.spec.mjs
 * @summary Holds what the canvas worker does with the Living Tree and needs no GPU: its colours and camera, the frame in which the
 * tree stands inside a larger picture, which lights can be picked, what a chosen one brings with it, and the size of the film.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'LivingTreeSceneTest'}});

import {expect, test} from '@playwright/test';
import fs             from 'node:fs';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import GraphScene     from '../../../../../../src/canvas/GraphScene.mjs';
import TreeScene      from '../../../../../../examples/worker/livingTree/canvas/TreeScene.mjs';
import {history}      from './fixtures/history.mjs';

const
    desk  = {canvasId: 'canvas-a', height: 600, width: 1000, windowId: 'window-a', x: 100, y: 50},
    file  = JSON.parse(fs.readFileSync(new URL('../../../../../../resources/examples/data/livingTree.json', import.meta.url), 'utf8')),
    frame = {height: 500, width: 400, x: 400, y: 150},
    rows  = Array.from(history.days.keys()),
    world = {height: 600, width: 1000, x: 100, y: 50},
    // Answers every call that it has nothing to say about
    quiet = target => new Proxy(target, {get: (item, key) => key in item ? item[key] : () => ({})});

/**
 * @summary A WebGL2 stand-in that keeps the sizes of the film, and what of it still exists.
 * @param {OffscreenCanvas} canvas
 * @returns {Object}
 */
function createContext(canvas) {
    const
        live = {Framebuffer: new Set(), Program: new Set(), Renderbuffer: new Set(), Texture: new Set(), VertexArray: new Set()},
        gl   = {
            canvas,
            live,
            multisamples                  : [],
            storages                      : [],
            MAX_SAMPLES                   : 'samples',
            MAX_VIEWPORT_DIMS             : 'viewport',
            getExtension                  : () => null,
            getParameter                  : name => name === 'samples' ? 8 : name === 'viewport' ? [16384, 16384] : 16384,
            renderbufferStorageMultisample: (target, samples, format, width, height) => gl.multisamples.push([samples, width, height]),
            texStorage2D                  : (target, levels, format, width, height) => gl.storages.push([width, height])
        };

    for (const [kind, items] of Object.entries(live)) {
        gl[`create${kind}`] = () => {
            const item = {};
            items.add(item);
            return item
        };
        gl[`delete${kind}`] = item => items.delete(item)
    }

    return quiet(gl)
}

/**
 * @summary `smoothstep()` of GLSL.
 * @param {Number} low
 * @param {Number} high
 * @param {Number} value
 * @returns {Number}
 */
function smoothstep(low, high, value) {
    const share = Math.min(1, Math.max(0, (value - low) / (high - low)));

    return share * share * (3 - 2 * share)
}

/**
 * @summary `grown()` of the vertex shader in `canvas/shaders.mjs`: where a light is drawn while the trunk is young.
 * @param {Float32Array} place `x, y, z`
 * @param {Number}       time
 * @param {Number}       forkTime
 * @returns {Number[]}
 */
function grown([x, y, z], time, forkTime) {
    const
        mix   = (a, b, share) => a + (b - a) * share,
        axisX = .03 * Math.sin(2.1 * y),
        axisZ = .03 * Math.cos(1.7 * y) - .03,
        tip   = .6 * Math.min(time / forkTime, 1),
        thin  = mix(1 - .8 * smoothstep(tip - .24, tip + .01, y), 1, smoothstep(.9 * forkTime, 1.2 * forkTime, time)),
        girth = mix(.24, 1, smoothstep(0, .95, time ** .8)) * thin,
        keep  = mix(girth, 1, smoothstep(.06, .42, Math.hypot(x - axisX, z - axisZ)));

    return [axisX + (x - axisX) * keep, y, axisZ + (z - axisZ) * keep]
}

class FakeCanvas extends EventTarget {
    constructor(width, height) {
        super();
        Object.assign(this, {height, width})
    }

    getContext(type) {
        return this.context ??= type === '2d' ? quiet({canvas: this, measureText: text => ({width: text.length * 7})}) : createContext(this)
    }
}

test.describe('Neo.examples.worker.livingTree.canvas.TreeScene', () => {
    let originals, scene;

    /**
     * @summary The scene behind one window whose canvas covers the world, and the tree in its frame.
     * @param {Object} [data]
     */
    function open(data) {
        Neo.currentWorker.canvasWindowMap[desk.canvasId] = {[desk.windowId]: new FakeCanvas(1, 1)};
        scene.setWindows({canvasId: 'living-tree', frame, pixelRatio: 1, windows: [desk], world, ...data})
    }

    test.beforeEach(() => {
        originals = {currentWorker: Neo.currentWorker, OffscreenCanvas: globalThis.OffscreenCanvas};

        Neo.currentWorker          = {canvasWindowMap: {}, isWindowDeparted: () => false};
        globalThis.OffscreenCanvas = FakeCanvas;
        scene                      = Neo.create(TreeScene)
    });

    test.afterEach(() => {
        scene.clearGraph();
        scene.destroy();

        Neo.currentWorker          = originals.currentWorker;
        globalThis.OffscreenCanvas = originals.OffscreenCanvas
    });

    test('reads a computed colour in linear light', () => {
        expect(TreeScene.linear('rgb(255, 0, 127.5)')).toEqual([1, 0, .5 ** 2.2]);
        expect(TreeScene.linear('rgba(0, 255, 0, 0.5)')).toEqual([0, 1, 0]);
        // What color-mix() answers
        expect(TreeScene.linear('color(srgb 0.5 0.25 1)')).toEqual([.5 ** 2.2, .25 ** 2.2, 1])
    });

    test('fits the height of a wide frame, and the width of a narrow one', () => {
        const fit = aspect => TreeScene.fitDistance({aspect, fill: .86, fov: .62, radius: 2});

        expect(fit(4)).toBe(fit(2));
        expect(fit(2)).toBeCloseTo(2 * .58 / (Math.tan(.31) * .86), 12);
        expect(fit(.5) / fit(1)).toBeCloseTo(2, 12)
    });

    test('centres the bounding sphere on the trunk', () => {
        const positions        = new Float32Array([1, 0, 1, 5, 4, 3]),
              {center, radius} = TreeScene.boundingSphere(positions);

        expect(center).toEqual([0, 2, 0]);
        expect(radius).toBe(GraphScene.boundingSphere(positions).radius)
    });

    test('looks at the frame, and draws the world around it', () => {
        open({pixelRatio: 2});
        scene.setScene(history);

        const {css, height, width, x, y} = scene.picture,
              {canvas}                   = scene.gl;

        // The frame in CSS pixels, and from its corner to the one of the world
        expect(css).toEqual({height: 500, width: 400, x: -300, y: -100});
        expect([width, height, x, y]).toEqual([800, 1000, -600, -200]);
        expect([canvas.width, canvas.height]).toEqual([2000, 1200]);

        for (const point of [[0, .6, 0], [.4, 1.1, -.3], [-.2, 0, .5]]) {
            const onFrame = GraphScene.project(scene.matrix(false), ...point, width, height),
                  onWorld = GraphScene.project(scene.matrix(), ...point, canvas.width, canvas.height);

            expect(onWorld[0]).toBeCloseTo(onFrame[0] - x, 2);
            expect(onWorld[1]).toBeCloseTo(onFrame[1] - y, 2)
        }
    });

    test('picks only lights that are born', () => {
        open();
        scene.setScene(history);

        const {css}                 = scene.picture,
              {forkTime, positions} = scene.scene,
              pickAt                = row => {
                  const drawn  = grown(positions.subarray(row * 3, row * 3 + 3), scene.time, forkTime),
                        [x, y] = GraphScene.project(scene.matrix(false), ...drawn, css.width, css.height);

                  return scene.pick({x: x - css.x, y: y - css.y})
              };

        expect(rows.map(pickAt)).toEqual(rows.map(() => -1));

        scene.setTime(1);
        expect(rows.map(pickAt)).toEqual(rows);

        scene.setTime(4 / 12);
        expect(rows.slice(0, 4).map(pickAt)).toEqual([0, 1, 2, 3]);
        expect(rows.slice(4).map(pickAt).filter(row => row >= 4)).toEqual([])
    });

    test('picks a light where the young trunk draws it', () => {
        const wide = {height: 800, width: 1200, x: 0, y: 0};

        open({frame: wide, windows: [{...desk, ...wide}], world: wide});
        scene.setScene(file);

        const {css}                 = scene.picture,
              {forkTime, positions} = scene.scene,
              pickAt                = (row, time) => {
                  const drawn  = grown(positions.subarray(row * 3, row * 3 + 3), time, forkTime),
                        [x, y] = GraphScene.project(scene.matrix(false), ...drawn, css.width, css.height);

                  return scene.pick({x: x - css.x, y: y - css.y})
              };

        for (const time of [.1, .25]) {
            scene.setTime(time);
            expect([0, 100, 1000].map(row => pickAt(row, time)), `at ${time}`).toEqual([0, 100, 1000])
        }
    });

    test('moves the born rows as the shader does', () => {
        scene.setScene(file);

        const {forkTime, positions, rows: count} = scene.scene;

        for (const time of [.1, .25, .45, 1]) {
            scene.setTime(time);

            const born  = Math.round(time * count),
                  moved = scene.growPositions(born),
                  drawn = Array.from({length: born}, (value, row) => grown(positions.subarray(row * 3, row * 3 + 3), time, forkTime)).flat(),
                  worst = drawn.reduce((most, value, i) => Math.max(most, Math.abs(moved[i] - value)), 0);

            expect(moved).toHaveLength(born * 3);
            expect(worst, `at ${time}`).toBeLessThan(1e-5)
        }

        // Of a grown tree every light is where the layout put it
        expect(scene.growPositions(count).findIndex((value, i) => value !== positions[i])).toBe(-1)
    });

    test('brings a chosen row with its day and its strand, the row first', () => {
        scene.setScene(history);

        const {of, starts} = scene.scene.strands,
              strand       = of[6],
              joints       = Array.from({length: starts[strand + 1] - starts[strand]}, (value, i) => starts[strand] + i);

        // Rows 5 and 6 are of the Community and of the same day
        expect(Array.from(scene.setFocus({nodes: [6]}))).toEqual([6, 5, ...joints])
    });

    test('marks the time as moved only when it changes', async () => {
        scene.setTime(0);
        expect(scene.movedAt).toBe(-Infinity);

        scene.setTime(.5);
        const {movedAt} = scene;
        expect(movedAt).toBeGreaterThan(0);

        await new Promise(resolve => setTimeout(resolve, 5));
        scene.setTime(.5);
        expect(scene.movedAt).toBe(movedAt);

        scene.setTime(.6);
        expect(scene.movedAt).toBeGreaterThan(movedAt)
    });

    test('makes the film as large as the canvas, with 2 samples from a ratio of 2 and 4 below', () => {
        open({pixelRatio: 2});

        const {live, multisamples, storages} = scene.gl,
              count                          = () => Object.values(live).map(items => items.size),
              counts                         = count();

        // The film, and seven halves of it for the glow
        expect(multisamples.at(-1)).toEqual([2, 2000, 1200]);
        expect(storages.slice(-8)).toEqual([[2000, 1200], [1000, 600], [500, 300], [250, 150], [125, 75], [62, 37], [31, 18], [15, 9]]);

        scene.setWindows({canvasId: 'living-tree', frame, pixelRatio: 1.5, windows: [desk], world});

        expect(multisamples.at(-1)).toEqual([4, 1500, 900]);
        expect(storages.at(-8)).toEqual([1500, 900]);
        // Nothing of the old film is left
        expect(count()).toEqual(counts)
    });

    test('lets go of the film with its canvas, and a later size finds none', () => {
        open();

        const {gl} = scene, {live} = gl, ours = [scene.film.finish, scene.film.shrink, scene.film.spread].map(({id}) => id);

        expect(live.Framebuffer.size).toBe(9);

        scene.clearGraph({canvasId: 'living-tree'});

        expect(scene.film).toBeNull();
        expect(['Framebuffer', 'Renderbuffer', 'Texture', 'VertexArray'].map(kind => live[kind].size)).toEqual([0, 0, 0, 0]);
        expect(ours.some(id => live.Program.has(id))).toBe(false);
        expect(() => scene.updateSize({height: 500, width: 500})).not.toThrow()
    });

    test('a lost context takes the film along, and the next one brings a new one', () => {
        open();
        scene.onContextLost({preventDefault() {}});
        expect(scene.film).toBeNull();

        scene.onContextRestored();
        expect(scene.film.chain).toHaveLength(7)
    });

    test('draws a picture once it has its colours, with the names of the boughs', async () => {
        const names   = ['file', 'ground', 'haze', 'name', 'open', 'pull', 'ticket', 'wood'],
              palette = Object.fromEntries(names.map(name => [name, 'rgb(128, 128, 128)']));

        open();
        scene.setScene(history);
        scene.setTime(1);
        scene.setFocus({nodes: [4]});
        scene.setPalette({palette});

        expect(await scene.whenDrawn()).toBe(true);
        expect(scene.getStats().labels.drawn.map(({text}) => text)).toContain('Community')
    })
});
