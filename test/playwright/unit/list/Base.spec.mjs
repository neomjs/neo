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
