/**
 * @summary A table cell editor opens on the value its last edit submitted, on the first edit and after reopening.
 * @see https://github.com/neomjs/neo/issues/24120
 */
import {setup} from '../../setup.mjs';

const appName = 'TableCellEditingTest';

setup({appConfig: {name: appName}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import CellEditing    from '../../../../src/table/plugin/CellEditing.mjs';
import ComboBox       from '../../../../src/form/field/ComboBox.mjs';
import Model          from '../../../../src/data/Model.mjs';
import Store          from '../../../../src/data/Store.mjs';
import TableContainer from '../../../../src/table/Container.mjs';
import VdomUtil       from '../../../../src/util/VDom.mjs';

test.describe('Neo.table.plugin.CellEditing', () => {
    let plans, plugin, record, store, table;

    test.beforeEach(async () => {
        plans = Neo.create(Store, {
            model: {module: Model, fields: [
                {name: 'id', type: 'Integer'}, {name: 'name', type: 'String'}, {name: 'code', type: 'Integer'}
            ]},
            // The code of Free is the id of Gold
            data: [{id: 7, name: 'Free', code: 2}, {id: 2, name: 'Gold', code: 4}]
        });
        store = Neo.create(Store, {
            model: {module: Model, fields: [
                {name: 'id', type: 'Integer'},
                {name: 'plan', type: 'Integer'},
                {name: 'label', type: 'String'}
            ]},
            data : [{id: 1, plan: 2, label: 'Alpha'}]
        });

        table = Neo.create(TableContainer, {
            appName,
            columns: [{
                dataField: 'plan',
                editable : true,
                editor   : {module: ComboBox, displayField: 'name', store: plans, valueField: 'code'},
                text     : 'Plan'
            }, {
                dataField: 'label',
                editable : true,
                text     : 'Label'
            }],
            store
        });
        await Promise.resolve();

        // The way cellEditing: true adds it, without waiting for the import
        table.plugins = [{module: CellEditing, appName}];

        table.body.createViewData();
        table.body.promiseUpdate = async () => {};

        plugin = table.getPlugin('table-cell-editing');
        record = store.get(1)
    });

    test.afterEach(() => {
        table.destroy();
        store.destroy();
        plans.destroy()
    });

    test('an untouched Enter keeps a code that is also another option\'s id, first and after reopening', async () => {
        for (const edit of ['first', 'second', 'third']) {
            await plugin.mountEditor(record, 'plan');

            expect(plugin.mountedEditor.value.name, `${edit} edit`).toBe('Free');
            await plugin.submitEditor();
            expect(record.plan, `${edit} edit`).toBe(2)
        }
    });

    test('a picked option writes its code, and the cell reopens on it', async () => {
        for (const [name, id, code] of [['Gold', 2, 4], ['Free', 7, 2], ['Gold', 2, 4]]) {
            await plugin.mountEditor(record, 'plan');
            plugin.mountedEditor.value = plans.get(id);
            await plugin.submitEditor();
            expect(record.plan).toBe(code);

            await plugin.mountEditor(record, 'plan');
            expect(plugin.mountedEditor.value.name).toBe(name);
            expect(plugin.mountedEditor.isDirty).toBe(false);
            await plugin.submitEditor();
            expect(record.plan).toBe(code)
        }
    });

    test('a new edit destroys the editor of the previous one', async () => {
        await plugin.mountEditor(record, 'plan');
        const first = plugin.mountedEditor;
        await plugin.submitEditor();

        await plugin.mountEditor(record, 'plan');
        expect(first.isDestroyed).toBe(true);
        expect(plans.isDestroyed, 'the shared store outlives the editor').not.toBe(true)
    });

    test('a held Tab, which still reaches the replaced editor, is ignored', async () => {
        await plugin.mountEditor(record, 'plan');
        const first = plugin.mountedEditor;
        await plugin.onEditorKeyTab({}, first);

        const second = plugin.mountedEditor;
        await plugin.onEditorKeyTab({}, first);
        expect(plugin.mountedEditor.id).toBe(second.id)
    });

    test('opening another cell in the same row mounts the editor into the live row VDOM (#24135)', async () => {
        await plugin.mountEditor(record, 'plan');
        await plugin.mountEditor(record, 'label');

        const labelCellId   = table.body.getCellId(record, 'label'),
              labelCellNode = VdomUtil.find(table.body.vdom, labelCellId)?.vdom;

        expect(plugin.mountedEditor?.dataField).toBe('label');
        expect(labelCellNode?.cn?.[0]?.componentId).toBe(plugin.mountedEditor.id)
    });

    test('a focusLeave arriving during mountEditor does not unmount the new editor (#24135)', async () => {
        await plugin.mountEditor(record, 'plan');

        let releaseUpdate;
        table.body.promiseUpdate = () => new Promise(resolve => {
            releaseUpdate = resolve
        });

        const mountPromise = plugin.mountEditor(record, 'label');

        // First promiseUpdate is from unmountEditor()
        await Promise.resolve();
        releaseUpdate();

        // Wait for the 10ms gap before the second editor mounts and starts its promiseUpdate
        await new Promise(resolve => setTimeout(resolve, 20));

        // Simulate a delayed focusLeave from the previous editor's removal
        await plugin.onFocusLeave({});

        releaseUpdate();
        await mountPromise;

        const labelCellId   = table.body.getCellId(record, 'label'),
              labelCellNode = VdomUtil.find(table.body.vdom, labelCellId)?.vdom;

        expect(plugin.mountedEditor?.dataField).toBe('label');
        expect(labelCellNode?.cn?.[0]?.componentId).toBe(plugin.mountedEditor.id)
    });

    test('double-clicking the already-open cell keeps its editor mounted (#24135)', async () => {
        await plugin.mountEditor(record, 'label');
        const first = plugin.mountedEditor;

        await plugin.mountEditor(record, 'label');

        const labelCellId   = table.body.getCellId(record, 'label'),
              labelCellNode = VdomUtil.find(table.body.vdom, labelCellId)?.vdom;

        expect(plugin.mountedEditor).toBe(first);
        expect(labelCellNode?.cn?.[0]?.componentId).toBe(first.id)
    })
});
