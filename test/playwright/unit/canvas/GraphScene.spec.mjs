/**
 * @file test/playwright/unit/canvas/GraphScene.spec.mjs
 * @summary Pins `Neo.canvas.GraphScene` without a GL context: the pure math it draws and picks with, the
 * scene checks, the level of detail of a clustered scene, the drawing buffer sized by the size message's
 * pixel ratio, and `Neo.app.SharedCanvas` putting that ratio into the message.
 */

import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'CanvasGraphSceneTest'}});

import {test, expect}       from '@playwright/test';
import Neo                  from '../../../../src/Neo.mjs';
import * as core            from '../../../../src/core/_export.mjs';
import InstanceManager      from '../../../../src/manager/Instance.mjs';
import GraphScene           from '../../../../src/canvas/GraphScene.mjs';
import RemoteMethodAccess   from '../../../../src/worker/mixin/RemoteMethodAccess.mjs';
import SharedCanvas         from '../../../../src/app/SharedCanvas.mjs';
import {createSeededRandom} from '../../../../src/util/Random.mjs';

const FOV = 0.9;

/**
 * The canvas worker's reply seam without a worker: the real mixin, with the replies counted.
 */
class ReplyWorker extends Neo.core.Base {
    static config = {
        className: 'Test.Unit.Canvas.GraphScene.ReplyWorker',
        mixins   : [RemoteMethodAccess]
    }
}

ReplyWorker = Neo.setupClass(ReplyWorker);

/**
 * A WebGL2 stand-in for the sizing path: a canvas with a size, and the viewport calls recorded.
 * @param {Number} [width=300]
 * @param {Number} [height=150]
 * @returns {Object}
 */
const createContext = (width = 300, height = 150) => {
    // `done` says how many of the fences the graphics card has reached
    const context = {canvas: {width, height}, deleted: [], done: Infinity, fences: 0, viewports: []};

    Object.assign(context, {
        TIMEOUT_EXPIRED: 'waits',
        clientWaitSync : fence => fence <= context.done ? 'reached' : 'waits',
        deleteSync     : fence => context.deleted.push(fence),
        fenceSync      : () => ++context.fences
    });

    context.viewport = (...args) => context.viewports.push(args);

    return context
};

test.describe('Neo.canvas.GraphScene — the math', () => {
    test('a pan carries a point on the target plane by the pointer movement', () => {
        const width = 800, height = 400, aspect = width / height, dx = 120, dy = -75;

        for (const dist of [2, 6, 20]) {
            for (const [yaw, pitch] of [[0, 0], [1.1, 0.4], [-0.8, -0.7]]) {
                const camera = {dist, pitch, target: [1, -2, 3], yaw}, point = camera.target,
                    before   = GraphScene.project(GraphScene.orbitMatrix(camera, aspect, FOV), ...point, width, height),
                    target   = GraphScene.panTarget({aspect, camera, dx, dy, fov: FOV, height, width}),
                    after    = GraphScene.project(GraphScene.orbitMatrix({...camera, target}, aspect, FOV), ...point, width, height);

                expect(after[0] - before[0]).toBeCloseTo(dx, 2);
                expect(after[1] - before[1]).toBeCloseTo(dy, 2)
            }
        }
    });
    test('a part projects 100 seeded points at their full positions minus its offset', () => {
        const
            full   = {height: 731, width: 1097},
            part   = {height: 263, width: 421, x: 187, y: 305},
            M      = GraphScene.orbitMatrix({dist: 5, pitch: 0.4, target: [1, 0, -1], yaw: 1.1}, full.width / full.height, FOV),
            before = M.slice(),
            crop   = GraphScene.viewMatrix(M, {full, part}),
            random = createSeededRandom(25157);

        expect(GraphScene.viewMatrix(M, {full, part: full})).toEqual(before);
        expect(M).toEqual(before);

        for (let i = 0; i < 100; i++) {
            const
                point  = Array.from({length: 3}, () => random() * 2 - 1),
                [x, y] = GraphScene.project(M, ...point, full.width, full.height),
                local  = GraphScene.project(crop, ...point, part.width, part.height);

            expect(local[0]).toBeCloseTo(x - part.x, 3);
            expect(local[1]).toBeCloseTo(y - part.y, 3)
        }
    });

    test('the orbit target projects to the surface centre, wherever the target is', () => {
        for (const target of [[0, 0, 0], [5, -3, 12]]) {
            const M = GraphScene.orbitMatrix({dist: 4, pitch: 0.4, target, yaw: 1.1}, 2, FOV);

            expect(GraphScene.project(M, ...target, 800, 400).map(value => Math.round(value * 1000) / 1000)).toEqual([400, 200])
        }
    });

    test('up is up on the surface, and a point behind the camera does not project', () => {
        const M = GraphScene.orbitMatrix({dist: 4, pitch: 0, target: [0, 0, 0], yaw: 0}, 1, FOV);

        expect(GraphScene.project(M, 0, 1, 0, 400, 400)[1]).toBeLessThan(200);
        expect(GraphScene.project(M, 0, 0, 8, 400, 400)).toBeNull()
    });

    test('at the fitted distance the sphere fills its share of the tighter axis', () => {
        const
            radius = 2.5,
            fill   = 0.86,
            // a wide surface: the vertical axis is the tighter one
            dist   = GraphScene.fitDistance({aspect: 2, fill, fov: FOV, radius}),
            M      = GraphScene.orbitMatrix({dist, pitch: 0, target: [0, 0, 0], yaw: 0}, 2, FOV);

        // the matrix is a Float32Array, so the last digits are single-precision noise
        expect(GraphScene.project(M, 0, radius, 0, 800, 400)[1]).toBeCloseTo((0.5 - fill / 2) * 400, 3);

        // a tall surface: the horizontal axis is
        const tallDist = GraphScene.fitDistance({aspect: 0.5, fill, fov: FOV, radius});

        expect(tallDist).toBeGreaterThan(dist)
    });

    test('the bounding sphere is centred on the box and reaches the farthest node; an empty scene gets a unit radius', () => {
        const sphere = GraphScene.boundingSphere(new Float32Array([0, 0, 0,  4, 0, 0,  2, 2, 0]));

        expect(sphere.center).toEqual([2, 1, 0]);
        expect(sphere.radius).toBeCloseTo(Math.hypot(2, 1), 6);
        expect(GraphScene.boundingSphere(new Float32Array(0))).toEqual({center: [0, 0, 0], radius: 1})
    });

    test('pick answers the nearest node within the radius, and -1 beyond it', () => {
        const
            M         = GraphScene.orbitMatrix({dist: 5, pitch: 0, target: [0, 0, 0], yaw: 0}, 1, FOV),
            positions = new Float32Array([0, 0, 0,  0.1, 0, 0,  2, 2, 0]),
            centre    = GraphScene.project(M, 0.1, 0, 0, 400, 400);

        expect(GraphScene.pickNearest({M, height: 400, positions, radius: 14, width: 400, x: centre[0], y: centre[1]})).toBe(1);
        expect(GraphScene.pickNearest({M, height: 400, positions, radius: 14, width: 400, x: 5, y: 5})).toBe(-1)
    });
});

test.describe('Neo.canvas.GraphScene — labels and flights, the math', () => {
    test('labels are placed in their order, clear of each other, on the surface and in front of the camera, up to the most a frame draws', () => {
        const
            boxes   = [[40, 10], [40, 10], [40, 10], [40, 10], [40, 10]],
            anchors = [[50, 50], [60, 52], null, [-30, 50], [50, 70]],
            place   = options => GraphScene.placeLabels({anchors, boxes, gap: 4, height: 100, max: 30, width: 100, ...options});

        expect(place(), 'the second overlaps the first, the third is behind the camera, the fourth is off the surface').toEqual([0, 4]);
        expect(place({gap: 12}), 'a wider gap keeps the fifth out too').toEqual([0]);
        expect(place({max: 1}), 'a frame stops at the most it draws').toEqual([0]);
        expect(place({anchors: [[60, 52], [50, 50], null, [-30, 50], [50, 70]]}), 'of two overlapping labels, the earlier wins').toEqual([0, 4])
    });

    test('the atlas packs labels whole: one it cannot hold is left out, never clipped, claims no space, and the labels after it keep packing', () => {
        const pack = boxes => GraphScene.packLabels({boxes, limit: 100});

        expect(pack([[40, 10], [120, 10], [50, 10]]), 'a normal label, one wider than the atlas, a later ordinary one')
            .toEqual({height: 10, origins: [[0, 0], null, [40, 0]], width: 90});
        expect(pack([[10, 10], [20, 120], [90, 10]]), 'one taller than the atlas leaves the row its height: the later one shares it')
            .toEqual({height: 10, origins: [[0, 0], null, [10, 0]], width: 100});
        expect(pack([[60, 40], [60, 40], [60, 30], [40, 20]]), 'rows wrap at the limit; one past the last row claims none, a later one packs into the row with room')
            .toEqual({height: 80, origins: [[0, 0], [0, 40], null, [60, 40]], width: 100});
        // the same two texts measured at a pixel ratio of 1, then of 2
        expect(pack([[40, 10], [60, 10]]).origins).toEqual([[0, 0], [40, 0]]);
        expect(pack([[80, 20], [120, 20]]).origins, 'at twice the ratio the second is wider than the atlas').toEqual([[0, 0], null])
    });

    test('a label sits at its node, and at its node\'s cluster centroid while the frame draws centroids', () => {
        const
            positions = Float32Array.from([0, 0, 0,  2, 0, 0,  10, 10, 10]),
            lod       = GraphScene.clusterScene({clusters: Uint32Array.from([7, 7, 9]), colors: new Float32Array(9), edges: new Uint32Array(0), positions, sizes: new Float32Array(3).fill(1)}),
            nodes     = Uint32Array.from([1, 2]);

        expect(Array.from(GraphScene.labelAnchors({nodes, positions}))).toEqual([2, 0, 0,  10, 10, 10]);
        expect(Array.from(GraphScene.labelAnchors({lod, nodes, positions})), 'node 1 shares cluster 7 with node 0: their centroid').toEqual([1, 0, 0,  10, 10, 10])
    });

    test('a label sits above the point it names, its lower edge `lift` away, so it never hides the point', () => {
        const centres = GraphScene.labelCentres({anchors: [[50, 50], null, [20, 80]], boxes: [[40, 20], [40, 20], [30, 10]], lift: 6});

        expect(centres, 'a centre is the half height plus the lift above its point; behind the camera stays without one').toEqual([[50, 34], null, [20, 69]]);
        expect(GraphScene.labelCentres({anchors: [[50, 50], [20, 80]], boxes: [[40, 20], [30, 10]], lift: 6, radii: [10, 2]}), 'a point drawn wider than the lift lifts its label clear of it')
            .toEqual([[50, 30], [20, 69]])
    });

    test('a flight eases from its start to its end, the distance by a constant ratio', () => {
        const flight = {from: {dist: 8, target: [0, 0, 0]}, to: {dist: 2, target: [4, -2, 0]}};

        expect(GraphScene.flightStep(flight, 0)).toEqual({dist: 8, target: [0, 0, 0]});
        expect(GraphScene.flightStep(flight, -1), 'a share before the start holds at the start').toEqual({dist: 8, target: [0, 0, 0]});
        expect(GraphScene.flightStep(flight, 0.5), 'halfway in time: the middle of the line and the geometric middle of the distances').toEqual({dist: 4, target: [2, -1, 0]});
        expect(GraphScene.flightStep(flight, 2), 'a share past the end holds at the end').toEqual({dist: 2, target: [4, -2, 0]})
    });

    test('a wheel step keeps the point of the target\'s depth plane under the pointer in its place, closing in and backing off', () => {
        const
            width  = 800,
            height = 400,
            aspect = width / height,
            round  = point => point.map(value => Math.round(value * 1000) / 1000);

        for (const camera of [{dist: 6, pitch: 0, target: [0, 0, 0], yaw: 0}, {dist: 6, pitch: 0.4, target: [5, -3, 12], yaw: 1.1}]) {
            const
                {pitch, target, yaw} = camera,
                right                = [Math.cos(yaw), 0, Math.sin(yaw)],
                up                   = [Math.sin(yaw) * Math.sin(pitch), Math.cos(pitch), -Math.cos(yaw) * Math.sin(pitch)],
                // a point of the target's depth plane, off the centre on both axes
                point = target.map((value, axis) => value + 1.5 * right[axis] - 0.8 * up[axis]),
                [x, y] = GraphScene.project(GraphScene.orbitMatrix(camera, aspect, FOV), ...point, width, height);

            expect(x, 'the point lies right of the centre').toBeGreaterThan(width / 2);
            expect(y, 'and below it').toBeGreaterThan(height / 2);

            for (const dist of [2, 15]) {
                const moved = GraphScene.zoomTarget({aspect, camera, dist, fov: FOV, height, width, x, y});

                expect(round(GraphScene.project(GraphScene.orbitMatrix({...camera, dist, target: moved}, aspect, FOV), ...point, width, height)),
                    `at distance ${dist} the point is still under the pointer`).toEqual(round([x, y]))
            }

            expect(GraphScene.zoomTarget({aspect, camera, dist: 2, fov: FOV, height, width, x: width / 2, y: height / 2}),
                'at the centre the target stays').toEqual(target);
            expect(GraphScene.zoomTarget({aspect, camera, dist: camera.dist, fov: FOV, height, width, x, y}),
                'an unchanged distance leaves the target').toEqual(target)
        }
    })
});

