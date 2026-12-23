import {setup} from '../../setup.mjs';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name: 'LazyZoneLifecycleTest'
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import Component       from '../../../../src/component/Base.mjs';
import DragZone        from '../../../../src/draggable/DragZone.mjs';
import List            from '../../../../src/list/Base.mjs';
import TreeList        from '../../../../src/tree/List.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import '../../../../src/vdom/Helper.mjs';

/**
 * @summary Flushes dynamic `import()` promises and subsequent microtasks so lazy zone callbacks run to settlement.
 * @returns {Promise<void>}
 */
async function flushLazyImports() {
    for (let i = 0; i < 6; i++) {
        await new Promise(resolve => setTimeout(resolve, 20))
    }
}

/**
 * @summary Verifies that lazy DragZone, SortZone, and DropZone dynamic imports never construct zombie zones after
 * owner destruction or config toggle-off, and that constructed zones are destroyed with their owners.
 */
test.describe('Lazy DragZone, SortZone, and DropZone owner lifecycle', () => {
    const appName = 'LazyZoneLifecycleTest';

    test('destroying TreeList, List, or Component before lazy zone imports settle neither throws nor leaks zones', async () => {
        const unhandled   = [],
              onRejection = reason => unhandled.push(reason);

        process.on('unhandledRejection', onRejection);

        try {
            const treeDrag = Neo.create(TreeList, {
                appName,
                draggable: true,
                store    : {
                    model: {
                        fields: [
                            {name: 'collapsed', type: 'Boolean', defaultValue: true},
                            {name: 'id',        type: 'String'},
                            {name: 'isLeaf',    type: 'Boolean', defaultValue: true},
                            {name: 'name',      type: 'String'},
                            {name: 'parentId',  type: 'String',  defaultValue: null}
                        ]
                    },
                    data: [
                        {id: 'f1', name: 'Folder 1', isLeaf: false, collapsed: false},
                        {id: 'c1', name: 'Child 1',  parentId: 'f1'}
                    ]
                }
            });

            const treeSort = Neo.create(TreeList, {
                appName,
                dragResortable: true,
                store         : {
                    model: {
                        fields: [
                            {name: 'id',       type: 'String'},
                            {name: 'isLeaf',   type: 'Boolean', defaultValue: true},
                            {name: 'name',     type: 'String'},
                            {name: 'parentId', type: 'String',  defaultValue: null}
                        ]
                    },
                    data: [{id: 'n1', name: 'Node 1'}]
                }
            });

            const list = Neo.create(List, {
                appName,
                draggable: true,
                store    : {
                    model: {
                        fields: [
                            {name: 'id',   type: 'String'},
                            {name: 'name', type: 'String'}
                        ]
                    },
                    data: [{id: 'a', name: 'Alpha'}]
                }
            });

            const target = Neo.create(Component, {
                appName,
                droppable: true
            });

            const zonesBefore = new Set(InstanceManager.items.filter(item => /Zone$/.test(item.className || '')).map(item => item.id));

            // Tear down every owner synchronously before its dynamic import() resolves
            treeDrag.destroy();
            treeSort.destroy();
            list.destroy();
            target.destroy();

            await flushLazyImports();

            const leakedZones = InstanceManager.items.filter(item =>
                /Zone$/.test(item.className || '') && !zonesBefore.has(item.id)
            );

            expect(unhandled).toEqual([]);
            expect(treeDrag.dragZone).toBeNull();
            expect(treeSort.sortZone).toBeNull();
            expect(list.dragZone).toBeNull();
            expect(target.dropZone).toBeNull();
            expect(leakedZones.map(z => z.className)).toEqual([])
        } finally {
            process.off('unhandledRejection', onRejection)
        }
    });

    test('toggling draggable, dragResortable, or droppable back to false before import settles prevents zone creation', async () => {
        const treeDrag = Neo.create(TreeList,  {appName, draggable: true}),
              treeSort = Neo.create(TreeList,  {appName, dragResortable: true}),
              list     = Neo.create(List,      {appName, draggable: true}),
              target   = Neo.create(Component, {appName, droppable: true});

        try {
            treeDrag.draggable      = false;
            treeSort.dragResortable = false;
            list.draggable          = false;
            target.droppable        = false;

            await flushLazyImports();

            expect(treeDrag.dragZone).toBeNull();
            expect(treeSort.sortZone).toBeNull();
            expect(list.dragZone).toBeNull();
            expect(target.dropZone).toBeNull()
        } finally {
            treeDrag.destroy();
            treeSort.destroy();
            list.destroy();
            target.destroy()
        }
    });

    test('destroying an owner after its lazy zone is created destroys the owned zone', async () => {
        const treeDrag = Neo.create(TreeList,  {appName, draggable: true}),
              treeSort = Neo.create(TreeList,  {appName, dragResortable: true}),
              list     = Neo.create(List,      {appName, draggable: true}),
              target   = Neo.create(Component, {appName, droppable: true});

        await flushLazyImports();

        const {dragZone: treeDragZone} = treeDrag,
              {sortZone: treeSortZone} = treeSort,
              {dragZone: listDragZone} = list,
              {dropZone}               = target;

        expect(treeDragZone).toBeTruthy();
        expect(treeSortZone).toBeTruthy();
        expect(listDragZone).toBeTruthy();
        expect(dropZone).toBeTruthy();

        treeDrag.destroy();
        treeSort.destroy();
        list.destroy();
        target.destroy();

        expect(treeDragZone.isDestroyed).toBe(true);
        expect(treeSortZone.isDestroyed).toBe(true);
        expect(listDragZone.isDestroyed).toBe(true);
        expect(dropZone.isDestroyed).toBe(true)
    });

    test('destroying an owner mid-drag destroys the active drag proxy and emits its removeNode delta', async () => {
        const treeDrag = Neo.create(TreeList, {appName, draggable: true});

        await flushLazyImports();

        const {dragZone} = treeDrag,
              proxy      = Neo.create(Component, {appName}),
              removedIds = [],
              origApply  = Neo.applyDeltas;

        expect(dragZone).toBeTruthy();

        dragZone.dragProxy = proxy;

        Neo.applyDeltas = async (windowId, deltas) => {
            const list = Array.isArray(deltas) ? deltas : [deltas];

            for (const delta of list) {
                if (delta?.action === 'removeNode') {
                    removedIds.push(delta.id)
                }
            }
        };

        try {
            treeDrag.destroy();

            expect(dragZone.isDestroyed).toBe(true);
            expect(dragZone.dragProxy).toBeNull();
            expect(proxy.isDestroyed).toBe(true);
            await expect.poll(() => removedIds).toContain(proxy.id)
        } finally {
            Neo.applyDeltas = origApply;
            !proxy.isDestroyed && proxy.destroy()
        }
    });

    test('DragZone.destroy() tolerates plain-object proxy stubs without an id or destroy()', async () => {
        const
            origApply  = Neo.applyDeltas,
            removedIds = [],
            zone       = Neo.create(DragZone, {
                appName : 'LazyZoneLifecycleTest',
                windowId: 'test-window-1'
            });

        Neo.applyDeltas = async (windowId, deltas) => {
            for (const delta of deltas) {
                if (delta.action === 'removeNode') {
                    removedIds.push(delta.id)
                }
            }
        };

        zone.dragProxy = {hidden: false};

        try {
            expect(() => zone.destroy()).not.toThrow();
            expect(zone.dragProxy).toBeNull();

            await new Promise(resolve => setTimeout(resolve, 60));
            expect(removedIds).toEqual([])
        } finally {
            Neo.applyDeltas = origApply;
            !zone.isDestroyed && zone.destroy()
        }
    });
});
