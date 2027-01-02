/**
 * @file test/playwright/unit/canvas/GraphSceneTime.spec.mjs
 * @summary Pins `Neo.canvas.GraphScene` births and time without a real GL context: normalization and resolution,
 * visibility in pick, labels and stats, path-leg births, the shader's both-ends rule, a 100k-node wind that uploads
 * nothing (a recording context records no `bufferData`), the end of an eased change drawing nothing afterwards, and
 * `prefers-reduced-motion` jumping.
 */

import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'CanvasGraphSceneTimeTest'}});

import {readFileSync} from 'node:fs';
import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import GraphScene     from '../../../../src/canvas/GraphScene.mjs';

/**
 * @summary A WebGL2 stand-in that records every call on the graph program, so a test can count uploads and read
 * the uniforms and shader sources the renderer sends.
 * @param {Array[]} calls Receives `[method, ...args]`
 * @returns {Object}
 */
const createRecordingGl = calls => {
    const
        canvas = Object.assign(new EventTarget(), {height: 200, width: 400}),
        target = {
            ARRAY_BUFFER        : 1,
            BLEND               : 2,
            BLEND_DST_ALPHA     : 3,
            BLEND_DST_RGB       : 4,
            BLEND_SRC_ALPHA     : 5,
            BLEND_SRC_RGB       : 6,
            CLAMP_TO_EDGE       : 7,
            COLOR_BUFFER_BIT    : 8,
            COMPILE_STATUS      : 9,
            DEPTH_TEST          : 10,
            DYNAMIC_DRAW        : 11,
            ELEMENT_ARRAY_BUFFER: 12,
            FLOAT               : 13,
            FRAGMENT_SHADER     : 14,
            LINE_LOOP           : 15,
            LINE_STRIP          : 16,
            LINES               : 17,
            LINK_STATUS         : 18,
            MAX_TEXTURE_SIZE    : 19,
            MAX_VIEWPORT_DIMS   : 20,
            ONE                 : 21,
            ONE_MINUS_SRC_ALPHA : 22,
            POINTS              : 23,
            RENDERER            : 24,
            STATIC_DRAW         : 25,
            TEXTURE0            : 26,
            TEXTURE_2D          : 27,
            TEXTURE_MAG_FILTER  : 28,
            TEXTURE_MIN_FILTER  : 29,
            TEXTURE_WRAP_S      : 30,
            TEXTURE_WRAP_T      : 31,
            UNSIGNED_INT        : 32,
            VERTEX_SHADER       : 33,
            canvas
        };

    return new Proxy(target, {
        get(t, key) {
            if (key in t) {
                return t[key]
            }
            if (key === 'getExtension') {
                return () => null
            }
            if (key === 'getParameter') {
                return parameter => parameter === t.MAX_VIEWPORT_DIMS ? [4096, 4096] : 4096
            }
            if (key === 'getShaderParameter' || key === 'getProgramParameter') {
                return () => true
            }
            if (key === 'getUniformLocation') {
                return (program, name) => name
            }
            if (key === 'getShaderInfoLog' || key === 'getProgramInfoLog') {
                return () => ''
            }
            if (['createShader', 'createProgram', 'createBuffer', 'createVertexArray', 'createTexture'].includes(key)) {
                return () => ({})
            }

            return (...args) => {
                calls.push([key, ...args]);
                return {}
            }
        }
    })
};

/**
 * @summary Builds a scene with `count` nodes, each born at `births[i]`.
 * @param {Float32Array|Number[]} births
 * @returns {Object}
 */
const sceneWithBirths = births => {
    const positions = new Float32Array(births.length * 3);

    for (let i = 0; i < births.length; i++) {
        positions[i * 3] = i
    }

    return {births, edges: [], positions, windowId: 'window-1'}
};

