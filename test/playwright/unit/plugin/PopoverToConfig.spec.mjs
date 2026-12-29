import {setup} from '../../setup.mjs';

const appName = 'NeoPluginPopoverToConfigUnitTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import Button         from '../../../../src/button/Base.mjs';
import Component      from '../../../../src/component/Base.mjs';
import Container      from '../../../../src/container/Base.mjs';
import Popover        from '../../../../src/plugin/Popover.mjs';
import '../../../../src/manager/Instance.mjs';

/**
 * @param {Object} owner
 * @returns {Neo.container.Base}
 */
function mount(owner) {
    return Neo.create(Container, {appName, items: [{module: Component, height: 10}, owner]})
}

/**
 * @param {Neo.container.Base} container
 * @returns {Object[]} the popovers among the children
 */
function getPopovers(container) {
    return container.items.filter(item => item.baseCls?.includes('neo-popover'))
}

/**
 * @param {Neo.container.Base} container
 * @returns {Object} the data as it would be saved
 */
function save(container) {
    return JSON.parse(JSON.stringify(container.toConfig()))
}

const button = {
    module : Button,
    text   : 'Click Me',
    plugins: [{
        module: Popover,
        align : 'bc-tc',
        items : [{module: Component, html: 'Details'}]
    }]
};

test.describe('Neo.plugin.Popover#toConfig()', () => {
    test('the owner says its plugin and no style, and its parent says the children somebody wrote', () => {
        const original = mount(button),
              data     = save(original);

        try {
            expect(data.items.length).toBe(2);
            expect(data.items[1]).not.toHaveProperty('style');
            expect(data.items[1].plugins).toEqual([{
                className: 'Neo.plugin.Popover',
                items    : [{html: 'Details'}]
            }])
        } finally {
            original.destroy()
        }
    });

    test('the button of the popover example says its plugin and no style, and its parent says two children', async () => {
        const {default: {prototype: view}} = await import('../../../../examples/popover/MainContainer.mjs'),
              original                     = Neo.create(Container, {appName, items: [view.createExampleComponent()]});

        try {
            const {items} = save(original.items[0]);

            expect(items.length).toBe(2);
            expect(items[1]).not.toHaveProperty('style');
            expect(items[1].plugins.map(plugin => plugin.className)).toEqual(['Neo.plugin.Popover'])
        } finally {
            original.destroy()
        }
    });

    test('built from the data, there is one popover', () => {
        const original = mount(button),
              data     = save(original);

        original.destroy();

        const copy = Neo.create(Container, {...data, appName});

        try {
            expect(getPopovers(copy).length).toBe(1);
            expect(copy.items.length).toBe(3)
        } finally {
            copy.destroy()
        }
    });

    test('a new align and an item added at runtime come back', () => {
        const original = mount(button),
              plugin   = original.items[1].getPlugin('popover');

        plugin.align = 'tc-bc';
        Neo.getComponent(plugin.popoverId).add({module: Component, html: 'More'});

        const data = save(original);

        original.destroy();

        expect(data.items[1].plugins[0]).toEqual({
            className: 'Neo.plugin.Popover',
            align    : 'tc-bc',
            items    : [{html: 'Details'}, {html: 'More'}]
        });

        const copy       = Neo.create(Container, {...data, appName}),
              copyPlugin = copy.items[1].getPlugin('popover'),
              popover    = Neo.getComponent(copyPlugin.popoverId);

        try {
            expect(getPopovers(copy)).toEqual([popover]);
            expect(popover.cls).toContain('tc-bc');
            expect(popover.items.map(item => item.html)).toEqual(['Details', 'More']);

            // The copy works like the original: align moves it, destroy() removes it
            copyPlugin.align = 'tl-tr';
            expect(popover.cls).toContain('tl-tr');
            expect(popover.cls).not.toContain('tc-bc');

            copyPlugin.destroy();
            expect(Neo.getComponent(copyPlugin.popoverId)).toBeFalsy();
            expect(getPopovers(copy).length).toBe(0)
        } finally {
            copy.destroy()
        }
    });

    test('a popover written without items says the content it got at runtime', () => {
        const original = mount({module: Button, text: 'Info', plugins: [{module: Popover}]}),
              plugin   = original.items[1].getPlugin('popover');

        expect(save(original).items[1].plugins).toEqual([{className: 'Neo.plugin.Popover'}]);

        Neo.getComponent(plugin.popoverId).add({module: Component, html: 'Later'});

        try {
            expect(save(original).items[1].plugins[0].items).toEqual([{html: 'Later'}])
        } finally {
            original.destroy()
        }
    });

    test('a plain component as the owner says no anchorName', () => {
        const original = mount({module: Component, html: 'Owner', plugins: [{module: Popover}]}),
              data     = save(original);

        try {
            expect(data.items.length).toBe(2);
            expect(data.items[1].style?.anchorName).toBeUndefined();
            expect(data.items[1].vdom?.style?.anchorName).toBeUndefined()
        } finally {
            original.destroy()
        }
    });
});
