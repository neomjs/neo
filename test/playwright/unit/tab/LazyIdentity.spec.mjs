import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'TabLazyIdentityTest'}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import Component      from '../../../../src/component/Base.mjs';
import TabContainer   from '../../../../src/tab/Container.mjs';
import HeaderButton   from '../../../../src/tab/header/Button.mjs';

const lazyModule = () => import('../../../../src/component/Base.mjs');

/** @summary Pins identity matching for unloaded lazy tabs that have no explicit id. */
test.describe('TabContainer lazy tabs without explicit ids', () => {
    let tabs;

    test.afterEach(() => tabs?.destroy());

    test('insert keeps a new config without id instead of merging it into an unloaded lazy tab', async () => {
        tabs = Neo.create(TabContainer, {
            items: [
                {header: {module: HeaderButton, text: 'Lazy'}, module: lazyModule},
                {header: {module: HeaderButton, text: 'Eager'}, module: Component}
            ]
        });

        const config   = {header: {module: HeaderButton, text: 'New'}, module: Component},
              inserted = tabs.add(config);

        expect(tabs.getCount()).toBe(3);
        expect(tabs.getTabButtons()[2].text).toBe('New');
        expect(tabs.getCard(2).className).toBe('Neo.component.Base');
        expect(inserted).toBe(tabs.getCard(2))
    });

    test('insert activates the new tab, not the unloaded lazy one, when activateInsertedTabs is set', async () => {
        tabs = Neo.create(TabContainer, {
            activateInsertedTabs: true,
            items               : [
                {header: {module: HeaderButton, text: 'Lazy'}, module: lazyModule}
            ]
        });

        tabs.add({header: {module: HeaderButton, text: 'New'}, module: Component});

        expect(tabs.activeIndex).toBe(1);
        expect(tabs.getTabButtons()[1].text).toBe('New');
        expect(tabs.getCard(1).className).toBe('Neo.component.Base');
        // the lazy tab stays an unloaded config
        expect(typeof tabs.getCard(0).module).toBe('function')
    });

    test('remove matches the unloaded lazy tab by reference, not by undefined id', async () => {
        tabs = Neo.create(TabContainer, {
            items: [
                {header: {module: HeaderButton, text: 'Lazy A'}, module: lazyModule},
                {header: {module: HeaderButton, text: 'Lazy B'}, module: lazyModule}
            ]
        });

        const lazyA = tabs.getCard(0), lazyB = tabs.getCard(1);
        tabs.remove(lazyB);

        expect(tabs.getCount()).toBe(1);
        expect(tabs.getCard(0)).toBe(lazyA)
    });

    test('moveTo keeps activeIndex null without dereferencing an active tab', async () => {
        tabs = Neo.create(TabContainer, {
            activeIndex: null,
            items      : [
                {header: {module: HeaderButton, text: 'One'}, module: Component},
                {header: {module: HeaderButton, text: 'Two'}, module: Component}
            ]
        });

        expect(() => tabs.moveTo(0, 1)).not.toThrow();
        expect(tabs.activeIndex).toBe(null);
        expect(tabs.getTabButtons()[1].text).toBe('One')
    })
});
