import {setup} from '../../setup.mjs';

const appName = 'CalendarHeaderPeriodTestApp';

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
import DateUtil       from '../../../../src/util/Date.mjs';
import deCatalog      from '../../../../src/localization/catalogs/de.mjs';
import MainContainer  from '../../../../src/calendar/view/MainContainer.mjs';

/**
 * @summary Reads the full and short period text values from a MainContainer's bound header period item.
 * @param {Neo.calendar.view.MainContainer} calendar
 * @returns {{full: String|undefined, hidden: Boolean, removeDom: Boolean, short: String|undefined}}
 */
function readPeriod(calendar) {
    const cmp                 = calendar.getReference('header-period'),
          [fullCmp, shortCmp] = cmp.items;

    return {
        full     : fullCmp.text,
        hidden   : cmp.hidden,
        removeDom: Boolean(cmp.vdom.removeDom),
        short    : shortCmp.text
    }
}

test.describe('Neo.calendar.view.MainContainer header period', () => {
    let calendar, originalDomEvents;

    test.beforeEach(() => {
        originalDomEvents = Neo.main.DomEvents
    });

    test.afterEach(async () => {
        await new Promise(resolve => setTimeout(resolve, 25));
        calendar?.destroy();
        calendar = null;
        originalDomEvents === undefined ? delete Neo.main.DomEvents : (Neo.main.DomEvents = originalDomEvents)
    });

    test('formats Day, Week, Month and hides in Year view', async () => {
        calendar = Neo.create({
            module              : MainContainer,
            activeView          : 'day',
            appName,
            calendarStoreConfig : {data: []},
            eventStoreConfig    : {data: []},
            useSettingsContainer: false
        });

        calendar.stateProvider.setData({
            currentDate : new Date(2026, 6, 22),
            locale      : 'en-US',
            showWeekends: true,
            weekStartDay: 0
        });

        expect(readPeriod(calendar)).toEqual({
            full     : 'Wednesday, July 22, 2026',
            hidden   : false,
            removeDom: false,
            short    : 'Jul 22, 2026'
        });

        calendar.activeView = 'week';
        expect(readPeriod(calendar)).toEqual({
            full     : 'Jul 19\u2009–\u200925, 2026',
            hidden   : false,
            removeDom: false,
            short    : 'Jul 19\u2009–\u200925, 2026'
        });

        calendar.stateProvider.setData({currentDate: new Date(2026, 6, 1)});
        expect(readPeriod(calendar).full).toBe('Jun 28\u2009–\u2009Jul 4, 2026');

        calendar.stateProvider.setData({currentDate: new Date(2026, 11, 31)});
        expect(readPeriod(calendar).full).toBe('Dec 27, 2026\u2009–\u2009Jan 2, 2027');

        calendar.stateProvider.setData({
            currentDate : new Date(2026, 6, 22),
            showWeekends: false
        });
        expect(readPeriod(calendar).full).toBe('Jul 20\u2009–\u200924, 2026');

        calendar.activeView = 'month';
        expect(readPeriod(calendar)).toEqual({
            full     : 'July 2026',
            hidden   : false,
            removeDom: false,
            short    : 'Jul 2026'
        });

        calendar.activeView = 'year';
        expect(readPeriod(calendar).hidden).toBe(true);
        expect(readPeriod(calendar).removeDom).toBe(true)
    });

    test('follows interval navigation, Today, year-to-day selection and locale changes', async () => {
        calendar = Neo.create({
            module              : MainContainer,
            activeView          : 'year',
            appName,
            calendarStoreConfig : {data: []},
            eventStoreConfig    : {data: []},
            useSettingsContainer: false
        });

        calendar.stateProvider.setData({
            currentDate: new Date(2026, 6, 22),
            locale     : 'en-US'
        });

        expect(readPeriod(calendar).hidden).toBe(true);
        expect(readPeriod(calendar).removeDom).toBe(true);

        calendar.activeView = 'day';
        expect(readPeriod(calendar).full).toBe('Wednesday, July 22, 2026');
        expect(readPeriod(calendar).removeDom).toBe(false);

        calendar.onNextIntervalButtonClick();
        expect(readPeriod(calendar).full).toBe('Thursday, July 23, 2026');

        calendar.onPreviousIntervalButtonClick();
        expect(readPeriod(calendar).full).toBe('Wednesday, July 22, 2026');

        calendar.stateProvider.setData({locale: 'de-DE'});
        const expectedGerman = DateUtil.formatWall(
            'de-DE',
            {weekday: 'long', month: 'long', day: 'numeric', year: 'numeric'},
            new Date(Date.UTC(2026, 6, 22))
        );
        expect(readPeriod(calendar).full).toBe(expectedGerman);

        calendar.onTodayButtonClick();
        const todayAfterClick = DateUtil.clone(calendar.data.currentDate);

        calendar.onNextIntervalButtonClick();
        calendar.onTodayButtonClick();
        expect(DateUtil.matchDate(calendar.data.currentDate, todayAfterClick)).toBe(true)
    });

    test('the arrows reach the next month and year from a day which that one does not have', () => {
        calendar = Neo.create({
            module              : MainContainer,
            activeView          : 'month',
            appName,
            calendarStoreConfig : {data: []},
            eventStoreConfig    : {data: []},
            useSettingsContainer: false
        });

        const step = (currentDate, method) => {
            calendar.stateProvider.setData({currentDate});
            calendar[method]();

            return DateUtil.convertToyyyymmdd(calendar.data.currentDate)
        };

        expect(step(new Date(2027, 0, 31), 'onNextIntervalButtonClick')).toBe('2027-02-28');
        expect(step(new Date(2027, 2, 31), 'onPreviousIntervalButtonClick')).toBe('2027-02-28');

        calendar.activeView = 'year';
        expect(step(new Date(2028, 1, 29), 'onNextIntervalButtonClick')).toBe('2029-02-28')
    });

    test('the icon buttons have names, in the language of the view', async () => {
        calendar = Neo.create({
            module             : MainContainer,
            appName,
            calendarStoreConfig: {data: []},
            eventStoreConfig   : {data: []},
            localeProvider     : {catalogs: {de: deCatalog}, locale: 'en'}
        });

        const names = () => ['sidebar', 'previous', 'next', 'settings']
            .map(key => calendar.getReference(`${key}-button`)?.vdom['aria-label']);

        // The settings button arrives a moment after the others
        await expect.poll(names).toEqual([
            'Show or hide the sidebar', 'Previous period', 'Next period', 'Show or hide the settings'
        ]);

        calendar.localeProvider.locale = 'de';
        await expect.poll(names).toEqual([
            'Seitenleiste ein- oder ausblenden', 'Vorheriger Zeitraum', 'Nächster Zeitraum', 'Einstellungen ein- oder ausblenden'
        ])
    })

    test('an invalid view name is rejected and a valid subset is kept', () => {
        calendar = Neo.create({
            module              : MainContainer,
            appName,
            calendarStoreConfig : {data: []},
            eventStoreConfig    : {data: []},
            useSettingsContainer: false
        });

        for (const views of [['day', 'invalid'], ['day', undefined]]) {
            calendar.views = views;
            expect(calendar.views).toEqual(['day', 'week', 'month', 'year'])
        }

        calendar.views = ['week', 'month'];
        expect(calendar.views).toEqual(['week', 'month'])
    });

    test('turning the settings container off before it was opened keeps the sidebar and the cards', async () => {
        calendar = Neo.create({
            module             : MainContainer,
            appName,
            calendarStoreConfig: {data: []},
            eventStoreConfig   : {data: []}
        });

        await expect.poll(() => calendar.getReference('settings-button')).toBeTruthy();

        let [sideBar, cards] = calendar.items[1].items;

        expect(calendar.items[1].items).toHaveLength(2);

        calendar.useSettingsContainer = false;

        expect(calendar.items[1].items).toEqual([sideBar, cards]);
        expect(calendar.getReference('settings-button')).toBeFalsy()
    });

    test('turning the settings container off after it was opened removes only the settings parts', async () => {
        Neo.main.DomEvents = {
            ...originalDomEvents,
            registerDisabledInputChars  : Neo.emptyFn,
            unregisterDisabledInputChars: Neo.emptyFn
        };

        calendar = Neo.create({
            module             : MainContainer,
            appName,
            calendarStoreConfig: {data: []},
            eventStoreConfig   : {data: []}
        });

        await expect.poll(() => calendar.getReference('settings-button')).toBeTruthy();

        let [sideBar, cards] = calendar.items[1].items;

        calendar.settingsExpanded = true;
        await expect.poll(() => calendar.items[1].items.length).toBe(3);

        calendar.useSettingsContainer = false;

        expect(calendar.items[1].items).toEqual([sideBar, cards]);
        expect(calendar.getReference('settings-button')).toBeFalsy()
    });

    test('turning the settings container off while it is still loading keeps it out', async () => {
        calendar = Neo.create({
            module             : MainContainer,
            appName,
            calendarStoreConfig: {data: []},
            eventStoreConfig   : {data: []}
        });

        await expect.poll(() => calendar.getReference('settings-button')).toBeTruthy();

        let [sideBar, cards] = calendar.items[1].items;

        calendar.settingsExpanded     = true;
        calendar.useSettingsContainer = false;

        await import('../../../../src/calendar/view/SettingsContainer.mjs');
        await new Promise(resolve => setTimeout(resolve, 60));

        expect(calendar.items[1].items).toEqual([sideBar, cards])
    });

    test('a fast on and off toggle does not bring the settings button back', async () => {
        calendar = Neo.create({
            module              : MainContainer,
            appName,
            calendarStoreConfig : {data: []},
            eventStoreConfig    : {data: []},
            useSettingsContainer: false
        });

        let [sideBar, cards] = calendar.items[1].items;

        calendar.useSettingsContainer = true;
        calendar.useSettingsContainer = false;

        await new Promise(resolve => setTimeout(resolve, 40));

        expect(calendar.items[1].items).toEqual([sideBar, cards]);
        expect(calendar.getReference('settings-button')).toBeFalsy()
    });
});

