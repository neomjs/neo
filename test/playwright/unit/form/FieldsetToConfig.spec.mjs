import {setup} from '../../setup.mjs';

const appName = 'FieldsetToConfigTest';

setup({appConfig: {name: appName}});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Button         from '../../../../src/button/Base.mjs';
import Fieldset       from '../../../../src/form/Fieldset.mjs';

/**
 * A saved fieldset says what its author chose. The legend, the click listener and the note about disabled children
 * belong to the running view: the fieldset makes them again.
 */
test.describe('Neo.form.Fieldset#toConfig', () => {
    let fieldsets;

    /**
     * @param {Object} config
     * @returns {Neo.form.Fieldset}
     */
    function createFieldset(config) {
        let fieldset = Neo.create({module: Fieldset, appName, ...config});

        fieldsets.push(fieldset);
        return fieldset
    }

    /**
     * @summary Saves a fieldset as JSON and builds a new one from it.
     * @param {Neo.form.Fieldset} fieldset
     * @returns {Neo.form.Fieldset}
     */
    function reopen(fieldset) {
        return createFieldset({...JSON.parse(JSON.stringify(fieldset.toConfig())), module: Fieldset})
    }

    /**
     * @returns {Object[]} One child that is enabled, and one that somebody disabled
     */
    function getButtons() {
        return [{module: Button, text: 'One'}, {module: Button, disabled: true, text: 'Two'}]
    }

    test.beforeEach(() => {
        fieldsets = []
    });

    test.afterEach(() => {
        fieldsets.forEach(fieldset => fieldset.destroy())
    });

    test('says its title and its children, and nothing the fieldset makes itself', () => {
        let fieldset = createFieldset({items: [{module: Button, text: 'One'}, {module: Button, text: 'Two'}], title: 'Address'});

        expect(fieldset.toConfig()).toEqual({
            className: 'Neo.form.Fieldset',
            items    : [{className: 'Neo.button.Base', text: 'One'}, {className: 'Neo.button.Base', text: 'Two'}],
            title    : 'Address'
        })
    });

    test('a reopened fieldset has one legend, which follows the title and closes on a click', () => {
        let copy = reopen(createFieldset({items: getButtons(), title: 'Address'}));

        expect(copy.items.length).toBe(3);
        expect(copy.items[0]).toBe(copy.legend);

        copy.title = 'Contact';
        expect(copy.legend.text).toBe('Contact');

        copy.domListeners.find(listener => listener.delegate === 'neo-legend').click.call(copy, {});
        expect(copy.collapsed).toBe(true)
    });

    test('saved while closed: only the child that somebody disabled stays disabled', () => {
        let fieldset = createFieldset({items: getButtons(), title: 'Address'}),
            config, copy;

        fieldset.collapsed = true;
        config             = fieldset.toConfig();

        expect(config.collapsed).toBe(true);
        expect(config.items).toEqual([
            {className: 'Neo.button.Base', text: 'One'},
            {className: 'Neo.button.Base', disabled: true, text: 'Two'}
        ]);

        copy = reopen(fieldset);

        expect(copy.collapsed).toBe(true);
        expect(copy.items.slice(1).map(item => item.disabled)).toEqual([true, true]);
        expect(copy.toConfig()).toEqual(config);

        copy.collapsed = false;
        expect(copy.items.slice(1).map(item => item.disabled)).toEqual([false, true])
    });

    test('created closed: says the same', () => {
        let config = createFieldset({collapsed: true, items: getButtons(), title: 'Address'}).toConfig();

        expect(config.items.map(item => item.disabled)).toEqual([undefined, true])
    });

    test('a child added to a closed fieldset says nothing about disabled', () => {
        let fieldset = createFieldset({collapsed: true, items: getButtons(), title: 'Address'});

        fieldset.add({module: Button, text: 'Three'});

        expect(fieldset.toConfig().items[2]).toEqual({className: 'Neo.button.Base', text: 'Three'})
    });

    test('disableItemsOnCollapse: false leaves the children as they are', () => {
        let fieldset = createFieldset({disableItemsOnCollapse: false, items: getButtons(), title: 'Address'}),
            config, copy;

        fieldset.collapsed = true;
        config             = fieldset.toConfig();

        expect(config.disableItemsOnCollapse).toBe(false);
        expect(config.items.map(item => item.disabled)).toEqual([undefined, true]);

        copy = reopen(fieldset);
        expect(copy.items.slice(1).map(item => item.disabled)).toEqual([false, true]);

        copy.collapsed = false;
        expect(copy.items.slice(1).map(item => item.disabled)).toEqual([false, true])
    });

    test('says a legendConfig once', () => {
        let fieldset = createFieldset({items: getButtons(), legendConfig: {cls: ['my-legend']}, title: 'Address'}),
            config   = fieldset.toConfig();

        expect(config.legendConfig).toEqual({cls: ['my-legend']});
        expect(JSON.stringify(config).split('my-legend').length - 1).toBe(1);
        expect(reopen(fieldset).legend.cls).toContain('my-legend')
    })
});
