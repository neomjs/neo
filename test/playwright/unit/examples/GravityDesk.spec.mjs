import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'GravityDeskTest'}});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import BodyStore      from '../../../../examples/worker/gravityDesk/Store.mjs';
import DeskRenderer   from '../../../../examples/worker/gravityDesk/canvas/DeskRenderer.mjs';
import DeskWorld      from '../../../../examples/worker/gravityDesk/canvas/DeskWorld.mjs';
import EphemerisGrid  from '../../../../examples/worker/gravityDesk/EphemerisGrid.mjs';
import FrameClock     from '../../../../examples/worker/FrameClock.mjs';
import FrameMeter     from '../../../../examples/worker/gravityDesk/canvas/FrameMeter.mjs';
import PhysicsEngine  from '../../../../examples/worker/gravityDesk/canvas/PhysicsEngine.mjs';
import SceneCodec     from '../../../../examples/worker/gravityDesk/SceneCodec.mjs';
import SpaceChart     from '../../../../examples/worker/gravityDesk/canvas/SpaceChart.mjs';
import Spacetime      from '../../../../examples/worker/gravityDesk/canvas/Spacetime.mjs';
import SpaceRenderer  from '../../../../examples/worker/gravityDesk/canvas/SpaceRenderer.mjs';
import SpaceSurface   from '../../../../examples/worker/gravityDesk/canvas/SpaceSurface.mjs';

/**
 * @summary Independent kinetic + Plummer potential energy in the example's units.
 * @param {Object[]} bodies
 * @returns {Number}
 */
function energy(bodies) {
    let total = 0;

    for (let [i, a] of bodies.entries()) {
        total += a.mass * (a.vx ** 2 + a.vy ** 2) / 2;

        for (let b of bodies.slice(i + 1)) {
            total -= 1000 * a.mass * b.mass / Math.hypot(a.x - b.x, a.y - b.y, 12)
        }
    }

    return total
}

/**
 * @summary A 2D context that records every call and property write.
 * @param {Array[]} calls Receives `[method, ...args]` and `['set', property, value]`
 * @returns {Object}
 */
function recordingContext(calls) {
    return new Proxy({canvas: {height: 500, width: 1000}}, {
        get: (target, key) => key in target ? target[key] : key === 'createRadialGradient' ? () => ({addColorStop() {}}) : (...args) => calls.push([key, ...args]),
        set: (target, key, value) => calls.push(['set', key, value]) > 0
    })
}

/**
 * @summary A WebGL2 stand-in that records shader inputs, buffer allocations and uniform uploads.
 * @param {Array[]} calls Receives `[method, location, ...values]`
 * @returns {Object}
 */
function recordingGl(calls) {
    return new Proxy({canvas: Object.assign(new EventTarget(), {height: 500, width: 1000})}, {
        get: (target, key) => key in target ? target[key]
            : key === 'getProgramParameter' ? () => true
            : key === 'getUniformLocation' ? (program, name) => name
            : String(key).startsWith('uniform') || key === 'shaderSource' || key === 'bufferData' ? (...args) => calls.push([key, ...args])
            : () => ({})
    })
}

/**
 * @summary A canvas that dispatches context events, and a WebGL2 stand-in behind it whose programs link when `links`
 * says so. `calls` records each deleted program and buffer and each loss the context takes.
 * @param {Object}  [options={}]
 * @param {Boolean} [options.links=true] Answers every `LINK_STATUS` query
 * @returns {{calls: String[], canvas: EventTarget, gl: Object}}
 */
function glCanvas({links = true} = {}) {
    let calls  = [],
        canvas = new EventTarget(),
        gl     = new Proxy({canvas}, {
            get: (target, key) => key in target ? target[key]
                : key === 'getProgramParameter' ? () => links
                : key === 'getUniformLocation' ? (program, name) => name
                : key === 'getAttachedShaders' ? () => []
                : key === 'getExtension' ? name => name === 'WEBGL_lose_context' ? {loseContext: () => calls.push('loseContext')} : null
                : key === 'deleteBuffer' || key === 'deleteProgram' ? () => calls.push(key)
                : () => ({})
        });

    canvas.getContext = () => gl;

    return {calls, canvas, gl}
}

test.describe('Gravity Desk scene description', () => {
    let calls2d, chart, engine, glCalls, scene, sky;

    test.beforeEach(() => {
        calls2d = [];
        glCalls = [];
        engine  = Neo.create(PhysicsEngine);
        chart   = Neo.create(SpaceChart, {context: recordingContext(calls2d)});
        sky     = Neo.create(Spacetime, {gl: recordingGl(glCalls)});
        engine.reset('bridge');

        scene = {
            bodies   : engine.bodies, camera: null, colors: SpaceSurface.colors.dark, geometry: SpaceSurface.geometry,
            grid     : false, lens: 0, light: false, particles: null, pixel: 1, selectedId: null, target: null,
            warmStart: 0
        }
    });

    test.afterEach(() => {
        chart.destroy();
        sky.destroy();
        engine.destroy()
    });

    test('the 2D chart and the WebGL sky size a body from one geometry', () => {
        let geometry = {...SpaceSurface.geometry, planetBase: 30, radiusExponent: .5, starBase: 20};

        sky.draw({...scene, geometry});
        chart.draw({...scene, geometry});

        expect(glCalls.find(([name, location]) => name === 'uniform4f' && location === 'shape').slice(2)).toEqual([30, 20, 12, .5]);

        for (let {mass, x, y} of engine.bodies) {
            expect(calls2d).toContainEqual(['arc', x, y, 20 + mass ** .5, 0, 2 * Math.PI])
        }
    });

    test('a black hole has the same horizon on the chart and in the shader field', () => {
        engine.reset('binary');
        let [hole] = engine.bodies,
            radius = engine.constructor.horizonRadius(hole.mass);

        chart.draw({...scene, bodies: engine.bodies});
        sky.draw({...scene, bodies: engine.bodies});
        expect(calls2d).toContainEqual(['arc', hole.x, hole.y, radius, 0, 2 * Math.PI]);
        expect(sky.field[3]).toBeCloseTo(radius)
    });

    test('both renderers take each theme palette from SpaceSurface.colors, uploading it once per change', () => {
        for (let theme of ['light', 'dark']) {
            let colors = SpaceSurface.colors[theme],
                skyRgb = () => glCalls.filter(([name, location]) => name === 'uniform3fv' && location === 'skyColor');

            sky.draw({...scene, colors});
            sky.draw({...scene, colors});
            chart.draw({...scene, colors});

            expect(skyRgb()).toHaveLength(1);
            expect(skyRgb()[0][2]).toEqual(sky.rgb(colors.sky));
            expect(calls2d).toContainEqual(['set', 'fillStyle', colors.sky]);
            glCalls.length = 0
        }
    })
});

