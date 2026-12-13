import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'TabStripIndicatorTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import TabContainer   from '../../../../src/tab/Container.mjs';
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
        const tabs  = createTabs(),
              strip = tabs.getTabStrip();

        try {
            strip.moveActiveIndicator([rect(0, 200), rect(0, 80)], ++strip.activeIndicatorGeneration);
            await new Promise(resolve => setTimeout(resolve, 150));

            strip.moveActiveIndicator([rect(0, 200), rect(100, 80)], ++strip.activeIndicatorGeneration);
            await new Promise(resolve => setTimeout(resolve, 200));

            expect(strip.vdom.cn[0].style.opacity).toBe(1);
            expect(strip.vdom.cn[0].style.left).toBe('100px')
        } finally {
            tabs.destroy()
        }
    });

    test('destroy detaches the listener and settles pending timers', async () => {
        const tabs  = createTabs(),
              strip = tabs.getTabStrip();

        try {
            strip.moveActiveIndicator([rect(0, 200), rect(0, 80)], ++strip.activeIndicatorGeneration);
            strip.destroy();

            const generation = strip.activeIndicatorGeneration;

            tabs.fire('activeIndexChange', {item: null, oldValue: 0, value: null});
            await new Promise(resolve => setTimeout(resolve, 350));

            expect(strip.activeIndicatorGeneration).toBe(generation);
            expect(strip.isDestroyed).toBe(true)
        } finally {
            tabs.destroy()
        }
    })
});
