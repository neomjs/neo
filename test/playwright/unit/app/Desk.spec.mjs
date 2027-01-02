/**
 * @file test/playwright/unit/app/Desk.spec.mjs
 * @summary Pins the public contract of `Neo.app.Desk`: the `roles` config merge, the `getPopupUrl()` hook,
 * the `windows` collection `mutate` event, the coalesced `change` event, and the no-timer rule for a desk
 * that never opens a second window.
 */

import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'DeskUnitTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Desk           from '../../../../src/app/Desk.mjs';
import {isDescriptor} from '../../../../src/core/ConfigSymbols.mjs';
import WindowManager  from '../../../../src/manager/Window.mjs';

/**
 * A desk that adds one role without repeating the default `window` role.
 * @class Neo.test.app.CustomDesk
 * @extends Neo.app.Desk
 */
class CustomDesk extends Desk {
    static config = {
        /**
         * @member {String} className='Neo.test.app.CustomDesk'
         * @protected
         */
        className: 'Neo.test.app.CustomDesk',
        /**
         * Roles merged over the inherited defaults.
         * @member {Object} roles={[isDescriptor]: true, merge: 'deep', value: {stage: {hasCanvas: true, height: 240, slot: 2, width: 300}}}
         */
        roles: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                stage: {hasCanvas: true, height: 240, slot: 2, width: 300}
            }
        }
    }
}

Neo.setupClass(CustomDesk);

/**
 * @summary A desk with one polling subclass, so the base can detect an overridden `pollTelemetry()`.
 * @class Neo.test.app.PollingDesk
 * @extends Neo.app.Desk
 */
class PollingDesk extends Desk {
    static config = {
        /**
         * @member {String} className='Neo.test.app.PollingDesk'
         * @protected
         */
        className: 'Neo.test.app.PollingDesk',
        /**
         * @member {Number} telemetryIntervalMs=125
         * @protected
         */
        telemetryIntervalMs: 125
    }

    /**
     * @summary Counts poll ticks.
     */
    pollTelemetry() {
        this.pollTicks = (this.pollTicks || 0) + 1
    }
}

Neo.setupClass(PollingDesk);

/**
 * @summary Creates a renderer stub that records the calls the desk makes.
 * @returns {Object}
 */
function createRenderer() {
    const calls = [];

    return {
        calls,
        clearGraph  : data => calls.push(['clearGraph', data]),
        setDeskState: data => calls.push(['setDeskState', data]),
        setTheme    : data => calls.push(['setTheme', data])
    };
}

