/**
 * @file test/playwright/unit/container/ItemsReactive.spec.mjs
 * @summary Verifies reactive `Neo.container.Base#items_` reconciliation on running containers and recycled grid action cells.
 * @see Neo.container.Base#afterSetItems
 * @see Neo.grid.column.Component#cellRenderer
 */
import {setup} from '../../setup.mjs';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : 'ContainerItemsReactiveTest',
        vnodeInitialising: false
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import Button             from '../../../../src/button/Base.mjs';
import Container          from '../../../../src/container/Base.mjs';
import GridContainer      from '../../../../src/grid/Container.mjs';
import Label              from '../../../../src/component/Label.mjs';
import InstanceManager    from '../../../../src/manager/Instance.mjs';
import Store              from '../../../../src/data/Store.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';

const appName = 'ContainerItemsReactiveTest';

const settleBody = async (body) => {
    let view = body?.view;

    while (view?.isVdomUpdating || view?.needsVdomUpdate || body?.isVdomUpdating || body?.needsVdomUpdate) {
        if (view?.isVdomUpdating || view?.needsVdomUpdate) {
            await view.promiseUpdate()
        } else {
            await body.promiseUpdate()
        }
    }
};

async function mountGridWithActionColumn({rowCount = 200, twoButtons = false, onDelete}) {
    const store = Neo.create(Store, {
        data       : Array.from({length: rowCount}, (_, id) => ({id, name: `Row ${id}`})),
        keyProperty: 'id',
        model      : {
            fields: [
                {name: 'id',   type: 'Integer'},
                {name: 'name', type: 'String'}
            ]
        }
    });

    const grid = Neo.create(GridContainer, {
        appName,
        bufferRowRange: 1,
        height        : 200,
        rowHeight     : 40,
        store,
        width         : 600,
        columns       : [
            {dataField: 'id', text: 'ID', width: 80},
            {
                dataField: 'name',
                text     : 'Actions',
                type     : 'component',
                width    : 260,
                component: ({record}) => ({
                    module: Container,
                    layout: {ntype: 'hbox', align: 'center'},
                    items : twoButtons
                        ? [
                            {module: Button, text: `Edit ${record.id}`,   handler: () => {}},
                            {module: Button, text: `Delete ${record.id}`, handler: () => onDelete(record)}
                        ]
                        : [
                            {module: Button, text: `Delete ${record.id}`, handler: () => onDelete(record)}
                        ]
                })
            }
        ]
    });

    await grid.initVnode();
    grid.mounted = true;

    const colPos = [];
    let   x      = 0;

    grid.columns.items.forEach(col => {
        colPos.push({dataField: col.dataField, width: col.width, x});
        x += col.width
    });

    grid.body.columnPositions.clear();
    grid.body.columnPositions.add(colPos);

    grid.body.containerWidth  = 600;
    grid.view.availableHeight = 160;
    await settleBody(grid.body);

    return {grid, store}
}