test.describe('header period week-start wrap', () => {
    test('Sunday with weekStartDay 1 shows the week ending that Sunday', async () => {
        const calendar = Neo.create({
            module              : MainContainer,
            activeView          : 'week',
            appName,
            weekStartDay        : 1,
            calendarStoreConfig : {data: []},
            eventStoreConfig    : {data: []},
            useSettingsContainer: false
        });
        calendar.stateProvider.setData({currentDate: new Date(2026, 11, 27), weekStartDay: 1}); // Sunday
        const {full} = readPeriod(calendar);
        expect(full).toContain('21');
        expect(full).not.toContain('28');
        calendar.stateProvider.setData({showWeekends: false});
        expect(readPeriod(calendar).full).toContain('25');
        calendar.stateProvider.setData({showWeekends: true});
        expect(readPeriod(calendar).full).toContain('27');
        calendar.destroy();
    });
});

test.describe('Neo.calendar.view.MainContainer baseFontSize', () => {
    test('null takes the font size off the page', () => {
        const calendar = Neo.create({
            module              : MainContainer,
            appName,
            calendarStoreConfig : {data: []},
            eventStoreConfig    : {data: []},
            useSettingsContainer: false
        });

        calendar.baseFontSize = 20;
        expect(calendar.vdom.style.fontSize).toBe('20px');

        calendar.baseFontSize = null;
        expect(calendar.vdom.style.fontSize).toBeNull();

        calendar.destroy()
    })
});