test.describe('Gravity Desk engine limits', () => {
    class SmallEngine extends PhysicsEngine {
        static capacity      = 2
        static particleCount = 8
        static trailLength   = 3

        static config = {className: 'Test.Unit.GravityDesk.SmallEngine'}
    }

    let Engine   = Neo.setupClass(SmallEngine),
        Renderer = Neo.setupClass(class extends SpaceRenderer.constructor {
            static config = {className: 'Test.Unit.GravityDesk.SmallRenderer', singleton: false, engineClass: Engine}
        }),
        engine, renderer;

    test.beforeEach(() => {
        renderer = Neo.create(Renderer);
        engine = renderer.engine
    });

    test.afterEach(() => {
        renderer.destroy()
    });

    test('a subclass limits body admission, launch previews, telemetry and the two disks', () => {
        renderer.reset({preset: 'bridge'});
        renderer.updateSize({width: 500, height: 500});

        expect(renderer.getStatus()).toMatchObject({capacity: 2, count: 2, particles: 8});
        renderer.updateLaunch({phase: 'start', x: 100, y: 200});
        expect(renderer.aim).toBeNull();
        expect(engine.addBody(engine.bodies[0])).toBeNull();
        expect(engine.particles).toHaveLength(8 * 4);

        for (let i = 0; i < 8; i++) {
            let host = engine.bodies[i < 4 ? 0 : 1];

            expect(Math.hypot(engine.particles[4 * i] - host.x, engine.particles[4 * i + 1] - host.y)).toBeLessThan(210)
        }

        engine.reset();
        expect(engine.bodies).toHaveLength(2)
    });

    test('the readout counts the tracers each renderer actually draws', () => {
        let calls = [],
            cpu   = Neo.create(Renderer, {contextType: '2d'});

        try {
            cpu.context = recordingContext(calls);
            cpu.onGraphMounted();
            cpu.reset({preset: 'bridge'});
            cpu.chart.drawParticles({particles: cpu.engine.particles, colors: SpaceSurface.colors.dark, pixel: 1, warmStart: 4});
            expect(calls.filter(([name]) => name === 'fillRect')).toHaveLength(1);
            expect(cpu.getStatus()).toMatchObject({particles: 8, visibleParticles: 1});

            renderer.context = recordingGl([]);
            renderer.onGraphMounted();
            renderer.reset({preset: 'bridge'});
            expect(renderer.getStatus()).toMatchObject({particles: 8, visibleParticles: 8})
        } finally {
            cpu.destroy()
        }
    });

    test('a short history wraps in order and both drawing paths use the subclass limits', () => {
        let body = engine.addBody({type: 'planet', mass: 1, x: 0, y: 0, vx: 600, vy: 0}),
            cpu  = Neo.create(SpaceSurface, {engine, contextType: '2d'}),
            gpu  = renderer,
            gl   = [],
            draw = [];

        try {
            engine.advance(4 / 60);
            expect(body.samples).toBe(3);
            expect([...body.trail]).toEqual([40, 0, 20, 0, 30, 0]);

            cpu.context = recordingContext(draw);
            gpu.context = recordingGl(gl);
            cpu.onGraphMounted();
            gpu.onGraphMounted();
            cpu.draw();
            gpu.draw();
            expect(cpu.chart.path[0]).toBe(20);
            expect(gpu.sky.path[0]).toBe(20);
            expect(gpu.sky.field).toHaveLength(2 * 4);
            expect(cpu.chart.path).toHaveLength((3 * 8 + 2) * 3);
            expect(gpu.sky.path).toHaveLength(cpu.chart.path.length);
            expect(gpu.sky.vertices).toHaveLength(gpu.sky.path.length * 2);
            expect(gl.filter(([key]) => key === 'bufferData').map(call => call[2])).toEqual([8 * 4 * 4, gpu.sky.vertices.byteLength]);

            let shaders = gl.filter(([key]) => key === 'shaderSource');

            expect(shaders).toHaveLength(2);
            for (let [, , source] of shaders) {
                expect(source).toContain('uniform vec4 bodies[2]')
            }

            gpu.context.canvas.dispatchEvent(new Event('webglcontextlost', {cancelable: true}));
            gpu.context.canvas.dispatchEvent(new Event('webglcontextrestored'));
            expect(gpu.sky.field).toHaveLength(2 * 4)
        } finally {
            cpu.destroy()
        }
    })
});