test.describe('Neo.canvas.GraphScene — the scene checks', () => {
    let renderer;

    test.beforeEach(() => {
        renderer = Neo.create(GraphScene)
    });

    test.afterEach(() => {
        renderer.destroy()
    });

    test('keyboard entry and directional walks use projected connected nodes, not unrelated nearer nodes', () => {
        renderer.context = createContext(400, 200);
        renderer.updateSize({height: 200, width: 400, devicePixelRatio: 1});
        renderer.setScene({
            edges    : [0, 1, 1, 0, 0, 2, 1, 4],
            positions: [0, 0, 0, 2, 0, 0, 1, 1, 0, 0.5, 0, 0, 10, 0, 0]
        });
        renderer.setCamera({dist: renderer.fittedDistance * 0.5, pitch: 0, target: [0, 0, 0], yaw: 0});

        expect(renderer.getKeyboardNode({})).toMatchObject({count: 2, index: 0, position: 0, total: 0});
        expect(renderer.getKeyboardNode({direction: 'right', index: 0})).toMatchObject({count: 2, index: 1, position: 1, total: 2});
        expect(renderer.getKeyboardNode({direction: 'up', index: 0})).toMatchObject({count: 1, index: 2, position: 2, total: 2});
        expect(renderer.getKeyboardNode({direction: 'left', index: 0})).toBeNull();
        expect(renderer.getKeyboardNode({direction: 'right', index: 1})).toMatchObject({index: 4, outside: true});
        expect(renderer.getKeyboardNode({direction: 'right', index: 4})).toBeNull()
    });

    test('repeated relative keyboard camera steps accumulate and respect camera limits', () => {
        renderer.context = createContext(400, 200);
        renderer.updateSize({height: 200, width: 400, devicePixelRatio: 1});
        renderer.setScene({positions: [0, 0, 0, 4, 0, 0]});
        renderer.setCamera({dist: renderer.fittedDistance * 2, pitch: 0, target: [0, 0, 0], yaw: 0});

        const before = renderer.getStats().camera;

        renderer.stepCamera({pitch: 0.1, yaw: 0.2, zoom: 0.85});
        renderer.stepCamera({pitch: 0.1, yaw: 0.2, zoom: 0.85});
        expect(renderer.camera.yaw).toBeCloseTo(0.4);
        expect(renderer.camera.pitch).toBeCloseTo(0.2);
        expect(renderer.camera.dist).toBeCloseTo(before.dist * 0.85 ** 2);
        renderer.stepCamera({dx: 30, pitch: 5, zoom: 0.0001});
        expect(renderer.camera.target).not.toEqual(before.target);
        expect(renderer.camera.pitch).toBe(1.45);
        expect(renderer.camera.dist).toBe(renderer.fittedDistance * renderer.zoom.min)
    });

    test('relative keyboard camera steps tolerate a canvas that has not received its first size', () => {
        renderer.isPaused = true;
        expect(renderer.canvasSize).toBeNull();

        const before = renderer.getStats().camera;

        renderer.stepCamera({pitch: 0.1, yaw: 0.2, zoom: 0.85});
        expect(renderer.camera.yaw).toBeCloseTo(before.yaw + 0.2);
        expect(renderer.camera.pitch).toBeCloseTo(before.pitch + 0.1);
        expect(renderer.camera.dist).toBeCloseTo(Math.min(renderer.fittedDistance * renderer.zoom.max,
            Math.max(renderer.fittedDistance * renderer.zoom.min, before.dist * 0.85)));
        expect(renderer.camera.target).toEqual(before.target);

        renderer.stepCamera({dx: 30, dy: -20});
        expect(renderer.camera.target).toEqual(before.target);
        expect(() => renderer.stepCamera()).not.toThrow()
    });

    test('keyboard entry takes a single drawn-points snapshot for a large scene', () => {
        renderer.isPaused = true;
        renderer.context = createContext(400, 200);
        renderer.updateSize({height: 200, width: 400, devicePixelRatio: 1});

        const positions = new Float32Array(300000);

        for (let index = 0; index < 100000; index++) {
            positions[index * 3] = index
        }

        renderer.setScene({positions});
        renderer.setCamera({pitch: 0, target: [0, 0, 0], yaw: 0});

        const readDrawnPoints = renderer.getDrawnPoints.bind(renderer);
        let   calls           = 0;

        renderer.getDrawnPoints = () => {
            calls++;
            return readDrawnPoints()
        };

        expect(renderer.getKeyboardNode({})).toMatchObject({index: 0});
        expect(calls).toBe(1);
        expect(renderer.getKeyboardNode()).toMatchObject({index: 0})
    });

    const normalizeScene = scene => renderer.normalizeScene(scene);

    test('colours and sizes default, and every array settles into its typed form', () => {
        const scene = normalizeScene({positions: [0, 0, 0, 1, 1, 1], edges: [0, 1], paths: [[0, 1]]});

        expect(scene.count).toBe(2);
        expect(scene.colors).toEqual(new Float32Array(6).fill(1));
        expect(scene.sizes).toEqual(new Float32Array(2).fill(16));
        expect(scene.edges).toBeInstanceOf(Uint32Array);
        expect(scene.paths[0]).toBeInstanceOf(Uint32Array);
        expect(normalizeScene(null)).toBeNull()
    });

    test('a length or an index that does not fit the nodes is refused with its reason', () => {
        expect(() => normalizeScene({positions: [0, 0]})).toThrow(/three per node/);
        expect(() => normalizeScene({positions: [0, 0, 0], sizes: [1, 2]})).toThrow(/1 size values/);
        expect(() => normalizeScene({positions: [0, 0, 0], edges: [0]})).toThrow(/index pairs/);
        expect(() => normalizeScene({positions: [0, 0, 0], paths: [[0, 3]]})).toThrow(/names a node/)
    });

    test('a scene without positions is refused, naming the keys it carries', () => {
        expect(() => normalizeScene({nodes: [{id: 'a'}], links: []})).toThrow(/needs positions, got nodes, links/)
    });

    test('labels pair a text and a size with each node they name and settle into typed forms; a scene without labels has none', () => {
        const {labels} = normalizeScene({positions: [0, 0, 0, 1, 1, 1], labels: {nodes: [1, 0], texts: ['b', 7]}});

        expect(labels.nodes).toEqual(Uint32Array.from([1, 0]));
        expect(labels.texts, 'a text is a string').toEqual(['b', '7']);
        expect(labels.sizes, 'the style\'s size by default').toEqual(new Float32Array(2).fill(renderer.labelStyle.size));
        expect(labels).toMatchObject({color: '#ffffff', outline: '#000000'});
        expect(normalizeScene({positions: [0, 0, 0]}).labels).toBeNull()
    });

    test('a label without its text or size, or naming no node, is refused with its reason', () => {
        expect(() => normalizeScene({positions: [0, 0, 0], labels: {nodes: [0], texts: []}})).toThrow(/1 labels need 1 texts and sizes, got 0 and 1/);
        expect(() => normalizeScene({positions: [0, 0, 0], labels: {nodes: [0], texts: ['a'], sizes: [12, 14]}})).toThrow(/got 1 and 2/);
        expect(() => normalizeScene({positions: [0, 0, 0], labels: {nodes: [1], texts: ['a']}})).toThrow(/names one of the 1 nodes/)
    });
});

