import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'DraggableDragZoneTest'
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import DragZone       from '../../../../src/draggable/DragZone.mjs';
import WorkerBase     from '../../../../src/worker/Base.mjs';

/**
 * @summary Gives the unit worker the real `isDeparture` over a stubbed record of departed windows.
 * @param {...String} windowIds
 * @returns {Function} restores the worker's previous predicates
 */
function recordDepartures(...windowIds) {
    const worker   = Neo.currentWorker,
          previous = {isDeparture: worker.isDeparture, isWindowDeparted: worker.isWindowDeparted};

    worker.isDeparture      = WorkerBase.prototype.isDeparture;
    worker.isWindowDeparted = windowId => windowIds.includes(windowId);

    return () => Object.assign(worker, previous)
}
import '../../../../src/manager/Instance.mjs';

/**
 * Runs one proxy-teardown scenario against a spied `Neo.applyDeltas` and returns the recorded
 * dispatches plus the proxy id captured BEFORE teardown — the id assertions must compare against
 * an independently held value, never against the recorded payload itself. The spy is installed
 * per call and always restored: the delta surface is global, so a leaked recorder would poison
 * sibling specs.
 * @param {Function} scenario Receives the created zone; drives teardown timing.
 * @param {Object} [options]
 * @param {Function} [options.deltaResult] Maps a recorded call to the spy's returned promise —
 *     the seam for simulating the transport's terminal outcomes (a vanished destination rejects
 *     with `code: 'NEO_DEAD_PORT'`; live-window failures reject with any other reason).
 * @returns {Promise<{proxyId: String, recorded: Object[]}>}
 */
async function recordProxyRemoval(scenario, {deltaResult}={}) {
    const
        originalApplyDeltas = Neo.applyDeltas,
        recorded            = [],
        zone                = Neo.create(DragZone, {
            appName : 'DraggableDragZoneTest',
            windowId: 'test-window-1'
        });

    Neo.applyDeltas = (windowId, deltas) => {
        const call = {deltas, windowId};

        recorded.push(call);

        return deltaResult ? deltaResult(call) : Promise.resolve()
    };

    let proxyId;

    try {
        zone.dragProxy = Neo.create(Component, {appName: 'DraggableDragZoneTest'});
        proxyId        = zone.dragProxy.id;

        await scenario(zone);

        // Both teardown paths resolve within the deferral ceiling (30ms) plus microtasks;
        // one settled wait keeps the assertions race-free for the fixed AND the broken shape.
        await new Promise(resolve => setTimeout(resolve, 60))
    } finally {
        Neo.applyDeltas = originalApplyDeltas;
        !zone.isDestroyed && zone.destroy()
    }

    return {proxyId, recorded}
}