test.describe('Gravity Desk orbital dynamics', () => {
    let engine;

    test.beforeEach(() => {
        engine = Neo.create(PhysicsEngine)
    });

    test.afterEach(() => {
        engine.destroy()
    });

    test('the worker counter uses device resolution and keeps its text in CSS pixels', () => {
        let {canvasSize, context} = FrameMeter,
            canvas                = {},
            draw                  = {canvas, clearRect() {}, fillText() {}, setTransform(...args) {this.transform = args}};

        try {
            FrameMeter.context = draw;
            FrameMeter.updateSize({width: 180, height: 26, devicePixelRatio: 2});
            expect(canvas).toEqual({width: 360, height: 52});
            expect(draw.transform).toEqual([2, 0, 0, 2, 0, 0]);
            expect(draw.font).toMatch(/^13px /);
            FrameMeter.updateSize({width: 160, height: 26, devicePixelRatio: 1});
            expect(canvas).toEqual({width: 160, height: 26});
            expect(draw.transform).toEqual([1, 0, 0, 1, 0, 0])
        } finally {
            FrameMeter.set({canvasSize, context})
        }
    });

    test('freeze proof excludes delayed dispatch, late frames and a missing overlap', () => {
        FrameMeter.beginFreeze();
        FrameMeter.recording.push(
            {start: 800, end: 900, steps: 4},
            {start: 999, end: 1001, steps: 4},
            {start: 1050, end: 1053, steps: 5},
            {start: 1090, end: 1093, steps: 3},
            {start: 3999, end: 4001, steps: 4}
        );

        expect(FrameMeter.finishFreeze({start: 1000, end: 4000})).toEqual({frames: 2, steps: 8, overlapMs: 3000, maxStepGapMs: 2907});
        expect(FrameMeter.recording).toBeNull();
        FrameMeter.beginFreeze();
        FrameMeter.recording.push({start: 1, end: 2, steps: 6});
        expect(FrameMeter.finishFreeze({start: 5000, end: 4000})).toEqual({frames: 0, steps: 0, overlapMs: 0, maxStepGapMs: 0})
    });

    test('freeze proof distinguishes steady low-rate progress from draws with stalled physics', () => {
        let measure = moving => {
            FrameMeter.beginFreeze();
            for (let end = 250; end <= 3000; end += 250) {
                FrameMeter.recording.push({start: end - 10, end, steps: moving(end) ? 24 : 0})
            }
            return FrameMeter.finishFreeze({start: 0, end: 3000})
        };

        expect(measure(() => true)).toMatchObject({frames: 12, steps: 288, maxStepGapMs: 250});
        expect(measure(end => end <= 500 || end >= 2500).maxStepGapMs).toBe(2000);
        expect(measure(end => end >= 2250).maxStepGapMs).toBe(2250);
        expect(measure(() => false).maxStepGapMs).toBe(3000)
    });

    test('the sound follows the strongest softened tide and the speed of that pair', () => {
        let star = engine.addBody({type: 'star', mass: 500, x: 0, y: 0, vx: 1, vy: 2});

        expect(engine.snapshot().signal).toMatchObject({speed: 0, tide: 0});
        let probe = engine.addBody({type: 'planet', mass: 1, x: 100, y: 0, vx: -2, vy: 6});

        engine.addBody({type: 'planet', mass: 2, x: -1000, y: -2000, vx: 999, vy: 999});
        let far = engine.snapshot().signal;

        expect(far.speed).toBe(5);
        expect(far.tide).toBeCloseTo(2 * 1000 * star.mass / (100 ** 2 + 144) ** 1.5);
        probe.x = 35;
        expect(engine.snapshot().signal.tide).toBeGreaterThan(far.tide);
        probe.x = 0;
        expect(Number.isFinite(engine.snapshot().signal.tide)).toBe(true)
    });

    test('the slingshot produces one audible closest approach with stable body identities', () => {
        engine.reset('assist');
        let pass   = [],
            before = engine.snapshot().signal;

        expect(before.preset).toBe('assist');
        expect(before.bodies[1]).toMatchObject({type: 'planet', x: -410, y: 75, closing: true, near: before.bodies[0].id});

        for (let i = 0; i < 50; i++) {
            engine.advance(.1);
            let after = engine.snapshot().signal,
                probe = after.bodies[1];

            expect(probe.id).toBe(before.bodies[1].id);
            if (before.bodies[1].closing && !probe.closing) {
                pass.push(probe)
            }

            before = after
        }

        expect(pass).toHaveLength(1);
        expect(pass[0].tide).toBeGreaterThan(1);
        expect(before.bodies[1].x).toBeGreaterThan(0)
    });

    test('an eccentric binary retains energy and momentum over hundreds of orbits', () => {
        engine.addBody({type: 'star', mass: 2000, x: -60, y: 0, vx: 0, vy: -72});
        engine.addBody({type: 'star', mass: 2000, x:  60, y: 0, vx: 0, vy:  72});

        let initial = energy(engine.bodies),
            worst   = 0;

        for (let i = 0; i < 3600; i++) {
            engine.advance(0.25);
            worst = Math.max(worst, Math.abs(energy(engine.bodies) / initial - 1))
        }

        let [a, b] = engine.bodies;

        expect(worst).toBeLessThan(0.0001);
        expect(a.vx + b.vx).toBeCloseTo(0, 9);
        expect(a.vy + b.vy).toBeCloseTo(0, 9);
        expect(Math.abs(a.y)).toBeGreaterThan(1)
    });

    test('the opening orbits stay bound and repeat across frame rates and trail wraparound', () => {
        engine.reset();
        let initial = energy(engine.bodies),
            count   = engine.bodies.length,
            trail   = engine.bodies[1].trail,
            start   = trail.slice();

        for (let i = 0; i < 3600; i++) {
            engine.advance(1 / 30)
        }

        expect(engine.bodies).toHaveLength(count);
        expect(Math.abs(energy(engine.bodies) / initial - 1)).toBeLessThan(0.0001);
        expect(engine.bodies[1].trail).toBe(trail);
        expect(trail).not.toEqual(start);

        let result = engine.bodies.map(({x, y}) => [x, y]);

        engine.reset();
        for (let i = 0; i < 7200; i++) {
            engine.advance(1 / 60)
        }
        expect(engine.bodies.map(({x, y}) => [x, y])).toEqual(result)
    });

    test('a fast body leaves a sample each 60 Hz frame with six seconds of bounded history', () => {
        let body = engine.addBody({type: 'planet', mass: 1, x: 0, y: 0, vx: 600, vy: 0});

        engine.advance(1 / 60);
        expect(body.samples).toBe(1);
        expect(body.trail[0]).toBeCloseTo(10);
        engine.advance(6);
        expect(body.samples).toBe(360);
        expect(body.trail[body.cursor]).toBeCloseTo(20)
    });

    test('a paused drag produces a continuous rounded ribbon across the history wrap', () => {
        let trail = new Float32Array([80, 0, 80, 80, 0, 0, 80, 0]),
            body  = {cursor: 4, samples: 4, type: 'planet', x: 80, y: 100, trail},
            start = trail.slice(),
            strip;

        let renderer = {
            engineClass: engine.constructor,
            gl         : {
                bufferSubData(target, offset, data, from, length) {
                    strip = data.slice(from, from + length)
                },
                drawArrays() {},
                uniform3fv() {}
            },
            inks    : {planet: [0, 0, 0], star: [0, 0, 0]},
            path    : new Float32Array(512),
            uniforms: {},
            vertices: new Float32Array(1024)
        };

        Spacetime.prototype.drawTrail.call(renderer, body, {light: false, pixel: 1});
        expect(trail).toEqual(start);
        expect(strip.length / 6).toBeGreaterThan(body.samples);
        expect(strip.every(Number.isFinite)).toBe(true);

        let rounded = false;

        for (let i = 0; i < strip.length; i += 6) {
            let x = (strip[i] + strip[i + 3]) / 2,
                y = (strip[i + 1] + strip[i + 4]) / 2;

            expect(Math.hypot(strip[i] - strip[i + 3], strip[i + 1] - strip[i + 4])).toBeGreaterThan(0);
            expect(x).toBeGreaterThanOrEqual(0);
            expect(x).toBeLessThanOrEqual(80);
            expect(y).toBeGreaterThanOrEqual(0);
            expect(y).toBeLessThanOrEqual(100);
            rounded ||= x > 40 && x < 80 && y > 0 && y < 40
        }

        expect(rounded).toBe(true);
        expect((strip.at(-5) + strip.at(-2)) / 2).toBe(100);

        // Retracing the same line must preserve the turn and the width on both passes.
        body.trail.set([80, 0, 0, 0, 0, 0, 80, 0]);
        body.x = body.y = 0;
        Spacetime.prototype.drawTrail.call(renderer, body, {light: false, pixel: 1});
        expect(strip.some((value, i) => i % 6 === 0 && value === 80)).toBe(true);

        for (let i = 0; i < strip.length; i += 6) {
            expect(strip[i + 1]).toBeGreaterThan(strip[i + 4])
        }

        body.trail.fill(0);
        strip = null;
        Spacetime.prototype.drawTrail.call(renderer, body, {light: false, pixel: 1});
        expect(strip).toBeNull()
    });

    test('coincident bodies merge without a singularity and carry their combined momentum', () => {
        engine.addBody({type: 'planet', mass: 2, x: 1, y: 5, vx: 20, vy: -8});
        engine.addBody({type: 'star', mass: 6, x: 1, y: 5, vx: 4, vy: 4});
        engine.advance(0.25);

        expect(engine.bodies).toHaveLength(1);
        expect(engine.bodies[0]).toMatchObject({type: 'star', mass: 8, vx: 8, vy: 1});
        expect(engine.bodies[0].x).toBeCloseTo(3);
        expect(engine.bodies[0].y).toBeCloseTo(5.25)
    });

    test('the three stars retrace the figure eight with bounded energy error', () => {
        engine.reset('eight');
        let initial = engine.bodies.map(({x, y}) => [x, y]),
            worst   = 0;

        expect(initial).toHaveLength(3);
        expect(initial[0][0]).toBeCloseTo(310.4013952, 6);
        expect(engine.bodies[2].vx).toBeCloseTo(-149.1851792, 5);

        for (let i = 0; i < 240; i++) {
            engine.advance(6.32591398 * 2 / 24);
            worst = Math.max(worst, Math.abs(engine.snapshot().drift))
        }

        expect(worst).toBeLessThan(0.01);
        expect(engine.bodies).toHaveLength(3);
        for (let [i, body] of engine.bodies.entries()) {
            expect(Math.hypot(body.x - initial[i][0], body.y - initial[i][1])).toBeLessThan(2)
        }
    });

    test('reset can restore the current body list before clearing its trails and energy reference', () => {
        engine.reset('bridge');
        engine.advance(.25);
        let positions = engine.bodies.map(({name, x, y}) => ({name, x, y}));

        engine.reset('bridge', engine.bodies);
        expect(engine.bodies.map(({name, x, y}) => ({name, x, y}))).toEqual(positions);
        expect(engine.bodies.every(body => body.samples === 0)).toBe(true);
        expect(engine.energy0).toBeNull()
    });

    test('snapshot is a pure read before and after establishing a baseline', () => {
        engine.reset('assist');
        let first = engine.snapshot();

        expect(engine.energy0).toBeNull();
        expect(engine.snapshot()).toEqual(first);
        engine.advance(.2);
        expect(engine.energy0).toBe(first.total);
        expect(engine.snapshot()).toEqual(engine.snapshot());
        expect(engine.energy0).toBe(first.total);

        let probe = engine.bodies[1];

        engine.editBody({id: probe.id, mass: probe.mass});
        expect(engine.energy0).toBe(first.total);
        engine.editBody({id: probe.id, mass: 10});
        expect(engine.energy0).toBeNull();
        let edited = engine.snapshot();

        expect(edited.drift).toBe(0);
        expect(engine.energy0).toBeNull();
        engine.advance(.01);
        expect(engine.energy0).toBe(edited.total);
        engine.editBody({id: probe.id, remove: true});
        expect(engine.energy0).toBeNull()
    });

    test('the measured drift agrees with independent energy and resets when a body is added', () => {
        engine.reset('bridge');
        let initial = energy(engine.bodies);

        engine.advance(4);
        let current = energy(engine.bodies),
            {drift} = engine.snapshot();

        expect(Math.abs(drift)).toBeGreaterThan(0);
        expect(drift).toBeCloseTo(100 * (current - initial) / Math.abs(initial), 9);
        engine.addBody({type: 'planet', mass: 15, x: 300, y: 0, vx: 0, vy: 1});
        expect(engine.snapshot().drift).toBe(0)
    });

    test('a tracer follows all sources, including a newly launched mass', () => {
        engine.reset('bridge');
        engine.addBody({type: 'planet', mass: 50, x: 0, y: 16, vx: 0, vy: 0});
        engine.particles.fill(0, 0, 4);
        engine.advanceParticles(.01);

        // The two galaxies cancel at the origin. The third body's softened distance is 20.
        expect(engine.particles[2]).toBeCloseTo(0, 6);
        expect(engine.particles[3]).toBeCloseTo(1, 6)
    });

    test('two disks evolve in place without back reaction on the galaxies', () => {
        engine.reset('bridge');
        let points  = engine.particles,
            control = Neo.create(PhysicsEngine);

        try {
            expect(points).toHaveLength(10000 * 4);
            let before = points.slice();

            for (let body of engine.bodies) {
                control.addBody(body)
            }

            expect(points[0]).toBeLessThan(0);
            expect(points[20000]).toBeGreaterThan(0);
            engine.advance(3);
            control.advance(3);
            expect(engine.particles).toBe(points);
            expect(points.every(Number.isFinite)).toBe(true);
            expect(points[0]).not.toBe(before[0]);
            expect(points[20000]).not.toBe(before[20000]);
            expect(engine.bodies.map(b => [b.x, b.y, b.vx, b.vy])).toEqual(control.bodies.map(b => [b.x, b.y, b.vx, b.vy]));
            engine.reset('bridge');
            expect(engine.particles).toEqual(before)
        } finally {
            control.destroy()
        }
    });

    test('the binary merges, keeps its tracers and starts a new energy reference', () => {
        engine.reset('binary');
        expect(engine.bodies).toHaveLength(2);
        expect(engine.particles).toHaveLength(40000);
        engine.advance(10);
        expect(engine.bodies).toHaveLength(1);
        expect(engine.particles.every(Number.isFinite)).toBe(true);
        expect(engine.snapshot().drift).toBe(0)
    });

    test('the probe gains speed during the assist and exits the encounter', () => {
        engine.reset('assist');
        let probe = engine.bodies.find(body => body.name === 'Probe'),
            speed = Math.hypot(probe.vx, probe.vy);

        engine.advance(5);
        expect(engine.bodies).toContain(probe);
        expect(Math.hypot(probe.vx, probe.vy)).toBeGreaterThan(speed * 1.1);
        expect(Math.hypot(probe.x, probe.y)).toBeGreaterThan(300)
    });

    test('body telemetry splits pair energy once and edits start a new reference', () => {
        let a        = engine.addBody({type: 'star', mass: 10, x: 0, y: 0, vx: 0, vy: 0}),
            b        = engine.addBody({type: 'planet', mass: 2, x: 16, y: 0, vx: 3, vy: 4}),
            snapshot = engine.snapshot();

        expect(snapshot.rows[1]).toMatchObject({id: b.id, mass: 2, distance: 16, speed: 5, kinetic: 25, potential: -500});
        expect(snapshot.total).toBe(-975);
        expect(snapshot.rows[1].eccentricity).toBeCloseTo(0.978798, 4);
        engine.advance(0.01);
        engine.editBody({id: b.id, mass: 30});
        expect(engine.snapshot().drift).toBe(0);
        expect(b.mass).toBe(30);
        engine.editBody({id: b.id, mass: -1});
        expect(b.mass).toBe(30);
        engine.editBody({id: a.id, remove: true});
        expect(engine.snapshot().rows.map(row => row.id)).toEqual([b.id]);
        engine.editBody({id: b.id, remove: true});
        expect(engine.bodies).toHaveLength(1)
    });

    test('ephemeris refreshes keep the selected record and remove retired identities', () => {
        let store = Neo.create(BodyStore);

        try {
            engine.reset('eight');
            store.syncBodies(engine.snapshot().rows);
            expect(store.count).toBe(3);

            let selected = store.getAt(1),
                speed    = selected.speed;

            engine.advance(.2);
            store.syncBodies(engine.snapshot().rows);
            expect(store.getAt(1)).toBe(selected);
            expect(selected.speed).not.toBe(speed);
            let id = selected.id;

            engine.editBody({id, remove: true});
            store.syncBodies(engine.snapshot().rows);
            expect(store.count).toBe(2);
            expect(store.get(id)).toBeFalsy()
        } finally {
            store.destroy()
        }
    });

    test('the surviving row after a merger has no eccentricity and no stale selection', () => {
        let grid = Neo.create(EphemerisGrid, {appName: 'GravityDeskTest', height: 150, width: 1100});

        try {
            engine.reset('binary');
            let selected = engine.bodies[1].id;

            grid.syncBodies(engine.snapshot().rows, selected);
            expect(grid.view.selectionModel.selectedRows).toHaveLength(1);
            engine.advance(10);
            grid.syncBodies(engine.snapshot().rows, selected);
            expect(grid.view.selectionModel.selectedRows).toHaveLength(0);
            expect(grid.store.getAt(0).eccentricity).toBeNull();
            // Grid rows deliver missing field values to renderers as an empty string.
            expect(grid.renderEnergy({value: ''})).toBe('—');
            expect(grid.renderEnergy({value: 0})).toBe('0.0000e+0');
            expect(grid.renderNumber({value: ''})).toBe('—');
            expect(grid.renderNumber({value: 0})).toBe('0')
        } finally {
            grid.destroy()
        }
    });

    test('loaded body names cannot collide with names from the next launch', () => {
        engine.reset('bridge', [{name: 'Body 2', type: 'planet', x: -90, y: 10, vx: 20, vy: 3, mass: 1}]);
        let body = engine.addBody({type: 'planet', x: 100, y: 0, vx: 0, vy: 1, mass: 1});

        expect(body.name).not.toBe('Body 2')
    });

    test('the field never accepts more bodies than the renderer can display', () => {
        for (let i = 0; i < PhysicsEngine.capacity; i++) {
            engine.addBody({type: 'planet', x: i * 30, y: 0, vx: 0, vy: 0, mass: 1})
        }

        expect(engine.addBody({type: 'star', x: -100, y: 0, vx: 1, vy: 0, mass: 5})).toBeNull();
        expect(engine.bodies).toHaveLength(PhysicsEngine.capacity);
        engine.reset();
        expect(engine.bodies.length).toBeLessThan(PhysicsEngine.capacity)
    })
});

