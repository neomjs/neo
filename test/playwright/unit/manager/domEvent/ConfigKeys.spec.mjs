import {setup} from '../../../setup.mjs';

const appName = 'DomEventConfigKeysTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../../src/Neo.mjs';
import * as core      from '../../../../../src/core/_export.mjs';
import Component      from '../../../../../src/component/Base.mjs';
import DomEvent       from '../../../../../src/manager/DomEvent.mjs';

/**
 * `domListeners` entries accept listener options as top-level keys next to the event name:
 * `{click: fn, priority: 10}` or `{mousemove: fn, local: true}` (`plugin.Resizable` uses the second).
 * A global event such as `click` only stays unmounted when `local` arrives.
 * `updateDomListeners()` must read `priority` as an option, never as an event name, and must
 * forward a top-level `local` into `register()`.
 */
test.describe('Neo.manager.DomEvent top-level listener options', () => {
    let count = 0,
        component;

    /**
     * @summary The minimum component shape `updateDomListeners()` reads. Unmounted, so no mount timer runs.
     * @returns {Object}
     */
    function stubComponent() {
        const id = `cmp-config-keys-${++count}`;
        return {id, mounted: false, vdom: {id}, windowId: 'win-config-keys'}
    }

    test.beforeEach(() => {
        component = stubComponent()
    });

    test.afterEach(() => {
        delete DomEvent.items[component.id]
    });

    test('a top-level priority registers no "priority" event and orders the handlers', () => {
        const
            low          = () => 'low',
            high         = () => 'high',
            domListeners = [{click: low, priority: 5}, {click: high, priority: 10}];

        expect(() => DomEvent.updateDomListeners(component, domListeners, [])).not.toThrow();

        const items = DomEvent.items[component.id];

        expect(Object.keys(items)).toEqual(['click']);
        expect(items.click.map(listener => listener.fn)).toEqual([high, low]);
        expect(items.click.map(listener => listener.priority)).toEqual([10, 5])
    });

    test('getEventName() and removing a prioritized listener resolve the event name', () => {
        const
            fn       = () => {},
            listener = {click: fn, priority: 10};

        expect(DomEvent.getEventName(listener)).toBe('click');
        expect(DomEvent.getEventName({priority: 10, click: fn})).toBe('click');

        DomEvent.updateDomListeners(component, [listener], []);
        expect(DomEvent.items[component.id].click).toHaveLength(1);

        DomEvent.updateDomListeners(component, [], [listener]);
        expect(DomEvent.items[component.id].click).toHaveLength(0);
        expect(DomEvent.items[component.id].priority).toBeUndefined()
    });

    test('unregister() of a prioritized listener config looks up the real event', () => {
        const
            fn       = () => {},
            listener = {click: fn, priority: 10};

        DomEvent.updateDomListeners(component, [listener], []);

        expect(DomEvent.unregister(listener, component)).toBe(true);
        expect(DomEvent.items[component.id].click).toHaveLength(0)
    });

    test('a top-level local: true is kept for function and string handlers on global events', () => {
        DomEvent.updateDomListeners(component, [
            {click: () => {}, local: true},
            {mousedown: 'onMouseDown', local: true}
        ], []);

        const {click, mousedown} = DomEvent.items[component.id];

        expect(click[0].local).toBe(true);
        expect(click[0].mounted).toBe(false);
        expect(mousedown[0].local).toBe(true);
        expect(mousedown[0].mounted).toBe(false)
    });

    test('a top-level local overrides the nested one', () => {
        const fn = () => {};

        DomEvent.updateDomListeners(component, [
            {click: {fn, local: true}, local: false},
            {mousedown: {fn, local: false}, local: true}
        ], []);

        const {click, mousedown} = DomEvent.items[component.id];

        expect(click[0].local).toBe(false);
        expect(click[0].mounted).toBe(true);
        expect(mousedown[0].local).toBe(true);
        expect(mousedown[0].mounted).toBe(false)
    });

    test('addDomListeners() and removeDomListeners() on a component', () => {
        const
            low  = () => 'low',
            high = () => 'high',
            real = Neo.create(Component, {appName, id: 'cmp-config-keys-real'});

        real.addDomListeners([{click: low, priority: 5}, {click: high, priority: 10}, {mousedown: low, local: true}]);

        let items = DomEvent.items[real.id];

        expect(Object.keys(items).sort()).toEqual(['click', 'mousedown']);
        expect(items.click.map(listener => listener.fn)).toEqual([high, low]);
        expect(items.mousedown[0].local).toBe(true);

        real.removeDomListeners({click: high, priority: 10});

        items = DomEvent.items[real.id];

        expect(items.click.map(listener => listener.fn)).toEqual([low]);
        expect(items.priority).toBeUndefined();

        real.destroy()
    });

    test('nested options and the defaults keep working', () => {
        const fn = () => {};

        DomEvent.updateDomListeners(component, [
            {click: {fn, local: true, priority: 5}},
            {mousedown: fn}
        ], []);

        const {click, mousedown} = DomEvent.items[component.id];

        expect(click[0].local).toBe(true);
        expect(click[0].mounted).toBe(false);
        expect(click[0].priority).toBe(5);
        expect(mousedown[0].local).toBe(false);
        expect(mousedown[0].mounted).toBe(true);
        expect(mousedown[0].priority).toBe(1)
    });
});
