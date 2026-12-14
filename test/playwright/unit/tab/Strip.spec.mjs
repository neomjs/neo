import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'TabStripIndicatorTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import TabContainer   from '../../../../src/tab/Container.mjs';
import Strip          from '../../../../src/tab/Strip.mjs';
import '../../../../src/manager/Instance.mjs';

/** @summary Keeps the active tab indicator safe across null values and destroy and rapid switches. */
test.describe('Tab Strip active indicator', () => {
    const rect = (left, width) => ({bottom: 20, height: 20, left, right: left + width, top: 0, width, x: left, y: 0});

    const createTabs = () => Neo.create(TabContainer, {
        activeIndex: 0,
        items      : [0, 1].map(index => ({
            header: {text: `Card ${index}`},
            html  : `Content ${index}`,
            module: Component
        }))
    });

    test('null and out of range values do not throw and cancel pending work', async () => {
        const tabs  = createTabs(),
              strip = tabs.getTabStrip();

        try {
            strip.vnode = {id: strip.id};
            strip.getDomRect = async () => [rect(0, 200), rect(100, 80), rect(0, 80)];

            strip.getActiveTabRectThenMove({oldValue: 0, value: 1});
            strip.getActiveTabRectThenMove({oldValue: 0, value: null});
            strip.getActiveTabRectThenMove({oldValue: 0, value: 99});

            await Promise.resolve();
            await Promise.resolve();

            expect(strip.vdom.cn[0].style?.opacity).toBeUndefined()
        } finally {
            tabs.destroy()
        }
    });

    test('missing rects and stale generations leave the indicator alone', () => {
        const tabs  = createTabs(),
              strip = tabs.getTabStrip();

        try {
            strip.moveActiveIndicator([rect(0, 200), null]);
            strip.moveActiveIndicator(null);
            strip.moveActiveIndicator([rect(0, 200), rect(100, 80)], strip.activeIndicatorGeneration + 1);

            expect(strip.vdom.cn[0].style?.opacity).toBeUndefined()
        } finally {
            tabs.destroy()
        }
    });

    test('a stale fade timer does not hide a newer switch', async () => {
        const tabs   = createTabs(),
              strip  = tabs.getTabStrip(),
              timers = [];

        try {
            strip.timeout = delay => new Promise(resolve => {
                timers.push({delay, resolve})
            });

            strip.moveActiveIndicator([rect(0, 200), rect(0, 80)], ++strip.activeIndicatorGeneration);
            strip.moveActiveIndicator([rect(0, 200), rect(100, 80)], ++strip.activeIndicatorGeneration);

            expect(timers.map(timer => timer.delay)).toEqual([300, 300]);

            timers[0].resolve();
            await Promise.resolve();
            await Promise.resolve();

            expect(strip.vdom.cn[0].style.opacity).toBe(1);
            expect(strip.vdom.cn[0].style.left).toBe('100px');

            timers[1].resolve();
            await Promise.resolve();
            await Promise.resolve();

            expect(strip.vdom.cn[0].style.opacity).toBe(0)
        } finally {
            tabs.destroy()
        }
    });

    test('destroy detaches the listener', () => {
        const original = Strip.prototype.getActiveTabRectThenMove;
        let   calls    = 0,
              tabs;

        Strip.prototype.getActiveTabRectThenMove = function(...args) {
            calls++;
            return original.apply(this, args)
        };

        try {
            tabs = createTabs();

            const strip         = tabs.getTabStrip(),
                  eventMap      = tabs[Object.getOwnPropertySymbols(tabs).find(symbol => symbol.description === 'eventMap')] || {},
                  listenerCount = () => (eventMap.activeIndexChange || []).filter(listener => listener.scope === strip).length;

            tabs.fire('activeIndexChange', {item: null, oldValue: 0, value: 1});

            const callsBeforeDestroy = calls;

            expect(callsBeforeDestroy).toBeGreaterThan(0);
            expect(listenerCount()).toBe(1);

            strip.destroy();

            expect(listenerCount()).toBe(0);

            tabs.fire('activeIndexChange', {item: null, oldValue: 1, value: 0});

            expect(calls).toBe(callsBeforeDestroy);
            expect(strip.isDestroyed).toBe(true)
        } finally {
            Strip.prototype.getActiveTabRectThenMove = original;
            tabs?.destroy()
        }
    })
});
