/**
 * @file test/playwright/unit/component/GraphScene.spec.mjs
 * @summary Unit tests for `Neo.component.GraphScene`: reactive configs, pre-ready initialization,
 * renderer routing by `canvasId`, public API delegation, drag vs click, hover deduplication and
 * frame coalescing, `cameraChange` settling/deduplication, WebGL2 unsupported fallback,
 * async cancellation on `destroy()`, and the inherited `focus()` method that `graphFocus` leaves intact.
 */
import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'ComponentGraphSceneTest'}});

import {test, expect}         from '@playwright/test';
import {createClusteredScene} from '../../../../examples/component/graphScene/demoScene.mjs';
import Neo                    from '../../../../src/Neo.mjs';
import * as core              from '../../../../src/core/_export.mjs';
import CanvasGraphScene       from '../../../../src/canvas/GraphScene.mjs';
import GraphSceneReader       from '../../../../src/canvas/GraphSceneReader.mjs';
import Component              from '../../../../src/component/Base.mjs';
import Container              from '../../../../src/container/Base.mjs';
import GraphScene             from '../../../../src/component/GraphScene.mjs';

const round3 = v => {
    const r = Math.round(v * 1000) / 1000;
    return r === 0 ? 0 : r
};

/**
 * Creates a spy renderer backed by a real headless `Neo.canvas.GraphScene` and `GraphSceneReader`
 * so component inspection and steering tests exercise the real Canvas Worker contract.
 * @param {Object} [overrides={}]
 * @returns {Object}
 */
function createReaderBackedRenderer(overrides={}) {
    const calls    = [];
    const instance = Neo.create(CanvasGraphScene);

    instance.isPaused = true;
    instance.context  = {
        canvas           : {height: 300, width: 400},
        MAX_VIEWPORT_DIMS: 'viewport',
        getParameter     : () => [16384, 16384],
        viewport         : () => {}
    };
    instance.updateSize({devicePixelRatio: 1, height: 300, width: 400});

    const record = (name, payload) => calls.push({name, payload});

    return {
        calls,
        instance,
        clearGraph   : async payload => {record('clearGraph',    payload); instance.clearGraph(payload)},
        describeScene: async payload => {record('describeScene', payload); return GraphSceneReader.describeScene(instance, payload)},
        findNodes    : async payload => {record('findNodes',     payload); return GraphSceneReader.findNodes(instance, payload)},
        fit          : async payload => {record('fit', payload); instance.flightPlan = null; instance.camera.touched = false; instance.fit()},
        flyTo        : async payload => {
            record('flyTo', payload);
            if (typeof payload.index === 'string' || typeof payload.name === 'string') {
                return GraphSceneReader.flyTo(instance, payload)
            }
            instance.flyTo(payload);
            return {index: payload.index, moved: true}
        },
        frameScene      : async payload => {record('frameScene',       payload); instance.frameScene(payload)},
        getNeighbours   : async payload => {record('getNeighbours',    payload); return GraphSceneReader.getNeighbours(instance, payload)},
        getPath         : async payload => {record('getPath',          payload); return GraphSceneReader.getPath(instance, payload)},
        getStats        : async payload => {record('getStats',         payload); return instance.getStats()},
        getViewState    : async payload => {record('getViewState',     payload); return GraphSceneReader.getViewState(instance, payload)},
        initGraph       : async payload => {record('initGraph',        payload)},
        isSupported     : async payload => {record('isSupported',      payload); return true},
        pause           : async payload => {record('pause',            payload)},
        pick            : async payload => {record('pick',             payload); return instance.pick(payload)},
        resume          : async payload => {record('resume',           payload)},
        setCamera       : async payload => {record('setCamera',        payload); const {canvasId, windowId, ...cam} = payload; instance.setCamera(cam)},
        setFocus        : async payload => {record('setFocus',         payload); const {canvasId, ...rest} = payload; return Array.from(instance.setFocus(rest))},
        setLabelStyle   : async payload => {record('setLabelStyle',    payload)},
        setScene        : async payload => {record('setScene',         payload); const {canvasId, ...rest} = payload; instance.setScene(rest)},
        setSceneStyle   : async payload => {record('setSceneStyle',    payload)},
        setTheme        : async payload => {record('setTheme',         payload)},
        setTime         : async payload => {record('setTime',          payload); instance.setTime(payload.time)},
        updateMouseState: async payload => {record('updateMouseState', payload)},
        updateSize      : async payload => {record('updateSize',       payload); instance.updateSize(payload)},
        whenDrawn       : async payload => {record('whenDrawn',        payload); return true},
        ...overrides
    }
}

/**
 * Creates a spy renderer implementing the `Neo.canvas.GraphSceneRegistry` remote contract.
 * @param {Object} [overrides={}]
 * @returns {Object}
 */
function createMockRenderer(overrides={}) {
    const calls  = [];
    let   camera = {dist: 10, pitch: 0.2, target: [0, 0, 0], yaw: 0.1};

    const record = (name, payload) => calls.push({name, payload});

    return {
        calls,
        get camera() {return camera},
        set camera(val) {camera = val},
        clearGraph   : async payload => {record('clearGraph',    payload)},
        describeScene: async payload => {record('describeScene', payload); return null},
        findNodes    : async payload => {record('findNodes',     payload); return {matches: [], total: 0, truncated: false}},
        fit          : async payload => {
            record('fit', payload);
            camera = {dist: 15, pitch: 0.3, target: [1, 2, 3], yaw: 0.4}
        },
        flyTo        : async payload => {
            record('flyTo', payload);
            camera = {dist: payload.distance ?? 5, pitch: 0.25, target: [payload.index, 0, 0], yaw: 0.5}
        },
        frameScene   : async payload => {
            record('frameScene', payload);
            camera = {dist: 15, pitch: 0.2, target: [0, 0, 0], yaw: 0.1}
        },
        getNeighbours: async payload => {
            record('getNeighbours', payload);
            return {depth: payload.depth ?? 1, neighbours: [], node: null, total: 0, truncated: false}
        },
        getPath      : async payload => {
            record('getPath', payload);
            return {found: false, from: null, length: 0, nodes: [], to: null}
        },
        getStats     : async payload => {
            record('getStats', payload);
            return {camera: {...camera, target: [...camera.target]}, counts: {edges: 1, nodes: 3}}
        },
        getViewState : async payload => {
            record('getViewState', payload);
            return {
                camera      : {...camera, target: [...camera.target]},
                focusCount  : 0,
                lod         : 'full',
                nodes       : [],
                visibleCount: 0
            }
        },
        initGraph        : async payload => {record('initGraph',     payload)},
        isSupported      : async payload => {record('isSupported',   payload); return true},
        onMouseDown      : async payload => {record('onMouseDown',   payload)},
        onMouseLeave     : async payload => {record('onMouseLeave',  payload)},
        onMouseMove      : async payload => {record('onMouseMove',   payload)},
        onMouseUp        : async payload => {record('onMouseUp',     payload)},
        onWheel          : async payload => {record('onWheel',          payload)},
        pause            : async payload => {record('pause',            payload)},
        pick             : async payload => {record('pick',             payload); return -1},
        resume           : async payload => {record('resume',           payload)},
        setCamera        : async payload => {record('setCamera',        payload); camera = {dist: payload.dist, pitch: payload.pitch, target: [...payload.target], yaw: payload.yaw}},
        setFocus         : async payload => {record('setFocus',         payload); return [0, 1]},
        setLabelStyle    : async payload => {record('setLabelStyle',    payload)},
        setScene         : async payload => {record('setScene',         payload)},
        setSceneStyle    : async payload => {record('setSceneStyle',    payload)},
        setTheme         : async payload => {record('setTheme',         payload)},
        setThemeVariables: async payload => {record('setThemeVariables', payload)},
        setTime          : async payload => {record('setTime',          payload)},
        updateMouseState : async payload => {record('updateMouseState', payload)},
        updateSize       : async payload => {record('updateSize',       payload)},
        whenDrawn        : async payload => {record('whenDrawn',     payload); return true},
        ...overrides
    }
}