test.describe('Gravity Desk links', () => {
    test('a moving custom body and edits survive a link without serializing trails or tracers', () => {
        SpaceRenderer.reset({preset: 'bridge'});
        SpaceRenderer.updateSize({width: 1000, height: 500});
        SpaceRenderer.configure({type: 'planet', mass: 7});
        SpaceRenderer.updateLaunch({phase: 'start', x: 600, y: 250, deltaX: 10, deltaY: 15});
        SpaceRenderer.updateLaunch({phase: 'end', deltaX: 70, deltaY: 20});
        SpaceRenderer.advanceFrame(100);
        SpaceRenderer.advanceFrame(200);

        let {engine} = SpaceRenderer,
            id       = engine.bodies[1].id;

        SpaceRenderer.editBody({id, mass: 3210});
        let hash = SpaceRenderer.share(),
            copy = SceneCodec.decode(hash);

        expect(hash.length).toBeLessThan(900);
        expect(copy.preset).toBe('bridge');
        expect(copy.bodies).toHaveLength(3);
        expect(copy.bodies[1].mass).toBe(3210);
        expect(copy.bodies[2]).toMatchObject({type: 'planet', mass: 7, vx: engine.bodies[2].vx, y: engine.bodies[2].y});
        SpaceRenderer.reset(copy);
        expect(SpaceRenderer.share()).toBe(hash);
        expect(SpaceRenderer.getStatus()).toMatchObject({count: 3, particles: 10000, drift: 0});
        SpaceRenderer.editBody({id, remove: true});
        expect(engine.bodies).toHaveLength(3);
        SpaceRenderer.clearGraph()
    });

    test('only known scenes and bounded finite body data are accepted', () => {
        let body = {type: 'star', name: 'Alpha', mass: 10, x: 3, y: 4, vx: 2, vy: 0};

        expect(SceneCodec.decode('#gravity=eight')).toEqual({preset: 'eight'});
        for (let hash of ['', '#gravity=', '#gravity=bad%code', '#other=bridge', '#gravity=constructor']) {
            expect(SceneCodec.decode(hash)).toBeNull()
        }
        for (let bodies of [[], Array(33).fill(body), ...[{mass: -2}, {name: '<test>'}, {x: null}, {vy: Infinity}, {type: 'other'}].map(patch => [{...body, ...patch}])]) {
            expect(SceneCodec.decode(SceneCodec.encode({preset: 'eight', bodies}))).toBeNull()
        }
    })
});

