/**
 * @file test/playwright/unit/list/FocusToConfig.spec.mjs
 * @summary The focused item belongs to the running list, so the data of a list does not say it.
 */
import {setup} from '../../setup.mjs';

const appName = 'ListFocusToConfigTest';

setup({
    neoConfig: {
        unitTestMode: true
    },
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Buffered       from '../../../../src/list/Buffered.mjs';
import Instance       from '../../../../src/manager/Instance.mjs';
import List           from '../../../../src/list/Base.mjs';
import ListModel      from '../../../../src/selection/ListModel.mjs';
import MenuList       from '../../../../src/menu/List.mjs';
import StateProvider  from '../../../../src/state/Provider.mjs';
import ValuePicker    from '../../../../src/list/ValuePicker.mjs';

const createStore = () => ({
    keyProperty: 'id',
    model      : {
        fields: [
            {name: 'id',    type: 'String'},
            {name: 'label', type: 'String'},
            {name: 'name',  type: 'String'},
            {name: 'text',  type: 'String'}
        ]
    },
    data: [
        {id: 'a', label: 'Alpha', name: 'Alpha', text: 'Alpha'},
        {id: 'b', label: 'Beta',  name: 'Beta',  text: 'Beta'},
        {id: 'c', label: 'Gamma', name: 'Gamma', text: 'Gamma'}
    ]
});

/**
 * @summary Moves to the second item, the way the navigator reports it.
 * @param {Neo.list.Base} list
 */
const navigate = list => list.selectionModel.onListNavigate({activeIndex: 1});

const lists = [
    {name: 'list.Base',        module: List,        move: navigate, config: {selectionModel: ListModel}},
    {name: 'list.Buffered',    module: Buffered,    move: navigate, config: {itemHeight: 20, selectionModel: ListModel}},
    {name: 'list.ValuePicker', module: ValuePicker, move: list => list.onOptionNavigate({activeRecordId: 'b'})},
    {name: 'menu.List',        module: MenuList,    move: navigate}
];

test.describe('The data of a list and its focused item (#25391)', () => {
    let list;

    test.afterEach(() => {
        list?.destroy();
        list = null
    });

    lists.forEach(({name, module, move, config}) => {
        test(`${name}: moving through the items does not reach the data`, () => {
            list = Neo.create(module, {appName, store: createStore(), ...config});

            const data = list.toConfig();

            move(list);

            expect(list.focusIndex).toBe(1);
            expect(list.toConfig()).not.toHaveProperty('focusIndex');
            expect(list.toConfig()).toEqual(data);
            expect(list.focusIndex).toBe(1)
        })
    });

    test('a focusIndex set in code stays on the running list only', () => {
        list = Neo.create(List, {appName, store: createStore()});

        list.focusIndex = 2;

        expect(list.focusIndex).toBe(2);
        expect(list.toConfig()).not.toHaveProperty('focusIndex')
    });

    test('a binding on focusIndex is still in the data', () => {
        list = Neo.create(List, {
            appName,
            bind         : {focusIndex: 'row'},
            stateProvider: {module: StateProvider, data: {row: 1}},
            store        : createStore()
        });

        expect(list.focusIndex).toBe(1);

        const data = list.toConfig();

        expect(data.bind).toEqual({focusIndex: 'row'});
        expect(data).not.toHaveProperty('focusIndex')
    })
});
