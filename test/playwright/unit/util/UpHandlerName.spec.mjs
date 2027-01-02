/**
 * @file test/playwright/unit/util/UpHandlerName.spec.mjs
 * @summary A handler named `up.x` runs the method above the component, also if the component has an `x()` itself.
 */
import {setup} from '../../setup.mjs';

const appName = 'UpHandlerNameTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Button         from '../../../../src/button/Base.mjs';
import CommandPalette from '../../../../src/dialog/CommandPalette.mjs';
import Container      from '../../../../src/container/Base.mjs';
import TabContainer   from '../../../../src/tab/Container.mjs';
import ValuePicker    from '../../../../src/list/ValuePicker.mjs';
import '../../../../src/manager/Instance.mjs';

/**
 * @class Test.util.UpHandlerPage
 * @extends Neo.container.Base
 */
class Page extends Container {
    static config = {
        className: 'Test.util.UpHandlerPage'
    }

    calls = []

    onClick() {
        this.calls.push('onClick')
    }

    onHeaderAction({action}) {
        this.calls.push(`onHeaderAction:${action}`)
    }

    onSelectionChange({selection}) {
        this.calls.push(`onSelectionChange:${selection}`)
    }

    open() {
        this.calls.push('open')
    }
}

Page = Neo.setupClass(Page);

test.describe("A handler named 'up.x' and a component with its own x()", () => {
    let page, palette;

    const createPage = item => {
        page = Neo.create(Page, {appName, items: [item]});
        return page.items[0]
    };

    test.afterEach(() => {
        palette?.destroy();
        page?.destroy();
        page = palette = null
    });

    test('a click on a button runs onClick() of the page once', () => {
        const button = createPage({module: Button, handler: 'up.onClick', text: 'Save'});

        button.onClick({detail: 0});
        expect(page.calls).toEqual(['onClick'])
    });

    test('headerAction of a tab container reaches the page', () => {
        const tabs = createPage({module: TabContainer, items: [], listeners: {headerAction: 'up.onHeaderAction'}});

        tabs.onHeaderAction({action: 'add'});
        expect(page.calls).toEqual(['onHeaderAction:add'])
    });

    test('selectionChange of a value picker reaches the page', () => {
        const picker = createPage({
            module   : ValuePicker,
            listeners: {selectionChange: 'up.onSelectionChange'},
            store    : {
                keyProperty: 'id',
                model      : {fields: [{name: 'id', type: 'String'}, {name: 'name', type: 'String'}]},
                data       : [{id: 'a', name: 'Alpha'}]
            }
        });

        picker.toggleOption('a');
        expect(page.calls).toEqual(['onSelectionChange:a'])
    });

    test('a command runs open() of its host, with and without up.', () => {
        page    = Neo.create(Page, {appName});
        palette = Neo.create(CommandPalette, {
            appName,
            commands       : [{id: 'plain', name: 'Plain', handler: 'open'}, {id: 'up', name: 'Up', handler: 'up.open'}],
            parentComponent: page
        });

        // close() animates and destroys the palette, which is not part of this test
        palette.close = () => {};

        for (const id of ['plain', 'up']) {
            palette.onAction({record: {id}})
        }

        expect(page.calls).toEqual(['open', 'open'])
    })
});
