/**
 * @file test/playwright/unit/data/StoreTrackedRead.spec.mjs
 * @summary Covers `Neo.data.Store#readFields` (non-hydrating one-shot field snapshot),
 * `Neo.data.Store#readField` (Store-by-key tracked read under held membership),
 * settled first-run `Store#updateRows` sort/filter witnesses across all 4 write origins
 * (`local`, `history`, `hydrate`, `sync`) including pre-publication refusal, replay, and
 * `setSilent()`, plus the two Calendar consumer acceptance controls.
 *
 * @see Neo.data.Store#readFields
 * @see Neo.data.Store#readField
 * @see Neo.data.Store#updateRows
 * @see Neo.data.RecordFactory#readField
 */
import {setup} from '../../setup.mjs';

setup({appConfig: {name: 'StoreTrackedReadTest'}});

import {test, expect} from '@playwright/test';
import {internalId}   from '../../../../src/core/ConfigSymbols.mjs';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Config         from '../../../../src/core/Config.mjs';
import Effect         from '../../../../src/core/Effect.mjs';
import EffectManager  from '../../../../src/core/EffectManager.mjs';
import DealStore      from '../../../../examples/board/salesPipeline/DealStore.mjs';
import EventsStore    from '../../../../src/calendar/store/Events.mjs';
import Model          from '../../../../src/data/Model.mjs';
import RecordFactory  from '../../../../src/data/RecordFactory.mjs';
import StateProvider  from '../../../../src/state/Provider.mjs';
import Store          from '../../../../src/data/Store.mjs';
import StoreHistory   from '../../../../src/data/StoreHistory.mjs';
import DateUtil       from '../../../../src/util/Date.mjs';

