import {setup} from '../../setup.mjs';

const appName = 'CoreVdomDestroyCancellationTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true,
        // Load-bearing: `VdomLifecycle` applies a flight's deltas inside
        // `if (!Neo.config.useVdomWorker && …)`. At the harness default of `true` that call is
        // unreachable and the zero-deltas assertion below cannot fail for the reason it names.
        useVdomWorker          : false
    },
    appConfig: {
        name: appName
    }
});

import {test, expect}   from '@playwright/test';
import Neo              from '../../../../src/Neo.mjs';
import * as core        from '../../../../src/core/_export.mjs';
import ChipField        from '../../../../src/form/field/Chip.mjs';
import Component        from '../../../../src/component/Base.mjs';
import ComponentManager from '../../../../src/manager/Component.mjs';
import Container        from '../../../../src/container/Base.mjs';
import FunctionalBase   from '../../../../src/functional/component/Base.mjs';
import VDomUpdate       from '../../../../src/manager/VDomUpdate.mjs';
import VdomHelper       from '../../../../src/vdom/Helper.mjs';
import WorkerBase       from '../../../../src/worker/Base.mjs';

/**
 * @summary The smallest functional component: one div, so its flight is the only thing under test.
 * @class Test.Unit.Core.VdomDestroyCancellation.FunctionalChild
 * @extends Neo.functional.component.Base
 */
class FunctionalChild extends FunctionalBase {
    static config = {
        className: 'Test.Unit.Core.VdomDestroyCancellation.FunctionalChild'
    }

    createVdom() {
        return {tag: 'div', text: 'functional'}
    }
}

FunctionalChild = Neo.setupClass(FunctionalChild);

/**
 * @summary Draws its way out before it goes, as a toast does.
 * @class Test.Unit.Core.VdomDestroyCancellation.FadingItem
 * @extends Neo.component.Base
 */
class FadingItem extends Component {
    static config = {
        className: 'Test.Unit.Core.VdomDestroyCancellation.FadingItem'
    }

    async destroy(...args) {
        this.addCls('fade-out');
        this.isWaiting = VDomUpdate.postUpdateQueueMap.get(this.parentId)?.children.some(({childId}) => childId === this.id);
        await this.promiseUpdate();
        super.destroy(...args)
    }
}

FadingItem = Neo.setupClass(FadingItem);

/**
 * @summary Creates a mounted page, so that its updates wait for each other as on a screen, and lets the first ones end.
 * @param {Object[]} items
 * @returns {Promise<Neo.container.Base>}
 */
const openPage = async items => {
    const page = Neo.create(Container, {appName, items});

    await page.initVnode(true);
    page.mounted = true;
    await page.promiseUpdate();

    return page
};

/**
 * @summary Reads how a promise ends, so that a red run names a promise which never does.
 * @param {Promise} promise
 * @param {Number} ms
 * @returns {Promise<*>} `'resolved'`, the reason of a rejection, or `'pending'`
 */
const settle = (promise, ms) => Promise.race([
    promise.then(() => 'resolved', reason => reason),
    new Promise(resolve => setTimeout(() => resolve('pending'), ms))
]);

/**
 * The destruction-as-flight-cancellation-boundary pin: start a flight, destroy the initiator,
 * then resolve the stale success payload — the public promise must already have rejected with
 * the house destroy sentinel, ZERO deltas may apply from the stale payload, no in-flight /
 * callback / post-update residue may remain, and an ancestor that yielded to the flight must
 * restart its own update exactly once.
 */
