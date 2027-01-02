import {setup} from '../../setup.mjs';

const appName = 'CalendarInlineEditorsTestApp';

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

import {test, expect}        from '@playwright/test';
import Neo                   from '../../../../src/Neo.mjs';
import * as core             from '../../../../src/core/_export.mjs';
import CalendarEditContainer from '../../../../src/calendar/view/calendars/EditContainer.mjs';
import CalendarsStore        from '../../../../src/calendar/store/Calendars.mjs';
import ColorsList            from '../../../../src/calendar/view/calendars/ColorsList.mjs';
import ColorsStore           from '../../../../src/calendar/store/Colors.mjs';
import ComponentManager      from '../../../../src/manager/Component.mjs';
import EditEventContainer    from '../../../../src/calendar/view/EditEventContainer.mjs';
import EventsStore           from '../../../../src/calendar/store/Events.mjs';
import StateProvider         from '../../../../src/state/Provider.mjs';

/**
 * @summary Returns the list of rendered color names marked with `neo-selected` in a ColorsList VDOM.
 * @param {Neo.calendar.view.calendars.ColorsList} list
 * @returns {String[]}
 */
function selectedSwatchNames(list) {
    return list.getVdomRoot().cn.reduce((names, node, index) => {
        if (node.cls?.includes('neo-selected')) {
            names.push(list.store.getAt(index).name)
        }

        return names
    }, [])
}

/**
 * @summary Creates a calendar StateProvider fixture with calendars, colors, and events stores.
 * @returns {Neo.state.Provider}
 */
function createCalendarProvider() {
    return Neo.create(StateProvider, {
        appName,
        data: {
            endTime             : '24:00',
            minimumEventDuration: 30,
            startTime           : '00:00',
            timeFormatter       : new Intl.DateTimeFormat('en-US', {hour: '2-digit', hour12: false, minute: '2-digit'})
        },
        stores: {
            calendars: {
                module: CalendarsStore,
                data  : [{
                    active: true,
                    color : 'blue',
                    id    : 1,
                    name  : 'Work'
                }, {
                    active: true,
                    color : 'green',
                    id    : 2,
                    name  : 'Personal'
                }]
            },
            colors: {
                module: ColorsStore
            },
            events: {
                module: EventsStore,
                data  : [{
                    allDay    : false,
                    calendarId: 1,
                    endDate   : new Date(2026, 4, 13, 10, 0),
                    id        : 101,
                    startDate : new Date(2026, 4, 13, 9, 0),
                    title     : 'Standup'
                }, {
                    allDay    : false,
                    calendarId: 2,
                    endDate   : new Date(2026, 4, 13, 15, 30),
                    id        : 102,
                    startDate : new Date(2026, 4, 13, 14, 0),
                    title     : 'Retro'
                }]
            }
        }
    })
}

