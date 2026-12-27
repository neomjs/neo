import {setup} from '../../setup.mjs';

const appName = 'CalendarYearComponentTest';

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
import CalendarsStore from '../../../../src/calendar/store/Calendars.mjs';
import DateUtil       from '../../../../src/util/Date.mjs';
import EventsStore    from '../../../../src/calendar/store/Events.mjs';
import YearComponent  from '../../../../src/calendar/view/YearComponent.mjs';

/**
 * @summary Unit tests for the week number column of Neo.calendar.view.YearComponent
 */
test.describe('Neo.calendar.view.YearComponent week numbers', () => {
    let component;

    test.beforeEach(() => {
        component = Neo.create(YearComponent, {
            appName,
            calendarStore: Neo.create(CalendarsStore),
            currentDate  : new Date(2026, 10, 15),
            eventStore   : Neo.create(EventsStore)
        })
    });

    test.afterEach(() => {
        component.destroy()
    });

    /**
     * @param {Number} weekStartDay
     * @param {Date} [monthDate]
     * @returns {Number[]} the week number shown on each of the six rows of the month
     */
    const getWeekNumbers = (weekStartDay, monthDate = new Date(2026, 10, 1, 23, 30)) => {
        component.weekStartDay = weekStartDay;

        return component.createMonthContent({cn: []}, monthDate).cn
            .filter(row => row.cls.includes('neo-calendar-week'))
            .map(row => row.cn[0].text)
    };

    test('weekStartDay 0 labels each row with the ISO week of its Monday to Saturday', () => {
        // November 2026 starts on a Sunday: Nov 1 is in ISO week 44, the rows after it in 45 to 49
        expect(getWeekNumbers(0).slice(0, 5)).toEqual([45, 46, 47, 48, 49])
    });

    test('weekStartDay 1 labels each row with its own ISO week', () => {
        // The rows start on Monday Oct 26 (ISO week 44) and on Monday Nov 30 (week 49)
        expect(getWeekNumbers(1)).toEqual([44, 45, 46, 47, 48, 49])
    });

    test('the labels do not depend on the time of day of the date the month is built from', () => {
        [0, 1].forEach(weekStartDay => {
            expect(getWeekNumbers(weekStartDay, new Date(2026, 10, 1, 0, 30)))
                .toEqual(getWeekNumbers(weekStartDay, new Date(2026, 10, 1, 23, 30)))
        })
    })
});

/**
 * @summary Unit tests for the day markers of Neo.calendar.view.YearComponent
 */
test.describe('Neo.calendar.view.YearComponent day markers', () => {
    test('counts an event over midnight and a timed bar once on each day they touch', () => {
        const at        = (day, hour) => new Date(2026, 4, day, hour),
              component = Neo.create(YearComponent, {
                  appName,
                  calendarStore: Neo.create(CalendarsStore, {data: [{active: true, color: 'blue', id: 1, name: 'Work'}]}),
                  currentDate  : new Date(2026, 4, 15),
                  eventStore   : Neo.create(EventsStore, {data: [
                      {calendarId: 1, endDate: at( 5,  2), id: 1, startDate: at( 4, 22), title: 'Night shift'},
                      {calendarId: 1, endDate: at( 9, 15), id: 2, startDate: at( 7, 10), title: 'Conference'},
                      {calendarId: 1, endDate: at(13,  0), id: 3, startDate: at(12, 22), title: 'Until midnight'},
                      {calendarId: 1, endDate: at(18,  0), id: 4, startDate: at(16, 10), title: 'Until midnight, days later'}
                  ]})
              }),
              marked    = component.createMonthContent({cn: []}, new Date(2026, 4, 1)).cn
                  .filter(row => row.cls.includes('neo-calendar-week'))
                  .flatMap(row => row.cn.slice(1))
                  .filter(cell => cell.cls.some(cls => cls.startsWith('neo-events-')))
                  .map(cell => `${cell.id.split('__')[1]} ${cell.cls.at(-1)}`);

        expect(marked).toEqual([
            '2026-05-04 neo-events-low', '2026-05-05 neo-events-low',
            '2026-05-07 neo-events-low', '2026-05-08 neo-events-low', '2026-05-09 neo-events-low',
            '2026-05-12 neo-events-low',
            '2026-05-16 neo-events-low', '2026-05-17 neo-events-low'
        ]);

        component.destroy()
    })
});

