import {setup} from '../../setup.mjs';

const appName = 'LateFlightUnmountTest';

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

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import Base            from '../../../../src/core/Base.mjs';
import Component       from '../../../../src/component/Base.mjs';
import Container       from '../../../../src/container/Base.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import VdomHelper      from '../../../../src/vdom/Helper.mjs';

class Slot extends Component {
    static config = {
        className: 'Test.LateFlightUnmount.Slot',
        ntype    : 'test-late-flight-slot',
        _vdom    : {tag: 'li', cls: ['late-flight-slot']}
    }
}
Slot = Neo.setupClass(Slot);

class Host extends Container {
    static config = {
        className: 'Test.LateFlightUnmount.Host',
        ntype    : 'test-late-flight-host',
        _vdom    : {tag: 'div', cls: ['late-flight-host'], cn: []}
    }
}
Host = Neo.setupClass(Host);

/**
 * @summary A flight that lands for a component its covering batch unmounted must not store its tree.
 *
 * A view renders a child by reference and drops the reference when there is nothing to show. While the
 * view's flight is collecting its payload, the child's own config change merges into the same cycle as a
 * second emitted root. The batch lands: the view's adoption runs first and unmounts the child
 * (unmountRemovedChildren() drops its vnode and clears mounted), then the child's adoption runs. Storing
 * the late tree leaves an unmounted component owning a vnode, so the next insert expands a
 * `neoIgnore` placeholder for a node the page no longer has and the child never comes back.
 */
test.describe('Neo.mixin.VdomLifecycle late flight after a covering unmount', () => {
    const origApplyDeltas = Neo.applyDeltas,
          origTimeout     = Base.prototype.timeout,
          origUpdateBatch = VdomHelper.updateBatch;

    let created = [], run = 0;

    const uid = prefix => `late-flight-${prefix}-${++run}`;

    const createTree = async () => {
        Neo.applyDeltas = async () => {};

        const host = Neo.create(Host, {
            appName,
            autoInitVnode: true,
            autoMount    : true,
            id           : uid('host'),
            parentId     : 'document.body'
        });

        created.push(host);
        await host.mountedPromise;

        const slot = Neo.create(Slot, {
            appName,
            id      : uid('slot'),
            parentId: host.id,
            windowId: host.windowId
        });

        created.push(slot);

        host.vdom.cn = [slot.createVdomReference()];

        const {deltas} = await host.promiseUpdate();
        expect(
            deltas.filter(d => d.action === 'insertNode' && (d.vnode?.id === slot.id || d.outerHTML?.includes(slot.id))).length,
            'the slot starts mounted in the host tree'
        ).toBe(1);
        expect(slot.mounted).toBe(true);
        expect(slot.vnode).not.toBe(null);

        return {host, slot}
    };

    const settle = async () => {
        for (let i = 0; i < 6; i++) {
            await Promise.resolve()
        }
    };

    test.afterEach(() => {
        Base.prototype.timeout = origTimeout;
        VdomHelper.updateBatch = origUpdateBatch;
        Neo.applyDeltas        = origApplyDeltas;
        created?.forEach(component => component.destroy());
        created = []
    });

    test('a child unmounted by the covering batch keeps no vnode when its own root adopts afterwards', async () => {
        const {host, slot} = await createTree();

        // Hold the covering flight between dispatch and payload build, the window a merged
        // child joins the cycle in (Base#timeout(1) arms the payload collection timer).
        const timeoutGate       = [];
        let   interceptTimeouts = true;
        Base.prototype.timeout  = function(ms) {
            if (interceptTimeouts && ms === 1) {
                return new Promise(resolve => {
                    timeoutGate.push({id: this.id, resolve})
                })
            }
            return origTimeout.call(this, ms)
        };

        const hostPromise = host.promiseUpdate();
        await settle();
        expect(timeoutGate.length, 'the covering flight waits in the payload window').toBe(1);

        // The child's config change arrives while the covering flight is collecting: it merges
        // into the same cycle and rides it as a second emitted root.
        slot.text = 'changed';
        const slotPromise = slot.promiseUpdate();

        // The view drops the reference before the payload is built, so the batch that carries
        // the child's root no longer carries its node.
        host.vdom.cn = [];

        interceptTimeouts = false;
        for (const entry of timeoutGate) {
            entry.resolve();
            await settle()
        }

        // AC-3: both flights settle, the merged child's promise included.
        await Promise.all([hostPromise, slotPromise]);
        await settle();

        // AC-1: the child was unmounted by the covering adoption; its own adoption must not
        // store the late tree over that.
        expect(slot.mounted).toBe(false);
        expect(slot.vnode, 'an unmounted component must not own a vnode').toBe(null);

        // The next insert renders the child in full again.
        host.vdom.cn = [slot.createVdomReference()];
        const {deltas} = await host.promiseUpdate();

        const inserted = deltas.filter(d =>
            d.action === 'insertNode' &&
            (d.vnode?.id === slot.id || d.outerHTML?.includes(slot.id))
        );

        // With a stale vnode the tree builder sends a placeholder and the diff moves a node that
        // no longer exists (zero deltas); a correctly empty child is inlined and INSERTED.
        expect(inserted.length, JSON.stringify(deltas)).toBe(1);
        expect(slot.mounted).toBe(true)
    });

    test('a removeDom flight landing null still clears the vnode of a component unmounted before it lands', async () => {
        const {host, slot} = await createTree();

        // The folded-view order (src/calendar/view/MainContainer.mjs): the root renders itself
        // away with removeDom and the app clears mounted synchronously, BEFORE the flight lands.
        slot.vdom.removeDom = true;
        slot.update();
        slot.mounted = false;

        await slot.promiseUpdate();
        await settle();

        // The null landing is a removal: it must run the unmount path (clear _vnode) rather than
        // be skipped as a stale tree, or the parked tree keeps the children un-unmounted.
        expect(slot.vnode, 'a null removeDom landing must clear the vnode').toBe(null);
        expect(slot.mounted).toBe(false);

        // The next insert from the parent renders the child in full again — with a stale vnode
        // the tree builder prunes the reference into a placeholder and nothing is sent.
        delete slot.vdom.removeDom;
        host.vdom.cn = [slot.createVdomReference()];
        const {deltas} = await host.promiseUpdate();

        const inserted = deltas.filter(d =>
            d.action === 'insertNode' &&
            (d.vnode?.id === slot.id || d.outerHTML?.includes(slot.id))
        );

        expect(inserted.length, JSON.stringify(deltas)).toBe(1);
        expect(slot.mounted).toBe(true)
    })
});
