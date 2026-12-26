import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'KeyNavigationUnitTest'}});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import Component       from '../../../../src/component/Base.mjs';
import DomEventManager from '../../../../src/manager/DomEvent.mjs';
import KeyNavigation   from '../../../../src/util/KeyNavigation.mjs';
import '../../../../src/manager/Component.mjs';
// Assigns `Neo.get`, which resolves a binding's string scope
import '../../../../src/manager/Instance.mjs';

test.describe('Neo.util.KeyNavigation', () => {
    let navigation;

    test.beforeEach(() => {
        navigation = Neo.create(KeyNavigation, {keys: []})
    });

    test.afterEach(() => {
        navigation.destroy()
    });

    test('normalizes the space and arrow aliases and preserves other keys', () => {
        const aliases = [
            [' ', 'SPACE'],
            ['ARROWDOWN', 'DOWN'],
            ['ARROWLEFT', 'LEFT'],
            ['ARROWRIGHT', 'RIGHT'],
            ['ARROWUP', 'UP'],
            ['ENTER', 'ENTER']
        ];

        for (const [input, expected] of aliases) {
            expect(navigation.parseUpperCaseKey(input), JSON.stringify(input)).toBe(expected)
        }
    });

    test('registration uses the component scope and adds one keydown listener', () => {
        const listenerCalls = [],
              component     = {id: 'key-navigation-owner', addDomListeners: config => listenerCalls.push(config)};

        navigation.keys = {Enter: 'onEnter', Down: 'onDown'};
        navigation.register(component);

        expect(navigation.keys).toEqual([
            {fn: 'onEnter', key: 'Enter', scope: component.id},
            {fn: 'onDown', key: 'Down', scope: component.id}
        ]);
        expect(listenerCalls).toEqual([{
            keydown: {bubble: false, fn: navigation.onKeyDown, scope: navigation}
        }])
    });

    test('parses an explicit scope and passes an existing listener array through', () => {
        const component = {id: 'key-navigation-default-scope', addDomListeners() {}},
              keys      = [{fn: 'onEscape', key: 'Escape', scope: 'custom-scope'}];

        navigation.register(component);

        expect(navigation.parseKeys({scope: 'custom-scope', Escape: 'onEscape'})).toEqual(keys);
        expect(navigation.parseKeys(keys)).toBe(keys)
    });

    test('dispatches case-insensitive aliases with the original event and scope', () => {
        const shortcuts = [
            ['eNtEr', 'Enter'],
            ['ArrowDown', 'Down'],
            ['ArrowLeft', 'Left'],
            ['ArrowRight', 'Right'],
            ['ArrowUp', 'Up'],
            [' ', 'Space']
        ];
        const calls = [],
              scope = {
                  onEnter(data) {calls.push({data, key: 'Enter', scope: this})}
              },
              events = shortcuts.map(([key]) => ({key}));

        navigation.keys = shortcuts.map(([, key]) => ({
            fn: key === 'Enter' ? 'onEnter' : function (data) {calls.push({data, key, scope: this})},
            key,
            scope
        }));
        const registeredScopes = navigation.keys.map(key => key.scope);

        events.forEach(data => navigation.onKeyDown(data));

        expect(calls.map(({key}) => key)).toEqual(shortcuts.map(([, key]) => key));
        calls.forEach((call, index) => {
            expect(call.data).toBe(events[index]);
            expect(call.scope).toBe(registeredScopes[index])
        })
    });

    test('ignores keydown events without a key and skips missing scope methods', () => {
        const events = [], scope = {};

        navigation.keys = [
            {fn: 'missing', key: 'Enter', scope},
            {fn: data => events.push(data), key: 'Enter', scope}
        ];
        navigation.onKeyDown({});
        expect(events).toEqual([]);

        const event = {key: 'Enter'};

        navigation.onKeyDown(event);
        expect(events).toEqual([event])
    });

    test('removes only the first structurally matching listener', () => {
        const first     = {fn: 'onEnter', key: 'Enter', scope: 'keys'},
              duplicate = {...first},
              remaining = {fn: 'onEscape', key: 'Escape', scope: 'keys'};

        navigation.keys = [first, duplicate, remaining];
        const registeredDuplicate = navigation.keys[1];

        navigation.removeKey({...first});

        expect(navigation.keys).toEqual([duplicate, remaining]);
        expect(navigation.keys[0]).toBe(registeredDuplicate);

        navigation.removeKey({fn: 'onUp', key: 'Up', scope: 'keys'});
        expect(navigation.keys).toEqual([duplicate, remaining])
    });

    test('removes a list of listeners and ignores non-array inputs', () => {
        const enter  = {fn: 'onEnter', key: 'Enter', scope: 'keys'},
              escape = {fn: 'onEscape', key: 'Escape', scope: 'keys'},
              up     = {fn: 'onUp', key: 'Up', scope: 'keys'};

        navigation.keys = [enter, escape, up];
        navigation.removeKeys(escape);
        expect(navigation.keys).toEqual([enter, escape, up]);

        navigation.removeKeys([{...escape}, {...up}]);
        expect(navigation.keys).toEqual([enter])
    });

    test('unregister clears the stored listener and stays a safe no-op on repeat calls (#24778)', () => {
        navigation.unregister();
        expect(navigation.registeredKeydownListener).toBeNull();

        const component = {id: 'key-navigation-mock-owner', addDomListeners() {}};

        navigation.register(component);
        expect(navigation.registeredKeydownListener).toEqual({
            keydown: {bubble: false, fn: navigation.onKeyDown, scope: navigation}
        });

        navigation.unregister();
        expect(navigation.registeredKeydownListener).toBeNull();

        navigation.unregister();
        expect(navigation.registeredKeydownListener).toBeNull()
    });

    test('a real component drops its keydown listener when keys are cleared or replaced (#24778)', () => {
        const component   = Neo.create(Component, {appName: 'KeyNavigationUnitTest', keys: {Enter: 'onEnter'}}),
              oldNav      = component.keys,
              keydownNavs = () => component.domListeners.filter(listener => listener.keydown).map(listener => listener.keydown.scope);

        expect(keydownNavs()).toEqual([oldNav]);

        component.keys = null;

        expect(keydownNavs()).toEqual([]);

        // Replacing the keys must not resurrect the destroyed navigation's listener.
        component.keys = {Escape: 'onEscape'};
        expect(component.keys).toBeTruthy();
        expect(keydownNavs().includes(oldNav)).toBe(false);

        expect(() => component.destroy()).not.toThrow()
    });

    test('a real component handles keys that replace its navigation after construction', () => {
        const calls     = [],
              component = Neo.create(Component, {appName: 'KeyNavigationUnitTest', keys: {Enter: 'onEnter'}}),
              press     = key => DomEventManager.fire({eventName: 'keydown', data: {key, path: [{id: component.id}], target: {id: component.id}}});

        component.onEnter  = () => calls.push('Enter');
        component.onEscape = () => calls.push('Escape');

        press('Enter');
        expect(calls).toEqual(['Enter']);

        component.keys = {Escape: 'onEscape'};
        press('Enter');
        press('Escape');
        expect(calls).toEqual(['Enter', 'Escape']);

        component.destroy()
    });

    test('onKeyDown skips a key whose string scope no longer resolves (#24778)', () => {
        navigation.keys = [{fn: 'onEnter', key: 'Enter', scope: 'missing-scope-id'}];

        expect(() => navigation.onKeyDown({key: 'Enter'})).not.toThrow()
    });

    test('a late keydown on a destroyed instance does not throw (#24778)', () => {
        navigation.keys = [{fn: 'onEnter', key: 'Enter', scope: {onEnter() {}}}];

        navigation.destroy();

        expect(() => navigation.onKeyDown({key: 'Enter'})).not.toThrow()
    })
});