/**
 * @summary Unit tests for the keyboard model of Neo.calendar.view.YearComponent: the arrow keys move the grid's one
 * tab stop across the displayed year, and a hidden weekend hands the stop to a weekday.
 */
test.describe('Neo.calendar.view.YearComponent keyboard', () => {
    let component, focused;

    test.beforeEach(() => {
        focused   = [];
        component = Neo.create(YearComponent, {
            appName,
            calendarStore: Neo.create(CalendarsStore),
            currentDate  : new Date(2026, 10, 15),
            eventStore   : Neo.create(EventsStore)
        });

        // The focus is a main-thread call: record the date it would focus instead
        component.focus = id => focused.push(id.split('__')[1])
    });

    test.afterEach(() => {
        component.destroy()
    });

    /**
     * @param {Number} month 1-12
     * @param {Number} day
     * @returns {Object} the event data of a key pressed on the cell of that day in 2026
     */
    const keyOn = (month, day) => ({path: [{cls: ['neo-cell'], id: component.getCellId(2026, month, day)}]});

    test('the arrows step a day or a week, across the month boundaries', () => {
        component.onKeyDownRight(keyOn(1, 31));
        component.onKeyDownLeft (keyOn(2, 1));
        component.onKeyDownDown (keyOn(1, 29));
        component.onKeyDownUp   (keyOn(2, 5));

        expect(focused).toEqual(['2026-02-01', '2026-01-31', '2026-02-05', '2026-01-29']);
        expect(component.tabStopId).toBe(component.getCellId(2026, 1, 29))
    });

    test('a move out of the displayed year stays put', () => {
        component.onKeyDownLeft (keyOn(1, 1));
        component.onKeyDownUp   (keyOn(1, 3));
        component.onKeyDownRight(keyOn(12, 31));
        component.onKeyDownDown (keyOn(12, 28));

        expect(focused).toEqual([]);
        expect(component.tabStopId).toBeNull()
    });

    test('with the weekends hidden, the arrows skip them', () => {
        component.showWeekends = false;

        // January 30, 2026 is a Friday, February 2 the Monday after it
        component.onKeyDownRight(keyOn(1, 30));
        component.onKeyDownLeft (keyOn(2, 2));

        expect(focused).toEqual(['2026-02-02', '2026-01-30'])
    });

    test('a week step from a hidden weekend that still has the focus stays put within the year', () => {
        let isHiddenDay = component.isHiddenDay.bind(component),
            checks      = 0;

        component.showWeekends = false;
        component.isHiddenDay  = date => ++checks && isHiddenDay(date);

        // Saturday, January 3, 2026: its cell keeps the focus until the hidden weekends leave the DOM.
        // Every week step from it is a Saturday again, so the search must end at the year's edge
        component.onKeyDownDown(keyOn(1, 3));
        component.onKeyDownUp  (keyOn(1, 3));

        expect(focused).toEqual([]);
        expect(checks).toBeLessThan(60);

        // A weekday still steps a week
        component.onKeyDownDown(keyOn(1, 5));
        expect(focused).toEqual(['2026-01-12'])
    });

    test('a hidden weekend hands the tab stop to the next weekday, or to the one before it at the end of the year', () => {
        component.showWeekends = false;

        // Saturday, January 31, 2026 gives way to Monday, February 2
        expect(component.setTabStop(new Date(2026, 0, 31), true)).toBe(component.getCellId(2026, 2, 2));
        // Saturday, December 31, 2022 gives way to Friday, December 30: its Monday is in 2023
        expect(component.setTabStop(new Date(2022, 11, 31), true)).toBe(component.getCellId(2022, 12, 30))
    });

    test('the tab stop falls back to the calendar\'s date once the displayed year no longer holds it', () => {
        component.tabStopId = component.getCellId(2026, 3, 10);
        expect(DateUtil.convertToyyyymmdd(component.getTabStopDate())).toBe('2026-03-10');

        component.tabStopId = component.getCellId(2025, 3, 10);
        expect(DateUtil.convertToyyyymmdd(component.getTabStopDate())).toBe('2026-11-15')
    });

    test('only a day of a month is a day: a week number and a neighbouring month\'s day are not', () => {
        let id = component.getCellId(2026, 1, 31);

        expect(DateUtil.convertToyyyymmdd(component.getDayFromPath([{cls: ['neo-cell-content']}, {cls: ['neo-cell'], id}]))).toBe('2026-01-31');
        expect(component.getDayFromPath([{cls: ['neo-cell', 'neo-disabled'], id: component.getCellId(2026, 1, 32)}])).toBeNull();
        expect(component.getDayFromPath([{cls: ['neo-cell', 'neo-weeknumber-cell']}])).toBeNull()
    })
});

