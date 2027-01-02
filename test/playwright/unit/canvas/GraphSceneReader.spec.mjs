/**
 * @file test/playwright/unit/canvas/GraphSceneReader.spec.mjs
 * @summary Unit tests for `Neo.canvas.GraphSceneReader`: bounded `describeScene` (< 4 KB),
 * `'far'` LOD cluster view reporting vs `'mid'`/`'near'` node view reporting, multi-window
 * offset parity with `pick()`, Living Tree birth-time filtering at `time = 0 / mid / 1`,
 * ambiguous/partial name `candidates` and visible `label` matching, undirected `getNeighbours`,
 * and `setCamera` distance clamping + `touched` persistence across resize.
 */
import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'CanvasGraphSceneReaderTest'}});

import {test, expect}         from '@playwright/test';
import Neo                    from '../../../../src/Neo.mjs';
import * as core              from '../../../../src/core/_export.mjs';
import {createClusteredScene} from '../../../../examples/component/graphScene/demoScene.mjs';
import TreeScene              from '../../../../examples/worker/livingTree/canvas/TreeScene.mjs';
import GraphScene             from '../../../../src/canvas/GraphScene.mjs';
import GraphSceneReader       from '../../../../src/canvas/GraphSceneReader.mjs';
import MultiWindowGraphScene  from '../../../../src/canvas/MultiWindowGraphScene.mjs';
import {history}              from '../examples/worker/livingTree/fixtures/history.mjs';

const quiet = target => new Proxy(target, {get: (item, key) => key in item ? item[key] : () => ({})});

class FakeCanvas extends EventTarget {
    constructor(width, height) {
        super();
        Object.assign(this, {height, width})
    }

    getContext(type) {
        if (type === '2d') {
            return this.context ??= quiet({canvas: this, clearRect: () => {}, drawImage: () => {}, measureText: text => ({width: text.length * 7})})
        }

        return this.context ??= quiet({
            canvas           : this,
            MAX_SAMPLES      : 'samples',
            MAX_VIEWPORT_DIMS: 'viewport',
            getExtension     : () => null,
            getParameter     : name => name === 'samples' ? 4 : name === 'viewport' ? [16384, 16384] : 16384
        })
    }
}

const createContext = (width = 800, height = 600) => quiet({
    canvas           : {width, height},
    MAX_VIEWPORT_DIMS: 'viewport',
    getParameter     : () => [16384, 16384],
    viewport         : () => {}
});

const round3 = v => {
    const r = Math.round(v * 1000) / 1000;
    return r === 0 ? 0 : r
};

