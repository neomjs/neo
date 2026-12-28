import {setup} from '../../setup.mjs';

const appName = 'ListBaseGuardsTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import List           from '../../../../src/list/Base.mjs';
import BufferedList   from '../../../../src/list/Buffered.mjs';
import ChipList       from '../../../../src/list/Chip.mjs';
import ListModel      from '../../../../src/selection/ListModel.mjs';

test.describe('Neo.list.Base guards (#24199)', () => {
    let list;

    test.afterEach(() => {
        list?.destroy();
        list = null
    });

    test('afterSetSelectedIndex clears safely when selectionModel is null', () => {
        list = Neo.create(List, {
            appName,
            selectionModel: null,
            store         : {
                keyProperty: 'id',
                model      : {
                    fields: [
                        {name: 'id',   type: 'String'},
                        {name: 'name', type: 'String'}
                    ]
                },
                data: [
                    {id: '1', name: 'Alpha'},
                    {id: '2', name: 'Beta'}
                ]
            }
        });

        expect(() => {
            list.selectedIndex = 0;
            list.selectedIndex = null
        }).not.toThrow();

        expect(list.selectedIndex).toBeNull();
        expect(list.headerlessSelectedIndex).toBeNull()
    });

    test('afterSetSelectionModel guards null after vnodeInitialized and destroys old model', () => {
        list = Neo.create(List, {
            appName,
            selectionModel: ListModel,
            store         : {
                keyProperty: 'id',
                model      : {
                    fields: [
                        {name: 'id',   type: 'String'},
                        {name: 'name', type: 'String'}
                    ]
                },
                data: [{id: '1', name: 'Alpha'}]
            }
        });

        const oldModel = list.selectionModel;

        list.vnodeInitialized = true;

        expect(() => {
            list.selectionModel = null
        }).not.toThrow();

        expect(oldModel.isDestroyed).toBe(true);

        const detached = [];
        const stubOld  = {un: (event, fn, scope) => detached.push({event, fn, scope})};
        expect(() => {
            list.afterSetSelectionModel(null, stubOld)
        }).not.toThrow();
        expect(detached.length).toBe(1);
        expect(detached[0].event).toBe('selectionChange')
    });

    test('createItemContent highlights numeric displayField and skips null/undefined safely', () => {
        list = Neo.create(List, {
            appName,
            displayField        : 'year',
            highlightFilterValue: true,
            store               : {
                keyProperty: 'id',
                model      : {
                    fields: [
                        {name: 'id',   type: 'String'},
                        {name: 'year', type: 'Integer', nullable: true}
                    ]
                },
                filters: [
                    {property: 'year', operator: 'like', value: '20'}
                ],
                data: [
                    {id: '1', year: 2026},
                    {id: '2', year: null}
                ]
            }
        });

        expect(list.createItemContent({year: 2026}, 0)).toBe('<span class="neo-highlight-search">20</span>26');
        expect(list.createItemContent({year: null}, 1)).toBeNull();
        expect(list.createItemContent({}, 2)).toBeUndefined()
    });

    test('getSelectedIndex handles headers and out-of-bounds indices without throwing', () => {
        list = Neo.create(List, {
            appName,
            store: {
                keyProperty: 'id',
                model      : {
                    fields: [
                        {name: 'id',       type: 'String'},
                        {name: 'name',     type: 'String'},
                        {name: 'isHeader', type: 'Boolean'}
                    ]
                },
                data: [
                    {id: 'h1', name: 'Group A', isHeader: true},
                    {id: '1',  name: 'Alpha',   isHeader: false},
                    {id: 'h2', name: 'Group B', isHeader: true},
                    {id: '2',  name: 'Beta',    isHeader: false}
                ]
            }
        });

        expect(list.getSelectedIndex(0)).toBe(1);
        expect(list.getSelectedIndex(1)).toBe(3);
        expect(list.getSelectedIndex(2)).toBeNull();
        expect(list.getSelectedIndex(10)).toBeNull();
        expect(list.getSelectedIndex(-1)).toBeNull()
    });
});