test.describe('Neo.calendar.view.calendars.ColorsList', () => {
    let list, store;

    test.afterEach(() => {
        list?.destroy();
        store?.destroy();
        list  = null;
        store = null
    });

    test('selects, switches, and clears swatches under default useInternalId: true', () => {
        store = Neo.create(ColorsStore);
        list  = Neo.create(ColorsList, {
            appName,
            store,
            value: 'blue'
        });

        const blueRecord  = store.find('name', 'blue')[0],
              greenRecord = store.find('name', 'green')[0],
              changes     = [];

        list.on('change', data => changes.push(data.record?.name));

        expect(list.useInternalId).toBe(true);
        expect(list.selectionModel.items).toEqual([list.getItemId(list.getRecordId(blueRecord))]);
        expect(selectedSwatchNames(list)).toEqual(['blue']);

        list.value = 'green';
        expect(list.selectionModel.items).toEqual([list.getItemId(list.getRecordId(greenRecord))]);
        expect(selectedSwatchNames(list)).toEqual(['green']);
        expect(changes).toEqual(['green']);

        list.value = null;
        expect(list.selectionModel.hasSelection()).toBe(false);
        expect(selectedSwatchNames(list)).toEqual([]);

        list.value = 'red';
        expect(selectedSwatchNames(list)).toEqual(['red']);

        list.value = 'magenta';
        expect(list.selectionModel.hasSelection()).toBe(false);
        expect(selectedSwatchNames(list)).toEqual([])
    });

    test('selects, switches, and clears swatches under useInternalId: false', () => {
        store = Neo.create(ColorsStore);
        list  = Neo.create(ColorsList, {
            appName,
            store,
            useInternalId: false,
            value        : 'orange'
        });

        const orangeRecord = store.find('name', 'orange')[0],
              pinkRecord   = store.find('name', 'pink')[0],
              changes      = [];

        list.on('change', data => changes.push(data.record?.name));

        expect(list.selectionModel.items).toEqual([list.getItemId(orangeRecord.id)]);
        expect(selectedSwatchNames(list)).toEqual(['orange']);

        list.value = 'pink';
        expect(list.selectionModel.items).toEqual([list.getItemId(pinkRecord.id)]);
        expect(selectedSwatchNames(list)).toEqual(['pink']);
        expect(changes).toEqual(['pink']);

        list.value = null;
        expect(list.selectionModel.hasSelection()).toBe(false);
        expect(selectedSwatchNames(list)).toEqual([])
    });

    test('guards null store and empty or unresolved onSelect payloads', () => {
        const changes = [];

        expect(() => {
            list = Neo.create(ColorsList, {
                appName,
                listeners: {change: data => changes.push(data)},
                store    : null,
                value    : 'blue'
            })
        }).not.toThrow();

        expect(() => {
            list.value = 'red';
            list.value = null;
            list.onSelect([]);
            list.onSelect(null);
            list.onSelect([undefined])
        }).not.toThrow();

        list._store = null;

        expect(() => {
            list.value = 'green';
            list.value = null;
            list.onSelect([`${list.id}__1`])
        }).not.toThrow();

        expect(changes).toEqual([]);

        store      = Neo.create(ColorsStore);
        list.store = store;

        expect(() => {
            list.onSelect([]);
            list.onSelect([`${list.id}__nonexistent`])
        }).not.toThrow();

        expect(changes).toEqual([]);

        const yellowRecord = store.find('name', 'yellow')[0];

        list.onSelect([list.getItemId(list.getRecordId(yellowRecord))]);
        expect(changes).toHaveLength(1);
        expect(changes[0].record).toBe(yellowRecord)
    })
});

