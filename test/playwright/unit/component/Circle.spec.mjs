/**
 * @file test/playwright/unit/component/Circle.spec.mjs
 * @summary Pins that rotateX / rotateY transitions away from their 0 default and the first
 * real title set after the '' default reach their update hooks.
 *
 * `afterSetRotateX` / `afterSetRotateY` guarded with a truthy `oldValue &&`, while `rotateX_`
 * and `rotateY_` default to `0`; `afterSetTitle` had the same trap for the '' title default.
 * The guards follow `afterSetRotateZ`: `oldValue !== undefined`, still skipping initial
 * construction and a destroying instance.
 */

import {setup} from '../../setup.mjs';

const appName = 'CircleTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        useVdomWorker          : false
    },
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import Circle         from '../../../../src/component/Circle.mjs';

test.describe('component.Circle: transitions from the falsy defaults', () => {
    let circle, rotateCalls, titleCalls;

    test.beforeEach(() => {
        // Circle's construct registers prevent-default targets with the DomEvents manager
        // and fires loadData() through Neo.Xhr — neither has a unit-engine counterpart
        // (same mocks as CircleAsync.spec.mjs). A pending promise keeps loadData at bay.
        Neo.main = Neo.main || {};
        Neo.main.DomEvents = {
            registerPreventDefaultTargets: () => {}
        };
        Neo.Xhr = {
            promiseJson: () => new Promise(() => {})
        };

        circle = Neo.create(Circle, {appName, windowId: 1});
        circle.vnodeInitialized = true;

        rotateCalls = 0;
        titleCalls  = 0;
        circle.rotate      = () => ++rotateCalls;
        circle.updateTitle = () => ++titleCalls;
    });

    test.afterEach(() => {
        !circle.isDestroyed && circle.destroy();
        delete Neo.main;
        delete Neo.Xhr;
    });

    test('rotateX rises from the 0 default', async () => {
        circle.rotateX = 90;

        expect(rotateCalls, 'a 0 -> 90 transition calls rotate()').toBe(1)
    });

    test('rotateX falls back to the 0 default', async () => {
        circle.rotateX = 90;
        circle.rotateX = 0;

        expect(rotateCalls, 'the 90 -> 0 transition calls rotate() too').toBe(2)
    });

    test('rotateY rises from the 0 default', async () => {
        circle.rotateY = 45;

        expect(rotateCalls, 'a 0 -> 45 transition calls rotate()').toBe(1)
    });

    test('initial construction still skips the hooks', async () => {
        const constructed = Neo.create(Circle, {appName, windowId: 1, rotateX: 30, rotateY: 30, title: 'Hi'});
        let   calls       = 0;
        constructed.rotate = () => ++calls;

        constructed.vnodeInitialized = true;

        expect(calls, 'the construct-time afterSet passes oldValue === undefined').toBe(0);

        !constructed.isDestroyed && constructed.destroy()
    });

    test('a destroying instance skips the rotate hooks', async () => {
        circle.isDestroying = true;
        circle.rotateX      = 90;

        expect(rotateCalls, 'no rotate() while isDestroying').toBe(0)
    });

    test('title rises from the empty-string default', async () => {
        circle.title = 'My Title';

        expect(titleCalls, "an '' -> 'My Title' transition calls updateTitle()").toBe(1)
    })
});
