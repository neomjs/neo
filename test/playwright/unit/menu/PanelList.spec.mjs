import { setup } from '../../setup.mjs';

const appName = 'MenuPanelListTest';

setup({
    appConfig: {
        name: appName
    }
});

import { test, expect } from '@playwright/test';
import Neo              from '../../../../src/Neo.mjs';
import * as core        from '../../../../src/core/_export.mjs';
import Instance         from '../../../../src/manager/Instance.mjs';
import MenuPanel        from '../../../../src/menu/Panel.mjs';

test.describe('Neo.menu.Panel', () => {

    test('adds its list before its layout exists, and lays the list out once it does', () => {
        // afterSetList() adds the list while the container's layout is still its config object
        const panel = Neo.create(MenuPanel, {
            appName,
            listConfig: {displayField: 'text'},
            listItems : [{text: 'Item 1'}, {text: 'Item 2'}]
        });

        expect(panel.items).toEqual([panel.list]);
        // the default vbox layout with align: 'stretch' flexes its items
        expect(panel.list.wrapperStyle.flex).toBe('1 1 0%');

        panel.destroy()
    });

    test('constructs without an optional listConfig', () => {
        // beforeSetList() passed the null default into Neo.create() and crashed with
        // TypeError: Cannot read properties of null (reading 'id')
        const panel = Neo.create(MenuPanel, {
            appName,
            listItems: [{text: 'Direct'}]
        });

        expect(panel.list.store.getCount()).toBe(1);

        const bare = Neo.create(MenuPanel, {
            appName
        });

        expect(bare.list.store.getCount()).toBe(0);

        panel.destroy();
        bare.destroy()
    });

    test('keeps listConfig.items and listConfig.subMenuGap from the initial config pass', () => {
        // afterSetListItems(null, undefined) / afterSetSubMenuGap(0, undefined) used to wipe both
        const panel = Neo.create(MenuPanel, {
            appName,
            listConfig: {
                items     : [{text: 'Alpha'}, {text: 'Beta'}],
                subMenuGap: 12
            }
        });

        expect(panel.list.store.getCount()).toBe(2);
        expect(panel.list.subMenuGap).toBe(12);

        panel.destroy()
    });

    test('still forwards explicit construction values and runtime mutations', () => {
        const panel = Neo.create(MenuPanel, {
            appName,
            listItems : [{text: 'One'}],
            subMenuGap: 6
        });

        expect(panel.list.store.getCount()).toBe(1);
        expect(panel.list.subMenuGap).toBe(6);

        panel.listItems = [{text: 'Two'}, {text: 'Three'}];
        expect(panel.list.store.getCount()).toBe(2);

        panel.listItems = null;
        expect(panel.list.store.getCount()).toBe(0);

        panel.subMenuGap = 8;
        expect(panel.list.subMenuGap).toBe(8);

        panel.subMenuGap = 0;
        expect(panel.list.subMenuGap).toBe(0);

        panel.destroy()
    });
});