test.describe('Neo.calendar.view.calendars.EditContainer', () => {
    let editor, provider;

    test.afterEach(() => {
        editor?.destroy();
        provider?.destroy();
        editor   = null;
        provider = null
    });

    test('mounting with record: null does not throw or produce an unhandled rejection', async () => {
        provider = createCalendarProvider();
        editor   = Neo.create(CalendarEditContainer, {
            appName,
            stateProvider: provider
        });

        const rejections = [],
              onReject   = reason => rejections.push(reason);

        process.on('unhandledRejection', onReject);

        try {
            editor.mounted = true;
            await new Promise(resolve => setTimeout(resolve, 25));

            expect(rejections).toEqual([])
        } finally {
            process.off('unhandledRejection', onReject)
        }
    });

    test('owns colorsList with parentId === editor.id and guards invalid onColorChange payloads', () => {
        provider = createCalendarProvider();
        editor   = Neo.create(CalendarEditContainer, {
            appName,
            stateProvider: provider,
            windowId     : 1
        });

        const cal1 = provider.getStore('calendars').get(1);

        editor.record = cal1;

        expect(editor.colorsList).toBeTruthy();
        expect(editor.colorsList.parentId).toBe(editor.id);
        expect(editor.colorsList.appName).toBe(appName);
        expect(editor.colorsList.windowId).toBe(1);
        expect(editor.colorsList.store).toBe(provider.getStore('colors'));
        expect(selectedSwatchNames(editor.colorsList)).toEqual(['blue']);

        expect(() => {
            editor.onColorChange(null);
            editor.onColorChange({});
            editor.onColorChange({record: null})
        }).not.toThrow();

        expect(cal1.color).toBe('blue');

        editor.record = null;

        expect(() => {
            editor.onColorChange({record: provider.getStore('colors').find('name', 'red')[0]})
        }).not.toThrow();

        expect(cal1.color).toBe('blue')
    });

    test('reuses items across r1 -> null -> r2 without mutating records during sync', () => {
        provider = createCalendarProvider();
        editor   = Neo.create(CalendarEditContainer, {
            appName,
            stateProvider: provider
        });

        const calendarsStore = provider.getStore('calendars'),
              colorsStore    = provider.getStore('colors'),
              cal1           = calendarsStore.get(1),
              cal2           = calendarsStore.get(2),
              recordChanges  = [];

        calendarsStore.on('recordChange', data => recordChanges.push(data));

        editor.record = cal1;

        const initialItems = [...editor.items],
              initialIds   = initialItems.map(item => item.id),
              initialCount = ComponentManager.getChildComponents(editor).length,
              nameField    = editor.down({name: 'name'}),
              colorsList   = editor.colorsList;

        expect(initialItems).toHaveLength(3);
        expect(recordChanges).toEqual([]);

        editor.record = null;
        editor.record = cal2;

        expect(editor.items.map(item => item.id)).toEqual(initialIds);
        expect(editor.items.every((item, index) => item === initialItems[index])).toBe(true);
        expect(ComponentManager.getChildComponents(editor).length).toBe(initialCount);

        expect(nameField.value).toBe('Personal');
        expect(colorsList.value).toBe('green');
        expect(selectedSwatchNames(colorsList)).toEqual(['green']);
        expect(recordChanges).toEqual([]);
        expect(cal1.name).toBe('Work');
        expect(cal1.color).toBe('blue');
        expect(cal2.name).toBe('Personal');
        expect(cal2.color).toBe('green');

        const pinkRecord = colorsStore.find('name', 'pink')[0];

        colorsList.selectionModel.select(colorsList.getItemId(colorsList.getRecordId(pinkRecord)));
        expect(colorsList.value).toBe('pink');
        expect(cal2.color).toBe('pink');
        expect(cal1.color).toBe('blue');

        nameField.value = 'Home';
        expect(cal2.name).toBe('Home');
        expect(cal1.name).toBe('Work');

        // Switching back to a calendar whose color matched the pre-edit value must still re-select its swatch
        editor.record = cal1;
        expect(colorsList.value).toBe('blue');
        expect(selectedSwatchNames(colorsList)).toEqual(['blue'])
    });

    test('remount and destroy cancel pending unMountTimeoutId callbacks', async () => {
        provider = createCalendarProvider();
        editor   = Neo.create(CalendarEditContainer, {
            appName,
            stateProvider: provider
        });

        const cal1 = provider.getStore('calendars').get(1);

        editor.record = cal1;

        const nameField = editor.down({name: 'name'});

        let focusCalls   = 0,
            unmountCalls = 0;

        nameField.focus = () => {focusCalls++};
        editor.unmount  = () => {unmountCalls++};
        editor._mounted = true;

        editor.onFocusLeave();
        expect(editor.unMountTimeoutId).not.toBeNull();

        editor.afterSetMounted(true, false);
        expect(editor.unMountTimeoutId).toBeNull();
        expect(focusCalls).toBe(1);

        await new Promise(resolve => setTimeout(resolve, 250));
        expect(unmountCalls).toBe(0);

        editor.onFocusLeave();
        expect(editor.unMountTimeoutId).not.toBeNull();

        editor.destroy();
        expect(editor.unMountTimeoutId).toBeNull();

        await new Promise(resolve => setTimeout(resolve, 250));
        expect(unmountCalls).toBe(0);

        editor = null
    })
});