test.describe('Neo.draggable.DragZone', () => {
    test('a delayed reset from an ended gesture keeps a newer gesture', async () => {
        let release;

        const first = {}, second = {}, zone = {data: first, timeout: () => new Promise(resolve => {release = resolve})};

        DragZone.prototype.resetData.call(zone);
        zone.data = second;
        release();
        await Promise.resolve();

        expect(zone.data).toBe(second)
    });

    test('useProxy=false keeps the gesture but skips proxy construction', async () => {
        const
            addon              = Neo.main.addon.DragDrop,
            originalSetConfigs = addon.setConfigs,
            owner              = Neo.create(Component, {
                appName: 'DraggableDragZoneTest',
                id     : 'dragzone-no-proxy-owner'
            }),
            zone               = Neo.create(DragZone, {
                appName    : 'DraggableDragZoneTest',
                dragElement: {id: owner.id},
                owner,
                useProxy   : false,
                windowId   : 'test-window-1'
            });

        let proxyCreations = 0;

        const handshakes = [],
              event      = {
                  clientX   : 25,
                  clientY   : 30,
                  gestureId : 7,
                  path      : [{id: owner.id, rect: {height: 40, left: 10, top: 10, width: 80}}],
                  targetPath: []
              };

        addon.setConfigs = async data => {
            handshakes.push(data);
            return {boundaryContainerRect: null}
        };
        zone.createDragProxy = async () => { proxyCreations++ };

        try {
            await zone.dragStart(event);
            await zone.dragStart(event, new AbortController().signal, event.gestureId);

            expect(handshakes[0]).not.toHaveProperty('gestureId');
            expect(handshakes[1].gestureId).toBe(7);
            expect(proxyCreations, 'the no-proxy mode must not instantiate visual drag state').toBe(0);
            expect(zone.dragProxy).toBe(null)
        } finally {
            addon.setConfigs = originalSetConfigs;
            !zone.isDestroyed && zone.destroy();
            !owner.isDestroyed && owner.destroy()
        }
    });

    test('a proxy on a pinch-zoomed page mounts shifted by its fixed origin, and the next drag starts without one', async () => {
        const
            addon              = Neo.main.addon.DragDrop,
            originalSetConfigs = addon.setConfigs,
            origins            = [{x: -141, y: -239}, {x: 0, y: 0}],
            owner              = Neo.create(Component, {appName: 'DraggableDragZoneTest', id: 'dragzone-zoom-owner'}),
            zone               = Neo.create(DragZone, {
                appName    : 'DraggableDragZoneTest',
                dragElement: {id: owner.id},
                owner,
                windowId   : 'test-window-1'
            }),
            event              = {
                clientX   : 25,
                clientY   : 30,
                path      : [{id: owner.id, rect: {height: 40, left: 10, top: 12, width: 80, x: 10, y: 12}}],
                targetPath: []
            };

        addon.setConfigs = async () => ({boundaryContainerRect: null, fixedOrigin: origins.shift()});

        try {
            await zone.dragStart(event);
            expect(zone.dragProxy.style, 'left and top stay client coordinates').toMatchObject({left: '10px', top: '12px', translate: '141px 239px'});

            zone.dragEnd({});
            await zone.dragStart(event);
            expect(zone.dragProxy.style).not.toHaveProperty('translate')
        } finally {
            addon.setConfigs = originalSetConfigs;
            zone.dragProxy && zone.dragEnd({});
            !zone.isDestroyed && zone.destroy();
            !owner.isDestroyed && owner.destroy()
        }
    });

    test('the proxy removal delta survives a zone destroyed inside the deferral window', async () => {
        const {proxyId, recorded} = await recordProxyRemoval(zone => {
            zone.destroyDragProxy();

            // The dying-window race: the zone's owner chain is torn down before the deferred
            // dispatch fires (a closing dock vessel's un-projection lands in the same tick as
            // the drop). destroy() clears and rejects the pending timeout — the removal must
            // dispatch anyway, or the proxy DOM is orphaned in the source window.
            zone.destroy();

            expect(zone.isDestroyed).toBe(true);

            return Promise.resolve()
        });

        expect(recorded, 'exactly one removal dispatch despite the destroyed zone').toHaveLength(1);
        expect(recorded[0].windowId).toBe('test-window-1');
        expect(recorded[0].deltas).toEqual([{action: 'removeNode', id: proxyId}])
    });

    test('the undisturbed teardown dispatches exactly one deferred removal', async () => {
        const {proxyId, recorded} = await recordProxyRemoval(zone => {
            zone.destroyDragProxy();
            return Promise.resolve()
        });

        expect(recorded, 'one dispatch, no duplicates from the survival guard').toHaveLength(1);
        expect(recorded[0].deltas).toEqual([{action: 'removeNode', id: proxyId}])
    });

    test('a proxy still on its way to the DOM leaves once it has arrived, not before', async () => {
        let early;

        const {proxyId, recorded} = await recordProxyRemoval(async zone => {
            const
                {dragProxy} = zone,
                spy         = Neo.applyDeltas,
                sent        = [];

            Neo.applyDeltas = (...args) => {sent.push(args); return spy(...args)};

            dragProxy.isVnodeInitializing = true;
            zone.destroyDragProxy();
            await new Promise(resolve => setTimeout(resolve, 60));

            early = {destroyed: Boolean(dragProxy.isDestroyed), sent: sent.length};

            Object.assign(dragProxy, {isVnodeInitializing: false, mounted: true});
            await new Promise(resolve => setTimeout(resolve, 0));

            expect(dragProxy.isDestroyed).toBe(true)
        });

        expect(early, 'a removal sent now would find no node').toEqual({destroyed: false, sent: 0});
        expect(recorded.map(({deltas}) => deltas)).toEqual([[{action: 'removeNode', id: proxyId}]])
    });

    test('a vanished destination settles silently — the closed-port rejection is owned, not unhandled', async () => {
        // worker.Base's closed-port branch rejects the request promise with a typed reason,
        // `code: 'NEO_DEAD_PORT'`. The detached teardown chain must observe that
        // terminal outcome silently on BOTH surfaces: an unowned rejection escapes as
        // unhandledRejection (which this runner converts into a test failure), and a
        // misclassified one would surface through console.error.
        const
            originalConsoleError = console.error,
            restore              = recordDepartures('test-window-1'),
            surfaced             = [];

        // The evidence half: this window's port was retired, so the dead port IS its departure.
        console.error = (...args) => surfaced.push(args);

        let outcome;

        try {
            outcome = await recordProxyRemoval(zone => {
                zone.destroyDragProxy();
                zone.destroy();
                return Promise.resolve()
            }, {
                deltaResult: () => Promise.reject(Object.assign(new Error('no live port for destination "main"'), {code: 'NEO_DEAD_PORT'}))
            })
        } finally {
            console.error = originalConsoleError;
            restore()
        }

        expect(outcome.recorded, 'the dispatch is still attempted at the vanished destination').toHaveLength(1);
        expect(surfaced, 'expected teardown must not be logged as a failure').toHaveLength(0)
    });

    test('proxy cleanup settles the actual in-flight rejection after its worker retires the window port', async () => {
        const transport = Object.assign(Object.create(WorkerBase.prototype), {
                  channelPorts: {}, departedWindowIds: new Set(), isSharedWorker: true, ports: [], promises: {}
              }),
              sent = [], surfaced = [], currentWorker = Neo.currentWorker,
              originalDeparture = currentWorker.isDeparture, originalError = console.error,
              entry = {appNames: new Set(['DraggableDragZoneTest']), id: 'cleanup-port', windowId: 'test-window-1',
                  port: {close() {}, postMessage: message => sent.push(message)}};
        transport.ports.push(entry);
        currentWorker.isDeparture = transport.isDeparture.bind(transport);
        console.error = (...args) => surfaced.push(args);
        let emitted, outcome;
        try {
            outcome = await recordProxyRemoval(zone => {
                zone.destroyDragProxy();
                zone.destroy();
                return Promise.resolve()
            }, {deltaResult: ({windowId, deltas}) => {
                const pending = transport.promiseMessage(windowId, {action: 'updateDom', deltas, windowId});
                expect(sent).toHaveLength(1);
                expect(transport.isWindowDeparted(windowId)).toBe(false);
                transport.removePort(entry);
                return pending.catch(reason => {emitted = reason; throw reason})
            }});
            expect(emitted).toMatchObject({name: 'PortDisconnectedError', code: 'NEO_DEAD_PORT', windowId: 'test-window-1'});
            expect(transport.isDeparture(emitted)).toBe(true);
            expect(transport.promises).toEqual({});
            expect(outcome.recorded).toHaveLength(1);
            expect(outcome.recorded[0].deltas).toEqual([{action: 'removeNode', id: outcome.proxyId}]);
            expect(surfaced).toEqual([])
        } finally {
            currentWorker.isDeparture = originalDeparture;
            console.error = originalError
        }
    });

    test('a dead port for a window that never departed surfaces — unreachable is not departed', async () => {
        const
            originalConsoleError = console.error,
            restore              = recordDepartures(),
            surfaced             = [];

        console.error = (...args) => surfaced.push(args);

        try {
            await recordProxyRemoval(zone => {
                zone.destroyDragProxy();
                return Promise.resolve()
            }, {
                deltaResult: () => Promise.reject(Object.assign(new Error('no live port for destination "main"'), {code: 'NEO_DEAD_PORT'}))
            })
        } finally {
            console.error = originalConsoleError;
            restore()
        }

        expect(surfaced, 'a misrouted or never-connected window is a defect worth seeing').toHaveLength(1)
    });

    test('a reasonless rejection is no longer classified as teardown — it surfaces', async () => {
        // The historical confusable: the closed-port branch used to reject with bare
        // `undefined`, and this seam treated ANY reasonless rejection as expected teardown.
        // The discrimination now keys on the typed code, so an unexplained failure surfaces
        // instead of vanishing into the teardown classification.
        const
            originalConsoleError = console.error,
            surfaced             = [];

        console.error = (...args) => surfaced.push(args);

        let outcome;

        try {
            outcome = await recordProxyRemoval(zone => {
                zone.destroyDragProxy();
                return Promise.resolve()
            }, {
                deltaResult: () => Promise.reject(undefined)
            })
        } finally {
            console.error = originalConsoleError
        }

        expect(outcome.recorded).toHaveLength(1);
        expect(surfaced, 'a reasonless rejection surfaces exactly once').toHaveLength(1)
    });

    test('a reasoned delta failure in a live window stays visible instead of being swallowed', async () => {
        const
            originalConsoleError = console.error,
            surfaced             = [];

        console.error = (...args) => surfaced.push(args);

        let outcome;

        try {
            outcome = await recordProxyRemoval(zone => {
                zone.destroyDragProxy();
                return Promise.resolve()
            }, {
                deltaResult: () => Promise.reject(new Error('delta transport failure'))
            })
        } finally {
            console.error = originalConsoleError
        }

        expect(outcome.recorded).toHaveLength(1);
        expect(surfaced, 'a reasoned rejection must surface exactly once').toHaveLength(1);
        expect(surfaced[0][1]?.reason?.message, 'the surfaced entry names the failure')
            .toContain('delta transport failure')
    });

    test('register and unregister share ONE root-key expression — a wrapping zone cannot strand a stale id', () => {
        const calls           = [],
              originalAddon   = Neo.main.addon.DragDrop,
              originalGetRoot = DragZone.prototype.getDragElementRoot;

        Neo.main.addon.DragDrop = {
            registerZone  : data => calls.push(['register', data]),
            unregisterZone: data => calls.push(['unregister', data])
        };

        // Simulate the tree/DragZone divergence: the wrapper element is NOT the drag root
        // (the override exists precisely so they can diverge — registration keys must never
        // be recomputed per call site).
        DragZone.prototype.getDragElementRoot = function() { return this.dragElement.cn[0] };

        let zone;

        try {
            zone = Neo.create(DragZone, {
                appName    : 'DraggableDragZoneTest',
                dragElement: {id: 'wrapper', cn: [{id: 'wrapped'}]},
                windowId   : 'test-window-1'
            });

            zone.destroy();

            expect(calls).toHaveLength(2);
            expect(calls[0][0]).toBe('register');
            expect(calls[1][0]).toBe('unregister');
            expect(calls[0][1].dragElementRootId).toBe('wrapped');
            expect(calls[1][1].dragElementRootId).toBe('wrapped');
            expect(calls[0][1].dragElementRootId, 'teardown key === setup key').toBe(calls[1][1].dragElementRootId)
        } finally {
            Neo.main.addon.DragDrop              = originalAddon;
            DragZone.prototype.getDragElementRoot = originalGetRoot;
            zone && !zone.isDestroyed && zone.destroy()
        }
    });

    test('getDragProxyVdom answers an id-free copy of the drag element, wrapped unless useProxyWrapper is off (#19248)', () => {
        const dragElement = {id: 'proxy-vdom-tab', cls: ['neo-tab-header-button'], cn: [{id: 'proxy-vdom-text', tag: 'span', text: 'Live'}]},
              copy        = {cls: ['neo-tab-header-button'], cn: [{tag: 'span', text: 'Live'}]},
              zone        = Neo.create(DragZone, {appName: 'DraggableDragZoneTest', dragElement, windowId: 'test-window-1'}),
              bare        = Neo.create(DragZone, {appName: 'DraggableDragZoneTest', windowId: 'test-window-1'});

        try {
            const vdom = zone.getDragProxyVdom();

            expect(vdom).toEqual({cn: [copy]});
            vdom.cn[0].cn[0].text = 'changed';
            expect(dragElement.cn[0].text, 'each call answers a copy the proxy owns').toBe('Live');

            zone.useProxyWrapper = false;
            expect(zone.getDragProxyVdom()).toEqual(copy);

            zone.dragProxyConfig = {vdom: {cls: ['configured-proxy']}};
            expect(zone.getDragProxyVdom(), 'a configured proxy vdom wins over the drag element').toEqual({cls: ['configured-proxy']});

            expect(bare.getDragProxyVdom(), 'no drag element, no proxy vdom').toBeNull()
        } finally {
            !zone.isDestroyed && zone.destroy();
            !bare.isDestroyed && bare.destroy()
        }
    });

    test('a later proxy copies the drag element as the first proxy showed it, not as the sort zone hid it after', async () => {
        const
            dragElement = {id: 'snapshot-tab', cls: ['neo-tab-header-button'], cn: [{id: 'snapshot-text', tag: 'span', text: 'Audit'}]},
            owner       = {
                cls      : ['neo-is-dragging', 'keep-owner-class'],
                getTheme : () => 'neo-theme-neo-light',
                removeCls: Component.prototype.removeCls
            },
            zone        = Neo.create(DragZone, {appName: 'DraggableDragZoneTest', dragElement, owner, windowId: 'test-window-1'});

        try {
            await zone.createDragProxy({height: 32, width: 48, x: 0, y: 0}, false);

            // what SortZone#onDragStart does to the dragged item once its proxy exists
            dragElement.style = {visibility: 'hidden'};

            expect(zone.getDragProxyVdom(), 'the cross-window proxy shows the tab the drag showed')
                .toEqual({cn: [{cls: ['neo-tab-header-button'], cn: [{tag: 'span', text: 'Audit'}]}]});

            zone.dragEnd({});

            expect(owner.cls).toEqual(['keep-owner-class']);
            expect(zone.getDragProxyVdom().cn[0].style, 'after the gesture, the live element again').toEqual({visibility: 'hidden'})
        } finally {
            !zone.isDestroyed && zone.destroy()
        }
    });

    test('edge-scroll band configs default to 250 and forward through getMainThreadConfigs() (#25122)', () => {
        const
            owner = Neo.create(Component, {appName: 'DraggableDragZoneTest', id: 'dragzone-edge-gap-owner'}),
            zone  = Neo.create(DragZone, {
                appName    : 'DraggableDragZoneTest',
                dragElement: {id: owner.id},
                owner,
                windowId   : 'test-window-1'
            });

        try {
            expect(zone.scrollEdgeGapLeft).toBe(250);
            expect(zone.scrollEdgeGapTop).toBe(250);
            expect(zone.getMainThreadConfigs()).toMatchObject({scrollEdgeGapLeft: 250, scrollEdgeGapTop: 250});

            zone.set({scrollEdgeGapLeft: 48, scrollEdgeGapTop: 0});
            expect(zone.getMainThreadConfigs()).toMatchObject({scrollEdgeGapLeft: 48, scrollEdgeGapTop: 0})
        } finally {
            !zone.isDestroyed && zone.destroy();
            !owner.isDestroyed && owner.destroy()
        }
    });

    test('createDragProxy honors both the released 14.1.0 positional signal and data.signal (#23776)', async () => {
        const
            dragElement = {id: 'abort-tab', cls: ['neo-tab-header-button'], cn: [{id: 'abort-text', tag: 'span', text: 'Signal'}]},
            owner       = {
                cls      : [],
                getTheme : () => 'neo-theme-neo-light',
                removeCls: Component.prototype.removeCls
            },
            zone        = Neo.create(DragZone, {
                appName    : 'DraggableDragZoneTest',
                dragElement,
                owner,
                windowId   : 'test-window-1'
            }),
            rect        = {height: 32, width: 48, x: 0, y: 0},
            abortedPos  = new AbortController(),
            abortedData = new AbortController(),
            live        = new AbortController();

        abortedPos.abort();
        abortedData.abort();

        try {
            expect(await zone.createDragProxy(rect, true, abortedPos.signal), 'aborted positional 3rd-arg signal skips proxy creation').toBeUndefined();
            expect(zone.dragProxy, 'aborted positional signal allocates no proxy').toBeNull();

            expect(await zone.createDragProxy({...rect, signal: abortedData.signal}, true), 'aborted data.signal skips proxy creation').toBeUndefined();
            expect(zone.dragProxy, 'aborted data.signal allocates no proxy').toBeNull();

            const proxy = await zone.createDragProxy({...rect, signal: live.signal}, true, live.signal);

            expect(proxy, 'uncanceled signal creates the drag proxy').toBeTruthy();
            expect(zone.dragProxy).toBe(proxy)
        } finally {
            zone.dragProxy && !zone.dragProxy.isDestroyed && zone.dragProxy.destroy();
            !zone.isDestroyed && zone.destroy()
        }
    });
});
