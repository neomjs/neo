import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'TabAddedTabMovesTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import Container      from '../../../../src/container/Base.mjs';
import TabContainer   from '../../../../src/tab/Container.mjs';
import '../../../../src/manager/Instance.mjs';

/** @summary A card which arrives after the start takes its button along when it moves into another container. */
test.describe('Neo.tab.Container: moving the card of an added tab', () => {
    let tabs, target;

    const
        card  = text => ({header: {text}, html: `Card ${text}`, module: Component}),
        texts = container => container.getTabButtons().map(button => button.text),
        /** The buttons and the cards of the tab container, in their order */
        check = names => {
            expect(texts(tabs)).toEqual(names);
            expect(tabs.getCardContainer().items.map(item => item.html)).toEqual(names.map(name => `Card ${name}`))
        };

    test.beforeEach(() => {
        tabs   = Neo.create(TabContainer, {activateInsertedTabs: false, items: [card('A')]});
        target = Neo.create(Container, {})
    });

    test.afterEach(() => {
        tabs.destroy();
        target.destroy()
    });

    test('an added tab and a tab from the start behave the same', () => {
        const cardA = tabs.getCard(0),
              cardB = tabs.add(card('B'));

        tabs.add(card('C'));
        check(['A', 'B', 'C']);

        target.add(cardB);
        check(['A', 'C']);

        target.add(cardA);
        check(['C']);

        expect(target.items).toEqual([cardB, cardA])
    });

    test('a component which exists already', () => {
        const cardB = Neo.create(Component, {header: {text: 'B'}, html: 'Card B'});

        tabs.add(cardB);
        check(['A', 'B']);

        target.add(cardB);
        check(['A'])
    });

    test('several cards added as an array', () => {
        const [cardB, cardC] = tabs.add([card('B'), card('C')]);

        check(['A', 'B', 'C']);

        target.add(cardC);
        check(['A', 'B']);

        target.add(cardB);
        check(['A'])
    });

    test('a card inserted before the active one', () => {
        const cardB = tabs.insert(0, card('B'));

        check(['B', 'A']);
        expect(tabs.activeIndex).toBe(1);

        target.add(cardB);
        check(['A']);
        expect(tabs.activeIndex).toBe(0)
    });

    test('a moved card can come back, with one button', () => {
        const cardB = tabs.add(card('B'));

        target.add(cardB);
        tabs.add(cardB);

        check(['A', 'B']);
        expect(target.items).toEqual([]);

        target.add(cardB);
        check(['A'])
    });

    test('a card moves into another tab container', () => {
        const other = Neo.create(TabContainer, {activateInsertedTabs: false, items: [card('X')]}),
              cardB = tabs.add(card('B'));

        other.add(cardB);

        check(['A']);
        expect(texts(other)).toEqual(['X', 'B']);
        expect(other.getCard(1)).toBe(cardB);

        other.destroy()
    });

    test('the tab next to a moved active tab is active', () => {
        const cardB = tabs.add(card('B'));

        tabs.add(card('C'));
        tabs.activeIndex = 1;

        target.add(cardB);

        check(['A', 'C']);
        expect(tabs.activeIndex).toBe(0);
        expect(tabs.getActiveCard()).toBe(tabs.getCard(0));
        expect(tabs.getTabButtons().map(button => button.pressed)).toEqual([true, false])
    })
});
