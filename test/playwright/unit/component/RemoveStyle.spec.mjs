import {setup} from '../../setup.mjs';

const appName = 'ComponentRemoveStyleTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';

/**
 * These arms read `vdom.style`, since that is what the page gets: `style` alone looked right while the page kept
 * the removed value.
 */
test.describe('Neo.component.Base#removeStyle()', () => {
    let component = null,
        updates   = 0;

    /**
     * @summary Builds a component and counts calls to its original `update()` method.
     * @param {Object} config
     * @returns {Neo.component.Base}
     */
    function create(config) {
        const instance = Neo.create(Component, {appName, ...config}),
              update   = instance.update;

        updates = 0;

        instance.update = function() {
            updates++;
            return update.apply(this, arguments)
        };

        return instance
    }

    test.afterEach(() => {
        component?.destroy();
        component = null
    });

    test('a removed style leaves the page, the others stay', () => {
        component = create({style: {color: 'red', margin: '5px'}});

        expect(component.vdom.style.color).toBe('red');

        component.removeStyle('color');

        expect(component.vdom.style).toEqual({color: null, margin: '5px'})
    });

    test('several styles leave with one update', () => {
        component = create({style: {color: 'red', margin: '5px', padding: '1px'}});

        component.removeStyle(['color', 'margin']);

        expect(component.vdom.style).toEqual({color: null, margin: null, padding: '1px'});
        expect(updates).toBe(1)
    });

    test('a style the component does not have, or no longer has, issues no update', () => {
        component = create({style: {color: 'red'}});

        component.removeStyle('width');
        expect(updates).toBe(0);
        expect(component.vdom.style).toEqual({color: 'red'});

        component.removeStyle('color');
        expect(updates).toBe(1);

        component.removeStyle('color');
        expect(updates).toBe(1)
    });

    test('a style written straight into vdom.style survives the removal of another one', () => {
        component = create({style: {color: 'red'}});

        component.vdom.style.opacity = 0.5;
        component.removeStyle('color');

        expect(component.vdom.style).toEqual({color: null, opacity: 0.5})
    });

    test('scrollable: false ends the scrolling, and turning it on again restores it', () => {
        component = create({scrollable: 'y'});

        expect(component.vdom.style.overflowY).toBe('auto');

        component.scrollable = false;
        expect(component.vdom.style.overflowY).toBeNull();

        component.scrollable = 'y';
        expect(component.vdom.style.overflowY).toBe('auto')
    })
});
