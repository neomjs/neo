import {setup} from '../../setup.mjs';

const appName = 'UpdateWedgeTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true,
        useVdomWorker          : false, // Required: Neo.vdom.Helper runs locally and is stubbable
        logVdomUpdateCollisions: false
    },
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import Container      from '../../../../src/container/Base.mjs';
import VdomHelper     from '../../../../src/vdom/Helper.mjs';
import VDomUpdate     from '../../../../src/manager/VDomUpdate.mjs';

class WedgeChild extends Component {
    static config = {
        className: 'Test.WedgeChild',
        ntype    : 'test-wedge-child',
        _vdom    : {tag: 'div', cls: ['wedge-child']}
    }
}
WedgeChild = Neo.setupClass(WedgeChild);

class WedgeContainer extends Container {
    static config = {
        className: 'Test.WedgeContainer',
        items    : []
    }
}
WedgeContainer = Neo.setupClass(WedgeContainer);

/**
 * @summary Regression net for the permanent in-flight vdom update wedge.
 *
 * Convicted live: a delta that threw inside the Main thread's `processQueue` dropped its reply,
 * leaving every component awaiting that batch with `isVdomUpdating: true` FOREVER — its own
 * updates gated off, ancestor updates yielding to it, and the worker-side vnode lying about
 * applied state (self-heal impossible: diffs against the lie are empty). The failure was fully
 * silent for ~25 minutes of a production session.
 *
 * The fix contract pinned here:
 * 1. A FAILED update must SETTLE (reject), never hang — and must release all in-flight state.
 * 2. A failed update must NOT adopt a vnode the DOM never received (the vnode stays truthful,
 *    so the next cycle re-diffs and self-heals).
 * 3. `initVnode` failures release in-flight state too (the same leak, render-path flavor).
 * 4. The watchdog screams about any in-flight update that outlives its threshold — wedges can
 *    never be silent again, whatever their mechanism.
 */
