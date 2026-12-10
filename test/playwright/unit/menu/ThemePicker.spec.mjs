import {setup}        from '../../setup.mjs';
import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import Container      from '../../../../src/container/Base.mjs';
import ThemeSwitcher  from '../../../../src/button/ThemeSwitcher.mjs';

const appName = 'Test.Unit.ThemePicker',
      light   = 'neo-theme-neo-light',
      dark    = 'neo-theme-neo-dark',
      classic = 'neo-theme-dark';

setup({
    neoConfig: {themes: [light, dark, classic]},
    appConfig: {name: appName}
});

test.describe('ThemePicker reveal origin', () => {
    let host, switcher, picker, picks;

    test.beforeEach(async () => {
        host     = Neo.create(Container, {appName, theme: light});
        switcher = Neo.create(ThemeSwitcher, {appName, target: host});
        picks    = [];

        await switcher.menuListReady;

        picker               = switcher.menuList;
        switcher.selectTheme = (theme, data) => {picks.push([theme, data])}
    });

    test.afterEach(() => {
        switcher?.destroy();
        host?.destroy()
    });

    test('the theme switcher passes itself as the reveal origin', () => {
        expect(picker.revealOrigin).toBe(switcher.id)
    });

    test('pointer and keyboard picks both reveal from the center of the reveal origin', async () => {
        picker.revealOrigin = {mounted: true, getDomRect: async () => ({left: 10, top: 20, width: 40, height: 20})};

        await picker.choose(dark, {clientX: 300, clientY: 400});
        await picker.choose(classic);

        expect(picks).toEqual([
            [dark,    {clientX: 30, clientY: 30}],
            [classic, {clientX: 30, clientY: 30}]
        ])
    });

    test('an origin without a measurement leaves the fallback to selectTheme()', async () => {
        const origin = Neo.create(Component, {appName});

        try {
            picker.revealOrigin = origin.id;
            await picker.choose(dark, {clientX: 300, clientY: 400});

            expect(picks).toEqual([[dark, null]])
        } finally {
            origin.destroy()
        }
    });

    test('without a reveal origin, a pointer pick reveals from the pointer', async () => {
        picker.revealOrigin = null;

        await picker.choose(dark, {clientX: 300, clientY: 400});
        await picker.choose(classic);

        expect(picks).toEqual([
            [dark,    {clientX: 300, clientY: 400}],
            [classic, undefined]
        ])
    });

    test('an unknown theme id is ignored', async () => {
        await picker.choose('neo-theme-missing', {clientX: 300, clientY: 400});

        expect(picks).toEqual([])
    })
});