test.describe('Neo.canvas.GraphScene — births and time', () => {
    let renderer;

    test.beforeEach(() => {
        renderer = Neo.create(GraphScene);
        renderer.isPaused = true
    });

    test.afterEach(() => {
        clearTimeout(renderer.animationId);
        renderer.destroy()
    });

    test('births settle into a Float32Array relative to the earliest, keep the order of a ten-year millisecond span, and their resolution is documented', () => {
        const
            dayMs                                    = 86_400_000,
            base                                     = Date.UTC(2016, 0, 1),
            births                                   = Array.from({length: 3653}, (item, day) => base + day * dayMs),
            {births: settled, birthOrigin, birthMax} = renderer.normalizeScene(sceneWithBirths(births));

        expect(settled).toBeInstanceOf(Float32Array);
        expect(birthOrigin).toBe(births[0]);
        expect(settled[0]).toBe(0);

        for (let i = 1; i < settled.length; i++) {
            expect(settled[i], `day ${i} comes after day ${i - 1}`).toBeGreaterThan(settled[i - 1])
        }

        expect(birthMax).toBe(settled.at(-1));
        expect(settled.at(-1) / 1000, 'the ten-year span in seconds, within one Float32 step').toBeGreaterThan(0.999 * 3652 * dayMs / 1000);

        // Float32 spacing at a ten-year span in milliseconds is about 33 seconds
        const span = 3653 * dayMs,
              step = 2 ** (Math.floor(Math.log2(span)) - 23);

        expect(step / 1000, 'Float32 spacing over a ten-year millisecond span').toBeGreaterThan(30);
        expect(step / 1000).toBeLessThan(35)

        const source = readFileSync(new URL('../../../../src/canvas/GraphScene.mjs', import.meta.url), 'utf8');

        expect(source, 'the Float32 resolution over the numeric domain is written in the JSDoc').toMatch(/ten-year span in[\s\S]{0,20}milliseconds[\s\S]{0,120}33 seconds/)
    });

    test('a births array that does not fit the nodes is refused with both numbers, and a non-finite birth too', () => {
        expect(() => renderer.normalizeScene({positions: [0, 0, 0, 1, 0, 0, 2, 0, 0], births: [1, 2]}))
            .toThrow(/3 nodes need 3 birth values, got 2/);
        expect(() => renderer.normalizeScene({positions: [0, 0, 0], births: [Number.NaN]}))
            .toThrow(/finite number/)
    });

    test('a scene without births keeps every node always there and shows its time as null', () => {
        const {births, birthOrigin, birthMax} = renderer.normalizeScene({positions: [0, 0, 0, 1, 0, 0]});

        expect(births).toBeNull();
        expect(birthOrigin).toBe(0);
        expect(birthMax).toBe(0);
        expect(renderer.isBorn(0)).toBe(true);

        renderer.setScene({positions: [0, 0, 0, 1, 0, 0], windowId: 'window-1'});
        renderer.setTime({time: -100});

        expect(renderer.getRelativeTime(), 'no births means nothing is filtered').toBeNull();
        expect(renderer.getStats().born).toBeNull();
        expect(renderer.getStats().time).toEqual({easing: false, shown: -100});
        expect(renderer.pick({x: 0, y: 0}) ?? -1).not.toBe(-2)
    });

    test('a node born after the shown moment is not picked, not labelled and not counted; an edge and a path leg appear with the later of their ends', () => {
        const
            births    = [0, 10, 20, 30],
            edges     = Uint32Array.from([0, 1,  1, 2,  2, 3]),
            positions = new Float32Array([0, 0, 0,  1, 0, 0,  2, 0, 0,  3, 0, 0]);

        renderer.context = createRecordingGl([]);
        renderer.updateSize({width: 400, height: 200, devicePixelRatio: 1});
        renderer.measureNames = texts => texts.map(text => 7 * text.length);

        renderer.setScene({births, edges, names: {texts: ['a', 'b', 'c', 'd']}, positions, windowId: 'window-1'});
        renderer.setTime({time: 15});

        expect(renderer.getStats().born, 'nodes 0 and 1 are born by time 15').toBe(2);
        expect(renderer.getStats().time.shown).toBe(15);

        const look = () => {
            renderer.camera = {...renderer.camera, dist: renderer.fittedDistance * 0.5, pitch: 0, target: [0.5, 0, 0], touched: true, yaw: 0};
            renderer.nearStyle = {...renderer.nearStyle, candidates: 10};
            return renderer.frameLabels().names.map(name => name.node)
        };

        expect(look().sort(), 'only born nodes are named').toEqual([0, 1]);

        const M = renderer.matrix(false);
        for (const node of [0, 1, 2, 3]) {
            const point  = GraphScene.project(M, positions[node * 3], positions[node * 3 + 1], positions[node * 3 + 2], 400, 200),
                  picked = renderer.pick({x: point[0], y: point[1]});

            if (node < 2) {
                expect(picked, `node ${node} is born`).toBe(node)
            } else {
                expect(picked, `node ${node} is not born yet`).not.toBe(node)
            }
        }

        // a leg appears with the later of its two ends, as the bead sampling repeats
        expect([...GraphScene.sampleLegBirths({beadsPerLeg: 2, births: Float32Array.from(births), paths: [Uint32Array.from([0, 1, 2, 3])]})])
            .toEqual([10, 10,  20, 20,  30, 30]);

        // the shader's edge rule: `vAlive` is interpolated from both ends and a fragment below 1 discards, so one
        // unborn end drops the whole line
        const calls = [], recording = createRecordingGl(calls), shaderRenderer = Neo.create(GraphScene);

        try {
            shaderRenderer.context = recording;
            shaderRenderer.initGl();

            const vertex = calls.find(([name, id, source]) => name === 'shaderSource' && source.includes('aBirth'))?.[2] ?? '';

            expect(vertex).toContain('aBirth <= uTime ? 1.0 : 0.0');
            expect(calls.some(([name, , source]) => name === 'shaderSource' && source.includes('vAlive < 1.0') && source.includes('discard')))
                .toBe(true)
        } finally {
            clearTimeout(shaderRenderer.animationId);
            shaderRenderer.destroy()
        }
    });

    test('winding through a scene of 100,000 nodes uploads nothing: the recording context sees no bufferData call, only the time uniform', () => {
        const
            calls  = [],
            count  = 100000,
            births = new Float32Array(count);

        for (let i = 0; i < count; i++) {
            births[i] = i
        }

        renderer.context = createRecordingGl(calls);
        renderer.initGl();
        renderer.updateSize({width: 400, height: 200, devicePixelRatio: 1});
        renderer.setScene({births, edges: [0, count - 1], positions: new Float32Array(count * 3), windowId: 'window-1'});

        const uploads = calls.filter(([name]) => name === 'bufferData').length;

        expect(uploads, 'the scene uploads its buffers once').toBeGreaterThan(0);
        expect(renderer.surfaces.nodes.births, 'the nodes carry their births on the GPU').toBeTruthy();

        calls.length = 0;

        for (let step = 0; step <= 20; step++) {
            renderer.setTime({time: count * step / 20});
            clearTimeout(renderer.animationId);
            renderer.animationId = null;
            renderer.isPaused = false;
            renderer.render();
            renderer.isPaused = true;
            clearTimeout(renderer.animationId);
            renderer.animationId = null
        }

        expect(calls.filter(([name]) => name === 'bufferData'), 'no upload while the moment moves').toEqual([]);
        expect(calls.filter(([name]) => name === 'bufferSubData'), 'no partial upload either').toEqual([]);
        expect(calls.filter(([name, uniform]) => name === 'uniform1f' && uniform === 'uTime').length, 'the moment rides one uniform')
            .toBeGreaterThanOrEqual(21);
        expect(renderer.getStats().born).toBe(count)
    });

    test('after an eased change lands, no frame is drawn for a second; an eased change moves through the frame loop', () => {
        const calls = [];

        renderer.context = createRecordingGl(calls);
        renderer.initGl();
        renderer.updateSize({width: 400, height: 200, devicePixelRatio: 1});
        renderer.setScene({births: [0, 100, 200], positions: new Float32Array(9), windowId: 'window-1'});

        const
            scheduled    = [],
            requestFrame = renderer.requestFrame.bind(renderer);

        renderer.requestFrame = () => {scheduled.push(1); requestFrame()};
        renderer.isPaused = false;

        renderer.setTime({time: 0});
        renderer.setTime({duration: 100, time: 200});

        expect(renderer.timePlan, 'the plan starts before the first frame').not.toBeNull();

        let now = 1000;

        performance.now = () => now;
        try {
            scheduled.length = 0;
            clearTimeout(renderer.animationId);
            renderer.animationId = null;
            renderer.render();

            expect(renderer.timePlan, 'still easing at the start').not.toBeNull();
            expect(renderer.getShownTime()).toBe(0);
            expect(scheduled.length, 'the easing owns the next frame').toBe(1);

            now += 50;
            clearTimeout(renderer.animationId);
            renderer.animationId = null;
            renderer.render();

            expect(renderer.getShownTime(), 'halfway along').toBeCloseTo(100, 6);
            expect(scheduled.length, 'the half-way frame owns the next one').toBe(2);

            now += 100;
            clearTimeout(renderer.animationId);
            renderer.animationId = null;
            renderer.render();

            expect(renderer.timePlan, 'the last step lands and ends the plan').toBeNull();
            expect(renderer.getShownTime()).toBe(200);
            expect(renderer.animationId, 'no frame is owed after it lands').toBeNull();
            expect(scheduled.length, 'the landing frame asked for no successor').toBe(2);

            const frames = renderer.frames;

            now += 1000;
            expect(renderer.animationId, 'a second passes with nothing scheduled').toBeNull();
            expect(renderer.frames, 'and no frame drawn').toBe(frames)
        } finally {
            delete performance.now
        }

        expect(renderer.whenDrawn, 'whenDrawn answers at once now that nothing eases').toBeDefined()
    });

    test('with prefers-reduced-motion an eased change jumps, and setTime(null) shows the whole scene', () => {
        const previous = Neo.config.prefersReducedMotion;

        renderer.context = createRecordingGl([]);
        renderer.initGl();
        renderer.setScene({births: [0, 100, 200], positions: new Float32Array(9), windowId: 'window-1'});

        try {
            Neo.config.prefersReducedMotion = true;

            renderer.setTime({duration: 500, time: 150});

            expect(renderer.timePlan, 'the motion preference jumps instead of easing').toBeNull();
            expect(renderer.time).toBe(150);
            expect(renderer.getStats().born).toBe(2)
        } finally {
            Neo.config.prefersReducedMotion = previous
        }

        renderer.setTime({time: 50});
        expect(renderer.getStats().born).toBe(1);

        renderer.setTime(null);
        expect(renderer.time).toBeNull();
        expect(renderer.getRelativeTime(), 'null shows every node').toBeNull();
        expect(renderer.getStats().born, 'every node is born when the moment is null').toBe(3);

        renderer.setScene({births: [0, 100, 200], positions: new Float32Array(9), windowId: 'window-1'});
        renderer.setTime({time: 0});
        renderer.clearGraph();
        expect(renderer.time, 'clearGraph drops the shown moment').toBeNull();
        expect(renderer.timePlan).toBeNull()
    });
});
