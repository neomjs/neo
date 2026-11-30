import {setup} from '../../setup.mjs';

const appName = 'UpdateSchedulingTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        logVdomUpdateCollisions: false,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        isMounted        : () => true,
        name             : appName,
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import Component          from '../../../../src/component/Base.mjs';
import Container          from '../../../../src/container/Base.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import InstanceManager    from '../../../../src/manager/Instance.mjs';
import VDomUpdate         from '../../../../src/manager/VDomUpdate.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';

/**
 * @summary The update scheduling contract: an ancestor waits for every in-flight descendant, and a wedged flight
 * releases only the queued scopes it doesn't reach.
 *
 * Each spec holds one `VdomHelper.updateBatch` call at a gate, as a slow or lost reply would, and records every batch.
 * S2 and S7 state what waits behind a healthy flight, and until when. S3, S5, S6 and S9 hold under any scheduling
 * option. S8, S11, S14 and S15 hold a reply past a shortened watchdog.
 */
test.describe('VDOM update scheduling: the strict upward yield and the wedge release', () => {
    const originalError       = console.error,
          originalThreshold   = VDomUpdate.watchdogThreshold,
          originalUpdateBatch = VdomHelper.updateBatch;

    let batches = [],
        created = [],
        gates   = [],
        reports = [],
        run     = 0;

    const id    = name => `scheduling-${name}-${++run}`,
          flown = component => batches.filter(batch => batch.roots.includes(component.id)).length,
          leaf  = (name, text) => ({module: Component, id: id(name), text}),
          shows = (component, value) => JSON.stringify(component.vnode).includes(value),
          sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

    // Counts each promise's settlements: a resolve adds 1, a rejection 100
    const count = (settles, key, promise) => {
        settles[key] = 0;
        promise.then(() => settles[key]++, () => settles[key] += 100)
    };

    const mount = async config => {
        const root = Neo.create(Container, {appName, ...config});

        created.push(root);
        await root.initVnode(true);
        root.mounted = true;
        await root.promiseUpdate();
        return root
    };

    /**
     * Holds the first `holdCount` batches at a gate and records every batch's roots and deltas.
     * @param {Number} holdCount
     * @param {Number} [failIndex=-1] The batch that throws once its gate opens
     */
    const record = (holdCount, failIndex=-1) => {
        batches = [];
        gates   = Array.from({length: holdCount}, () => {
            const gate = {};
            gate.entered = new Promise(resolve => {gate.enter = resolve});
            gate.held    = new Promise(resolve => {gate.release = resolve});
            return gate
        });

        VdomHelper.updateBatch = async function(data) {
            const position = batches.length,
                  batch    = {roots: Object.keys(data.updates)};

            batches.push(batch);

            if (gates[position]) {
                gates[position].enter();
                await gates[position].held
            }

            if (position === failIndex) throw new Error('forced flight failure');

            const response = await originalUpdateBatch.call(this, data);

            batch.deltas = response.deltas || [];
            return response
        }
    };

    const settle = async () => {
        for (let i = 0; i < 40 && (VDomUpdate.inFlightUpdateMap.size > 0 || i < 3); i++) await sleep(5)
    };

    // Applies to flights registered from now on, and captures the watchdog's reports
    const shortenWatchdog = ms => {
        VDomUpdate.watchdogThreshold = ms;
        reports = [];

        console.error = (...args) => {
            String(args[0]).startsWith('vdom update wedged') ? reports.push(args.join(' ')) : originalError(...args)
        }
    };

    test.afterEach(() => {
        gates.forEach(gate => gate.release());
        gates = [];
        console.error                = originalError;
        VdomHelper.updateBatch       = originalUpdateBatch;
        VDomUpdate.watchdogThreshold = originalThreshold;

        while (created.length) {
            const component = created.pop();
            component.isDestroyed || component.destroy()
        }
    });

    test('S2: five leaf updates boarding a parent that yields to an in-flight leaf land with it, after that flight', async () => {
        const root   = await mount({id: id('root'), items: [0, 1, 2, 3, 4, 5].map(i => leaf(`leaf${i}`, `t${i}`))}),
              leaves = root.items,
              later  = leaves.slice(1);

        record(1);
        leaves[0].vdom.text = 'in-flight';
        leaves[0].update();
        await gates[0].entered;

        root.vdom.cls = ['neo-container', 'root-after'];
        root.update();
        expect(root.needsVdomUpdate).toBe(true);

        later.forEach((item, index) => {
            item.vdom.text = `after${index}`;
            item.update()
        });

        await sleep(15);
        expect(batches).toHaveLength(1);
        expect(later.filter(item => shows(item, 'after'))).toHaveLength(0);

        gates[0].release();
        await settle();

        expect(batches).toHaveLength(2);
        expect(batches[1].roots.sort()).toEqual([root.id, ...later.map(item => item.id)].sort());
        expect(later.every(item => shows(item, 'after'))).toBe(true);
        expect(root.vnode.className).toContain('root-after')
    });

    test('S7: set() on a yielded parent settles with the flight that carries it, after the blocking flight', async () => {
        const root      = await mount({id: id('root'), items: [leaf('blocker', 'x0')]}),
              [blocker] = root.items;
        let settled = false;

        record(1);
        blocker.vdom.text = 'x1';
        blocker.update();
        await gates[0].entered;

        root.vdom.cls = ['neo-container', 'root-after'];
        root.update();
        root.set({}).then(() => {settled = true});

        await sleep(15);
        expect(settled).toBe(false);

        gates[0].release();
        await settle();

        expect(settled).toBe(true);
        expect(batches.map(batch => batch.roots)).toEqual([[blocker.id], [root.id]])
    });

    test('S3: a child asking again during its flight loses no update while its parent and a sibling update', async () => {
        const root       = await mount({id: id('root'), items: [leaf('hot', 'h0'), leaf('sib', 's0')]}),
              [hot, sib] = root.items;

        record(1);
        hot.vdom.text = 'h1';
        hot.update();
        await gates[0].entered;

        hot.vdom.text = 'h2';
        hot.update();
        root.vdom.cls = ['neo-container', 'root-after'];
        root.update();
        sib.vdom.text = 's1';
        sib.update();

        await sleep(15);
        gates[0].release();
        await settle();

        expect(shows(hot, 'h2')).toBe(true);
        expect(shows(sib, 's1')).toBe(true);
        expect(root.vnode.className).toContain('root-after')
    });

    test('S5: a failing blocking flight releases the yielded parent, and a later child update lands', async () => {
        const root             = await mount({id: id('root'), items: [leaf('blocker', 'x0'), leaf('later', 'y0')]}),
              [blocker, later] = root.items;

        record(1, 0);
        blocker.vdom.text = 'x1';
        blocker.promiseUpdate().catch(() => {});
        await gates[0].entered;

        root.vdom.cls = ['neo-container', 'root-after'];
        root.promiseUpdate().catch(() => {});
        expect(root.needsVdomUpdate).toBe(true);

        gates[0].release();
        await settle();

        expect(root.needsVdomUpdate).toBe(false);
        expect(root.vnode.className).toContain('root-after');
        expect(VDomUpdate.mergedCallbackMap.get(root.id)).toBeFalsy();

        later.vdom.text = 'y1';
        later.update();
        await settle();

        expect(shows(later, 'y1')).toBe(true)
    });

    test('S6: destroying the blocking component mid-flight releases the yielded parent', async () => {
        const root             = await mount({id: id('root'), items: [leaf('blocker', 'x0'), leaf('later', 'y0')]}),
              [blocker, later] = root.items;

        record(1);
        blocker.vdom.text = 'x1';
        blocker.promiseUpdate().catch(() => {});
        await gates[0].entered;

        root.vdom.cls = ['neo-container', 'root-after'];
        root.promiseUpdate().catch(() => {});

        root.remove(blocker);
        await sleep(10);
        expect(root.needsVdomUpdate).toBe(false);

        later.vdom.text = 'y1';
        later.update();
        await sleep(10);
        expect(shows(later, 'y1')).toBe(true);

        gates[0].release();
        await settle();

        expect(root.vnode.className).toContain('root-after')
    });

    test('S9: a parent update lands while two children keep overlapping flights', async () => {
        const root         = await mount({id: id('root'), items: [leaf('hotA', 'a0'), leaf('hotB', 'b0')]}),
              [hotA, hotB] = root.items,
              rounds       = {a: 0, b: 0};
        let landed = false,
            stop   = false;

        const stream = async (item, key, delay) => {
            await sleep(delay);

            while (!stop) {
                item.vdom.text = `${key}${++rounds[key]}`;
                await item.promiseUpdate()
            }
        };

        record(0);
        const streams = [stream(hotA, 'a', 0), stream(hotB, 'b', 1)];
        await sleep(12);

        root.vdom.cls = ['neo-container', 'root-after'];
        root.promiseUpdate().then(() => {landed = true});

        await sleep(150);
        const landedWhileStreaming = landed,
              roundsWhileWaiting   = {...rounds};

        stop = true;
        await Promise.all(streams);
        await settle();

        expect(landedWhileStreaming).toBe(true);
        expect(roundsWhileWaiting.a).toBeGreaterThan(1);
        expect(roundsWhileWaiting.b).toBeGreaterThan(1);
        expect(root.vnode.className).toContain('root-after')
    });

    test('S8: once the watchdog reports a wedged flight, a sibling, a cousin in another branch and that branch land', async () => {
        shortenWatchdog(100);

        const root = await mount({id: id('root'), items: [
                  leaf('blocker', 'x0'),
                  leaf('sibling', 'y0'),
                  {module: Container, id: id('branch'), layout: null, items: [
                      {module: Container, id: id('deep'), layout: null, items: [leaf('cousin', 'z0')]}
                  ]}
              ]}),
              [blocker, sibling, branch] = root.items,
              cousin  = branch.items[0].items[0],
              settles = {};

        record(1);
        blocker.vdom.text = 'x1';
        count(settles, 'blocker', blocker.promiseUpdate());
        await gates[0].entered;

        root.vdom.cls = ['neo-container', 'root-after'];
        count(settles, 'root', root.promiseUpdate());
        sibling.vdom.text = 'y1';
        count(settles, 'sibling', sibling.promiseUpdate());
        cousin.vdom.text = 'z1';
        count(settles, 'cousin', cousin.promiseUpdate());
        branch.vdom.cls = ['neo-container', 'branch-after'];
        count(settles, 'branch', branch.promiseUpdate());

        await sleep(50);
        expect([...VDomUpdate.getMergedChildIds(root.id)]).toEqual(expect.arrayContaining([sibling.id, cousin.id, branch.id]));
        expect(batches).toHaveLength(1);

        await sleep(150);
        expect(reports).toHaveLength(1);
        expect(reports[0]).toContain(blocker.id);
        expect(shows(sibling, 'y1')).toBe(true);
        expect(shows(cousin, 'z1')).toBe(true);
        expect(branch.vnode.className).toContain('branch-after');
        expect(flown(root)).toBe(0);
        expect(settles).toEqual({blocker: 0, root: 0, sibling: 1, cousin: 1, branch: 1});

        gates[0].release();
        await settle();

        expect(settles).toEqual({blocker: 1, root: 1, sibling: 1, cousin: 1, branch: 1});
        expect(root.vnode.className).toContain('root-after')
    });

    for (const parentDepth of [2, -1]) {
        test(`S11, depth ${parentDepth}: a parent that reaches the wedged flight waits, a disjoint sibling lands`, async () => {
            shortenWatchdog(100);

            const root         = await mount({id: id('root'), items: [leaf('wedge', 'w0'), leaf('sib', 's0')]}),
                  [wedge, sib] = root.items,
                  settles      = {};

            record(1);
            wedge.vdom.text = 'w1';
            count(settles, 'wedge', wedge.promiseUpdate());
            await gates[0].entered;

            root.vdom.cls    = ['neo-container', 'root-after'];
            root.updateDepth = parentDepth;
            count(settles, 'root', root.promiseUpdate());
            expect(root.needsVdomUpdate && !root.isVdomUpdating).toBe(true);

            sib.vdom.text = 's1';
            count(settles, 'sib', sib.promiseUpdate());

            await sleep(400);
            expect(reports).toHaveLength(1);
            expect(shows(sib, 's1')).toBe(true);
            expect(flown(sib)).toBe(1);
            expect(flown(root)).toBe(0);
            expect(settles).toEqual({wedge: 0, root: 0, sib: 1});

            // A disjoint request after the watchdog doesn't board the waiting parent either
            sib.vdom.text = 's2';
            sib.promiseUpdate().then(() => settles.sib++, () => settles.sib += 100);
            await sleep(60);
            expect(shows(sib, 's2')).toBe(true);
            expect(flown(root)).toBe(0);

            gates[0].release();
            await settle();

            expect(settles).toEqual({wedge: 1, root: 1, sib: 2});
            expect(shows(wedge, 'w1')).toBe(true);
            expect(root.vnode.className).toContain('root-after')
        });
    }

    test('S11: a depth-1 ancestor of the wedged leaf stays queued while a disjoint branch lands and settles once', async () => {
        shortenWatchdog(100);

        const root = await mount({id: id('root'), items: [
                  {module: Container, id: id('mid'), layout: null, items: [leaf('held', 'h0')]},
                  leaf('branch', 'b0')
              ]}),
              [mid, branch] = root.items,
              held          = mid.items[0],
              settles       = {};

        // A payload of its own resets the container's depth to its class default
        await mid.promiseUpdate();

        record(1);
        held.vdom.text = 'h1';
        count(settles, 'held', held.promiseUpdate());
        await gates[0].entered;

        root.vdom.cls = ['neo-container', 'root-after'];
        count(settles, 'root', root.promiseUpdate());
        mid.vdom.cls = ['neo-container', 'mid-after'];
        count(settles, 'mid', mid.promiseUpdate());
        branch.vdom.text = 'b1';
        count(settles, 'branch', branch.promiseUpdate());

        await sleep(400);

        // mid's depth-1 payload would not touch the held leaf, but the strict upward gate keeps it waiting
        expect(mid.updateDepth).toBe(1);
        expect(mid.hasUpdateCollision(mid.updateDepth, 1)).toBe(false);
        expect(VDomUpdate.mergedCallbackMap.get(root.id)?.children.has(mid.id)).toBe(true);
        expect(flown(mid) + flown(root)).toBe(0);
        expect(shows(branch, 'b1')).toBe(true);
        expect(settles).toEqual({held: 0, root: 0, mid: 0, branch: 1});

        gates[0].release();
        await settle();

        expect(settles).toEqual({held: 1, root: 1, mid: 1, branch: 1});
        expect(mid.vnode.className).toContain('mid-after')
    });

    test('S14: a merged row that reaches the wedged editor stays queued, a disjoint branch lands, each settles once', async () => {
        shortenWatchdog(100);

        const root = await mount({id: id('root'), items: [
                  {module: Container, id: id('row'), layout: null, items: [leaf('editor', 'e0')]},
                  leaf('other', 'o0')
              ]}),
              [row, other] = root.items,
              editor       = row.items[0],
              settles      = {};

        record(1);
        editor.vdom.text = 'e1';
        count(settles, 'editor', editor.promiseUpdate());
        await gates[0].entered;

        root.vdom.cls = ['neo-container', 'root-after'];
        count(settles, 'root', root.promiseUpdate());
        row.vdom.cls    = ['neo-container', 'row-after'];
        row.updateDepth = 2;
        count(settles, 'row', row.promiseUpdate());
        other.vdom.text = 'o1';
        count(settles, 'other', other.promiseUpdate());

        await sleep(400);
        expect(reports).toHaveLength(1);
        expect(VDomUpdate.mergedCallbackMap.get(root.id)?.children.has(row.id)).toBe(true);
        expect(flown(row) + flown(root)).toBe(0);
        expect(shows(other, 'o1')).toBe(true);
        expect(settles).toEqual({editor: 0, root: 0, row: 0, other: 1});

        gates[0].release();
        await settle();

        expect(settles).toEqual({editor: 1, root: 1, row: 1, other: 1});
        expect(shows(editor, 'e1')).toBe(true);
        expect(row.vnode.className).toContain('row-after');
        // Only the editor's own flight writes its node
        expect(batches.flatMap(batch => batch.deltas || []).filter(delta => delta.id === editor.id)).toHaveLength(1)
    });

    test('S15: a branch the watchdog kept for its own slow flight leaves once that flight lands, before the wedged reply', async () => {
        shortenWatchdog(100);

        const root = await mount({id: id('root'), items: [
                  leaf('wedge', 'w0'),
                  {module: Container, id: id('branch'), layout: null, items: [leaf('slow', 's0')]}
              ]}),
              [wedge, branch] = root.items,
              slow            = branch.items[0],
              settles         = {};

        record(2);
        wedge.vdom.text = 'w1';
        count(settles, 'wedge', wedge.promiseUpdate());
        await gates[0].entered;

        // A slow flight, not a wedged one: its watchdog never reports
        VDomUpdate.watchdogThreshold = 60000;
        slow.vdom.text = 's1';
        count(settles, 'slow', slow.promiseUpdate());
        await gates[1].entered;

        root.vdom.cls = ['neo-container', 'root-after'];
        count(settles, 'root', root.promiseUpdate());
        branch.vdom.cls = ['neo-container', 'branch-after'];
        count(settles, 'branch', branch.promiseUpdate());

        await sleep(400);
        expect(reports).toHaveLength(1);
        expect(reports[0]).toContain(wedge.id);
        expect(VDomUpdate.mergedCallbackMap.get(root.id)?.children.has(branch.id)).toBe(true);
        expect(settles).toEqual({wedge: 0, slow: 0, root: 0, branch: 0});

        gates[1].release();
        await sleep(100);

        expect(settles).toEqual({wedge: 0, slow: 1, root: 0, branch: 1});
        expect(branch.vnode.className).toContain('branch-after');
        expect(flown(branch)).toBe(1);
        expect(flown(root)).toBe(0);

        gates[0].release();
        await settle();

        expect(settles).toEqual({wedge: 1, slow: 1, root: 1, branch: 1});
        expect(shows(wedge, 'w1')).toBe(true);
        expect(root.vnode.className).toContain('root-after');
        expect(flown(branch)).toBe(1)
    });
});
