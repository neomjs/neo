import {setup} from '../../setup.mjs';

const appName = 'MenuToConfigTest';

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
import Button         from '../../../../src/button/Base.mjs';
import Instance       from '../../../../src/manager/Instance.mjs';
import MenuList       from '../../../../src/menu/List.mjs';
import MenuPanel      from '../../../../src/menu/Panel.mjs';
import TreeModel      from '../../../../src/data/TreeModel.mjs';
import TreeStore      from '../../../../src/data/TreeStore.mjs';

/**
 * @summary A tree model with the fields the menu tree example declares.
 */
class MenuTreeModel extends TreeModel {
    static config = {
        className: 'Test.Unit.Menu.MenuToConfig.MenuTreeModel',
        fields   : [
            {name: 'iconCls', type: 'String'},
            {name: 'id',      type: 'String'},
            {name: 'text',    type: 'String'}
        ]
    }
}

const TreeModelClass = Neo.setupClass(MenuTreeModel);

/**
 * @summary A store of a menu tree, as an app writes it.
 */
class MenuTreeStore extends TreeStore {
    static config = {
        className: 'Test.Unit.Menu.MenuToConfig.MenuTreeStore',
        model    : TreeModelClass,
        data     : [
            {id: 'file',      text: 'File',  isLeaf: false},
            {id: 'file-open', text: 'Open',  isLeaf: true, parentId: 'file'},
            {id: 'edit',      text: 'Edit',  isLeaf: false},
            {id: 'edit-copy', text: 'Copy',  isLeaf: true, parentId: 'edit'},
            {id: 'view',      text: 'View',  isLeaf: false},
            {id: 'view-zoom', text: 'Zoom',  isLeaf: true, parentId: 'view'},
            {id: 'about',     text: 'About', isLeaf: true}
        ]
    }
}

const TreeStoreClass = Neo.setupClass(MenuTreeStore);

/**
 * @summary A menu list class of its own.
 */
class CustomMenuList extends MenuList {
    static config = {
        className: 'Test.Unit.Menu.MenuToConfig.CustomMenuList'
    }
}

const CustomList = Neo.setupClass(CustomMenuList);

const panelData = {
    className : 'Neo.menu.Panel',
    listConfig: {displayField: 'text'},
    listItems : [{
        id  : 1,
        text: 'Item 1'
    }, {
        id   : 2,
        text : 'Group 1',
        items: [{id: 6, text: 'Item 1'}, {id: 7, text: 'Item 2'}]
    }, {
        id  : 3,
        text: 'Item 2'
    }, {
        id  : 4,
        text: 'Item 3'
    }]
};

let instances;

/**
 * @summary Creates an instance as an app does with saved data, and destroys it after the test.
 * @param {Object} data
 * @param {Object} [config]
 * @returns {Neo.core.Base}
 */
function build(data, config={}) {
    const instance = Neo.create({...JSON.parse(JSON.stringify(data)), appName, ...config});

    instances.push(instance);

    return instance
}

test.describe('Neo.menu.Panel and Neo.menu.List from their data', () => {
    test.beforeEach(() => {
        instances = []
    });

    test.afterEach(() => {
        instances.forEach(instance => !instance.isDestroyed && instance.destroy())
    });

    test('the panel of the example says its listConfig and listItems, and nothing else', () => {
        const panel = build(panelData);

        expect(panel.toConfig()).toEqual(panelData)
    });

    test('a tree menu built from its data shows the rows of its first level', () => {
        const original = build({className: 'Neo.menu.List', displayField: 'text', store: {className: TreeStoreClass.config.className}}),
              data     = original.toConfig(),
              copy     = build(data);

        expect(data.store.className).toBe(TreeStoreClass.config.className);
        expect(original.store.getCount()).toBe(4);
        expect(copy.store.getCount()).toBe(4);
        expect(copy.store.items.map(item => item.text)).toEqual(['File', 'Edit', 'View', 'About']);
        expect(copy.toConfig()).toEqual(data)
    });

    test('a list says nothing about its submenu, open or cached', () => {
        const root   = build({className: 'Neo.menu.List', items: [{id: 'group', text: 'Group', items: [{id: 'leaf', text: 'Leaf'}]}]}),
              data   = root.toConfig(),
              record = root.store.get('group');

        root.showSubMenu(root.getItemId(root.store.getKey(record)), record);

        expect(root.toConfig()).toEqual(data);
        expect(root.toConfig()).not.toHaveProperty('activeSubMenu');
        expect(root.toConfig()).not.toHaveProperty('subMenuMap');
        expect(root.toConfig()).not.toHaveProperty('menuFocus');

        const child     = root.activeSubMenu,
              childData = child.toConfig();

        expect(childData).not.toHaveProperty('isRoot');
        expect(childData).not.toHaveProperty('parentIndex');
        expect(childData).not.toHaveProperty('parentMenu')
    });

    test('new panel configs reach its list, and a copy keeps them', () => {
        const panel = build(panelData);

        panel.listItems = [{text: 'Two'}, {text: 'Three'}];
        expect(panel.list.store.getCount()).toBe(2);

        panel.subMenuGap = 12;
        expect(panel.list.subMenuGap).toBe(12);

        const data = panel.toConfig();

        expect(data.list).toBeUndefined();
        expect(data.subMenuGap).toBe(12);

        const copy = build(data);

        expect(copy.list.store.getCount()).toBe(2);
        expect(copy.list.subMenuGap).toBe(12);
        expect(copy.toConfig()).toEqual(data)
    });

    test('a change on panel.list and a button added with add() come back', () => {
        const panel = build(panelData);

        panel.list.displayField = 'label';
        panel.add({ntype: 'button', text: 'Save'});

        const data = panel.toConfig();

        expect(data.list).toMatchObject({className: 'Neo.menu.List', displayField: 'label'});
        expect(data.items).toEqual([{className: Button.config.className, text: 'Save'}]);

        const copy = build(data);

        expect(copy.list.displayField).toBe('label');
        expect(copy.items.map(item => item.className)).toEqual([Button.config.className, 'Neo.menu.List']);
        expect(copy.items[0].text).toBe('Save');
        expect(copy.toConfig()).toEqual(data)
    });

    test('a panel whose list is another class says that class', () => {
        const panel = Neo.create(MenuPanel, {appName, list: {module: CustomList}});

        instances.push(panel);

        expect(panel.list).toBeInstanceOf(CustomList);
        expect(panel.toConfig()).toEqual({className: 'Neo.menu.Panel', list: {className: CustomList.config.className}});

        const copy = build(panel.toConfig());

        expect(copy.list).toBeInstanceOf(CustomList)
    })
});