test.describe('Gravity Desk launcher', () => {
    test.beforeEach(() => {
        SpaceRenderer.configure({playing: true, speed: 1});
        SpaceRenderer.reset();
        SpaceRenderer.updateSize({height: 500, width: 1000})
    });

    test.afterEach(() => {
        SpaceRenderer.clearGraph()
    });

    test('time scale changes the step count and pause discards elapsed wall time', () => {
        let {engine} = SpaceRenderer,
            start    = engine.ticks;

        SpaceRenderer.configure({speed: 4});
        SpaceRenderer.advanceFrame(100);
        SpaceRenderer.advanceFrame(125);
        expect(engine.ticks - start).toBe(24);

        SpaceRenderer.configure({playing: false});
        SpaceRenderer.advanceFrame(175);
        expect(engine.ticks - start).toBe(24);

        SpaceRenderer.configure({playing: true, speed: 0.25});
        SpaceRenderer.advanceFrame(1000);
        SpaceRenderer.advanceFrame(1050);
        expect(engine.ticks - start).toBe(27)
    });

    test('fractional ticks accumulate and a long worker stall has bounded catch-up', () => {
        let {engine} = SpaceRenderer,
            start    = engine.ticks;

        SpaceRenderer.configure({speed: 0.25});
        for (let i = 0; i <= 100; i++) {
            SpaceRenderer.advanceFrame(i * 5)
        }

        expect(engine.ticks - start).toBe(30);
        SpaceRenderer.advanceFrame(60500);
        expect(engine.ticks - start).toBe(36)
    });

    test('portrait coordinates use the shorter side and reset cancels an active launch', () => {
        SpaceRenderer.updateSize({width: 400, height: 800, devicePixelRatio: 2});
        SpaceRenderer.updateLaunch({phase: 'start', x: 117, y: 461, deltaX: 17, deltaY: 11});
        expect(SpaceRenderer.aim).toMatchObject({x: -250, y: 125});

        SpaceRenderer.reset();
        expect(SpaceRenderer.aim).toBeNull()
    });

    for (let type of ['planet', 'star', 'blackHole']) {
        test(`placing a ${type} starts at rest until gravity acts`, () => {
            let {bodies} = SpaceRenderer.engine,
                count    = bodies.length;

            SpaceRenderer.configure({type, mass: 42, playing: false});
            SpaceRenderer.updateLaunch({phase: 'place', x: 600, y: 150});
            SpaceRenderer.advanceFrame(100);
            SpaceRenderer.advanceFrame(200);

            expect(bodies).toHaveLength(count + 1);
            expect(bodies.at(-1)).toMatchObject({type, mass: 42, x: 200, y: -200, vx: 0, vy: 0});
            expect(SpaceRenderer.aim).toBeNull();

            SpaceRenderer.configure({playing: true});
            SpaceRenderer.advanceFrame(300);
            SpaceRenderer.advanceFrame(400);
            expect(bodies.at(-1).vx).toBeLessThan(0);
            expect(bodies.at(-1).vy).toBeGreaterThan(0)
        });

        test(`preview then release one ${type} with the selected mass and velocity`, () => {
            let {bodies} = SpaceRenderer.engine,
                count    = bodies.length;

            SpaceRenderer.configure({type, mass: 42});
            SpaceRenderer.updateLaunch({phase: 'start', x: 612, y: 150, deltaX: 12, deltaY: 0});
            expect(SpaceRenderer.aim).toMatchObject({x: 200, y: -200, vx: 24, vy: 0});
            SpaceRenderer.updateLaunch({phase: 'move', x: 640, y: 130, deltaX: 40, deltaY: -20});

            expect(bodies).toHaveLength(count);
            expect(SpaceRenderer.aim).toMatchObject({x: 200, y: -200, vx: 80, vy: -40});

            SpaceRenderer.updateLaunch({phase: 'end', x: 650, y: 140, deltaX: 50, deltaY: -10});

            expect(SpaceRenderer.aim).toBeNull();
            expect(bodies).toHaveLength(count + 1);
            expect(bodies.at(-1)).toMatchObject({type, mass: 42, x: 200, y: -200, vx: 100, vy: -20})
        })
    }

    test('a tap at the pan threshold cannot also place a second body', () => {
        let {bodies} = SpaceRenderer.engine,
            count    = bodies.length;

        SpaceRenderer.updateLaunch({phase: 'start', x: 608, y: 150, deltaX: 8, deltaY: 0});
        SpaceRenderer.updateLaunch({phase: 'place', x: 608, y: 150});
        SpaceRenderer.updateLaunch({phase: 'end', x: 608, y: 150, deltaX: 8, deltaY: 0});

        expect(bodies).toHaveLength(count + 1);
        expect(bodies.at(-1)).toMatchObject({x: 200, y: -200, vx: 16, vy: 0})
    });

    test('cancelling a pan discards the preview and a later release cannot launch', () => {
        let {bodies} = SpaceRenderer.engine,
            count    = bodies.length;

        SpaceRenderer.updateLaunch({phase: 'start', x: 620, y: 150, deltaX: 20, deltaY: 0});
        expect(SpaceRenderer.aim).not.toBeNull();
        SpaceRenderer.updateLaunch({phase: 'cancel'});
        SpaceRenderer.updateLaunch({phase: 'end', x: 640, y: 130, deltaX: 40, deltaY: -20});

        expect(SpaceRenderer.aim).toBeNull();
        expect(bodies).toHaveLength(count)
    })
});