test.describe('Neo.canvas.GraphScene — the renderer without a GL context', () => {
    let renderer;

    test.beforeEach(() => {
        renderer = Neo.create(GraphScene);
        // no frame is scheduled: the sizing path is what these arms read
        renderer.isPaused = true
    });

    test.afterEach(() => {
        renderer.destroy()
    });

    test('a routed view refits and owes a frame, and null restores the canvas', () => {
        renderer.context = createContext();
        renderer.updateSize({height: 300, width: 150, devicePixelRatio: 2});

        const original = renderer.matrix(), distance = renderer.fittedDistance;

        expect(renderer.remote.app).toContain('setView');
        renderer.isPaused = false;
        renderer.setView({height: 400, width: 600, x: 200, y: 50, windowId: 'window-1'});
        renderer.isPaused = true;

        expect(renderer.getStats().owed).toBe(true);
        expect(renderer.view).toEqual({height: 400, width: 600, x: 200, y: 50});
        expect(renderer.camera.dist).toBeCloseTo(distance / 2);
        expect(renderer.pointScale()).toBe(2);
        expect(GraphScene.project(renderer.matrix(), ...renderer.camera.target, 300, 600).map(Math.round)).toEqual([200, 300]);

        renderer.setView(null);
        expect(renderer.matrix()).toEqual(original);
        expect(renderer.pointScale()).toBe(0.75)
    });

    test('picking and zooming at a local CSS position match the full picture at double density', () => {
        const
            full = {height: 600, width: 800, devicePixelRatio: 2},
            part = {height: 320, width: 260, devicePixelRatio: 2},
            view = {height: 600, width: 800, x: 310, y: 170},
            run  = (size, view, x, y) => {
                renderer.camera.touched = false;
                renderer.updateSize(size);
                renderer.setView(view);
                expect(renderer.pick({x, y})).toBe(0);
                expect(renderer.pick({x: x + 20, y})).toBe(-1);
                renderer.updateMouseState({x, y, wheel: {deltaY: -100}});
                return {dist: renderer.camera.dist, target: [...renderer.camera.target]}
            };

        renderer.context = createContext();
        renderer.setScene({positions: [0, 0, 0]});

        const whole = run(full, null, 410, 305);

        expect(whole.target).not.toEqual([0, 0, 0]);
        expect(run(part, view, 100, 135)).toEqual(whole)
    });

    test('a requested frame is owed until it runs', async () => {
        renderer.context = createContext();

        expect(renderer.getStats().owed, 'nothing is owed before a request').toBe(false);

        renderer.isPaused = false;
        renderer.requestFrame();

        expect(renderer.getStats().owed, 'the request owes a frame').toBe(true);

        // paused before its slot, the frame starts and returns: the stub context has nothing to draw with
        renderer.isPaused = true;

        await expect.poll(() => renderer.getStats().owed, {message: 'the frame that runs settles it'}).toBe(false)
    });

    test('a slot draws nothing while two frames are on their way, and goes on once the card is done with one', async () => {
        const context = createContext(), {render} = renderer;

        let drawn = 0;

        renderer.context  = context;
        renderer.isPaused = false;
        renderer.render   = () => {drawn++; renderer.animationId = null};
        context.done      = 0;

        for (const expected of [1, 2]) {
            renderer.requestFrame();
            await expect.poll(() => drawn, {message: `frame ${expected} doesn't wait`}).toBe(expected)
        }

        renderer.requestFrame();
        // wall-clock-under-test: several slots have to pass without a third frame
        await new Promise(resolve => setTimeout(resolve, 120));

        expect(drawn, 'two are on their way').toBe(2);
        expect(renderer.getStats().owed, 'the third one stays owed').toBe(true);

        context.done = 1;
        await expect.poll(() => drawn, {message: 'the card is done with the first'}).toBe(3);

        expect(context.deleted).toEqual([1]);
        expect(renderer.fences).toEqual([2, 3]);
        expect(renderer.getStats().owed, 'at rest no slot is ordered').toBe(false);

        renderer.onContextLost({preventDefault() {}});
        expect(renderer.fences, 'a lost context has no fences').toEqual([]);

        renderer.contextLost = false;
        renderer.render      = render
    });

    test('whenDrawn answers true once the owed frame drew, never before; at once when nothing is owed; false when the graph is cleared first', async () => {
        const answers = [];

        renderer.whenDrawn().then(value => answers.push(value));
        renderer.clearGraph();
        await expect.poll(() => answers, {message: 'a cleared graph answers its waiter'}).toEqual([false]);

        const context = createContext();

        context.clear = context.clearColor = () => {};
        renderer.context  = context;
        renderer.isPaused = false;
        renderer.requestFrame();
        renderer.whenDrawn().then(value => answers.push(value));

        expect(renderer.getStats().owed, 'the request owes a frame').toBe(true);
        expect(answers, 'no answer while the frame is owed').toEqual([false]);

        await expect.poll(() => answers, {message: 'the drawn frame answers'}).toEqual([false, true]);
        expect(renderer.getStats().frames).toBe(1);
        expect(await renderer.whenDrawn(), 'nothing owed after a drawn frame').toBe(true)
    });

    test('the drawing buffer is the size times the message\'s pixel ratio, and 1:1 without one', () => {
        renderer.context = createContext();

        renderer.updateSize({width: 200, height: 100, devicePixelRatio: 2});

        expect([renderer.gl.canvas.width, renderer.gl.canvas.height]).toEqual([400, 200]);
        expect(renderer.gl.viewports.at(-1)).toEqual([0, 0, 400, 200]);

        renderer.updateSize({width: 200, height: 100});

        expect([renderer.gl.canvas.width, renderer.gl.canvas.height]).toEqual([200, 100])
    });

    test('a scene is kept, counted and framed; the camera centres on it until the pointer takes it', () => {
        renderer.context = createContext(400, 200);

        renderer.setScene({positions: [10, 0, 0,  12, 0, 0], edges: [0, 1], paths: [[0, 1]], windowId: 'window-1'});

        expect(renderer.getStats().counts).toEqual({nodes: 2, edges: 1, paths: 1});
        expect(renderer.camera.target).toEqual([11, 0, 0]);

        renderer.camera.touched = true;
        renderer.setScene({positions: [0, 0, 0], windowId: 'window-1'});

        expect(renderer.camera.target, 'a taken camera keeps its framing').toEqual([11, 0, 0]);

        renderer.setScene({windowId: 'window-1'});

        expect(renderer.getStats().counts, 'a call carrying only its routing key clears the surface').toBeNull()
    });

    test('a scene the checks refuse throws and leaves the drawn scene; null clears', () => {
        renderer.context = createContext(400, 200);
        renderer.setScene({positions: [0, 0, 0,  1, 0, 0], edges: [0, 1], windowId: 'window-1'});

        expect(() => renderer.setScene({nodes: [{id: 'a'}, {id: 'b'}], edges: [0, 1], windowId: 'window-1'}))
            .toThrow(/needs positions, got nodes, edges/);
        expect(renderer.getStats().counts, 'the refused scene leaves the drawn one').toEqual({nodes: 2, edges: 1, paths: 0});

        renderer.setScene(null);

        expect(renderer.getStats().counts).toBeNull()
    });

    test('through the reply seam, a refused scene answers the App Worker with one rejection', () => {
        const
            worker   = Neo.create(ReplyWorker),
            replies  = {rejected: [], resolved: 0},
            logError = console.error,
            call     = data => worker.onRemoteMethod({remoteClassName: 'Neo.canvas.GraphScene', remoteMethod: 'setScene', remoteId: renderer.id, data});

        worker.resolve   = () => {replies.resolved++};
        worker.reject    = (msg, err) => {replies.rejected.push(err)};
        renderer.context = createContext(400, 200);

        call({positions: [0, 0, 0,  1, 0, 0], edges: [0, 1], windowId: 'window-1'});
        console.error = () => {};

        try {
            call({nodes: [{id: 'a'}, {id: 'b'}], edges: [0, 1], windowId: 'window-1'})
        } finally {
            console.error = logError;
            worker.destroy()
        }

        expect(replies.resolved, 'only the drawn scene resolved').toBe(1);
        expect(replies.rejected.map(err => err.message)).toEqual([expect.stringMatching(/needs positions, got nodes, edges/)]);
        expect(renderer.getStats().counts, 'the refused scene leaves the drawn one').toEqual({nodes: 2, edges: 1, paths: 0})
    });

    test('a subclass normalizeScene receives a scene of its own shape, without the routing key', () => {
        let received;

        class NodeScene extends GraphScene {
            static config = {
                className: 'Test.Unit.Canvas.GraphScene.NodeScene'
            }

            normalizeScene(scene) {
                received = scene;
                return super.normalizeScene(scene && {positions: scene.nodes.flatMap(node => node.xyz)})
            }
        }

        NodeScene = Neo.setupClass(NodeScene);

        const nodeScene = Neo.create(NodeScene);

        nodeScene.isPaused = true;
        nodeScene.context  = createContext(400, 200);
        nodeScene.setScene({nodes: [{xyz: [0, 0, 0]}, {xyz: [2, 0, 0]}], windowId: 'window-1'});

        expect(received).toEqual({nodes: [{xyz: [0, 0, 0]}, {xyz: [2, 0, 0]}]});
        expect(nodeScene.getStats().counts).toEqual({nodes: 2, edges: 0, paths: 0});
        expect(nodeScene.camera.target).toEqual([1, 0, 0]);

        nodeScene.destroy()
    });

    test('the stats count a scene\'s labels and list none drawn before a frame; a scene without labels has none', () => {
        renderer.context = createContext(400, 200);
        renderer.setScene({positions: [0, 0, 0,  1, 0, 0], labels: {nodes: [0, 1], texts: ['a', 'b']}, windowId: 'window-1'});

        expect(renderer.getStats().labels).toEqual({count: 2, drawn: []});

        renderer.setScene({positions: [0, 0, 0], windowId: 'window-1'});

        expect(renderer.getStats().labels).toBeNull()
    });

    test('a flight lands on its node at a distance the zoom allows; the wheel ends it; a node the scene lacks changes nothing', () => {
        renderer.context = createContext(400, 200);
        renderer.setScene({positions: [0, 0, 0,  2, 1, 0], windowId: 'window-1'});

        const {fittedDistance} = renderer, before = renderer.getStats().camera;

        renderer.flyTo({index: 5});
        renderer.flyTo({index: -1});

        expect(renderer.getStats().camera, 'an index the scene lacks changes nothing').toEqual(before);

        renderer.flyTo({index: 1, distance: 0.01, duration: 0});

        const landed = renderer.getStats();

        expect(landed.camera.target).toEqual([2, 1, 0]);
        expect(landed.camera.dist, 'held at the nearest the zoom allows').toBeCloseTo(fittedDistance * renderer.zoom.min);
        expect(landed.camera.touched, 'a flown camera counts as taken').toBe(true);
        expect(landed.flying).toBe(false);

        renderer.flyTo({index: 0, distance: 1, duration: 100});
        renderer.flightPlan.start = performance.now() - 50;
        renderer.stepFlight();

        expect(renderer.camera.target[0], 'halfway in time is halfway along').toBeCloseTo(1, 0);
        expect(renderer.getStats().flying).toBe(true);

        renderer.onWheel({wheel: {deltaY: 100}});

        expect(renderer.getStats().flying, 'the wheel ends the flight').toBe(false);
        expect(renderer.camera.target[0], 'where it is').toBeCloseTo(1, 0);

        renderer.flyTo({index: 0, distance: 1, duration: 100});
        renderer.flightPlan.start = performance.now() - 200;
        renderer.stepFlight();

        expect(renderer.camera.target, 'its last step lands exactly on the end').toEqual([0, 0, 0]);
        expect(renderer.camera.dist).toBe(fittedDistance);
        expect(renderer.getStats().flying).toBe(false)
    });

    test('the wheel zooms toward the pointer; a bound of the zoom, no pointer or zoomToPointer off keep the target; it ends a flight, takes the camera and owes one frame', () => {
        let frames = 0;

        renderer.context = createContext(400, 200);
        renderer.updateSize({width: 400, height: 200});
        renderer.setScene({positions: [0, 0, 0,  2, 1, 0], windowId: 'window-1'});

        const {fittedDistance, zoom} = renderer, requestFrame = renderer.requestFrame.bind(renderer);

        renderer.requestFrame = () => {frames++; requestFrame()};

        renderer.onWheel({wheel: {deltaY: -100}});

        expect(renderer.camera.target, 'without a pointer position the wheel zooms toward the target').toEqual([1, 0.5, 0]);

        renderer.flyTo({index: 1, distance: 1, duration: 100});
        renderer.updateMouseState({x: 300, y: 50});

        const
            before = {...renderer.camera, target: [...renderer.camera.target]},
            M      = renderer.matrix(),
            // the point of the target's depth plane under the pointer
            depth  = M[3] * before.target[0] + M[7] * before.target[1] + M[11] * before.target[2] + M[15],
            point  = GraphScene.zoomTarget({aspect: 2, camera: before, dist: 0, fov: renderer.fov, height: 200, width: 400, x: 300, y: 50});

        frames = 0;
        renderer.updateMouseState({wheel: {deltaY: -100}});

        expect(depth).toBeCloseTo(before.dist);
        expect(renderer.camera.dist, 'the wheel still zooms in').toBeLessThan(before.dist);
        expect(renderer.camera.target, 'the target moves toward the pointer').not.toEqual(before.target);
        expect(GraphScene.project(renderer.matrix(), ...point, 400, 200).map(value => Math.round(value * 1000) / 1000),
            'the point under the pointer stays under it').toEqual([300, 50]);
        expect(renderer.flightPlan, 'the wheel ends the flight').toBeNull();
        expect(renderer.camera.touched).toBe(true);
        expect(frames, 'one frame is owed').toBe(1);

        renderer.updateMouseState({wheel: {deltaY: -100000}});

        const held = [...renderer.camera.target];

        expect(renderer.camera.dist, 'held at the nearest the zoom allows').toBeCloseTo(fittedDistance * zoom.min);

        renderer.updateMouseState({x: 20, y: 180, wheel: {deltaY: -100}});

        expect(renderer.camera.target, 'at a bound the target stops moving').toEqual(held);

        renderer.zoomToPointer = false;
        renderer.updateMouseState({x: 20, y: 180, wheel: {deltaY: 100}});

        expect(renderer.camera.target, 'zoomToPointer off zooms toward the target').toEqual(held);
        expect(renderer.camera.dist).toBeGreaterThan(fittedDistance * zoom.min)
    });

    test('a lost context keeps the scene, drops its GL objects and leaves the buffer alone until the restore', () => {
        let prevented = false;

        renderer.context = createContext(400, 200);
        renderer.setScene({positions: [0, 0, 0], windowId: 'window-1'});
        renderer.onContextLost({preventDefault: () => {prevented = true}});

        expect(prevented, 'the default is prevented, so the context can come back').toBe(true);
        expect(renderer.contextLost).toBe(true);
        expect(renderer.canRender).toBe(false);
        expect(renderer.getStats().counts, 'the scene waits for the restore').toEqual({nodes: 1, edges: 0, paths: 0});

        renderer.updateSize({width: 100, height: 50, devicePixelRatio: 2});

        expect([renderer.gl.canvas.width, renderer.gl.canvas.height], 'a lost context is not resized').toEqual([400, 200]);
        expect(renderer.canvasSize, 'the size waits for the restore').toMatchObject({width: 100, height: 50})
    });

    test('a pan on a zero-sized canvas leaves the camera usable after resize', () => {
        renderer.context = createContext(400, 200);
        renderer.setScene({positions: [0, 0, 0], windowId: 'window-1'});
        renderer.canvasSize = {width: 0, height: 0};
        const initial = renderer.camera.target.slice();

        renderer.updateMouseState({x: 10, y: 10, button: 1, buttons: 4, down: true});
        renderer.updateMouseState({x: 30, y: 20, buttons: 4});
        expect(renderer.camera.target).toEqual(initial);

        renderer.canvasSize = {width: 400, height: 200};
        renderer.updateMouseState({x: 50, y: 30, buttons: 4});
        expect(renderer.camera.target.every(Number.isFinite)).toBe(true);
        expect(renderer.camera.target).not.toEqual(initial)
    });

    test('invalid pan dimensions preserve the target and a non-finite anchor is replaced', () => {
        renderer.context = createContext(400, 200);
        renderer.setScene({positions: [0, 0, 0], windowId: 'window-1'});
        const target = renderer.camera.target.slice();
        for (const [width, height] of [[0, 200], [400, 0], [-1, 200], [400, NaN]]) {
            expect(GraphScene.panTarget({camera: renderer.camera, width, height})).toEqual(target)
        }

        renderer.canvasSize = {width: 400, height: 200};
        renderer.updateMouseState({x: 10, y: 10, button: 1, buttons: 4, down: true});
        renderer.panAnchor = [NaN, NaN, NaN];
        renderer.updateMouseState({x: 30, y: 20, buttons: 4});
        expect(renderer.camera.target.every(Number.isFinite)).toBe(true);
        expect(renderer.camera.target).not.toEqual(target)
    });

    test('held pointer moves orbit only for a primary press on this canvas and stop after up, leave, or buttons 0', () => {
        renderer.context = createContext(400, 200);
        renderer.setScene({positions: [0, 0, 0,  2, 1, 0], windowId: 'window-1'});

        const
            initialYaw   = renderer.camera.yaw,
            initialPitch = renderer.camera.pitch;

        // 1. Move with buttons: 1 and no down (drag from outside canvas) changes nothing
        renderer.updateMouseState({x: 10, y: 20, buttons: 1});
        renderer.updateMouseState({x: 60, y: 40, buttons: 1});

        expect(renderer.camera.yaw).toBe(initialYaw);
        expect(renderer.camera.pitch).toBe(initialPitch);
        expect(renderer.camera.touched).toBe(false);
        expect(renderer.flightPlan).toBeNull();

        // Same during an active flight: flightPlan survives
        renderer.flyTo({index: 0, distance: 1, duration: 100});
        const activeFlight = renderer.flightPlan;

        renderer.updateMouseState({x: 90, y: 50, buttons: 1});
        expect(renderer.flightPlan).toBe(activeFlight);
        expect(renderer.camera.yaw).toBe(initialYaw);
        expect(renderer.camera.pitch).toBe(initialPitch);

        // 2. Press on canvas followed by moves orbits and ends the flight
        renderer.updateMouseState({x: 20, y: 20, buttons: 0});
        renderer.updateMouseState({x: 20, y: 20, button: 0, buttons: 1, down: true});
        renderer.updateMouseState({x: 70, y: 50, buttons: 1});

        expect(renderer.flightPlan).toBeNull();
        expect(renderer.camera.touched).toBe(true);
        expect(renderer.camera.yaw).toBeCloseTo(initialYaw + 50 * renderer.orbitSpeed, 10);
        expect(renderer.camera.pitch).toBeCloseTo(initialPitch + 30 * renderer.orbitSpeed, 10);

        // 3a. After up, a held move without a new down does not orbit
        let lockedYaw   = renderer.camera.yaw,
            lockedPitch = renderer.camera.pitch;

        renderer.updateMouseState({x: 70, y: 50, button: 0, buttons: 0, up: true});
        renderer.updateMouseState({x: 110, y: 70, buttons: 1});

        expect(renderer.camera.yaw).toBe(lockedYaw);
        expect(renderer.camera.pitch).toBe(lockedPitch);

        // 3b. After leave, a later held move without a new down does not orbit
        renderer.updateMouseState({x: 110, y: 70, button: 0, buttons: 1, down: true});
        renderer.updateMouseState({leave: true});
        renderer.updateMouseState({x: 30, y: 20, buttons: 1});
        renderer.updateMouseState({x: 80, y: 60, buttons: 1});

        expect(renderer.camera.yaw).toBe(lockedYaw);
        expect(renderer.camera.pitch).toBe(lockedPitch);

        // 3c. After a report with buttons: 0 (no up), a later held move does not orbit
        renderer.updateMouseState({x: 80, y: 60, button: 0, buttons: 1, down: true});
        renderer.updateMouseState({x: 30, y: 25, buttons: 0});
        renderer.updateMouseState({x: 90, y: 75, buttons: 1});

        expect(renderer.camera.yaw).toBe(lockedYaw);
        expect(renderer.camera.pitch).toBe(lockedPitch)
    });

    test('pan gestures require a canvas press and take the camera from a flight', () => {
        renderer.context = createContext(400, 200);
        renderer.updateSize({width: 400, height: 200});
        renderer.setScene({positions: [0, 0, 0, 2, 1, 0]});

        for (const [button, buttons, shiftKey] of [[0, 1, true], [1, 4, false], [2, 2, false]]) {
            renderer.updateMouseState({leave: true});
            renderer.flyTo({index: 0, duration: 1000});
            let target = [...renderer.camera.target], yaw = renderer.camera.yaw;

            renderer.updateMouseState({x: 10, y: 10, buttons, shiftKey});
            renderer.updateMouseState({x: 30, y: 10, buttons, shiftKey});
            expect(renderer.camera.target).toEqual(target);
            expect(renderer.flightPlan).not.toBeNull();

            renderer.updateMouseState({x: 30, y: 10, buttons, button, shiftKey, down: true});
            renderer.updateMouseState({x: 50, y: 10, buttons, shiftKey});
            expect(renderer.camera.target).not.toEqual(target);
            expect(renderer.camera.yaw).toBe(yaw);
            expect(renderer.flightPlan).toBeNull();
            expect(renderer.camera.touched).toBe(true)
        }
    });

    test('a grabbed node away from the target plane follows a pan', () => {
        renderer.context = createContext(400, 200);
        renderer.updateSize({width: 400, height: 200});
        renderer.setScene({positions: [0, 0, 2]});
        Object.assign(renderer.camera, {dist: 6, yaw: 0, pitch: 0, target: [0, 0, 0]});
        const point = [0, 0, 2], before = GraphScene.project(renderer.matrix(false), ...point, 400, 200);

        renderer.updateMouseState({x: before[0], y: before[1], button: 0, buttons: 1, shiftKey: true, down: true});
        renderer.updateMouseState({x: before[0] + 80, y: before[1] + 20, buttons: 1, shiftKey: true});

        const after = GraphScene.project(renderer.matrix(false), ...point, 400, 200);
        expect(after[0] - before[0]).toBeCloseTo(80, 2);
        expect(after[1] - before[1]).toBeCloseTo(20, 2)
    });

    test('a flight that moves the grabbed node before takeover keeps it under the pointer', () => {
        renderer.context = createContext(400, 200);
        renderer.updateSize({width: 400, height: 200});
        renderer.setScene({positions: [1, 0, 0, -1, 0, 0]});
        Object.assign(renderer.camera, {dist: 6, yaw: 0, pitch: 0, target: [0, 0, 0]});
        const point = [1, 0, 0], before = GraphScene.project(renderer.matrix(false), ...point, 400, 200);
        renderer.flyTo({index: 1, duration: 1000});
        renderer.updateMouseState({x: before[0], y: before[1], button: 0, buttons: 1, shiftKey: true, down: true});
        renderer.flightPlan.start = performance.now() - 500;
        renderer.stepFlight();
        renderer.updateMouseState({x: before[0] + 80, y: before[1], buttons: 1, shiftKey: true});
        const after = GraphScene.project(renderer.matrix(false), ...point, 400, 200);
        expect(after[0] - before[0]).toBeCloseTo(80, 1)
    });

    test('a landed flight still reconciles the grabbed point on the first pan movement', () => {
        renderer.context = createContext(400, 200);
        renderer.updateSize({width: 400, height: 200});
        renderer.setScene({positions: [1, 0, 0, -1, 0, 0]});
        Object.assign(renderer.camera, {dist: 6, yaw: 0, pitch: 0, target: [0, 0, 0]});
        const point = [1, 0, 0], before = GraphScene.project(renderer.matrix(false), ...point, 400, 200);
        renderer.flyTo({index: 1, duration: 1000});
        renderer.updateMouseState({x: before[0], y: before[1], button: 0, buttons: 1, shiftKey: true, down: true});
        renderer.flightPlan.start = performance.now() - 1100;
        renderer.stepFlight();
        expect(renderer.flightPlan).toBeNull();
        renderer.updateMouseState({x: before[0] + 80, y: before[1], buttons: 1, shiftKey: true});
        const after = GraphScene.project(renderer.matrix(false), ...point, 400, 200);
        expect(after[0] - before[0]).toBeCloseTo(80, 1)
    });

    test('a flight carrying an anchor behind the camera falls back to forward pan', () => {
        renderer.context = createContext(400, 200);
        renderer.updateSize({width: 400, height: 200});
        renderer.setScene({positions: [0, 0, 2, 0, 0, -5]});
        Object.assign(renderer.camera, {dist: 6, yaw: 0, pitch: 0, target: [0, 0, 0]});
        renderer.flyTo({index: 1, duration: 1000});
        renderer.updateMouseState({x: 200, y: 100, button: 0, buttons: 1, shiftKey: true, down: true});
        renderer.flightPlan.start = performance.now() - 900;
        renderer.stepFlight();
        expect(GraphScene.project(renderer.matrix(false), 0, 0, 2, 400, 200)).toBeNull();
        const before = [...renderer.camera.target];
        renderer.updateMouseState({x: 280, y: 100, buttons: 1, shiftKey: true});
        expect(renderer.camera.target[0]).toBeLessThan(before[0])
    });

    test('a wheel step or a flight in the middle of a pan cannot let the grabbed node slip', () => {
        renderer.context = createContext(400, 200);
        renderer.updateSize({width: 400, height: 200});
        renderer.setScene({positions: [1, 0, 1, -1, 0, 0]});
        Object.assign(renderer.camera, {dist: 6, yaw: 0, pitch: 0, target: [0, 0, 0]});
        const point = [1, 0, 1], before = GraphScene.project(renderer.matrix(false), ...point, 400, 200),
            follows = moved => {
                renderer.updateMouseState({x: before[0] + moved, y: before[1], buttons: 1, shiftKey: true});
                const after = GraphScene.project(renderer.matrix(false), ...point, 400, 200);
                expect(after[0] - before[0]).toBeCloseTo(moved, 1);
                expect(after[1]).toBeCloseTo(before[1], 1)
            };

        renderer.updateMouseState({x: before[0], y: before[1], button: 0, buttons: 1, shiftKey: true, down: true});
        follows(20);

        renderer.updateMouseState({x: before[0] + 20, y: before[1], buttons: 1, shiftKey: true, wheel: {deltaY: -200}});
        follows(40);

        renderer.flyTo({index: 1, duration: 1000});
        renderer.flightPlan.start = performance.now() - 500;
        renderer.stepFlight();
        follows(60)
    });

    test('after any pan the grabbed point is under the pointer: nodes on and off the target plane, their drawn edge, and empty ground', () => {
        renderer.context = createContext(800, 400);
        renderer.updateSize({width: 800, height: 400});

        for (const view of [null, {height: 800, width: 1600, x: 300, y: 150}]) {
            renderer.setView(view);

            for (const dist of [4, 8, 20]) {
                for (const [yaw, pitch] of [[0, 0], [1.1, 0.4], [-0.8, -0.7]]) {
                    for (const [node, edge] of [[[0, 0, 0], 0], [[0.6, 0.3, 1], 0], [[-0.5, 0.2, -1], 0], [[0.3, -0.2, 0.8], 0.9], [null, 0]]) {
                        const {css} = renderer.picture, target = [0, 0, 0];

                        renderer.setScene({positions: node ?? [0, 500, 0], sizes: [60]});
                        Object.assign(renderer.camera, {dist, pitch, target, yaw});

                        const M    = renderer.matrix(false),
                            depth  = node && GraphScene.clipDepth(M, node) / dist,
                            radius = node && GraphScene.pointSize({depth, floor: 0, scale: renderer.pointScale(), size: 60}) / 2 * css.width / renderer.picture.width,
                            point  = node ? GraphScene.project(M, ...node, css.width, css.height) : [css.width / 2 + 60, css.height / 2 - 40],
                            x      = point[0] + edge * (radius ?? 0) - (css.x ?? 0),
                            y      = point[1] - (css.y ?? 0);

                        renderer.updateMouseState({leave: true});
                        renderer.updateMouseState({x, y, button: 0, buttons: 1, shiftKey: true, down: true});

                        const grabbed = renderer.panAnchor, at = GraphScene.project(M, ...grabbed, css.width, css.height);

                        expect(at[0]).toBeCloseTo(x + (css.x ?? 0), 1);
                        expect(at[1]).toBeCloseTo(y + (css.y ?? 0), 1);
                        // the grabbed point lies as deep as the node drawn there, or as the target without one
                        expect(GraphScene.clipDepth(M, grabbed) / dist).toBeCloseTo(depth ?? 1, 3);

                        renderer.updateMouseState({x: x + 120, y: y - 70, buttons: 1, shiftKey: true});

                        const after = GraphScene.project(renderer.matrix(false), ...(node ?? grabbed), css.width, css.height);

                        expect(after[0] - point[0]).toBeCloseTo(120, 0);
                        expect(after[1] - point[1]).toBeCloseTo(-70, 0)
                    }
                }
            }
        }

        renderer.setView(null)
    });

    test('at the far level a grabbed cluster centroid follows the pointer', () => {
        renderer.context = createContext(400, 200);
        renderer.updateSize({width: 400, height: 200});
        renderer.setScene({clusters: [0, 0, 1, 1], positions: [1, 0, 2, 1, 0.2, 2, -1, 0, -2, -1, 0.2, -2]});
        expect(renderer.getLodLevel()).toBe('far');

        const {centroids} = renderer.scene.lod;

        for (const cluster of [0, 1]) {
            const centroid = [...centroids.subarray(cluster * 3, cluster * 3 + 3)],
                before     = GraphScene.project(renderer.matrix(false), ...centroid, 400, 200);

            renderer.updateMouseState({leave: true});
            renderer.updateMouseState({x: before[0], y: before[1], button: 1, buttons: 4, down: true});
            renderer.updateMouseState({x: before[0] + 50, y: before[1] + 10, buttons: 4});

            const after = GraphScene.project(renderer.matrix(false), ...centroid, 400, 200);

            expect(after[0] - before[0]).toBeCloseTo(50, 1);
            expect(after[1] - before[1]).toBeCloseTo(10, 1)
        }
    });

    test('beyond the reach of a click, a pan grabs the disc drawn on top; within it, the node a click picks', () => {
        renderer.context = createContext(400, 400);
        renderer.updateSize({width: 400, height: 400});

        for (const positions of [[0, 0, 2, 0, 0, -2], [0, 0, -2, 0, 0, 2]]) {
            renderer.setScene({positions, sizes: [80, 80]});
            Object.assign(renderer.camera, {dist: 6, yaw: 0, pitch: 0, target: [0, 0, 0]});

            const M = renderer.matrix(false), top = GraphScene.clipDepth(M, positions.slice(3));

            expect(GraphScene.clipDepth(M, renderer.grabPoint({x: 222, y: 200}))).toBeCloseTo(top, 3)
        }

        // the second disc covers the first node's centre, and a click there still picks the first
        renderer.setScene({positions: [0, 0, 1, 0.4, 0, -1], sizes: [80, 200]});
        Object.assign(renderer.camera, {dist: 6, yaw: 0, pitch: 0, target: [0, 0, 0]});

        const M = renderer.matrix(false), [x, y] = GraphScene.project(M, 0, 0, 1, 400, 400);

        expect(renderer.pick({x, y})).toBe(0);
        expect(GraphScene.clipDepth(M, renderer.grabPoint({x, y}))).toBeCloseTo(GraphScene.clipDepth(M, [0, 0, 1]), 3)
    });

    test('a grabbed node that a zoom leaves at the near plane no longer holds the pan', () => {
        renderer.context = createContext(400, 200);
        renderer.updateSize({width: 400, height: 200});
        renderer.setScene({positions: [0.4, 0, 2]});
        Object.assign(renderer.camera, {dist: 6, yaw: 0, pitch: 0, target: [0, 0, 0]});

        const [x, y] = GraphScene.project(renderer.matrix(false), 0.4, 0, 2, 400, 200);

        renderer.updateMouseState({x, y, button: 1, buttons: 4, down: true});
        renderer.camera.dist = 2.02;

        const target = [...renderer.camera.target];

        renderer.updateMouseState({x: x + 100, y, buttons: 4});
        expect(GraphScene.project(renderer.matrix(false), ...target, 400, 200)[0] - 200).toBeCloseTo(100, 0)
    });

    test('a scene replaced or cleared in the middle of a pan leaves no point of the old one behind', () => {
        renderer.context = createContext(400, 200);
        renderer.updateSize({width: 400, height: 200});
        renderer.setScene({positions: [0, 0, 0, 1, 1, 0]});
        // facing the scenes, the old point stays in front of the camera and would hold the pan
        Object.assign(renderer.camera, {pitch: 0, yaw: 0});
        renderer.updateMouseState({x: 200, y: 100, button: 1, buttons: 4, down: true});
        expect(renderer.panAnchor).not.toBeNull();

        renderer.setScene({positions: [100, 0, 0, 101, 1, 0]});

        const before = [...renderer.camera.target];

        renderer.updateMouseState({x: 201, y: 100, buttons: 4});
        expect(Math.hypot(...renderer.camera.target.map((value, axis) => value - before[axis]))).toBeLessThan(0.1);

        renderer.context.canvas.removeEventListener = () => {};
        renderer.clearGraph();
        expect(renderer.panAnchor).toBeNull()
    });

    test('a pan recomputes grabbed depth after a flight advances', () => {
        renderer.context = createContext(400, 200);
        renderer.updateSize({width: 400, height: 200});
        renderer.setScene({positions: [0, 0, 2]});
        Object.assign(renderer.camera, {dist: 6, yaw: 0, pitch: 0, target: [0, 0, 0]});
        renderer.updateMouseState({x: 200, y: 100, button: 0, buttons: 1, shiftKey: true, down: true});
        renderer.camera.dist = 4;
        const before = GraphScene.project(renderer.matrix(false), 0, 0, 2, 400, 200);
        renderer.updateMouseState({x: 280, y: 100, buttons: 1, shiftKey: true});
        const after = GraphScene.project(renderer.matrix(false), 0, 0, 2, 400, 200);
        expect(after[0] - before[0]).toBeCloseTo(80, 2)
    });

    test('Shift engages pan after primary down and another button release keeps its anchor', () => {
        renderer.context = createContext(400, 200);
        renderer.updateSize({width: 400, height: 200});
        renderer.setScene({positions: [0, 0, 2]});
        Object.assign(renderer.camera, {dist: 6, yaw: 0, pitch: 0, target: [0, 0, 0]});
        renderer.updateMouseState({x: 200, y: 100, button: 0, buttons: 1, down: true});
        renderer.updateMouseState({x: 240, y: 100, buttons: 1, shiftKey: true});
        renderer.updateMouseState({x: 240, y: 100, button: 1, buttons: 1, shiftKey: true, up: true});
        renderer.updateMouseState({x: 280, y: 100, buttons: 1, shiftKey: true});
        const after = GraphScene.project(renderer.matrix(false), 0, 0, 2, 400, 200);
        expect(after[0]).toBeCloseTo(280, 2)
    });

    test('custom pan buttons disable secondary pan and Shift-primary orbits when disabled', () => {
        renderer.context = createContext(400, 200);
        renderer.updateSize({width: 400, height: 200});
        renderer.setScene({positions: [0, 0, 0, 2, 1, 0]});
        renderer.panButtons = {buttons: 4, shiftPrimary: false};
        const target = [...renderer.camera.target], yaw = renderer.camera.yaw;

        renderer.updateMouseState({x: 10, y: 10, button: 2, buttons: 2, down: true});
        renderer.updateMouseState({x: 30, y: 10, buttons: 2});
        expect(renderer.camera.target).toEqual(target);
        expect(renderer.camera.yaw).toBe(yaw);

        renderer.updateMouseState({x: 30, y: 10, button: 2, buttons: 0, up: true});
        renderer.updateMouseState({x: 30, y: 10, button: 0, buttons: 1, shiftKey: true, down: true});
        renderer.updateMouseState({x: 50, y: 10, buttons: 1, shiftKey: true});
        expect(renderer.camera.target).toEqual(target);
        expect(renderer.camera.yaw).not.toBe(yaw)
    });

    test('a press at a new position does not move the camera or interrupt a flight', () => {
        renderer.context = createContext(400, 200);
        renderer.updateSize({width: 400, height: 200});
        renderer.setScene({positions: [0, 0, 0, 2, 1, 0]});
        renderer.updateMouseState({x: 10, y: 10, buttons: 0});
        renderer.flyTo({index: 0, duration: 1000});
        const before = {...renderer.camera, target: [...renderer.camera.target]}, flight = renderer.flightPlan;

        renderer.updateMouseState({x: 100, y: 80, button: 0, buttons: 1, shiftKey: true, down: true});

        expect(renderer.camera).toEqual(before);
        expect(renderer.flightPlan).toBe(flight)
    });
});