test.describe('Neo.container.Base reactive items (#25320)', () => {
    test('AC-1: scrolled and sorted grid action-cell buttons label and delete their own row record', async () => {
        const deleted       = [];
        const {grid, store} = await mountGridWithActionColumn({
            rowCount: 200,
            onDelete: record => deleted.push(record.id)
        });

        try {
            const readRows = () => grid.body.items
                .filter(row => row.record)
                .sort((a, b) => a.rowIndex - b.rowIndex)
                .map(row => {
                    const cell        = row.components?.name,
                          renderedId  = cell?.getVdomItemsRoot()?.cn?.[0]?.componentId,
                          renderedBtn = renderedId ? Neo.getComponent(renderedId) : null,
                          itemBtn     = cell?.items?.[0];

                    return {
                        recordId: row.record.id,
                        rowIndex: row.rowIndex,
                        renderedBtn,
                        itemBtn,
                        text    : renderedBtn?.text
                    }
                });

            // Before scroll: records 0, 1, 2, 3
            const before = readRows().slice(0, 4);
            expect(before.map(r => r.recordId)).toEqual([0, 1, 2, 3]);
            expect(before.map(r => r.text)).toEqual(['Delete 0', 'Delete 1', 'Delete 2', 'Delete 3']);
            before.forEach(r => {
                expect(r.itemBtn).toBeInstanceOf(Button);
                expect(r.renderedBtn).toBe(r.itemBtn)
            });

            // Scroll down by 98 rows (98 * 40 = 3920px)
            grid.view.syncBodies(98 * 40);
            await settleBody(grid.body);

            const afterScroll = readRows().filter(r => r.rowIndex >= 98 && r.rowIndex <= 101);
            expect(afterScroll.map(r => r.recordId)).toEqual([98, 99, 100, 101]);
            afterScroll.forEach(r => {
                expect(r.itemBtn).toBeInstanceOf(Button);
                expect(r.renderedBtn).toBe(r.itemBtn)
            });
            expect(afterScroll.map(r => r.text)).toEqual(['Delete 98', 'Delete 99', 'Delete 100', 'Delete 101']);

            // Clicking the rendered Delete button in each row deletes that exact row's record (NOT 0, 1, 2, 3).
            afterScroll.forEach(r => r.renderedBtn.handler());
            expect(deleted).toEqual([98, 99, 100, 101]);

            // After sorting DESC: visible rows at top are 199, 198, 197, 196.
            deleted.length = 0;
            grid.view.syncBodies(0);
            await settleBody(grid.body);
            store.sorters = [{direction: 'DESC', property: 'id'}];
            await settleBody(grid.body);

            const afterSort = readRows().slice(0, 4);
            expect(afterSort.map(r => r.recordId)).toEqual([199, 198, 197, 196]);
            expect(afterSort.map(r => r.text)).toEqual(['Delete 199', 'Delete 198', 'Delete 197', 'Delete 196']);
            afterSort.forEach(r => r.renderedBtn.handler());
            expect(deleted).toEqual([199, 198, 197, 196])
        } finally {
            grid.destroy();
            store.destroy()
        }
    });

    test('AC-2: setting items on a running container replaces children, destroys removed ones, and keeps add/removeAll/destroy working', async () => {
        const container = Neo.create(Container, {
            appName,
            items: [{module: Label, text: 'A'}, {module: Label, text: 'B'}]
        });

        await container.initVnode();
        container.mounted = true;

        try {
            const [labelA, labelB] = container.items;
            expect(labelA).toBeInstanceOf(Label);
            expect(labelB).toBeInstanceOf(Label);

            container.items = [{module: Button, text: 'New'}];

            expect(container.items).toHaveLength(1);
            expect(container.items[0]).toBeInstanceOf(Button);
            expect(container.items[0].text).toBe('New');
            expect(container.getVdomItemsRoot().cn).toEqual([container.items[0].createVdomReference()]);
            expect(labelA.isDestroyed).toBe(true);
            expect(labelB.isDestroyed).toBe(true);

            // add() appends cleanly after the replaced Button
            const added = container.add({module: Label, text: 'C'});
            expect(container.items).toHaveLength(2);
            expect(container.items[1]).toBe(added);
            expect(container.items[1].text).toBe('C');

            // set({items}) (Neural Link `set_instance_properties` path) replaces cleanly too
            await container.set({items: [{module: Label, text: 'ViaSet'}]});
            expect(container.items).toHaveLength(1);
            expect(container.items[0]).toBeInstanceOf(Label);
            expect(container.items[0].text).toBe('ViaSet');

            // removeAll() works cleanly without throwing
            container.removeAll();
            expect(container.items).toEqual([]);
            expect(container.getVdomItemsRoot().cn).toEqual([])
        } finally {
            container.destroy()
        }
        expect(container.isDestroyed).toBe(true)
    });

    test('AC-3: same-class configs reuse existing child instances in place and reset omitted config keys to defaults', async () => {
        const container = Neo.create(Container, {
            appName,
            items: [
                {module: Label, text: 'A', disabled: true},
                {module: Label, text: 'B', cls: ['extra-cls']}
            ]
        });

        await container.initVnode();
        container.mounted = true;

        try {
            const [first, second] = container.items;
            expect(first.disabled).toBe(true);
            expect(second.cls).toContain('extra-cls');

            container.items = [
                {module: Label, text: 'A-next'},
                {module: Label, text: 'B-next'}
            ];

            expect(container.items[0]).toBe(first);
            expect(container.items[1]).toBe(second);
            expect(first.isDestroyed).toBeFalsy();
            expect(second.isDestroyed).toBeFalsy();
            expect(first.text).toBe('A-next');
            expect(first.disabled).toBe(false);
            expect(second.text).toBe('B-next');
            expect(second.cls).not.toContain('extra-cls')
        } finally {
            container.destroy()
        }
    });

    test('AC-4: supports keyed object items with references, reordered existing instances, and empty list', async () => {
        const container = Neo.create(Container, {
            appName,
            items: [{module: Label, text: 'First'}, {module: Label, text: 'Second'}]
        });

        await container.initVnode();
        container.mounted = true;

        try {
            const [first, second] = container.items;

            // Existing instances in reversed order: neither destroyed, VDOM & parentIndex updated.
            container.items = [second, first];
            expect(container.items).toEqual([second, first]);
            expect(first.isDestroyed).toBeFalsy();
            expect(second.isDestroyed).toBeFalsy();
            expect([second.parentIndex, first.parentIndex]).toEqual([0, 1]);
            expect(container.getVdomItemsRoot().cn).toEqual([
                second.createVdomReference(),
                first.createVdomReference()
            ]);

            // Keyed object with references & weights
            container.items = {
                beta : {module: Button, text: 'Beta',  weight: 20},
                alpha: {module: Button, text: 'Alpha', weight: 10}
            };
            expect(first.isDestroyed).toBe(true);
            expect(second.isDestroyed).toBe(true);
            expect(container.items.map(c => [c.reference, c.text])).toEqual([
                ['alpha', 'Alpha'],
                ['beta',  'Beta']
            ]);

            const [alpha, beta] = container.items;

            // Empty list destroys remaining children
            container.items = [];
            expect(container.items).toEqual([]);
            expect(container.getVdomItemsRoot().cn).toEqual([]);
            expect(alpha.isDestroyed).toBe(true);
            expect(beta.isDestroyed).toBe(true)
        } finally {
            container.destroy()
        }
    });

    test('AC-5: itemDefaults, layout attributes, and theme reach a new child identically to insert()', async () => {
        const container = Neo.create(Container, {
            appName,
            theme       : 'neo-theme-dark',
            layout      : {ntype: 'hbox', align: 'center'},
            itemDefaults: {module: Button, cls: ['default-btn-cls'], flex: 'none'},
            items       : [{text: 'Initial'}]
        });

        const reference = Neo.create(Container, {
            appName,
            theme       : 'neo-theme-dark',
            layout      : {ntype: 'hbox', align: 'center'},
            itemDefaults: {module: Button, cls: ['default-btn-cls'], flex: 'none'},
            items       : []
        });

        await container.initVnode();
        await reference.initVnode();
        container.mounted = true;
        reference.mounted = true;

        try {
            const insertedBtn = reference.insert(0, {text: 'Inserted'}),
                  insertedLbl = reference.insert(1, {module: Label, text: 'InsertedLabel'});

            // Replacing with a new Button (slot 0 reused) + a new Label (slot 1 freshly created)
            container.items = [{text: 'Replaced'}, {module: Label, text: 'LabelChild'}];

            const [btn, lbl] = container.items;
            expect(btn).toBeInstanceOf(Button);
            expect(btn.cls).toEqual(insertedBtn.cls);
            expect(btn.flex).toBe(insertedBtn.flex);
            expect(btn.theme).toBe(insertedBtn.theme);
            expect(btn.theme).toBe('neo-theme-dark');
            expect(btn.parentId).toBe(container.id);
            expect(btn.parentIndex).toBe(0);

            expect(lbl).toBeInstanceOf(Label);
            expect(lbl.cls).toEqual(insertedLbl.cls);
            expect(lbl.flex).toBe(insertedLbl.flex);
            expect(lbl.theme).toBe(insertedLbl.theme);
            expect(lbl.theme).toBe('neo-theme-dark');
            expect(lbl.parentId).toBe(container.id);
            expect(lbl.parentIndex).toBe(1);

            // Fresh slot via items = [...] after clearing to [] also matches insert() identically
            container.items = [];
            container.items = [{text: 'FreshBtn'}, {module: Label, text: 'FreshLbl'}];

            const [freshBtn, freshLbl] = container.items;
            expect(freshBtn).toBeInstanceOf(Button);
            expect(freshBtn.cls).toEqual(insertedBtn.cls);
            expect(freshBtn.flex).toBe(insertedBtn.flex);
            expect(freshBtn.theme).toBe(insertedBtn.theme);
            expect(freshLbl).toBeInstanceOf(Label);
            expect(freshLbl.cls).toEqual(insertedLbl.cls);
            expect(freshLbl.flex).toBe(insertedLbl.flex);
            expect(freshLbl.theme).toBe(insertedLbl.theme)
        } finally {
            container.destroy();
            reference.destroy()
        }
    });

    test('AC-6: 100 recycled rows with two buttons in an action cell create and destroy zero components during scroll', async () => {
        const {grid, store} = await mountGridWithActionColumn({
            rowCount  : 150,
            twoButtons: true,
            onDelete  : () => {}
        });

        try {
            // Prime pool completely (scroll 2 rows so the top buffer row is also instantiated) before measuring churn
            grid.view.syncBodies(2 * 40);
            await settleBody(grid.body);

            const origCreate  = Neo.create,
                  origDestroy = Button.prototype.destroy;

            let created   = 0,
                destroyed = 0;

            Neo.create = function(...args) {
                const instance = origCreate.apply(this, args);

                if (instance instanceof Neo.component.Abstract) {
                    created++
                }

                return instance
            };
            Button.prototype.destroy = function(...args) {
                destroyed++;
                return origDestroy.apply(this, args)
            };

            try {
                for (let row = 3; row <= 102; row++) {
                    grid.view.syncBodies(row * 40);
                    await settleBody(grid.body)
                }
            } finally {
                Neo.create               = origCreate;
                Button.prototype.destroy = origDestroy
            }

            expect(created).toBe(0);
            expect(destroyed).toBe(0);

            // Verify final scrolled rendered buttons match their row records
            const visible = grid.body.items.filter(row => row.record && row.rowIndex >= 102 && row.rowIndex <= 105);
            expect(visible.length).toBeGreaterThan(0);
            for (const row of visible) {
                const cellCn            = row.components.name.getVdomItemsRoot().cn;
                const [editBtn, delBtn] = cellCn.map(ref => Neo.getComponent(ref.componentId));
                expect(editBtn).toBeInstanceOf(Button);
                expect(delBtn).toBeInstanceOf(Button);
                expect(editBtn.text).toBe(`Edit ${row.record.id}`);
                expect(delBtn.text).toBe(`Delete ${row.record.id}`)
            }
        } finally {
            grid.destroy();
            store.destroy()
        }
    })
});
