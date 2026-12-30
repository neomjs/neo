import {setup} from '../../setup.mjs';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: false,
        unitTestMode           : true
    },
    appConfig: {
        name: 'StoreProposalConflictsUnitTest'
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

class DealModel extends Model {
    static config = {
        className  : 'Test.Unit.Data.StoreProposalConflicts.DealModel',
        keyProperty: 'id',
        fields     : [
            {name: 'id',       type: 'String'},
            {name: 'title',    type: 'String'},
            {name: 'owner',    type: 'String'},
            {name: 'amount',   type: 'Float'},
            {name: 'quantity', type: 'Integer'},
            {name: 'status',   type: 'String'},
            {name: 'meta',     type: 'Auto'}
        ]
    }

    /**
     * Named model validation method accepting one detached options object.
     * @param {Object}   options
     * @param {Object[]} options.rows
     * @returns {{ok: Boolean, refusedKeys?: String[]}}
     */
    validateMinimumDiscoveryAmount({rows}) {
        const refusedKeys = [];

        for (const row of rows) {
            if (row.proposed.owner === 'Morgan' && row.current.amount < 8000) {
                refusedKeys.push(row.key)
            }
        }

        return refusedKeys.length ? {ok: false, refusedKeys} : {ok: true}
    }
}

DealModel = Neo.setupClass(DealModel);

/**
 * Test subclass proving comparison, rule invocation, and revision stay on overridable class methods.
 */
class CustomProposal extends StoreProposal {
    static config = {
        className: 'Test.Unit.Data.StoreProposalConflicts.CustomProposal'
    }

    hookLog = []

    classifyEntry(data) {
        this.hookLog.push(`classify:${data.spec.field}`);
        return super.classifyEntry(data)
    }

    evaluateValidation(data) {
        this.hookLog.push(`validate:${data.rows.length}`);
        return super.evaluateValidation(data)
    }

    revise(change) {
        this.hookLog.push(`revise:${change.key}:${change.field || Object.keys(change.values || {})[0]}`);
        return super.revise(change)
    }
}

CustomProposal = Neo.setupClass(CustomProposal);

const buildDeals = () => [
    {id: 'cedar-library', title: 'Cedar Library', owner: 'Avery', amount: 10000, quantity: 40, status: 'discovery'},
    {id: 'north-gardens', title: 'North Gardens', owner: 'Blake', amount: 9000,  quantity: 35, status: 'discovery'},
    {id: 'oak-studio',    title: 'Oak Studio',    owner: 'Casey', amount: 8500,  quantity: 50, status: 'discovery'},
    {id: 'harbor-clinic', title: 'Harbor Clinic', owner: 'Dana',  amount: 6000,  quantity: 20, status: 'proposal'}
];

test.describe('Neo.data.StoreProposal conflict explanation and resolution', () => {
    const owned = [];

    const track = instance => {
        owned.push(instance);
        return instance
    };

    const createDealStore = async ({autoInitRecords=false, filters=null, withHistory=true}={}) => {
        const store = track(Neo.create(Store, {
            autoInitRecords,
            data   : buildDeals(),
            filters,
            history: withHistory ? {module: StoreHistory} : null,
            model  : DealModel
        }));

        await store.ready();
        return store
    };

    const snapshotRows = (store, keys) => keys.map(key => {
        const row = store.getRow(key);

        if (!row) return null;

        return {
            amount  : row.amount,
            id      : row.id,
            isRecord: RecordFactory.isRecord(row),
            owner   : row.owner,
            quantity: row.quantity,
            status  : row.status,
            title   : row.title
        }
    });

    const spyWriteEvents = store => {
        const events = [];

        store.on({
            recordChange: () => events.push('recordChange'),
            rowsChange  : () => events.push('rowsChange')
        });

        return events
    };

    test.afterEach(() => {
        for (const instance of owned.reverse()) {
            if (instance && !instance.isDestroyed) {
                instance.destroy()
            }
        }

        owned.length = 0
    });

    test('AC-1: Cedar rename stays clean while North amount drop and separate owner conflict report exact values', async () => {
        for (const autoInitRecords of [false, true]) {
            const store = await createDealStore({autoInitRecords});

            const proposal = track(Neo.create(StoreProposal, {
                store,
                changes: [
                    {key: 'cedar-library', values: {owner: 'Morgan'}, depends: ['amount', 'status']},
                    {key: 'north-gardens', values: {owner: 'Morgan'}, depends: ['amount', 'status']}
                ]
            }));

            expect(proposal.inspect().status).toBe('ready');

            // Cedar's display title renames (non-dependency), while North's amount drops 9000 -> 7000
            store.updateRows([
                {key: 'cedar-library', values: {title: 'Cedar Central Library'}},
                {key: 'north-gardens', values: {amount: 7000}}
            ]);

            const view = proposal.inspect();

            expect(view.status).toBe('conflict');
            expect(view.entries).toEqual([{
                key         : 'cedar-library',
                field       : 'owner',
                base        : 'Avery',
                current     : 'Avery',
                proposed    : 'Morgan',
                dependencies: [
                    {field: 'amount', base: 10000, current: 10000},
                    {field: 'status', base: 'discovery', current: 'discovery'}
                ],
                reason      : null
            }, {
                key         : 'north-gardens',
                field       : 'owner',
                base        : 'Blake',
                current     : 'Blake',
                proposed    : 'Morgan',
                dependencies: [
                    {field: 'amount', base: 9000, current: 7000},
                    {field: 'status', base: 'discovery', current: 'discovery'}
                ],
                reason      : 'input-changed'
            }]);

            // Display-only title reflects current live app data without becoming a dependency
            expect(store.getRow('cedar-library').title).toBe('Cedar Central Library');

            // Separate conflicting live owner edit on North reports exact old/live owners with target-changed
            store.updateRows([{key: 'north-gardens', values: {owner: 'Lee'}}]);

            const ownerConflict = proposal.inspect();

            expect(ownerConflict.status).toBe('conflict');
            expect(ownerConflict.entries[1]).toMatchObject({
                key     : 'north-gardens',
                field   : 'owner',
                base    : 'Blake',
                current : 'Lee',
                proposed: 'Morgan',
                reason  : 'target-changed'
            });
            expect(ownerConflict.entries[0].reason).toBeNull()
        }
    });

    test('AC-2: covers removal, same-key spread replacement, hydration, filtered-out held row, two fields on one row, two proposals, and rule-satisfying changed input', async () => {
        const store = await createDealStore({autoInitRecords: false});

        const controller = {
            validateAmount({rows}) {
                const refused = rows.filter(r => r.current.amount < 8000).map(r => r.key);

                return refused.length ? {ok: false, refusedKeys: refused} : {ok: true}
            }
        };

        const proposalA = track(Neo.create(StoreProposal, {
            store,
            validate     : controller.validateAmount,
            validateScope: controller,
            changes      : [
                {key: 'cedar-library', values: {owner: 'Morgan', status: 'proposal'}, depends: ['amount']},
                {key: 'north-gardens', values: {owner: 'Morgan'}, depends: ['amount']},
                {key: 'oak-studio',    values: {owner: 'Morgan'}, depends: ['amount']},
                {key: 'harbor-clinic', values: {owner: 'Morgan'}, depends: ['status']}
            ]
        }));

        // Simultaneous second proposal over overlapping keys stays isolated
        const proposalB = track(Neo.create(StoreProposal, {
            store,
            changes: [{key: 'north-gardens', values: {owner: 'Riley'}, depends: ['status']}]
        }));

        // 1. Changed input is visible as 'input-changed' even though 8500 still satisfies amount >= 8000
        store.updateRows([{key: 'north-gardens', values: {amount: 8500}}]);
        let viewA = proposalA.inspect();

        expect(viewA.status).toBe('conflict');
        expect(viewA.entries.find(e => e.key === 'north-gardens').reason).toBe('input-changed');
        expect(proposalB.inspect().status).toBe('ready'); // proposalB depends on status, not amount

        // 2. Hydration preserves membership on Turbo rows
        const hydratedOak = store.get('oak-studio');

        expect(RecordFactory.isRecord(hydratedOak)).toBe(true);
        expect(proposalA.inspect().entries.find(e => e.key === 'oak-studio').reason).toBeNull();

        // 3. Same-key spread replacement yields 'replaced' with undefined current (never retargeted)
        const oakSnapshot = {
            amount  : hydratedOak.amount,
            id      : hydratedOak.id,
            owner   : hydratedOak.owner,
            quantity: hydratedOak.quantity,
            status  : hydratedOak.status,
            title   : hydratedOak.title
        };

        store.remove(hydratedOak);
        store.add({...oakSnapshot});
        expect(proposalA.inspect().entries.find(e => e.key === 'oak-studio')).toMatchObject({
            current: undefined,
            reason : 'replaced'
        });

        // 4. Removal yields 'missing'
        store.remove('harbor-clinic');
        expect(proposalA.inspect().entries.find(e => e.key === 'harbor-clinic')).toMatchObject({
            current: undefined,
            reason : 'missing'
        });

        // 5. Filtered-out held row remains visible to proposalA and detects live edits
        store.filters = [{property: 'owner', value: 'Blake'}]; // hides cedar-library ('Avery')
        expect(store.count).toBe(1);
        expect(proposalA.inspect().entries.filter(e => e.key === 'cedar-library').map(e => e.reason)).toEqual([null, null]);

        // 6. Two edits to different fields on cedar-library: live owner change flags ONLY owner
        store.updateRows([{key: 'cedar-library', values: {owner: 'Taylor'}}]);
        viewA = proposalA.inspect();
        expect(viewA.entries.find(e => e.key === 'cedar-library' && e.field === 'owner').reason).toBe('target-changed');
        expect(viewA.entries.find(e => e.key === 'cedar-library' && e.field === 'status').reason).toBeNull();

        // Keeping/discarding proposalA never alters proposalB
        proposalA.keepCurrent('north-gardens');
        expect(proposalB.inspect().status).toBe('ready');
        expect(proposalB.inspect().entries[0].proposed).toBe('Riley');
        proposalA.discard();
        expect(proposalB.inspect().status).toBe('ready')
    });

    test('AC-3: keepCurrent unblocks Cedar, revise respects limits, cross-row rules see post-exclusion selection, and bad validators fail closed', async () => {
        for (const autoInitRecords of [false, true]) {
            const store = await createDealStore({autoInitRecords});

            const controller = {
                limit: 80,
                validateBatch({rows}) {
                    const refused = [];

                    for (const row of rows) {
                        if (row.proposed.quantity > this.limit) {
                            refused.push(row.key)
                        }
                    }

                    const totalQty = rows.reduce((sum, row) => sum + row.proposed.quantity, 0);

                    if (totalQty > 100) {
                        return {ok: false, refusedKeys: rows.map(row => row.key)}
                    }

                    return refused.length ? {ok: false, refusedKeys: refused} : {ok: true}
                }
            };

            const proposal = track(Neo.create(StoreProposal, {
                store,
                validate     : controller.validateBatch,
                validateScope: controller,
                changes      : [
                    {key: 'cedar-library', values: {quantity: 60}, depends: ['status']},
                    {key: 'north-gardens', values: {quantity: 55}, depends: ['amount']}
                ]
            }));

            // Cross-row rule fails while both selected rows total 115 > 100
            let view = proposal.inspect();

            expect(view.status).toBe('conflict');
            expect(view.entries.map(e => e.reason)).toEqual(['rule-failed', 'rule-failed']);

            // Drop North -> cross-row rule now sees ONLY Cedar (60 <= 100) and succeeds!
            view = proposal.keepCurrent('north-gardens');
            expect(view.status).toBe('ready');
            expect(view.entries).toHaveLength(1);
            expect(view.entries[0]).toMatchObject({key: 'cedar-library', proposed: 60, reason: null});

            // Revising Cedar above its new per-row limit (85 > 80) still fails via validator
            view = proposal.revise({key: 'cedar-library', field: 'quantity', proposed: 85});
            expect(view.status).toBe('conflict');
            expect(view.entries[0]).toMatchObject({proposed: 85, reason: 'rule-failed'});

            // Revising within limit (75 <= 80) succeeds
            view = proposal.revise({key: 'cedar-library', field: 'quantity', proposed: 75});
            expect(view.status).toBe('ready');
            expect(view.entries[0]).toMatchObject({proposed: 75, reason: null});

            // Dropping last remaining row yields status 'empty'
            view = proposal.keepCurrent({key: 'cedar-library', field: 'quantity'});
            expect(view).toEqual({entries: [], status: 'empty'})
        }

        // Failed, thrown, async (resolved & rejected), and malformed validators all reject fail-closed without writes
        const store         = await createDealStore({autoInitRecords: false}),
              beforeRows    = snapshotRows(store, ['cedar-library', 'north-gardens']),
              writeEvents   = spyWriteEvents(store),
              badValidators = [
                  () => false,
                  () => null,
                  () => undefined,
                  () => ({ok: false}),
                  () => ({ok: false, refusedKeys: ['non-existent-key']}),
                  () => ({ok: true, valid: false}),
                  () => ({get then() {throw new Error('hostile getter')}}),
                  () => {throw new Error('validator crashed')},
                  async () => ({ok: true}),
                  async () => {throw new Error('async rejection')}
              ];

        for (const validate of badValidators) {
            const p = track(Neo.create(StoreProposal, {
                store,
                validate,
                changes: [{key: 'cedar-library', values: {owner: 'Morgan'}}]
            }));

            const view = p.inspect();

            expect(view.status).toBe('conflict');
            expect(view.entries[0].reason).toBe('rule-failed');
            p.discard()
        }

        // Flush microtasks to prove rejected async validator produced no unhandled rejection
        await Promise.resolve();

        expect(writeEvents).toEqual([]);
        expect(snapshotRows(store, ['cedar-library', 'north-gardens'])).toEqual(beforeRows)
    });

    test('AC-4: repeated inspect detects new edits, mutating outputs or validator inputs cannot launder conflicts, and zero Store/history writes occur', async () => {
        const store = await createDealStore({autoInitRecords: false, withHistory: true});

        const proposal = track(Neo.create(StoreProposal, {
            store,
            validate({entries, rows}) {
                // Attempt to tamper with validator inputs to launder a conflict
                rows[0].current.amount = 999999;
                entries[0].reason      = null;
                entries[0].base        = 'Tampered';
                return {ok: true}
            },
            changes: [
                {key: 'cedar-library', values: {owner: 'Morgan'}, depends: ['amount']},
                {key: 'north-gardens', values: {owner: 'Morgan'}, depends: ['amount']}
            ]
        }));

        // Apply a live change, then snapshot Store + History + spy write events before proposal operations
        store.updateRows([{key: 'north-gardens', values: {amount: 7000}}]);

        const keys         = ['cedar-library', 'north-gardens', 'oak-studio', 'harbor-clinic'],
              rowsBefore   = snapshotRows(store, keys),
              historyDepth = store.history.undoStack?.length ?? 0,
              writeEvents  = spyWriteEvents(store);

        const view1 = proposal.inspect();

        expect(view1.status).toBe('conflict');
        expect(view1.entries[1].reason).toBe('input-changed');

        // Mutate returned view aggressively to try laundering conflict
        view1.status                         = 'ready';
        view1.entries[1].reason              = null;
        view1.entries[1].dependencies[0].base = 7000;

        // Re-inspecting still reports the exact conflict (baseline was never refreshed on read)
        const view2 = proposal.inspect();

        expect(view2.status).toBe('conflict');
        expect(view2.entries[1].reason).toBe('input-changed');
        expect(view2.entries[1].dependencies[0]).toEqual({field: 'amount', base: 9000, current: 7000});

        // Resolve via keepCurrent and verify zero Store writes, zero hydrations, zero history changes
        const view3 = proposal.keepCurrent('north-gardens');

        expect(view3.status).toBe('ready');

        // Inspect again after a later live edit on Cedar -> detects it immediately
        const writeEventsBeforeLaterEdit = [...writeEvents];

        expect(writeEventsBeforeLaterEdit).toEqual([]);
        expect(snapshotRows(store, keys)).toEqual(rowsBefore);
        expect(store.history.undoStack?.length ?? 0).toBe(historyDepth);

        store.updateRows([{key: 'cedar-library', values: {owner: 'Quinn'}}]);
        expect(proposal.inspect()).toMatchObject({
            status : 'conflict',
            entries: [{key: 'cedar-library', base: 'Avery', current: 'Quinn', reason: 'target-changed'}]
        })
    });

    test('AC-5: exercises overridable methods, named model/controller rules, strict reason precedence, all status values, and no executable record rules', async () => {
        const store = await createDealStore({autoInitRecords: false});

        // Store a tempting function inside an Auto field on cedar-library; StoreProposal must NEVER call it
        let recordRuleCalled = false;

        store.updateRows([{
            key   : 'cedar-library',
            values: {
                meta: {
                    validate: () => {
                        recordRuleCalled = true;
                        return true
                    }
                }
            }
        }]);

        // Named Model method with validateScope
        const modelProposal = track(Neo.create(CustomProposal, {
            store,
            validate     : store.model.validateMinimumDiscoveryAmount,
            validateScope: store.model,
            changes      : [
                {key: 'cedar-library', values: {owner: 'Morgan'}, depends: ['amount']},
                {key: 'north-gardens', values: {owner: 'Morgan'}, depends: ['amount']},
                {key: 'oak-studio',    values: {owner: 'Morgan'}, depends: ['amount']},
                {key: 'harbor-clinic', values: {owner: 'Morgan'}, depends: ['amount']}
            ]
        }));

        // Initially: harbor-clinic has amount 6000 < 8000 -> per-key 'rule-failed' ONLY on harbor-clinic
        let view = modelProposal.inspect();

        expect(view.status).toBe('conflict');
        expect(Object.fromEntries(view.entries.map(e => [e.key, e.reason]))).toEqual({
            'cedar-library': null,
            'north-gardens': null,
            'oak-studio'   : null,
            'harbor-clinic': 'rule-failed'
        });
        expect(recordRuleCalled).toBe(false);
        expect(modelProposal.hookLog).toContain('classify:owner');
        expect(modelProposal.hookLog).toContain('validate:4');

        // Precedence test:
        // - north-gardens: amount drops 9000 -> 7000 (both input-changed AND would fail rule -> 'input-changed' wins!)
        // - oak-studio: owner AND amount change (both target-changed AND input-changed -> 'target-changed' wins!)
        // - cedar-library: replaced -> 'replaced' wins over everything except 'missing'
        // - harbor-clinic: removed -> 'missing' wins over everything
        store.updateRows([
            {key: 'north-gardens', values: {amount: 7000}},
            {key: 'oak-studio',    values: {owner: 'Jordan', amount: 5000}}
        ]);
        const cedarCopy = {...store.getRow('cedar-library')};

        store.remove('cedar-library');
        store.add(cedarCopy);
        store.remove('harbor-clinic');

        view = modelProposal.inspect();
        expect(view.status).toBe('conflict');
        expect(Object.fromEntries(view.entries.map(e => [e.key, e.reason]))).toEqual({
            'cedar-library': 'replaced',
            'north-gardens': 'input-changed',
            'oak-studio'   : 'target-changed',
            'harbor-clinic': 'missing'
        });

        // Missing and replaced rows cannot be revised -> must use keepCurrent or a fresh proposal
        expect(() => modelProposal.revise({key: 'harbor-clinic', field: 'owner', proposed: 'Alex'})).toThrow(TypeError);
        expect(() => modelProposal.revise({key: 'cedar-library', field: 'owner', proposed: 'Alex'})).toThrow(TypeError);

        // Revise oak-studio owner (still held) -> invokes overridable revise hook
        modelProposal.revise({key: 'oak-studio', field: 'owner', proposed: 'Alex'});
        expect(modelProposal.hookLog).toContain('revise:oak-studio:owner');

        // Drop all rows -> 'empty'; then discard -> 'closed'
        for (const key of ['cedar-library', 'north-gardens', 'oak-studio', 'harbor-clinic']) {
            view = modelProposal.keepCurrent(key)
        }

        expect(view).toEqual({entries: [], status: 'empty'});
        expect(modelProposal.discard()).toEqual({entries: [], status: 'closed'});
        expect(modelProposal.inspect()).toEqual({entries: [], status: 'closed'});
        expect(() => modelProposal.keepCurrent('oak-studio')).toThrow(TypeError);
        expect(() => modelProposal.revise({key: 'oak-studio', field: 'owner', proposed: 'Sam'})).toThrow(TypeError)
    });

    test('isolates validateScope from post-construction rewrites, blocks re-entrant mutation inside validate, and validates revise/keepCurrent arguments', async () => {
        const store = await createDealStore({autoInitRecords: false});

        const goodScope = {minAmount: 8000};
        const badScope  = {minAmount: 999999};

        let reentrantProposal = null;

        const scopedProposal = track(Neo.create(StoreProposal, {
            store,
            validate({rows}) {
                return rows.every(r => r.current.amount >= this.minAmount) ? {ok: true} : {ok: false, refusedKeys: rows.map(r => r.key)}
            },
            validateScope: goodScope,
            changes      : [{key: 'cedar-library', values: {owner: 'Morgan'}, depends: ['amount']}]
        }));

        // Replacing plain validateScope config after construction cannot retarget captured #validateScope
        scopedProposal.validateScope = badScope;
        expect(scopedProposal.inspect().status).toBe('ready');

        // Re-entrant keepCurrent/revise inside validate is rejected fail-closed without mutating selection
        reentrantProposal = track(Neo.create(StoreProposal, {
            store,
            validate() {
                reentrantProposal.keepCurrent('cedar-library');
                return {ok: true}
            },
            changes: [{key: 'cedar-library', values: {owner: 'Morgan'}}]
        }));

        const reentrantView = reentrantProposal.inspect();

        expect(reentrantView.status).toBe('conflict');
        expect(reentrantView.entries).toHaveLength(1);
        expect(reentrantView.entries[0].reason).toBe('rule-failed');

        // Nested inspect() inside validate() must keep the guard active until the outermost callback exits
        for (const autoInitRecords of [false, true]) {
            for (const mode of ['keepCurrent', 'revise']) {
                const nestedStore = await createDealStore({autoInitRecords}),
                      writeEvents = spyWriteEvents(nestedStore),
                      beforeRows  = snapshotRows(nestedStore, ['cedar-library', 'north-gardens']);
                let entered        = false,
                    nestedProposal = null,
                    reentryBlocked = false;

                nestedProposal = track(Neo.create(StoreProposal, {
                    store   : nestedStore,
                    validate() {
                        if (!entered) {
                            entered = true;
                            nestedProposal.inspect();

                            if (mode === 'keepCurrent') {
                                nestedProposal.keepCurrent('cedar-library')
                            } else {
                                nestedProposal.revise({key: 'cedar-library', field: 'owner', proposed: 'X'})
                            }
                        }

                        return true
                    },
                    changes: [
                        {key: 'cedar-library', values: {owner: 'Morgan'}},
                        {key: 'north-gardens', values: {owner: 'Nadia'}}
                    ]
                }));

                const duringNested = nestedProposal.inspect();

                expect(duringNested.status).toBe('conflict');
                expect(duringNested.entries.map(e => ({key: e.key, proposed: e.proposed, reason: e.reason}))).toEqual([
                    {key: 'cedar-library', proposed: 'Morgan', reason: 'rule-failed'},
                    {key: 'north-gardens', proposed: 'Nadia',  reason: 'rule-failed'}
                ]);

                // Verify the pending selection and proposed values remained untouched after the outer inspect returned
                const afterNested = nestedProposal.inspect();

                expect(afterNested.status).toBe('ready');
                expect(afterNested.entries.map(e => ({key: e.key, proposed: e.proposed}))).toEqual([
                    {key: 'cedar-library', proposed: 'Morgan'},
                    {key: 'north-gardens', proposed: 'Nadia'}
                ]);

                // Even if a callback catches the thrown TypeError after nested inspect, no mutation occurs
                let caughtEntered  = false,
                    caughtProposal = null;

                caughtProposal = track(Neo.create(StoreProposal, {
                    store   : nestedStore,
                    validate() {
                        if (!caughtEntered) {
                            caughtEntered = true;
                            caughtProposal.inspect();

                            try {
                                if (mode === 'keepCurrent') {
                                    caughtProposal.keepCurrent('cedar-library')
                                } else {
                                    caughtProposal.revise({key: 'cedar-library', field: 'owner', proposed: 'X'})
                                }
                            } catch (err) {
                                reentryBlocked = err instanceof TypeError
                            }
                        }

                        return {ok: true}
                    },
                    changes: [
                        {key: 'cedar-library', values: {owner: 'Morgan'}},
                        {key: 'north-gardens', values: {owner: 'Nadia'}}
                    ]
                }));

                const caughtView = caughtProposal.inspect();

                expect(reentryBlocked).toBe(true);
                expect(caughtView.status).toBe('ready');
                expect(caughtView.entries.map(e => ({key: e.key, proposed: e.proposed}))).toEqual([
                    {key: 'cedar-library', proposed: 'Morgan'},
                    {key: 'north-gardens', proposed: 'Nadia'}
                ]);

                // Ordinary keepCurrent / revise still succeeds once the outer validation call has returned
                if (mode === 'keepCurrent') {
                    const resolved = nestedProposal.keepCurrent('cedar-library');

                    expect(resolved.status).toBe('ready');
                    expect(resolved.entries.map(e => ({key: e.key, proposed: e.proposed}))).toEqual([
                        {key: 'north-gardens', proposed: 'Nadia'}
                    ])
                } else {
                    const resolved = nestedProposal.revise({key: 'cedar-library', field: 'owner', proposed: 'X'});

                    expect(resolved.status).toBe('ready');
                    expect(resolved.entries.map(e => ({key: e.key, proposed: e.proposed}))).toEqual([
                        {key: 'cedar-library', proposed: 'X'},
                        {key: 'north-gardens', proposed: 'Nadia'}
                    ])
                }

                expect(writeEvents).toEqual([]);
                expect(snapshotRows(nestedStore, ['cedar-library', 'north-gardens'])).toEqual(beforeRows);

                if (!autoInitRecords) {
                    expect(RecordFactory.isRecord(nestedStore.getRow('cedar-library'))).toBe(false);
                    expect(RecordFactory.isRecord(nestedStore.getRow('north-gardens'))).toBe(false)
                }
            }
        }

        // Argument validation on revise() and keepCurrent()
        expect(() => scopedProposal.keepCurrent('unknown-key')).toThrow(TypeError);
        expect(() => scopedProposal.keepCurrent({key: 'cedar-library', field: 'amount'})).toThrow(TypeError);
        expect(() => scopedProposal.revise({key: 'cedar-library', values: {owner: 'A', amount: 1}})).toThrow(TypeError);
        expect(() => scopedProposal.revise({key: 'cedar-library', field: 'owner', proposed: null})).toThrow(TypeError);
        expect(() => scopedProposal.revise({key: 'cedar-library', field: 'amount', proposed: 12000})).toThrow(TypeError);

        // Single-field values alias on revise() works cleanly
        const viaValues = scopedProposal.revise({key: 'cedar-library', values: {owner: 'Sasha'}});

        expect(viaValues.status).toBe('ready');
        expect(viaValues.entries[0].proposed).toBe('Sasha')
    });

    test('AC-6: revising only amount on North preserves Blake -> Lee owner conflict and leaves second stale row blocked in eager and Turbo stores', async () => {
        for (const autoInitRecords of [false, true]) {
            const store = await createDealStore({autoInitRecords});

            const proposal = track(Neo.create(StoreProposal, {
                store,
                changes: [
                    {key: 'north-gardens', values: {owner: 'Morgan', amount: 9200}, depends: ['amount', 'status']},
                    {key: 'oak-studio',    values: {owner: 'Morgan'},               depends: ['amount']},
                    {key: 'cedar-library', values: {owner: 'Morgan'},               depends: ['amount']}
                ]
            }));

            // Live edits: North -> Lee & 7000; Oak amount drops -> 6000; Cedar display title renames only
            store.updateRows([
                {key: 'north-gardens', values: {owner: 'Lee', amount: 7000}},
                {key: 'oak-studio',    values: {amount: 6000}},
                {key: 'cedar-library', values: {title: 'Cedar Main Branch'}}
            ]);

            const writeEvents = spyWriteEvents(store),
                  rowsBefore  = snapshotRows(store, ['north-gardens', 'oak-studio', 'cedar-library']);

            // Revise ONLY North's amount to 9500
            const afterAmountRevise = proposal.revise({
                key     : 'north-gardens',
                field   : 'amount',
                proposed: 9500
            });

            expect(afterAmountRevise.status).toBe('conflict');

            const northOwner  = afterAmountRevise.entries.find(e => e.key === 'north-gardens' && e.field === 'owner'),
                  northAmount = afterAmountRevise.entries.find(e => e.key === 'north-gardens' && e.field === 'amount'),
                  oakOwner    = afterAmountRevise.entries.find(e => e.key === 'oak-studio'    && e.field === 'owner'),
                  cedarOwner  = afterAmountRevise.entries.find(e => e.key === 'cedar-library' && e.field === 'owner');

            // North amount refreshed cleanly
            expect(northAmount).toEqual({
                key         : 'north-gardens',
                field       : 'amount',
                base        : 7000,
                current     : 7000,
                proposed    : 9500,
                dependencies: [
                    {field: 'amount', base: 7000, current: 7000},
                    {field: 'status', base: 'discovery', current: 'discovery'}
                ],
                reason      : null
            });

            // North owner conflict Blake -> Lee AND its original amount dependency (9000 -> 7000) stay intact!
            expect(northOwner).toEqual({
                key         : 'north-gardens',
                field       : 'owner',
                base        : 'Blake',
                current     : 'Lee',
                proposed    : 'Morgan',
                dependencies: [
                    {field: 'amount', base: 9000, current: 7000},
                    {field: 'status', base: 'discovery', current: 'discovery'}
                ],
                reason      : 'target-changed'
            });

            // Second stale row (oak-studio) stays blocked; Cedar's title rename stays clean
            expect(oakOwner.reason).toBe('input-changed');
            expect(cedarOwner.reason).toBeNull();

            // Even after revising North's owner too, Oak remains blocked so overall status is still 'conflict'
            const afterOwnerRevise = proposal.revise({
                key     : 'north-gardens',
                field   : 'owner',
                proposed: 'Morgan'
            });

            expect(afterOwnerRevise.status).toBe('conflict');
            expect(afterOwnerRevise.entries.find(e => e.key === 'north-gardens' && e.field === 'owner')).toMatchObject({
                base    : 'Lee',
                current : 'Lee',
                proposed: 'Morgan',
                reason  : null
            });
            expect(afterOwnerRevise.entries.find(e => e.key === 'oak-studio').reason).toBe('input-changed');

            // Keeping Oak current clears the last conflict -> 'ready'
            const finalView = proposal.keepCurrent('oak-studio');

            expect(finalView.status).toBe('ready');
            expect(writeEvents).toEqual([]);
            expect(snapshotRows(store, ['north-gardens', 'oak-studio', 'cedar-library'])).toEqual(rowsBefore);

            // Turbo Store stayed completely un-hydrated throughout comparison and revision
            if (!autoInitRecords) {
                expect(RecordFactory.isRecord(store.getRow('north-gardens'))).toBe(false);
                expect(RecordFactory.isRecord(store.getRow('oak-studio'))).toBe(false);
                expect(RecordFactory.isRecord(store.getRow('cedar-library'))).toBe(false)
            }
        }
    })
});