test.describe('Neo.canvas.GraphScene — the level of detail', () => {
    let renderer;

    /**
     * Three clusters with sparse ids along the x axis, two nodes each; one own edge per cluster and three
     * edges between them, two of those joining the same pair.
     * @returns {Object}
     */
    const clusteredScene = () => ({
        clusters : [7, 7, 3, 3, 9, 9],
        edges    : [0, 1,  2, 3,  1, 2,  3, 4,  0, 2,  4, 5],
        positions: [-2.2, 0, 0,  -1.8, 0, 0,  -0.2, 0, 0,  0.2, 0, 0,  1.8, 0, 0,  2.2, 0, 0],
        windowId : 'window-1'
    });

    test.beforeEach(() => {
        renderer = Neo.create(GraphScene);
        // no frame is scheduled: the level and the draw plan are what these arms read
        renderer.isPaused = true;
        renderer.context  = createContext(400, 200);
        renderer.updateSize({width: 400, height: 200, devicePixelRatio: 1})
    });

    test.afterEach(() => {
        renderer.destroy()
    });

    test('a clustered scene groups each cluster\'s own edges into one range and bundles the pairs between clusters', () => {
        const {edges, lod} = renderer.normalizeScene(clusteredScene());

        expect(lod.ids, 'dense indices follow first sight').toEqual([7, 3, 9]);
        expect(Array.from(lod.ranges), 'one start, count pair of edge indices per cluster').toEqual([0, 2,  2, 2,  4, 2]);
        expect(Array.from(edges), 'own edges first, cluster by cluster, then the edges between').toEqual([0, 1,  2, 3,  4, 5,  1, 2,  3, 4,  0, 2]);
        expect(Array.from(lod.bundles), 'one line per connected cluster pair').toEqual([0, 1,  1, 2]);
        expect(Array.from(lod.weights), 'and the edges each stands for').toEqual([2, 1]);
        expect(Array.from(lod.centroids.slice(0, 3))).toEqual([-2, 0, 0]);
        expect(lod.sizes[0], 'two members of size 16').toBeCloseTo(16 * Math.SQRT2)
    });

    test('a clusters array that does not fit the nodes is refused with both lengths', () => {
        expect(() => renderer.normalizeScene({...clusteredScene(), clusters: [1, 2, 3]})).toThrow(/6 nodes need 6 cluster ids, got 3/)
    });

    test('the camera distance picks the level against the fitted distance; a forced level wins; no clusters draw in full', () => {
        renderer.setScene(clusteredScene());

        const fitted = renderer.fittedDistance, at = ratio => {renderer.camera.dist = fitted * ratio; return renderer.getLodLevel()};

        expect(at(1),    'the fitted overview is far').toBe('far');
        expect(at(0.7)).toBe('mid');
        expect(at(0.5)).toBe('near');

        renderer.lodLevel = 'full';
        expect(renderer.getLodLevel()).toBe('full');
        expect(renderer.getLodPlan().edgesDrawn, 'full draws every edge').toBe(6);

        renderer.lodLevel = null;
        renderer.setScene({positions: [0, 0, 0,  1, 0, 0], edges: [0, 1], windowId: 'window-1'});
        expect(renderer.getLodLevel(), 'a scene without clusters').toBe('full');
        expect(renderer.getStats().lod).toBeNull()
    });

    test('near draws the own edges of the clusters nearest the camera target, and the stats count what is drawn', () => {
        renderer.setScene(clusteredScene());
        renderer.lod    = {...renderer.lod, nearClusters: 1};
        // the target on cluster 9's centroid
        renderer.camera = {...renderer.camera, dist: renderer.fittedDistance * 0.5, pitch: 0, target: [2, 0, 0], touched: true, yaw: 0};

        expect(renderer.getStats().lod).toEqual({bundles: 2, clusters: 3, edgesDrawn: 3, level: 'near', near: [2]});

        renderer.camera.dist = renderer.fittedDistance;
        expect(renderer.getStats().lod, 'far draws the bundles only').toEqual({bundles: 2, clusters: 3, edgesDrawn: 2, level: 'far', near: []})
    });

    test('an orbit around an unmoved target keeps the near clusters, wherever the eye passes', () => {
        renderer.setScene(clusteredScene());
        renderer.lod    = {...renderer.lod, nearClusters: 1};
        // the target on cluster 3; yaw -π/2 puts the eye beside cluster 9 (+x), yaw π/2 beside cluster 7 (-x)
        renderer.camera = {...renderer.camera, dist: renderer.fittedDistance * 0.5, pitch: 0, target: [0, 0, 0], touched: true, yaw: -Math.PI / 2};

        expect(renderer.getLodPlan().near, 'the eye beside cluster 9').toEqual([1]);

        renderer.camera.yaw = Math.PI / 2;
        expect(renderer.getLodPlan().near, 'the eye beside cluster 7').toEqual([1])
    });

    test('a level change uploads nothing, and at the far level no node answers a pick', () => {
        let uploads = 0;

        renderer.setScene(clusteredScene());

        const upload = renderer.upload;

        renderer.upload = () => {uploads++; upload.call(renderer)};

        const [x, y] = GraphScene.project(renderer.matrix(), -2.2, 0, 0, 400, 200);

        expect(renderer.getLodLevel()).toBe('far');
        expect(renderer.pick({x, y}), 'far draws centroids, not nodes').toBe(-1);

        renderer.camera.dist = renderer.fittedDistance * 0.7;

        const [mx, my] = GraphScene.project(renderer.matrix(), -2.2, 0, 0, 400, 200);

        expect(renderer.pick({x: mx, y: my}), 'mid draws the nodes').toBe(0);

        renderer.lodLevel    = 'near';
        renderer.camera.dist = renderer.fittedDistance * 0.5;
        renderer.getStats();

        expect(uploads, 'levels choose draw ranges only').toBe(0)
    });
});

