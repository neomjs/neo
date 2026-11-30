import {setup} from '../../setup.mjs';

const appName = 'ButtonRepeatTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Button         from '../../../../src/button/Base.mjs';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * @param {Neo.button.Base} button
 * @returns {Object[]} The press listeners the repeat config registered
 */
function pressListeners(button) {
    return button.domListeners.filter(listener => listener['press:start'])
}

test.describe('Neo.button.Base#repeat (#22852)', () => {
    let button, steps;

    test.beforeEach(() => {
        steps  = 0;
        button = Neo.create(Button, {appName, handler: () => steps++, repeat: {interval: 20}, useRippleEffect: false})
    });

    test.afterEach(() => {
        button.isDestroyed || button.destroy()
    });

    test('resolves its shorthand and registers the press family with its hold', () => {
        let plain = Neo.create(Button, {appName, repeat: true});

        expect(plain.repeat).toEqual({interval: 100});
        expect(plain.cls).toContain('neo-repeat');
        expect(pressListeners(plain)).toHaveLength(1);

        plain.repeat = {delay: 300};

        expect(plain.repeat).toEqual({delay: 300, interval: 100});
        expect(pressListeners(plain).map(listener => listener['press:start'].holdMs)).toEqual([300]);

        plain.repeat = false;

        expect(plain.repeat).toBeNull();
        expect(pressListeners(plain)).toHaveLength(0);
        expect(plain.cls).not.toContain('neo-repeat');

        plain.destroy()
    });

    test('a tap runs the handler once, as without repeat (AC-1)', () => {
        button.onClick({});

        expect(steps).toBe(1)
    });

    test('a held press runs on press:start, then once per interval, until it ends (AC-2)', async () => {
        button.onRepeatPressStart({});
        expect(steps).toBe(1);

        await expect.poll(() => steps).toBeGreaterThanOrEqual(4);

        button.onRepeatPressEnd({});

        let held = steps;

        await wait(80);
        expect(steps).toBe(held)
    });

    test('the click that releases the hold adds no step, before or after press:end (AC-3)', async () => {
        button.onRepeatPressStart({});
        button.onRepeatPressEnd({});
        button.onClick({});
        expect(steps).toBe(1);

        // Once the release is over, a click is a tap again
        await wait(450);
        button.onClick({});
        expect(steps).toBe(2);

        // A click that overtakes press:end ends the repeat itself
        button.onRepeatPressStart({});
        button.onClick({});
        button.onRepeatPressEnd({});
        expect(steps).toBe(3);

        await wait(60);
        button.onClick({});
        expect(steps).toBe(4)
    });

    test('a fresh tap right after a cancelled hold is a step at once', () => {
        button.onRepeatPressStart({});
        button.onRepeatPressEnd({type: 'press:cancel'});
        button.onRepeatTap({});
        button.onClick({});

        expect(steps).toBe(2);
        expect(pressListeners(button)[0].tap).toBe(button.onRepeatTap)
    });

    test('a keyboard click is a step during a hold and right after one', () => {
        button.onRepeatPressStart({});
        button.onClick({detail: 0});
        expect(steps).toBe(2);

        button.onRepeatPressEnd({});
        button.onClick({detail: 0});
        expect(steps).toBe(3);

        // The pointer release the window was opened for still adds nothing
        button.onClick({detail: 1});
        expect(steps).toBe(3)
    });

    test('a press cancelled before its hold leaves the next click a step', () => {
        button.onRepeatPressEnd({});
        button.onClick({});

        expect(steps).toBe(1)
    });

    test('disabling or destroying the button ends the repeat (AC-2)', async () => {
        button.onRepeatPressStart({});
        button.disabled = true;

        let held = steps;

        await wait(80);
        expect(steps).toBe(held);

        let other = Neo.create(Button, {appName, handler: () => steps++, repeat: {interval: 20}, useRippleEffect: false});

        other.onRepeatPressStart({});
        other.destroy();
        held = steps;

        await wait(80);
        expect(steps).toBe(held)
    })
});
