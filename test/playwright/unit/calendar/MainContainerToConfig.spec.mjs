import {setup} from '../../setup.mjs';

const appName = 'CalendarToConfigTest';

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
import EventsStore    from '../../../../src/calendar/store/Events.mjs';
import MainContainer  from '../../../../src/calendar/view/MainContainer.mjs';
import StateProvider  from '../../../../src/calendar/view/MainContainerStateProvider.mjs';
import TreeBuilder    from '../../../../src/util/vdom/TreeBuilder.mjs';

/**
 * @summary A state provider as an app writes it: another first hour, and a value of its own.
 */
class TeamStateProvider extends StateProvider {
    static config = {
        className: 'Test.Unit.Calendar.ToConfig.TeamStateProvider',
        data     : {startTime: '07:00', team: 'Engine'}
    }
}

const TeamProvider = Neo.setupClass(TeamStateProvider);

/**
 * @summary An event store of its own.
 */
class TeamEvents extends EventsStore {
    static config = {
        className: 'Test.Unit.Calendar.ToConfig.TeamEvents'
    }
}

const TeamEventsStore = Neo.setupClass(TeamEvents);

/**
 * @summary A calendar which brings its state and its rows along as defaults of the class.
 */
class TeamCalendar extends MainContainer {
    static config = {
        className       : 'Test.Unit.Calendar.ToConfig.TeamCalendar',
        eventStoreConfig: {data: [{id: 1, calendarId: 1, title: 'Standup', startDate: new Date(2026, 6, 22, 9), endDate: new Date(2026, 6, 22, 10)}]},
        modelData       : {startTime: '08:00'}
    }
}

const TeamCalendarClass = Neo.setupClass(TeamCalendar);

const
    calendarRow = {id: 1, active: true, color: 'blue', name: 'Engineering'},
    day         = new Date(2026, 6, 22, 12);

let calendars, originalDomEvents;

/**
 * @summary Creates a calendar, and destroys it after the test.
 * @param {Object} [config]
 * @returns {Neo.calendar.view.MainContainer}
 */
function build(config={}) {
    const calendar = Neo.create({...!config.className && {module: MainContainer}, appName, ...config});

    calendars.push(calendar);

    return calendar
}

/**
 * @summary The calendar of the ticket: one calendar, one event and the hours of a working day.
 * @param {Object} [config]
 * @returns {Neo.calendar.view.MainContainer}
 */
function buildTeamDay(config) {
    return build({
        calendarStoreConfig: {data: [{...calendarRow}]},
        eventStoreConfig   : {data: [{id: 1, calendarId: 1, title: 'Planning', startDate: at(9), endDate: at(10)}]},
        modelData          : {startTime: '08:00', endTime: '19:00'},
        ...config
    })
}

/**
 * @param {Number} hour
 * @param {Number} [offset=0] Days from today
 * @returns {Date}
 */
function at(hour, offset=0) {
    const now = new Date();

    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, hour)
}

/**
 * @summary Saves a calendar as an app does. Nothing may get lost on the way.
 * @param {Neo.calendar.view.MainContainer} calendar
 * @returns {Object}
 */
function save(calendar) {
    const missing = [],
          data    = JSON.parse(JSON.stringify(calendar.toConfig({missing})));

    expect(missing).toEqual([]);

    return data
}

/**
 * @summary What a calendar draws once its active view has loaded, with the generated ids numbered.
 * @param {Neo.calendar.view.MainContainer} calendar
 * @returns {Promise<Object>}
 */
async function getPicture(calendar) {
    const getView = () => calendar[`${calendar.activeView}Component`],
          ids     = [];

    await expect.poll(() => Neo.typeOf(getView())).toBe('NeoInstance');
    await expect.poll(() => Boolean(calendar.getReference('settings-button'))).toBe(true);

    // A view draws its events once it is in the DOM
    getView()._mounted = true;
    getView().updateEvents(true);

    return JSON.parse(JSON.stringify(TreeBuilder.getVdomTree(calendar.vdom)).replace(/neo-[a-z][a-z-]*-\d+/g, id => {
        !ids.includes(id) && ids.push(id);
        return `#${ids.indexOf(id)}`
    }))
}