test.describe('Neo.canvas.GraphScene — the near look', () => {
    let renderer;

    /**
     * A dense read: nodes spread through the cube around the origin by a seeded generator, in 64 clusters, each
     * named after its index.
     * @param {Number} [count=100000]
     * @returns {Object}
     */
    const denseScene = (count = 100000) => {
        const positions = new Float32Array(count * 3), clusters = new Uint32Array(count), texts = [];
        let   seed      = 7;

        const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;

        for (let node = 0; node < count; node++) {
            positions.set([random() * 2 - 1, random() * 2 - 1, random() * 2 - 1], node * 3);
            clusters[node] = node % 64;
            texts.push(`node ${node}`)
        }

        return {clusters, names: {texts}, positions, sizes: new Float32Array(count).fill(0.4), windowId: 'window-1'}
    };

    /**
     * Puts the camera at a multiple of the fitted distance, its target on a node.
     * @param {Number} ratio
     * @param {Number} [node=0]
     */
    const lookAt = (ratio, node = 0) => {
        const {positions} = renderer.scene;

        renderer.camera = {...renderer.camera, dist: renderer.fittedDistance * ratio, target: Array.from(positions.subarray(node * 3, node * 3 + 3)), touched: true}
    };

    /**
     * The squared distance between a node and a point.
     * @param {Number} node
     * @param {Number[]} point
     * @returns {Number}
     */
    const distance = (node, [x, y, z]) => {
        const {positions} = renderer.scene;

        return (positions[node * 3] - x) ** 2 + (positions[node * 3 + 1] - y) ** 2 + (positions[node * 3 + 2] - z) ** 2
    };

    test.beforeEach(() => {
        renderer = Neo.create(GraphScene);
        // no frame is scheduled: what a frame would draw is what these arms read
        renderer.isPaused = true;
        renderer.context  = createContext(1200, 800);
        renderer.updateSize({width: 1200, height: 800, devicePixelRatio: 1});
        // this runtime has no 2D context to measure with: seven pixels a character
        renderer.measureNames = texts => texts.map(text => 7 * text.length)
    });

    test.afterEach(() => {
        renderer.surfaces = null;
        renderer.destroy()
    });

    test('a name crossing a seam wins the same collision in both parts', () => {
        renderer.setScene({positions: [0, 0, 0,  0, 0, 0], names: {texts: ['crossing', 'hidden']}});
        renderer.camera.dist *= 0.5;
        renderer.camera.touched = true;

        const [whole] = renderer.frameLabels().names;

        renderer.updateSize({width: 600, height: 800});

        for (const x of [0, 600]) {
            renderer.setView({height: 800, width: 1200, x, y: 0});
            expect(renderer.frameLabels().names).toEqual([{...whole, centre: [600 - x, whole.centre[1]], point: [600 - x, 400]}])
        }
    });

    test('names pair one text with every node, a missing one empty, and settle with their colours; a count that does not fit is refused', () => {
        const {names} = renderer.normalizeScene({positions: [0, 0, 0,  1, 1, 1], names: {texts: ['a', null], color: '#123456'}});

        expect(names).toEqual({color: '#123456', outline: '#000000', texts: ['a', '']});
        expect(renderer.normalizeScene({positions: [0, 0, 0]}).names).toBeNull();
        expect(() => renderer.normalizeScene({positions: [0, 0, 0], names: {texts: []}})).toThrow(/1 nodes need 1 names, got 0/)
    });

    test('the nearest nodes come nearest first, as many as asked, among those admitted', () => {
        const positions = Float32Array.from([5, 0, 0,  1, 0, 0,  3, 0, 0,  2, 0, 0,  4, 0, 0]), target = [0, 0, 0];

        expect(GraphScene.nearestNodes({limit: 3, positions, target})).toEqual([1, 3, 2]);
        expect(GraphScene.nearestNodes({accept: node => node !== 3, limit: 3, positions, target})).toEqual([1, 2, 4]);
        expect(GraphScene.nearestNodes({limit: 0, positions, target})).toEqual([])
    });

    test('a name keeps its cell while drawn; a new one takes a free cell, then the one drawn longest ago, never one its own frame draws', () => {
        const table = GraphScene.nameCells(2);

        expect(GraphScene.claimCells(table, [7, 8])).toEqual({cells: [0, 1], fresh: [0, 1]});
        expect(GraphScene.claimCells(table, [8])).toEqual({cells: [1], fresh: []});
        expect(GraphScene.claimCells(table, [9]), '7 was drawn longest ago').toEqual({cells: [0], fresh: [0]});
        expect(GraphScene.claimCells(table, [10, 9, 11]), 'three names, two cells: the third finds none this frame').toEqual({cells: [1, 0, null], fresh: [1]});
        expect(table.evictions).toBe(2);
        expect([...table.cellOf]).toEqual([[9, 0], [10, 1]])
    });

    test('a node draws at least the floor at the camera\'s target closer than near, as sent beyond the band, rising evenly in the wheel\'s travel across it, and still reads its depth', () => {
        renderer.setScene(denseScene(1000));
        renderer.nearStyle = {...renderer.nearStyle, floor: 6};

        const
            {fade} = renderer.nearStyle,
            {near} = renderer.lod,
            drawn  = ratio => {
                lookAt(ratio);
                return GraphScene.pointSize({depth: 1, floor: renderer.nearFloor(), scale: 1, size: 0.4})
            };

        expect(drawn(near * 0.5), 'closer than near: the floor').toBe(6);
        expect(drawn(near * fade * 1.01), 'beyond the band: the size as sent').toBeCloseTo(0.4, 6);

        // the band from its outer edge in to near, in equal steps of the wheel's (logarithmic) travel
        [1, 0.8, 0.6, 0.4, 0.2, 0].map(step => drawn(near * fade ** step)).forEach((size, step) => {
            expect(size, `step ${step} of the band`).toBeCloseTo([0.4, 1.2, 2.4, 3.6, 4.8, 6][step], 6)
        });

        expect(GraphScene.pointSize({depth: 2, floor: 6, scale: 1, size: 0.4}), 'a node behind the target draws smaller').toBe(3);
        expect(GraphScene.pointSize({depth: 1, floor: 0, scale: 2, size: 5}), 'no floor: the size on the surface\'s scale').toBe(10);

        renderer.updateSize({width: 1200, height: 800, devicePixelRatio: 2});
        lookAt(near * 0.5);

        expect(renderer.nearFloor(), 'the floor counts CSS pixels').toBe(12);
        expect(renderer.getStats()).toMatchObject({names: null, near: {floor: 12, share: 1}})
    });

    test('the names fade in across the same band: none beyond it, half there halfway, whole from near in; a clustered scene\'s forced level shows the look whole or not at all', () => {
        renderer.setScene(denseScene(1000));

        const
            {fade} = renderer.nearStyle,
            {near} = renderer.lod,
            at     = ratio => {
                lookAt(ratio);
                return renderer.frameLabels()
            },
            half   = at(near * Math.sqrt(fade));

        expect(at(near * fade * 1.01)).toMatchObject({names: [], share: 0});
        expect(half.share, 'the names\' opacity halfway along the band').toBeCloseTo(0.5, 6);
        expect(half.names.length).toBeGreaterThan(0);
        expect(at(near * 0.5).share).toBe(1);
        expect(GraphScene.nearShare({fade: 1, near, ratio: near * 1.01}), 'no band: the look switches at near').toBe(0);

        renderer.lodLevel = 'far';
        lookAt(near * 0.5);
        expect(renderer.getNearShare()).toBe(0);

        renderer.lodLevel = 'near';
        lookAt(1);
        expect(renderer.getNearShare()).toBe(1)
    });

    test('closer than near, a dense read names at most the labels a frame draws: the nodes nearest the target that place, nearest first, each clear of its point as drawn; a new target names others, and the atlas stays within its cells', () => {
        renderer.setScene(denseScene());
        // wider than the lift, so the drawn radius is what lifts the names
        renderer.nearStyle = {...renderer.nearStyle, floor: 20};

        const
            {lift, max} = renderer.labelStyle,
            names       = node => {
                lookAt(0.1, node);
                return renderer.frameLabels().names
            },
            first       = names(0),
            {target}    = renderer.camera,
            nearest     = GraphScene.nearestNodes({limit: renderer.nearStyle.candidates, positions: renderer.scene.positions, target}),
            sorted      = Array.from({length: renderer.scene.count}, (item, node) => node).sort((a, b) => distance(a, target) - distance(b, target));

        expect(nearest, 'the candidates are the nearest of a full sort').toEqual(sorted.slice(0, nearest.length));
        expect(first.length, 'names place').toBeGreaterThan(5);
        expect(first.length).toBeLessThanOrEqual(max);
        expect(first.every(({node}) => nearest.includes(node)), 'each named node is a candidate').toBe(true);
        expect(first.every(({node}, index) => !index || distance(node, target) >= distance(first[index - 1].node, target)), 'nearest first').toBe(true);
        expect(first.some(({radius}) => radius > lift), 'the floor draws points wider than the lift').toBe(true);
        expect(first.every(({box, centre, point, radius}) => centre[1] + box[1] / 2 <= point[1] - Math.max(lift, radius) + 1e-6), 'no name hides its point').toBe(true);

        renderer.labelStyle = {...renderer.labelStyle, max: 4};
        expect(names(0).length, 'the most a frame draws binds').toBe(4);
        renderer.labelStyle = {...renderer.labelStyle, max};

        expect(names(99999).some(({node}) => first.some(name => name.node === node)), 'a new target names other nodes').toBe(false);

        // the atlas's cells over frames that sweep the target through the read: twice the labels a frame draws
        const table = GraphScene.nameCells(2 * max);

        [0, 25000, 50000, 75000, 99999].forEach(node => {
            expect(GraphScene.claimCells(table, names(node).map(name => name.node)).cells, `every name finds a cell at node ${node}`).not.toContain(null)
        });

        expect(table.cellOf.size, 'the names resident never outnumber the cells').toBe(2 * max);
        expect(table.evictions, 'the names drawn longest ago made room').toBeGreaterThan(0)
    });

    test('a scene label clears its point as the floor enlarges it, and sits as before at the default floor', () => {
        const {names, ...scene} = denseScene(1000);

        renderer.setScene({...scene, labels: {nodes: [0], texts: ['a']}});
        // the atlas uploadLabels measures, without a GL context
        renderer.surfaces = {labels: {boxes: [[30, 20]], origins: [[0, 0]], ratio: 1}};
        // the target on node 0, closer than near: the look has arrived, and node 0 sits at depth 1
        lookAt(0.3, 0);

        const
            {lift}   = renderer.labelStyle,
            labelled = () => renderer.frameLabels().own[0],
            plain    = labelled();

        expect(plain.centre[1] + plain.box[1] / 2, 'the default floor: the lower edge lift above the point').toBeCloseTo(plain.point[1] - lift, 6);

        renderer.nearStyle = {...renderer.nearStyle, floor: 20};

        const floored = labelled();

        // 20 px drawn at depth 1 dwarfs the node's own 0.4 × 2 px: a radius of 10, beyond the lift of 6
        expect(floored.centre[1] + floored.box[1] / 2, 'the lower edge clears the floored point').toBeLessThanOrEqual(floored.point[1] - 10 + 1e-6)
    });

    test('a scene without names draws as before: no names and no floor at any distance, and its own labels placed as the pipeline always placed them', () => {
        const {names, ...scene} = denseScene(1000);

        renderer.setScene({...scene, labels: {nodes: [0, 1, 2], texts: ['a', 'b', 'c']}});
        // the atlas uploadLabels measures, without a GL context
        renderer.surfaces = {labels: {boxes: [[30, 20], [30, 20], [30, 20]], origins: [[0, 0], [30, 0], [60, 0]], ratio: 1}};

        let placedAny = false;

        for (const ratio of [1, 0.6, 0.1]) {
            lookAt(ratio);

            const
                frame    = renderer.frameLabels(),
                M        = renderer.matrix(),
                {labels} = renderer.scene,
                {boxes}  = renderer.surfaces.labels,
                points   = GraphScene.labelAnchors({lod: renderer.getLodLevel() === 'far' ? renderer.scene.lod : null, nodes: labels.nodes, positions: renderer.scene.positions}),
                anchors  = Array.from(labels.nodes, (node, label) => GraphScene.project(M, points[label * 3], points[label * 3 + 1], points[label * 3 + 2], 1200, 800)),
                placed   = GraphScene.placeLabels({anchors: GraphScene.labelCentres({anchors, boxes, lift: 6}), boxes, gap: 4, height: 800, max: 30, width: 1200});

            expect(frame.names, `no names at ${ratio}`).toEqual([]);
            expect(frame.own.map(({label}) => label), `the own labels at ${ratio}`).toEqual(placed);
            expect(renderer.nearFloor(), `no floor at ${ratio}`).toBe(0);
            placedAny ||= placed.length > 0
        }

        expect(placedAny, 'the comparison saw placed labels').toBe(true)
    });
});

