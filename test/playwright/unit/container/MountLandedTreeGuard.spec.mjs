import {setup} from '../../setup.mjs';

const appName = 'ContainerMountLandedTreeGuardTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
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
import VNodeUtil      from '../../../../src/util/VNode.mjs';

const realApplyDeltas = Neo.applyDeltas;

class ProbeComponent extends Component {
    static config = {
        className: 'Test.Unit.Container.MountLandedTreeGuard.ProbeComponent',
        ntype    : 'test-unit-container-mount-landed-tree-guard-probe-component'
    }

    mountSnapshots = []

    afterSetMounted(value, oldValue) {
        if (oldValue !== undefined && value) {
            this.mountSnapshots.push({hasVnode: Boolean(this.vnode), vnodeInitialized: this.vnodeInitialized})
        }

        super.afterSetMounted(value, oldValue)
    }
}
ProbeComponent = Neo.setupClass(ProbeComponent);

class ProbeContainer extends Container {
    static config = {
        className: 'Test.Unit.Container.MountLandedTreeGuard.ProbeContainer',
        ntype    : 'test-unit-container-mount-landed-tree-guard-probe-container'
    }
}
ProbeContainer = Neo.setupClass(ProbeContainer);

/**
 * @summary Verifies that the `mounted: true` cascade passes only to items the container's landed tree contains, so a
 * child prepared by a vnode-only render (a `floating` leaf, whose node the removal sweep leaves in place) is not
 * mounted — and its mount hooks do not run — while main never wrote its DOM.
 */
test.describe('Neo.container.Base#afterSetMounted landed tree guard', () => {
    let root, run = 0;

    test.afterEach(() => {
        Neo.applyDeltas = realApplyDeltas;
        Neo.config.allowVdomUpdatesInTests = true;
        root?.isDestroyed || root?.destroy();
        root = null
    });

    test('leaves a silently added prepared floating child unmounted while the first render is held', async () => {
        const prefix = `mount-landed-silent-${++run}`,
              gates  = [];

        Neo.applyDeltas = async (windowId, deltas) => {
            if (gates.length === 0) {
                const gate = {};
                gate.held = new Promise(resolve => gate.release = resolve);
                gates.push(gate);
                await gate.held
            }

            return {}
        };

        root = Neo.create(ProbeContainer, {appName, id: `${prefix}-root`});

        const initPromise = root.initVnode(true);

        await expect.poll(() => gates.length).toBe(1);

        const child = Neo.create(ProbeComponent, {
            appName,
            floating: true,
            id      : `${prefix}-prepared`,
            text    : 'Prepared'
        });

        // A vnode-only render: main never writes this child's DOM
        await child.initVnode(false);

        expect(child.vnode).not.toBeNull();
        expect(child.mounted).toBe(false);

        root.add(child, true);

        gates[0].release();
        await initPromise;

        expect(root.mounted).toBe(true);
        expect(child.vnode).not.toBeNull();
        expect(VNodeUtil.createMap(root.vnode).has(child.vdom.id)).toBe(false);
        expect(child.mounted).toBe(false);
        expect(child.mountSnapshots).toEqual([]);

        // Control: the render that draws it mounts it, with its node in the landed tree
        await root.promiseUpdate();

        expect(child.mounted).toBe(true);
        expect(child.mountSnapshots).toEqual([{hasVnode: true, vnodeInitialized: true}])
    });

    test('leaves a prepared floating child unmounted when a vnodeInitialized listener adds it', async () => {
        const prefix = `mount-landed-listener-${++run}`;

        Neo.applyDeltas = async () => ({});

        const child = Neo.create(ProbeComponent, {
            appName,
            floating: true,
            id      : `${prefix}-prepared`,
            text    : 'Prepared'
        });

        await child.initVnode(false);

        expect(child.vnode).not.toBeNull();

        root = Neo.create(ProbeContainer, {appName, id: `${prefix}-root`});

        // Synchronously after the vnode sync: the render that creates the container predates the add
        root.on('vnodeInitialized', () => root.add(child, true));

        await root.initVnode(true);

        expect(root.mounted).toBe(true);
        expect(child.vnode).not.toBeNull();
        expect(VNodeUtil.createMap(root.vnode).has(child.vdom.id)).toBe(false);
        expect(child.mounted).toBe(false);
        expect(child.mountSnapshots).toEqual([]);

        // Control: the render that draws it mounts it
        await root.promiseUpdate();

        expect(child.mounted).toBe(true);
        expect(child.mountSnapshots).toEqual([{hasVnode: true, vnodeInitialized: true}])
    });

    test('mounts a prepared floating child that the first render already contains', async () => {
        const prefix = `mount-landed-captured-${++run}`;

        Neo.applyDeltas = async () => ({});

        root = Neo.create(ProbeContainer, {appName, id: `${prefix}-root`});

        const child = Neo.create(ProbeComponent, {
            appName,
            floating: true,
            id      : `${prefix}-prepared`,
            text    : 'Prepared'
        });

        await child.initVnode(false);

        // Silent: the add itself starts no render, so the first render is the one that captures it
        root.add(child, true);

        await root.initVnode(true);

        expect(root.mounted).toBe(true);
        expect(VNodeUtil.createMap(root.vnode).has(child.vdom.id)).toBe(true);
        expect(child.mounted).toBe(true);
        expect(child.mountSnapshots).toEqual([{hasVnode: true, vnodeInitialized: true}])
    });

    test('leaves an ordinary late child unmounted and pending until a later render draws it', async () => {
        const prefix = `mount-landed-late-${++run}`,
              gates  = [];

        Neo.applyDeltas = async (windowId, deltas) => {
            if (gates.length === 0) {
                const gate = {};
                gate.held = new Promise(resolve => gate.release = resolve);
                gates.push(gate);
                await gate.held
            }

            return {}
        };

        root = Neo.create(ProbeContainer, {appName, id: `${prefix}-root`});

        const initPromise = root.initVnode(true);

        await expect.poll(() => gates.length).toBe(1);

        const child      = root.add({module: ProbeComponent, id: `${prefix}-late`, text: 'Late'}),
              mountState = {settled: false},
              mountAwait = child.promiseUpdate().then(() => { mountState.settled = true });

        expect(child.vnode).toBeNull();

        gates[0].release();
        await initPromise;

        expect(root.mounted).toBe(true);
        expect(child.vnode).toBeNull();
        expect(child.mounted).toBe(false);
        expect(child.mountSnapshots).toEqual([]);
        expect(mountState.settled).toBe(false);

        // Control: the next render draws it, and settles the promise parked on it
        await root.promiseUpdate();
        await mountAwait;

        expect(child.vnode).not.toBeNull();
        expect(child.mounted).toBe(true);
        expect(child.mountSnapshots).toEqual([{hasVnode: true, vnodeInitialized: true}])
    });
});