test.describe('Gravity Desk frame clock', () => {
    test('requests coalesce into one frame, and that frame may request the next', async () => {
        let frames = 0,
            clock  = Neo.create(FrameClock, {onFrame: () => ++frames < 2 && clock.request()});

        try {
            clock.request();
            clock.request();
            await new Promise(resolve => setTimeout(resolve, 100));
            expect(frames).toBe(2);
            expect(clock.animationId).toBeNull()
        } finally {
            clock.destroy()
        }
    });

    test('cancel and destroy drop the pending frame', async () => {
        let frames = 0,
            clock  = Neo.create(FrameClock, {onFrame: () => frames++});

        clock.request();
        clock.cancel();
        expect(clock.animationId).toBeNull();
        clock.request();
        clock.destroy();
        await new Promise(resolve => setTimeout(resolve, 50));
        expect(frames).toBe(0)
    })
});

test.describe('Gravity Desk redraw inputs', () => {
    let context, sky;

    test.beforeEach(() => {
        // A context and something to draw with make the renderer drawable, so a hook's request reaches the clock.
        ({context, sky} = SpaceRenderer);
        SpaceRenderer.set({canvasSize: {height: 500, width: 1000}, context: {canvas: {height: 500, width: 1000}}, sky: {draw() {}}})
    });

    test.afterEach(() => {
        SpaceRenderer.clock.cancel();
        SpaceRenderer.set({camera: null, canvasSize: null, context, grid: true, lens: 1, selectedId: null, sky})
    });

    test('each control reaches the next frame through its own hook, and an unchanged value draws nothing', () => {
        let {clock} = SpaceRenderer;

        for (let [name, value] of [['grid', false], ['lens', .5], ['selectedId', 7], ['camera', {pixel: 1, x: 0, y: 0}]]) {
            clock.cancel();
            SpaceRenderer.configure({[name]: value});
            expect(clock.animationId, name).not.toBeNull();

            clock.cancel();
            SpaceRenderer.configure({[name]: value});
            expect(clock.animationId, name).toBeNull()
        }

        clock.cancel();
        SpaceRenderer.configure({mass: 9, speed: 2, type: 'star'});
        expect(clock.animationId).toBeNull();
        SpaceRenderer.configure({mass: 2, speed: 1, type: 'planet'})
    });

    test('a theme switch repaints through afterSetTheme and updateResources', () => {
        let {clock} = SpaceRenderer;

        clock.cancel();
        SpaceRenderer.setTheme('dark');
        expect(clock.animationId).not.toBeNull();
        SpaceRenderer.setTheme('light')
    })
});

