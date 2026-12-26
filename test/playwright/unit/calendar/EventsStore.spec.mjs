import {setup} from '../../setup.mjs';

const appName = 'CalendarEventsStoreTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import EventsStore    from '../../../../src/calendar/store/Events.mjs';

/**
 * @summary Unit tests for Neo.calendar.store.Events#getDayRecords
 */
test.describe('Neo.calendar.store.Events#getDayRecords', () => {
    let store;

    test.afterEach(() => store?.destroy());

    test('returns an event that starts and ends on the day', () => {
        const day = new Date(2026, 9, 15);

        store = Neo.create(EventsStore, {
            data: [{
                id       : 1,
                title    : 'Same-day event',
                startDate: new Date(2026, 9, 15, 9, 0),
                endDate  : new Date(2026, 9, 15, 10, 30)
            }]
        });

        const records = store.getDayRecords(day);

        expect(records).toHaveLength(1);
        expect(records[0].id).toBe(1);
        expect(records[0].title).toBe('Same-day event');
    });

    test('returns two same-day events added late-first sorted by startDate ascending', () => {
        const day = new Date(2026, 9, 15);

        store = Neo.create(EventsStore, {
            data: [{
                id       : 1,
                title    : 'late',
                startDate: new Date(2026, 9, 15, 14, 0),
                endDate  : new Date(2026, 9, 15, 15, 0)
            }, {
                id       : 2,
                title    : 'early',
                startDate: new Date(2026, 9, 15, 9, 0),
                endDate  : new Date(2026, 9, 15, 10, 0)
            }]
        });

        const records = store.getDayRecords(day);

        expect(records.map(record => record.title)).toEqual(['early', 'late']);
    });

    test('returns an event that starts on the day and ends after midnight on both days, in store order', () => {
        store = Neo.create(EventsStore, {
            data: [{
                id       : 1,
                title    : 'Same-day event',
                startDate: new Date(2026, 9, 16, 9, 0),
                endDate  : new Date(2026, 9, 16, 10, 0)
            }, {
                id       : 2,
                title    : 'Overnight event',
                startDate: new Date(2026, 9, 15, 22, 0),
                endDate  : new Date(2026, 9, 16, 2, 0)
            }]
        });

        const getIds = day => store.getDayRecords(new Date(2026, 9, day, 13)).map(record => record.id);

        expect([14, 15, 16, 17].map(getIds)).toEqual([[], [2], [2, 1], []]);
        expect(store.getAllDayRecords(new Date(2026, 9, 15), new Date(2026, 9, 16))).toEqual([])
    });

    test('does not give an event which ends at midnight to the day which begins then', () => {
        store = Neo.create(EventsStore, {
            data: [{
                id       : 1,
                title    : 'Until midnight',
                startDate: new Date(2026, 9, 15, 22, 0),
                endDate  : new Date(2026, 9, 16, 0, 0)
            }]
        });

        expect(store.getDayRecords(new Date(2026, 9, 15)).map(record => record.id)).toEqual([1]);
        expect(store.getDayRecords(new Date(2026, 9, 16))).toEqual([])
    });

    test('returns a zero-duration event on its day only, also at midnight', () => {
        store = Neo.create(EventsStore, {
            data: [{
                id       : 1,
                title    : 'Midnight reminder',
                startDate: new Date(2026, 9, 15, 0, 0),
                endDate  : new Date(2026, 9, 15, 0, 0)
            }, {
                id       : 2,
                title    : 'Noon reminder',
                startDate: new Date(2026, 9, 15, 12, 0),
                endDate  : new Date(2026, 9, 15, 12, 0)
            }]
        });

        const getIds = day => store.getDayRecords(new Date(2026, 9, day)).map(record => record.id);

        expect([14, 15, 16].map(getIds)).toEqual([[], [1, 2], []])
    });

    test('keeps an all-day record of one day and leaves a timed record of a whole day to no day', () => {
        store = Neo.create(EventsStore, {
            data: [{
                id       : 1,
                title    : 'All-day',
                allDay   : true,
                startDate: new Date(2026, 9, 15, 0, 0),
                endDate  : new Date(2026, 9, 15, 23, 59)
            }, {
                id       : 2,
                title    : 'One minute short of a day',
                startDate: new Date(2026, 9, 17, 10, 0),
                endDate  : new Date(2026, 9, 18, 9, 59)
            }, {
                id       : 3,
                title    : 'A whole day',
                startDate: new Date(2026, 9, 20, 10, 0),
                endDate  : new Date(2026, 9, 21, 10, 0)
            }]
        });

        const getIds = day => store.getDayRecords(new Date(2026, 9, day)).map(record => record.id);

        expect([15, 16].map(getIds)).toEqual([[1], []]);
        expect([17, 18, 19].map(getIds)).toEqual([[2], [2], []]);
        expect([20, 21].map(getIds)).toEqual([[], []])
    });

    test('reads the local days of a daylight-saving change', () => {
        const originalTimeZone = process.env.TZ;

        process.env.TZ = 'America/New_York';

        try {
            // this zone skips an hour on March 8, 2026 and repeats one on November 1
            expect(new Date(2026, 2, 7).getTimezoneOffset()).not.toBe(new Date(2026, 2, 9).getTimezoneOffset());

            const record = (id, start, end) => ({endDate: new Date(end), id, startDate: new Date(start), title: `${id}`});

            store = Neo.create(EventsStore, {
                data: [
                    record(1, '2026-03-07T22:00:00', '2026-03-08T04:00:00'),
                    record(2, '2026-03-08T23:00:00', '2026-03-09T00:00:00'),
                    record(3, '2026-03-09T00:15:00', '2026-03-09T00:45:00'),
                    record(4, '2026-11-01T23:30:00', '2026-11-02T00:30:00'),
                    record(5, '2026-03-07T00:00:00', '2026-03-09T00:00:00')
                ]
            });

            const getIds = day => store.getDayRecords(new Date(`${day}T12:00:00`)).map(item => item.id),
                  getBar = day => store.getAllDayRecords(new Date(`${day}T00:00:00`), new Date(`${day}T00:00:00`)).map(item => item.id);

            expect(getIds('2026-03-07')).toEqual([1]);
            // a day of 23 hours ends at its midnight, not 24 hours after it began
            expect(getIds('2026-03-08')).toEqual([1, 2]);
            expect(getIds('2026-03-09')).toEqual([3]);
            // a day of 25 hours does not end an hour before its midnight
            expect(getIds('2026-11-01')).toEqual([4]);
            expect(getIds('2026-11-02')).toEqual([4]);

            expect(['2026-03-07', '2026-03-08', '2026-03-09'].map(getBar)).toEqual([[5], [5], []])
        } finally {
            if (originalTimeZone === undefined) {
                delete process.env.TZ
            } else {
                process.env.TZ = originalTimeZone
            }
        }
    });

    test('skips a record without both dates', () => {
        store = Neo.create(EventsStore, {
            data: [{
                id       : 1,
                title    : 'No end',
                startDate: new Date(2026, 9, 15, 9, 0)
            }, {
                id     : 2,
                title  : 'No start',
                endDate: new Date(2026, 9, 15, 10, 0)
            }]
        });

        expect(store.getDayRecords(new Date(2026, 9, 15))).toEqual([]);
        expect(store.getAllDayRecords(new Date(2026, 9, 15), new Date(2026, 9, 15))).toEqual([])
    });

    test('does not return an event on another day', () => {
        const targetDay = new Date(2026, 9, 15);

        store = Neo.create(EventsStore, {
            data: [{
                id       : 1,
                title    : 'Other-day event',
                startDate: new Date(2026, 9, 16, 9, 0),
                endDate  : new Date(2026, 9, 16, 10, 0)
            }]
        });

        expect(store.getDayRecords(targetDay)).toEqual([]);
    });

    test('returns an empty array for a day with no events', () => {
        const emptyDay = new Date(2026, 9, 15);

        store = Neo.create(EventsStore, {
            data: []
        });

        expect(store.getDayRecords(emptyDay)).toEqual([]);
    });
});

