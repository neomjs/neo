import {setup} from '../../setup.mjs';

const appName = 'CalendarsListTestApp';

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

import {test, expect}             from '@playwright/test';
import Neo                        from '../../../../src/Neo.mjs';
import * as core                  from '../../../../src/core/_export.mjs';
import CalendarsList              from '../../../../src/calendar/view/calendars/List.mjs';
import MainContainerStateProvider from '../../../../src/calendar/view/MainContainerStateProvider.mjs';

/**
 * @summary Reads the names of all calendars, a star behind the marked one, and the id in the shared state.
 * @param {Neo.calendar.view.calendars.List} list
 * @returns {{activeCalendarId: Number|null, names: String[]}}
 */
function read(list) {
    return {
        activeCalendarId: list.getState('activeCalendarId'),

        names: list.getVdomRoot().cn.map((item, index) =>
            list.store.getAt(index).name + (item.cls.includes('neo-selected') ? '*' : ''))
    }
}

test.describe('Neo.calendar.view.calendars.List selection', () => {
    let list;

    test.beforeEach(() => {
        list = Neo.create({
            module       : CalendarsList,
            appName,
            stateProvider: {module: MainContainerStateProvider}
        });

        list.store.data = [
            {active: true, color: 'orange', id: 1, name: 'Jonas'},
            {active: true, color: 'green',  id: 2, name: 'Leo'},
            {active: true, color: 'pink',   id: 3, name: 'Maya'}
        ];

        list.selectionModel.select(list.getItemId(2));
        expect(read(list)).toEqual({activeCalendarId: 2, names: ['Jonas', 'Leo*', 'Maya']})
    });

    test.afterEach(async () => {
        await new Promise(resolve => setTimeout(resolve, 25));
        list.destroy();
        list = null
    });

    test('stays on its calendar when another one joins or leaves in front of it', () => {
        list.store.add({active: true, color: 'blue', id: 4, name: 'Anna'});
        expect(read(list)).toEqual({activeCalendarId: 2, names: ['Anna', 'Jonas', 'Leo*', 'Maya']});

        list.store.remove([1, 4]);
        expect(read(list)).toEqual({activeCalendarId: 2, names: ['Leo*', 'Maya']})
    });

    test('moves on to the next calendar when its own one is deleted, and ends with the last one', () => {
        list.store.remove(2);
        expect(read(list)).toEqual({activeCalendarId: 3, names: ['Jonas', 'Maya*']});

        list.store.remove(3);
        expect(read(list)).toEqual({activeCalendarId: null, names: ['Jonas']});
        expect(list.selectionModel.hasSelection()).toBe(false);

        // Nobody clicked the calendar which joins at the free position
        list.store.add({active: true, color: 'blue', id: 4, name: 'Zoe'});
        expect(read(list)).toEqual({activeCalendarId: null, names: ['Jonas', 'Zoe']})
    })
});
