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
import CellModel      from '../../../../src/selection/table/CellModel.mjs';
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

    /**
     * @param {String} dataField
     * @returns {Object} The live VDOM node of the record's cell
     */
    const getCell = dataField => VdomUtil.find(table.body.vdom, table.body.getCellId(record, dataField)).vdom;

    test.afterEach(() => {
        table.isDestroyed || table.destroy();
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
    });

    test('disabling the plugin unmounts the open editor, enabling it does not (#24775)', async () => {
        await plugin.mountEditor(record, 'label');

        plugin.disabled = true;

        expect(plugin.mountedEditor).toBe(null);
        expect(getCell('label').cn, 'the cell shows its value again').toBeUndefined();
        expect(getCell('label').html).toBe('Alpha');

        let calls = 0;
        plugin.unmountEditor = async () => {calls++};

        plugin.disabled = false;
        expect(calls).toBe(0)
    });

    test('unmounting the editor of a removed record writes no row at index -1 (#24775)', async () => {
        store.add({id: 2, plan: 4, label: 'Beta'});
        table.body.createViewData();

        await plugin.mountEditor(record, 'label');
        store.remove(record);
        await plugin.unmountEditor();

        expect(plugin.mountedEditor).toBe(null);
        expect(Object.keys(table.body.getVdomRoot().cn)).not.toContain('-1');
        expect(Object.values(table.body.recordVnodeMap)).not.toContain(-1)
    });

    test('destroying the plugin on a live table restores the cell and detaches its handlers (#24775)', async () => {
        table.body.selectionModel = {module: CellModel};

        const {selectionModel} = table.body,
              proto            = CellEditing.prototype,
              seen             = [],
              names            = ['mountEditor', 'onFocusLeave', 'onSelectionModelChange', 'onTableKeyDown'],
              originals        = names.map(name => proto[name]),
              ownKeys          = () => table.body.keys.keys.filter(key => key.scope === plugin).length,
              selectionScopes  = () => selectionModel.toJSON().listeners.selectionChange?.length ?? 0;

        table.body.fire('selectionModelChange', {value: selectionModel});

        expect(ownKeys(), 'control: Enter and Space').toBe(2);
        expect(selectionScopes(), 'control: the selection listener').toBe(1);

        await plugin.mountEditor(record, 'label');
        plugin.destroy();

        expect(getCell('label').cn, 'no destroyed editor stays in the cell').toBeUndefined();
        expect(getCell('label').html).toBe('Alpha');
        expect(ownKeys()).toBe(0);
        expect(selectionScopes()).toBe(0);

        try {
            names.forEach(name => {proto[name] = () => seen.push(name)});

            table.fire('cellDoubleClick', {body: table.body, dataField: 'label', record});
            table.body.keys.onKeyDown({key: 'Enter', target: {cls: ['neo-selected']}});
            table.body.keys.onKeyDown({key: ' ',     target: {cls: ['neo-selected']}});

            expect(seen).toEqual([])
        } finally {
            names.forEach((name, index) => {proto[name] = originals[index]})
        }
    });

    test('destroying the table with an open editor renders no row (#24775)', async () => {
        await plugin.mountEditor(record, 'label');

        let {body} = table,
            calls  = 0;

        body.createRow = () => {calls++};

        expect(() => table.destroy()).not.toThrow();
        expect(calls).toBe(0)
    })
});

/**
 * @summary The cell editing plugin observes the selection model of the table body, not of the table container.
 */
test.describe('Neo.table.plugin.CellEditing body selectionModel', () => {
    let plugin, record, store, table;

    test.beforeEach(async () => {
        store = Neo.create(Store, {
            model: {module: Model, fields: [
                {name: 'id', type: 'Integer'}, {name: 'label', type: 'String'}
            ]},
            data: [{id: 1, label: 'Alpha'}]
        });

        table = Neo.create(TableContainer, {
            appName,
            columns: [{dataField: 'label', editable: true, text: 'Label'}],
            store
        });
        await Promise.resolve();

        table.body.createViewData();
        table.body.promiseUpdate = async () => {};
        record = store.get(1)
    });

    test.afterEach(() => {
        plugin?.isDestroyed !== true && plugin?.destroy();
        table.destroy();
        store.destroy()
    });

    /**
     * @param {Neo.selection.Model} model
     * @returns {String[]} the event names the model gets a listener for
     */
    const spyOnModel = model => {
        const calls = [],
              on    = model.on.bind(model);

        model.on = (...args) => {
            calls.push(args[0]);
            return on(...args)
        };

        return calls
    };

    test('a selectionModel already on the table body before the plugin constructs gets observed', async () => {
        table.body.selectionModel = {module: CellModel};

        const cellModel = table.body.selectionModel,
              calls     = spyOnModel(cellModel);

        table.plugins = [{module: CellEditing, appName}];
        plugin = table.getPlugin('table-cell-editing');

        expect(calls).toEqual(['selectionChange'])
    });

    test('swapping table.body.selectionModel at runtime reaches the plugin', async () => {
        table.plugins = [{module: CellEditing, appName}];
        plugin = table.getPlugin('table-cell-editing');

        table.body.selectionModel = {module: CellModel};

        const cellModel = table.body.selectionModel,
              calls     = spyOnModel(cellModel);

        cellModel.register(table.body);

        expect(calls).toContain('selectionChange')
    });

    test('onSelectionModelChange with a null value does not throw', async () => {
        table.plugins = [{module: CellEditing, appName}];
        plugin = table.getPlugin('table-cell-editing');

        expect(() => plugin.onSelectionModelChange({value: null})).not.toThrow()
    });

    test('selectCell re-selects the cell on the table body selection model', async () => {
        table.body.selectionModel = {module: CellModel};
        table.plugins = [{module: CellEditing, appName}];
        plugin = table.getPlugin('table-cell-editing');
        plugin.focusCells = false;

        const cellId    = table.body.getCellId(record, 'label'),
              cellModel = table.body.selectionModel;

        cellModel.register(table.body);
        plugin.selectCell({path: [{cls: ['neo-table-cell'], id: cellId}]});

        expect(cellModel.items).toContain(cellId)
    });

    test('destroying the plugin detaches selectionModelChange from the table body', async () => {
        table.plugins = [{module: CellEditing, appName}];
        plugin = table.getPlugin('table-cell-editing');

        const un    = table.body.un.bind(table.body),
              calls = [];

        table.body.un = (...args) => {
            calls.push(args[0]);
            return un(...args)
        };

        plugin.destroy();

        expect(calls).toContain('selectionModelChange')
    })
});