/**
 * @summary Unit tests for the showDisabledDays config of Neo.calendar.view.YearComponent: the neighbouring months'
 * days of the rendered grids follow it at runtime.
 */
test.describe('Neo.calendar.view.YearComponent showDisabledDays', () => {
    let component;

    test.afterEach(() => {
        component.destroy()
    });

    const create = config => Neo.create(YearComponent, {
        appName,
        calendarStore: Neo.create(CalendarsStore),
        currentDate  : new Date(2026, 10, 15),
        eventStore   : Neo.create(EventsStore),
        ...config
    });

    /**
     * Mounting draws the months, although the stores are empty
     */
    const render = () => {
        component.mounted = true
    };

    /**
     * Each month holds its name, the day names row and six week rows. A week row starts with its week number cell.
     * @returns {Object[]} the day cells of every rendered month, in grid order
     */
    const getDayCells = () => component.vdom.cn[0].cn[1].cn.flatMap(month =>
        month.cn.slice(2).flatMap(row => row.cn.slice(1))
    );

    /**
     * @param {Boolean} disabled true for the neighbouring months' days, false for the days of the month
     * @returns {Array} the text of those cells
     */
    const getTexts = disabled => getDayCells()
        .filter(cell => cell.cls.includes('neo-disabled') === disabled)
        .map(cell => cell.cn[0].text);

    test('toggling it after the months are rendered clears and restores the neighbouring months\' days', () => {
        component = create();
        render();

        let disabledTexts = getTexts(true),
            monthTexts    = getTexts(false),
            {tabStopId}   = component;

        expect(disabledTexts.length).toBeGreaterThan(0);
        expect(disabledTexts.every(text => text !== '')).toBe(true);
        // January 2026 starts on a Thursday: with weekStartDay 0 its grid opens on Sunday, December 28, 2025
        expect(disabledTexts.slice(0, 4)).toEqual([28, 29, 30, 31]);

        component.showDisabledDays = false;

        expect(getTexts(true).every(text => text === '')).toBe(true);
        expect(getTexts(false)).toEqual(monthTexts);
        expect(component.tabStopId).toBe(tabStopId);

        component.showDisabledDays = true;

        expect(getTexts(true)).toEqual(disabledTexts);
        expect(getTexts(false)).toEqual(monthTexts);
        expect(component.tabStopId).toBe(tabStopId)
    });

    test('a grid built with it off shows the same days as a grid built with it on once it is switched on', () => {
        [0, 1].forEach(weekStartDay => {
            component = create({weekStartDay});
            render();

            let expected = getTexts(true);

            component.destroy();

            component = create({showDisabledDays: false, weekStartDay});
            render();

            expect(getTexts(true).every(text => text === '')).toBe(true);

            component.showDisabledDays = true;

            expect(getTexts(true)).toEqual(expected);

            weekStartDay === 0 && component.destroy()
        })
    });

    test('changing it before the months are rendered does not throw', () => {
        component = create();

        expect(() => {
            component.showDisabledDays = false;
            component.showDisabledDays = true
        }).not.toThrow()
    })
});

/**
 * @summary Unit tests for the year arrows and the wheel of Neo.calendar.view.YearComponent
 */
test('Neo.calendar.view.YearComponent turns the year from February 29 to February 28', () => {
    const
        dates     = [],
        component = Neo.create(YearComponent, {
            appName,
            calendarStore: Neo.create(CalendarsStore),
            currentDate  : new Date(2028, 1, 29),
            eventStore   : Neo.create(EventsStore)
        });

    component.getStateProvider = () => ({setData: ({currentDate}) => dates.push(DateUtil.convertToyyyymmdd(currentDate))});

    component.onNavButtonClick({path: [{cls: ['neo-next-button']}]});
    component.onNavButtonClick({path: [{cls: ['neo-prev-button']}]});
    component.onWheel({deltaX: 0, deltaY:  5});
    component.onWheel({deltaX: 0, deltaY: -5});

    expect(dates).toEqual(['2029-02-28', '2027-02-28', '2029-02-28', '2027-02-28']);

    delete component.getStateProvider;
    component.destroy()
});