/**
 * @summary Unit tests for Neo.calendar.store.Events#getAllDayRecords
 */
test.describe('Neo.calendar.store.Events#getAllDayRecords', () => {
    let store;

    test.afterEach(() => store?.destroy());

    test('returns overlapping single-day and multi-day all-day events sorted by startDate ascending, excluding timed and out-of-range events', () => {
        const rangeStart = new Date(2026, 9, 12),
              rangeEnd   = new Date(2026, 9, 18);

        store = Neo.create(EventsStore, {
            data: [{
                id       : 1,
                title    : 'Late single all-day',
                allDay   : true,
                startDate: new Date(2026, 9, 16, 0, 0),
                endDate  : new Date(2026, 9, 16, 23, 59)
            }, {
                id       : 2,
                title    : 'Timed event',
                allDay   : false,
                startDate: new Date(2026, 9, 14, 9, 0),
                endDate  : new Date(2026, 9, 14, 10, 0)
            }, {
                id       : 3,
                title    : 'Before range',
                allDay   : true,
                startDate: new Date(2026, 9, 9, 0, 0),
                endDate  : new Date(2026, 9, 11, 23, 59)
            }, {
                id       : 4,
                title    : 'After range',
                allDay   : true,
                startDate: new Date(2026, 9, 19, 0, 0),
                endDate  : new Date(2026, 9, 20, 23, 59)
            }, {
                id       : 5,
                title    : 'Boundary overlap into start',
                allDay   : true,
                startDate: new Date(2026, 9, 10, 0, 0),
                endDate  : new Date(2026, 9, 13, 23, 59)
            }, {
                id       : 6,
                title    : 'Mid-range conference',
                allDay   : true,
                startDate: new Date(2026, 9, 13, 0, 0),
                endDate  : new Date(2026, 9, 15, 23, 59)
            }, {
                id       : 7,
                title    : 'Boundary overlap past end',
                allDay   : true,
                startDate: new Date(2026, 9, 18, 0, 0),
                endDate  : new Date(2026, 9, 20, 23, 59)
            }]
        });

        expect(store.getAllDayRecords(rangeStart, rangeEnd).map(record => record.id)).toEqual([5, 6, 1, 7]);
        expect(store.getAllDayRecords(new Date(2026, 9, 25), new Date(2026, 9, 26))).toEqual([])
    });

    test('returns timed records of a day or more, on their days up to the one of their last minute', () => {
        store = Neo.create(EventsStore, {
            data: [{
                id       : 1,
                title    : 'Conference',
                startDate: new Date(2026, 9, 15, 10, 0),
                endDate  : new Date(2026, 9, 17, 15, 0)
            }, {
                id       : 2,
                title    : 'Freeze until midnight',
                startDate: new Date(2026, 9, 20, 10, 0),
                endDate  : new Date(2026, 9, 22, 0, 0)
            }, {
                id       : 3,
                title    : 'A whole day',
                startDate: new Date(2026, 9, 25, 10, 0),
                endDate  : new Date(2026, 9, 26, 10, 0)
            }]
        });

        const getIds = day => store.getAllDayRecords(new Date(2026, 9, day), new Date(2026, 9, day)).map(record => record.id);

        expect([14, 15, 16, 17, 18].map(getIds)).toEqual([[], [1], [1], [1], []]);
        expect([19, 20, 21, 22].map(getIds)).toEqual([[], [2], [2], []]);
        expect([24, 25, 26, 27].map(getIds)).toEqual([[], [3], [3], []]);
        expect([15, 16, 17, 20, 25].map(day => store.getDayRecords(new Date(2026, 9, day)))).toEqual([[], [], [], [], []])
    });
});