test.describe('VdomLifecycle destroy cancellation boundary', () => {
    test('destroying during the collection yield sends no later batch', async () => {
        const component     = Neo.create(Component, {appName, id: 'vdc-before-collect'}),
              originalSet   = globalThis.setTimeout, originalClear = globalThis.clearTimeout,
              originalBatch = VdomHelper.updateBatch, scheduled = [], cleared = [], batches = [];
        await component.ready();
        await component.initVnode();

        globalThis.setTimeout = (callback, delay) => {
            const timer = {callback, delay};
            scheduled.push(timer);
            return timer
        };
        globalThis.clearTimeout = timer => cleared.push(timer);
        VdomHelper.updateBatch = async data => {batches.push(data); return {vnodes: {}, deltas: []}};

        try {
            const flight = component.executeVdomUpdate();
            const yields = scheduled.filter(timer => timer.delay === 1);
            expect(yields).toHaveLength(1);
            component.destroy();
            expect(cleared).toContain(yields[0]);
            yields[0].callback();
            await flight;
            expect(batches).toEqual([]);
            expect(VDomUpdate.inFlightUpdateMap.has('vdc-before-collect')).toBe(false);
            expect(VDomUpdate.hasPromiseCallbacks('vdc-before-collect')).toBe(false)
        } finally {
            component.destroy();
            VdomHelper.updateBatch = originalBatch;
            globalThis.setTimeout = originalSet;
            globalThis.clearTimeout = originalClear
        }
    });

    test('flight -> destroy -> stale resolve: reject with sentinel, zero deltas, no residue, ancestor restarts once', async () => {
        const realUpdateBatch = VdomHelper.updateBatch;
        const realApplyDeltas = Neo.applyDeltas;

        let armed = null,
            parent, child;

        /**
         * Payloads, not a call count: `Neo.applyDeltas` is module-global and a worker runs spec
         * files in one process, so a count cannot distinguish this flight's deltas from anyone
         * else's. Recorded so a failure names the delta it caught.
         * @type {Object[]}
         */
        const applied = [];

        /**
         * The batches served the armed promise, by the ids they carry. Only the child's own batch
         * may be served: `VdomLifecycle`'s guard gates on the flight INITIATOR, so a live joiner
         * would legitimately apply a destroyed peer's payload. Asserted, so an ancestor-timing
         * change trips an arm rather than becoming the cause.
         * @type {String[]}
         */
        const armedJoiners = [];

        VdomHelper.updateBatch = function(data) {
            const ids = Object.keys(data?.updates || {});

            if (armed && ids.includes('vdc-child')) {
                armedJoiners.push(ids.join('+'));
                return armed.promise
            }

            return realUpdateBatch.call(this, data)
        };
        Neo.applyDeltas = function(windowId, deltas) {
            applied.push(...(Array.isArray(deltas) ? deltas : [deltas]));
            return realApplyDeltas?.apply(this, arguments)
        };

        try {
            VDomUpdate.mergedCallbackMap.clear();
            VDomUpdate.postUpdateQueueMap.clear();
            ComponentManager.clear();

            parent = Neo.create(Container, {
                appName,
                id   : 'vdc-parent',
                items: [{module: Component, id: 'vdc-child', html: 'gen1'}]
            });

            await parent.initVnode();

            child = Neo.getComponent('vdc-child');
            expect(child).toBeTruthy();

            // Arm the deferred and start the child's flight.
            let resolveStale;
            armed = {};
            armed.promise = new Promise(resolve => resolveStale = resolve);

            child.html = 'gen2';
            const flight = child.promiseUpdate();

            await new Promise(resolve => setTimeout(resolve, 20)); // let the flight depart (macrotask yield inside)
            expect(VDomUpdate.inFlightUpdateMap.has('vdc-child'), 'the flight must be registered in-flight').toBe(true);

            // The ancestor queues behind the in-flight child (the exact registration
            // `isChildUpdating()` performs when a mounted parent yields — headless components
            // defer before that branch, so the queue entry is armed through the manager's own
            // API; the release semantics under test are identical).
            let   parentUpdates    = 0;
            const realParentUpdate = parent.update.bind(parent);
            parent.update = () => { parentUpdates++; return realParentUpdate() };

            VDomUpdate.registerPostUpdate('vdc-child', 'vdc-parent', null);
            expect(VDomUpdate.postUpdateQueueMap.get('vdc-child'), 'the parent must queue behind the child flight').toBeTruthy();

            // DESTROY mid-flight: the cancellation boundary.
            child.destroy();

            await expect(flight, 'the public promise must reject with the house destroy sentinel').rejects.toBe(Neo.isDestroyed);

            expect(VDomUpdate.inFlightUpdateMap.has('vdc-child'), 'no in-flight residue').toBe(false);
            expect(VDomUpdate.hasPromiseCallbacks('vdc-child'),   'no callback residue (the leak)').toBe(false);
            expect(VDomUpdate.postUpdateQueueMap.get('vdc-child'),'no post-update residue').toBeFalsy();
            expect(parentUpdates, 'the waiting ancestor restarts exactly once').toBe(1);

            // Only the child's own batch may hold the armed promise. A second entry here means a
            // live component is being served a destroyed peer's payload — see `armedJoiners`.
            expect(armedJoiners, 'only the destroyed child\'s own batch received the armed promise').toEqual(['vdc-child']);

            // Resolve the STALE success payload after destruction: nothing of the child's may apply.
            applied.length = 0;
            resolveStale({
                deltas: [{action: 'updateVtext', id: 'vdc-child', value: 'stale'}],
                vnodes: {'vdc-child': {id: 'vdc-child', nodeName: 'div'}}
            });

            // In-window control: someone else's delta, applied on purpose. It must be RECORDED
            // (proving the recorder is attached, not silently detached) and NOT attributed to the
            // destroyed flight. This is the shape ambient traffic from a neighbouring spec takes.
            Neo.applyDeltas(parent.windowId, {action: 'updateVtext', id: 'vdc-unrelated', value: 'ambient'});

            await new Promise(resolve => setTimeout(resolve, 20));

            expect(applied.some(delta => delta?.id === 'vdc-unrelated'), 'the recorder must be live').toBe(true);

            const staleApplied = applied.filter(delta => delta?.id === 'vdc-child');

            expect(staleApplied, `a stale success payload from a destroyed flight must apply ZERO deltas — applied in window: ${JSON.stringify(applied)}`).toEqual([])
        } finally {
            VdomHelper.updateBatch = realUpdateBatch;
            Neo.applyDeltas        = realApplyDeltas;
            armed                  = null;
            parent?.destroy?.()
        }
    });

    /**
     * The functional family reaches the same boundary: `functional.component.Base` extends `component.Abstract`, not
     * `component.Base`. Its flight here never replies, as a lost reply would not.
     */
    test('a functional component destroyed mid-flight releases its flight, and its ancestor updates again', async () => {
        const realUpdateBatch = VdomHelper.updateBatch,
              realError       = console.error,
              threshold       = VDomUpdate.watchdogThreshold,
              wedged          = [];

        let parent;

        VdomHelper.updateBatch = function(data) {
            return Object.keys(data?.updates || {}).includes('vdc-functional') ? new Promise(() => {}) : realUpdateBatch.call(this, data)
        };
        console.error = (...args) => String(args[0]).startsWith('vdom update wedged') && wedged.push(args[0]);
        // The watchdog arms per flight, so the short threshold is set before the flight departs
        VDomUpdate.watchdogThreshold = 50;

        try {
            parent = Neo.create(Container, {appName, id: 'vdc-functional-parent', items: [{module: FunctionalChild, id: 'vdc-functional'}]});

            // Mounted: a headless component defers its own update, so only a mounted ancestor can yield to the child
            await parent.initVnode(true);
            parent.mounted = true;

            const child  = Neo.getComponent('vdc-functional'),
                  flight = child.promiseUpdate();

            await new Promise(resolve => setTimeout(resolve, 20));
            expect(VDomUpdate.inFlightUpdateMap.has('vdc-functional'), 'the flight must be registered in-flight').toBe(true);

            // The container's own removal destroys the child and drops it from the parent's vdom
            parent.remove(child);

            // Soft, so a red run names every residue, not just the first
            expect.soft(await settle(flight, 1000), 'the public promise rejects with the house destroy sentinel').toBe(Neo.isDestroyed);
            expect.soft(VDomUpdate.inFlightUpdateMap.has('vdc-functional'), 'no in-flight residue').toBe(false);
            expect.soft(VDomUpdate.descendantInFlightMap.get(parent.id)?.has('vdc-functional') ?? false, 'the ancestor no longer yields to it').toBe(false);

            await new Promise(resolve => setTimeout(resolve, 100));
            expect.soft(wedged, 'a destroyed component is not reported as wedged').toEqual([]);
            // A generous deadline: it only runs out on the red path, where the update never settles
            expect(await settle(parent.promiseUpdate(), 2000), 'the ancestor\'s own update settles').toBe('resolved')
        } finally {
            VdomHelper.updateBatch       = realUpdateBatch;
            console.error                = realError;
            VDomUpdate.watchdogThreshold = threshold;
            // A red run must not leak this flight into the next spec
            VDomUpdate.unregisterInFlightUpdate('vdc-functional');
            parent?.destroy?.()
        }
    });

    /**
     * A parent destroys its children one by one. The second chip releases the field, which waited behind its flight:
     * the field is being destroyed itself, and its first chip is gone.
     */
    test('a page which is emptied while a chip updates goes away completely', async () => {
        const page = await openPage([{
                  module      : ChipField,
                  displayField: 'name',
                  store       : {data: [{id: 1, name: 'Ann'}, {id: 2, name: 'Bea'}], model: {fields: [{name: 'id'}, {name: 'name'}]}},
                  value       : [1, 2],
                  valueField  : 'id'
              }, {
                  module: Component
              }]),
              [field, neighbour] = page.items,
              {valueList}        = field,
              chip               = valueList.items[1],
              ids                = [field, valueList, ...valueList.items, neighbour].map(({id}) => id);

        chip.text = 'Beatrice';

        const update = field.promiseUpdate();

        expect(VDomUpdate.postUpdateQueueMap.get(chip.id)?.children[0].childId, 'the field waits behind the chip').toBe(field.id);

        // Soft, so a red run names everything that stays, not just the error
        expect.soft(() => page.removeAll()).not.toThrow();
        expect.soft(ids.filter(id => Neo.getComponent(id)), 'nothing of the page stays registered').toEqual([]);
        expect.soft(page.items.length, 'the page is empty').toBe(0);
        expect(await settle(update, 1000), 'the public promise rejects with the house destroy sentinel').toBe(Neo.isDestroyed);

        page.destroy()
    });

    /**
     * The other way round: an item waits behind its page. It is whole, and goes only after it has drawn its last state.
     */
    Object.entries({
        'the item goes'      : item => item.destroy(),
        'its whole page goes': item => item.parent.destroy()
    }).forEach(([what, leave]) => {
        test(`an item which draws its way out while its page updates gets there: ${what}`, async () => {
            const page            = await openPage([{module: FadingItem}]),
                  realApplyDeltas = Neo.applyDeltas,
                  sent            = Promise.withResolvers(),
                  written         = Promise.withResolvers(),
                  [item]          = page.items,
                  {id}            = item;

            try {
                Neo.applyDeltas = () => {sent.resolve(); return written.promise};
                page.add({module: Component});
                await sent.promise;

                leave(item);
                expect(item.isWaiting, 'the item waits behind the page').toBe(true);

                Neo.applyDeltas = realApplyDeltas;
                written.resolve();

                await expect.poll(() => Boolean(Neo.getComponent(id)), 'the item draws its last state and goes').toBe(false);
                expect(VDomUpdate.hasPromiseCallbacks(id), 'no callback residue').toBe(false)
            } finally {
                Neo.applyDeltas = realApplyDeltas;
                page.destroy()
            }
        })
    });

    /**
     * A window that closes mid-flight rejects the flight as `worker.Base#removePort` does: a `PortDisconnectedError`
     * with `code: 'NEO_DEAD_PORT'` and the window's id, which the worker's departure record makes teardown. The flight
     * releases like any failed one but reports nothing. The same rejection for a window that never departed is loud.
     */
    test('a flight whose window disconnected settles quietly, while any other unawaited failure still logs', async () => {
        const realUpdateBatch = VdomHelper.updateBatch,
              realError       = console.error,
              realIsDeparture = Neo.currentWorker.isDeparture,
              logged          = [],
              component       = Neo.create(Component, {appName, id: 'vdc-window-gone', html: 'gen1', windowId: 'vdc-window'}),
              worker          = Object.assign(Object.create(WorkerBase.prototype), {departedWindowIds: new Set()}),
              portGone        = () => Object.assign(new Error('Worker port disconnected before reply'),
                  {code: 'NEO_DEAD_PORT', name: 'PortDisconnectedError', windowId: component.windowId});

        const flightFailing = async error => {
            VdomHelper.updateBatch = () => Promise.reject(error);
            component.update();
            await new Promise(resolve => setTimeout(resolve, 20))
        };

        try {
            await component.initVnode(true);
            component.mounted = true;

            console.error                 = (...args) => logged.push(args[0]);
            Neo.currentWorker.isDeparture = (reason, windowId) => worker.isDeparture(reason, windowId);

            worker.departedWindowIds.add(component.windowId);
            await flightFailing(portGone());

            expect(component.isVdomUpdating, 'the flight released').toBe(false);
            expect(logged, 'a closed window is not a failure to report').toEqual([]);

            await flightFailing(new Error('any other failure'));

            expect(logged, 'which any other failure still is').toEqual(['vdom update failed']);

            worker.departedWindowIds.clear();
            await flightFailing(portGone());

            expect(logged, 'and so is a dead port for a window that never departed').toEqual(['vdom update failed', 'vdom update failed'])
        } finally {
            VdomHelper.updateBatch        = realUpdateBatch;
            console.error                 = realError;
            Neo.currentWorker.isDeparture = realIsDeparture;
            component.destroy()
        }
    });
});