/**
 * @summary Unit tests for the selected day marker and the non-animated year change of
 * Neo.calendar.view.YearComponent
 */
test.describe('Neo.calendar.view.YearComponent selected day and year change', () => {
    let component;

    test.afterEach(() => {
        component.destroy()
    });

    const create = config => Neo.create(YearComponent, {
        appName,
        calendarStore: Neo.create(CalendarsStore),
        currentDate  : new Date(2026, 10, 15),
        eventStore   : Neo.create(EventsStore),
        ...config
    });

    /**
     * Mounting draws the months, although the stores are empty
     */
    const render = () => {
        component.mounted = true
    };

    /**
     * @param {Object} monthVdom one month's vdom
     * @returns {Object[]} the day cells of that month, in grid order
     */
    const getMonthCells = monthVdom => monthVdom.cn.slice(2).flatMap(row => row.cn.slice(1));

    /**
     * @returns {Object[]} the day cells of the 12 rendered months, in grid order
     */
    const getDayCells = () => component.vdom.cn[0].cn[1].cn.flatMap(getMonthCells);

    test('marks the currentDate day, not the first of the month, as neo-selected', () => {
        component = create();

        // The month container hands the grid a copy normalized to day 1, the way createMonths() does
        let cells    = getMonthCells(component.createMonthContent({cn: []}, new Date(2026, 10, 1))),
            selected = cells.filter(cell => cell.cls.includes('neo-selected'));

        expect(selected.map(cell => cell.id)).toEqual([component.getCellId(2026, 11, 15)])
    });

    test('marks the currentDate day of the rendered months', () => {
        component = create();
        render();

        let selected = getDayCells().filter(cell => cell.cls.includes('neo-selected'));

        expect(selected.map(cell => cell.id)).toEqual([component.getCellId(2026, 11, 15)])
    });

    test('moves the selected day when currentDate changes within the year', () => {
        component = create();
        render();

        const selectedIds = () => getDayCells()
            .filter(cell => cell.cls.includes('neo-selected'))
            .map(cell => cell.id);

        expect(selectedIds()).toEqual([component.getCellId(2026, 11, 15)]);

        component.currentDate = new Date(2026, 10, 20);

        expect(selectedIds()).toEqual([component.getCellId(2026, 11, 20)]);
        expect(component.tabStopId).toBe(component.getCellId(2026, 11, 20))
    });

    test('moves the selected day across months', () => {
        component = create();
        render();

        component.currentDate = new Date(2026, 11, 10);

        let november15 = component.getVdomChild(component.getCellId(2026, 11, 15)),
            selected   = getDayCells().filter(cell => cell.cls.includes('neo-selected'));

        expect(november15.cls.includes('neo-selected')).toBe(false);
        expect(selected.map(cell => cell.id)).toEqual([component.getCellId(2026, 12, 10)])
    });

    test('keeps one selected day when currentDate is set to the same day', () => {
        component = create();
        render();

        component.currentDate = new Date(2026, 10, 15);

        let selected = getDayCells().filter(cell => cell.cls.includes('neo-selected'));

        expect(selected.map(cell => cell.id)).toEqual([component.getCellId(2026, 11, 15)])
    });

    test('with useAnimations off, changing the year re-renders the header and the 12 month grids in place', () => {
        component = create({useAnimations: false});
        render();

        component.currentDate = new Date(2027, 10, 15);

        expect(component.vdom.cn[0].cn[0].cn[0].text).toBe(2027);
        expect(component.vdom.cn[0].cn[1].cn.length).toBe(12);
        expect(component.getCellId(2027, 11, 15)).toBeTruthy();

        let selected = getDayCells().filter(cell => cell.cls.includes('neo-selected'));

        expect(selected.map(cell => cell.id)).toEqual([component.getCellId(2027, 11, 15)]);
        expect(component.tabStopId).toBe(component.getCellId(2027, 11, 15));

        component.currentDate = new Date(2025, 10, 15);

        expect(component.vdom.cn[0].cn[0].cn[0].text).toBe(2025);
        expect(component.tabStopId).toBe(component.getCellId(2025, 11, 15))
    })
});
