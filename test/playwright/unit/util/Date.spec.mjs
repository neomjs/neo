import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'DateUtilTest'
    }
});

import {test, expect} from '@playwright/test';
import {execFileSync} from 'node:child_process';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import DateUtil       from '../../../../src/util/Date.mjs';

/**
 * @summary Evaluates an expression which uses `DateUtil` inside a process of another timezone.
 * @param {String} timeZone
 * @param {String} expression
 * @returns {*}
 */
const inTimeZone = (timeZone, expression) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '--eval', `
    import './src/Neo.mjs';
    import DateUtil from './src/util/Date.mjs';

    process.stdout.write(JSON.stringify(${expression}));
`], {
    cwd     : new URL('../../../../', import.meta.url),
    encoding: 'utf8',
    env     : {...process.env, TZ: timeZone}
}));

test.describe('Neo.util.Date', () => {
    test('clipDaySpan returns the first and last rendered day inside a span and marks a clipped end', () => {
        const week = ['2026-05-10', '2026-05-11', '2026-05-12', '2026-05-13', '2026-05-14', '2026-05-15', '2026-05-16'],
              span = (firstDay, lastDay) => ({endDate: new Date(`${lastDay}T23:59:00`), startDate: new Date(`${firstDay}T00:00:00`)});

        expect(DateUtil.clipDaySpan(week, span('2026-05-12', '2026-05-14'))).toEqual({continuesAfter: false, continuesBefore: false, endIndex: 4, startIndex: 2});
        expect(DateUtil.clipDaySpan(week, span('2026-05-13', '2026-05-13'))).toEqual({continuesAfter: false, continuesBefore: false, endIndex: 3, startIndex: 3});
        expect(DateUtil.clipDaySpan(week, span('2026-05-08', '2026-05-11'))).toEqual({continuesAfter: false, continuesBefore: true,  endIndex: 1, startIndex: 0});
        expect(DateUtil.clipDaySpan(week, span('2026-05-15', '2026-05-19'))).toEqual({continuesAfter: true,  continuesBefore: false, endIndex: 6, startIndex: 5});
        expect(DateUtil.clipDaySpan(week, span('2026-05-01', '2026-05-31'))).toEqual({continuesAfter: true,  continuesBefore: true,  endIndex: 6, startIndex: 0})
    });

    test('clipDaySpan follows the rendered days when some are left out, and returns null for a span on none of them', () => {
        const weekdays = ['2026-05-11', '2026-05-12', '2026-05-13', '2026-05-14', '2026-05-15'],
              span     = (firstDay, lastDay) => ({endDate: new Date(`${lastDay}T23:59:00`), startDate: new Date(`${firstDay}T00:00:00`)});

        // Friday to the hidden Saturday: the bar ends on Friday and still continues
        expect(DateUtil.clipDaySpan(weekdays, span('2026-05-15', '2026-05-16'))).toEqual({continuesAfter: true, continuesBefore: false, endIndex: 4, startIndex: 4});
        expect(DateUtil.clipDaySpan(weekdays, span('2026-05-16', '2026-05-17'))).toBeNull();
        expect(DateUtil.clipDaySpan(weekdays, span('2026-05-04', '2026-05-08'))).toBeNull();
        expect(DateUtil.clipDaySpan([],       span('2026-05-11', '2026-05-12'))).toBeNull()
    });

    test('clone returns a new Date instance with the same value and passes null through', () => {
        const date = new Date(2024, 3, 17, 13, 45),
              copy = DateUtil.clone(date);

        expect(copy).not.toBe(date);
        expect(copy.valueOf()).toBe(date.valueOf());
        expect(DateUtil.clone(null)).toBeNull()
    });

    test('convertFromyyyymmdd returns the local midnight of the day and round-trips convertToyyyymmdd', () => {
        const date = DateUtil.convertFromyyyymmdd('2026-05-03');

        expect([date.getFullYear(), date.getMonth(), date.getDate(), date.getHours()]).toEqual([2026, 4, 3, 0]);
        expect(DateUtil.convertToyyyymmdd(DateUtil.convertFromyyyymmdd('2024-02-29'))).toBe('2024-02-29')
    });

    test('convertFromyyyymmdd keeps the full year of early, zero, negative and five-digit years', () => {
        for (const year of [-1, 0, 99, 10000]) {
            const date = new Date(2000, 0, 2);

            date.setFullYear(year);

            const value = DateUtil.convertToyyyymmdd(date);

            expect(DateUtil.convertFromyyyymmdd(value).getFullYear(), value).toBe(year);
            expect(DateUtil.convertToyyyymmdd(DateUtil.convertFromyyyymmdd(value))).toBe(value)
        }
    });

    test('convertToyyyymmdd returns the local calendar day as yyyy-mm-dd', () => {
        expect(DateUtil.convertToyyyymmdd(new Date(2024, 4, 17, 13, 45))).toBe('2024-05-17');
        expect(DateUtil.convertToyyyymmdd(new Date(2024, 0, 9))).toBe('2024-01-09')
    });

    test('convertToyyyymmdd preserves the local day with a historical Berlin offset', () => {
        const days = ['1800-01-01', '-000001-01-01'];

        expect(inTimeZone('Europe/Berlin', `${JSON.stringify(days)}.map(day =>
            DateUtil.convertToyyyymmdd(DateUtil.convertFromyyyymmdd(day)))`)).toEqual(days)
    });

    test('formatWall formats UTC wall-clock dates and inclusive ranges without local-zone rollover', () => {
        const start = new Date(Date.UTC(2026, 11, 1)),
              end   = new Date(Date.UTC(2026, 11, 7)),
              plain = label => label.replace(/\s+/g, ' ');

        expect(DateUtil.formatWall('en-US', {month: 'short', day: 'numeric'}, start)).toBe('Dec 1');
        expect(plain(DateUtil.formatWall('en-US', {month: 'short', day: 'numeric'}, start, end))).toBe('Dec 1 – 7')
    });

    test('getDaysInMonth covers leap years and every month length', () => {
        expect(DateUtil.getDaysInMonth(new Date(2024, 1, 15))).toBe(29); // leap year February
        expect(DateUtil.getDaysInMonth(new Date(2023, 1, 15))).toBe(28); // common year February
        expect(DateUtil.getDaysInMonth(new Date(2024, 3, 15))).toBe(30);
        expect(DateUtil.getDaysInMonth(new Date(2024, 11, 15))).toBe(31)
    });

    test('getFirstDayOfMonth and getFirstDayOffset wrap correctly for a Sunday-start month', () => {
        // September 2024 starts on a Sunday (getDay() === 0)
        expect(DateUtil.getFirstDayOfMonth(new Date(2024, 8, 10))).toBe(0);

        expect(DateUtil.getFirstDayOffset(new Date(2024, 8, 10), 0)).toBe(0);
        expect(DateUtil.getFirstDayOffset(new Date(2024, 8, 10), 1)).toBe(6); // wraps: 0 - 1 + 7

        // October 2024 starts on a Tuesday
        expect(DateUtil.getFirstDayOfMonth(new Date(2024, 9, 10))).toBe(2);

        expect(DateUtil.getFirstDayOffset(new Date(2024, 9, 10), 0)).toBe(2);
        expect(DateUtil.getFirstDayOffset(new Date(2024, 9, 10), 1)).toBe(1)
    });

    test('getDaysInMonth and getFirstDayOfMonth keep the full year for years below 100', () => {
        // The Date constructor reads the years 0-99 as 1900-1999, so the dates are built via setFullYear()
        let localDate = (year, month, day) => {
            let date = new Date(2000, 0, 1, 12, 0);

            date.setFullYear(year, month, day);

            return date
        };

        // The year 0 is a leap year, 1900 is not
        expect(DateUtil.getDaysInMonth(localDate(0, 1, 10))).toBe(29);

        // 0000-01-01 and 0050-01-01 are Saturdays, 0099-01-01 is a Thursday
        expect(DateUtil.getFirstDayOfMonth(localDate(0, 0, 15))).toBe(6);
        expect(DateUtil.getFirstDayOfMonth(localDate(50, 0, 15))).toBe(6);
        expect(DateUtil.getFirstDayOfMonth(localDate(99, 0, 15))).toBe(4);
        expect(DateUtil.getFirstDayOffset(localDate(99, 0, 15), 1)).toBe(3)
    });

    test('getWeekOfYear follows ISO 8601 across the year boundary', () => {
        // 2019-12-30 (a Monday) belongs to week 1 of the ISO week year 2020
        expect(DateUtil.getWeekOfYear(new Date(2019, 11, 30))).toBe(1);

        // 2021-01-01 (a Friday) still belongs to week 53 of the ISO week year 2020
        expect(DateUtil.getWeekOfYear(new Date(2021, 0, 1))).toBe(53);

        expect(DateUtil.getWeekOfYear(new Date(2024, 5, 15))).toBe(24)
    });

    test('getWeekOfYear reads the local calendar day, whatever the zone or the time of day', () => {
        // Monday 2026-11-23 is in ISO week 48 from 00:00 to 23:59 local time
        [[0, 30], [8, 30], [12, 0], [23, 30]].forEach(([hours, minutes]) => {
            expect(DateUtil.getWeekOfYear(new Date(2026, 10, 23, hours, minutes))).toBe(48)
        });

        // Sunday 2026-11-29 is the last day of ISO week 48
        expect(DateUtil.getWeekOfYear(new Date(2026, 10, 29, 0, 30))).toBe(48);
        expect(DateUtil.getWeekOfYear(new Date(2026, 10, 29, 23, 30))).toBe(48);

        // Monday 2026-11-30 starts ISO week 49
        expect(DateUtil.getWeekOfYear(new Date(2026, 10, 30, 0, 30))).toBe(49);

        // The year boundary holds at both ends of the day
        expect(DateUtil.getWeekOfYear(new Date(2019, 11, 29, 23, 30))).toBe(52);
        expect(DateUtil.getWeekOfYear(new Date(2019, 11, 30, 0, 30))).toBe(1);
        expect(DateUtil.getWeekOfYear(new Date(2021, 0, 3, 23, 30))).toBe(53);
        expect(DateUtil.getWeekOfYear(new Date(2021, 0, 4, 0, 30))).toBe(1)
    });

    test('getWeekOfYear keeps the full year for years below 100', () => {
        // The Date constructor and Date.UTC() read the years 0-99 as 1900-1999, so the dates are built via setFullYear()
        let localDate = (year, month, day) => {
            let date = new Date(2000, 0, 1, 12, 0);

            date.setFullYear(year, month, day);

            return date
        };

        // 0099-01-01 (a Thursday) is in week 1 of the ISO week year 99
        expect(DateUtil.getWeekOfYear(localDate(99, 0, 1))).toBe(1);

        // 0099-12-31 (a Thursday) is in week 53 of the ISO week year 99
        expect(DateUtil.getWeekOfYear(localDate(99, 11, 31))).toBe(53);

        // 0100-01-01 (a Friday) and 0100-01-03 (a Sunday) still belong to week 53 of the ISO week year 99
        expect(DateUtil.getWeekOfYear(localDate(100, 0, 1))).toBe(53);
        expect(DateUtil.getWeekOfYear(localDate(100, 0, 3))).toBe(53);

        // 0100-01-04 (a Monday) starts week 1 of the ISO week year 100
        expect(DateUtil.getWeekOfYear(localDate(100, 0, 4))).toBe(1);

        expect(DateUtil.getWeekOfYear(localDate(50, 5, 15))).toBe(24)
    });

    test('getWeekOfYear does not change the passed date', () => {
        let date = new Date(2026, 10, 29, 23, 30);

        DateUtil.getWeekOfYear(date);

        expect(date.getTime()).toBe(new Date(2026, 10, 29, 23, 30).getTime())
    });

    test('getWeeksOfMonth returns 6 weeks when a month spills into a sixth row', () => {
        // May 2027: 31 days starting on a Saturday => 6 rows with weekStartDay 0 and 1
        expect(DateUtil.getWeeksOfMonth(new Date(2027, 4, 10), 0)).toBe(6);
        expect(DateUtil.getWeeksOfMonth(new Date(2027, 4, 10), 1)).toBe(6);

        // February 2024: 29 days starting on a Thursday => 5 rows with weekStartDay 0
        expect(DateUtil.getWeeksOfMonth(new Date(2024, 1, 10), 0)).toBe(5);

        // Finding: February 2027 has 28 days and starts on a Monday. With weekStartDay 1 it fits
        // exactly into 4 rows, yet the method returns 5, since its formula only distinguishes
        // "6 rows" from "everything else" => see PR description.
        expect(DateUtil.getWeeksOfMonth(new Date(2027, 1, 10), 1)).toBe(5)
    });

    test('matchDate compares day, month and year while ignoring the time', () => {
        expect(DateUtil.matchDate(new Date(2024, 6, 4, 8, 15), new Date(2024, 6, 4, 22, 50))).toBe(true);
        expect(DateUtil.matchDate(new Date(2024, 6, 4), new Date(2024, 6, 5))).toBe(false);
        expect(DateUtil.matchDate(new Date(2024, 6, 4), new Date(2024, 7, 4))).toBe(false);
        expect(DateUtil.matchDate(new Date(2024, 6, 4), new Date(2025, 6, 4))).toBe(false)
    });

    test('shiftMonth moves by whole months, to the last day of a month which does not have the day', () => {
        const shift = (day, options) => DateUtil.convertToyyyymmdd(DateUtil.shiftMonth({date: DateUtil.convertFromyyyymmdd(day), ...options}));

        [
            ['2026-06-15',   1, '2026-07-15'],
            ['2026-12-31',   1, '2027-01-31'],
            ['2027-01-31',   1, '2027-02-28'],
            ['2028-01-31',   1, '2028-02-29'],
            ['2026-10-31',   1, '2026-11-30'],
            ['2026-03-31',  -1, '2026-02-28'],
            ['2026-01-31',  -2, '2025-11-30'],
            ['2028-02-29',  12, '2029-02-28'],
            ['2028-02-29', -48, '2024-02-29']
        ].forEach(([day, step, expected]) => {
            expect(shift(day, {step}), `${day}, ${step} months`).toBe(expected)
        });

        expect(shift('2027-02-28', {day:  1, step: 0})).toBe('2027-02-01');
        expect(shift('2027-02-28', {day: 31, step: 1})).toBe('2027-03-31')
    });

    test('shiftMonth returns a new date with the same time of day', () => {
        const date = new Date(2027, 0, 31, 13, 45);

        expect(DateUtil.shiftMonth({date, step: 1})).toEqual(new Date(2027, 1, 28, 13, 45));
        expect(date).toEqual(new Date(2027, 0, 31, 13, 45))
    });

    test('shiftMonth keeps the time of day when a day in between lacks it', () => {
        // In Sydney, October 1, 2028 has no time from 2 to 3 a.m.
        expect(inTimeZone('Australia/Sydney', `[[8, 1], [9, -1]].map(([month, step]) =>
            DateUtil.shiftMonth({date: new Date(2028, month, 30, 2, 15), step}).toString().slice(4, 21))`))
            .toEqual(['Oct 30 2028 02:15', 'Sep 30 2028 02:15'])
    });

    test('toLocalNoon normalizes Date instances, ISO date strings, signed/early years, and timestamps without mutating inputs', () => {
        const input = new Date(2026, 9, 21, 23, 45),
              noon  = DateUtil.toLocalNoon(input);

        expect(noon).not.toBe(input);
        expect(input.getHours()).toBe(23);
        expect([noon.getFullYear(), noon.getMonth(), noon.getDate(), noon.getHours()]).toEqual([2026, 9, 21, 12]);

        const fromIso = DateUtil.toLocalNoon('2026-10-21');
        expect([fromIso.getFullYear(), fromIso.getMonth(), fromIso.getDate(), fromIso.getHours()]).toEqual([2026, 9, 21, 12]);

        const fromUnpadded = DateUtil.toLocalNoon('2026-9-5');
        expect([fromUnpadded.getFullYear(), fromUnpadded.getMonth(), fromUnpadded.getDate(), fromUnpadded.getHours()]).toEqual([2026, 8, 5, 12]);

        for (const year of [-1, 0, 99, 10000]) {
            const seed = new Date(2000, 0, 2, 12);
            seed.setFullYear(year);

            const str    = DateUtil.convertToyyyymmdd(seed),
                  parsed = DateUtil.toLocalNoon(str);

            expect([parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), parsed.getHours()]).toEqual([year, 0, 2, 12])
        }

        expect(Number.isNaN(DateUtil.toLocalNoon('not-a-date').getTime())).toBe(true)
    })
});