test.describe('Neo.calendar.view.EditEventContainer', () => {
    let editor, provider;

    test.afterEach(() => {
        editor?.destroy();
        provider?.destroy();
        editor   = null;
        provider = null
    });

    test('reuses items across r1 -> null -> r2 without duplicating child components', () => {
        provider = createCalendarProvider();
        editor   = Neo.create(EditEventContainer, {
            appName,
            stateProvider: provider
        });

        const eventsStore = provider.getStore('events'),
              ev1         = eventsStore.get(101),
              ev2         = eventsStore.get(102);

        editor.record = ev1;

        const initialItems = [...editor.items],
              initialIds   = initialItems.map(item => item.id),
              initialCount = ComponentManager.getChildComponents(editor).length;

        expect(initialItems).toHaveLength(6);

        editor.record = null;
        editor.record = ev2;

        expect(editor.items.map(item => item.id)).toEqual(initialIds);
        expect(editor.items.every((item, index) => item === initialItems[index])).toBe(true);
        expect(ComponentManager.getChildComponents(editor).length).toBe(initialCount);

        expect(editor.down({name: 'title'}).value).toBe('Retro');
        expect(editor.down({name: 'startTime'}).value).toBe('14:00');
        expect(editor.down({name: 'endTime'}).value).toBe('15:30');
        expect(ev1.title).toBe('Standup')
    });

    test('onTimeFieldChange ignores null, empty, malformed, and missing-record payloads and applies valid hh:mm', async () => {
        provider = createCalendarProvider();
        editor   = Neo.create(EditEventContainer, {
            appName,
            stateProvider: provider
        });

        expect(() => {
            editor.onTimeFieldChange({component: {name: 'startTime'}, value: '10:00'})
        }).not.toThrow();

        const ev1 = provider.getStore('events').get(101);

        editor.record = ev1;

        const startField = editor.down({name: 'startTime'}),
              endField   = editor.down({name: 'endTime'});

        for (const badValue of [null, undefined, '', 'bad', '14', '14:', ':30', ' : ', 'ab:cd', '14:xx']) {
            expect(() => {
                editor.onTimeFieldChange({component: startField, value: badValue})
            }).not.toThrow();

            expect(Number.isNaN(ev1.startDate.getTime())).toBe(false);
            expect(ev1.startDate.getHours()).toBe(9);
            expect(ev1.startDate.getMinutes()).toBe(0)
        }

        editor.onTimeFieldChange({component: endField, value: '14:30'});
        expect(ev1.endDate.getHours()).toBe(14);
        expect(ev1.endDate.getMinutes()).toBe(30);
        await expect.poll(() => startField.maxValue).toBe('14:00');

        editor.onTimeFieldChange({component: startField, value: '11:15'});
        expect(ev1.startDate.getHours()).toBe(11);
        expect(ev1.startDate.getMinutes()).toBe(15);
        await expect.poll(() => endField.minValue).toBe('11:45');

        const rejections = [],
              onReject   = reason => rejections.push(reason);

        process.on('unhandledRejection', onReject);

        try {
            editor.onTimeFieldChange({component: startField, value: '11:30'});
            editor.destroy();
            editor = null;
            await new Promise(resolve => setTimeout(resolve, 25));

            expect(rejections).toEqual([])
        } finally {
            process.off('unhandledRejection', onReject)
        }
    });

    test('afterSetMounted passes expectedFocusId and unmounts only when current mount focus is refused', async () => {
        provider = createCalendarProvider();
        editor   = Neo.create(EditEventContainer, {
            appName,
            stateProvider: provider
        });

        const eventsStore   = provider.getStore('events'),
              ev1           = eventsStore.get(101),
              ev2           = eventsStore.get(102),
              originalFocus = Neo.main.DomAccess.focus,
              focusCalls    = [];

        let unmountCount = 0;

        editor.record  = ev1;
        editor.unmount = () => {
            unmountCount++;
            editor._mounted = false
        };

        try {
            // Refused focus closes the mounted editor and clears expectedFocusId
            Neo.main.DomAccess.focus = async data => {
                focusCalls.push(data);
                return {focused: false, id: data.id}
            };

            editor.expectedFocusId = 'appt-1';
            editor._mounted        = true;
            await editor.afterSetMounted(true, false);

            expect(focusCalls).toHaveLength(1);
            expect(focusCalls[0]).toMatchObject({expectedFocusId: 'appt-1', id: editor.down({name: 'title'}).getInputElId()});
            expect(editor.expectedFocusId).toBeNull();
            expect(unmountCount).toBe(1);
            expect(editor.mounted).toBe(false);

            // Accepted focus leaves the editor open
            Neo.main.DomAccess.focus = async data => {
                focusCalls.push(data);
                return {focused: true, id: data.id}
            };

            editor.expectedFocusId = 'appt-1';
            editor._mounted        = true;
            await editor.afterSetMounted(true, false);

            expect(unmountCount).toBe(1);
            expect(editor.mounted).toBe(true);

            // A stale refusal after re-opening for a new record does not close the newer mount
            let resolveStale;

            Neo.main.DomAccess.focus = data => {
                focusCalls.push(data);

                if (data.expectedFocusId === 'appt-1') {
                    return new Promise(resolve => {resolveStale = resolve})
                }

                return Promise.resolve({focused: true, id: data.id})
            };

            editor.expectedFocusId = 'appt-1';
            editor._mounted        = true;
            const staleMount = editor.afterSetMounted(true, false);

            editor.record          = ev2;
            editor.expectedFocusId = 'appt-2';
            await editor.afterSetMounted(true, false);

            resolveStale({focused: false, id: editor.down({name: 'title'}).getInputElId()});
            await staleMount;

            expect(unmountCount).toBe(1);
            expect(editor.mounted).toBe(true)
        } finally {
            Neo.main.DomAccess.focus = originalFocus
        }
    })
});