test.describe('Neo.list.Base initial selectedIndex (#25387)', () => {
    const rows = [
        {id: '1', name: 'Alpha'},
        {id: '2', name: 'Beta'},
        {id: '3', name: 'Gamma'}
    ];

    const headerRows = [
        {id: 'h1', name: 'Group A', isHeader: true},
        {id: '1',  name: 'Alpha'},
        {id: 'h2', name: 'Group B', isHeader: true},
        {id: '2',  name: 'Beta'}
    ];

    let list;

    /**
     * @param {Object} [config]
     * @param {Object[]} [data]
     * @param {Neo.list.Base} [module]
     * @returns {Neo.list.Base}
     */
    const create = (config={}, data=rows, module=List) => list = Neo.create(module, {
        appName,
        displayField  : 'name',
        selectionModel: ListModel,
        store         : {
            keyProperty: 'id',
            model      : {
                fields: [
                    {name: 'checked',  type: 'Boolean'},
                    {name: 'id',       type: 'String'},
                    {name: 'isHeader', type: 'Boolean'},
                    {name: 'name',     type: 'String'}
                ]
            },
            data
        },
        ...config
    });

    /**
     * @returns {Object} the ids the model selects, and the ids of the items that render as selected
     */
    const selected = () => {
        const {selectionModel, store} = list,
              ids                     = store.items.map(record => record.id);

        return {
            model: ids.filter(id => selectionModel.isSelected(selectionModel.getSelectionItemId(store.get(id)))),
            vdom : ids.filter(id => {
                const node = list.getVdomChild(list.getItemId(store.get(id)));
                return node?.cls.includes('neo-selected') && node['aria-selected'] === true
            })
        }
    };

    const both = (...ids) => ({model: ids, vdom: ids});

    test.afterEach(() => {
        list?.destroy();
        list = null
    });

    for (const [name, module] of [['Base', List], ['Chip', ChipList]]) {
        for (const index of [0, 1]) {
            test(`${name} selects row ${index} when declared, as a late assignment does`, () => {
                create({selectedIndex: index}, rows, module);
                expect(selected()).toEqual(both(rows[index].id));
                expect(list.headerlessSelectedIndex).toBe(index);
                list.destroy();

                create({}, rows, module);
                list.selectedIndex = index;
                expect(selected()).toEqual(both(rows[index].id))
            })
        }
    }

    test('selects the row when selectedIndex follows the store key', () => {
        list = Neo.create(List, {appName, displayField: 'name', selectionModel: ListModel, store: {
            keyProperty: 'id', model: {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]}, data: rows
        }, selectedIndex: 1});

        expect(selected()).toEqual(both('2'))
    });

    for (const headerless of [undefined, 1]) {
        test(`waits for the rows of an empty Store, headerlessSelectedIndex ${headerless}`, () => {
            create({selectedIndex: 1, ...(headerless !== undefined && {headerlessSelectedIndex: headerless})}, []);
            expect(list.selectedIndex).toBe(1);
            expect(list.selectionModel.items).toEqual([]);

            let changes = 0;
            list.selectionModel.on('selectionChange', () => {changes++});

            list.store.data = rows;
            expect(selected()).toEqual(both('2'));
            expect(list.headerlessSelectedIndex).toBe(1);
            expect(changes).toBe(1);

            // The request is used up: a rebuild neither selects again nor reports a change
            list.createItems();
            expect(changes).toBe(1);
            list.selectionModel.select(list.store.get('3'));
            list.createItems();
            expect(selected()).toEqual(both('3'))
        })
    }

    test('a clear before the load wins', () => {
        create({selectedIndex: 1}, []);
        list.selectedIndex = null;
        list.store.data    = rows;

        expect(selected()).toEqual(both());
        expect(list.headerlessSelectedIndex).toBeNull()
    });

    test('a newer choice before the load wins', () => {
        create({selectedIndex: 1}, []);
        list.selectedIndex = 2;
        list.store.data    = rows;
        expect(selected()).toEqual(both('3'));
        list.destroy();

        create({selectedIndex: 1}, []);
        list.headerlessSelectedIndex = 0;
        list.store.data              = rows;
        expect(selected()).toEqual(both('1'));
        expect(list.selectedIndex).toBe(0)
    });

    for (const [name, module] of [['Base', List], ['Buffered', BufferedList]]) {
        for (const useHeaders of [false, true]) {
            test(`${name} lets a newer headerless choice replace a waiting index, useHeaders ${useHeaders}`, () => {
                create({itemHeight: 20, selectedIndex: 2, useHeaders}, [], module);

                let changes = 0;
                list.selectionModel.on('selectionChange', () => {changes++});

                list.headerlessSelectedIndex = 0;
                list.store.data              = useHeaders ? headerRows : rows;

                expect(selected().model).toEqual(['1']);
                expect(list.selectedIndex).toBe(useHeaders ? 1 : 0);
                expect(changes).toBe(1);

                list.createItems();
                expect(selected().model).toEqual(['1']);
                expect(changes).toBe(1)
            })
        }
    }

    test('a selection in the model wins over an index that has no row yet', () => {
        create({selectedIndex: 2}, rows.slice(0, 2));
        list.selectionModel.select(list.store.get('1'));
        list.store.add(rows[2]);

        expect(selected()).toEqual(both('1'))
    });

    test('keeps the offsets of headers', () => {
        create({selectedIndex: 3, useHeaders: true}, headerRows);
        expect(selected()).toEqual(both('2'));
        expect(list.headerlessSelectedIndex).toBe(1);
        list.destroy();

        create({headerlessSelectedIndex: 1, useHeaders: true}, headerRows);
        expect(selected()).toEqual(both('2'));
        expect(list.selectedIndex).toBe(3);
        list.destroy();

        // A header row is no choice: the item below it is selected, once
        create({selectedIndex: 0, useHeaders: true}, headerRows);
        expect(selected()).toEqual(both('1'));
        expect(list.selectedIndex).toBe(1);

        list.headerlessSelectedIndex = null;
        expect(selected()).toEqual(both())
    });

    test('a disabled selection takes no index', () => {
        create({disableSelection: true, selectedIndex: 1});
        expect(selected()).toEqual(both());

        list.disableSelection = false;
        list.createItems();
        expect(selected()).toEqual(both())
    });

    test('a null model falls back to the default one, and a model set while waiting takes the index', () => {
        create({selectedIndex: 1, selectionModel: null});
        expect(selected()).toEqual(both('2'));
        list.destroy();

        create({selectedIndex: 1}, []);
        list.selectionModel = ListModel;
        list.store.data     = rows;
        expect(selected()).toEqual(both('2'))
    });

    test('checks the record of the declared index, as a late assignment does', () => {
        const checked = () => list.store.items.filter(record => record.checked).map(record => record.id),
              data    = () => rows.map((row, index) => ({...row, checked: index === 0}));

        create({checkedField: 'checked', useCheckBoxes: true}, data());
        list.selectedIndex = 1;
        const late = {checked: checked(), ...selected()};
        list.destroy();

        create({checkedField: 'checked', selectedIndex: 1, useCheckBoxes: true}, data());
        expect({checked: checked(), ...selected()}).toEqual(late);
        expect(late.checked).toEqual(['2'])
    });

    test('Buffered selects an index whose row arrives later', () => {
        create({itemHeight: 20, selectedIndex: 1}, [], BufferedList);
        list.store.data = rows;

        expect(list.selectionModel.isSelected(list.selectionModel.getSelectionItemId(list.store.getAt(1)))).toBe(true)
    });
});
