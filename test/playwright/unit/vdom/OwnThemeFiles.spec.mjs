import {setup} from '../../setup.mjs';

const appName = 'OwnThemeFilesTest';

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
import GridContainer      from '../../../../src/grid/Container.mjs';
import CurrencyColumn     from '../../../../src/grid/column/Currency.mjs';
import Row                from '../../../../src/grid/Row.mjs';
import InstanceManager    from '../../../../src/manager/Instance.mjs';
import List               from '../../../../src/list/Base.mjs';
import ListModel          from '../../../../src/selection/ListModel.mjs';
import Responsive         from '../../../../src/plugin/Responsive.mjs';
import TreeBuilder        from '../../../../src/util/vdom/TreeBuilder.mjs';
import VDomUpdate         from '../../../../src/manager/VDomUpdate.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';

/**
 * @summary An update waits for the theme sheets of what it shows, and for no others.
 *
 * The worker's answer is a stand-in here: a component is "slow" while its id stands in `slow`. Which components an update
 * asks for, when it asks, and what flies meanwhile is the engine's own. `component/container/OwnThemeFiles.spec.mjs` shows
 * the same with real sheets that are held back.
 */
test.describe('Neo.mixin.VdomLifecycle: an update waits for its own theme sheets', () => {
    const applyDeltas = Neo.applyDeltas, {updateBatch} = VdomHelper, {watchdogThreshold} = VDomUpdate;

    let run = 0,
        deltas, listeners, root, slow, worker;

    /** @summary Lets every update that can fly now do so. */
    const settle = () => new Promise(resolve => setTimeout(resolve, 40));

    /** @summary The sheets of these components are there now, all when none is named. */
    const arrive = (...components) => {
        components.length ? components.forEach(component => slow.delete(component.id)) : slow.clear();
        Neo.currentWorker.countLoadingThemeFiles = slow.size;
        listeners.splice(0).forEach(({fn, scope}) => fn.call(scope))
    };

    /** @summary A new component whose sheets are on their way. */
    const createSlow = name => {
        let id = `${name}-${run}`;

        slow.add(id);
        Neo.currentWorker.countLoadingThemeFiles = slow.size;

        return {module: Component, id, text: name}
    };

    const box       = name => Neo.getComponent(`${name}-${run}`),
          changed   = name => deltas.some(delta => delta.id === `${name}-${run}` && !delta.action),
          structure = () => deltas.filter(delta => delta.action).map(delta => `${delta.action} ${(delta.id || delta.vnode?.id).replace(/-\d+$/, '')}`);

    test.beforeEach(async () => {
        run++;
        deltas    = [];
        listeners = [];
        slow      = new Set();
        worker    = {...Neo.currentWorker};

        Object.assign(Neo.currentWorker, {
            awaitsThemeFiles      : (windowId, components) => components.some(component => slow.has(component.id)),
            countLoadingThemeFiles: 0,
            on                    : (name, fn, scope) => {name === 'themeFilesArrived' && listeners.push({fn, scope})},
            un                    : (name, fn, scope) => {
                listeners = listeners.filter(listener => listener.fn !== fn || listener.scope !== scope)
            }
        });
        Neo.applyDeltas = async (windowId, batch) => {deltas.push(...batch)};

        root = Neo.create(Container, {
            appName,
            autoInitVnode: true,
            autoMount    : true,
            id           : `root-${run}`,
            parentId     : 'document.body',
            items        : ['left', 'right', 'side', 'far'].map(name => ({
                module: Container,
                id    : `${name}-${run}`,
                items : name === 'left' ? [{module: Component, id: `moved-${run}`, text: 'moved'}] : []
            }))
        });
        await root.mountedPromise;

        // A container keeps full depth from its creation until its first update
        for (const component of [box('moved'), ...root.items, root]) {
            component.style = {minWidth: '1px'};
            await component.promiseUpdate()
        }

        deltas.length           = 0;
        Neo.config.unitTestMode = false
    });

    test.afterEach(() => {
        Neo.config.unitTestMode      = true;
        Neo.applyDeltas              = applyDeltas;
        VdomHelper.updateBatch       = updateBatch;
        VDomUpdate.watchdogThreshold = watchdogThreshold;
        Object.assign(Neo.currentWorker, worker);
        worker.awaitsThemeFiles || delete Neo.currentWorker.awaitsThemeFiles;
        root.isDestroyed || root.destroy()
    });

    test('a component names each part it holds that brings sheets of its own', () => {
        Neo.config.unitTestMode = true;

        const names = component => component.getThemedParts().map(({className}) => className),
              list  = Neo.create(List, {appName, plugins: [Responsive], selectionModel: ListModel}),
              grid  = Neo.create(GridContainer, {appName, columns: [{dataField: 'price', text: 'Price', type: 'currency'}]});

        expect(names(list)).toEqual(['Neo.list.Base', 'Neo.plugin.Responsive', 'Neo.selection.ListModel']);
        expect(names(grid)).toEqual(['Neo.grid.Container', 'Neo.layout.VBox', 'Neo.grid.column.Currency']);

        list.destroy();
        grid.destroy()
    });

    test('a blank currency cell leaves the next component in the theme and depth scans', () => {
        const column = Neo.create(CurrencyColumn, {dataField: 'budget'}),
              cache  = {gridBody: {getRecordId: record => record.id}, gridContainer: {}, store: {}},
              cell   = value => Row.prototype.applyRendererOutput({
                  cache, column, cellId: 'budget', columnIndex: 0, record: {id: 1, get: () => value}, rowIndex: 0
              }),
              child  = box('moved'),
              owner  = Neo.create(Component, {appName, vdom: {cn: [cell(null), {componentId: child.id}]}});

        try {
            expect(cell(0).html).toBe(column.formatter.format(0));
            slow.add(box('far').id);
            Neo.currentWorker.countLoadingThemeFiles = slow.size;
            expect(owner.awaitsThemeFiles(-1)).toBe(false);
            expect(TreeBuilder.getComponentDepth(owner)).toBe(2);
            slow.add(child.id);
            Neo.currentWorker.countLoadingThemeFiles = slow.size;
            expect(owner.awaitsThemeFiles(-1)).toBe(true);
            arrive(child);
            expect(owner.awaitsThemeFiles(-1)).toBe(false)
        } finally {
            owner.destroy();
            column.destroy()
        }
    });

    test('a new component appears once its sheets are there, and nothing else waits for them', async () => {
        box('side').add(createSlow('late'));
        await settle();
        box('far').cls = ['far-away'];
        root.cls       = ['above'];
        await settle();

        expect(structure()).toEqual([]);
        expect(changed('far')).toBe(true);
        expect(changed('root')).toBe(true);

        arrive();
        await settle();
        expect(structure()).toEqual(['insertNode late'])
    });

    test('it asks after the yield: a component added in the same tick as another change of its container waits too', async () => {
        box('side').cls = ['changes'];
        box('side').add(createSlow('late'));
        await settle();
        expect(structure()).toEqual([]);

        arrive();
        await settle();
        expect(structure()).toEqual(['insertNode late']);
        expect(changed('side')).toBe(true)
    });

    test('what joined a batch that waits leaves it, and a scope that waits leaves the batch it joined', async () => {
        root.cls = ['above'];
        root.update();
        box('far').cls = ['far-away'];
        box('side').add(createSlow('late'));
        await settle();

        expect(changed('root')).toBe(true);
        expect(changed('far')).toBe(true);
        expect(structure()).toEqual([]);

        arrive();
        await settle();
        expect(structure()).toEqual(['insertNode late'])
    });

    test('an update waits only for its own sheets when several are on their way', async () => {
        box('side').add(createSlow('late'));
        box('far').add(createSlow('later'));
        await settle();
        expect(structure()).toEqual([]);

        arrive(box('late'));
        await settle();
        expect(structure()).toEqual(['insertNode late']);

        arrive();
        await settle();
        expect(structure()).toEqual(['insertNode late', 'insertNode later'])
    });

    test('taking the new component away ends the wait at once', async () => {
        box('side').add(createSlow('late'));
        await settle();
        box('side').cls = ['still-waits'];
        await settle();
        expect(changed('side')).toBe(false);

        box('side').removeAll();
        await settle();
        expect(changed('side')).toBe(true);
        expect(VDomUpdate.awaitingThemeSet.size).toBe(0)
    });

    test('a component destroyed while it waits is forgotten', async () => {
        box('side').add(createSlow('late'));
        await settle();
        root.remove(box('side'));
        arrive();
        await settle();

        expect(structure()).toEqual(['removeNode side']);
        expect(VDomUpdate.awaitingThemeSet.size).toBe(0)
    });

    for (const [change, act, drawn] of [
        ['hides another of its items', () => {box('far').hidden = true},                                              'removeNode far'],
        ['gets a new item',            () => {root.add({module: Component, id: `quick-${run}`, text: 'has no sheet'})}, 'insertNode quick']
    ]) {
        test(`a parent that ${change} draws around a container that waits`, async () => {
            box('side').add(createSlow('late'));
            await settle();
            act();
            await settle();
            expect(structure()).toEqual([drawn]);

            arrive();
            await settle();
            expect(structure()).toEqual([drawn, 'insertNode late'])
        })
    }

    test('a container that waits disappears at once', async () => {
        box('side').add(createSlow('late'));
        await settle();
        box('side').hidden = true;
        await settle();
        expect(structure()).toEqual(['removeNode side'])
    });

    test('what a payload would have drawn inside a container that waits goes over to its update', async () => {
        const inner = box('side').add({module: Container, id: `inner-${run}`});

        await settle();
        deltas.length = 0;

        box('side').add(createSlow('late'));
        await settle();

        // Its own update has depth 1, and does not reach this silent change
        inner.insert(0, {module: Component, id: `quick-${run}`, text: 'has no sheet'}, true);
        root.updateDepth = -1;
        root.cls         = ['above'];
        await settle();
        expect(changed('root')).toBe(true);
        expect(structure()).toEqual([]);

        arrive();
        await settle();
        expect(structure().sort()).toEqual(['insertNode late', 'insertNode quick'])
    });

    test('a component inside a container that waits updates with a parent above it', async () => {
        const inner = box('side').add({module: Component, id: `inner-${run}`, text: 'inner'});

        await settle();
        box('side').add(createSlow('late'));
        await settle();
        deltas.length = 0;

        let isDrawn = false;

        box('side').promiseUpdate().then(() => {isDrawn = true});
        root.cls = ['above'];
        root.update();
        inner.cls = ['ticks'];
        await settle();
        expect(changed('root')).toBe(true);
        expect(changed('inner')).toBe(true);
        expect(structure()).toEqual([]);
        expect(isDrawn, 'the update above answers for itself only').toBe(false);

        arrive();
        await settle();
        expect(structure()).toEqual(['insertNode late']);
        expect(isDrawn).toBe(true)
    });

    test('what joined a container leaves it when that container has to wait in the batch of a parent', async () => {
        const inner = box('side').add({module: Component, id: `inner-${run}`, text: 'inner'});

        await settle();
        deltas.length = 0;

        root.cls = ['above'];
        root.update();
        box('side').add(createSlow('late'));
        inner.cls = ['ticks'];
        expect(VDomUpdate.mergedCallbackMap.get(root.id).children.has(box('side').id)).toBe(true);
        expect(VDomUpdate.mergedCallbackMap.get(box('side').id).children.has(inner.id)).toBe(true);

        await settle();
        expect(changed('root')).toBe(true);
        expect(changed('inner')).toBe(true);
        expect(structure()).toEqual([])
    });

    test('what leaves a container that waits is drawn and told at once, also when the parent draws with full depth', async () => {
        const inner  = box('side').add({module: Component, id: `inner-${run}`, text: 'inner'});
        let   isTold = false;

        await settle();
        deltas.length = 0;

        root.updateDepth = -1;
        root.cls         = ['above'];
        box('side').add(createSlow('late'));
        inner.cls = ['ticks'];
        inner.promiseUpdate().then(() => {isTold = true});

        await settle();
        expect(changed('root')).toBe(true);
        expect(changed('inner')).toBe(true);
        expect(isTold).toBe(true);
        expect(structure()).toEqual([]);

        arrive();
        await settle();
        expect(structure()).toEqual(['insertNode late'])
    });

    test('a container inside one that waits appears as soon as its own sheets are there', async () => {
        const inner = box('side').add({module: Container, id: `inner-${run}`});

        await settle();
        deltas.length = 0;

        box('side').add(createSlow('late'));
        inner.add(createSlow('later'));
        await settle();
        expect(structure()).toEqual([]);

        arrive(box('later'));
        await settle();
        expect(structure()).toEqual(['insertNode later']);

        arrive();
        await settle();
        expect(structure()).toEqual(['insertNode later', 'insertNode late'])
    });

    test('a container that moves to another window while it waits appears there at once when that window has the sheets', async () => {
        const other = Neo.create(Container, {
            appName, autoInitVnode: true, autoMount: true, id: `other-${run}`, parentId: 'document.body', windowId: 2
        });

        try {
            await other.mountedPromise;
            deltas.length = 0;

            Neo.currentWorker.awaitsThemeFiles = (windowId, components) => windowId !== 2 && components.some(component => slow.has(component.id));

            box('side').add(createSlow('late'));
            await settle();
            expect(structure()).toEqual([]);

            other.add(box('side'));
            await settle();
            expect(structure()).toEqual(['removeNode side', 'insertNode side']);
            expect(JSON.stringify(deltas.find(delta => delta.action === 'insertNode').vnode)).toContain(`late-${run}`)
        } finally {
            other.destroy()
        }
    });

    test('a component that changes windows after it joined a batch is drawn and told there, without an update of its own', async () => {
        const drawn = [],
              other = Neo.create(Container, {
                  appName, autoInitVnode: true, autoMount: true, id: `other-${run}`, layout: 'base', parentId: 'document.body', windowId: 2
              });
        let isTold = false;

        VdomHelper.updateBatch = function(data) {
            drawn.push(...Object.keys(data.updates));
            return updateBatch.call(this, data)
        };

        try {
            // Base layouts, so the move itself changes no style
            root.add({module: Container, id: `old-${run}`, layout: 'base', items: [
                {module: Container, id: `pair-${run}`, layout: 'base', items: [{module: Component, id: `inner-${run}`}]}
            ]});
            await other.mountedPromise;
            await settle();
            deltas.length = drawn.length = 0;

            other.cls        = ['collects-first'];
            root.cls         = ['above'];
            box('inner').cls = ['ticks'];
            box('inner').promiseUpdate().then(() => {isTold = true});
            other.add(box('pair'));
            await settle();

            expect(JSON.stringify(deltas.find(delta => delta.action === 'insertNode').vnode)).toContain('ticks');
            expect(isTold).toBe(true);
            expect(drawn).toEqual([other.id, root.id, box('old').id])
        } finally {
            other.destroy()
        }
    });

    test('a dialog that changes windows while its new parent mounts is inserted there, with a change of its own pending', async () => {
        const collect = Neo.applyDeltas, mounts = Promise.withResolvers();

        box('side').floating = true;

        // The parent's first insert has not landed yet. When it does, a floating item with a vnode counts as mounted.
        Neo.applyDeltas = async (windowId, batch) => {await collect(windowId, batch); windowId === 2 && await mounts.promise};

        const other = Neo.create(Container, {
            appName, autoInitVnode: true, autoMount: true, id: `other-${run}`, parentId: 'document.body', windowId: 2
        });

        try {
            await settle();
            deltas.length = 0;

            slow.add(`side-${run}`);
            Neo.currentWorker.countLoadingThemeFiles = slow.size;

            box('side').style = {minWidth: '2px'};
            other.add(box('side'));
            mounts.resolve();
            await settle();
            expect(structure()).toEqual(['removeNode side']);

            arrive();
            await settle();
            expect(structure()).toEqual(['removeNode side', 'insertNode side'])
        } finally {
            other.destroy()
        }
    });

    test('a wait that ended without its sheets leaves no second listener behind', async () => {
        box('side').add(createSlow('late'));
        await settle();
        box('side').removeAll();
        await settle();
        box('far').add(createSlow('later'));
        await settle();
        expect(listeners.length).toBe(1)
    });

    /** @summary `side` shows a move from its own list into `inner`, and waits because `inner` gets a slow component too. */
    const moveBelowSide = async () => {
        const inner = box('side').add({module: Container, id: `inner-${run}`});

        box('side').add({module: Component, id: `own-${run}`, text: 'moves down'});
        await settle();
        deltas.length = 0;

        inner.insert(0, createSlow('late'), true);
        inner.insert(0, box('own'));
        await settle();
        expect(structure()).toEqual([])
    };

    test('a parent that would draw one end of a move leaves it to the container that waits with both', async () => {
        await moveBelowSide();

        box('far').hidden = true;
        await settle();
        expect(structure()).toEqual(['removeNode far']);

        arrive();
        await settle();
        expect(structure().sort()).toEqual(['insertNode late', 'moveNode own', 'removeNode far']);
        expect(VDomUpdate.pendingMoveMap.size).toBe(0)
    });

    /** @summary Both ends of a move lie below `root`, which waits because `side` gets a slow component in its payload. */
    const moveWhileRootWaits = () => {
        box('side').insert(0, createSlow('late'), true);
        box('right').insert(0, box('moved'))
    };

    for (const [when, act] of [
        ['the old container changes in the same tick', async () => {box('left').cls = ['left-behind']; moveWhileRootWaits()}],
        ['the new container changes while the ancestor waits', async () => {
            moveWhileRootWaits();
            await settle();
            box('right').cls = ['has-it']
        }],
        ['both change while the ancestor waits, the new one first', async () => {
            moveWhileRootWaits();
            await settle();
            box('right').cls = ['has-it'];
            await settle();
            box('left').cls = ['left-behind']
        }]
    ]) {
        test(`a move travels whole: ${when}`, async () => {
            await act();
            box('far').cls = ['far-away'];
            await settle();

            expect(structure(), 'neither end is drawn alone').toEqual([]);
            expect(changed('far'), 'what has no part in the move flies').toBe(true);

            arrive();
            await settle();
            expect(structure().sort()).toEqual(['insertNode late', 'moveNode moved']);
            expect(VDomUpdate.pendingMoveMap.size).toBe(0)
        })
    }

    test('a move travels whole behind a lost reply as well, while the rest is released', async () => {
        const error = console.error;
        let   hold  = true, release;

        VdomHelper.updateBatch = async function(data) {
            const response = await updateBatch.call(this, data);

            if (hold && Object.hasOwn(data.updates, box('side').id)) {
                hold = false;
                await new Promise(resolve => {release = resolve})
            }

            return response
        };
        VDomUpdate.watchdogThreshold = 30;
        console.error                = () => {};

        try {
            box('side').cls = ['its-reply-is-lost'];
            await settle();

            box('right').insert(0, box('moved'));
            box('left').cls = ['left-behind'];
            box('far').cls  = ['far-away'];
            await settle();
            await settle();

            expect(changed('far')).toBe(true);
            expect(changed('left')).toBe(false);
            expect(structure()).toEqual([])
        } finally {
            console.error = error;
            release?.()
        }

        await settle();
        expect(structure()).toEqual(['moveNode moved'])
    })
});