function makePointerEvent(x, y, canvasId, extra={}) {
    return {
        clientX: x,
        clientY: y,
        offsetX: x,
        offsetY: y,
        target : {
            clientLeft: 0,
            clientTop : 0,
            id        : canvasId,
            rect      : {height: 300, left: 0, top: 0, width: 400}
        },
        ...extra
    }
}

test.describe('Neo.component.GraphScene', () => {
    let canvasWindowMap, originalRegistry, created;

    test.beforeEach(() => {
        created = [];
        canvasWindowMap = Neo.currentWorker.canvasWindowMap;
        Neo.currentWorker.canvasWindowMap = {};
        originalRegistry = Neo.ns('Neo.canvas.GraphSceneRegistry')
    });

    test.afterEach(() => {
        for (const comp of created) {
            if (!comp.isDestroyed) {
                comp.destroy()
            }
        }

        const canvasNs = Neo.ns('Neo.canvas', true);
        if (originalRegistry) {
            canvasNs.GraphSceneRegistry = originalRegistry
        } else {
            delete canvasNs.GraphSceneRegistry
        }

        Neo.currentWorker.canvasWindowMap = canvasWindowMap
    });

    const createComponent = async (config={}, mockRenderer=createMockRenderer()) => {
        Neo.ns('Neo.canvas', true).GraphSceneRegistry = mockRenderer;

        const comp = Neo.create(GraphScene, {
            appName           : 'ComponentGraphSceneTest',
            rendererImportPath: null,
            windowId          : 'win-1',
            ...config
        });
        created.push(comp);
        await comp.initVnode();
        comp.mounted    = true;
        comp.canvasRect = {height: 300, left: 0, top: 0, width: 400};

        return {comp, mockRenderer}
    };

    test('keyboard node entry ignores a late response after Escape or scene replacement', async () => {
        const resolvers = [],
              mock      = createMockRenderer({
                  getKeyboardNode: () => new Promise(resolve => resolvers.push(resolve))
              }),
              {comp} = await createComponent({scene: {positions: [0, 0, 0]}}, mock),
              key = {target: {id: comp.id}},
              node = {count: 0, index: 0, outside: false, position: 0, total: 0, x: 20, y: 20};

        comp.isCanvasReady = true;
        await expect.poll(() => comp.drawn).toBe(true);

        comp.onKeyEnter(key);
        await expect.poll(() => resolvers.length).toBe(1);
        const firstTask = comp.keyboardTask;
        comp.onKeyEscape(key);
        resolvers.shift()(node);
        await firstTask;
        expect(comp.keyboardNode).toBeNull();

        comp.onKeyEnter(key);
        await expect.poll(() => resolvers.length).toBe(1);
        const secondTask = comp.keyboardTask;
        comp.scene = {positions: [2, 0, 0]};
        resolvers.shift()(node);
        await secondTask;
        expect(comp.keyboardNode).toBeNull();
        expect(comp.getVdomRoot().cn[0].text).toBe('')
    });

    test('keyboard graph input ignores other canvases and modified browser shortcuts', async () => {
        const operations = [],
              {comp}     = await createComponent({}, createMockRenderer({stepCamera: data => operations.push(data)}));

        comp.isCanvasReady = true;
        await expect.poll(() => comp.renderer?.isSupported).toBeTruthy();
        comp.onKeyRight({target: {id: 'another-canvas'}});
        comp.onKeyRight({ctrlKey: true, target: {id: comp.id}});
        comp.onKeyRight({metaKey: true, target: {id: comp.id}});
        comp.onKeyRight({target: {id: comp.id}});
        comp.onKeyRight({target: {id: comp.id}});
        await comp.keyboardTask;

        expect(operations).toEqual([
            {canvasId: comp.getCanvasId(), pitch: 0, windowId: 'win-1', yaw: 0.1},
            {canvasId: comp.getCanvasId(), pitch: 0, windowId: 'win-1', yaw: 0.1}
        ]);
        expect(comp.keyboardNode).toBeNull()
    });

    test('keyboard defaults follow the owning window and transfer cancels the active keyboard walk', async () => {
        const events   = [],
              oldReg   = Neo.main.DomEvents.registerPreventDefaultKeys,
              oldUnreg = Neo.main.DomEvents.unregisterPreventDefaultKeys,
              rule     = key => ({altKey: false, ctrlKey: false, key, metaKey: false});

        Neo.main.DomEvents.registerPreventDefaultKeys   = data => events.push({register: true, ...data});
        Neo.main.DomEvents.unregisterPreventDefaultKeys = data => events.push({register: false, ...data});

        let comp;

        try {
            ({comp} = await createComponent({keys: {Left: 'onKeyLeft', Space: 'onKeyEnter'}}));
            const id = comp.id, keys = [rule('ArrowLeft'), rule(' ')];

            expect(events.at(-1)).toEqual({id, keys, register: true, windowId: 'win-1'});
            comp.keyboardNode = {count: 1, index: 0};
            const token = comp.keyboardToken;
            events.length = 0;

            comp.windowId = 'win-2';
            expect(events).toEqual([
                {id, register: false, windowId: 'win-1'},
                {id, keys, register: true, windowId: 'win-2'}
            ]);
            expect(comp.registeredKeyboardWindowId).toBe('win-2');
            expect(comp.keyboardToken).toBeGreaterThan(token);
            expect(comp.keyboardNode).toBeNull();

            events.length = 0;
            comp.destroy();
            expect(events).toEqual([{id, register: false, windowId: 'win-2'}])
        } finally {
            if (comp && !comp.isDestroyed) comp.destroy();
            Neo.main.DomEvents.registerPreventDefaultKeys   = oldReg;
            Neo.main.DomEvents.unregisterPreventDefaultKeys = oldUnreg
        }
    });

    test('clearing keyboard keys removes the registered owner and case-insensitive aliases cancel the correct browser key', async () => {
        const events   = [],
              oldReg   = Neo.main.DomEvents.registerPreventDefaultKeys,
              oldUnreg = Neo.main.DomEvents.unregisterPreventDefaultKeys,
              rule     = key => ({altKey: false, ctrlKey: false, key, metaKey: false});

        Neo.main.DomEvents.registerPreventDefaultKeys   = data => events.push({register: true, ...data});
        Neo.main.DomEvents.unregisterPreventDefaultKeys = data => events.push({register: false, ...data});

        let comp;

        try {
            ({comp} = await createComponent({keys: {Left: 'onKeyLeft'}}));
            const id = comp.id;
            events.length = 0;

            comp.keys = null;
            expect(events).toEqual([{id, register: false, windowId: 'win-1'}]);
            expect(comp.registeredKeyboardWindowId).toBeNull();

            comp.windowId = 'win-2';
            expect(events).toHaveLength(1);
            comp.keys = {left: 'onKeyLeft', SPACE: 'onKeyEnter'};
            const keys = [rule('ArrowLeft'), rule(' ')];
            expect(events.at(-1)).toEqual({id, keys, register: true, windowId: 'win-2'});
            expect(comp.registeredKeyboardWindowId).toBe('win-2');

            comp.windowId = null;
            expect(events.at(-1)).toEqual({id, register: false, windowId: 'win-2'});
            expect(comp.registeredKeyboardWindowId).toBeNull();
            comp.windowId = 'win-3';
            expect(events.at(-1)).toEqual({id, keys, register: true, windowId: 'win-3'});

            comp.keys = {};
            expect(events.at(-1)).toEqual({id, register: false, windowId: 'win-3'});
            expect(comp.registeredKeyboardWindowId).toBeNull();
            const total = events.length;
            comp.destroy();
            expect(events).toHaveLength(total)
        } finally {
            if (comp && !comp.isDestroyed) comp.destroy();
            Neo.main.DomEvents.registerPreventDefaultKeys   = oldReg;
            Neo.main.DomEvents.unregisterPreventDefaultKeys = oldUnreg
        }
    });

    test('the unsupported fallback exits keyboard mode and unregisters its actual window', async () => {
        const events   = [],
              oldReg   = Neo.main.DomEvents.registerPreventDefaultKeys,
              oldUnreg = Neo.main.DomEvents.unregisterPreventDefaultKeys;

        Neo.main.DomEvents.registerPreventDefaultKeys   = data => events.push({register: true, ...data});
        Neo.main.DomEvents.unregisterPreventDefaultKeys = data => events.push({register: false, ...data});

        let comp;

        try {
            ({comp} = await createComponent());
            const id = comp.id;

            comp.keyboardNode = {count: 1, index: 7};
            const token = comp.keyboardToken;
            events.length = 0;

            comp.handleUnsupported();
            expect(comp.isUnsupported).toBe(true);
            expect(comp.keyboardToken).toBeGreaterThan(token);
            expect(comp.keyboardNode).toBeNull();
            expect(comp.registeredKeyboardWindowId).toBeNull();
            expect(events).toEqual([{id, register: false, windowId: 'win-1'}]);

            comp.keys = {Left: 'onKeyLeft'};
            comp.windowId = 'win-2';
            comp.destroy();
            expect(events).toEqual([{id, register: false, windowId: 'win-1'}])
        } finally {
            if (comp && !comp.isDestroyed) comp.destroy();
            Neo.main.DomEvents.registerPreventDefaultKeys   = oldReg;
            Neo.main.DomEvents.unregisterPreventDefaultKeys = oldUnreg
        }
    });

    test('keyboard announcements use the replaceable formatter, and offscreen flight does not require a status region', async () => {
        const {comp}  = await createComponent({scene: {names: {texts: ['Alpha', '']}, positions: [0, 0, 0, 1, 0, 0]}}),
              flights = [];

        expect(comp.formatKeyboardNode({count: 1, index: 0})).toBe('Alpha, 1 neighbour');
        expect(comp.formatKeyboardNode({count: 0, index: 1})).toBe('1, 0 neighbours');
        comp.formatKeyboardNode = node => `Selected ${node.index}`;
        comp.keyboardNode = {count: 1, index: 0};
        expect(comp.getVdomRoot().cn[0].text).toBe('Selected 0');

        // A subclass may provide a different VDOM surface and omit the built-in status child.
        comp.getVdomRoot().cn = [];
        comp.flyTo = index => flights.push(index);
        comp.keyboardNode = {count: 0, index: 1, outside: true};
        expect(flights).toEqual([1])
    });

    test('propagates pre-ready and live reactive configs and deep-merges sceneStyle and labelStyle', async () => {
        const scene                = {edges: [0, 1], positions: [0, 0, 0, 1, 0, 0]};
        const {comp, mockRenderer} = await createComponent({
            graphFocus: {depth: 1, nodes: [0]},
            labelStyle: {size: 16},
            scene,
            sceneStyle: {edgeAlpha: 0.75},
            time      : 1.5
        });

        // Deep merge preserves default keys alongside overrides
        expect(comp.labelStyle.size).toBe(16);
        expect(comp.labelStyle.family).toBe('system-ui, sans-serif');
        expect(comp.sceneStyle.edgeAlpha).toBe(0.75);
        expect(comp.sceneStyle.beadSize).toBe(24);

        // Before isCanvasReady, no renderer mutations occurred
        expect(mockRenderer.calls.filter(c => c.name === 'setScene')).toHaveLength(0);

        const focusEvents = [];
        comp.on('graphFocusChange', data => focusEvents.push({graphFocus: data.graphFocus, nodes: data.nodes}));

        // Becoming ready flushes all pre-ready configs and marks drawn=true
        comp.isCanvasReady = true;
        await expect.poll(() => comp.drawn).toBe(true);

        const canvasId = comp.getCanvasId();
        expect(mockRenderer.calls.find(c => c.name === 'isSupported')?.payload).toEqual({canvasId, windowId: 'win-1'});
        expect(mockRenderer.calls.find(c => c.name === 'setSceneStyle')?.payload).toMatchObject({
            beadSize : 24,
            canvasId,
            edgeAlpha: 0.75,
            windowId : 'win-1'
        });
        expect(mockRenderer.calls.find(c => c.name === 'setLabelStyle')?.payload).toMatchObject({
            canvasId,
            family  : 'system-ui, sans-serif',
            size    : 16,
            windowId: 'win-1'
        });
        expect(mockRenderer.calls.find(c => c.name === 'setTime')?.payload).toEqual({
            canvasId,
            time    : 1.5,
            windowId: 'win-1'
        });
        expect(mockRenderer.calls.find(c => c.name === 'setScene')?.payload).toMatchObject({
            canvasId,
            edges   : [0, 1],
            windowId: 'win-1'
        });
        expect(mockRenderer.calls.find(c => c.name === 'setFocus')?.payload).toEqual({
            canvasId,
            depth   : 1,
            nodes   : [0],
            windowId: 'win-1'
        });

        // Subsequent live reactive updates propagate individually
        mockRenderer.calls.length = 0;
        comp.set({
            graphFocus: {depth: 2, nodes: [1]},
            labelStyle: {max: 50},
            sceneStyle: {nodeAlpha: 0.5},
            time      : 3.25
        });

        await expect.poll(() => mockRenderer.calls.some(c => c.name === 'setFocus')).toBe(true);
        expect(mockRenderer.calls.find(c => c.name === 'setSceneStyle')?.payload).toMatchObject({
            beadSize : 24,
            edgeAlpha: 0.75,
            nodeAlpha: 0.5
        });
        expect(mockRenderer.calls.find(c => c.name === 'setLabelStyle')?.payload).toMatchObject({
            max : 50,
            size: 16
        });
        expect(mockRenderer.calls.find(c => c.name === 'setTime')?.payload.time).toBe(3.25);
        expect(mockRenderer.calls.find(c => c.name === 'setFocus')?.payload).toMatchObject({
            depth: 2,
            nodes: [1]
        });

        await expect.poll(() => focusEvents.length).toBe(2);
        expect(focusEvents).toEqual([
            {graphFocus: {depth: 1, nodes: [0]}, nodes: [0, 1]},
            {graphFocus: {depth: 2, nodes: [1]}, nodes: [0, 1]}
        ])
    });

    test('delegates flyTo, fitScene, getStats, and whenDrawn and guards unready calls', async () => {
        const {comp, mockRenderer} = await createComponent();

        // Unready guards
        expect(await comp.getStats()).toBeNull();
        expect(await comp.whenDrawn()).toBe(false);
        await comp.fitScene();
        await comp.flyTo(1, {duration: 0});
        expect(mockRenderer.calls.filter(c => c.name === 'fit' || c.name === 'flyTo')).toHaveLength(0);

        comp.isCanvasReady = true;
        await expect.poll(() => mockRenderer.calls.some(c => c.name === 'isSupported')).toBe(true);

        const cameraEvents = [];
        comp.on('cameraChange', e => cameraEvents.push(e.camera));

        await comp.fitScene();
        expect(mockRenderer.calls.some(c => c.name === 'fit')).toBe(true);
        expect(cameraEvents).toHaveLength(1);
        expect(cameraEvents[0]).toEqual({dist: 15, pitch: 0.3, target: [1, 2, 3], yaw: 0.4});

        // Identical camera does not re-emit cameraChange
        await comp.emitCameraChange();
        expect(cameraEvents).toHaveLength(1);

        // flyTo settles and emits cameraChange
        await comp.flyTo(2, {distance: 4, duration: 0});
        await expect.poll(() => cameraEvents.length).toBe(2);
        expect(cameraEvents[1]).toEqual({dist: 4, pitch: 0.25, target: [2, 0, 0], yaw: 0.5});

        const stats = await comp.getStats();
        expect(stats.counts).toEqual({edges: 1, nodes: 3});
        expect(await comp.whenDrawn()).toBe(true)
    });

    test('preserves cachedCamera across window transfer re-initialization', async () => {
        const {comp, mockRenderer} = await createComponent();
        comp.isCanvasReady = true;
        await expect.poll(() => mockRenderer.calls.some(c => c.name === 'isSupported')).toBe(true);

        await comp.fitScene();
        expect(comp.cachedCamera).toEqual({dist: 15, pitch: 0.3, target: [1, 2, 3], yaw: 0.4});

        // Simulate window transfer via clearRendererGraph() before teardown + one-shot restoration
        comp.rendererGraph = {canvasId: comp.getCanvasId(), renderer: mockRenderer, windowId: 'win-1'};
        mockRenderer.camera = {dist: 22, pitch: 0.5, target: [4, 5, 6], yaw: 1.1};
        mockRenderer.calls.length = 0;

        await comp.clearRendererGraph();
        expect(comp.cachedCamera).toEqual({dist: 22, pitch: 0.5, target: [4, 5, 6], yaw: 1.1});

        comp.windowId      = 'win-2';
        comp.isCanvasReady = true;

        await expect.poll(() => mockRenderer.calls.some(c => c.name === 'setCamera')).toBe(true);
        expect(mockRenderer.calls.find(c => c.name === 'setCamera')?.payload).toEqual({
            canvasId: comp.getCanvasId(),
            dist    : 22,
            pitch   : 0.5,
            target  : [4, 5, 6],
            windowId: 'win-2',
            yaw     : 1.1
        });

        // Subsequent scene update must not re-apply the consumed cachedCamera
        mockRenderer.calls.length = 0;
        comp.scene = {edges: [0, 1], positions: [0, 0, 0, 1, 0, 0]};
        await expect.poll(() => mockRenderer.calls.some(c => c.name === 'setScene')).toBe(true);
        expect(mockRenderer.calls.filter(c => c.name === 'setCamera')).toHaveLength(0)
    });

    test('distinguishes drag from click and emits cameraChange on drag mouseup', async () => {
        const mockRenderer = createMockRenderer({
            pick: async payload => {
                mockRenderer.calls.push({name: 'pick', payload});
                return 4
            }
        });
        const {comp} = await createComponent({}, mockRenderer);
        comp.isCanvasReady = true;
        await expect.poll(() => mockRenderer.calls.some(c => c.name === 'isSupported')).toBe(true);

        const clicks  = [];
        const cameras = [];
        comp.on('nodeClick',    e => clicks.push(e));
        comp.on('cameraChange', e => cameras.push(e.camera));

        // Short click (<= 4px) emits nodeClick
        const canvasId = comp.getCanvasId();
        comp.onMouseDown(makePointerEvent(100, 120, canvasId));
        await comp.onClick(makePointerEvent(102, 121, canvasId));
        expect(clicks).toHaveLength(1);
        expect(clicks[0]).toMatchObject({index: 4, x: 102, y: 121});

        // Drag (> 4px) suppresses nodeClick and emits cameraChange on mouseup
        mockRenderer.camera = {dist: 12, pitch: 0.5, target: [0, 1, 0], yaw: 0.8};
        comp.onMouseDown(makePointerEvent(100, 120, canvasId));
        comp.onMouseUp(makePointerEvent(115, 130, canvasId));
        await comp.onClick(makePointerEvent(115, 130, canvasId));

        expect(clicks).toHaveLength(1);
        await expect.poll(() => cameras.length).toBe(1);
        expect(cameras[0]).toEqual({dist: 12, pitch: 0.5, target: [0, 1, 0], yaw: 0.8})
    });

    test('coalesces hover picks per frame, deduplicates nodeEnter, and cancels on mouseleave', async () => {
        let   nextPick     = 2;
        const mockRenderer = createMockRenderer({
            pick: async payload => {
                mockRenderer.calls.push({name: 'pick', payload});
                return nextPick
            }
        });
        const {comp} = await createComponent({}, mockRenderer);
        comp.isCanvasReady = true;
        await expect.poll(() => mockRenderer.calls.some(c => c.name === 'isSupported')).toBe(true);

        const enters = [];
        const leaves = [];
        comp.on('nodeEnter', e => enters.push(e));
        comp.on('nodeLeave', e => leaves.push(e));

        // Multiple mousemoves in one frame coalesce to a single pick with the latest coords
        const canvasId = comp.getCanvasId();
        comp.onMouseMove(makePointerEvent(10, 10, canvasId));
        comp.onMouseMove(makePointerEvent(20, 25, canvasId));
        comp.onMouseMove(makePointerEvent(30, 35, canvasId));

        await expect.poll(() => enters.length).toBe(1);
        const picksAfterFirstFrame = mockRenderer.calls.filter(c => c.name === 'pick');
        expect(picksAfterFirstFrame).toHaveLength(1);
        expect(picksAfterFirstFrame[0].payload).toMatchObject({x: 30, y: 35});
        expect(enters[0]).toMatchObject({index: 2, x: 30, y: 35});

        // Same node index in next frame does not re-emit nodeEnter
        comp.onMouseMove(makePointerEvent(32, 36, canvasId));
        await expect.poll(() => mockRenderer.calls.filter(c => c.name === 'pick').length).toBe(2);
        expect(enters).toHaveLength(1);
        expect(leaves).toHaveLength(0);

        // Moving to a different node emits nodeLeave for old node, then nodeEnter for new node
        nextPick = 5;
        comp.onMouseMove(makePointerEvent(60, 70, canvasId));
        await expect.poll(() => enters.length).toBe(2);
        expect(leaves).toHaveLength(1);
        expect(leaves[0]).toMatchObject({index: 2, x: 60, y: 70});
        expect(enters[1]).toMatchObject({index: 5, x: 60, y: 70});

        // Leaving canvas emits nodeLeave once and cancels any pending pick
        nextPick = 9;
        comp.onMouseMove(makePointerEvent(80, 90, canvasId));
        comp.onMouseLeave(makePointerEvent(80, 90, canvasId));
        expect(leaves).toHaveLength(2);
        expect(leaves[1]).toMatchObject({index: 5, x: -1, y: -1});
        await new Promise(resolve => setTimeout(resolve, 30));
        expect(enters).toHaveLength(2)
    });

    test('renders fallback text and fires unsupported when WebGL2 is unavailable', async () => {
        const mockRenderer = createMockRenderer({
            isSupported: async payload => {
                mockRenderer.calls.push({name: 'isSupported', payload});
                return false
            }
        });
        const {comp} = await createComponent({
            scene          : {edges: [], positions: [0, 0, 0]},
            unsupportedText: 'Custom WebGL2 fallback'
        }, mockRenderer);

        const unsupportedEvents = [];
        comp.on('unsupported', e => unsupportedEvents.push(e));

        comp.isCanvasReady = true;
        await expect.poll(() => unsupportedEvents.length).toBe(1);

        expect(comp.isUnsupported).toBe(true);
        expect(comp.drawn).toBe(false);
        expect(comp.vdom.tag).toBe('div');
        expect(comp.vdom.tabIndex).toBeUndefined();
        expect(comp.vdom.cls).toContain('neo-graph-scene-unsupported');
        expect(comp.vdom.text).toBe('Custom WebGL2 fallback');
        expect(unsupportedEvents[0]).toMatchObject({
            id      : comp.id,
            reason  : 'webgl2-unsupported',
            windowId: 'win-1'
        });
        expect(mockRenderer.calls.filter(c => c.name === 'setScene')).toHaveLength(0)
    });

    test('destroy invalidates in-flight async operations', async () => {
        let resolvePick;
        const mockRenderer = createMockRenderer({
            pick: () => new Promise(resolve => {resolvePick = resolve})
        });
        const {comp} = await createComponent({}, mockRenderer);
        comp.isCanvasReady = true;
        await expect.poll(() => mockRenderer.calls.some(c => c.name === 'isSupported')).toBe(true);

        const clicks  = [];
        const cameras = [];
        comp.on('nodeClick',    e => clicks.push(e));
        comp.on('cameraChange', e => cameras.push(e.camera));

        const canvasId = comp.getCanvasId();
        comp.onMouseDown(makePointerEvent(10, 10, canvasId));
        const clickPromise = comp.onClick(makePointerEvent(10, 10, canvasId));
        comp.onWheel(makePointerEvent(10, 10, canvasId));

        comp.destroy();
        resolvePick(3);
        await clickPromise;
        await new Promise(resolve => setTimeout(resolve, 150));

        expect(comp.isDestroyed).toBe(true);
        expect(clicks).toHaveLength(0);
        expect(cameras).toHaveLength(0);
        expect(mockRenderer.calls.filter(c => c.name === 'getStats')).toHaveLength(0)
    });

    test('supports secondary-drag attribute and frames only on empty-ground double-click', async () => {
        let   nextPick     = -1;
        const mockRenderer = createMockRenderer({
            pick: async payload => {
                mockRenderer.calls.push({name: 'pick', payload});
                return nextPick
            }
        });
        const {comp} = await createComponent({}, mockRenderer);
        expect(comp.vdom['data-neo-secondary-drag']).toBe('true');

        comp.isCanvasReady = true;
        await expect.poll(() => mockRenderer.calls.some(c => c.name === 'isSupported')).toBe(true);

        const canvasId = comp.getCanvasId();
        const cameras  = [];
        comp.on('cameraChange', e => cameras.push(e.camera));

        // Double-click on a node does NOT call frameScene
        nextPick = 2;
        await comp.onDoubleClick(makePointerEvent(120, 90, canvasId));
        expect(mockRenderer.calls.filter(c => c.name === 'frameScene')).toHaveLength(0);

        // Double-click on empty ground calls frameScene with canvasId + windowId and emits cameraChange
        nextPick = -1;
        await comp.onDoubleClick(makePointerEvent(20, 20, canvasId));
        const frameCalls = mockRenderer.calls.filter(c => c.name === 'frameScene');
        expect(frameCalls).toHaveLength(1);
        expect(frameCalls[0].payload).toEqual({canvasId, windowId: 'win-1'});
        await expect.poll(() => cameras.length).toBe(1);

        // Secondary-button drag forwards button/buttons and emits cameraChange on mouseup
        mockRenderer.camera = {dist: 15, pitch: 0.2, target: [3, 1, 0], yaw: 0.1};
        comp.onMouseDown(makePointerEvent(100, 100, canvasId, {button: 2, buttons: 2}));
        comp.onMouseMove(makePointerEvent(130, 110, canvasId, {button: 2, buttons: 2}));
        comp.onMouseUp(makePointerEvent(130, 110, canvasId, {button: 2, buttons: 0}));

        const mouseStates = mockRenderer.calls.filter(c => c.name === 'updateMouseState');
        expect(mouseStates[0].payload).toMatchObject({button: 2, buttons: 2, canvasId, down: true});
        await expect.poll(() => cameras.length).toBe(2);
        expect(cameras[1].target).toEqual([3, 1, 0])
    });

    test('fences stale out-of-order hover picks in runHoverPick', async () => {
        const resolvers    = [];
        const mockRenderer = createMockRenderer({
            pick: () => new Promise(resolve => resolvers.push(resolve))
        });
        const {comp} = await createComponent({}, mockRenderer);
        comp.isCanvasReady = true;
        await expect.poll(() => mockRenderer.calls.some(c => c.name === 'isSupported')).toBe(true);

        const enters = [];
        comp.on('nodeEnter', e => enters.push(e));

        const canvasId = comp.getCanvasId();
        comp.hoverPointer = {x: 10, y: 10};
        const firstPick = comp.runHoverPick();

        comp.hoverPointer = {x: 20, y: 20};
        const secondPick = comp.runHoverPick();

        // Second pick resolves first with node 5
        resolvers[1](5);
        await secondPick;
        expect(enters).toHaveLength(1);
        expect(enters[0]).toMatchObject({index: 5, x: 20, y: 20});

        // First pick resolves late with node 2 and must be ignored
        resolvers[0](2);
        await firstPick;
        expect(enters).toHaveLength(1)
    });

    test.describe('browser focus', () => {
        let domAccess, ownFocus, originalFocus, focusCalls;

        test.beforeEach(() => {
            domAccess     = Neo.main.DomAccess;
            ownFocus      = Object.hasOwn(domAccess, 'focus');
            originalFocus = domAccess.focus;
            focusCalls    = [];

            domAccess.focus = ({id, restoreFrom}) => {focusCalls.push({id, restoreFrom})}
        });

        test.afterEach(() => {
            ownFocus ? domAccess.focus = originalFocus : delete domAccess.focus
        });

        test('focus() is the inherited component method and moves the browser focus to the canvas', async () => {
            const {comp} = await createComponent();

            expect(comp.focus).toBe(Component.prototype.focus);

            comp.focus();

            expect(focusCalls).toEqual([{id: comp.id, restoreFrom: undefined}])
        });

        test('a scene removed from its parent hands the focus back to the scene it came from', async () => {
            Neo.ns('Neo.canvas', true).GraphSceneRegistry = createMockRenderer();

            const sceneConfig = {module: GraphScene, rendererImportPath: null},
                  parent      = Neo.create(Container, {
                      appName : 'ComponentGraphSceneTest',
                      items   : [sceneConfig, sceneConfig],
                      windowId: 'win-1'
                  }),
                  [first, second] = parent.items;

            created.push(parent);

            second.containsFocus  = true;
            second.focusEnterData = {relatedTarget: {id: first.id}};

            expect(() => parent.remove(second)).not.toThrow();
            expect(second.isDestroyed).toBe(true);
            expect(focusCalls).toEqual([{id: first.id, restoreFrom: second.id}])
        })
    });

    test.describe('agent scene inspection and steering', () => {
        test('describeScene stays strictly under 4 KB for 100,000 clustered unnamed nodes with concrete extent, largest, clusters, and far-LOD cluster view', async () => {
            const clustered = createClusteredScene({clusters: 64, edgesPerNode: 10, nodes: 100000, seed: 1});
            const renderer  = createReaderBackedRenderer();
            const {comp}    = await createComponent({scene: clustered, time: 0.42}, renderer);

            try {
                comp.isCanvasReady = true;
                await expect.poll(() => comp.drawn).toBe(true);

                const description = await comp.describeScene();
                const byteLength  = Buffer.byteLength(JSON.stringify(description), 'utf8');

                expect(byteLength).toBeLessThan(4096);
                expect(description.counts).toEqual({
                    clusters: 64,
                    drawn   : 64,
                    edges   : 1000000,
                    named   : 0,
                    nodes   : 100000,
                    paths   : 1,
                    unnamed : 100000
                });
                expect(description.time).toBe(0.42);

                // Concrete expected extent from CanvasGraphScene.boundingSphere
                const expectedSphere = CanvasGraphScene.boundingSphere(clustered.positions);
                expect(description.extent).toEqual({
                    center: expectedSphere.center.map(round3),
                    radius: round3(expectedSphere.radius)
                });

                // Concrete largest nodes matching the true global max size and positions
                let maxSize = -Infinity;
                for (let i = 0; i < clustered.sizes.length; i++) {
                    if (clustered.sizes[i] > maxSize) maxSize = clustered.sizes[i]
                }
                expect(description.largest.length).toBeGreaterThan(0);
                expect(description.largest[0].size).toBe(round3(maxSize));
                for (let i = 0; i < description.largest.length; i++) {
                    const entry = description.largest[i];
                    expect(Number.isInteger(entry.index)).toBe(true);
                    expect(entry.name).toBeUndefined();
                    expect(entry.size).toBe(round3(clustered.sizes[entry.index]));
                    expect(entry.position).toEqual([
                        round3(clustered.positions[entry.index * 3]),
                        round3(clustered.positions[entry.index * 3 + 1]),
                        round3(clustered.positions[entry.index * 3 + 2])
                    ]);
                    if (i > 0) expect(description.largest[i - 1].size).toBeGreaterThanOrEqual(entry.size)
                }

                // Concrete clusters: 1563 nodes in cluster 0 (ceil(100000/64)), matching renderer centroid
                expect(description.clusters.length).toBeGreaterThan(0);
                expect(description.clusters[0]).toEqual({
                    centroid: [
                        round3(renderer.instance.scene.lod.centroids[0]),
                        round3(renderer.instance.scene.lod.centroids[1]),
                        round3(renderer.instance.scene.lod.centroids[2])
                    ],
                    count: 1563,
                    id   : 0
                });

                // At far LOD, view honestly reports visible clusters (NOT 100k individual nodes)
                expect(description.view.lod).toBe('far');
                expect(description.view.nodes).toEqual([]);
                expect(description.view.visibleCount).toBeGreaterThan(0);
                expect(description.view.visibleCount).toBeLessThanOrEqual(64);
                expect(description.view.clusters.length).toBeGreaterThan(0);

                // Even with an oversized limit request, byte cap remains strictly enforced
                const hugeLimit      = await comp.describeScene({limit: 5000});
                const hugeLimitBytes = Buffer.byteLength(JSON.stringify(hugeLimit), 'utf8');
                expect(hugeLimitBytes).toBeLessThan(4096);
                expect(hugeLimit.truncated).toBe(true);

                // Read-only: setFocus was never invoked by describeScene
                expect(renderer.calls.filter(c => c.name === 'setFocus')).toHaveLength(0)
            } finally {
                renderer.instance.destroy()
            }
        });

        test('findNodes, getNeighbours, getPath, and flyTo resolve names, visible labels, ambiguous candidates, and unnamed nodes without mutating focus', async () => {
            const scene = {
                clusters : [0, 0, 1, 1, 2, 2],
                edges    : [0, 1, 1, 2, 2, 3, 3, 4, 4, 5],
                labels   : {nodes: [0], texts: ['Hub']},
                names    : {texts: ['n0', '', 'lodash@3', 'lodash@4', 'utils', 'utils']},
                positions: [0, 0, 0,  1.25, 2.5, -0.5,  3, 4, 5,  -2, 0.5, 1,  4, 0, 0,  5, 0, 0],
                sizes    : [24, 18, 30, 12, 16, 16]
            };
            const renderer = createReaderBackedRenderer();
            const {comp}   = await createComponent({scene}, renderer);

            try {
                comp.isCanvasReady = true;
                await expect.poll(() => comp.drawn).toBe(true);

                // Visible label 'Hub' matches node 0 whose name is 'n0'
                const hubResult = await comp.findNodes({name: 'Hub'});
                expect(hubResult).toEqual({
                    matches  : [{cluster: 0, index: 0, label: 'Hub', name: 'n0', position: [0, 0, 0], size: 24}],
                    total    : 1,
                    truncated: false
                });

                // Case-insensitive substring lookup finds both lodash versions
                const lodashResult = await comp.findNodes({name: 'LODASH'});
                expect(lodashResult.matches.map(m => m.name)).toEqual(['lodash@3', 'lodash@4']);

                // Unnamed nodes are returned when queried by {index} or {cluster}, never by parsing digits in {name}
                expect((await comp.findNodes({index: [1, 3]})).matches).toEqual([
                    {cluster: 0, index: 1, position: [1.25, 2.5, -0.5], size: 18},
                    {cluster: 1, index: 3, name: 'lodash@4', position: [-2, 0.5, 1], size: 12}
                ]);
                expect((await comp.findNodes({name: '#1'})).matches).toEqual([]);
                expect((await comp.findNodes({cluster: 0})).matches).toHaveLength(2);

                // Empty, null, or misspelled findNodes queries return zero matches with a reason
                for (const bad of ['', null, {nmae: 'Hub'}]) {
                    const reply = await comp.findNodes(bad);
                    expect(reply.matches).toEqual([]);
                    expect(reply.total).toBe(0);
                    expect(typeof reply.reason).toBe('string');
                    expect(reply.reason.length).toBeGreaterThan(0)
                }

                // Ambiguous partial name 'lodash' returns candidates instead of bare node: null
                const ambigPartial = await comp.getNeighbours({name: 'lodash'});
                expect(ambigPartial.node).toBeNull();
                expect(ambigPartial.candidates.map(c => c.name)).toEqual(['lodash@3', 'lodash@4']);

                // Duplicate exact name 'utils' returns both candidates instead of silently picking index 4
                const ambigExact = await comp.getNeighbours({name: 'utils'});
                expect(ambigExact.node).toBeNull();
                expect(ambigExact.candidates.map(c => c.index)).toEqual([4, 5]);

                // Exact name 'lodash@3' resolves cleanly (object or scalar form) and preserves unnamed neighbour {index, position}
                const neighbours = await comp.getNeighbours({name: 'lodash@3'});
                expect(neighbours).toEqual({
                    depth     : 1,
                    directed  : false,
                    neighbours: [
                        {cluster: 1, index: 3, name: 'lodash@4', position: [-2, 0.5, 1]},
                        {cluster: 0, index: 1, position: [1.25, 2.5, -0.5]}
                    ],
                    node     : {cluster: 1, index: 2, name: 'lodash@3', position: [3, 4, 5]},
                    total    : 2,
                    truncated: false
                });
                expect(await comp.getNeighbours('lodash@3')).toEqual(neighbours);
                expect(await comp.getNeighbours(2)).toEqual(neighbours);
                expect(await comp.findNodes('Hub')).toEqual(hubResult);

                // getPath accepts visible label 'Hub' + numeric index and preserves unnamed intermediate nodes
                const path = await comp.getPath({from: 'Hub', to: 3});
                expect(path).toEqual({
                    directed: false,
                    found   : true,
                    from    : {cluster: 0, index: 0, label: 'Hub', name: 'n0', position: [0, 0, 0]},
                    length  : 3,
                    nodes   : [
                        {cluster: 0, index: 0, label: 'Hub', name: 'n0', position: [0, 0, 0]},
                        {cluster: 0, index: 1, position: [1.25, 2.5, -0.5]},
                        {cluster: 1, index: 2, name: 'lodash@3', position: [3, 4, 5]},
                        {cluster: 1, index: 3, name: 'lodash@4', position: [-2, 0.5, 1]}
                    ],
                    to: {cluster: 1, index: 3, name: 'lodash@4', position: [-2, 0.5, 1]}
                });

                // Ambiguous flyTo returns candidates without touching camera
                const beforeCam = {...renderer.instance.camera, target: [...renderer.instance.camera.target]};
                const flyAmbig  = await comp.flyTo({duration: 0, name: 'lodash'});
                expect(flyAmbig.moved).toBe(false);
                expect(flyAmbig.candidates.map(c => c.name)).toEqual(['lodash@3', 'lodash@4']);
                expect(renderer.instance.camera).toEqual(beforeCam);

                // Neither getNeighbours nor getPath altered graphFocus or called setFocus
                expect(comp.graphFocus).toBeNull();
                expect(renderer.calls.filter(c => c.name === 'setFocus')).toHaveLength(0)
            } finally {
                renderer.instance.destroy()
            }
        });

        test('renderer-fed scenes (component.scene === null, like Living Tree) still answer describeScene, getViewState, findNodes, and getNeighbours', async () => {
            const renderer = createReaderBackedRenderer();
            // Feed the renderer directly without setting comp.scene (exact DeskCoordinator pattern)
            renderer.instance.setScene({
                edges    : [0, 1, 1, 2],
                labels   : {nodes: [0], texts: ['Community']},
                positions: [0, 0, 0,  0.3, 0, 0,  0.6, 0, 0]
            });

            const {comp} = await createComponent({}, renderer);

            try {
                comp.isCanvasReady = true;
                await expect.poll(() => renderer.calls.some(c => c.name === 'isSupported')).toBe(true);

                expect(comp.scene).toBeNull();
                expect(comp.toJSON().nodeCount).toBeNull();

                const desc = await comp.describeScene();
                expect(desc.counts).toEqual({clusters: 0, drawn: 3, edges: 2, named: 1, nodes: 3, paths: 0, unnamed: 2});
                expect(desc.view.visibleCount).toBe(3);

                const view = await comp.getViewState({limit: 2});
                expect(view.visibleCount).toBe(3);
                expect(view.nodes).toHaveLength(2);

                const found = await comp.findNodes({name: 'Community'});
                expect(found.matches[0]).toMatchObject({index: 0, label: 'Community'});

                const neighbours = await comp.getNeighbours({index: 0});
                expect(neighbours.node).toMatchObject({index: 0, label: 'Community'});
                expect(neighbours.neighbours.map(n => n.index)).toEqual([1])
            } finally {
                renderer.instance.destroy()
            }
        });

        test('fences stale inspection replies across scene changes and stops cleanly when destroyed mid-await', async () => {
            let resolveNeighbours, resolveDescribe;
            const mockRenderer = createMockRenderer({
                describeScene: () => new Promise(resolve => {resolveDescribe   = resolve}),
                getNeighbours: () => new Promise(resolve => {resolveNeighbours = resolve})
            });
            const {comp} = await createComponent({scene: {edges: [0, 1], positions: [0, 0, 0, 1, 0, 0]}}, mockRenderer);
            comp.isCanvasReady = true;
            await expect.poll(() => comp.drawn).toBe(true);

            // Scene changes while getNeighbours is in flight -> fenced as stale
            const pendingNeighbours = comp.getNeighbours({index: 0});
            comp.scene = {edges: [], positions: [5, 5, 5]};

            resolveNeighbours({depth: 1, directed: false, neighbours: [{index: 1, name: 'old-node', position: [1, 0, 0]}], node: {index: 0, position: [0, 0, 0]}, total: 1, truncated: false});
            const staleResult = await pendingNeighbours;
            expect(staleResult).toEqual({depth: 1, directed: false, neighbours: [], node: null, stale: true, total: 0, truncated: false});

            // Destroy mid-await stops cleanly without throwing or returning stale data
            const pendingDescribe = comp.describeScene();
            comp.destroy();
            resolveDescribe({counts: {nodes: 1}});
            expect(await pendingDescribe).toBeNull()
        });

        test('partial setCamera before canvas readiness does not break unready describeScene or getViewState', async () => {
            const {comp} = await createComponent();

            await comp.setCamera({dist: 2});

            const desc = await comp.describeScene();
            expect(desc.ready).toBe(false);
            expect(desc.view.camera).toEqual({dist: 2, touched: true});

            const view = await comp.getViewState();
            expect(view.ready).toBe(false);
            expect(view.camera).toEqual({dist: 2, touched: true})
        });

        test('toJSON advertises agent methods including getViewState without dumping raw scene arrays', async () => {
            const {comp} = await createComponent({
                graphFocus: {depth: 1, nodes: [0]},
                scene     : {edges: [0, 1], positions: [0, 0, 0, 1, 0, 0]},
                time      : 0.75
            });

            const json = comp.toJSON();

            expect(json.className).toBe('Neo.component.GraphScene');
            expect(json.ntype).toBe('graphscene');
            expect(json.nodeCount).toBe(2);
            expect(json.time).toBe(0.75);
            expect(json.graphFocus).toEqual({depth: 1, nodes: [0]});
            expect(json.scene).toBeUndefined();
            expect(Object.keys(json.agentMethods).sort()).toEqual([
                'describeScene',
                'findNodes',
                'fitScene',
                'flyTo',
                'frameScene',
                'getNeighbours',
                'getPath',
                'getViewState',
                'graphFocus',
                'setCamera'
            ]);
            expect(() => JSON.stringify(json)).not.toThrow()
        });

        test('agent steering via graphFocus, clamped setCamera (touched=true), flyTo, and time emits the same events as user input', async () => {
            const scene = {
                edges    : [0, 1],
                names    : {texts: ['root', 'target']},
                positions: [0, 0, 0, 2, 0, 0]
            };
            const renderer = createReaderBackedRenderer();
            const {comp}   = await createComponent({scene}, renderer);

            try {
                comp.isCanvasReady = true;
                await expect.poll(() => comp.drawn).toBe(true);

                const cameraEvents = [];
                const focusEvents  = [];
                const timeEvents   = [];
                comp.on('cameraChange',     e => cameraEvents.push(e.camera));
                comp.on('graphFocusChange', e => focusEvents.push({graphFocus: e.graphFocus, nodes: e.nodes}));
                comp.on('timeChange',       e => timeEvents.push({oldValue: e.oldValue, time: e.time}));

                // Reactive config steering: graphFocus + time
                comp.set({graphFocus: {depth: 1, nodes: [1]}, time: 0.65});
                await expect.poll(() => focusEvents.length).toBe(1);
                expect(focusEvents[0]).toEqual({graphFocus: {depth: 1, nodes: [1]}, nodes: [1, 0]});
                expect(timeEvents).toEqual([{oldValue: 0, time: 0.65}]);
                expect(renderer.calls.find(c => c.name === 'setTime')?.payload.time).toBe(0.65);

                // Camera steering: setCamera defaults touched=true and clamps extreme dist to zoom.min
                const {fittedDistance, zoom} = renderer.instance;
                await comp.setCamera({dist: 0.001, pitch: 0.4, target: [1, 2, 3], yaw: 1.2});
                expect(cameraEvents).toHaveLength(1);
                expect(cameraEvents[0].touched).toBe(true);
                expect(cameraEvents[0].dist).toBeCloseTo(fittedDistance * zoom.min, 6);
                expect(cameraEvents[0].target).toEqual([1, 2, 3]);

                // Subsequent resize preserves the agent's camera because touched=true
                await renderer.updateSize({devicePixelRatio: 1, height: 500, width: 600});
                expect(renderer.instance.camera.target).toEqual([1, 2, 3]);
                expect(renderer.instance.camera.yaw).toBe(1.2);

                // flyTo by node name resolves on the renderer and lands on node 1
                const fly = await comp.flyTo({distance: 1, duration: 0, name: 'target'});
                expect(fly.moved).toBe(true);
                expect(fly.index).toBe(1);
                expect(cameraEvents).toHaveLength(2);
                expect(cameraEvents[1].target).toEqual([2, 0, 0])
            } finally {
                renderer.instance.destroy()
            }
        })
    })
});