test.describe('Neo.app.Desk — public surface', () => {
    let desks;

    test.beforeEach(() => {
        desks = []
    });

    test.afterEach(() => {
        for (const desk of desks) {
            desk.isDestroyed || desk.destroy()
        }
        desks = []
    });

    /**
     * @param {Function} Cls
     * @param {Object} [config={}]
     * @returns {Object}
     */
    function createDesk(Cls, config = {}) {
        const desk = Neo.create(Cls, config);
        desks.push(desk);
        return desk
    }

    test('a subclass adds a role without repeating the inherited ones', () => {
        const desk = createDesk(CustomDesk);

        expect(desk.roles.window).toBeDefined();
        expect(desk.roles.window).toMatchObject({hasCanvas: true, height: 360, slot: 1, width: 360});
        expect(desk.roles.stage).toEqual({hasCanvas: true, height: 240, slot: 2, width: 300});
        expect(desk.getRoleSpec('stage')).toEqual({hasCanvas: true, height: 240, slot: 2, width: 300});
        expect(desk.getPopupSize('stage')).toEqual({height: 240, width: 300})
    });

    test('getPopupUrl() builds the default address and subclasses can replace it', async () => {
        const desk = createDesk(Desk);

        expect(desk.getPopupUrl({ownerId: 'win-1', role: 'window', theme: 'neo-theme-neo-dark'}))
            .toBe('./index.html?desk=window&owner=win-1&theme=neo-theme-neo-dark');
        expect(desk.getPopupUrl({ownerId: 'win-1', role: 'window', theme: 'light'}))
            .toBe('./index.html?desk=window&owner=win-1&theme=neo-theme-neo-light');

        const opened   = [],
              prevOpen = Neo.Main.windowOpen,
              prevData = Neo.Main.getWindowData;

        try {
            Neo.Main.getWindowData = async () => ({outerHeight: 400, outerWidth: 500, screenLeft: 60, screenTop: 120});
            Neo.Main.windowOpen    = async data => { opened.push(data); return true };

            await desk.open({role: 'custom', theme: 'neo-theme-neo-dark', windowId: 'win-1'});

            expect(opened).toHaveLength(1);
            expect(opened[0].url).toBe('./index.html?desk=custom&owner=win-1&theme=neo-theme-neo-dark')
        } finally {
            Neo.Main.windowOpen    = prevOpen;
            Neo.Main.getWindowData = prevData
        }
    });

    test('the windows collection mutate event reports who came and who went', async () => {
        const desk      = createDesk(Desk),
              mutations = [];

        desk.windows.on('mutate', ({addedItems, removedItems}) => {
            mutations.push({
                added  : (addedItems   || []).map(item => item.windowId),
                removed: (removedItems || []).map(item => item.windowId)
            })
        });

        await desk.registerWindow({canvas: null, role: 'window', windowId: 'w-1'});
        await desk.registerWindow({canvas: null, role: 'window', windowId: 'w-2'});

        expect(mutations).toEqual([
            {added: ['w-1'], removed: []},
            {added: ['w-2'], removed: []}
        ]);
        expect(desk.windows.count).toBe(2);
        expect(desk.windows.get('w-2')?.windowId).toBe('w-2');

        desk.unregisterWindow('w-1');

        expect(mutations.at(-1)).toEqual({added: [], removed: ['w-1']});
        expect(desk.windows.count).toBe(1)
    });

    test('change fires once per task when several rectangles update together', async () => {
        const desk   = createDesk(Desk),
              events = [];

        WindowManager.add({id: 'desk-change-1', innerRect: {height: 360, width: 360, x: 10, y: 10}});
        WindowManager.add({id: 'desk-change-2', innerRect: {height: 360, width: 360, x: 500, y: 10}});

        try {
            const renderer = createRenderer();

            await desk.registerWindow({canvas: {id: 'c-1', renderer}, canvasRect: {height: 300, left: 0, top: 60, width: 360}, isPrimary: true, role: 'window', windowId: 'desk-change-1'});
            await desk.registerWindow({canvas: {id: 'c-2', renderer}, canvasRect: {height: 300, left: 0, top: 60, width: 360}, role: 'window', windowId: 'desk-change-2'});

            desk.on('change', data => events.push(data.worldRect));

            desk.updateCanvasRect({canvasRect: {height: 300, left: 0, top: 60, width: 360}, dpr: 2, windowId: 'desk-change-1'});
            desk.nudgeVirtualOffset({dx: 10, dy: 0, windowId: 'desk-change-2'});
            WindowManager.get('desk-change-1').innerRect = {height: 360, width: 360, x: 20, y: 10};
            WindowManager.fire('positionchange', {windowId: 'desk-change-1'});

            expect(events).toEqual([]);

            await Promise.resolve();

            expect(events).toHaveLength(1)
        } finally {
            WindowManager.unregister('desk-change-1');
            WindowManager.unregister('desk-change-2')
        }
    });

    test('a desk with a positive telemetry interval polls with one window and stops when its carrier leaves', async () => {
        const base     = createDesk(Desk),
              polling  = createDesk(PollingDesk),
              renderer = createRenderer();

        WindowManager.add({id: 'desk-timer-1', innerRect: {height: 360, width: 360, x: 10, y: 10}});

        try {
            await base.registerWindow({canvas: {id: 'c-base', renderer}, canvasRect: {height: 300, left: 0, top: 60, width: 360}, isPrimary: true, role: 'window', windowId: 'desk-timer-1'});

            expect(base.telemetryTimer).toBeNull();

            await polling.registerWindow({canvas: {id: 'c-poll', renderer}, canvasRect: {height: 300, left: 0, top: 60, width: 360}, isPrimary: true, role: 'window', windowId: 'desk-timer-1'});

            // One window is enough when the app asks for an interval.
            expect(polling.telemetryTimer).not.toBeNull();

            polling.unregisterWindow('desk-timer-1');
            expect(polling.telemetryTimer).toBeNull()
        } finally {
            WindowManager.unregister('desk-timer-1')
        }
    });

    test('sync() alone does not fire change, and a change listener calling sync() terminates', async () => {
        const desk     = createDesk(Desk),
              renderer = createRenderer(),
              events   = [];

        WindowManager.add({id: 'desk-sync-1', innerRect: {height: 360, width: 360, x: 10, y: 10}});

        try {
            await desk.registerWindow({canvas: {id: 'c-sync-1', renderer}, canvasRect: {height: 300, left: 0, top: 60, width: 360}, isPrimary: true, role: 'window', windowId: 'desk-sync-1'});
            await Promise.resolve();

            let rounds = 0;

            desk.on('change', () => {
                events.push(desk.worldRect);
                rounds++;
                desk.sync()
            });

            desk.sync();
            await new Promise(resolve => setTimeout(resolve));

            expect(events).toEqual([]);
            expect(rounds).toBe(0)
        } finally {
            WindowManager.unregister('desk-sync-1')
        }
    });

    test('the base desk computes its own surfaces and worldRect for the class documentation example', async () => {
        const desk     = createDesk(Desk),
              renderer = createRenderer();

        WindowManager.add({id: 'desk-state-1', innerRect: {height: 360, width: 520, x: 10, y: 10}});

        try {
            await desk.registerWindow({canvas: {id: 'c-state-1', renderer}, canvasRect: {height: 300, left: 0, top: 60, width: 520}, isPrimary: true, role: 'window', windowId: 'desk-state-1'});

            const state = desk.buildDeskState();

            expect(state.surfaces).toHaveLength(1);
            expect(state.surfaces[0]).toMatchObject({canvasId: 'c-state-1', windowId: 'desk-state-1'});
            expect(state.worldRect).not.toBeNull();
            expect(desk.worldRect).not.toBeNull();
            expect(desk.worldRect.width).toBeGreaterThan(0)
        } finally {
            WindowManager.unregister('desk-state-1')
        }
    });

    test('an instance can add a role without losing the inherited default role', () => {
        const desk = createDesk(Desk, {roles: {main: {height: 400, slot: 0, width: 520}}});

        expect(desk.roles.window).toEqual({hasCanvas: true, height: 360, slot: 1, width: 360});
        expect(desk.roles.main).toEqual({height: 400, slot: 0, width: 520})
    })
});