test.describe('Neo.calendar.view.MainContainer from its data', () => {
    test.beforeEach(() => {
        calendars         = [];
        originalDomEvents = Neo.main.DomEvents
    });

    test.afterEach(async () => {
        // The settings button arrives after a delay
        await new Promise(resolve => setTimeout(resolve, 25));
        calendars.forEach(calendar => calendar.destroy());
        Neo.main.DomEvents = originalDomEvents
    });

    test('an untouched calendar says what its author set, and the one built from that looks the same', async () => {
        const original = buildTeamDay({sideBarWidth: 240, weekComponentConfig: {timeAxisPosition: 'end'}}),
              picture  = await getPicture(original),
              data     = save(original);

        expect(data).toEqual({
            className          : 'Neo.calendar.view.MainContainer',
            calendarStoreConfig: {className: 'Neo.calendar.store.Calendars', data: [calendarRow]},
            eventStoreConfig   : {
                className: 'Neo.calendar.store.Events',
                data     : [{id: 1, calendarId: 1, title: 'Planning', startDate: at(9).toISOString(), endDate: at(10).toISOString()}]
            },
            modelData          : {endTime: '19:00', startTime: '08:00'},
            sideBarWidth       : 240,
            weekComponentConfig: {timeAxisPosition: 'end'}
        });

        expect(JSON.stringify(picture)).toContain('Planning');
        expect(await getPicture(build(data))).toEqual(picture)
    });

    test('a calendar without any data says its class alone', () => {
        expect(save(build())).toEqual({className: 'Neo.calendar.view.MainContainer'})
    });

    test('what somebody changed is there again, and saving it once more gives the same data', async () => {
        const original = buildTeamDay(),
              events   = original.stateProvider.getStore('events');

        events.get(1).set({startDate: at(14, 1), endDate: at(15, 1)});
        events.add({id: 2, calendarId: 1, title: 'Retro', startDate: at(16), endDate: at(17)});
        original.setState({events: {enableDrag: false}, weekStartDay: 1});
        original.activeView      = 'month';
        original.sideBarExpanded = false;

        const data   = save(original),
              copy   = build(data),
              copied = copy.stateProvider.getStore('events');

        // The view has a config of its own, and of the nested values only the changed one is news
        expect(data.modelData).toEqual({endTime: '19:00', events: {enableDrag: false}, startTime: '08:00', weekStartDay: 1});
        expect(data).toMatchObject({activeView: 'month', sideBarExpanded: false});

        expect(copied.getCount()).toBe(2);
        expect(copied.get(1).startDate).toEqual(at(14, 1));
        expect(copied.get(1).endDate).toEqual(at(15, 1));
        expect(copied.get(2).title).toBe('Retro');
        expect(copy.activeView).toBe('month');
        expect(copy.data.activeView).toBe('month');
        expect(copy.data.events.enableDrag).toBe(false);
        expect(copy.data.events.enableEdit).toBe(true);
        expect(copy.data.weekStartDay).toBe(1);
        expect(copy.items[1].items[0].vdom.removeDom).toBe(true);

        expect(save(copy)).toEqual(data)
    });

    test('a calendar says its day only after somebody left the one it started with', () => {
        const calendar = buildTeamDay(),
              nextWeek = DateUtil.convertToyyyymmdd(at(12, 7));

        expect(save(calendar).modelData).not.toHaveProperty('currentDate');

        calendar.onNextIntervalButtonClick();

        const data = save(calendar);

        expect(data.modelData.currentDate).toBe(nextWeek);
        expect(DateUtil.convertToyyyymmdd(build(data).data.currentDate)).toBe(nextWeek);

        // A date picker gives the same day at another time
        calendar.setState('currentDate', DateUtil.toLocalNoon(StateProvider.config.data.currentDate));
        expect(save(calendar).modelData).not.toHaveProperty('currentDate')
    });

    test('modelData takes the day as text and as a date', () => {
        [day, '2026-07-22'].forEach(currentDate => {
            const calendar = build({modelData: {currentDate}});

            expect(calendar.data.currentDate).toEqual(day);
            expect(calendar.dateSelector.value).toBe('2026-07-22');
            expect(save(calendar).modelData).toEqual({currentDate: '2026-07-22'})
        })
    });

    test('a calendar with a state provider of its own says it, with the state inside', () => {
        const calendar = build({modelData: {endTime: '19:00'}, stateProvider: {module: TeamProvider}}),
              provider = {className: TeamProvider.config.className};

        expect(save(calendar)).toEqual({
            className    : 'Neo.calendar.view.MainContainer',
            stateProvider: {...provider, data: {endTime: '19:00'}}
        });

        calendar.setState({currentDate: day, endTime: '24:00', team: 'Portal'});

        const data = save(calendar),
              copy = build(data);

        expect(data.stateProvider).toEqual({...provider, data: {currentDate: '2026-07-22', team: 'Portal'}});
        expect(copy.stateProvider).toBeInstanceOf(TeamProvider);
        expect({...copy.data}).toMatchObject({currentDate: day, endTime: '24:00', startTime: '07:00', team: 'Portal'});
        expect(save(copy)).toEqual(data)
    });

    test('a store class and changed colors come back', () => {
        const calendar = build({eventStoreConfig: {module: TeamEventsStore}});

        expect(save(calendar).eventStoreConfig).toEqual({className: TeamEventsStore.config.className});
        expect(save(calendar)).not.toHaveProperty('colorStoreConfig');

        calendar.stateProvider.getStore('colors').get(1).name = 'crimson';

        const copy = build(save(calendar));

        expect(copy.stateProvider.getStore('events')).toBeInstanceOf(TeamEventsStore);
        expect(copy.stateProvider.getStore('colors').get(1).name).toBe('crimson');
        expect(copy.stateProvider.getStore('colors').getCount()).toBe(6)
    });

    test('defaults of a calendar class stay with the class, and what somebody took away stays away', () => {
        const className = TeamCalendarClass.config.className,
              calendar  = build({className});

        expect(save(calendar)).toEqual({className});

        calendar.stateProvider.getStore('events').clear();
        calendar.setState('startTime', '00:00');

        const copy = build(save(calendar));

        expect(copy.stateProvider.getStore('events').getCount()).toBe(0);
        expect(copy.data.startTime).toBe('00:00')
    });

    test('baseFontSize works from the start, and the style keeps only what somebody wrote', () => {
        const calendar = build({baseFontSize: 20, style: {color: 'red'}});

        expect(calendar.vdom.style).toMatchObject({color: 'red', fontSize: '20px'});

        calendar.baseFontSize = 14;

        const data = save(calendar),
              copy = build(data);

        expect(data).toEqual({baseFontSize: 14, className: 'Neo.calendar.view.MainContainer', style: {color: 'red'}});
        expect(copy.vdom.style).toMatchObject({color: 'red', fontSize: '14px'});

        // Without a baseFontSize, a font size is the author's own
        expect(save(build({style: {fontSize: '12px'}})).style).toEqual({fontSize: '12px'})
    })
});
