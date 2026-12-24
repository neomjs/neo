import {setup} from '../../setup.mjs';

setup({
    neoConfig: {
        unitTestMode: true
    },
    appConfig: {
        name: 'RowModelKeypressClickTest'
    }
});

import {test, expect}   from '@playwright/test';
import Neo              from '../../../../src/Neo.mjs';
import * as core        from '../../../../src/core/_export.mjs';
import ComponentManager from '../../../../src/manager/Component.mjs';
import Observable       from '../../../../src/core/Observable.mjs';
import GridRowModel     from '../../../../src/selection/grid/RowModel.mjs';
import TableRowModel    from '../../../../src/selection/table/RowModel.mjs';

class MockTableView extends Neo.core.Base {
    static observable = true;

    static config = {
        className          : 'Test.Unit.Selection.RowModelKeypress.MockTableView',
        selectedRecordField: 'selected'
    }

    deselected   = [];
    recordsById  = {};
    silentSelect = true;

    getRecord(id) {
        return this.recordsById[id] || null
    }

    getVdomChild() {
        return {}
    }

    /**
     * The shared model calls this hook without a record first, then the row model with one.
     * @param {Object} [record]
     */
    onDeselect(record) {
        record && this.deselected.push(record)
    }
}
MockTableView = Neo.setupClass(MockTableView);

class MockGridView extends Neo.core.Base {
    static observable = true;

    static config = {
        className          : 'Test.Unit.Selection.RowModelKeypress.MockGridView',
        selectedRecordField: 'selected'
    }

    getRecordId(record) {
        return record.id
    }
}
MockGridView = Neo.setupClass(MockGridView);

