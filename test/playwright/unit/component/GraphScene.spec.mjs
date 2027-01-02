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
import Component              from '../../../../src/component/Base.mjs';
import Container              from '../../../../src/container/Base.mjs';
import GraphScene             from '../../../../src/component/GraphScene.mjs';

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
        clearGraph: async payload => {record('clearGraph',    payload)},
        fit       : async payload => {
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
            return {depth: payload.depth ?? 1, nodes: [], total: 0, truncated: false}
        },
        getPath      : async payload => {
            record('getPath', payload);
            return []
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
                visibleCount: 0,
                visibleNodes: []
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
        test('describeScene stays strictly under 4 KB for 100,000 clustered unnamed nodes and preserves index and position', async () => {
            const clustered    = createClusteredScene({clusters: 64, edgesPerNode: 10, nodes: 100000, seed: 1});
            const mockRenderer = createMockRenderer({
                getViewState: async payload => {
                    mockRenderer.calls.push({name: 'getViewState', payload});
                    return {
                        camera      : {dist: 2.5, pitch: 0.3, target: [0, 0, 0], touched: false, yaw: 0.7},
                        focusCount  : 0,
                        lod         : 'far',
                        visibleCount: 100000,
                        visibleNodes: Array.from({length: Math.min(payload.limit ?? 20, 100)}, (_, idx) => idx * 100)
                    }
                }
            });
            const {comp} = await createComponent({scene: clustered, time: 0.42}, mockRenderer);
            comp.isCanvasReady = true;
            await expect.poll(() => comp.drawn).toBe(true);

            const description = await comp.describeScene();
            const byteLength  = Buffer.byteLength(JSON.stringify(description), 'utf8');

            expect(byteLength).toBeLessThan(4096);
            expect(description.counts).toEqual({
                clusters: 64,
                edges   : 1000000,
                named   : 0,
                nodes   : 100000,
                paths   : 1,
                unnamed : 100000
            });
            expect(description.time).toBe(0.42);
            expect(description.extent).toMatchObject({
                center: expect.any(Array),
                max   : expect.any(Array),
                min   : expect.any(Array),
                radius: expect.any(Number)
            });
            expect(description.largest.length).toBeGreaterThan(0);
            expect(description.clusters.length).toBeGreaterThan(0);
            expect(description.view.visibleCount).toBe(100000);
            expect(description.view.nodes.length).toBeGreaterThan(0);

            // Unnamed nodes carry index and 3D position and are never omitted
            for (const entry of description.largest) {
                expect(Number.isInteger(entry.index)).toBe(true);
                expect(entry.name).toBeUndefined();
                expect(entry.position).toHaveLength(3);
                expect(typeof entry.size).toBe('number')
            }

            for (const entry of description.view.nodes) {
                expect(Number.isInteger(entry.index)).toBe(true);
                expect(entry.name).toBeUndefined();
                expect(entry.position).toHaveLength(3)
            }

            // Even with an oversized limit request, byte cap remains strictly enforced
            const hugeLimit      = await comp.describeScene({limit: 5000});
            const hugeLimitBytes = Buffer.byteLength(JSON.stringify(hugeLimit), 'utf8');
            expect(hugeLimitBytes).toBeLessThan(4096);
            expect(hugeLimit.truncated).toBe(true);

            // Read-only: setFocus was never invoked by describeScene
            expect(mockRenderer.calls.filter(c => c.name === 'setFocus')).toHaveLength(0)
        });

        test('findNodes, getNeighbours, and getPath resolve names and unnamed nodes without mutating focus', async () => {
            const scene = {
                clusters : [0, 0, 1, 1],
                edges    : [0, 1, 1, 2, 2, 3],
                names    : {texts: ['app-shell', '', 'lodash-old', null]},
                positions: [0, 0, 0, 1.25, 2.5, -0.5, 3, 4, 5, -2, 0.5, 1],
                sizes    : [24, 18, 30, 12]
            };
            const mockRenderer = createMockRenderer({
                getNeighbours: async payload => {
                    mockRenderer.calls.push({name: 'getNeighbours', payload});
                    const adj = {0: [1], 1: [0, 2], 2: [1, 3], 3: [2]};
                    const out = adj[payload.index] ?? [];
                    return {depth: payload.depth ?? 1, nodes: out.slice(0, payload.limit), total: out.length, truncated: out.length > payload.limit}
                },
                getPath: async payload => {
                    mockRenderer.calls.push({name: 'getPath', payload});
                    return payload.from === 0 && payload.to === 3 ? [0, 1, 2, 3] : []
                }
            });
            const {comp} = await createComponent({scene}, mockRenderer);
            comp.isCanvasReady = true;
            await expect.poll(() => comp.drawn).toBe(true);

            // Case-insensitive substring lookup finds named node with position and cluster
            const lodashResult = comp.findNodes({name: 'LODASH'});
            expect(lodashResult).toEqual({
                matches  : [{cluster: 1, index: 2, name: 'lodash-old', position: [3, 4, 5], size: 30}],
                total    : 1,
                truncated: false
            });

            // Unnamed nodes are returned when queried by index, numeric string, or cluster
            expect(comp.findNodes({index: [1, 3]}).matches).toEqual([
                {cluster: 0, index: 1, position: [1.25, 2.5, -0.5], size: 18},
                {cluster: 1, index: 3, position: [-2, 0.5, 1], size: 12}
            ]);
            expect(comp.findNodes({name: '#1'}).matches).toEqual([
                {cluster: 0, index: 1, position: [1.25, 2.5, -0.5], size: 18}
            ]);
            expect(comp.findNodes({cluster: 0}).matches).toHaveLength(2);

            // getNeighbours resolves by name and preserves unnamed neighbour {index, position}
            const neighbours = await comp.getNeighbours({name: 'lodash-old'});
            expect(neighbours).toEqual({
                depth     : 1,
                neighbours: [
                    {cluster: 0, index: 1, position: [1.25, 2.5, -0.5]},
                    {cluster: 1, index: 3, position: [-2, 0.5, 1]}
                ],
                node     : {cluster: 1, index: 2, name: 'lodash-old', position: [3, 4, 5]},
                total    : 2,
                truncated: false
            });

            // getPath accepts name + numeric index and preserves unnamed intermediate nodes
            const path = await comp.getPath({from: 'app-shell', to: 3});
            expect(path).toEqual({
                found : true,
                from  : {cluster: 0, index: 0, name: 'app-shell', position: [0, 0, 0]},
                length: 3,
                nodes : [
                    {cluster: 0, index: 0, name: 'app-shell', position: [0, 0, 0]},
                    {cluster: 0, index: 1, position: [1.25, 2.5, -0.5]},
                    {cluster: 1, index: 2, name: 'lodash-old', position: [3, 4, 5]},
                    {cluster: 1, index: 3, position: [-2, 0.5, 1]}
                ],
                to: {cluster: 1, index: 3, position: [-2, 0.5, 1]}
            });

            // Neither getNeighbours nor getPath altered graphFocus or called setFocus
            expect(comp.graphFocus).toBeNull();
            expect(mockRenderer.calls.filter(c => c.name === 'setFocus')).toHaveLength(0)
        });

        test('toJSON advertises agent methods and compact state without dumping raw scene arrays', async () => {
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
                'setCamera'
            ]);
            expect(() => JSON.stringify(json)).not.toThrow()
        });

        test('agent steering via graphFocus, setCamera, flyTo, and time emits the same events as user input', async () => {
            const scene = {
                edges    : [0, 1],
                names    : {texts: ['root', 'target']},
                positions: [0, 0, 0, 2, 0, 0]
            };
            const {comp, mockRenderer} = await createComponent({scene});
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
            expect(focusEvents[0]).toEqual({graphFocus: {depth: 1, nodes: [1]}, nodes: [0, 1]});
            expect(timeEvents).toEqual([{oldValue: 0, time: 0.65}]);
            expect(mockRenderer.calls.find(c => c.name === 'setTime')?.payload.time).toBe(0.65);

            // Camera steering: setCamera + flyTo by node name
            await comp.setCamera({dist: 8, pitch: 0.4, target: [1, 2, 3], touched: true, yaw: 1.2});
            expect(cameraEvents).toHaveLength(1);
            expect(cameraEvents[0]).toEqual({dist: 8, pitch: 0.4, target: [1, 2, 3], yaw: 1.2});

            await comp.flyTo({distance: 3, duration: 0, name: 'target'});
            expect(cameraEvents).toHaveLength(2);
            expect(cameraEvents[1]).toEqual({dist: 3, pitch: 0.25, target: [1, 0, 0], yaw: 0.5});
            expect(mockRenderer.calls.find(c => c.name === 'flyTo')?.payload.index).toBe(1)
        })
    })
});
