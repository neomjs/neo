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
import FormContainer      from '../../../../src/form/Container.mjs';
import GridContainer      from '../../../../src/grid/Container.mjs';
import Label              from '../../../../src/component/Label.mjs';
import InstanceManager    from '../../../../src/manager/Instance.mjs';
import Panel              from '../../../../src/container/Panel.mjs';
import StateProvider      from '../../../../src/state/Provider.mjs';
import Store              from '../../../../src/data/Store.mjs';
import TextField          from '../../../../src/form/field/Text.mjs';
import Toolbar            from '../../../../src/toolbar/Base.mjs';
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
    });

    test('RA-1: changing a child name or reference creates a fresh instance without leaking typed field values or originalConfig', async () => {
        const form = Neo.create(FormContainer, {
            appName,
            items: [
                {module: TextField, name: 'firstname', labelText: 'First name', value: 'Lovelace', clearToOriginalValue: true},
                {module: Button,    reference: 'primary-action', text: 'Save'}
            ]
        });

        await form.initVnode();
        form.mounted = true;

        try {
            const [oldField, oldBtn] = form.items;
            oldField.value = 'Ada';

            form.items = [
                {module: TextField, name: 'street', labelText: 'Street', clearToOriginalValue: true},
                {module: Button,    reference: 'secondary-action', text: 'Cancel'}
            ];

            const [streetField, cancelBtn] = form.items;
            expect(oldField.isDestroyed).toBe(true);
            expect(oldBtn.isDestroyed).toBe(true);
            expect(streetField).not.toBe(oldField);
            expect(cancelBtn).not.toBe(oldBtn);
            expect(streetField.name).toBe('street');
            expect(streetField.value).toBeNull();
            expect(await form.getValues()).toEqual({street: null});

            // Clearing the new field never restores the previous field's originalConfig value ('Lovelace')
            streetField.value = 'Main St';
            streetField.clear();
            expect(streetField.value).toBeNull();
            expect(await form.getValues()).toEqual({street: null})
        } finally {
            form.destroy()
        }
    });

    test('RA-2: replacing bound children swaps or ends StateProvider bindings cleanly', async () => {
        const container = Neo.create(Container, {
            appName,
            stateProvider: {
                module: StateProvider,
                data  : {a: 'Alpha', b: 'Beta'}
            },
            items: [{module: Label, bind: {text: data => data.a}}]
        });

        await container.initVnode();
        container.mounted = true;

        try {
            const firstLabel = container.items[0];
            expect(firstLabel.text).toBe('Alpha');

            // Rebind slot 0 from `a` to `b`
            container.items = [{module: Label, bind: {text: data => data.b}}];

            const reboundLabel = container.items[0];
            expect(firstLabel.isDestroyed).toBe(true);
            expect(reboundLabel).not.toBe(firstLabel);
            expect(reboundLabel.text).toBe('Beta');

            container.stateProvider.setData({a: 'Alpha-2', b: 'Beta-2'});
            expect(reboundLabel.text).toBe('Beta-2');

            // Replace bound child with a plain static text config: subsequent `b` changes must not overwrite it
            container.items = [{module: Label, text: 'Static'}];

            const staticLabel = container.items[0];
            expect(reboundLabel.isDestroyed).toBe(true);
            expect(staticLabel.text).toBe('Static');

            container.stateProvider.setData({a: 'Alpha-3', b: 'Beta-3'});
            expect(staticLabel.text).toBe('Static')
        } finally {
            container.destroy()
        }
    });

    test('RA-3: subclasses overriding createItems() preserve spacers, actions, headers, and body containers', async () => {
        const toolbar = Neo.create(Toolbar, {
            appName,
            actions: [{action: 'save', text: 'Save'}],
            items  : [{text: 'OldLeft'}, '->', {text: 'OldRight'}]
        });

        const panel = Neo.create(Panel, {
            appName,
            headers: [{dock: 'top', text: 'Panel Title'}],
            items  : [{module: Label, text: 'Old Body'}]
        });

        await toolbar.initVnode();
        await panel.initVnode();
        toolbar.mounted = true;
        panel.mounted   = true;

        try {
            let toolbarCreated = 0,
                panelCreated   = 0;

            toolbar.on('itemsCreated', () => toolbarCreated++);
            panel.on('itemsCreated',   () => panelCreated++);

            toolbar.items = [{text: 'NewLeft'}, '->', {text: 'NewRight'}];

            expect(toolbarCreated).toBe(1);
            // Spacer gets flex: 1 ('1 1 0%'), not '0 1 auto', and actions ('Save') survive
            const spacer = toolbar.items[1];
            expect(spacer.flex).toBe(1);
            expect(spacer.wrapperStyle.flex).toBe('1 1 0%');
            expect(toolbar.items.some(item => item.action === 'save' && item.text === 'Save')).toBe(true);
            expect(toolbar.items[0].text).toBe('NewLeft');
            expect(toolbar.items[2].text).toBe('NewRight');

            panel.items = [{module: Label, text: 'New Body'}];

            expect(panelCreated).toBe(1);
            expect(panel.items).toHaveLength(2);
            expect(panel.items[0].items[0].text).toBe('Panel Title');
            expect(panel.items[1].reference).toBe('bodyContainer');
            expect(panel.items[1].items).toHaveLength(1);
            expect(panel.items[1].items[0].text).toBe('New Body')
        } finally {
            toolbar.destroy();
            panel.destroy()
        }
    });

    test('RA-4: Card layout omits inactive plain cards from DOM and loads a lazy card at activeIndex', async () => {
        const container = Neo.create(Container, {
            appName,
            layout: {ntype: 'card', activeIndex: 0},
            items : [{module: Label, text: 'Initial'}]
        });

        await container.initVnode();
        container.mounted = true;

        try {
            // 1. Three plain cards: only activeIndex (0) stays in DOM; 1 and 2 have removeDom: true
            container.items = [
                {module: Label, text: 'Card 0'},
                {module: Label, text: 'Card 1'},
                {module: Label, text: 'Card 2'}
            ];

            expect(container.items).toHaveLength(3);
            expect(container.items[0].vdom.removeDom).toBeUndefined();
            expect(container.items[1].vdom.removeDom).toBe(true);
            expect(container.items[2].vdom.removeDom).toBe(true);

            // 2. Lazy card at activeIndex loads automatically instead of staying parked forever
            container.items = [
                {module: () => import('../../../../src/component/Label.mjs'), text: 'Lazy Card 0'},
                {module: Label, text: 'Inactive Card 1'}
            ];

            await expect.poll(() => container.items[0] instanceof Label).toBe(true);
            expect(container.items[0].text).toBe('Lazy Card 0');
            expect(container.items[0].vdom.removeDom).toBeUndefined();
            expect(container.items[1].vdom.removeDom).toBe(true)
        } finally {
            container.destroy()
        }
    });

    test('RA-5: replacing items fires itemsCreated for dragResortable DragZone and restores layout flex when omitted', async () => {
        const container = Neo.create(Container, {
            appName,
            dragResortable: true,
            layout        : {ntype: 'vbox', align: 'stretch'},
            items         : [
                {module: Label, flex: 'none', text: 'First'},
                {module: Label, text: 'Second'}
            ]
        });

        await container.initVnode();
        container.mounted = true;
        await expect.poll(() => Boolean(container.sortZone)).toBe(true);

        try {
            let createdEvents = 0;
            container.on('itemsCreated', () => createdEvents++);

            const [first] = container.items;
            expect(first.wrapperStyle.flex).toBe('none');

            // Omit flex on slot 0 (reused), apply flex: 'none' on slot 1 (reused), and add a third child
            container.items = [
                {module: Label, text: 'First Updated'},
                {module: Label, flex: 'none', text: 'Second Updated'},
                {module: Label, text: 'Third Added'}
            ];

            expect(createdEvents).toBe(1);
            expect(container.items[0]).toBe(first);
            expect(first.wrapperStyle.flex).toBe('1 1 0%');
            expect(container.items[1].wrapperStyle.flex).toBe('none');
            expect(container.items[2].wrapperCls).toContain('neo-draggable')
        } finally {
            container.destroy()
        }
    })
});
