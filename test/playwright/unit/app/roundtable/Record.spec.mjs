/**
 * @file test/playwright/unit/app/roundtable/Record.spec.mjs
 * @summary Pins `Neo.app.roundtable.Record`: team-agnostic seat resolution, custom door and merge-seat roles,
 * empty-window handling, serialization, and direct compatibility with `Neo.canvas.RoundTable.index()`.
 */

import {setup} from '../../../setup.mjs';

setup({appConfig: {name: 'RoundTableRecordTest'}});

import {test, expect}   from '@playwright/test';
import Neo              from '../../../../../src/Neo.mjs';
import * as core        from '../../../../../src/core/_export.mjs';
import RoundTableRecord from '../../../../../src/app/roundtable/Record.mjs';
import renderer         from '../../../../../src/canvas/RoundTable.mjs';

const
    RoundTable = renderer.constructor,
    from       = '2026-12-18T00:00:00Z',
    to         = '2026-12-25T00:00:00Z';

test.describe('Neo.app.roundtable.Record — team-agnostic RoundTable v1 record composer', () => {
    test('folds a custom team roster without Neo-specific login parsing, custom door name, and mergeSeat fallback when mergedBy is absent', () => {
        const
            roster = new Map([
                ['alice-bot', {group: 'alpha', groupName: 'Alpha', name: 'Alice'}],
                ['bob-bot',   {group: 'beta',  groupName: 'Beta',  name: 'Bob'}]
            ]),
            pulls  = [
                {
                    author   : {bot: false, login: 'alice-bot'},
                    createdAt: '2026-12-19T10:00:00Z',
                    mergedAt : '2026-12-19T12:00:00Z',
                    mergedBy : null,
                    number   : 10,
                    reviews  : [{bot: false, login: 'bob-bot', state: 'APPROVED', submittedAt: '2026-12-19T11:00:00Z'}],
                    title    : 'Add shared fold'
                },
                {
                    author   : {bot: false, login: 'dev-human'},
                    createdAt: '2026-12-20T09:00:00Z',
                    mergedAt : '2026-12-20T10:00:00Z',
                    mergedBy : null,
                    number   : 11,
                    reviews  : [{bot: false, login: 'alice-bot', state: 'APPROVED', submittedAt: '2026-12-20T09:30:00Z'}],
                    title    : 'Polish layout'
                }
            ],
            record = RoundTableRecord.build({
                doorCaptionNoun: null,
                doorName       : 'Team',
                from,
                mergeSeat      : {id: 'merge', label: 'Human merges', name: 'Human'},
                pulls,
                seatOf         : login => roster.get(login) || null,
                to
            });

        expect(record.version).toBe(1);
        expect(record.repo).toBeUndefined();
        expect(record.caption).toBe('18–24 Dec 2026 · 2 reviews');
        expect(record.groups).toEqual([{id: 'alpha', name: 'Alpha'}, {id: 'beta', name: 'Beta'}]);
        expect(record.seats).toEqual([
            {group: 'alpha', id: 'alice-bot', kind: 'seat',  name: 'Alice'},
            {group: 'beta',  id: 'bob-bot',   kind: 'seat',  name: 'Bob'},
            {id: 'door',                      kind: 'door',  name: 'Team'},
            {id: 'merge',                     kind: 'merge', label: 'Human merges', name: 'Human'}
        ]);
        expect(record.items).toEqual([
            [10, 'Add shared fold', 0, null,        2040, 2160, [[1, 'A', 2100]]],
            [11, 'Polish layout',   2, 'dev-human', 3420, 3480, [[0, 'A', 3450]]]
        ]);
        expect(record.totals).toMatchObject({approvals: 2, contributors: 1, crossGroup: 1, maintainers: 2, merged: 2, reviews: 2, seatAuthored: 1});

        const indexed = RoundTable.index(record);

        expect(indexed).not.toBeNull();
        expect(indexed.count).toBe(2);
        expect(indexed.numbers).toEqual([10, 11])
    });

    test('produces a valid empty-window record accepted by RoundTable.index() and serialize()', () => {
        const
            record  = RoundTableRecord.build({doorCaptionNoun: null, from, mergeSeat: {name: 'Human'}, pulls: [], to}),
            indexed = RoundTable.index(record),
            text    = RoundTableRecord.serialize(record);

        expect(record).toMatchObject({
            caption: '18–24 Dec 2026 · 0 reviews',
            from   : '2026-12-18T00:00:00.000Z',
            groups : [],
            items  : [],
            seats  : [],
            to     : '2026-12-25T00:00:00.000Z',
            unit   : 'merged pull requests, one square each',
            version: 1
        });
        expect(indexed).not.toBeNull();
        expect(indexed.count).toBe(0);
        expect(indexed.days).toBe(7);
        expect(JSON.parse(text)).toEqual(record)
    });

    test('prefers observed mergedBy over mergeSeat fallback and attaches optional repo when provided', () => {
        const
            record  = RoundTableRecord.build({
                from,
                mergeSeat: {id: 'merge', label: 'Merge gate', name: 'Merge'},
                pulls    : [{
                    author   : {bot: false, login: 'jane'},
                    createdAt: '2026-12-19T10:00:00Z',
                    mergedAt : '2026-12-19T11:00:00Z',
                    mergedBy : 'owner',
                    number   : 1,
                    reviews  : [],
                    title    : 'Ship feature'
                }],
                repo     : 'acme/app',
                to
            }),
            indexed = RoundTable.index(record);

        expect(record.repo).toBe('acme/app');
        expect(record.caption).toBe('18–24 Dec 2026 · 0 reviews · 1 outside contributor · acme/app');
        expect(record.seats).toEqual([
            {id: 'door',  kind: 'door',  name: 'Contributors'},
            {id: 'owner', kind: 'merge', name: '@owner'}
        ]);
        expect(record.unit).toBe('merged pull request, one square each');
        expect(indexed).not.toBeNull();
        expect(indexed.count).toBe(1)
    });

    test('formats UTC window labels across same-month, cross-month, and single-day spans', () => {
        expect(RoundTableRecord.windowLabel('2026-11-13T00:00:00Z', '2026-11-20T00:00:00Z')).toBe('13–19 Nov 2026');
        expect(RoundTableRecord.windowLabel('2026-11-28T00:00:00Z', '2026-12-05T00:00:00Z')).toBe('28 Nov – 4 Dec 2026');
        expect(RoundTableRecord.windowLabel('2026-11-13T00:00:00Z', '2026-11-14T00:00:00Z')).toBe('13 Nov 2026')
    })
});