test.describe('RowModel onRowClick modifier-key and unmodified click dispatch', () => {
    test('Neo.selection.table.RowModel defaults modifierClickEvents to false and fires modifier events when enabled', () => {
        const record = {id: 'rec-1', name: 'Row 1'},
              view   = Neo.create(MockTableView),
              model  = Neo.create(TableRowModel),
              fired  = [];

        ComponentManager.register(view);
        view.recordsById['row-1'] = record;
        model.view = view;

        ['altSelect', 'ctrlSelect', 'metaSelect', 'shiftSelect', 'select', 'deselect'].forEach(eventName => {
            view.on(eventName, payload => fired.push({eventName, payload}))
        });

        expect(model.modifierClickEvents).toBe(false);

        // Default off: a ctrl-click still toggles selection and fires 'select'
        model.onRowClick({data: {currentTarget: 'row-1', ctrlKey: true}, record});
        expect(model.isSelected('row-1')).toBe(true);
        expect(fired).toHaveLength(1);
        expect(fired[0].eventName).toBe('select');
        model.onRowClick({data: {currentTarget: 'row-1', ctrlKey: true}, record});
        expect(model.isSelected('row-1')).toBe(false);
        view.deselected.length = 0;
        fired.length           = 0;

        model.modifierClickEvents = true;

        const modifiers = [
            ['altKey',   'altSelect'],
            ['ctrlKey',  'ctrlSelect'],
            ['metaKey',  'metaSelect'],
            ['shiftKey', 'shiftSelect']
        ];

        for (const [keyProp, expectedEvent] of modifiers) {
            const domData = {currentTarget: 'row-1', [keyProp]: true};

            model.onRowClick({data: domData, record});

            expect(fired).toHaveLength(1);
            expect(fired[0].eventName).toBe(expectedEvent);
            expect(fired[0].payload.data).toBe(domData);
            expect(fired[0].payload.record).toBe(record);
            expect(model.isSelected('row-1')).toBe(false);

            fired.length = 0
        }

        // Chord precedence: altKey > ctrlKey > metaKey > shiftKey
        model.onRowClick({data: {currentTarget: 'row-1', ctrlKey: true, shiftKey: true}, record});
        expect(fired).toHaveLength(1);
        expect(fired[0].eventName).toBe('ctrlSelect');
        expect(model.isSelected('row-1')).toBe(false);
        fired.length = 0;

        // Unmodified click selects and fires one select with the record and the selection
        model.onRowClick({data: {currentTarget: 'row-1'}});
        expect(model.isSelected('row-1')).toBe(true);
        expect(fired).toHaveLength(1);
        expect(fired[0].eventName).toBe('select');
        expect(fired[0].payload.record).toBe(record);
        expect(fired[0].payload.records).toEqual([record]);
        expect(fired[0].payload.selection).toEqual(['row-1']);

        fired.length = 0;

        // Second unmodified click deselects, invokes view.onDeselect, and fires 'deselect' with {record}
        model.onRowClick({data: {currentTarget: 'row-1'}});
        expect(model.isSelected('row-1')).toBe(false);
        expect(view.deselected).toEqual([record]);
        expect(fired).toHaveLength(1);
        expect(fired[0].eventName).toBe('deselect');
        expect(fired[0].payload.record).toBe(record);

        ComponentManager.unregister(view);
        view.destroy()
    });

    test('Neo.selection.table.RowModel arrow key fires one select with the record', () => {
        const records = [{id: 'rec-1'}, {id: 'rec-2'}],
              view    = Neo.create(MockTableView),
              model   = Neo.create(TableRowModel),
              fired   = [];

        ComponentManager.register(view);
        view.recordsById['row-rec-1'] = records[0];
        view.recordsById['row-rec-2'] = records[1];
        view.store = {
            get     : id => records.find(record => record.id === id),
            getAt   : index => records[index],
            getCount: () => records.length,
            indexOf : record => records.indexOf(record)
        };
        view.getRecordByRowId = id => view.getRecord(id);
        view.getRowId         = record => 'row-' + record.id;
        model.view            = view;

        view.on('select', payload => fired.push({...payload, selection: [...payload.selection]}));

        // Without a selection the model starts at the first row, so the first step lands on the second one
        model.onNavKeyRow(1);

        expect(fired).toHaveLength(1);
        expect(fired[0].record).toBe(records[1]);
        expect(fired[0].records).toEqual([records[1]]);
        expect(fired[0].selection).toEqual(['row-rec-2']);

        model.onNavKeyRow(1);

        expect(fired).toHaveLength(2);
        expect(fired[1].record).toBe(records[0]);
        expect(fired[1].records).toEqual([records[0]]);
        expect(fired[1].selection).toEqual(['row-rec-1']);

        ComponentManager.unregister(view);
        view.destroy()
    });

    test('Neo.selection.grid.RowModel defaults modifierClickEvents to false and fires modifier events when enabled', () => {
        const record = {id: 'rec-grid-1', name: 'Grid Row 1'},
              view   = Neo.create(MockGridView),
              model  = Neo.create(GridRowModel),
              fired  = [];

        let selectionChangeCount = 0;

        ComponentManager.register(view);
        model.view = view;
        model.toggleRowSelection = recordId => {
            const idx = model.selectedRows.indexOf(recordId);
            if (idx > -1) {
                model.selectedRows.splice(idx, 1)
            } else {
                model.selectedRows.push(recordId)
            }
        };
        model.fireRowSelectionChange = () => {
            selectionChangeCount++
        };

        ['altSelect', 'ctrlSelect', 'metaSelect', 'shiftSelect', 'select', 'deselect'].forEach(eventName => {
            view.on(eventName, payload => fired.push({eventName, payload}))
        });

        expect(model.modifierClickEvents).toBe(false);

        // Default off: a ctrl-click still toggles row selection
        model.onRowClick({data: {path: [], ctrlKey: true}, record});
        expect(model.isSelectedRow('rec-grid-1')).toBe(true);
        expect(selectionChangeCount).toBe(1);
        expect(fired).toHaveLength(1);
        expect(fired[0].eventName).toBe('select');
        model.onRowClick({data: {path: [], ctrlKey: true}, record});
        expect(model.isSelectedRow('rec-grid-1')).toBe(false);
        selectionChangeCount = 0;
        fired.length         = 0;

        model.modifierClickEvents = true;

        const modifiers = [
            ['altKey',   'altSelect'],
            ['ctrlKey',  'ctrlSelect'],
            ['metaKey',  'metaSelect'],
            ['shiftKey', 'shiftSelect']
        ];

        for (const [keyProp, expectedEvent] of modifiers) {
            const domData = {path: [{cls: ['neo-grid-row'], id: 'grid__row__0'}], [keyProp]: true};

            model.onRowClick({data: domData, record});

            expect(fired).toHaveLength(1);
            expect(fired[0].eventName).toBe(expectedEvent);
            expect(fired[0].payload.data).toBe(domData);
            expect(fired[0].payload.record).toBe(record);
            expect(model.isSelectedRow('rec-grid-1')).toBe(false);
            expect(selectionChangeCount).toBe(0);

            fired.length = 0
        }

        // Chord precedence: altKey > ctrlKey > metaKey > shiftKey
        model.onRowClick({data: {path: [], ctrlKey: true, shiftKey: true}, record});
        expect(fired).toHaveLength(1);
        expect(fired[0].eventName).toBe('ctrlSelect');
        expect(model.isSelectedRow('rec-grid-1')).toBe(false);
        expect(selectionChangeCount).toBe(0);
        fired.length = 0;

        // Unmodified click selects row, fires 'select' with {record}, and notifies selectionChange
        model.onRowClick({data: {path: []}, record});
        expect(model.isSelectedRow('rec-grid-1')).toBe(true);
        expect(selectionChangeCount).toBe(1);
        expect(fired).toHaveLength(1);
        expect(fired[0].eventName).toBe('select');
        expect(fired[0].payload.record).toBe(record);

        fired.length = 0;

        // Second unmodified click deselects row and fires 'deselect' with {record}
        model.onRowClick({data: {path: []}, record});
        expect(model.isSelectedRow('rec-grid-1')).toBe(false);
        expect(selectionChangeCount).toBe(2);
        expect(fired).toHaveLength(1);
        expect(fired[0].eventName).toBe('deselect');
        expect(fired[0].payload.record).toBe(record);

        ComponentManager.unregister(view);
        view.destroy()
    });
});