test.describe('Neo.data.Store non-hydrating re-read, by-key tracked read, and settled updateRows witness', () => {
    let owned, cleanups;

    test.beforeEach(() => {
        owned    = [];
        cleanups = []
    });

    test.afterEach(async () => {
        cleanups.reverse().forEach(fn => fn());
        owned.reverse().forEach(instance => instance && !instance.isDestroyed && instance.destroy());
        await Promise.resolve();
        expect(EffectManager.pauseCounter).toBe(0);
        expect(EffectManager.isFlushing()).toBe(false);
        expect(EffectManager.afterFlushHooks.size).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().liveObservers).toBe(0);
        expect(RecordFactory.getTrackedFieldStats().pendingSweepPoints).toBe(0)
    });

    const track = instance => {
        owned.push(instance);
        return instance
    };

    const ids = store => store.items.map(item => item.id);

    const timeFormatter = new Intl.DateTimeFormat('en-US', {
        hour  : '2-digit',
        hour12: false,
        minute: '2-digit'
    });

    const computeEventLimits = ({endDate, startDate}, minimumEventDuration=30) => {
        const end   = new Date(endDate.valueOf()),
              start = new Date(startDate.valueOf());

        end.setMinutes(end.getMinutes() - minimumEventDuration);
        start.setMinutes(start.getMinutes() + minimumEventDuration);

        return {
            endMax  : '24:00',
            endMin  : timeFormatter.format(start),
            startMax: timeFormatter.format(end),
            startMin: '00:00'
        }
    };

    const createCalendarEventsStore = () => track(Neo.create(EventsStore, {
        data: [{
            allDay     : false,
            calendarId : 1,
            description: 'Initial sync notes',
            endDate    : new Date(2026, 4, 13, 10, 0),
            id         : 101,
            startDate  : new Date(2026, 4, 13, 9, 0),
            title      : 'Team Sync'
        }, {
            allDay     : false,
            calendarId : 2,
            description: 'Afternoon sync notes',
            endDate    : new Date(2026, 4, 13, 15, 30),
            id         : 102,
            startDate  : new Date(2026, 4, 13, 14, 0),
            title      : 'Team Sync'
        }]
    }));

    test('readFields returns a detached plain copy without hydrating raw rows, catches setSilent, and handles filtered/absent keys', async () => {
        // 1. Euclid's DealStore north-gardens raw unwatched 7000 control
        const dealStore = track(Neo.create(DealStore, {
            autoInitRecords: false,
            history        : {module: StoreHistory}
        }));

        await dealStore.ready();

        const rawNorth   = dealStore.getRow('north-gardens'),
              northToken = dealStore.captureMembership('north-gardens');

        expect(RecordFactory.isRecord(rawNorth), 'north-gardens starts raw').toBe(false);

        dealStore.updateRows([{key: 'north-gardens', values: {amount: 7000}}]);

        const amountSnap = dealStore.readFields('north-gardens', ['amount']);

        expect(amountSnap).toEqual({amount: 7000});
        expect(Object.keys(amountSnap)).toEqual(['amount']);
        expect(Object.getPrototypeOf(amountSnap)).toBe(Object.prototype);
        expect(RecordFactory.isRecord(amountSnap)).toBe(false);
        expect(amountSnap).not.toBe(rawNorth);
        expect(dealStore.getRow('north-gardens'), 'held row stays the exact same object reference').toBe(rawNorth);
        expect(RecordFactory.isRecord(dealStore.getRow('north-gardens')), 'held row remains raw').toBe(false);
        expect(dealStore.hasMembership('north-gardens', northToken)).toBe(true);

        // Mutating the returned copy never mutates the Store row
        amountSnap.amount = 99999;
        expect(rawNorth.amount).toBe(7000);
        expect(dealStore.readFields('north-gardens', ['amount'])).toEqual({amount: 7000});

        // Virtual fields resolve on raw rows without hydrating or mutating the raw row
        const virtualSnap = dealStore.readFields('north-gardens', ['amount', 'dealAmountText']);

        expect(virtualSnap).toEqual({amount: 7000, dealAmountText: '$7,000'});
        expect(RecordFactory.isRecord(dealStore.getRow('north-gardens'))).toBe(false);
        expect(Object.hasOwn(rawNorth, 'dealAmountText')).toBe(false);

        // Single-string, Set, and empty fieldNames inputs
        expect(dealStore.readFields('north-gardens', 'amount')).toEqual({amount: 7000});
        expect(dealStore.readFields('north-gardens', new Set(['amount', 'owner']))).toEqual({amount: 7000, owner: 'Blake'});
        expect(dealStore.readFields('north-gardens', [])).toEqual({});

        // Filtered-out raw row stays accessible through held membership without hydration
        dealStore.filters = [{property: 'status', value: 'proposal'}];
        expect(dealStore.get('north-gardens'), 'filtered row absent from visible get()').toBeNull();
        expect(dealStore.readFields('north-gardens', ['amount'])).toEqual({amount: 7000});
        expect(dealStore.getRow('north-gardens')).toBe(rawNorth);
        expect(RecordFactory.isRecord(dealStore.getRow('north-gardens'))).toBe(false);
        dealStore.clearFilters();

        // 2. Hydrated row: plain copy !== record, and setSilent() stays silent to tracked Effect while caught by readFields
        const cedar       = dealStore.get('cedar-library'),
              trackedSeen = [];

        const trackedEffect = track(new Effect(() => {
            trackedSeen.push(dealStore.readField('cedar-library', 'amount'))
        }));

        expect(trackedEffect.dependencies.size, 'Store#readField registers only the tracked field point').toBe(1);
        expect(trackedSeen).toEqual([10000]);

        cedar.setSilent({amount: 14500});
        expect(trackedSeen, 'setSilent() triggers 0 tracked-reader runs').toEqual([10000]);

        const cedarSnap = dealStore.readFields('cedar-library', ['amount', 'owner']);

        expect(cedarSnap).toEqual({amount: 14500, owner: 'Avery'});
        expect(cedarSnap).not.toBe(cedar);
        expect(RecordFactory.isRecord(cedarSnap)).toBe(false);

        cedarSnap.amount = 1;
        expect(cedar.amount, 'mutating copy does not mutate live Record').toBe(14500);
        trackedEffect.destroy();

        // 3. Calling readFields inside an active Effect registers 0 dependencies and allocates 0 tracked points
        await Promise.resolve();
        const statsBefore = RecordFactory.getTrackedFieldStats(),
              effectSnaps = [];

        const oneShotEffect = track(new Effect(() => {
            effectSnaps.push(dealStore.readFields('north-gardens', ['amount']));
            effectSnaps.push(dealStore.readFields('cedar-library', ['amount']))
        }));

        expect(oneShotEffect.dependencies.size).toBe(0);
        expect(effectSnaps).toEqual([{amount: 7000}, {amount: 14500}]);
        expect(RecordFactory.getTrackedFieldStats()).toEqual(statsBefore);
        oneShotEffect.destroy();

        // 4. Detached cloning of Date, Array, nested fields, conversions, defaults, and canonical key lookup
        const richStore = track(Neo.create(Store, {
            autoInitRecords: false,
            model          : {
                module: Model,
                fields: [
                    {name: 'id',      type: 'Integer'},
                    {name: 'when',    type: 'Date'},
                    {name: 'tags',    type: 'Array'},
                    {name: 'scaled',  type: 'Integer', convert: value => Number(value) * 10},
                    {name: 'fallback', type: 'String', defaultValue: 'unset'},
                    {name: 'details', fields: [{name: 'city', type: 'String'}]}
                ]
            },
            data: [{
                id     : 1,
                when   : '2026-05-13T09:00:00.000Z',
                tags   : ['alpha'],
                scaled : 4,
                details: {city: 'Berlin'}
            }]
        }));

        const rawRich = richStore.getRow(1),
              rawSnap = richStore.readFields('1', ['when', 'tags', 'scaled', 'fallback', 'details.city', 'details']);

        expect(rawSnap.when).toBeInstanceOf(Date);
        expect(rawSnap.when.toISOString()).toBe('2026-05-13T09:00:00.000Z');
        expect(rawSnap.tags).toEqual(['alpha']);
        expect(rawSnap.scaled).toBe(40);
        expect(rawSnap.fallback).toBe('unset');
        expect(rawSnap['details.city']).toBe('Berlin');
        expect(rawSnap.details).toEqual({city: 'Berlin'});
        expect(RecordFactory.isRecord(richStore.getRow(1)), 'rich raw row stays raw').toBe(false);

        rawSnap.tags.push('mutated');
        rawSnap.details.city = 'Paris';
        rawSnap.when.setUTCFullYear(2030);
        expect(rawRich.tags).toEqual(['alpha']);
        expect(rawRich.details.city).toBe('Berlin');

        const hydratedRich = richStore.get(1),
              hydSnap      = richStore.readFields('1', ['when', 'tags', 'details.city', 'details']);

        expect(hydSnap.when).toBeInstanceOf(Date);
        expect(hydSnap.when).not.toBe(hydratedRich.when);
        expect(hydSnap.tags).not.toBe(hydratedRich.tags);
        expect(hydSnap['details.city']).toBe('Berlin');
        expect(hydSnap.details).toEqual({city: 'Berlin'});

        hydSnap.when.setUTCFullYear(2031);
        hydSnap.tags.push('mutated');
        hydSnap.details.city = 'Vienna';
        expect(hydratedRich.when.getUTCFullYear()).toBe(2026);
        expect(hydratedRich.tags).toEqual(['alpha']);
        expect(hydratedRich['details.city']).toBe('Berlin');

        // 5. Missing, removed, null/undefined keys and destroyed Store return null
        expect(dealStore.readFields('non-existent', ['amount'])).toBeNull();
        expect(dealStore.readFields(null, ['amount'])).toBeNull();
        expect(dealStore.readFields(undefined, ['amount'])).toBeNull();

        dealStore.remove('north-gardens');
        expect(dealStore.readFields('north-gardens', ['amount'])).toBeNull();

        dealStore.destroy();
        expect(dealStore.readFields('cedar-library', ['amount'])).toBeNull()
    });

    test('readField resolves held rows across hydration, filtering, and JSON / spread-copy replacements', async () => {
        // 1. Hydration and filtering preserve held membership and tracked-point identity
        const store      = track(Neo.create(DealStore, {autoInitRecords: false})),
              rawNorth   = store.getRow('north-gardens'),
              northToken = store.captureMembership('north-gardens');

        await store.ready();

        // Untracked readField outside Effect reads resolved value without hydrating or allocating points
        expect(store.readField('north-gardens', 'amount')).toBe(9000);
        expect(store.readField('north-gardens', 'dealAmountText')).toBe('$9,000');
        expect(RecordFactory.isRecord(store.getRow('north-gardens'))).toBe(false);
        expect(store.getRow('north-gardens')).toBe(rawNorth);
        expect(RecordFactory.getTrackedFieldStats().livePoints).toBe(0);
        expect(store.readField('missing-key', 'amount')).toBeUndefined();

        // Tracked readField inside an Effect hydrates raw row, preserves membership, and registers 1 dependency
        const northSeen   = [],
              northEffect = track(new Effect(() => {
                  northSeen.push(store.readField('north-gardens', 'amount'))
              }));

        const hydratedNorth = store.getRow('north-gardens');

        expect(RecordFactory.isRecord(hydratedNorth)).toBe(true);
        expect(store.hasMembership('north-gardens', northToken), 'hydration preserves held membership').toBe(true);
        expect(northEffect.dependencies.size).toBe(1);
        expect(northSeen).toEqual([9000]);

        const statsAfterHydrate = RecordFactory.getTrackedFieldStats();

        // Filtering hides the row from visible items while preserving membership and tracked point
        store.filters = [{property: 'status', value: 'proposal'}];
        expect(store.get('north-gardens')).toBeNull();
        expect(store.getRow('north-gardens')).toBe(hydratedNorth);
        expect(store.hasMembership('north-gardens', northToken), 'filtering preserves held membership').toBe(true);

        store.updateRows([{key: 'north-gardens', values: {amount: 7500}}]);
        expect(northSeen).toEqual([9000, 7500]);
        expect(RecordFactory.getTrackedFieldStats().createdPoints).toBe(statsAfterHydrate.createdPoints);
        expect(RecordFactory.getTrackedFieldStats().createdObservers).toBe(statsAfterHydrate.createdObservers);

        // Tracked readField on an ALREADY filtered-out raw row hydrates in allItems without leaking into visible items
        const rawMaple   = store.getRow('maple-gallery'),
              mapleToken = store.captureMembership('maple-gallery'),
              mapleSeen  = [];

        expect(RecordFactory.isRecord(rawMaple)).toBe(false);

        const mapleEffect = track(new Effect(() => {
            mapleSeen.push(store.readField('maple-gallery', 'amount'))
        }));

        const hydratedMaple = store.getRow('maple-gallery');

        expect(RecordFactory.isRecord(hydratedMaple)).toBe(true);
        expect(store.get('maple-gallery'), 'hidden hydration does not leak into visible projection').toBeNull();
        expect(store.hasMembership('maple-gallery', mapleToken)).toBe(true);
        expect(mapleSeen).toEqual([6000]);

        store.updateRows([{key: 'maple-gallery', values: {amount: 6400}}]);
        expect(mapleSeen).toEqual([6000, 6400]);

        // Clearing filters restores the exact same hydrated Record into visible items
        store.clearFilters();
        expect(store.get('maple-gallery')).toBe(hydratedMaple);
        expect(store.hasMembership('maple-gallery', mapleToken)).toBe(true);

        northEffect.destroy();
        mapleEffect.destroy();
        store.destroy();
        await Promise.resolve();

        // 2. Euclid's JSON-copy and {...row} spread-copy replacement controls
        for (const mode of ['json-copy', 'spread-copy']) {
            const replaceStore = track(Neo.create(DealStore, {autoInitRecords: false}));

            await replaceStore.ready();

            const initialRaw = replaceStore.getRow('north-gardens'),
                  token1     = replaceStore.captureMembership('north-gardens'),
                  seenFirst  = [];

            const firstEffect = track(new Effect(() => {
                seenFirst.push(replaceStore.readField('north-gardens', 'amount'))
            }));

            const retired = replaceStore.getRow('north-gardens');

            expect(RecordFactory.isRecord(retired), mode).toBe(true);
            expect(replaceStore.hasMembership('north-gardens', token1), mode).toBe(true);
            expect(seenFirst, mode).toEqual([9000]);

            firstEffect.destroy();
            await Promise.resolve();
            expect(RecordFactory.getTrackedFieldStats().livePoints, mode).toBe(0);

            const copy = mode === 'json-copy'
                ? JSON.parse(JSON.stringify(initialRaw))
                : {...initialRaw, [internalId]: retired[internalId]};

            replaceStore.remove('north-gardens');
            expect(replaceStore.hasMembership('north-gardens', token1), `${mode}: removal expires membership`).toBe(false);
            expect(replaceStore.readFields('north-gardens', ['amount']), mode).toBeNull();
            expect(replaceStore.readField('north-gardens', 'amount'), mode).toBeUndefined();

            replaceStore.add(copy, false);
            const rawReplacement = replaceStore.getRow('north-gardens'),
                  token2         = replaceStore.captureMembership('north-gardens');

            expect(replaceStore.hasMembership('north-gardens', token1), `${mode}: replacement never matches expired token`).toBe(false);
            expect(replaceStore.hasMembership('north-gardens', token2), mode).toBe(true);
            expect(RecordFactory.isRecord(rawReplacement), mode).toBe(false);

            // Write 7000 to raw replacement, verify readFields keeps it raw and same reference
            replaceStore.updateRows([{key: 'north-gardens', values: {amount: 7000}}]);
            expect(replaceStore.readFields('north-gardens', ['amount']), mode).toEqual({amount: 7000});
            expect(replaceStore.getRow('north-gardens'), mode).toBe(rawReplacement);
            expect(RecordFactory.isRecord(replaceStore.getRow('north-gardens')), mode).toBe(false);

            // Attach tracked reader to replacement via Store#readField
            const seenReplacement   = [],
                  replacementEffect = track(new Effect(() => {
                      seenReplacement.push(replaceStore.readField('north-gardens', 'amount'))
                  }));

            const replacement = replaceStore.getRow('north-gardens');

            expect(RecordFactory.isRecord(replacement), mode).toBe(true);
            expect(replacement, mode).not.toBe(retired);
            expect(replaceStore.hasMembership('north-gardens', token2), mode).toBe(true);

            if (mode === 'spread-copy') {
                expect(replacement[internalId], 'spread copy carries identical internalId symbol').toBe(retired[internalId])
            } else {
                expect(replacement[internalId], 'JSON copy receives fresh internalId symbol').not.toBe(retired[internalId])
            }

            expect(seenReplacement, mode).toEqual([7000]);

            // Writing to the retired record triggers 0 callbacks on the replacement's tracked reader
            retired.amount = 3333;
            expect(seenReplacement, `${mode}: retired record write triggers 0 callbacks`).toEqual([7000]);
            expect(replacement.amount, mode).toBe(7000);

            // Writing to the replacement triggers 1 callback
            replacement.amount = 7100;
            expect(seenReplacement, `${mode}: replacement write triggers 1 callback`).toEqual([7000, 7100]);

            replacementEffect.destroy();
            replaceStore.destroy();
            await Promise.resolve()
        }

        // 3. Re-running a live Effect across a spread-copy replacement rebinds to the new instance and drops the retired record
        const rebindStore = track(Neo.create(DealStore, {autoInitRecords: false}));

        await rebindStore.ready();

        const rawBefore   = rebindStore.getRow('north-gardens'),
              epochConfig = new Config(0),
              rebindSeen  = [];

        const rebindEffect = track(new Effect(() => {
            const epoch = epochConfig.get();

            rebindSeen.push([epoch, rebindStore.readField('north-gardens', 'amount')])
        }));

        const oldRec = rebindStore.getRow('north-gardens');

        expect(rebindSeen).toEqual([[0, 9000]]);

        rebindStore.remove('north-gardens');
        rebindStore.add({...rawBefore, [internalId]: oldRec[internalId], amount: 8800}, false);
        epochConfig.set(1);
        await Promise.resolve();

        const newRec = rebindStore.getRow('north-gardens');

        expect(newRec).not.toBe(oldRec);
        expect(newRec[internalId]).toBe(oldRec[internalId]);
        expect(rebindSeen).toEqual([[0, 9000], [1, 8800]]);
        expect(RecordFactory.getTrackedFieldStats().liveObservers, 'retired record observer swept').toBe(1);
        expect(RecordFactory.getTrackedFieldStats().livePoints, 'retired record point swept').toBe(1);

        oldRec.amount = 1234;
        expect(rebindSeen, 'retired record write wakes nothing').toHaveLength(2);

        newRec.amount = 8900;
        expect(rebindSeen).toEqual([[0, 9000], [1, 8800], [1, 8900]]);
        rebindEffect.destroy()
    });

    test('Store#updateRows real-reader witness runs once on settled sort/filter order across all 4 origins, refusal, replay, and setSilent', async () => {
        // 1. Descending sort-order witness across local, history (undo/redo), hydrate, and sync (Euclid 20848075)
        const store = track(Neo.create(Store, {
            autoInitRecords: true,
            history        : {module: StoreHistory},
            sorters        : [{direction: 'DESC', property: 'score', reapplyOnRecordChange: true}],
            model          : {
                module: Model,
                fields: [
                    {name: 'id',    type: 'Integer'},
                    {name: 'score', type: 'Integer'},
                    {name: 'grade', convert: value => {
                        if (value === 'refused') throw new Error('refused grade');
                        return value
                    }}
                ]
            },
            data: [
                {id: 1, score: 10, grade: 'A'},
                {id: 2, score: 20, grade: 'B'}
            ]
        }));

        await store.ready();
        expect(ids(store)).toEqual([2, 1]);

        const row1        = store.get(1),
              provider    = track(Neo.create(StateProvider, {data: {row1}})),
              recordRuns  = [],
              storeRuns   = [],
              coexistRuns = [],
              timeline    = [];

        track(new Effect(() => {
            const score = RecordFactory.readField(row1, 'score'),
                  order = ids(store);

            recordRuns.push({isUpdatingRows: store.isUpdatingRows, order, score});
            timeline.push(['effect:record', score, order, store.isUpdatingRows])
        }));

        track(new Effect(() => {
            const score = store.readField(1, 'score'),
                  order = ids(store);

            storeRuns.push({isUpdatingRows: store.isUpdatingRows, order, score});
            timeline.push(['effect:store', score, order, store.isUpdatingRows])
        }));

        track(new Effect(() => {
            const providerScore = provider.getData('row1.score'),
                  readerScore   = store.readField(1, 'score'),
                  order         = ids(store);

            coexistRuns.push({isUpdatingRows: store.isUpdatingRows, order, providerScore, readerScore});
            timeline.push(['effect:coexist', providerScore, readerScore, order, store.isUpdatingRows])
        }));

        store.on('rowsChange', data => {
            timeline.push(['rowsChange', row1.score, ids(store), store.isUpdatingRows, data.origin])
        });

        const clearLogs = () => {
            recordRuns.length  = 0;
            storeRuns.length   = 0;
            coexistRuns.length = 0;
            timeline.length    = 0
        };

        const assertSettledTimeline = (score, order, origin) => {
            expect(timeline).toHaveLength(4);
            expect(timeline[3]).toEqual(['rowsChange', score, order, false, origin]);
            expect(timeline.slice(0, 3)).toEqual(expect.arrayContaining([
                ['effect:record',  score,        order, false],
                ['effect:store',   score,        order, false],
                ['effect:coexist', score, score, order, false]
            ]))
        };

        // Origin 1: local (row 1 score 10 -> 30 moves [2, 1] -> [1, 2])
        clearLogs();
        store.updateRows([{key: 1, values: {score: 30}}]);

        expect(recordRuns, 'local: first and only run sees settled [1, 2], never old [2, 1]').toEqual([
            {isUpdatingRows: false, order: [1, 2], score: 30}
        ]);
        expect(storeRuns).toEqual([
            {isUpdatingRows: false, order: [1, 2], score: 30}
        ]);
        expect(coexistRuns, 'local: Provider + tracked reader coexist in one settled run').toEqual([
            {isUpdatingRows: false, order: [1, 2], providerScore: 30, readerScore: 30}
        ]);
        assertSettledTimeline(30, [1, 2], 'local');

        // Origin 2: history undo (row 1 score 30 -> 10 moves [1, 2] -> [2, 1])
        clearLogs();
        expect(store.history.undo()).toEqual({status: 'committed'});

        expect(recordRuns, 'history undo: first and only run sees settled [2, 1]').toEqual([
            {isUpdatingRows: false, order: [2, 1], score: 10}
        ]);
        expect(storeRuns).toEqual([
            {isUpdatingRows: false, order: [2, 1], score: 10}
        ]);
        expect(coexistRuns, 'history undo: Provider + tracked reader coexist in one settled run').toEqual([
            {isUpdatingRows: false, order: [2, 1], providerScore: 10, readerScore: 10}
        ]);
        assertSettledTimeline(10, [2, 1], 'history');

        // Origin 2b: history redo (row 1 score 10 -> 30 moves [2, 1] -> [1, 2])
        clearLogs();
        expect(store.history.redo()).toEqual({status: 'committed'});

        expect(recordRuns, 'history redo: first and only run sees settled [1, 2]').toEqual([
            {isUpdatingRows: false, order: [1, 2], score: 30}
        ]);
        expect(storeRuns).toEqual([
            {isUpdatingRows: false, order: [1, 2], score: 30}
        ]);
        expect(coexistRuns).toEqual([
            {isUpdatingRows: false, order: [1, 2], providerScore: 30, readerScore: 30}
        ]);
        assertSettledTimeline(30, [1, 2], 'history');

        // Origin 3: hydrate (row 1 score 30 -> 5 moves [1, 2] -> [2, 1])
        clearLogs();
        store.runWithWriteOrigin('hydrate', () => {
            store.updateRows([{key: 1, values: {score: 5}}])
        });

        expect(recordRuns, 'hydrate: first and only run sees settled [2, 1]').toEqual([
            {isUpdatingRows: false, order: [2, 1], score: 5}
        ]);
        expect(storeRuns).toEqual([
            {isUpdatingRows: false, order: [2, 1], score: 5}
        ]);
        expect(coexistRuns).toEqual([
            {isUpdatingRows: false, order: [2, 1], providerScore: 5, readerScore: 5}
        ]);
        assertSettledTimeline(5, [2, 1], 'hydrate');

        // Origin 4: sync (row 1 score 5 -> 40 moves [2, 1] -> [1, 2])
        clearLogs();
        store.runWithWriteOrigin('sync', () => {
            store.updateRows([{key: 1, values: {score: 40}}])
        });

        expect(recordRuns, 'sync: first and only run sees settled [1, 2]').toEqual([
            {isUpdatingRows: false, order: [1, 2], score: 40}
        ]);
        expect(storeRuns).toEqual([
            {isUpdatingRows: false, order: [1, 2], score: 40}
        ]);
        expect(coexistRuns).toEqual([
            {isUpdatingRows: false, order: [1, 2], providerScore: 40, readerScore: 40}
        ]);
        assertSettledTimeline(40, [1, 2], 'sync');

        // Pre-publication refusal A (converter throws) -> 0 Effect wakes, order & values intact
        clearLogs();
        expect(() => store.updateRows([
            {key: 1, values: {score: 1}},
            {key: 2, values: {grade: 'refused'}}
        ])).toThrow('refused grade');

        expect(recordRuns, 'converter refusal wakes 0 Effects').toEqual([]);
        expect(storeRuns).toEqual([]);
        expect(coexistRuns).toEqual([]);
        expect(timeline).toEqual([]);
        expect(ids(store)).toEqual([1, 2]);
        expect(row1.score).toBe(40);

        // Pre-publication refusal B ({seal} throws) -> 0 Effect wakes, order & values intact
        clearLogs();
        expect(() => store.updateRows([
            {key: 1, values: {score: 2}}
        ], {
            seal: () => {
                throw new Error('seal refused')
            }
        })).toThrow('seal refused');

        expect(recordRuns, 'seal refusal wakes 0 Effects').toEqual([]);
        expect(storeRuns).toEqual([]);
        expect(coexistRuns).toEqual([]);
        expect(timeline).toEqual([]);
        expect(ids(store)).toEqual([1, 2]);
        expect(row1.score).toBe(40);

        // Replay after refusals succeeds once on settled order
        clearLogs();
        expect(store.updateRows([{key: 1, values: {score: 8}}])).toEqual({errors: [], missing: []});

        expect(recordRuns, 'replay after refusal runs once on settled [2, 1]').toEqual([
            {isUpdatingRows: false, order: [2, 1], score: 8}
        ]);
        expect(storeRuns).toEqual([
            {isUpdatingRows: false, order: [2, 1], score: 8}
        ]);
        expect(coexistRuns).toEqual([
            {isUpdatingRows: false, order: [2, 1], providerScore: 8, readerScore: 8}
        ]);

        // Silent write on live sorted store: 0 tracked runs, immediately visible to explicit readFields
        clearLogs();
        row1.setSilent({score: 99});
        expect(recordRuns, 'setSilent() triggers 0 Effect runs').toEqual([]);
        expect(storeRuns).toEqual([]);
        expect(coexistRuns).toEqual([]);
        expect(store.readFields(1, ['score'])).toEqual({score: 99});

        // 2. Combined sort + filter reapplication with real tracked reader alongside store.items and store.count
        const filteredStore = track(Neo.create(Store, {
            autoInitRecords: false,
            history        : {module: StoreHistory},
            filters        : [{property: 'active', value: true, reapplyOnRecordChange: true}],
            sorters        : [{direction: 'DESC', property: 'score', reapplyOnRecordChange: true}],
            model          : {
                module: Model,
                fields: [
                    {name: 'id',     type: 'Integer'},
                    {name: 'score',  type: 'Integer'},
                    {name: 'active', type: 'Boolean'}
                ]
            },
            data: [
                {id: 1, score: 10, active: true},
                {id: 2, score: 25, active: false},
                {id: 3, score: 20, active: true},
                {id: 4, score: 30, active: true}
            ]
        }));

        await filteredStore.ready();
        expect(ids(filteredStore)).toEqual([4, 3, 1]);

        const combinedRuns = [];

        track(new Effect(() => {
            const score = filteredStore.readField(1, 'score'),
                  count = filteredStore.count,
                  order = ids(filteredStore);

            combinedRuns.push({count, isUpdatingRows: filteredStore.isUpdatingRows, order, score})
        }));

        combinedRuns.length = 0;

        filteredStore.updateRows([
            {key: 1, values: {score: 50}},
            {key: 2, values: {active: true}},
            {key: 4, values: {active: false}}
        ]);

        expect(combinedRuns, 'combined field + filter + sort batch runs once with settled projection').toEqual([
            {count: 3, isUpdatingRows: false, order: [1, 2, 3], score: 50}
        ]);
        expect(RecordFactory.isRecord(filteredStore.getRow(2)), 'unwatched row 2 stayed raw').toBe(false);
        expect(RecordFactory.isRecord(filteredStore.getRow(4)), 'unwatched hidden row 4 stayed raw').toBe(false);

        combinedRuns.length = 0;
        expect(filteredStore.history.undo()).toEqual({status: 'committed'});
        expect(combinedRuns, 'history undo of combined sort + filter batch runs once on settled [4, 3, 1]').toEqual([
            {count: 3, isUpdatingRows: false, order: [4, 3, 1], score: 10}
        ])
    });

    test('Calendar consumer control A: final action re-read sees valid host interval after both record.set and record.setSilent', async () => {
        for (const hostPath of ['set', 'setSilent']) {
            const store = createCalendarEventsStore();

            await store.ready();

            const record102 = store.get(102);

            // Initial user edit on 102: start moves to 14:15 -> limits 15:00 / 14:45
            record102.startDate = new Date(2026, 4, 13, 14, 15);

            let displayedLimits = null,
                effectRuns      = 0;

            const limitsEffect = track(new Effect(() => {
                const startDate = store.readField(102, 'startDate'),
                      endDate   = store.readField(102, 'endDate');

                store.readField(102, 'description');
                effectRuns++;
                displayedLimits = computeEventLimits({endDate, startDate})
            }));

            expect(effectRuns, hostPath).toBe(1);
            expect(displayedLimits, hostPath).toEqual({
                endMax  : '24:00',
                endMin  : '14:45',
                startMax: '15:00',
                startMin: '00:00'
            });

            // Host moves the SAME instance (record 102) to tomorrow 11:00-12:00
            const tomorrowStart = new Date(2026, 4, 14, 11, 0),
                  tomorrowEnd   = new Date(2026, 4, 14, 12, 0),
                  hostPayload   = {
                      description: `Moved via ${hostPath}`,
                      endDate    : tomorrowEnd,
                      startDate  : tomorrowStart
                  };

            effectRuns = 0;

            if (hostPath === 'set') {
                record102.set(hostPayload);
                expect(effectRuns, 'record.set wakes tracked reader once with complete new pair').toBe(1);
                expect(displayedLimits).toEqual({
                    endMax  : '24:00',
                    endMin  : '11:30',
                    startMax: '11:30',
                    startMin: '00:00'
                })
            } else {
                record102.setSilent(hostPayload);
                expect(effectRuns, 'record.setSilent keeps tracked reader silent').toBe(0);
                expect(displayedLimits, 'stale displayed limits remain pre-move after setSilent').toEqual({
                    endMax  : '24:00',
                    endMin  : '14:45',
                    startMax: '15:00',
                    startMin: '00:00'
                })
            }

            // Final action boundary: re-read fresh fields before applying user's old 14:30 start choice
            const tryCommitStartTime = clock => {
                const fresh = store.readFields(102, ['startDate', 'endDate', 'description']);

                expect(fresh, hostPath).not.toBeNull();
                expect(fresh, hostPath).not.toBe(record102);
                expect(fresh.startDate, hostPath).not.toBe(record102.startDate);
                expect(fresh.endDate, hostPath).not.toBe(record102.endDate);

                const [hours, minutes] = clock.split(':').map(Number),
                      candidate        = DateUtil.clone(fresh.startDate);

                candidate.setHours(hours, minutes, 0, 0);

                if (fresh.endDate.valueOf() - candidate.valueOf() < 30 * 60 * 1000) {
                    return {accepted: false, fresh}
                }

                store.updateRows([{key: 102, values: {startDate: candidate}}]);
                return {accepted: true, fresh}
            };

            const rejected = tryCommitStartTime('14:30');

            expect(rejected.accepted, `${hostPath}: old 14:30 choice cannot invert tomorrow 11:00-12:00`).toBe(false);
            expect(rejected.fresh.startDate.getTime(), hostPath).toBe(tomorrowStart.getTime());
            expect(rejected.fresh.endDate.getTime(), hostPath).toBe(tomorrowEnd.getTime());
            expect(rejected.fresh.description, hostPath).toBe(`Moved via ${hostPath}`);

            // Record stayed intact at host's tomorrow 11:00-12:00 interval
            expect(record102.startDate.getTime(), hostPath).toBe(tomorrowStart.getTime());
            expect(record102.endDate.getTime(), hostPath).toBe(tomorrowEnd.getTime());
            expect(record102.description, hostPath).toBe(`Moved via ${hostPath}`);

            // Valid 11:15 edit passes fresh re-read validation and commits cleanly
            const accepted = tryCommitStartTime('11:15');

            expect(accepted.accepted, `${hostPath}: valid 11:15 edit succeeds`).toBe(true);
            expect(record102.startDate.getHours(), hostPath).toBe(11);
            expect(record102.startDate.getMinutes(), hostPath).toBe(15);
            expect(record102.endDate.getHours(), hostPath).toBe(12);
            expect(record102.endDate.getMinutes(), hostPath).toBe(0);

            limitsEffect.destroy();
            store.destroy();
            await Promise.resolve()
        }
    });

    test('Calendar consumer control B: first action after rebind once pending reads settle preserves rebound record limits', async () => {
        const store = createCalendarEventsStore();

        await store.ready();

        const record101 = store.get(101),
              record102 = store.get(102),
              activeKey = new Config(102),
              limits    = {endMin: null, startMax: null};

        let activeToken = store.captureMembership(102),
            effectRuns  = 0;

        const bindEffect = track(new Effect(() => {
            const key       = activeKey.get(),
                  startDate = store.readField(key, 'startDate'),
                  endDate   = store.readField(key, 'endDate');

            activeToken = store.captureMembership(key);
            effectRuns++;

            if (startDate && endDate) {
                const next = computeEventLimits({endDate, startDate});

                limits.startMax = next.startMax;
                limits.endMin   = next.endMin
            }
        }));

        expect(limits).toEqual({endMin: '14:30', startMax: '15:00'});

        // Simulate two pending async field-lookup deliveries spawned by editing 102 to 14:15
        let resolveStartField, resolveEndField;

        const pendingStartField = new Promise(resolve => {resolveStartField = resolve}),
              pendingEndField   = new Promise(resolve => {resolveEndField   = resolve});

        const applyAsyncLimitsFor = (key, token, computed) => Promise.all([
            pendingStartField.then(() => {
                if (activeKey.get() === key && activeToken === token && store.hasMembership(key, token)) {
                    limits.startMax = computed.startMax
                }
            }),
            pendingEndField.then(() => {
                if (activeKey.get() === key && activeToken === token && store.hasMembership(key, token)) {
                    limits.endMin = computed.endMin
                }
            })
        ]);

        // Step 1: Change 102 to 14:15 (producing 15:00 / 14:45) and queue pending async limit writes
        const token102 = activeToken;

        record102.startDate = new Date(2026, 4, 13, 14, 15);
        expect(limits).toEqual({endMin: '14:45', startMax: '15:00'});

        const pendingDelivery = applyAsyncLimitsFor(102, token102, {endMin: '14:45', startMax: '15:00'});

        // Step 2: Immediately rebind to record 101 (09:00-10:00 -> 09:30 / 09:30) before pending calls settle
        activeKey.set(101);
        await Promise.resolve();

        expect(limits, 'immediate rebind shows 101 limits 09:30 / 09:30').toEqual({
            endMin  : '09:30',
            startMax: '09:30'
        });
        expect(RecordFactory.getTrackedFieldStats().liveObservers, '102 observer swept after rebind').toBe(1);
        expect(RecordFactory.getTrackedFieldStats().livePoints, 'only 101 startDate + endDate remain live').toBe(2);

        // Step 3: Settle the pending async callbacks from 102 -> zero overwrite of 101 limits
        resolveStartField();
        resolveEndField();
        await pendingDelivery;

        expect(limits, 'settled pending reads from 102 must not overwrite 101 limits').toEqual({
            endMin  : '09:30',
            startMax: '09:30'
        });

        // Step 4: First action after pending calls settle re-reads 101 fresh and commits cleanly
        const fresh101 = store.readFields(activeKey.get(), ['startDate', 'endDate']);

        expect(computeEventLimits(fresh101)).toEqual({
            endMax  : '24:00',
            endMin  : '09:30',
            startMax: '09:30',
            startMin: '00:00'
        });

        const next101Start = DateUtil.clone(fresh101.startDate);

        next101Start.setHours(9, 15, 0, 0);
        store.updateRows([{key: 101, values: {startDate: next101Start}}]);

        expect(record101.startDate.getHours()).toBe(9);
        expect(record101.startDate.getMinutes()).toBe(15);
        expect(limits, 'first action on 101 updates 101 limits to 09:30 / 09:45').toEqual({
            endMin  : '09:45',
            startMax: '09:30'
        });
        expect(record102.startDate.getHours(), 'record 102 untouched at 14:15').toBe(14);
        expect(record102.startDate.getMinutes()).toBe(15);

        // Subsequent external write to 102 triggers 0 wakes on rebound 101 Effect
        const runsBefore102Edit = effectRuns;

        record102.startDate = new Date(2026, 4, 13, 14, 30);
        expect(effectRuns, 'rebound Effect ignores edits on prior record 102').toBe(runsBefore102Edit);

        bindEffect.destroy()
    })
});
