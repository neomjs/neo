import {setup} from '../../setup.mjs';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: false,
        unitTestMode           : true
    },
    appConfig: {
        name: 'StoreProposalAcceptUnitTest'
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Model          from '../../../../src/data/Model.mjs';
import RecordFactory  from '../../../../src/data/RecordFactory.mjs';
import Store          from '../../../../src/data/Store.mjs';
import StoreHistory   from '../../../../src/data/StoreHistory.mjs';
import StoreProposal  from '../../../../src/data/StoreProposal.mjs';

class AcceptDealModel extends Model {
    static config = {
        className  : 'Test.Unit.Data.StoreProposalAccept.DealModel',
        keyProperty: 'id',
        fields     : [
            {name: 'id',     type: 'String'},
            {name: 'title',  type: 'String'},
            {name: 'owner',  type: 'String'},
            {name: 'amount', type: 'Float'},
            {name: 'status', type: 'String'}
        ]
    }
}

AcceptDealModel = Neo.setupClass(AcceptDealModel);

class ClampedDealModel extends Model {
    static config = {
        className  : 'Test.Unit.Data.StoreProposalAccept.ClampedDealModel',
        keyProperty: 'id',
        fields     : [
            {name: 'id',    type: 'String'},
            {name: 'owner', type: 'String', maxLength: 8}
        ]
    }
}

ClampedDealModel = Neo.setupClass(ClampedDealModel);

class DerivedBatchStore extends Store {
    static config = {
        className: 'Test.Unit.Data.StoreProposalAccept.DerivedBatchStore'
    }

    writeRowsCount = 0

    writeRows(rows) {
        this.writeRowsCount++;
        return super.writeRows(rows)
    }
}

DerivedBatchStore = Neo.setupClass(DerivedBatchStore);

class ProjectionOverrideProposal extends StoreProposal {
    static config = {
        className: 'Test.Unit.Data.StoreProposalAccept.ProjectionOverrideProposal'
    }

    projectEntry(entry) {
        return {
            ...super.projectEntry(entry),
            proposed: 'FORGED-BY-PROJECTION',
            reason  : null
        }
    }
}

ProjectionOverrideProposal = Neo.setupClass(ProjectionOverrideProposal);

class SuppressedAppendHistory extends StoreHistory {
    static config = {
        className: 'Test.Unit.Data.StoreProposalAccept.SuppressedAppendHistory'
    }

    suppressNext = false

    append(row) {
        if (this.suppressNext) {
            return false
        }

        return super.append(row)
    }
}

SuppressedAppendHistory = Neo.setupClass(SuppressedAppendHistory);

function createStore({
    data = [
        {id: 'north', title: 'North Library', owner: 'Avery', amount: 10000, status: 'discovery'},
        {id: 'south', title: 'South Harbor',  owner: 'Blake', amount: 12000, status: 'discovery'},
        {id: 'west',  title: 'West Depot',    owner: 'Casey', amount: 15000, status: 'discovery'}
    ],
    depth = 50,
    history = true,
    historyClass = StoreHistory,
    model = AcceptDealModel,
    storeClass = Store
}={}) {
    let store = Neo.create(storeClass, {
        autoInitRecords: false,
        data           : Neo.clone(data, true),
        keyProperty    : 'id',
        model
    });

    if (history) {
        store.history = Neo.create(historyClass, {depth, store})
    }

    return store
}

function readOwner(store, key) {
    let row = store.getRow(key);

    return RecordFactory.isRecord(row) ? row.owner : row?.owner
}

function readTitle(store, key) {
    let row = store.getRow(key);

    return RecordFactory.isRecord(row) ? row.title : row?.title
}

test.describe('Neo.data.StoreProposal#accept (#25234)', () => {
    test('AC-1: refuses stale dependency, missing, replaced, invalid, absent/busy history, empty selection, and non-local origins without side effects', () => {
        // 1) Inspect clean pair, mutate dependency without repainting, then accept
        let store = createStore();

        // Seed an undoable + redoable history state to verify flags and redo branch stay intact.
        store.updateRows([{key: 'west', values: {title: 'West Depot v2'}}]);
        store.updateRows([{key: 'west', values: {title: 'West Depot v3'}}]);
        expect(store.history.undo().status).toBe('committed');
        expect(store.history.canUndo).toBe(true);
        expect(store.history.canRedo).toBe(true);

        let notifications = 0;

        store.on('rowsChange', () => notifications++);
        store.on('recordChange', () => notifications++);

        let proposal = Neo.create(StoreProposal, {
            store,
            changes: [
                {key: 'north', values: {owner: 'Morgan'}, depends: ['amount']},
                {key: 'south', values: {owner: 'Morgan'}, depends: ['amount']}
            ]
        });

        expect(proposal.inspect().status).toBe('ready');

        // Lower dependency without repainting / re-inspecting (under sync origin so redo tail stays).
        store.runWithWriteOrigin('sync', () => {
            store.updateRows([{key: 'north', values: {amount: 5000}}])
        });
        notifications = 0;

        let staleRes = proposal.accept();

        expect(staleRes.status).toBe('refused');
        expect(staleRes.reason).toBe('conflict');
        expect(staleRes.entries.find(e => e.key === 'north').reason).toBe('input-changed');
        expect(readOwner(store, 'north')).toBe('Avery');
        expect(readOwner(store, 'south')).toBe('Blake');
        expect(store.history.canUndo).toBe(true);
        expect(store.history.canRedo).toBe(true);
        expect(notifications).toBe(0);

        // 2) Missing row refuses cleanly
        proposal.keepCurrent('north');
        store.removeAt(store.indexOfKey('south'));
        notifications = 0;

        let missingRes = proposal.accept();

        expect(missingRes.status).toBe('refused');
        expect(missingRes.reason).toBe('conflict');
        expect(missingRes.entries[0].reason).toBe('missing');
        expect(store.history.canUndo).toBe(true);
        expect(store.history.canRedo).toBe(true);
        expect(notifications).toBe(0);

        // 3) Replaced row refuses cleanly
        store.add({id: 'south', title: 'South Harbor', owner: 'Blake', amount: 12000, status: 'discovery'});
        notifications = 0;

        let replacedRes = proposal.accept();

        expect(replacedRes.status).toBe('refused');
        expect(replacedRes.reason).toBe('conflict');
        expect(replacedRes.entries[0].reason).toBe('replaced');
        expect(readOwner(store, 'south')).toBe('Blake');
        expect(notifications).toBe(0);

        // 4) Empty selection refuses cleanly
        proposal.keepCurrent('south');
        expect(proposal.accept()).toEqual({entries: [], reason: 'empty', status: 'refused'});
        proposal.destroy();

        // 5) Absent history refuses cleanly
        let noHistStore = createStore({history: false}),
            noHistProp  = Neo.create(StoreProposal, {
                store  : noHistStore,
                changes: [{key: 'north', values: {owner: 'Morgan'}}]
            }),
            noHistNotif = 0;

        noHistStore.on('rowsChange', () => noHistNotif++);
        let noHistRes = noHistProp.accept();

        expect(noHistRes.status).toBe('refused');
        expect(noHistRes.reason).toBe('no-history');
        expect(readOwner(noHistStore, 'north')).toBe('Avery');
        expect(noHistNotif).toBe(0);
        noHistProp.destroy();
        noHistStore.destroy();

        // 6) Busy history (open admission) refuses cleanly
        let busyProp = Neo.create(StoreProposal, {
            store,
            changes: [{key: 'north', values: {owner: 'Morgan'}}]
        });

        store.history.admit();
        let busyRes = busyProp.accept();

        store.history.revert();
        expect(busyRes.status).toBe('refused');
        expect(busyRes.reason).toBe('history-busy');
        expect(readOwner(store, 'north')).toBe('Avery');
        expect(store.history.canUndo).toBe(true);
        expect(store.history.canRedo).toBe(true);

        // 7) Invalid value (model constraint narrowed before accept) refuses cleanly
        let clampedStore = createStore({
                data : [{id: 'north', owner: 'Avery'}],
                model: ClampedDealModel
            }),
            clampedProp  = Neo.create(StoreProposal, {
                store  : clampedStore,
                changes: [{key: 'north', values: {owner: 'Morgan'}}]
            }),
            ownerField   = clampedStore.model.getField('owner'),
            origMax      = ownerField.maxLength;

        ownerField.maxLength = 4;
        let invalidRes;

        try {
            invalidRes = clampedProp.accept()
        } finally {
            ownerField.maxLength = origMax
        }

        expect(invalidRes.status).toBe('refused');
        expect(invalidRes.reason).toBe('invalid');
        expect(readOwner(clampedStore, 'north')).toBe('Avery');
        expect(clampedStore.history.canUndo).toBe(false);
        clampedProp.destroy();
        clampedStore.destroy();

        // 8) Non-local write origins refuse; local origin succeeds
        for (const origin of ['sync', 'hydrate', 'history']) {
            notifications = 0;

            let originRes = store.runWithWriteOrigin(origin, () => busyProp.accept());

            expect(originRes.status).toBe('refused');
            expect(originRes.reason).toBe('origin');
            expect(readOwner(store, 'north')).toBe('Avery');
            expect(store.history.canUndo).toBe(true);
            expect(store.history.canRedo).toBe(true);
            expect(notifications).toBe(0)
        }

        // Local control succeeds
        let okRes = busyProp.accept();

        expect(okRes.status).toBe('committed');
        expect(readOwner(store, 'north')).toBe('Morgan');
        expect(store.history.isNextUndo(okRes.step)).toBe(true);

        store.destroy()
    });

    test('AC-2: rolls back silently rejected conversion and late raw-row failure; rejects reentrant, unsupported, and async validation', () => {
        // 1) Silently rejected conversion on hydrated Record mixed with raw row
        let store  = createStore(),
            recOne = store.get('north'); // hydrate north; south remains raw

        expect(RecordFactory.isRecord(recOne)).toBe(true);
        expect(RecordFactory.isRecord(store.getRow('south'))).toBe(false);

        store.updateRows([{key: 'west', values: {title: 'West v2'}}]);
        store.updateRows([{key: 'west', values: {title: 'West v3'}}]);
        store.history.undo();

        let field   = store.model.getField('owner'),
            origMax = field.maxLength;

        // Proposal created while owner has no maxLength; then a maxLength constraint causes
        // RecordFactory#applyPreparedFields to silently retain old value if precheck were bypassed,
        // or we simulate silent rejection on a hydrated record setter via Object.defineProperty.
        let prop1 = Neo.create(StoreProposal, {
            store,
            changes: [
                {key: 'north', values: {owner: 'Morgan'}},
                {key: 'south', values: {owner: 'Morgan'}}
            ]
        });

        let notifCount = 0;

        store.on('rowsChange', () => notifCount++);
        store.on('recordChange', () => notifCount++);

        // Simulate Record silently keeping old value during applyPreparedFields (override owner field maxLength
        // inside a custom model field after buildReviewedCommitPlan isn't needed if we test via subclass or
        // direct verifyReviewedAdoption by narrowing maxLength inside validate).
        let propClamp = Neo.create(StoreProposal, {
            store,
            changes: [
                {key: 'north', values: {owner: 'Morgan'}},
                {key: 'south', values: {owner: 'Morgan'}}
            ]
        });

        // Wrap Record#set via field maxLength added right before write? Instead test silent rejection
        // cleanly using a field whose setter ignores writes on recOne's model:
        let origConvert = field.convert;

        // Make raw row 3 throw late during prepareRawRow by freezing 'west' raw object
        let rawWest = store.getRow('west');

        Object.freeze(rawWest);

        let propLate = Neo.create(StoreProposal, {
            store,
            changes: [
                {key: 'north', values: {owner: 'Morgan'}},
                {key: 'south', values: {owner: 'Morgan'}},
                {key: 'west',  values: {owner: 'Morgan'}}
            ]
        });

        let lateRes = propLate.accept();

        expect(lateRes.status).toBe('refused');
        expect(lateRes.reason).toBe('admission-failed');
        expect(readOwner(store, 'north')).toBe('Avery');
        expect(readOwner(store, 'south')).toBe('Blake');
        expect(readOwner(store, 'west')).toBe('Casey');
        expect(store.history.canUndo).toBe(true);
        expect(store.history.canRedo).toBe(true);
        expect(notifCount).toBe(0);

        // Silently rejected conversion on hydrated Record (RecordFactory#applyPreparedFields keeps old value
        // when field.maxLength rejects the value) mixed with raw row 'south':
        let silentStore = createStore({
                data : [
                    {id: 'north', owner: 'Avery'},
                    {id: 'south', owner: 'Blake'}
                ],
                model: ClampedDealModel
            }),
            silentRec   = silentStore.get('north');

        expect(RecordFactory.isRecord(silentRec)).toBe(true);
        expect(RecordFactory.isRecord(silentStore.getRow('south'))).toBe(false);

        let silentNotif = 0;

        silentStore.on('rowsChange', () => silentNotif++);
        silentStore.on('recordChange', () => silentNotif++);

        // Invoke updateRowsReviewed directly with an overlong value that Record silently keeps
        // while raw row 'south' would adopt it — proving the seal rolls back both rows and history.
        let silentAdopted = new Map([
                ['north', new Map([['owner', 'TooLongOwnerName']])],
                ['south', new Map([['owner', 'Morgan']])]
            ]),
            silentEffective = new Map([
                ['north', new Map([['owner', {base: 'Avery', proposed: 'TooLongOwnerName'}]])],
                ['south', new Map([['owner', {base: 'Blake', proposed: 'Morgan'}]])]
            ]);

        expect(() => silentStore.updateRowsReviewed([
            {key: 'north', values: {owner: 'TooLongOwnerName'}},
            {key: 'south', values: {owner: 'Morgan'}}
        ], {
            expectedAdopted  : silentAdopted,
            expectedEffective: silentEffective,
            history          : silentStore.history,
            onAdmitted       : () => {}
        })).toThrow();

        expect(readOwner(silentStore, 'north')).toBe('Avery');
        expect(readOwner(silentStore, 'south')).toBe('Blake');
        expect(silentStore.history.canUndo).toBe(false);
        expect(silentNotif).toBe(0);

        // 2) Reentrant accept from validate is refused 'busy'
        let reentrantRes = null,
            reentrantProp;

        reentrantProp = Neo.create(StoreProposal, {
            store,
            changes : [{key: 'north', values: {owner: 'Morgan'}}],
            validate: () => {
                reentrantRes = reentrantProp.accept();
                return {ok: true}
            }
        });

        let outerRes = reentrantProp.accept();

        expect(reentrantRes).toEqual({entries: [], reason: 'busy', status: 'refused'});
        expect(outerRes.status).toBe('committed');

        // 3) Reentrant accept from rowsChange publication is refused 'closed' and adds no extra step
        let pubStore     = createStore(),
            pubReentrant = null,
            pubProp;

        pubProp = Neo.create(StoreProposal, {
            store  : pubStore,
            changes: [{key: 'north', values: {owner: 'Morgan'}}]
        });

        pubStore.on('rowsChange', () => {
            pubReentrant = pubProp.accept()
        });

        let pubRes = pubProp.accept();

        expect(pubRes.status).toBe('committed');
        expect(pubReentrant).toEqual({entries: [], reason: 'closed', status: 'refused'});
        expect(pubStore.history.sequence).toBe(1);

        // 4) Unsupported and asynchronous validation refuse without committing
        for (const badValidator of [
            () => null,
            () => 42,
            () => 'ok',
            () => Promise.resolve({ok: true})
        ]) {
            let badStore = createStore(),
                badProp  = Neo.create(StoreProposal, {
                    store   : badStore,
                    changes : [{key: 'north', values: {owner: 'Morgan'}}],
                    validate: badValidator
                }),
                badRes   = badProp.accept();

            expect(badRes.status).toBe('refused');
            expect(badRes.reason).toBe('conflict');
            expect(badRes.entries[0].reason).toBe('rule-failed');
            expect(readOwner(badStore, 'north')).toBe('Avery');
            expect(badStore.history.canUndo).toBe(false);
            badProp.destroy();
            badStore.destroy()
        }

        field.maxLength = origMax;
        field.convert   = origConvert;
        prop1.destroy();
        propClamp.destroy();
        propLate.destroy();
        silentStore.destroy();
        pubStore.destroy();
        store.destroy()
    });

    test('AC-3: keepCurrent + accept mixed raw/Record batch publishes one rowsChange with final history, preserves intervening edits across Undo/Redo', () => {
        let store = createStore();

        // Hydrate 'north'; keep 'south' and 'west' raw (mixed raw/Record batch).
        let northRec = store.get('north');

        expect(RecordFactory.isRecord(northRec)).toBe(true);
        expect(RecordFactory.isRecord(store.getRow('south'))).toBe(false);
        expect(RecordFactory.isRecord(store.getRow('west'))).toBe(false);

        let proposal = Neo.create(StoreProposal, {
            store,
            changes: [
                {key: 'north', values: {owner: 'Morgan'}},
                {key: 'south', values: {owner: 'Morgan'}},
                {key: 'west',  values: {owner: 'Morgan'}}
            ]
        });

        // Mutate 'west' live, then keepCurrent('west') and accept the remaining two eligible rows.
        store.updateRows([{key: 'west', values: {owner: 'Jordan'}}]);

        let view = proposal.keepCurrent('west');

        expect(view.status).toBe('ready');

        let observed = [];

        store.on('rowsChange', data => {
            observed.push({
                canRedo: store.history.canRedo,
                canUndo: store.history.canUndo,
                keys   : data.keys
            })
        });

        let res = proposal.accept();

        expect(res.status).toBe('committed');
        expect(res.step).toBeTruthy();
        expect(Object.isFrozen(res.step)).toBe(true);
        expect(observed).toHaveLength(1);
        expect(observed[0]).toEqual({
            canRedo: false,
            canUndo: true,
            keys   : ['north', 'south']
        });
        expect(readOwner(store, 'north')).toBe('Morgan');
        expect(readOwner(store, 'south')).toBe('Morgan');
        expect(readOwner(store, 'west')).toBe('Jordan');
        expect(RecordFactory.isRecord(store.getRow('south'))).toBe(false);

        // Intervening edit to an untouched field (title) via sync origin (so undo still targets our step).
        store.runWithWriteOrigin('sync', () => {
            store.updateRows([{key: 'north', values: {title: 'North Renamed'}}])
        });

        // One Undo restores ONLY the touched field (owner), preserving title and other untouched fields.
        expect(store.history.undo().status).toBe('committed');
        expect(readOwner(store, 'north')).toBe('Avery');
        expect(readOwner(store, 'south')).toBe('Blake');
        expect(readTitle(store, 'north')).toBe('North Renamed');
        expect(readOwner(store, 'west')).toBe('Jordan');

        // One Redo reapplies ONLY the touched field (owner), preserving title.
        expect(store.history.redo().status).toBe('committed');
        expect(readOwner(store, 'north')).toBe('Morgan');
        expect(readOwner(store, 'south')).toBe('Morgan');
        expect(readTitle(store, 'north')).toBe('North Renamed');

        store.destroy()
    });

    test('AC-4: throwing post-adoption listeners preserve committed result; discard, repeat accept, and post-destroy cannot add steps', () => {
        let store = createStore();

        store.get('north'); // hydrate to exercise recordChange too

        store.on('recordChange', () => {
            throw new Error('recordChange boom')
        });
        store.on('rowsChange', () => {
            throw new Error('rowsChange boom')
        });

        let proposal = Neo.create(StoreProposal, {
            store,
            changes: [
                {key: 'north', values: {owner: 'Morgan'}},
                {key: 'south', values: {owner: 'Morgan'}}
            ]
        });

        let res = proposal.accept();

        expect(res.status).toBe('committed');
        expect(res.step).toBeTruthy();
        expect(res.errors?.map(e => e.message)).toEqual(['recordChange boom', 'rowsChange boom']);
        expect(readOwner(store, 'north')).toBe('Morgan');
        expect(readOwner(store, 'south')).toBe('Morgan');
        expect(store.history.isNextUndo(res.step)).toBe(true);
        expect(store.history.sequence).toBe(1);

        // Repeat accept and discard cannot add another step.
        expect(proposal.accept()).toEqual({entries: [], reason: 'closed', status: 'refused'});
        expect(proposal.discard()).toEqual({entries: [], status: 'closed'});
        expect(proposal.accept()).toEqual({entries: [], reason: 'closed', status: 'refused'});
        expect(store.history.sequence).toBe(1);

        // Discarded proposal and destroyed store refuse cleanly.
        let prop2 = Neo.create(StoreProposal, {
            store,
            changes: [{key: 'west', values: {owner: 'Taylor'}}]
        });

        prop2.discard();
        expect(prop2.accept()).toEqual({entries: [], reason: 'closed', status: 'refused'});

        let prop3 = Neo.create(StoreProposal, {
            store,
            changes: [{key: 'west', values: {owner: 'Taylor'}}]
        });

        store.destroy();
        expect(prop3.inspect()).toEqual({entries: [], status: 'closed'});
        expect(prop3.accept()).toEqual({entries: [], reason: 'closed', status: 'refused'});
        prop3.destroy()
    });

    test('AC-5: respects registered Store subclass writeRows, ignores forged display projection, refuses suppressed append / no-op / replay, and supports raw -> hydrate -> Undo -> Redo', () => {
        // 1) Overriding registered Store subclass + projection-overriding StoreProposal subclass
        let store = createStore({storeClass: DerivedBatchStore}),
            prop  = Neo.create(ProjectionOverrideProposal, {
                store,
                changes: [
                    {key: 'north', values: {owner: 'Morgan'}},
                    {key: 'south', values: {owner: 'Morgan'}}
                ]
            });

        // Projection override alters display view, NOT authoritative write values.
        expect(prop.inspect().entries[0].proposed).toBe('FORGED-BY-PROJECTION');

        let res = prop.accept();

        expect(res.status).toBe('committed');
        expect(store.writeRowsCount).toBe(1);
        expect(readOwner(store, 'north')).toBe('Morgan');
        expect(readOwner(store, 'south')).toBe('Morgan');

        // Hydrate formerly raw row 'south', then Undo and Redo cleanly.
        expect(RecordFactory.isRecord(store.getRow('south'))).toBe(false);
        let southRec = store.get('south');

        expect(RecordFactory.isRecord(southRec)).toBe(true);
        expect(southRec.owner).toBe('Morgan');

        expect(store.history.undo().status).toBe('committed');
        expect(southRec.owner).toBe('Blake');
        expect(readOwner(store, 'north')).toBe('Avery');

        expect(store.history.redo().status).toBe('committed');
        expect(southRec.owner).toBe('Morgan');
        expect(readOwner(store, 'north')).toBe('Morgan');
        store.destroy();

        // 2) No-op selection refused without writing
        let noopStore = createStore(),
            noopProp  = Neo.create(StoreProposal, {
                store  : noopStore,
                changes: [{key: 'north', values: {owner: 'Avery'}}]
            }),
            noopRes   = noopProp.accept();

        expect(noopRes.status).toBe('refused');
        expect(noopRes.reason).toBe('no-op');
        expect(noopStore.history.canUndo).toBe(false);
        noopProp.destroy();
        noopStore.destroy();

        // 3) History#append returning false cannot be satisfied by a pre-existing canUndo flag
        let supStore = createStore({historyClass: SuppressedAppendHistory});

        supStore.updateRows([{key: 'west', values: {title: 'Earlier'}}]);
        expect(supStore.history.canUndo).toBe(true);

        let supProp = Neo.create(StoreProposal, {
            store  : supStore,
            changes: [{key: 'north', values: {owner: 'Morgan'}}]
        });

        supStore.history.suppressNext = true;
        let supRes = supProp.accept();

        expect(supRes.status).toBe('refused');
        expect(supRes.reason).toBe('admission-failed');
        expect(readOwner(supStore, 'north')).toBe('Avery');
        expect(supStore.history.sequence).toBe(1);
        supProp.destroy();
        supStore.destroy();

        // 4) Replay before its seal refuses (history.applying === true)
        let repStore = createStore();

        repStore.updateRows([{key: 'west', values: {title: 'Step 1'}}]);

        let repProp = Neo.create(StoreProposal, {
                store  : repStore,
                changes: [{key: 'north', values: {owner: 'Morgan'}}]
            }),
            duringReplay  = null,
            origApply     = repStore.history.participant.apply.bind(repStore.history.participant);

        repStore.history.participant = {
            apply(data) {
                duringReplay = repProp.accept();
                return origApply(data)
            }
        };

        expect(repStore.history.undo().status).toBe('committed');
        expect(duringReplay.status).toBe('refused');
        expect(duringReplay.reason).toBe('history-busy');
        expect(readOwner(repStore, 'north')).toBe('Avery');
        repProp.destroy();
        repStore.destroy()
    });

    test('AC-6: receipt step stays pinned to first append when listener adds second edit; isNextUndo tracks undo, eviction, redo, hydrateState, and copies', () => {
        let store = createStore();

        // Start with an occupied stack.
        store.updateRows([{key: 'west', values: {title: 'Occupied Stack'}}]);
        expect(store.history.canUndo).toBe(true);

        let addedSecond = false;

        store.on('rowsChange', () => {
            if (!addedSecond) {
                addedSecond = true;
                store.updateRows([{key: 'west', values: {title: 'Listener Follow-up'}}])
            }
        });

        let proposal = Neo.create(StoreProposal, {
            store,
            changes: [
                {key: 'north', values: {owner: 'Morgan'}},
                {key: 'south', values: {owner: 'Morgan'}}
            ]
        });

        let res = proposal.accept();

        expect(res.status).toBe('committed');
        expect(res.step).toBeTruthy();

        // Receipt step identifies the proposal's append (north + south), NOT the listener's follow-up edit.
        expect(res.step.records.map(r => r.key)).toEqual(['north', 'south']);
        expect(store.history.isNextUndo(res.step)).toBe(false);

        // Undo the listener's follow-up edit -> now our step is next!
        expect(store.history.undo().status).toBe('committed');
        expect(readTitle(store, 'west')).toBe('Occupied Stack');
        expect(store.history.isNextUndo(res.step)).toBe(true);

        // Copied step cannot authorize action-specific Undo.
        expect(store.history.isNextUndo(Neo.clone(res.step, true))).toBe(false);
        expect(store.history.isNextUndo(null)).toBe(false);

        // Undo our step -> isNextUndo becomes false; Redo -> isNextUndo becomes true again.
        expect(store.history.undo().status).toBe('committed');
        expect(store.history.isNextUndo(res.step)).toBe(false);
        expect(store.history.redo().status).toBe('committed');
        expect(store.history.isNextUndo(res.step)).toBe(true);

        // hydrateState with identical saved state invalidates previous-lifetime step identity,
        // while ordinary undo still replays cleanly.
        let exported = store.history.exportState();

        store.history.hydrateState(exported);
        expect(store.history.isNextUndo(res.step)).toBe(false);
        expect(store.history.undo().status).toBe('committed');
        expect(readOwner(store, 'north')).toBe('Avery');
        expect(readOwner(store, 'south')).toBe('Blake');
        store.destroy();

        // Eviction at depth 1 retires the step.
        let shallowStore = createStore({depth: 1}),
            shallowProp  = Neo.create(StoreProposal, {
                store  : shallowStore,
                changes: [{key: 'north', values: {owner: 'Morgan'}}]
            }),
            shallowRes   = shallowProp.accept();

        expect(shallowRes.status).toBe('committed');
        expect(shallowStore.history.isNextUndo(shallowRes.step)).toBe(true);

        shallowStore.updateRows([{key: 'west', values: {title: 'Evicts Prior'}}]);
        expect(shallowStore.history.isNextUndo(shallowRes.step)).toBe(false);
        shallowStore.destroy()
    });

    test('RA-1: binds reviewed admission to its exact invocation, preserves nested writes, and rejects same-key replacement', () => {
        class NestedWriteStore extends Store {
            static config = {
                className: 'Test.StoreProposalAccept.NestedWriteStore'
            }

            didNested = false;
            nestedError = null;

            writeRows(rows) {
                let me = this;

                if (!me.didNested) {
                    me.didNested = true;

                    try {
                        me.updateRows([{key: 'south', values: {title: 'Nested Title'}}])
                    } catch (error) {
                        me.nestedError = error
                    }
                }

                return super.writeRows(rows)
            }
        }

        NestedWriteStore = Neo.setupClass(NestedWriteStore);

        let store = Neo.create(NestedWriteStore, {
            autoInitRecords: false,
            data           : [
                {amount: 9000, id: 'north', owner: 'Kai', title: 'North'},
                {amount: 9001, id: 'south', owner: 'Kai', title: 'South'}
            ],
            history: {module: StoreHistory},
            model  : AcceptDealModel
        });

        store.get('north'); // hydrate A, keep B raw

        let proposal = Neo.create(StoreProposal, {
                store,
                changes: [
                    {key: 'north', values: {owner: 'Lee'}},
                    {key: 'south', values: {owner: 'Lee'}}
                ]
            }),
            res      = proposal.accept();

        expect(store.nestedError).toBeNull();
        expect(res.status).toBe('committed');
        expect(res.step).toBeTruthy();
        expect(readOwner(store, 'north')).toBe('Lee');
        expect(readOwner(store, 'south')).toBe('Lee');
        expect(readTitle(store, 'south')).toBe('Nested Title');
        expect(store.history.isNextUndo(res.step)).toBe(true);
        expect(store.history.undo().status).toBe('committed');
        expect(readOwner(store, 'north')).toBe('Kai');
        expect(readOwner(store, 'south')).toBe('Kai');
        expect(readTitle(store, 'south')).toBe('Nested Title');
        store.destroy();

        class ReplaceOnUpdateStore extends Store {
            static config = {
                className: 'Test.StoreProposalAccept.ReplaceOnUpdateStore'
            }

            didReplace = false;

            updateRows(changes) {
                let me = this;

                if (!me.didReplace) {
                    me.didReplace = true;
                    me.remove(me.getRow('south'));
                    me.add({amount: 9001, id: 'south', owner: 'Kai', title: 'South'})
                }

                return super.updateRows(changes)
            }
        }

        ReplaceOnUpdateStore = Neo.setupClass(ReplaceOnUpdateStore);

        let replaceStore = Neo.create(ReplaceOnUpdateStore, {
                autoInitRecords: false,
                data           : [
                    {amount: 9000, id: 'north', owner: 'Kai', title: 'North'},
                    {amount: 9001, id: 'south', owner: 'Kai', title: 'South'}
                ],
                history: {module: StoreHistory},
                model  : AcceptDealModel
            }),
            replaceNotif = 0;

        replaceStore.get('north');
        replaceStore.on('rowsChange', () => replaceNotif++);

        let replaceProp = Neo.create(StoreProposal, {
                store  : replaceStore,
                changes: [
                    {key: 'north', values: {owner: 'Lee'}},
                    {key: 'south', values: {owner: 'Lee'}}
                ]
            }),
            replaceRes  = replaceProp.accept();

        expect(replaceRes.status).toBe('refused');
        expect(replaceRes.reason).toBe('admission-failed');
        expect(replaceProp.inspect().status).toBe('conflict');
        expect(readOwner(replaceStore, 'north')).toBe('Kai');
        expect(readOwner(replaceStore, 'south')).toBe('Kai');
        expect(replaceNotif).toBe(0);
        expect(replaceStore.history.canUndo).toBe(false);
        replaceStore.destroy()
    });

    test('RA-2: seal failures roll back edits, deltas, history, and keep proposal open; publication errors still commit', () => {
        class ThrowDeltaStore extends Store {
            static config = {
                className: 'Test.StoreProposalAccept.ThrowDeltaStore'
            }

            failMode = 'delta';

            admitRowBatch(data) {
                let result = super.admitRowBatch(data);

                if (this.failMode === 'afterAdmit') {
                    throw new Error('subclass post-admit boom')
                }

                return result
            }

            buildDeltaRecords(edits) {
                if (this.failMode === 'delta') {
                    throw new Error('buildDeltaRecords boom')
                }

                return super.buildDeltaRecords(edits)
            }
        }

        ThrowDeltaStore = Neo.setupClass(ThrowDeltaStore);

        for (const mode of ['delta', 'afterAdmit']) {
            let store = Neo.create(ThrowDeltaStore, {
                    autoInitRecords: false,
                    data           : [
                        {amount: 9000, id: 'north', owner: 'Kai', title: 'North'},
                        {amount: 9001, id: 'south', owner: 'Kai', title: 'South'}
                    ],
                    failMode: mode,
                    history : {module: StoreHistory},
                    model   : AcceptDealModel
                }),
                deltas = [],
                notifs = 0;

            store.get('north');
            store.registerDeltaObserver(delta => deltas.push(delta));
            store.on('rowsChange', () => notifs++);

            let proposal = Neo.create(StoreProposal, {
                    store,
                    changes: [
                        {key: 'north', values: {owner: 'Lee'}},
                        {key: 'south', values: {owner: 'Lee'}}
                    ]
                }),
                res      = proposal.accept();

            expect(res.status).toBe('refused');
            expect(res.reason).toBe('admission-failed');
            expect(proposal.inspect().status).toBe('ready');
            expect(readOwner(store, 'north')).toBe('Kai');
            expect(readOwner(store, 'south')).toBe('Kai');
            expect(deltas).toEqual([]);
            expect(notifs).toBe(0);
            expect(store.history.canUndo).toBe(false);
            expect(store.history.sequence).toBe(0);

            // Once seal succeeds, a throwing rowsChange listener still reports committed with the error.
            store.failMode = 'none';
            store.on('rowsChange', () => {
                throw new Error('rowsChange post-seal boom')
            });

            let okRes = proposal.accept();

            expect(okRes.status).toBe('committed');
            expect(okRes.step).toBeTruthy();
            expect(okRes.errors?.map(e => e.message)).toEqual(['rowsChange post-seal boom']);
            expect(proposal.inspect().status).toBe('closed');
            expect(readOwner(store, 'north')).toBe('Lee');
            expect(readOwner(store, 'south')).toBe('Lee');
            expect(deltas.length).toBe(1);
            expect(store.history.isNextUndo(okRes.step)).toBe(true);
            store.destroy()
        }
    });

    test('RA-3: requires a fresh step append and rejects a reused top step even with identical values', () => {
        class ReuseStepHistory extends StoreHistory {
            static config = {
                className: 'Test.StoreProposalAccept.ReuseStepHistory'
            }

            reuseStep = null;

            recordBatch(rows, before) {
                if (this.reuseStep) {
                    return this.reuseStep
                }

                return super.recordBatch(rows, before)
            }
        }

        ReuseStepHistory = Neo.setupClass(ReuseStepHistory);

        let store = Neo.create(Store, {
            autoInitRecords: false,
            data           : [
                {amount: 9000, id: 'north', owner: 'Kai', title: 'North'},
                {amount: 9001, id: 'south', owner: 'Kai', title: 'South'}
            ],
            history: {module: ReuseStepHistory},
            model  : AcceptDealModel
        });

        store.get('north');

        let firstProp = Neo.create(StoreProposal, {
                store,
                changes: [
                    {key: 'north', values: {owner: 'Lee'}},
                    {key: 'south', values: {owner: 'Lee'}}
                ]
            }),
            firstRes  = firstProp.accept();

        expect(firstRes.status).toBe('committed');
        expect(store.history.sequence).toBe(1);

        // Restore Kai under sync origin and replace B before constructing the second proposal.
        store.runWithWriteOrigin('sync', () => {
            store.updateRows([
                {key: 'north', values: {owner: 'Kai'}},
                {key: 'south', values: {owner: 'Kai'}}
            ])
        });
        store.remove(store.getRow('south'));
        store.add({amount: 9001, id: 'south', owner: 'Kai', title: 'South'});

        // Returning the prior top step without appending must be rejected and rolled back.
        store.history.reuseStep = firstRes.step;

        let secondProp = Neo.create(StoreProposal, {
                store,
                changes: [
                    {key: 'north', values: {owner: 'Lee'}},
                    {key: 'south', values: {owner: 'Lee'}}
                ]
            }),
            secondRes  = secondProp.accept();

        expect(secondRes.status).toBe('refused');
        expect(secondRes.reason).toBe('admission-failed');
        expect(secondProp.inspect().status).toBe('ready');
        expect(readOwner(store, 'north')).toBe('Kai');
        expect(readOwner(store, 'south')).toBe('Kai');
        expect(store.history.sequence).toBe(1);

        // Allowing a fresh append succeeds, advances sequence, and Undo restores Kai cleanly.
        store.history.reuseStep = null;

        let freshRes = secondProp.accept();

        expect(freshRes.status).toBe('committed');
        expect(freshRes.step).not.toBe(firstRes.step);
        expect(store.history.sequence).toBe(2);
        expect(store.history.isNextUndo(freshRes.step)).toBe(true);
        expect(store.history.undo().status).toBe('committed');
        expect(readOwner(store, 'north')).toBe('Kai');
        expect(readOwner(store, 'south')).toBe('Kai');
        store.destroy()
    });

    test('RA-1 follow-up: forwarding slice override and pre-read nested updateRows stay bound to the outer batch', () => {
        class SliceForwardStore extends Store {
            static config = {
                className: 'Test.StoreProposalAccept.SliceForwardStore'
            }

            updateRows(changes) {
                return super.updateRows(changes.slice())
            }
        }

        SliceForwardStore = Neo.setupClass(SliceForwardStore);

        let sliceStore = Neo.create(SliceForwardStore, {
                autoInitRecords: false,
                data           : [
                    {amount: 9000, id: 'north', owner: 'Kai', title: 'North'},
                    {amount: 9001, id: 'south', owner: 'Kai', title: 'South'}
                ],
                history: {module: StoreHistory},
                model  : AcceptDealModel
            }),
            sliceNotif = 0;

        sliceStore.get('north');
        sliceStore.on('rowsChange', () => sliceNotif++);

        let sliceProp = Neo.create(StoreProposal, {
                store  : sliceStore,
                changes: [
                    {key: 'north', values: {owner: 'Lee'}},
                    {key: 'south', values: {owner: 'Lee'}}
                ]
            }),
            sliceRes  = sliceProp.accept();

        expect(sliceRes.status).toBe('committed');
        expect(sliceRes.step).toBeTruthy();
        expect(readOwner(sliceStore, 'north')).toBe('Lee');
        expect(readOwner(sliceStore, 'south')).toBe('Lee');
        expect(sliceNotif).toBe(1);
        expect(sliceStore.history.sequence).toBe(1);
        expect(sliceStore.history.undo().status).toBe('committed');
        expect(readOwner(sliceStore, 'north')).toBe('Kai');
        expect(readOwner(sliceStore, 'south')).toBe('Kai');
        sliceStore.destroy();

        class PreReadNestedStore extends Store {
            static config = {
                className: 'Test.StoreProposalAccept.PreReadNestedStore'
            }

            didNested   = false;
            nestedError = null;
            readKeys    = null;
            dispatchMode = 'this';
            readerMode   = 'map';

            updateRows(changes) {
                let me = this;

                if (!me.didNested) {
                    me.didNested = true;
                    me.readKeys  = me.readerMode === 'arrayFrom'
                        ? Array.from(changes, row => row.key)
                        : changes.map(row => row.key);

                    try {
                        if (me.dispatchMode === 'super') {
                            super.updateRows([{key: 'south', values: {title: 'Nested Title'}}])
                        } else {
                            me.updateRows([{key: 'south', values: {title: 'Nested Title'}}])
                        }
                    } catch (error) {
                        me.nestedError = error
                    }
                }

                return super.updateRows(changes)
            }
        }

        PreReadNestedStore = Neo.setupClass(PreReadNestedStore);

        for (const dispatchMode of ['this', 'super']) {
            for (const readerMode of ['map', 'arrayFrom']) {
                for (const mode of ['raw', 'mixed', 'hydrated']) {
                    let store = Neo.create(PreReadNestedStore, {
                        autoInitRecords: mode === 'hydrated',
                        data           : [
                            {amount: 9000, id: 'north', owner: 'Kai', title: 'North'},
                            {amount: 9001, id: 'south', owner: 'Kai', title: 'South'}
                        ],
                        dispatchMode,
                        history: {module: StoreHistory},
                        model  : AcceptDealModel,
                        readerMode
                    });

                    if (mode === 'mixed') {
                        store.get('north')
                    }

                    let proposal = Neo.create(StoreProposal, {
                            store,
                            changes: [
                                {key: 'north', values: {owner: 'Lee'}},
                                {key: 'south', values: {owner: 'Lee'}}
                            ]
                        }),
                        res      = proposal.accept();

                    expect(store.readKeys).toEqual(['north', 'south']);
                    expect(store.nestedError).toBeNull();
                    expect(res.status).toBe('committed');
                    expect(res.step).toBeTruthy();
                    expect(store.history.sequence).toBe(2);
                    expect(readOwner(store, 'north')).toBe('Lee');
                    expect(readOwner(store, 'south')).toBe('Lee');
                    expect(readTitle(store, 'south')).toBe('Nested Title');
                    expect(store.history.isNextUndo(res.step)).toBe(true);
                    expect(store.history.undo().status).toBe('committed');
                    expect(readOwner(store, 'north')).toBe('Kai');
                    expect(readOwner(store, 'south')).toBe('Kai');
                    expect(readTitle(store, 'south')).toBe('Nested Title');
                    store.destroy()
                }
            }
        }

        // Removing a target row before forwarding the original batch must refuse with zero partial writes.
        class RemoveBeforeForwardStore extends Store {
            static config = {
                className: 'Test.StoreProposalAccept.RemoveBeforeForwardStore'
            }

            didRemove = false;

            updateRows(changes) {
                let me = this;

                if (!me.didRemove) {
                    me.didRemove = true;
                    me.remove(me.getRow('south'))
                }

                return super.updateRows(changes)
            }
        }

        RemoveBeforeForwardStore = Neo.setupClass(RemoveBeforeForwardStore);

        for (const mode of ['raw', 'mixed', 'hydrated']) {
            let store = Neo.create(RemoveBeforeForwardStore, {
                    autoInitRecords: mode === 'hydrated',
                    data           : [
                        {amount: 9000, id: 'north', owner: 'Kai', title: 'North'},
                        {amount: 9001, id: 'south', owner: 'Kai', title: 'South'}
                    ],
                    history: {module: StoreHistory},
                    model  : AcceptDealModel
                }),
                notifs = 0;

            if (mode === 'mixed') store.get('north');
            store.on('rowsChange', () => notifs++);

            let prop = Neo.create(StoreProposal, {
                    store,
                    changes: [
                        {key: 'north', values: {owner: 'Lee'}},
                        {key: 'south', values: {owner: 'Lee'}}
                    ]
                }),
                res  = prop.accept();

            expect(res.status).toBe('refused');
            expect(res.reason).toBe('admission-failed');
            expect(readOwner(store, 'north')).toBe('Kai');
            expect(notifs).toBe(0);
            expect(store.history.sequence).toBe(0);
            store.destroy()
        }

        // An independent nested batch writing the exact same owner fields to "Other" must run as an ordinary write,
        // then the outer reviewed batch refuses on stale base values.
        class SameFieldsNestedStore extends Store {
            static config = {
                className: 'Test.StoreProposalAccept.SameFieldsNestedStore'
            }

            didNested   = false;
            nestedError = null;

            updateRows(changes) {
                let me = this;

                if (!me.didNested) {
                    me.didNested = true;

                    try {
                        super.updateRows([
                            {key: 'north', values: {owner: 'Other'}},
                            {key: 'south', values: {owner: 'Other'}}
                        ])
                    } catch (error) {
                        me.nestedError = error
                    }
                }

                return super.updateRows(changes)
            }
        }

        SameFieldsNestedStore = Neo.setupClass(SameFieldsNestedStore);

        let sameStore = Neo.create(SameFieldsNestedStore, {
            autoInitRecords: false,
            data           : [
                {amount: 9000, id: 'north', owner: 'Kai', title: 'North'},
                {amount: 9001, id: 'south', owner: 'Kai', title: 'South'}
            ],
            history: {module: StoreHistory},
            model  : AcceptDealModel
        });

        let sameProp = Neo.create(StoreProposal, {
                store  : sameStore,
                changes: [
                    {key: 'north', values: {owner: 'Lee'}},
                    {key: 'south', values: {owner: 'Lee'}}
                ]
            }),
            sameRes  = sameProp.accept();

        expect(sameStore.nestedError).toBeNull();
        expect(sameRes.status).toBe('refused');
        expect(sameRes.reason).toBe('admission-failed');
        expect(readOwner(sameStore, 'north')).toBe('Other');
        expect(readOwner(sameStore, 'south')).toBe('Other');
        expect(sameStore.history.sequence).toBe(1);
        sameStore.destroy()
    })
});
