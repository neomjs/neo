import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'TabInsertActiveIndexTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import TabContainer   from '../../../../src/tab/Container.mjs';
import '../../../../src/manager/Instance.mjs';

/** @summary Keeps activeIndex, card layout state, lazy loading, and tab buttons coherent across TabContainer#insert(). */
test.describe('TabContainer#insert activeIndex preservation', () => {
    let tabs;

    const createTabs = (config={}) => tabs = Neo.create(TabContainer, {
        items: [
            {header: {text: 'A'}, html: 'Card A', module: Component},
            {header: {text: 'B'}, html: 'Card B', module: Component}
        ],
        ...config
    });

    test.afterEach(() => {
        tabs?.destroy();
        tabs = null
    });

    for (const silent of [false, true]) {
        test(`shifts activeIndex when inserting at activeIndex with activateInsertedTabs=false (${silent ? 'silent' : 'ordinary'})`, async () => {
            createTabs({activateInsertedTabs: false, activeIndex: 0});
            await Promise.resolve();

            const cardA  = tabs.getCard(0),
                  cardB  = tabs.getCard(1),
                  events = [];

            tabs.on('activeIndexChange', data => events.push(data));

            const cardC = tabs.insert(0, {header: {text: 'C'}, html: 'Card C', module: Component}, silent);
            await Promise.resolve();

            expect(tabs.activeIndex).toBe(1);
            expect(tabs.getCardContainer().layout.activeIndex).toBe(1);
            expect(tabs.getActiveCard()).toBe(cardA);
            expect(tabs.getCardContainer().items).toEqual([cardC, cardA, cardB]);

            expect(cardA.wrapperCls).toContain('neo-active-item');
            expect(cardA.wrapperCls).not.toContain('neo-inactive-item');
            expect(cardC.wrapperCls).toContain('neo-inactive-item');
            expect(cardC.wrapperCls).not.toContain('neo-active-item');
            expect(cardB.wrapperCls).toContain('neo-inactive-item');
            expect(cardB.wrapperCls).not.toContain('neo-active-item');

            const activeCards = tabs.getCardContainer().items.filter(card => card.wrapperCls.includes('neo-active-item'));
            expect(activeCards).toEqual([cardA]);

            expect(tabs.getTabButtons().map(button => button.text)).toEqual(['C', 'A', 'B']);
            expect(tabs.getTabButtons().map(button => button.index)).toEqual([0, 1, 2]);
            expect(tabs.getTabButtons().map(button => button.pressed)).toEqual([false, true, false]);
            expect(tabs.getTabButtons().map(button => button.vdom['aria-selected'])).toEqual([false, true, false]);
            expect(events).toEqual([])
        })
    }

    test('shifts activeIndex when inserting before activeIndex with activateInsertedTabs=false', async () => {
        createTabs({activateInsertedTabs: false, activeIndex: 1});
        await Promise.resolve();

        const cardA  = tabs.getCard(0),
              cardB  = tabs.getCard(1),
              events = [];

        tabs.on('activeIndexChange', data => events.push(data));

        const cardC = tabs.insert(0, {header: {text: 'C'}, html: 'Card C', module: Component});
        await Promise.resolve();

        expect(tabs.activeIndex).toBe(2);
        expect(tabs.getCardContainer().layout.activeIndex).toBe(2);
        expect(tabs.getActiveCard()).toBe(cardB);
        expect(tabs.getCardContainer().items).toEqual([cardC, cardA, cardB]);

        const activeCards = tabs.getCardContainer().items.filter(card => card.wrapperCls.includes('neo-active-item'));
        expect(activeCards).toEqual([cardB]);
        expect(cardC.wrapperCls).toContain('neo-inactive-item');
        expect(tabs.getTabButtons().map(button => button.pressed)).toEqual([false, false, true]);
        expect(events).toEqual([])
    });

    test('does not eagerly load a lazy tab inserted at activeIndex when activateInsertedTabs=false', async () => {
        createTabs({activateInsertedTabs: false, activeIndex: 0});
        await Promise.resolve();

        const cardA   = tabs.getCard(0);
        let   loaders = 0;

        const inserted = tabs.insert(0, {
            header: {text: 'Lazy'},
            module: () => {
                loaders++;
                return import('../../../../src/component/Base.mjs')
            }
        });

        await Promise.resolve();
        await Promise.resolve();

        expect(loaders).toBe(0);
        expect(tabs.activeIndex).toBe(1);
        expect(tabs.getCardContainer().layout.activeIndex).toBe(1);
        expect(tabs.getActiveCard()).toBe(cardA);
        expect(tabs.getCard(0)).toBe(inserted);
        expect(typeof tabs.getCard(0).module).toBe('function');
        expect(cardA.wrapperCls).toContain('neo-active-item');
        expect(tabs.getTabButtons().map(button => button.pressed)).toEqual([false, true, false]);

        tabs.activeIndex = 0;

        await expect.poll(() => tabs.getCard(0) instanceof Neo.component.Base).toBe(true);
        expect(loaders).toBe(1);
        expect(tabs.getActiveCard()).toBe(tabs.getCard(0));
        expect(cardA.wrapperCls).toContain('neo-inactive-item')
    });

    for (const removeInactiveCards of [true, false]) {
        test(`cleanly transitions activeIndex when inserting at activeIndex with activateInsertedTabs=true (pre-mount, removeInactiveCards=${removeInactiveCards})`, async () => {
            createTabs({activateInsertedTabs: true, activeIndex: 0, removeInactiveCards});
            await Promise.resolve();

            const cardA  = tabs.getCard(0),
                  cardB  = tabs.getCard(1),
                  events = [];

            tabs.on('activeIndexChange', ({item, oldValue, value}) => events.push({item, oldValue, value}));

            const cardC = tabs.insert(0, {header: {text: 'C'}, html: 'Card C', module: Component});

            await expect.poll(() => events.length).toBe(1);

            expect(tabs.activeIndex).toBe(0);
            expect(tabs.getCardContainer().layout.activeIndex).toBe(0);
            expect(tabs.getActiveCard()).toBe(cardC);
            expect(cardC.wrapperCls).toContain('neo-active-item');
            expect(cardC.wrapperCls).not.toContain('neo-inactive-item');
            expect(cardC.vdom.removeDom).toBeUndefined();

            expect(cardA.wrapperCls).toContain('neo-inactive-item');
            expect(cardA.wrapperCls).not.toContain('neo-active-item');
            expect(cardA.vdom.removeDom).toBe(removeInactiveCards ? true : undefined);

            expect(cardB.wrapperCls).toContain('neo-inactive-item');
            expect(cardB.wrapperCls).not.toContain('neo-active-item');

            expect(tabs.getTabButtons().map(button => button.pressed)).toEqual([true, false, false]);
            expect(tabs.getTabButtons().map(button => button.vdom['aria-selected'])).toEqual([true, false, false]);
            expect(events).toEqual([{item: cardC, oldValue: 1, value: 0}])
        })
    }

    for (const cardMountsFirst of [false, true]) {
        test(`cleanly transitions activeIndex when mounted container inserts at activeIndex with activateInsertedTabs=true (cardMountsFirst=${cardMountsFirst})`, async () => {
            createTabs({activateInsertedTabs: true, activeIndex: 0, removeInactiveCards: true});
            await Promise.resolve();

            const cardA  = tabs.getCard(0),
                  events = [];

            tabs.vnode    = {id: tabs.id};
            cardA.mounted = true;

            tabs.on('activeIndexChange', ({item, oldValue, value}) => events.push({item, oldValue, value}));

            const cardC = tabs.insert(0, {header: {text: 'C'}, html: 'Card C', module: Component}),
                  tabC  = tabs.getTabButtons()[0];

            // Before the inserted tab and card finish mounting, the shifted previous active card remains active.
            expect(tabs.activeIndex).toBe(1);
            expect(tabs.getCardContainer().layout.activeIndex).toBe(1);
            expect(tabs.getActiveCard()).toBe(cardA);
            expect(cardC.wrapperCls).toContain('neo-inactive-item');
            expect(cardC.vdom.removeDom).toBeUndefined();
            expect(cardA.wrapperCls).toContain('neo-active-item');
            expect(events).toEqual([]);

            if (cardMountsFirst) {
                cardC.mounted = true;
                tabC.mounted  = true
            } else {
                tabC.mounted  = true;
                cardC.mounted = true
            }

            await expect.poll(() => events.length).toBe(1);

            expect(tabs.activeIndex).toBe(0);
            expect(tabs.getCardContainer().layout.activeIndex).toBe(0);
            expect(tabs.getActiveCard()).toBe(cardC);
            expect(cardC.wrapperCls).toContain('neo-active-item');
            expect(cardC.wrapperCls).not.toContain('neo-inactive-item');
            expect(cardC.vdom.removeDom).toBeUndefined();

            expect(cardA.wrapperCls).toContain('neo-inactive-item');
            expect(cardA.wrapperCls).not.toContain('neo-active-item');
            expect(cardA.vdom.removeDom).toBe(true);
            expect(cardA.mounted).toBe(false);

            expect(tabs.getTabButtons().map(button => button.pressed)).toEqual([true, false, false]);
            expect(events).toEqual([{item: cardC, oldValue: 1, value: 0}])
        })
    }

    test('activates a lazy tab inserted at activeIndex on a mounted container with activateInsertedTabs=true', async () => {
        createTabs({activateInsertedTabs: true, activeIndex: 0, removeInactiveCards: true});
        await Promise.resolve();

        const cardA  = tabs.getCard(0),
              events = [];
        let loaders = 0;

        tabs.vnode    = {id: tabs.id};
        cardA.mounted = true;
        tabs.on('activeIndexChange', ({item, oldValue, value}) => events.push({item, oldValue, value}));

        tabs.insert(0, {
            header: {text: 'Lazy'},
            module: () => {
                loaders++;
                return import('../../../../src/component/Base.mjs')
            }
        });

        const lazyTab = tabs.getTabButtons()[0];

        expect(loaders).toBe(0);
        expect(tabs.activeIndex).toBe(1);

        expect(() => {lazyTab.mounted = true}).not.toThrow();

        await expect.poll(() => events.length).toBe(1);

        const loadedCard = tabs.getCard(0);

        expect(loaders).toBe(1);
        expect(loadedCard).toBeInstanceOf(Neo.component.Base);
        expect(tabs.activeIndex).toBe(0);
        expect(tabs.getCardContainer().layout.activeIndex).toBe(0);
        expect(tabs.getActiveCard()).toBe(loadedCard);
        expect(loadedCard.wrapperCls).toContain('neo-active-item');
        expect(cardA.wrapperCls).toContain('neo-inactive-item');
        expect(cardA.vdom.removeDom).toBe(true);
        expect(tabs.getTabButtons().map(button => button.pressed)).toEqual([true, false, false]);
        expect(events).toEqual([{item: loadedCard, oldValue: 1, value: 0}])
    });

    for (const lazy of [false, true]) {
        for (const order of [[0, 1], [1, 0]]) {
            test(`activates the last of several inserted ${lazy ? 'lazy tabs' : 'tabs'}, mounted in the order ${order.map(i => 'CD'[i])}`, async () => {
                createTabs({activateInsertedTabs: true, activeIndex: 0});
                await Promise.resolve();

                tabs.vnode = {id: tabs.id};

                const module   = lazy ? () => import('../../../../src/component/Base.mjs') : Component,
                      inserted = tabs.insert(0, [{header: {text: 'C'}, module}, {header: {text: 'D'}, module}]),
                      buttons  = tabs.getTabButtons();

                order.forEach(index => {
                    buttons[index].mounted = true;

                    if (!lazy) {
                        inserted[index].mounted = true
                    }
                });

                expect(tabs.activeIndex).toBe(1);
                expect(tabs.getActiveCard()).toBe(inserted[1]);
                expect(tabs.getTabButtons().map(button => button.text)).toEqual(['C', 'D', 'A', 'B']);

                if (!lazy) {
                    expect(inserted[0].wrapperCls).not.toContain('neo-active-item')
                }

                await expect.poll(() => buttons.map(button => button.pressed)).toEqual([false, true, false, false])
            })
        }
    }

    test('an existing tab as the last of several stays active when the new one mounts', async () => {
        createTabs({activateInsertedTabs: true, activeIndex: 0});
        await Promise.resolve();

        tabs.vnode = {id: tabs.id};

        const cardB   = tabs.getCard(1),
              [cardC] = tabs.insert(0, [{header: {text: 'C'}, module: Component}, cardB]);

        tabs.getTabButtons()[0].mounted = true;
        cardC.mounted                   = true;

        expect(tabs.getActiveCard()).toBe(cardB)
    });

    test('shifts activeIndex by array length for array insert with activateInsertedTabs=false', async () => {
        createTabs({activateInsertedTabs: false, activeIndex: 0});
        await Promise.resolve();

        const cardA    = tabs.getCard(0),
              cardB    = tabs.getCard(1),
              inserted = tabs.insert(0, [
                  {header: {text: 'C'}, html: 'Card C', module: Component},
                  {header: {text: 'D'}, html: 'Card D', module: Component}
              ]);

        await Promise.resolve();

        expect(inserted).toHaveLength(2);
        expect(tabs.activeIndex).toBe(2);
        expect(tabs.getCardContainer().layout.activeIndex).toBe(2);
        expect(tabs.getActiveCard()).toBe(cardA);
        expect(tabs.getCardContainer().items).toEqual([inserted[0], inserted[1], cardA, cardB]);

        const activeCards = tabs.getCardContainer().items.filter(card => card.wrapperCls.includes('neo-active-item'));
        expect(activeCards).toEqual([cardA]);
        expect(tabs.getTabButtons().map(button => button.text)).toEqual(['C', 'D', 'A', 'B']);
        expect(tabs.getTabButtons().map(button => button.pressed)).toEqual([false, false, true, false])
    });

    test('activates the last inserted card for array insert with activateInsertedTabs=true (pre-mount)', async () => {
        createTabs({activateInsertedTabs: true, activeIndex: 0, removeInactiveCards: true});
        await Promise.resolve();

        const cardA    = tabs.getCard(0),
              cardB    = tabs.getCard(1),
              inserted = tabs.insert(0, [
                  {header: {text: 'C'}, html: 'Card C', module: Component},
                  {header: {text: 'D'}, html: 'Card D', module: Component}
              ]);

        await Promise.resolve();
        await Promise.resolve();

        const activeCard  = tabs.getActiveCard(),
              activeIndex = tabs.activeIndex,
              activeCards = tabs.getCardContainer().items.filter(card => card.wrapperCls.includes('neo-active-item'));

        expect(activeIndex).toBe(1);
        expect(activeCard).toBe(inserted[1]);
        expect(tabs.getCardContainer().items).toEqual([inserted[0], inserted[1], cardA, cardB]);
        expect(tabs.getCardContainer().layout.activeIndex).toBe(1);
        expect(activeCards).toEqual([inserted[1]]);

        tabs.getCardContainer().items.forEach((card, index) => {
            if (index === activeIndex) {
                expect(card.wrapperCls).toContain('neo-active-item');
                expect(card.wrapperCls).not.toContain('neo-inactive-item');
                expect(card.vdom.removeDom).toBeUndefined()
            } else {
                expect(card.wrapperCls).toContain('neo-inactive-item');
                expect(card.wrapperCls).not.toContain('neo-active-item');
                expect(card.vdom.removeDom).toBe(true)
            }
        });

        expect(tabs.getTabButtons().map(button => button.pressed))
            .toEqual(tabs.getCardContainer().items.map((card, index) => index === activeIndex))
    });

    test('keeps activeIndex at 0 and activates/loads when inserting into an empty container', async () => {
        createTabs({activateInsertedTabs: false, activeIndex: 0, items: []});
        await Promise.resolve();

        const cardA = tabs.insert(0, {header: {text: 'A'}, html: 'Card A', module: Component});
        await Promise.resolve();

        expect(tabs.activeIndex).toBe(0);
        expect(tabs.getCardContainer().layout.activeIndex).toBe(0);
        expect(tabs.getActiveCard()).toBe(cardA);
        expect(cardA.wrapperCls).toContain('neo-active-item');
        expect(cardA.wrapperCls).not.toContain('neo-inactive-item');
        expect(tabs.getTabButtons().map(button => button.pressed)).toEqual([true]);

        tabs.destroy();
        createTabs({activateInsertedTabs: false, activeIndex: 0, items: []});
        await Promise.resolve();

        let loaders = 0;

        tabs.insert(0, {
            header: {text: 'Lazy A'},
            module: () => {
                loaders++;
                return import('../../../../src/component/Base.mjs')
            }
        });

        await expect.poll(() => tabs.getCard(0) instanceof Neo.component.Base).toBe(true);
        expect(loaders).toBe(1);
        expect(tabs.activeIndex).toBe(0);
        expect(tabs.getCardContainer().layout.activeIndex).toBe(0);
        expect(tabs.getActiveCard()).toBe(tabs.getCard(0));
        expect(tabs.getCard(0).wrapperCls).toContain('neo-active-item')
    });

    test('keeps activeIndex at 0 for array insert into an empty container with activateInsertedTabs=false', async () => {
        createTabs({activateInsertedTabs: false, activeIndex: 0, items: []});
        await Promise.resolve();

        const inserted = tabs.insert(0, [
            {header: {text: 'A'}, html: 'Card A', module: Component},
            {header: {text: 'B'}, html: 'Card B', module: Component}
        ]);
        await Promise.resolve();

        expect(tabs.activeIndex).toBe(0);
        expect(tabs.getCardContainer().layout.activeIndex).toBe(0);
        expect(tabs.getActiveCard()).toBe(inserted[0]);
        expect(inserted[0].wrapperCls).toContain('neo-active-item');
        expect(inserted[1].wrapperCls).toContain('neo-inactive-item');
        expect(tabs.getTabButtons().map(button => button.pressed)).toEqual([true, false])
    });

    test('preserves activeIndex=null when activateInsertedTabs=false', async () => {
        createTabs({activateInsertedTabs: false, activeIndex: null});
        await Promise.resolve();

        const cardC = tabs.insert(0, {header: {text: 'C'}, html: 'Card C', module: Component});
        await Promise.resolve();

        expect(tabs.activeIndex).toBeNull();
        expect(tabs.getCardContainer().layout.activeIndex).toBeNull();
        expect(tabs.getActiveCard()).toBeNull();
        expect(cardC.wrapperCls).toContain('neo-inactive-item');
        expect(tabs.getTabButtons().map(button => button.pressed)).toEqual([false, false, false]);

        tabs.activateInsertedTabs = true;
        const cardD = tabs.insert(0, {header: {text: 'D'}, html: 'Card D', module: Component});
        await Promise.resolve();

        expect(tabs.activeIndex).toBe(0);
        expect(tabs.getCardContainer().layout.activeIndex).toBe(0);
        expect(tabs.getActiveCard()).toBe(cardD);
        expect(cardD.wrapperCls).toContain('neo-active-item');
        expect(tabs.getTabButtons().map(button => button.pressed)).toEqual([true, false, false, false])
    });

    test('does not shift activeIndex when inserting after activeIndex or re-inserting an existing card', async () => {
        createTabs({activateInsertedTabs: false, activeIndex: 0});
        await Promise.resolve();

        const cardA = tabs.getCard(0),
              cardB = tabs.getCard(1),
              cardC = tabs.insert(2, {header: {text: 'C'}, html: 'Card C', module: Component});

        expect(tabs.activeIndex).toBe(0);
        expect(tabs.getCardContainer().layout.activeIndex).toBe(0);
        expect(tabs.getActiveCard()).toBe(cardA);
        expect(cardC.wrapperCls).toContain('neo-inactive-item');

        const dupByInstance = tabs.insert(0, cardA),
              dupById       = tabs.insert(0, {header: {text: 'Dup B'}, id: cardB.id, module: Component});

        expect(dupByInstance).toBe(cardA);
        expect(dupById).toBe(cardB);
        expect(tabs.getCount()).toBe(3);
        expect(tabs.activeIndex).toBe(0);
        expect(tabs.getCardContainer().layout.activeIndex).toBe(0);
        expect(tabs.getActiveCard()).toBe(cardA);
        expect(tabs.getTabButtons().map(button => button.pressed)).toEqual([true, false, false])
    });

    test('clamps out-of-bounds indices so tabBar, cardContainer, and activeIndex stay aligned', async () => {
        createTabs({activateInsertedTabs: false, activeIndex: 0});
        await Promise.resolve();

        const cardA   = tabs.getCard(0),
              cardNeg = tabs.insert(-1, {header: {text: 'Neg'}, html: 'Neg', module: Component});

        expect(tabs.getCardContainer().items[0]).toBe(cardNeg);
        expect(tabs.getTabButtons()[0].text).toBe('Neg');
        expect(tabs.activeIndex).toBe(1);
        expect(tabs.getCardContainer().layout.activeIndex).toBe(1);
        expect(tabs.getActiveCard()).toBe(cardA);
        expect(cardNeg.wrapperCls).toContain('neo-inactive-item');
        expect(cardA.wrapperCls).toContain('neo-active-item');
        expect(tabs.getTabButtons().map(button => button.pressed)).toEqual([false, true, false]);

        const cardOver = tabs.insert(99, {header: {text: 'Over'}, html: 'Over', module: Component});

        expect(tabs.getCardContainer().items[3]).toBe(cardOver);
        expect(tabs.getTabButtons()[3].text).toBe('Over');
        expect(tabs.activeIndex).toBe(1);
        expect(tabs.getCardContainer().layout.activeIndex).toBe(1);
        expect(tabs.getActiveCard()).toBe(cardA);

        const batchOver = tabs.insert(99, [
            {header: {text: 'Tail1'}, html: 'Tail1', module: Component},
            {header: {text: 'Tail2'}, html: 'Tail2', module: Component}
        ]);

        expect(tabs.getCardContainer().items.slice(-2)).toEqual(batchOver);
        expect(tabs.getTabButtons().slice(-2).map(button => button.text)).toEqual(['Tail1', 'Tail2']);

        tabs.activateInsertedTabs = true;
        const activatedOver = tabs.insert(99, {header: {text: 'ActOver'}, html: 'ActOver', module: Component});
        await Promise.resolve();

        expect(tabs.activeIndex).toBe(6);
        expect(tabs.getCardContainer().layout.activeIndex).toBe(6);
        expect(tabs.getActiveCard()).toBe(activatedOver);
        expect(activatedOver.wrapperCls).toContain('neo-active-item')
    })
});