test.describe('Neo.canvas.GraphSceneReader', () => {
    test('describeScene reports concrete extent, largest, clusters, and far-LOD visible clusters strictly under 4 KB', () => {
        const clustered = createClusteredScene({clusters: 64, edgesPerNode: 10, nodes: 100000, seed: 1});
        const renderer  = Neo.create(GraphScene);

        try {
            renderer.isPaused = true;
            renderer.context  = createContext(800, 600);
            renderer.updateSize({devicePixelRatio: 1, height: 600, width: 800});
            renderer.setScene(clustered);

            expect(renderer.getLodLevel()).toBe('far');
            expect(renderer.pick({x: 400, y: 300})).toBe(-1);

            const desc  = GraphSceneReader.describeScene(renderer);
            const bytes = Buffer.byteLength(JSON.stringify(desc), 'utf8');

            expect(bytes).toBeLessThan(4096);
            expect(desc.counts).toEqual({
                clusters: 64,
                drawn   : 64,
                edges   : 1000000,
                named   : 0,
                nodes   : 100000,
                paths   : 1,
                unnamed : 100000
            });

            // Concrete extent equals GraphScene.boundingSphere
            const expectedSphere = GraphScene.boundingSphere(clustered.positions);
            expect(desc.extent).toEqual({
                center: expectedSphere.center.map(round3),
                radius: round3(expectedSphere.radius)
            });

            // Concrete largest nodes: strictly descending sizes, top matches global max
            let maxSize = -Infinity;
            for (let i = 0; i < clustered.sizes.length; i++) {
                if (clustered.sizes[i] > maxSize) maxSize = clustered.sizes[i]
            }
            expect(desc.largest.length).toBeGreaterThan(0);
            expect(desc.largest[0].size).toBe(round3(maxSize));
            for (let i = 0; i < desc.largest.length; i++) {
                const entry = desc.largest[i];
                expect(entry.size).toBe(round3(clustered.sizes[entry.index]));
                expect(entry.position).toEqual([
                    round3(clustered.positions[entry.index * 3]),
                    round3(clustered.positions[entry.index * 3 + 1]),
                    round3(clustered.positions[entry.index * 3 + 2])
                ]);
                if (i > 0) expect(desc.largest[i - 1].size).toBeGreaterThanOrEqual(entry.size)
            }

            // Concrete clusters: first 63 clusters hold 1563 nodes each, sorted by count desc then id asc
            expect(desc.clusters.length).toBeGreaterThan(0);
            expect(desc.clusters[0]).toMatchObject({count: 1563, id: 0});
            expect(desc.clusters[0].centroid).toEqual([
                round3(renderer.scene.lod.centroids[0]),
                round3(renderer.scene.lod.centroids[1]),
                round3(renderer.scene.lod.centroids[2])
            ]);

            // At far LOD, view honestly lists clusters in view (NOT 100k nodes!)
            expect(desc.view.lod).toBe('far');
            expect(desc.view.nodes).toEqual([]);
            expect(desc.view.visibleCount).toBeGreaterThan(0);
            expect(desc.view.visibleCount).toBeLessThanOrEqual(64);
            expect(desc.view.clusters.length).toBeGreaterThan(0);
            expect(desc.view.clusters[0]).toMatchObject({
                centroid: expect.any(Array),
                count   : expect.any(Number),
                id      : expect.any(Number)
            });

            // Zooming in to mid LOD switches view from clusters to individual nodes and updates counts.drawn
            renderer.setCamera({dist: renderer.fittedDistance * 0.7});
            expect(renderer.getLodLevel()).toBe('mid');

            const midDesc = GraphSceneReader.describeScene(renderer, {limit: 5});
            expect(midDesc.counts.drawn).toBe(100000);
            expect(midDesc.counts.nodes).toBe(100000);

            const midView = GraphSceneReader.getViewState(renderer, {limit: 5});
            expect(midView.lod).toBe('mid');
            expect(midView.clusters).toBeUndefined();
            expect(midView.visibleCount).toBeGreaterThan(64);
            expect(midView.nodes).toHaveLength(5);

            // Oversized limit still respects strict < 4096 byte cap
            const huge = GraphSceneReader.describeScene(renderer, {limit: 5000});
            expect(Buffer.byteLength(JSON.stringify(huge), 'utf8')).toBeLessThan(4096);
            expect(huge.truncated).toBe(true)
        } finally {
            renderer.destroy()
        }
    });

    test('MultiWindowGraphScene getViewState matches pick() window offsets for both windows', () => {
        const originals = {currentWorker: Neo.currentWorker, OffscreenCanvas: globalThis.OffscreenCanvas};
        Neo.currentWorker          = {canvasWindowMap: {}, isWindowDeparted: () => false};
        globalThis.OffscreenCanvas = FakeCanvas;

        const world = {height: 400, width: 800, x: 0, y: 0};
        const winA  = {canvasId: 'win-a', height: 400, width: 400, windowId: 'w-a', x: 0, y: 0};
        const winB  = {canvasId: 'win-b', height: 400, width: 400, windowId: 'w-b', x: 400, y: 0};

        Neo.currentWorker.canvasWindowMap['win-a'] = {'w-a': new FakeCanvas(400, 400)};
        Neo.currentWorker.canvasWindowMap['win-b'] = {'w-b': new FakeCanvas(400, 400)};

        const scene = Neo.create(MultiWindowGraphScene);

        try {
            scene.isPaused = true;
            scene.setWindows({canvasId: 'desk', pixelRatio: 1, windows: [winA, winB], world});
            // Node 0 on left half (only in win-a), node 1 near right edge of win-b, node 2 near centre of win-b
            // Non-trivial index order so win-b centre-ranking returns [2, 1] rather than input order [1, 2]
            scene.setScene({
                names    : {texts: ['left-only', 'right-edge', 'right-centre']},
                positions: [-2, 0.5, 0,  3.2, 0, 0,  1.9, 0, 0]
            });
            scene.setCamera({dist: 4, pitch: 0, target: [0, 0, 0], touched: true, yaw: 0});

            const M  = scene.matrix(false);
            const p0 = GraphScene.project(M, -2, 0.5, 0, world.width, world.height);
            const p1 = GraphScene.project(M, 3.2, 0, 0, world.width, world.height);
            const p2 = GraphScene.project(M, 1.9, 0, 0, world.width, world.height);

            // Confirm geometry: p0 in [0,400], p1 & p2 in [400,800], p2 closer to win-b centre (600) than p1
            expect(p0[0]).toBeLessThan(400);
            expect(p1[0]).toBeGreaterThan(400);
            expect(p1[0]).toBeLessThan(800);
            expect(p2[0]).toBeGreaterThan(400);
            expect(Math.abs(p2[0] - 600)).toBeLessThan(Math.abs(p1[0] - 600));

            // pick() and getViewState() agree on window membership and window offset
            expect(scene.pick({canvasId: 'win-a', x: p0[0], y: p0[1]})).toBe(0);
            expect(scene.pick({canvasId: 'win-b', x: p2[0] - 400, y: p2[1]})).toBe(2);
            expect(scene.pick({canvasId: 'win-b', x: p0[0], y: p0[1]})).toBe(-1);

            const viewA = GraphSceneReader.getViewState(scene, {canvasId: 'win-a', limit: 10});
            const viewB = GraphSceneReader.getViewState(scene, {canvasId: 'win-b', limit: 10});

            expect(viewA.visibleCount).toBe(1);
            expect(viewA.nodes.map(n => n.index)).toEqual([0]);

            expect(viewB.visibleCount).toBe(2);
            expect(viewB.nodes.map(n => n.index)).toEqual([2, 1])
        } finally {
            scene.clearGraph({canvasId: 'desk'});
            scene.destroy();
            Neo.currentWorker          = originals.currentWorker;
            globalThis.OffscreenCanvas = originals.OffscreenCanvas
        }
    });

    test('TreeScene uses getDrawnPoints() across counts, largest, view, and flyTo according to current time', () => {
        const originals = {currentWorker: Neo.currentWorker, OffscreenCanvas: globalThis.OffscreenCanvas};
        Neo.currentWorker          = {canvasWindowMap: {}, isWindowDeparted: () => false};
        globalThis.OffscreenCanvas = FakeCanvas;

        const desk  = {canvasId: 'tree-a', height: 600, width: 1000, windowId: 'win-a', x: 100, y: 50};
        const frame = {height: 500, width: 400, x: 400, y: 150};
        const world = {height: 600, width: 1000, x: 100, y: 50};

        Neo.currentWorker.canvasWindowMap[desk.canvasId] = {[desk.windowId]: new FakeCanvas(1, 1)};

        const tree = Neo.create(TreeScene);

        try {
            tree.isPaused = true;
            tree.setWindows({canvasId: 'living-tree', frame, pixelRatio: 1, windows: [desk], world});
            tree.setScene(history);

            // At time = 0: zero lights born -> drawn = 0, nodes excludes strand joints & root files, largest = []
            const desc0 = GraphSceneReader.describeScene(tree, {canvasId: desk.canvasId});
            expect(desc0.counts.drawn).toBe(0);
            expect(desc0.counts.nodes).toBe(history.days.length);
            expect(desc0.counts.nodes).toBeLessThan(tree.scene.count);
            expect(desc0.largest).toEqual([]);
            expect(desc0.view.visibleCount).toBe(0);
            expect(desc0.view.nodes).toEqual([]);

            // At time = 4 / 12: only rows 0..3 are born -> counts.drawn = 4, largest & view contain only indices < 4
            tree.setTime(4 / 12);
            const descMid = GraphSceneReader.describeScene(tree, {canvasId: desk.canvasId, limit: 20});
            expect(descMid.counts.drawn).toBe(4);
            expect(descMid.counts.nodes).toBe(history.days.length);
            expect(descMid.largest.length).toBe(4);
            expect(descMid.largest.every(n => n.index < 4)).toBe(true);
            expect(descMid.view.visibleCount).toBeGreaterThan(0);
            expect(descMid.view.visibleCount).toBeLessThanOrEqual(4);
            expect(descMid.view.nodes.every(n => n.index < 4)).toBe(true);

            // Grown position reported for born node matches growPositions(4)
            const grown = tree.growPositions(4);
            const first = descMid.view.nodes[0];
            expect(first.position).toEqual([
                round3(grown[first.index * 3]),
                round3(grown[first.index * 3 + 1]),
                round3(grown[first.index * 3 + 2])
            ]);

            // flyTo targeting unborn light or unborn bough label refuses cleanly with actionable reason and keeps camera still
            const camBefore = {...tree.camera, target: [...tree.camera.target]};
            const flyUnborn = GraphSceneReader.flyTo(tree, {duration: 0, index: 10});
            expect(flyUnborn.moved).toBe(false);
            expect(flyUnborn.reason).toContain('not drawn');
            expect(flyUnborn.reason).toContain('time');
            expect(tree.camera).toEqual(camBefore);

            const flyUnbornBough = GraphSceneReader.flyTo(tree, {duration: 0, name: 'Community'});
            expect(flyUnbornBough.moved).toBe(false);
            expect(flyUnbornBough.reason).toContain('Community');
            expect(flyUnbornBough.reason).toContain('not drawn');
            expect(tree.camera).toEqual(camBefore);

            // flyTo a born light succeeds and flies to its grown position
            const flyBorn = GraphSceneReader.flyTo(tree, {duration: 0, index: 1});
            expect(flyBorn.moved).toBe(true);
            expect(flyBorn.index).toBe(1);
            expect(flyBorn.node.position).toEqual([round3(grown[3]), round3(grown[4]), round3(grown[5])]);

            // At time = 1: all rows born, bough labels born and flyable, strand joints still excluded from counts & flyTo
            tree.setTime(1);
            const descFull = GraphSceneReader.describeScene(tree, {canvasId: desk.canvasId, limit: 20});
            expect(descFull.counts.drawn).toBe(history.days.length);
            expect(descFull.counts.nodes).toBe(history.days.length);
            expect(descFull.largest.every(n => n.index < history.days.length)).toBe(true);
            expect(descFull.view.visibleCount).toBeGreaterThan(descMid.view.visibleCount);

            const found = GraphSceneReader.findNodes(tree, {name: 'Community'});
            expect(found.total).toBe(1);
            expect(found.matches[0].label).toBe('Community');

            const flyBornBough = GraphSceneReader.flyTo(tree, {duration: 0, name: 'Community'});
            expect(flyBornBough.moved).toBe(true);
            expect(flyBornBough.node.label).toBe('Community');

            // Strand joint is never drawn as a node and cannot be flown to
            const flyJoint = GraphSceneReader.flyTo(tree, {duration: 0, index: tree.scene.count - 1});
            expect(flyJoint.moved).toBe(false);
            expect(flyJoint.reason).toContain('not currently drawn')
        } finally {
            tree.clearGraph();
            tree.destroy();
            Neo.currentWorker          = originals.currentWorker;
            globalThis.OffscreenCanvas = originals.OffscreenCanvas
        }
    });

    test('only index is an index, and empty, null, or misspelled findNodes queries return zero matches with a reason', () => {
        const renderer = Neo.create(GraphScene);

        try {
            renderer.isPaused = true;
            renderer.context  = createContext(800, 600);
            renderer.updateSize({devicePixelRatio: 1, height: 600, width: 800});
            renderer.setScene({
                edges    : [0, 1, 1, 2],
                labels   : {nodes: [0], texts: ['Hub']},
                names    : {texts: ['alpha', '', 'gamma']},
                positions: [0, 0, 0,  1, 0, 0,  2, 0, 0]
            });

            // Numeric strings in name NEVER parse as indices (in findNodes, getNeighbours, getPath, or flyTo)
            expect(GraphSceneReader.findNodes(renderer, {name: '#1'})).toEqual({matches: [], total: 0, truncated: false});
            expect(GraphSceneReader.findNodes(renderer, {name: '1'})).toEqual({matches: [], total: 0, truncated: false});
            expect(GraphSceneReader.getNeighbours(renderer, {name: '#1'}).node).toBeNull();
            expect(GraphSceneReader.getPath(renderer, {from: '#0', to: '#2'}).found).toBe(false);
            expect(GraphSceneReader.flyTo(renderer, {duration: 0, name: '#1'}).moved).toBe(false);

            // Explicit {index} resolves unnamed node 1 cleanly
            const byIndex = GraphSceneReader.findNodes(renderer, {index: 1});
            expect(byIndex.total).toBe(1);
            expect(byIndex.matches[0]).toMatchObject({index: 1});

            // Empty string, whitespace, null, undefined, empty object, empty name, and unknown/misspelled keys return 0 matches + reason
            for (const badQuery of ['', '   ', null, undefined, {}, {limit: 5}, {name: ''}, {name: '   '}, {name: null}, {nmae: 'alpha'}, {label: 'Hub'}]) {
                const reply = GraphSceneReader.findNodes(renderer, badQuery);

                expect(reply.matches).toEqual([]);
                expect(reply.total).toBe(0);
                expect(reply.truncated).toBe(false);
                expect(typeof reply.reason).toBe('string');
                expect(reply.reason.length).toBeGreaterThan(0)
            }

            // Misspelled key explicitly names the unknown key in reason
            const typo = GraphSceneReader.findNodes(renderer, {nmae: 'alpha'});
            expect(typo.reason).toContain('nmae')
        } finally {
            renderer.destroy()
        }
    });

    test('ambiguous exact and partial names return bounded candidates, and visible labels are searchable', () => {
        const renderer = Neo.create(GraphScene);

        try {
            renderer.isPaused = true;
            renderer.context  = createContext(800, 600);
            renderer.updateSize({devicePixelRatio: 1, height: 600, width: 800});
            renderer.setScene({
                edges    : [0, 1, 1, 2, 2, 3, 3, 4, 4, 5],
                labels   : {nodes: [0], texts: ['Hub']},
                names    : {texts: ['n0', 'lodash@3', 'lodash@4', 'utils', 'utils', 'react-dom']},
                positions: [0, 0, 0,  1, 0, 0,  2, 0, 0,  3, 0, 0,  4, 0, 0,  5, 0, 0]
            });

            // 1. Visible label 'Hub' matches node 0 even though its name is 'n0'
            const byLabel = GraphSceneReader.findNodes(renderer, {name: 'Hub'});
            expect(byLabel.total).toBe(1);
            expect(byLabel.matches[0]).toMatchObject({index: 0, label: 'Hub', name: 'n0'});

            const labelNeighbours = GraphSceneReader.getNeighbours(renderer, {name: 'Hub'});
            expect(labelNeighbours.node).toMatchObject({index: 0, label: 'Hub', name: 'n0'});
            expect(labelNeighbours.neighbours.map(n => n.name)).toEqual(['lodash@3']);

            // Undirected edge [0, 1]: querying from 1 also returns 0
            const reverseNeighbours = GraphSceneReader.getNeighbours(renderer, {name: 'lodash@3'});
            expect(reverseNeighbours.neighbours.map(n => n.index)).toEqual([0, 2]);

            const labelPath = GraphSceneReader.getPath(renderer, {from: 'Hub', to: 'lodash@4'});
            expect(labelPath.found).toBe(true);
            expect(labelPath.nodes.map(n => n.index)).toEqual([0, 1, 2]);

            const flyLabel = GraphSceneReader.flyTo(renderer, {duration: 0, name: 'Hub'});
            expect(flyLabel.moved).toBe(true);
            expect(flyLabel.index).toBe(0);
            expect(flyLabel.node).toMatchObject({index: 0, label: 'Hub', name: 'n0'});

            // 2. Partial match across lodash@3 and lodash@4 returns candidates without guessing
            const lodashNeighbours = GraphSceneReader.getNeighbours(renderer, {name: 'lodash'});
            expect(lodashNeighbours.node).toBeNull();
            expect(lodashNeighbours.neighbours).toEqual([]);
            expect(lodashNeighbours.candidates.map(c => c.name)).toEqual(['lodash@3', 'lodash@4']);

            const lodashPath = GraphSceneReader.getPath(renderer, {from: 'lodash', to: 'Hub'});
            expect(lodashPath.found).toBe(false);
            expect(lodashPath.from).toBeNull();
            expect(lodashPath.to).toMatchObject({index: 0, label: 'Hub', name: 'n0'});
            expect(lodashPath.candidates.from.map(c => c.name)).toEqual(['lodash@3', 'lodash@4']);
            expect(lodashPath.candidates.to).toBeUndefined();

            const beforeCam = {...renderer.camera, target: [...renderer.camera.target]};
            const flyAmbig  = GraphSceneReader.flyTo(renderer, {duration: 0, name: 'lodash'});
            expect(flyAmbig.moved).toBe(false);
            expect(flyAmbig.node).toBeNull();
            expect(flyAmbig.candidates.map(c => c.name)).toEqual(['lodash@3', 'lodash@4']);
            expect(renderer.camera).toEqual(beforeCam);

            // 3. Duplicate exact name 'utils' returns both candidates instead of picking index 3 silently
            const dupExact = GraphSceneReader.getNeighbours(renderer, {name: 'utils'});
            expect(dupExact.node).toBeNull();
            expect(dupExact.candidates.map(c => c.index)).toEqual([3, 4]);

            // 4. Single partial match without exact ('react' vs 'react-dom') returns candidate instead of silently substituting
            const singlePartial = GraphSceneReader.getNeighbours(renderer, {name: 'react'});
            expect(singlePartial.node).toBeNull();
            expect(singlePartial.candidates.map(c => c.name)).toEqual(['react-dom']);

            // 5. Large candidate fan-out stays bounded under 4 KB with truncated: true
            const manyNames = Array.from({length: 500}, (_, i) => `pkg-shared-module-name-${i}`);
            renderer.setScene({
                names    : {texts: manyNames},
                positions: new Float32Array(500 * 3)
            });

            const fanOut = GraphSceneReader.getNeighbours(renderer, {name: 'pkg-shared'});
            expect(fanOut.node).toBeNull();
            expect(fanOut.truncated).toBe(true);
            expect(fanOut.candidates.length).toBeLessThanOrEqual(GraphSceneReader.constructor.maxCandidates);
            expect(Buffer.byteLength(JSON.stringify(fanOut), 'utf8')).toBeLessThan(4096)
        } finally {
            renderer.destroy()
        }
    });

    test('setCamera defaults touched=true so resize keeps camera, and enforces zoom & pitch clamps', () => {
        const renderer = Neo.create(GraphScene);

        try {
            renderer.isPaused = true;
            renderer.context  = createContext(800, 600);
            renderer.updateSize({devicePixelRatio: 1, height: 600, width: 800});
            renderer.setScene({positions: [-1, 0, 0, 1, 0, 0]});

            const {fittedDistance, zoom} = renderer;
            expect(renderer.camera.touched).toBe(false);

            // Setting camera without touched defaults touched=true and clamps extreme dist & pitch
            renderer.setCamera({dist: 0.001, pitch: 5, target: [0.5, 0.25, 0], yaw: 1.5});
            expect(renderer.camera.touched).toBe(true);
            expect(renderer.camera.dist).toBeCloseTo(fittedDistance * zoom.min, 6);
            expect(renderer.camera.pitch).toBe(1.45);
            expect(renderer.camera.yaw).toBe(1.5);
            expect(renderer.camera.target).toEqual([0.5, 0.25, 0]);

            // Subsequent resize must NOT discard the agent's camera
            renderer.updateSize({devicePixelRatio: 1, height: 400, width: 1000});
            expect(renderer.camera.target).toEqual([0.5, 0.25, 0]);
            expect(renderer.camera.yaw).toBe(1.5);

            // Upper zoom bound and lower pitch bound also clamp
            renderer.setCamera({dist: 99999, pitch: -5});
            expect(renderer.camera.dist).toBeCloseTo(renderer.fittedDistance * zoom.max, 6);
            expect(renderer.camera.pitch).toBe(-1.45);

            // Explicit touched: false allows fit() on next resize
            renderer.setCamera({touched: false});
            expect(renderer.camera.touched).toBe(false);
            renderer.updateSize({devicePixelRatio: 1, height: 600, width: 800});
            expect(renderer.camera.target).toEqual([0, 0, 0])
        } finally {
            renderer.destroy()
        }
    })
});