test.describe('Neo.canvas.GraphScene — focus', () => {
    // 0 - 1 - 2 - 3 and 0 - 4; 5 stands alone; 6 - 7 apart from the rest
    const
        edges     = Uint32Array.from([0, 1,  1, 2,  2, 3,  0, 4,  6, 7]),
        adjacency = GraphScene.adjacency({count: 8, edges});

    let renderer;

    test.beforeEach(() => {
        renderer = Neo.create(GraphScene);
        // no frame is scheduled and nothing uploads: the focus state is what these arms read
        renderer.isPaused = true
    });

    test.afterEach(() => {
        renderer.destroy()
    });

    test('the adjacency lists each node\'s neighbours from both ends of its edges', () => {
        const neighbours = node => [...adjacency.targets.subarray(adjacency.offsets[node], adjacency.offsets[node + 1])].sort();

        expect([0, 1, 2, 3, 4, 5, 6, 7].map(neighbours)).toEqual([[1, 4], [0, 2], [1, 3], [2], [0], [], [7], [6]])
    });

    test('depth 1 and 2 hold the nodes within that many edges, nearer rings first; a node without neighbours holds itself', () => {
        const around = (nodes, depth) => [...GraphScene.neighbourhood({adjacency, depth, nodes})];

        expect(around([0], 1)).toEqual([0, 1, 4]);
        expect(around([0], 2)).toEqual([0, 1, 4, 2]);
        expect(around([0], 0), 'depth 0: the nodes themselves').toEqual([0]);
        expect(around([5], 2), 'no neighbours').toEqual([5]);
        expect(around([0, 6], 1), 'two seeds, each ring in their order').toEqual([0, 6, 1, 4, 7]);
        expect(around([99, -1, 1.5], 1), 'indices the graph lacks are left out').toEqual([])
    });

    test('a path is the shortest way from one node to the other; two nodes without a connection answer an empty path, no error', () => {
        const path = (from, to) => [...GraphScene.shortestPath({adjacency, from, to})];

        expect(path(3, 4)).toEqual([3, 2, 1, 0, 4]);
        expect(path(4, 3), 'and back').toEqual([4, 0, 1, 2, 3]);
        expect(path(2, 2)).toEqual([2]);
        expect(path(0, 6), 'apart').toEqual([]);
        expect(path(0, 5), 'alone').toEqual([]);
        expect(path(0, 99), 'a node the graph lacks').toEqual([])
    });

    test('the beads sample a per-node array along each leg, so a bead between a bright and a dimmed node dims halfway', () => {
        const
            paths = [Uint32Array.from([0, 1, 2]), Uint32Array.from([3])],
            pairs = Float32Array.from([0, 0,  0, 1,  0, 1,  0, 0]);

        expect([...GraphScene.sampleLegs({beadsPerLeg: 2, paths, values: pairs, width: 2})], 'two legs, two beads each; a lone node has no leg')
            .toEqual([0, 0.25,  0, 0.75,  0, 1,  0, 1]);
        expect([...GraphScene.sampleLegs({beadsPerLeg: 1, paths: [Uint32Array.from([0, 1])], values: Float32Array.from([0, 0, 0,  2, 4, 6]), width: 3})])
            .toEqual([1, 2, 3])
    });

    test('a depth-2 answer in 100k nodes and a million edges stays under 50 ms, the adjacency included', () => {
        const count = 100000, pairs = new Uint32Array(2000000);
        let   seed  = 11;

        for (let i = 0; i < pairs.length; i++) {
            seed     = seed * 16807 % 2147483647;
            pairs[i] = seed % count
        }

        const time = focus => {
            const start = performance.now(), answer = renderer.setFocus(focus);

            return {answer, ms: performance.now() - start}
        };

        // The best of a few, since another process can take the machine away from any single one. A new scene searches
        // a focus it finds at once, so none is set: then the first search builds the adjacency, the next one reuses it
        const runs = Array.from({length: 6}, () => {
            renderer.setFocus(null);
            renderer.setScene({edges: pairs, positions: new Float32Array(count * 3)});
            expect(renderer.scene.adjacency, 'left to the first search').toBeUndefined();

            return {first: time({depth: 2, nodes: [0]}), next: time({depth: 2, nodes: [1]})}
        });

        const best = name => Math.min(...runs.map(run => run[name].ms));

        test.info().annotations.push({type: 'depth-2 focus, 100k nodes, 1M edges', description: `first ${best('first').toFixed(1)} ms, next ${best('next').toFixed(1)} ms`});

        expect(runs[0].first.answer.length, 'about 1 + 20 + 400 nodes').toBeGreaterThan(300);
        expect(best('first')).toBeLessThan(50)
    });

    test('setFocus answers the nodes in focus and eases the rest to dimmed; null or the routing key alone ends it', () => {
        renderer.setScene({edges, positions: new Float32Array(8 * 3), windowId: 'window-1'});

        const ends = () => Array.from({length: 8}, (item, node) => renderer.focusDims[node * 2 + 1]);
        const from = () => Array.from({length: 8}, (item, node) => renderer.focusDims[node * 2]);

        expect(renderer.focusDims, 'a scene never focused carries no pairs').toBeNull();

        expect([...renderer.setFocus({nodes: [0], windowId: 'window-1'})]).toEqual([0, 1, 4]);
        expect(ends(), 'the rest is to dim').toEqual([0, 0, 1, 1, 0, 1, 1, 1]);
        expect(from(), 'the first focus eases from nothing dimmed').toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
        expect(renderer.getStats().focus).toEqual({easing: true, nodes: 3});

        // The test owns the clock: between two steps a busy machine loses more time than the share allows
        let time = 1000;

        performance.now = () => time;

        try {
            renderer.stepFocus();
            expect(renderer.focusShare, 'the clock starts at the first step').toBe(0);

            time += renderer.focusStyle.duration / 4;
            renderer.stepFocus();
            expect(renderer.focusShare, 'eased in').toBeCloseTo(0.15625, 5);

            time += renderer.focusStyle.duration / 4;
            renderer.stepFocus();
            expect(renderer.focusShare, 'halfway').toBe(0.5);

            time += renderer.focusStyle.duration;
            renderer.stepFocus();
            expect(renderer.focusShare).toBe(1);
            expect(renderer.focusPlan, 'the last step ends it, so no frame is owed to it').toBeNull()
        } finally {
            delete performance.now
        }

        expect([...renderer.setFocus(null)]).toEqual([]);
        expect(renderer.focused).toBeNull();
        expect(ends(), 'nothing is to dim').toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
        expect(from(), 'from where the nodes stand').toEqual([0, 0, 1, 1, 0, 1, 1, 1]);

        renderer.setFocus({nodes: [6]});
        expect([...renderer.setFocus({windowId: 'window-1'})], 'the routing key alone ends it').toEqual([]);
        expect(renderer.getStats().focus).toBeNull()
    });

    test('a path focus brings the path forward; one without a connection answers nothing and dims nothing', () => {
        renderer.setScene({edges, positions: new Float32Array(8 * 3)});

        expect([...renderer.setFocus({path: [3, 4]})]).toEqual([3, 2, 1, 0, 4]);
        expect([...renderer.setFocus({path: [0, 6]})]).toEqual([]);
        expect(Array.from({length: 8}, (item, node) => renderer.focusDims[node * 2 + 1])).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);

        expect(() => renderer.setFocus({path: [3]})).toThrow(/a focus path names two nodes, got 1/);
        expect(() => renderer.setFocus({depth: -1, nodes: [0]})).toThrow(/a focus depth is a whole number from 0 up, got -1/)
    });

    test('a new scene keeps the focus and searches it again at once; clearGraph drops it', () => {
        renderer.setScene({edges, positions: new Float32Array(8 * 3)});
        renderer.setFocus({nodes: [0]});

        renderer.setScene({edges: [0, 5], positions: new Float32Array(8 * 3)});

        expect([...renderer.focused]).toEqual([0, 5]);
        expect(renderer.focusPlan, 'a new scene lands without easing').toBeNull();
        expect(Array.from({length: 8}, (item, node) => renderer.focusDims[node * 2])).toEqual([0, 1, 1, 1, 1, 0, 1, 1]);

        renderer.clearGraph();
        expect(renderer.focus).toBeNull();
        expect(renderer.focusDims).toBeNull()
    });

    test('with a focus, a neighbour\'s name and label place before a dimmed node\'s that would cover them', () => {
        renderer.context = createContext(1200, 800);
        renderer.updateSize({width: 1200, height: 800, devicePixelRatio: 1});
        // this runtime has no 2D context to measure with: seven pixels a character
        renderer.measureNames = texts => texts.map(text => 7 * text.length);

        // 1 neighbours 0; 2 stands in front of 1, nearer the target, so its name covers 1's
        const
            positions = [0, 0, 0,  0.5, 0, 0,  0.49, 0, 0,  -2, 0, 0],
            look      = () => {renderer.camera = {...renderer.camera, dist: renderer.fittedDistance * 0.5, target: [0, 0, 0], touched: true}},
            placed    = key => renderer.frameLabels()[key].map(label => label.node);

        renderer.setScene({edges: [0, 1], names: {texts: ['centre', 'neighbour', 'bystander', 'far']}, positions});
        look();

        expect(placed('names'), 'without a focus the nearer bystander\'s name wins').toEqual([0, 2]);

        renderer.setFocus({nodes: [0]});
        expect(placed('names'), 'in focus the neighbour\'s name wins').toEqual([0, 1]);

        renderer.setFocus(null);
        renderer.setScene({edges: [0, 1], labels: {nodes: [2, 1], texts: ['bystander', 'neighbour']}, positions});
        // the atlas uploadLabels measures, without a GL context
        renderer.surfaces = {labels: {boxes: [[70, 20], [70, 20]], origins: [[0, 0], [70, 0]], ratio: 1}};
        look();

        expect(placed('own'), 'without a focus the scene\'s first label wins').toEqual([2]);

        renderer.setFocus({nodes: [0]});
        expect(placed('own'), 'in focus the neighbour\'s label wins').toEqual([1]);

        renderer.surfaces = null
    })
});

test.describe('Neo.app.SharedCanvas — the size message', () => {
    test('carries the host\'s devicePixelRatio beside the size and the window', async () => {
        const
            sizes    = [],
            host     = Object.create(SharedCanvas.prototype),
            previous = Neo.config.devicePixelRatio;

        // Own data properties shadow the prototype's config accessors, which need a constructed instance.
        for (const [key, value] of Object.entries({
            canvasId           : 'canvas-1',
            offscreenRegistered: true,
            ready              : async () => {},
            renderer           : {updateSize: async size => {sizes.push(size)}},
            windowId           : 'window-1'
        })) {
            Object.defineProperty(host, key, {value, writable: true})
        }

        Neo.config.devicePixelRatio = 2;

        try {
            await host.updateSize({width: 200, height: 100})
        } finally {
            Neo.config.devicePixelRatio = previous
        }

        expect(sizes).toEqual([{canvasId: 'canvas-1', devicePixelRatio: 2, height: 100, width: 200, windowId: 'window-1'}])
    })
});
