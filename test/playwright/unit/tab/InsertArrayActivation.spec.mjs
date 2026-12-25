import {setup} from '../../setup.mjs';

const appName = 'TabInsertArrayActivationTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import TabContainer   from '../../../../src/tab/Container.mjs';
import '../../../../src/manager/Instance.mjs';

/**
 * Fires the real 'mounted' events of one inserted tab's button and card by hand, in the given order
 * across the two inserted tabs, like a browser mount would with either scheduling.
 * @param {Neo.tab.Container} tabs
 * @param {Number} first  Index of the tab whose mount fires first (0 => C, 1 => D).
 */
const mountInOrder = (tabs, first) => {
    const cards   = [tabs.getCard(0), tabs.getCard(1)],
          buttons = [tabs.getTabButtons()[0], tabs.getTabButtons()[1]],
          second  = first === 0 ? 1 : 0;

    for (const index of [first, second]) {
        buttons[index].fire('mounted', buttons[index].id);
        cards[index].fire('mounted', cards[index].id)
    }
};

test.describe('TabContainer#insert array activation', () => {
    let tabs;

    const createTabs = () => tabs = Neo.create(TabContainer, {
        appName,
        activateInsertedTabs: true,
        activeIndex         : 0,
        items               : [
            {header: {text: 'A'}, html: 'Card A', module: Component},
            {header: {text: 'B'}, html: 'Card B', module: Component}
        ]
    });

    test.afterEach(() => {
        tabs?.destroy();
        tabs = null
    });

    for (const first of [0, 1]) {
        test(`insert(0, [C, D]) ends on D when ${first === 0 ? 'C' : 'D'} mounts first`, async () => {
            createTabs();
            await tabs.initVnode();

            expect(tabs.vnode, 'the deferred activation path needs a vnode').toBeTruthy();

            const cardA = tabs.getCard(0),
                  cardB = tabs.getCard(1);

            tabs.insert(0, [
                {header: {text: 'C'}, html: 'Card C', module: Component},
                {header: {text: 'D'}, html: 'Card D', module: Component}
            ]);

            expect(tabs.getTabButtons().map(button => button.text)).toEqual(['C', 'D', 'A', 'B']);

            mountInOrder(tabs, first);

            await expect.poll(() => tabs.getActiveCard()).toBe(tabs.getCard(1));
            expect(tabs.activeIndex).toBe(1);
            expect(tabs.getActiveCard().vdom.html).toBe('Card D');
            expect(cardA.wrapperCls).not.toContain('neo-active-item');
            expect(cardB.wrapperCls).not.toContain('neo-active-item')
        })
    }
});