test.describe('VdomLifecycle update wedge (#12946)', () => {
    let testIdCounter = 0;
    const getUniqueId = (prefix) => `${prefix}-${Date.now()}-${testIdCounter++}`;
    let createdComponentIds = [];

    const originalUpdateBatch = VdomHelper.updateBatch;
    const originalCreate      = VdomHelper.create;
    const realApplyDeltas     = Neo.applyDeltas;

    test.afterEach(() => {
        VdomHelper.updateBatch = originalUpdateBatch;
        VdomHelper.create      = originalCreate;
        Neo.applyDeltas        = realApplyDeltas;

        createdComponentIds.forEach(id => {
            Neo.getComponent(id)?.destroy();
        });
        createdComponentIds = [];
    });

    test('a rejected update batch settles, releases in-flight state and does NOT adopt a vnode', async () => {
        Neo.applyDeltas = async () => {};

        const containerId = getUniqueId('wedge-container');
        const childId     = getUniqueId('wedge-child');
        createdComponentIds.push(containerId);

        const container = Neo.create(WedgeContainer, {
            appName,
            id   : containerId,
            items: [{module: WedgeChild, id: childId, text: 'pristine'}]
        });

        await container.initVnode(true);
        container.mounted = true;

        const child = container.items[0];
        await container.promiseUpdate();

        const vnodeBefore = child.vnode;

        // The apply boundary fails: pre-fix, this hung forever (the wedge). Post-fix it rejects.
        // The content mutation settles first so the promiseUpdate below INITIATES its own cycle —
        // a promise queued onto someone else's failing flight is a separate (documented) gap.
        VdomHelper.updateBatch = () => Promise.reject({data: {error: 'test-injected apply failure'}});

        child.text = 'lost-to-the-wedge';
        await new Promise(resolve => setTimeout(resolve, 50));
        await expect(child.promiseUpdate()).rejects.toBeTruthy();

        // The in-flight state is fully released — no permanent wedge, no poisoned registry
        expect(child.isVdomUpdating).toBe(false);
        expect(VDomUpdate.inFlightUpdateMap.has(child.id)).toBe(false);

        // The vnode was NOT adopted: it still holds the last DOM-confirmed truth, so the next
        // diff re-sends the lost content instead of producing the empty-diff self-heal trap
        expect(child.vnode).toBe(vnodeBefore);

        // Self-heal: with the boundary healthy again, the next organic cycle delivers the content.
        // (Deliberate contract: a rejected update does NOT auto-retry — a deterministic failure
        // would hot-loop. The error is loud; the next triggered update re-diffs from the truthful
        // vnode.) The re-update may merge into the parent's cycle, so we drive the parent too and
        // assert CONTENT truth rather than reference identity.
        VdomHelper.updateBatch = originalUpdateBatch;

        child.text = 'healed';
        await new Promise(resolve => setTimeout(resolve, 100));

        expect(child.isVdomUpdating).toBe(false);
        expect(child.vnode.textContent ?? child.vnode.childNodes?.[0]?.textContent).toBe('healed');
    });

    test('#12957: a promiseUpdate() queued onto a failing in-flight flight rejects, not resolve-only', async () => {
        Neo.applyDeltas = async () => {};

        const containerId = getUniqueId('wedge-container');
        const childId     = getUniqueId('wedge-child');
        createdComponentIds.push(containerId);

        const container = Neo.create(WedgeContainer, {
            appName,
            id   : containerId,
            items: [{module: WedgeChild, id: childId, text: 'pristine'}]
        });

        await container.initVnode(true);
        container.mounted = true;

        const child = container.items[0];
        await container.promiseUpdate();

        // The apply boundary fails for the in-flight flight below.
        VdomHelper.updateBatch = () => Promise.reject({data: {error: 'test-injected apply failure'}});

        // Flight 1 enters in-flight synchronously (executeVdomUpdate flips isVdomUpdating before its
        // macrotask yield), so flight 2 — issued with no await between — parks ONTO flight 1's cycle.
        const flight1 = child.promiseUpdate();
        expect(child.isVdomUpdating).toBe(true);

        // Flight 2 lands while flight 1 is in-flight. Previously this parked resolve-only with no
        // reject: if flight 1 failed, flight 2 could never settle (resolve-late at best, permanent
        // hang at worst). It must now reject honestly off the shared failed flight.
        const flight2 = child.promiseUpdate();

        await expect(flight1).rejects.toBeTruthy();
        await expect(flight2).rejects.toBeTruthy();

        // Let the bounded post-failure drain (needsVdomUpdate set by flight 2) settle.
        await new Promise(resolve => setTimeout(resolve, 50));

        // No wedge: the shared in-flight state is released.
        expect(child.isVdomUpdating).toBe(false);
        expect(VDomUpdate.inFlightUpdateMap.has(child.id)).toBe(false);
    });

    test('#18297: a promiseUpdate() parked behind a FAILING descendant flight settles instead of hanging', async () => {
        Neo.applyDeltas = async () => {};

        const containerId = getUniqueId('wedge-container');
        const childId     = getUniqueId('wedge-child');
        createdComponentIds.push(containerId);

        const container = Neo.create(WedgeContainer, {
            appName,
            id   : containerId,
            items: [{module: WedgeChild, id: childId, text: 'pristine'}]
        });

        await container.initVnode(true);
        container.mounted = true;

        const child = container.items[0];
        await container.promiseUpdate();

        VdomHelper.updateBatch = () => Promise.reject({data: {error: 'test-injected apply failure'}});

        // The child's flight enters in-flight synchronously and registers itself as an in-flight
        // descendant of the container.
        const childFlight = child.promiseUpdate();
        expect(child.isVdomUpdating).toBe(true);
        expect(VDomUpdate.hasInFlightDescendants(container.id)).toBe(true);

        // The container yields to its in-flight descendant instead of starting a flight of its own:
        // its update waits in the post-update queue keyed on the child, to run once the child's
        // flight completes. A success drains that queue; this arm asks what a failure does with it.
        const parentFlight = container.promiseUpdate();
        expect(container.isVdomUpdating, 'the parent yielded to the in-flight descendant').toBe(false);

        await expect(childFlight).rejects.toBeTruthy();

        // The failing child released its in-flight state, so nothing blocks the parent any more.
        expect(VDomUpdate.hasInFlightDescendants(container.id)).toBe(false);

        // Pre-fix the queue keyed on the failed child was never drained, so the parent's promise
        // could settle by no route at all: the dock's projection transaction, awaiting exactly such a
        // flight, stayed suspended with two shells in the host and its recovery never ran.
        const outcome = await Promise.race([
            parentFlight.then(() => 'settled', () => 'settled'),
            new Promise(resolve => setTimeout(() => resolve('hung'), 300))
        ]);

        expect(outcome, 'a parent parked behind a failing descendant flight settles').toBe('settled');

        // Released, the parent runs its own flight against the same failing boundary and rejects
        // honestly — its own outcome, not the child's, decides the promise.
        await expect(parentFlight).rejects.toBeTruthy();

        expect(container.isVdomUpdating).toBe(false);
        expect(VDomUpdate.inFlightUpdateMap.has(container.id)).toBe(false);
    });

    test('#18297: a promiseUpdate() parked behind a FAILING descendant render flight settles too', async () => {
        Neo.applyDeltas = async () => {};

        const containerId = getUniqueId('wedge-container');
        const childId     = getUniqueId('wedge-child');
        createdComponentIds.push(containerId);

        const container = Neo.create(WedgeContainer, {
            appName,
            id   : containerId,
            items: []
        });

        await container.initVnode(true);
        container.mounted = true;
        await container.promiseUpdate();

        // A silently inserted child has no vnode yet: its render flight is the in-flight descendant
        // the parent yields to, and it fails at the create boundary — the same gap, render-path flavour.
        const child = container.insert(0, {module: WedgeChild, id: childId, text: 'unborn'}, true);

        VdomHelper.create = () => Promise.reject(new Error('test-injected create failure'));

        const childFlight = child.initVnode(true);
        expect(VDomUpdate.hasInFlightDescendants(container.id), 'the render flight is an in-flight descendant').toBe(true);

        const parentFlight = container.promiseUpdate();
        expect(container.isVdomUpdating, 'the parent yielded to the in-flight descendant').toBe(false);

        await expect(childFlight).rejects.toThrow('test-injected create failure');

        const outcome = await Promise.race([
            parentFlight.then(() => 'settled', () => 'settled'),
            new Promise(resolve => setTimeout(() => resolve('hung'), 300))
        ]);

        expect(outcome, 'a parent parked behind a failing descendant render flight settles').toBe('settled');
        expect(container.isVdomUpdating).toBe(false);
        expect(VDomUpdate.inFlightUpdateMap.has(container.id)).toBe(false);
    });

    test('REGRESSION: initVnode failure releases the flag and the in-flight registry entry', async () => {
        const containerId = getUniqueId('wedge-container');
        createdComponentIds.push(containerId);

        const container = Neo.create(WedgeContainer, {
            appName,
            id   : containerId,
            items: [{module: WedgeChild, id: getUniqueId('wedge-child')}]
        });

        VdomHelper.create = () => Promise.reject(new Error('test-injected create failure'));

        await expect(container.initVnode(true)).rejects.toThrow('test-injected create failure');

        // Pre-fix: both leaked TRUE/registered forever — the component could never update again,
        // and every ancestor update yielded to the ghost in-flight entry
        expect(container.isVdomUpdating).toBe(false);
        expect(VDomUpdate.inFlightUpdateMap.has(container.id)).toBe(false);
    });

    test('the wedge watchdog screams about an in-flight update that never settles', () => {
        const errors               = [],
              pending              = new Map(),
              originalError        = console.error,
              originalSetTimeout   = globalThis.setTimeout,
              originalClearTimeout = globalThis.clearTimeout,
              wedged               = 'wedged-component-x',
              healthy              = 'healthy-component-y';
        let nextId = 0;

        console.error = (...args) => {errors.push(args.join(' '))};
        globalThis.setTimeout = (callback, delay) => {
            const id = ++nextId;
            pending.set(id, {callback, delay});
            return id
        };
        globalThis.clearTimeout = id => pending.delete(id);

        try {
            VDomUpdate.registerInFlightUpdate(wedged, 1);
            const wedgeTimer = VDomUpdate.watchdogTimerMap.get(wedged),
                  scheduled  = pending.get(wedgeTimer);
            expect(scheduled?.delay).toBe(VDomUpdate.watchdogThreshold);

            pending.delete(wedgeTimer);
            scheduled.callback();
            expect(errors).toHaveLength(1);
            expect(errors[0]).toContain(wedged);
            expect(errors[0]).toContain('12946');
            expect(VDomUpdate.watchdogTimerMap.has(wedged)).toBe(false);

            VDomUpdate.registerInFlightUpdate(healthy, 1);
            const healthyTimer = VDomUpdate.watchdogTimerMap.get(healthy);
            expect(pending.has(healthyTimer)).toBe(true);

            VDomUpdate.unregisterInFlightUpdate(healthy);
            expect(pending.has(healthyTimer)).toBe(false);
            expect(VDomUpdate.watchdogTimerMap.has(healthy)).toBe(false)
        } finally {
            VDomUpdate.unregisterInFlightUpdate(wedged);
            VDomUpdate.unregisterInFlightUpdate(healthy);
            console.error           = originalError;
            globalThis.setTimeout   = originalSetTimeout;
            globalThis.clearTimeout = originalClearTimeout
        }
    });
});