/**
 * @summary Unit tests for Neo.calendar.store.Events#getMovedBarDates
 */
test.describe('Neo.calendar.store.Events#getMovedBarDates', () => {
    let store;

    test.afterEach(() => store?.destroy());

    test('returns clones of both dates, unchanged for a move to the same day', () => {
        store = Neo.create(EventsStore, {data: [{
            endDate  : new Date(2026, 4, 14, 15),
            id       : 1,
            startDate: new Date(2026, 4, 12, 10),
            title    : 'Conference'
        }]});

        const record = store.get(1),
              moved  = store.getMovedBarDates(record, {fromDay: '2026-05-13', toDay: '2026-05-13'});

        expect(moved.startDate).not.toBe(record.startDate);
        expect(moved.endDate).not.toBe(record.endDate);
        expect(+moved.startDate).toBe(+record.startDate);
        expect(+moved.endDate).toBe(+record.endDate)
    });

    test('counts calendar days and keeps clock times across a daylight-saving change', () => {
        const originalTimeZone = process.env.TZ;

        process.env.TZ = 'America/New_York';

        try {
            store = Neo.create(EventsStore, {data: [{
                endDate  : new Date('2026-03-08T15:00:00'),
                id       : 1,
                startDate: new Date('2026-03-06T10:00:00'),
                title    : 'Conference'
            }]});

            const moved = store.getMovedBarDates(store.get(1), {fromDay: '2026-03-06', toDay: '2026-03-07'});

            expect(+moved.startDate).toBe(+new Date('2026-03-07T10:00:00'));
            expect(+moved.endDate).toBe(+new Date('2026-03-09T15:00:00'))
        } finally {
            if (originalTimeZone === undefined) {
                delete process.env.TZ
            } else {
                process.env.TZ = originalTimeZone
            }
        }
    });
});