test.describe('Gravity Desk GL lifecycle', () => {
    let canvasWindowMap, classes = 0;

    /**
     * @summary A desk that takes its shared contexts from `canvases`, one per context it creates.
     * @param {Object[]} canvases `glCanvas()` results
     * @param {Class} [engineClass=DeskWorld] Simulation class used when the first surface joins
     * @returns {Neo.examples.worker.gravityDesk.canvas.DeskRenderer}
     */
    function createDesk(canvases, engineClass=DeskWorld) {
        class TestDesk extends DeskRenderer.constructor {
            static config = {
                className: `Test.Unit.GravityDesk.Desk${++classes}`,
                singleton: false
            }

            /** @summary Hands out the next prepared canvas. */
            createDeskCanvas() {
                return canvases.shift()?.canvas ?? null
            }
        }

        return Neo.create(Neo.setupClass(TestDesk), {engineClass})
    }

    test.beforeEach(() => {
        // An empty map: a desk window's surface waits for a canvas the spec never transfers
        canvasWindowMap = Neo.currentWorker.canvasWindowMap;
        Neo.currentWorker.canvasWindowMap = {}
    });

    test.afterEach(() => {
        Neo.currentWorker.canvasWindowMap = canvasWindowMap
    });

    test('a shared sky retains the desk subclass capacity when its context is restored', () => {
        let World = Neo.setupClass(class extends DeskWorld {
                static capacity = 2
                static config = {className: 'Test.Unit.GravityDesk.LimitedWorld'}
            }),
            shared = glCanvas(),
            desk   = createDesk([shared], World);

        try {
            desk.initGraph({canvasId: 'star', windowId: 'a'});
            expect(desk.sky.field).toHaveLength(8);
            shared.canvas.dispatchEvent(new Event('webglcontextlost', {cancelable: true}));
            shared.canvas.dispatchEvent(new Event('webglcontextrestored'));
            expect(desk.sky.field).toHaveLength(8)
        } finally {
            desk.destroy()
        }
    });

    test('a sky that fails to link deletes its program and releases the desk context, and the next window retries', () => {
        let failing = glCanvas({links: false}),
            working = glCanvas(),
            desk    = createDesk([failing, working]),
            errors  = [],
            log     = console.error;

        console.error = message => errors.push(message);

        try {
            desk.initGraph({canvasId: 'star', windowId: 'a'});
            expect([desk.sky, desk.deskCanvas]).toEqual([null, null]);
            expect(failing.calls).toEqual(['deleteBuffer', 'deleteBuffer', 'deleteProgram', 'loseContext']);
            expect(errors).toEqual(['Gravity Desk: the WebGL sky did not link']);

            desk.initGraph({canvasId: 'hole', windowId: 'b'});
            expect(desk.sky.gl).toBe(working.gl);
            expect(desk.deskCanvas).toBe(working.canvas);
            expect(working.calls).toEqual([])
        } finally {
            console.error = log;
            desk.destroy()
        }
    });

    test('a lost desk context leaves the windows on their 2D charts until it is restored with a new sky', () => {
        let shared = glCanvas(),
            desk   = createDesk([shared]),
            calls  = [],
            lost   = new Event('webglcontextlost', {cancelable: true}),
            sky, surface;

        try {
            desk.initGraph({canvasId: 'star', windowId: 'a'});
            ({sky} = desk);
            surface = desk.surfaces.get('star');
            surface.context = recordingContext(calls);
            surface.onGraphMounted();

            shared.canvas.dispatchEvent(lost);
            expect([lost.defaultPrevented, desk.sky, desk.deskCanvas, sky.isDestroyed]).toEqual([true, null, shared.canvas, true]);
            expect(surface.canRender).toBe(true);
            surface.draw();
            expect(calls.length, 'the 2D chart draws').toBeGreaterThan(0);

            desk.initGraph({canvasId: 'hole', windowId: 'b'});
            expect(desk.deskCanvas, 'a lost context is waited for, not replaced').toBe(shared.canvas);

            shared.canvas.dispatchEvent(new Event('webglcontextrestored'));
            expect(desk.sky).not.toBe(sky);
            expect(desk.sky.gl).toBe(shared.gl)
        } finally {
            desk.destroy()
        }
    });

    test('a lost WebGL surface stops drawing until its context is restored, and a destroyed one stops listening', () => {
        let own     = glCanvas(),
            surface = Neo.create(SpaceSurface, {contextType: 'webgl2'}),
            lost    = new Event('webglcontextlost', {cancelable: true}),
            late    = new Event('webglcontextlost', {cancelable: true}),
            sky;

        surface.context = own.gl;
        surface.onGraphMounted();
        ({sky} = surface);
        expect(surface.canRender).toBe(true);

        own.canvas.dispatchEvent(lost);
        expect([lost.defaultPrevented, surface.sky, sky.isDestroyed, surface.canRender]).toEqual([true, null, true, false]);

        own.canvas.dispatchEvent(new Event('webglcontextrestored'));
        expect(surface.sky.gl).toBe(own.gl);
        expect(surface.canRender).toBe(true);

        surface.destroy();
        own.canvas.dispatchEvent(late);
        expect(late.defaultPrevented).toBe(false)
    });

    test('closing one of two desk windows keeps the engine and the context, and closing the last releases both', () => {
        let shared = glCanvas(),
            desk   = createDesk([shared]);

        try {
            desk.initGraph({canvasId: 'star', windowId: 'a'});
            desk.initGraph({canvasId: 'hole', windowId: 'b'});

            let {engine, sky} = desk,
                [star, hole]  = desk.surfaces.values();

            desk.releaseSurface('star', star);
            expect(desk.engine).toBe(engine);
            expect(desk.sky).toBe(sky);
            expect([star.isDestroyed, Boolean(engine.isDestroyed), shared.calls]).toEqual([true, false, []]);

            desk.releaseSurface('hole', hole);
            expect([desk.engine, desk.sky, desk.deskCanvas]).toEqual([null, null, null]);
            expect([hole.isDestroyed, engine.isDestroyed, sky.isDestroyed]).toEqual([true, true, true]);
            expect(shared.calls).toEqual(['deleteBuffer', 'deleteBuffer', 'deleteProgram', 'loseContext'])
        } finally {
            desk.destroy()
        }
    });

    test('destroying the desk or the renderer releases what each created', () => {
        let shared   = glCanvas(),
            own      = glCanvas(),
            desk     = createDesk([shared]),
            late     = new Event('webglcontextlost', {cancelable: true}),
            Renderer = Neo.setupClass(class extends SpaceRenderer.constructor {
                static config = {
                    className: 'Test.Unit.GravityDesk.Renderer',
                    singleton: false
                }
            }),
            renderer = Neo.create(Renderer),
            surfaces, world;

        desk.initGraph({canvasId: 'star', windowId: 'a'});
        desk.initGraph({canvasId: 'hole', windowId: 'b'});
        surfaces = [...desk.surfaces.values()];
        world    = desk.engine;
        desk.destroy();
        expect([world.isDestroyed, ...surfaces.map(surface => surface.isDestroyed)]).toEqual([true, true, true]);
        expect(shared.calls.at(-1)).toBe('loseContext');

        renderer.context = own.gl;
        renderer.onGraphMounted();

        let {clock, engine, sky} = renderer;

        renderer.destroy();
        expect([clock.isDestroyed, engine.isDestroyed, sky.isDestroyed]).toEqual([true, true, true]);
        own.canvas.dispatchEvent(late);
        expect(late.defaultPrevented).toBe(false)
    })
});