/**
 * @summary Unit tests for Neo.calendar.store.Events#isBarRecord and #getBarSpan
 */
test.describe('Neo.calendar.store.Events#isBarRecord', () => {
    let store;

    test.afterEach(() => store?.destroy());

    test('is true for an all-day record and for a timed record which reaches its start time on the next day', () => {
        const at = (day, hour, minute=0) => new Date(2026, 9, day, hour, minute);

        store = Neo.create(EventsStore, {
            data: [
                {allDay: true,  endDate: at(15, 23, 59), id: 1, startDate: at(15, 0),  title: 'All-day'},
                {allDay: false, endDate: at(16, 10),     id: 2, startDate: at(15, 10), title: 'Until its start time'},
                {allDay: false, endDate: at(16, 9, 59),  id: 3, startDate: at(15, 10), title: 'A minute short'},
                {allDay: false, endDate: at(15, 11),     id: 4, startDate: at(15, 10), title: 'An hour'}
            ]
        });

        expect([1, 2, 3, 4].map(id => store.isBarRecord(store.get(id)))).toEqual([true, true, false, false])
    });

    test('follows the calendar on a daylight-saving day, not the elapsed time', () => {
        const originalTimeZone = process.env.TZ;

        process.env.TZ = 'America/New_York';

        try {
            const record = (id, start, end) => ({endDate: new Date(end), id, startDate: new Date(start), title: `${id}`});

            store = Neo.create(EventsStore, {
                data: [
                    record(1, '2026-11-01T00:00:00', '2026-11-01T23:00:00'),
                    record(2, '2026-03-08T00:00:00', '2026-03-09T00:00:00')
                ]
            });

            const hours = item => (item.endDate - item.startDate) / 3600000;

            // 24 hours pass inside the day of 25 hours, and 23 hours fill the day of 23
            expect([1, 2].map(id => hours(store.get(id)))).toEqual([24, 23]);
            expect([1, 2].map(id => store.isBarRecord(store.get(id)))).toEqual([false, true]);

            expect(store.getDayRecords(new Date('2026-11-01T12:00:00')).map(item => item.id)).toEqual([1]);
            expect(store.getDayRecords(new Date('2026-03-08T12:00:00'))).toEqual([]);
            expect(store.getAllDayRecords(new Date('2026-03-08T00:00:00'), new Date('2026-11-01T00:00:00')).map(item => item.id)).toEqual([2])
        } finally {
            if (originalTimeZone === undefined) {
                delete process.env.TZ
            } else {
                process.env.TZ = originalTimeZone
            }
        }
    });

    test('is false for a record without both dates, also an all-day one', () => {
        store = Neo.create(EventsStore, {
            data: [
                {allDay: false, id: 1, startDate: new Date(2026, 9, 15, 9), title: 'No end'},
                {allDay: false, endDate  : new Date(2026, 9, 15, 9), id: 2, title: 'No start'},
                {allDay: true,  id: 3, title: 'No dates'}
            ]
        });

        expect([1, 2, 3].map(id => store.isBarRecord(store.get(id)))).toEqual([false, false, false])
    });

    test('ends an all-day span on the day of its end, and a timed one on the day of its last minute', () => {
        store = Neo.create(EventsStore, {
            data: [
                {allDay: true,  endDate: new Date(2026, 9, 17, 0, 0), id: 1, startDate: new Date(2026, 9, 15, 0, 0),  title: 'All-day'},
                {allDay: false, endDate: new Date(2026, 9, 17, 0, 0), id: 2, startDate: new Date(2026, 9, 15, 10, 0), title: 'Timed'}
            ]
        });

        expect([1, 2].map(id => store.getBarSpan(store.get(id)).endDate.getDate())).toEqual([17, 16]);
        expect([1, 2].map(id => store.getBarSpan(store.get(id)).startDate.getDate())).toEqual([15, 15])
    });
});
