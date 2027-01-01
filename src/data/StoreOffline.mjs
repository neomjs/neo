import {isDescriptor, mergeFrom} from '../core/ConfigSymbols.mjs';
import Base                      from '../core/Base.mjs';
import ClassSystemUtil           from '../util/ClassSystem.mjs';
import OfflineJournal            from './OfflineJournal.mjs';
import RecordFactory             from './RecordFactory.mjs';

const
    deltaObserversSymbol             = Symbol.for('deltaObservers'),
    deltaScopeDepthSymbol            = Symbol.for('deltaScopeDepth'),
    deliveringSymbol                 = Symbol.for('deliveringDeltas'),
    explicitNullJournalHistorySymbol = Symbol.for('explicitNullJournalHistory'),
    explicitRecoveryIdSymbol         = Symbol.for('explicitRecoveryId'),
    ownsOfflineJournalSymbol         = Symbol.for('ownsOfflineJournal'),
    pendingDeltasSymbol              = Symbol.for('pendingDeltas'),
    reviewedBatches                  = new WeakMap(),
    stagedRowBatches                 = new WeakMap();

/**
 * @summary Opt-in offline delta observation, write-origin scoping, and cold-restart hydration mixin for `Neo.data.Store`.
 *
 * Keeps ordinary stores at zero overhead until an observer or {@link #offlineJournal} is configured.
 * Captures pre-write field values before raw Turbo Mode and hydrated record batch writes (preserving
 * `StoreHistory#readValues` dispatch whenever history is active), filters out calculated fields,
 * key changes, unserializable values, and true no-ops, and queues committed plain-JSON deltas
 * before event publication so observers always receive edits in strict commit order and never on
 * rollback.
 *
 * During `Store#load()`, replays persisted pending journal entries in ascending `seq` order under
 * write origin `'hydrate'`, reapplies active local filters and sorters before publication, verifies
 * recovery lineage and active endpoints before rehydrating `StoreHistory`, and emits `localHydrate`
 * and `localHydrateError` notifications cleanly.
 *
 * @class Neo.data.StoreOffline
 * @extends Neo.core.Base
 */
class StoreOffline extends Base {
    /**
     * Fires during `Store#load()` after offline journal replay and history recovery settle, immediately
     * before the `load` event.
     * @event localHydrate
     * @param {Object}   data
     * @param {Number}   data.durationMs
     * @param {Boolean}  data.historyAttached
     * @param {Number}   data.historyDepth
     * @param {Number}   data.recordCount
     * @param {Number}   data.replayedOps
     * @param {Object[]} data.skippedOps
     */
    /**
     * Fires when local storage read, load, or history recovery fails during offline hydration.
     * @event localHydrateError
     * @param {Object} data
     * @param {Error}  data.error
     * @param {String} data.operation
     */

    static config = {
        /**
         * @member {String} className='Neo.data.StoreOffline'
         * @protected
         */
        className: 'Neo.data.StoreOffline',
        /**
         * Live `Neo.data.OfflineJournal` instance, config object merged with {@link #offlineJournalDefaults},
         * or `null`. Suppressed on internal `isAllItems` projections. Config-constructed instances are owned
         * and destroyed on replacement or Store teardown; borrowed instances remain the caller's responsibility.
         *
         * For bulk responses, `Store#load()` reads pending journal entries and recovery metadata before
         * inserting fetched rows so row insertion, journal replay, filter/sorter reapplication, and
         * `StoreHistory` rehydration commit in one synchronous step with no pre-replay window. When a
         * streaming parser emits progressive `data` chunks before `pipeline.read()` resolves, chunk rows
         * become visible as they arrive and journal replay runs once the final response settles.
         * @member {Object|Neo.data.OfflineJournal|null} offlineJournal_=null
         * @reactive
         */
        offlineJournal_: null,
        /**
         * Instance or subclass overrides merged into {@link #offlineJournalDefaults} via `[mergeFrom]`.
         * @member {Object|null} offlineJournalConfig_=null
         * @reactive
         */
        offlineJournalConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Default descriptor used when constructing an owned `Neo.data.OfflineJournal` instance.
         * @member {Object} offlineJournalDefaults_
         * @reactive
         */
        offlineJournalDefaults_: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                module     : OfflineJournal,
                [mergeFrom]: 'offlineJournalConfig'
            }
        }
    }

    /**
     * @summary Reads model field values from a hydrated record or raw Turbo Mode row without hydrating it.
     * @param {Object|Neo.data.Record} item  Target row
     * @param {String[]}               names Field names (dotted for nested fields)
     * @returns {Object}
     * @static
     */
    static readRowValues(item, names) {
        let isRecord = RecordFactory.isRecord(item),
            values   = {};

        for (const name of names) {
            values[name] = isRecord ? item.get(name) : Neo.ns(name, false, item)
        }

        return values
    }

    /**
     * @summary Admits an `updateRows` batch inside its adoption seal for history and registered delta observers.
     *
     * Runs inside `RecordFactory.applyPreparedFields` seal so a throwing history admission or raw write rolls
     * back before any delta is queued. Once history admission succeeds, enqueues the committed batch delta
     * immediately before any `recordChange` listener can trigger a successor mutation, preserving commit order.
     *
     * When invoked under `Store#updateRowsReviewed`, verifies before leaving the seal that every expected key
     * and field adopted its proposed value and that `history.recordBatch` returned the exact frozen step
     * covering precisely the effective edits, invoking `reviewed.onAdmitted(step)` only after both checks pass.
     * @param {Object}                     data
     * @param {Object[]|null}              data.before  Pre-write field value maps in `rows` order
     * @param {Neo.data.StoreHistory|null} data.history Active history when recording local edits
     * @param {Function|null}              data.owner   Active history replay seal, if replaying
     * @param {Object[]}                   data.rows    `{item, key, values}` entries for the batch
     * @returns {Object|null}
     * @protected
     */
    admitRowBatch({before, history, owner, rows}) {
        let me       = this,
            depth    = me[deltaScopeDepthSymbol] || 0,
            state    = reviewedBatches.get(me),
            reviewed = state && !state.final && !state.step && depth === state.depth ? state.admission : null,
            stack    = stagedRowBatches.get(me);

        if (!stack) {
            stagedRowBatches.set(me, stack = [])
        }

        if (owner) {
            if (reviewed) {
                throw new Error(`${me.className}: reviewed batch cannot run under a history replay seal`)
            }

            owner();
            stack.push({delta: null, depth, reviewedState: null});
            return null
        }

        let origin = me.writeOrigin,
            delta  = null,
            step;

        if (reviewed) {
            if (!before || !history || history !== reviewed.history || history.applying || !me.shouldRecordHistory(origin)) {
                throw new Error(`${me.className}: reviewed batch requires active local history recording`)
            }

            reviewed.verifyPrerequisites?.(rows, before);
            me.verifyReviewedAdoption(rows, reviewed.expectedAdopted);
            let seqBefore = history.sequence;
            step = history.recordBatch(rows, before);
            me.verifyReviewedStep({expectedEffective: reviewed.expectedEffective, history, seqBefore, step});
            state.step = step
        } else {
            before && history?.recordBatch(rows, before)
        }

        if (before && me.hasDeltaObservers() && me.shouldRecordHistory(origin)) {
            let records = me.buildDeltaRecords(rows.map(({item, key, values}, index) => ({
                changes: Object.keys(values).map(name => ({
                    name,
                    oldValue: before[index][name],
                    value   : RecordFactory.isRecord(item) ? item.get(name) : values[name]
                })),
                key
            })));

            if (records.length > 0) {
                delta = {origin, records}
            }
        }

        stack.push({delta, depth, reviewedState: reviewed ? state : null});

        return delta
    }

    /**
     * @summary Binds an unbound borrowed `OfflineJournal` instance to this store and its active history.
     * @param {Neo.data.OfflineJournal|Object|null} value    New journal instance
     * @param {Neo.data.OfflineJournal|Object|null} oldValue Previous journal instance
     * @protected
     */
    afterSetOfflineJournal(value, oldValue) {
        let me = this;

        if (!value || value.isDestroyed || me.isDestroyed || me.isAllItems || Neo.typeOf(value) !== 'NeoInstance') {
            return
        }

        let explicitNullHistory = Boolean(
            value.originalConfig
            && Object.hasOwn(value.originalConfig, 'history')
            && value.originalConfig.history === null
        );

        if (!value.store) {
            if (!value.history && me.history && !explicitNullHistory) {
                value.set({
                    history: me.history,
                    store  : me
                })
            } else {
                value.store = me
            }
        } else if (value.store === me && !value.history && me.history && !explicitNullHistory) {
            value.history = me.history
        }
    }

    /**
     * @summary Replays pending offline journal entries in ascending `seq` order under write origin `'hydrate'`.
     *
     * Validates every record member of an entry atomically before mutating any row of that entry. Entries whose
     * target rows already hold their `after` values—directly or through a valid causal chain of subsequent
     * journal entries on the same row—count as already applied without re-mutating or reporting `skippedOps`.
     * Valid keys absent while `totalCount` exceeds the store's loaded population are deferred out of `skippedOps`
     * until their page loads. Missing keys, invalid entries, and baseline preimage mismatches skip the entire
     * entry with zero partial writes and report an entry in `skippedOps`. Converts ISO date strings back into
     * `Date` instances on raw Turbo Mode rows.
     * @param {Object}      [data={}]
     * @param {Object[]}    [data.entries=[]]      Pending journal entries to replay
     * @param {Number|null} [data.totalCount=null] Total source row count reported by the pipeline response, if known
     * @returns {{replayedOps: Number, skippedOps: Object[]}}
     * @protected
     */
    applyOfflineJournal({entries=[], totalCount=null}={}) {
        let me          = this,
            replayedOps = 0,
            skippedOps  = [];

        if (!Array.isArray(entries) || entries.length === 0) {
            return {replayedOps, skippedOps}
        }

        let loadedCount     = (me.allItems || me).count,
            hasUnloadedRows = Number.isFinite(totalCount) && totalCount > loadedCount,
            {model}         = me,
            ordered         = [...entries].sort((a, b) => (a?.seq ?? 0) - (b?.seq ?? 0));

        me.runWithWriteOrigin('hydrate', () => {
            for (let index = 0; index < ordered.length; index++) {
                let entry = ordered[index];

                if (!Array.isArray(entry?.records) || entry.records.length === 0) {
                    skippedOps.push({
                        key   : null,
                        opId  : entry?.opId ?? null,
                        reason: 'invalid-entry',
                        seq   : entry?.seq ?? null
                    });
                    continue
                }

                let allMatchBefore = true,
                    changes        = [],
                    deferred       = false,
                    needsCheck     = [],
                    skip           = null;

                for (const rec of entry.records) {
                    let key = rec?.key;

                    if (typeof key !== 'string' && !Number.isFinite(key)) {
                        skip = {key: key ?? null, opId: entry.opId, reason: 'missing-key', seq: entry.seq};
                        break
                    }

                    let canonicalKey = me.getCanonicalKey(key),
                        row          = canonicalKey !== undefined ? me.getRow(canonicalKey) : undefined;

                    if (row === undefined) {
                        if (hasUnloadedRows) {
                            deferred = true;
                            continue
                        }

                        skip = {key, opId: entry.opId, reason: 'missing-key', seq: entry.seq};
                        break
                    }

                    if (!me.isValidReplayRecord({rec, row})) {
                        skip = {key, opId: entry.opId, reason: 'baseline-mismatch', seq: entry.seq};
                        break
                    }

                    let beforeKeys    = Object.keys(rec.before),
                        current       = me.history ? me.history.readValues(row, beforeKeys) : me.readRowValues(row, beforeKeys),
                        matchesBefore = true;

                    for (const name of beforeKeys) {
                        if (!Neo.isEqual(me.toPlainDeltaValue(current[name]), rec.before[name])) {
                            matchesBefore = false;
                            break
                        }
                    }

                    needsCheck.push({canonicalKey, matchesBefore, rec, row});

                    if (!matchesBefore) {
                        allMatchBefore = false;
                        continue
                    }

                    let values = Neo.clone(rec.after, true);

                    if (!RecordFactory.isRecord(row) && model) {
                        for (const name of Object.keys(rec.after)) {
                            if (typeof values[name] === 'string' && model.getFieldType(name) === 'date') {
                                let date = new Date(values[name]);

                                if (date.toJSON() === values[name]) {
                                    values[name] = date
                                }
                            }
                        }
                    }

                    changes.push({key: canonicalKey, values})
                }

                if (skip) {
                    skippedOps.push(skip);
                    continue
                }

                if (deferred) {
                    let mismatchRecord = null;

                    for (const item of needsCheck) {
                        if (!item.matchesBefore && !me.isReplayRecordAlreadyApplied({
                            canonicalKey: item.canonicalKey,
                            entryIndex  : index,
                            ordered,
                            rec         : item.rec,
                            row         : item.row
                        })) {
                            mismatchRecord = item.rec;
                            break
                        }
                    }

                    if (mismatchRecord) {
                        skippedOps.push({
                            key   : mismatchRecord.key,
                            opId  : entry.opId,
                            reason: 'baseline-mismatch',
                            seq   : entry.seq
                        })
                    }

                    continue
                }

                if (allMatchBefore) {
                    let {errors} = me.updateRows(changes);

                    errors.forEach(error => Neo.logError(error));
                    replayedOps++;
                    continue
                }

                let mismatchRecord = null;

                for (const item of needsCheck) {
                    if (!item.matchesBefore && !me.isReplayRecordAlreadyApplied({
                        canonicalKey: item.canonicalKey,
                        entryIndex  : index,
                        ordered,
                        rec         : item.rec,
                        row         : item.row
                    })) {
                        mismatchRecord = item.rec;
                        break
                    }
                }

                if (!mismatchRecord) {
                    for (const item of needsCheck) {
                        if (item.matchesBefore && !me.isReplayRecordAlreadyApplied({
                            canonicalKey: item.canonicalKey,
                            entryIndex  : index,
                            ordered,
                            rec         : item.rec,
                            row         : item.row
                        })) {
                            mismatchRecord = item.rec;
                            break
                        }
                    }
                }

                if (mismatchRecord) {
                    skippedOps.push({
                        key   : mismatchRecord.key,
                        opId  : entry.opId,
                        reason: 'baseline-mismatch',
                        seq   : entry.seq
                    })
                }
            }
        });

        return {replayedOps, skippedOps}
    }

    /**
     * @summary Resolves `offlineJournal` from a live instance, a config merged with `offlineJournalDefaults`, or `null`.
     *
     * Always suppresses journal creation on internal `isAllItems` projections. Destroys previously owned
     * instances and detaches previously borrowed instances when replaced.
     * @param {Object|Neo.data.OfflineJournal|null} value    Incoming journal config or instance
     * @param {Object|Neo.data.OfflineJournal|null} oldValue Previous journal instance
     * @returns {Object|Neo.data.OfflineJournal|null}
     * @protected
     */
    beforeSetOfflineJournal(value, oldValue) {
        let me = this;

        if (me.isAllItems) {
            return null
        }

        if (value && value === oldValue) {
            return value
        }

        if (oldValue && !oldValue.isDestroyed) {
            if (me[ownsOfflineJournalSymbol]) {
                oldValue.destroy()
            } else if (Neo.typeOf(oldValue) === 'NeoInstance' && oldValue.store === me) {
                oldValue.set({
                    history: oldValue.history === me.history ? null : oldValue.history,
                    store  : null
                })
            }
        }

        me[explicitNullJournalHistorySymbol] = false;
        me[explicitRecoveryIdSymbol]         = null;
        me[ownsOfflineJournalSymbol]         = false;

        if (!value) {
            return null
        }

        let isLiveInstance = Neo.typeOf(value) === 'NeoInstance'
            || (Neo.isObject(value) && typeof value.getPendingEntries === 'function');

        if (isLiveInstance) {
            if (typeof value.recoveryId === 'string' && value.recoveryId.length > 0) {
                me[explicitRecoveryIdSymbol] = value.recoveryId
            }

            return value
        }

        let defaults = [Neo.clone(me.offlineJournalDefaults, true)];

        me.parseItemConfigs(defaults);

        let base = defaults[0];

        delete base[mergeFrom];

        let merged = Neo.mergeConfig(base, value, 'deep');

        if (typeof merged.recoveryId === 'string' && merged.recoveryId.length > 0) {
            me[explicitRecoveryIdSymbol] = merged.recoveryId
        }

        if (Object.hasOwn(merged, 'history') && merged.history === null) {
            me[explicitNullJournalHistorySymbol] = true
        } else if (merged.history === undefined && me.history) {
            merged.history = me.history
        }

        merged.store ??= me;

        let instance = ClassSystemUtil.beforeSetInstance(merged, OfflineJournal);

        me[ownsOfflineJournalSymbol] = Boolean(instance);

        return instance
    }

    /**
     * @summary Opens a nested delta-delivery scope so queued deltas deliver after the outermost publication settles.
     * @param {Object|null} [reviewed=null] Active reviewed batch state bound by {@link #bindReviewedChanges}
     * @param {Array}       [missing=null]  Missing target keys from `Store#updateRows`
     * @protected
     */
    beginDeltaScope(reviewed=null, missing=null) {
        let me = this;
        if (reviewed && missing?.length) throw new Error(`${me.className}: reviewed batch target row is missing`);
        let depth = me[deltaScopeDepthSymbol] = (me[deltaScopeDepthSymbol] || 0) + 1; if (reviewed) reviewed.depth = depth
    }

    /**
     * @summary Matches `changes` by entry identity to the active reviewed batch before missing keys are skipped.
     * @param {Object[]} changes
     * @returns {Object|null}
     * @protected
     */
    bindReviewedChanges(changes) {
        let state = reviewedBatches.get(this);
        if (!state || state.final || state.step || state.depth || !Array.isArray(changes) || changes.length !== state.entries.size) return null;
        return changes.every(entry => state.entries.has(entry)) ? state : null
    }

    /**
     * @summary Normalizes row field edits into lossless plain-JSON `{key, before, after}` records.
     *
     * Excludes calculated fields, key fields, undeclared fields, unserializable values, and no-ops where
     * the normalized `before` and `after` values are equal.
     * @param {Object[]} edits `{key, changes}` entries where `changes` are `{name, oldValue, value}`
     * @returns {Object[]}
     * @protected
     */
    buildDeltaRecords(edits) {
        let me          = this,
            {model}     = me,
            keyProperty = me.getKeyProperty(),
            records     = [],
            after, before, field, from, to;

        for (const {changes, key} of edits) {
            after  = {};
            before = {};

            for (const {name, oldValue, value} of changes) {
                field = model?.getField(name);

                if (!field || field.calculate || name === keyProperty) {
                    continue
                }

                from = me.toPlainDeltaValue(oldValue);
                to   = me.toPlainDeltaValue(value);

                if (from === undefined || to === undefined) {
                    continue
                }

                if (!Neo.isEqual(from, to)) {
                    after[name]  = to;
                    before[name] = from
                }
            }

            Object.keys(after).length > 0 && records.push({after, before, key})
        }

        return records
    }

    /**
     * @summary Captures pre-write field values for an `updateRows` batch when history or a delta observer is active.
     *
     * Delegates to `history.readValues` whenever history is active so subclass overrides apply identically to
     * capture and replay; falls back to {@link #readRowValues} when only delta observers are attached.
     * Returns `null` immediately when replaying history or when neither history nor any delta observer is attached,
     * keeping the default Store write path allocation-free.
     * @param {Object}                     data
     * @param {Neo.data.StoreHistory|null} data.history Active history when recording local edits
     * @param {Function|null}              data.owner   Active history replay seal, if replaying
     * @param {Object[]}                   data.rows    `{item, key, values}` entries for the batch
     * @returns {Object[]|null}
     * @protected
     */
    captureRowBefore({history, owner, rows}) {
        let me = this;

        if (owner || (!history && (!me.hasDeltaObservers() || !me.shouldRecordHistory(me.writeOrigin)))) {
            return null
        }

        return rows.map(({item, values}) => {
            let names = Object.keys(values);

            return history ? history.readValues(item, names) : me.readRowValues(item, names)
        })
    }

    /**
     * @summary Destroys a store-owned `OfflineJournal` or detaches a borrowed instance during Store teardown.
     * @protected
     */
    destroyOfflineJournal() {
        let me      = this,
            journal = me.offlineJournal;

        if (journal && !journal.isDestroyed) {
            if (me[ownsOfflineJournalSymbol]) {
                journal.destroy()
            } else if (Neo.typeOf(journal) === 'NeoInstance' && journal.store === me) {
                journal.set({
                    history: journal.history === me.history ? null : journal.history,
                    store  : null
                })
            }
        }

        me[explicitNullJournalHistorySymbol] = false;
        me[explicitRecoveryIdSymbol]         = null;
        me[ownsOfflineJournalSymbol]         = false
    }

    /**
     * @summary Fires `localHydrate` while isolating listener exceptions via `Neo.logError`.
     * @param {Object} payload Hydration summary payload
     * @protected
     */
    emitLocalHydrate(payload) {
        let me = this;

        if (!me.isDestroyed) {
            try {
                me.fire('localHydrate', {...payload, skippedOps: [...payload.skippedOps]})
            } catch (observerError) {
                Neo.logError(observerError)
            }
        }
    }

    /**
     * @summary Fires `localHydrateError` while isolating listener exceptions via `Neo.logError`.
     * @param {Object} data
     * @param {Error}  data.error     Storage or recovery error
     * @param {String} data.operation Operation name (`'load'`, `'getPendingEntries'`, `'loadRecoveryMeta'`, `'loadHistorySnapshot'`, or `'rehydrateHistory'`)
     * @protected
     */
    emitLocalHydrateError({error, operation}) {
        let me = this;

        if (!me.isDestroyed) {
            try {
                me.fire('localHydrateError', {error, operation})
            } catch (observerError) {
                Neo.logError(observerError)
            }
        }
    }

    /**
     * @summary Completes a failed pipeline load gracefully when `offlineJournal` is active.
     *
     * Emits `localHydrateError` and `localHydrate`, settles `isLoaded`/`isLoading`/`totalCount`,
     * fires `'load'`, and returns the store's current items without hanging boot.
     * @param {Object}  [data={}]
     * @param {Boolean} [data.append=false]       Whether the load appended rows
     * @param {Error}   data.loadError            Pipeline read error or null-response failure
     * @param {Boolean} [data.receivedData=false] Whether progressive chunks arrived
     * @param {Boolean} [data.wasLoaded=false]    Whether `isLoaded` was already true before this load
     * @returns {Promise<Object[]>}
     * @protected
     */
    async finalizeFailedOfflineLoad({append=false, loadError, receivedData=false, wasLoaded=false}={}) {
        let me           = this,
            localHydrate = await me.trap(me.hydrateFromOfflineJournal({
                append,
                loadError,
                receivedData,
                response: null,
                wasLoaded
            }));

        if (me.isDestroyed) {
            throw Neo.isDestroyed
        }

        me.set({
            isLoaded  : true,
            isLoading : false,
            totalCount: (me.allItems || me).count
        });
        me.fire('load', {
            isLoading    : false,
            items        : me.items,
            localHydrate,
            postChunkLoad: append || receivedData,
            total        : me.totalCount
        });

        return me.items
    }

    /**
     * @summary Commits the staged delta and consumes an admitted reviewed proposal after all fallible seal work
     * completes and before record or Store listeners run.
     * @param {Object|null} delta Return value from {@link #admitRowBatch}
     * @protected
     */
    finalizeRowBatch(delta) {
        let me    = this,
            depth = me[deltaScopeDepthSymbol] || 0,
            stack = stagedRowBatches.get(me),
            entry = stack?.at(-1)?.depth === depth ? stack.pop() : null,
            out   = entry?.delta ?? delta;

        out && me.queuePendingDelta(out);

        if (entry?.reviewedState) {
            entry.reviewedState.final = true;
            entry.reviewedState.admission.onAdmitted?.(entry.reviewedState.step)
        }
    }

    /**
     * @summary Captures post-admission `recordChange` listener errors for the outermost active reviewed write.
     * @param {Error[]} errors Errors returned by `RecordFactory.applyPreparedFields`
     * @returns {Error[]}
     * @protected
     */
    finishReviewedWrite(errors) {
        let me    = this,
            state = reviewedBatches.get(me);

        if (state?.final && (me[deltaScopeDepthSymbol] || 0) === state.depth) {
            state.admission.writeErrors = errors
        }

        return errors
    }

    /**
     * @summary Delivers queued deltas in FIFO commit order once the outermost delta scope closes.
     * @param {Boolean} [endScope=false] True when closing a scope opened by {@link #beginDeltaScope}
     * @protected
     */
    flushPendingDeltas(endScope=false, reviewed=null) {
        let me = this;

        if (reviewed) reviewed.depth = 0;

        if (endScope && me[deltaScopeDepthSymbol] > 0) {
            me[deltaScopeDepthSymbol]--
        }

        if (me[deltaScopeDepthSymbol] > 0) {
            return
        }

        let queue = me[pendingDeltasSymbol];

        if (!queue?.length || me[deliveringSymbol]) {
            return
        }

        me[deliveringSymbol] = true;

        try {
            while (queue.length > 0) {
                me.notifyDeltaObservers(queue.shift())
            }
        } finally {
            me[deliveringSymbol] = false
        }
    }

    /**
     * @summary Returns true when at least one delta observer is registered on this store.
     * @returns {Boolean}
     * @protected
     */
    hasDeltaObservers() {
        return Boolean(this[deltaObserversSymbol]?.size)
    }

    /**
     * @summary Reads persisted journal/history state, commits fetched rows, replays pending entries, reapplies local
     * filters/sorters, rehydrates history, and fires `localHydrate`.
     *
     * Runs inside `Store#load()` strictly before `isLoaded` settles and before the `load` event fires. When
     * `commitRows` is provided, reads pending journal entries and recovery metadata first and then inserts rows and
     * replays the journal in one synchronous step so no pre-replay window exposes stale snapshot values.
     * Degrades cleanly on load or journal storage errors by emitting `localHydrateError` and `localHydrate`.
     * @param {Object}        [data={}]
     * @param {Boolean}       [data.append=false]       Whether the load appended rows
     * @param {Function|null} [data.commitRows=null]    Synchronous callback inserting bulk response rows right before replay
     * @param {Error|null}    [data.loadError=null]     Pipeline read error when snapshot loading failed
     * @param {Boolean}       [data.receivedData=false] Whether progressive chunks arrived
     * @param {Object|null}   [data.response=null]      Pipeline response payload
     * @param {Number|null}   [data.totalCount=null]    Total source row count reported by the pipeline response, if known
     * @param {Boolean}       [data.wasLoaded=false]    Whether `isLoaded` was already true before this load
     * @returns {Promise<Object>} Hydration summary `{durationMs, historyAttached, historyDepth, recordCount, replayedOps, skippedOps}`
     * @protected
     */
    async hydrateFromOfflineJournal({append=false, commitRows=null, loadError=null, receivedData=false, response=null, totalCount=null, wasLoaded=false}={}) {
        let me        = this,
            now       = () => typeof performance?.now === 'function' ? performance.now() : Date.now(),
            startTime = now(),
            journal   = me.offlineJournal;

        if (loadError) {
            if (!wasLoaded && me.isLoaded) {
                me.isLoaded = false
            }

            me.emitLocalHydrateError({error: loadError, operation: 'load'});

            let summary = {
                durationMs     : Math.max(0, now() - startTime),
                historyAttached: false,
                historyDepth   : 0,
                recordCount    : me.count,
                replayedOps    : 0,
                skippedOps     : []
            };

            me.emitLocalHydrate(summary);

            return summary
        }

        let expectedRecoveryId = (typeof journal?.recoveryId === 'string' && journal.recoveryId.length > 0)
                ? journal.recoveryId
                : (me[explicitRecoveryIdSymbol] || null),
            entries            = [],
            meta               = null,
            snapshot           = null,
            hadReadError       = false;

        if (journal && !journal.isDestroyed) {
            try {
                entries = (await me.trap(journal.getPendingEntries())) || []
            } catch (error) {
                if (error === Neo.isDestroyed || me.isDestroyed) {
                    throw Neo.isDestroyed
                }

                hadReadError = true;
                me.emitLocalHydrateError({error, operation: 'getPendingEntries'})
            }

            if (me.isDestroyed) {
                throw Neo.isDestroyed
            }

            try {
                meta = await me.trap(journal.loadRecoveryMeta())
            } catch (error) {
                if (error === Neo.isDestroyed || me.isDestroyed) {
                    throw Neo.isDestroyed
                }

                hadReadError = true;
                me.emitLocalHydrateError({error, operation: 'loadRecoveryMeta'})
            }

            if (me.isDestroyed) {
                throw Neo.isDestroyed
            }

            if (!hadReadError && me.history && !me.history.isDestroyed && typeof journal.loadHistorySnapshot === 'function') {
                try {
                    snapshot = await me.trap(journal.loadHistorySnapshot())
                } catch (error) {
                    if (error === Neo.isDestroyed || me.isDestroyed) {
                        throw Neo.isDestroyed
                    }

                    hadReadError = true;
                    me.emitLocalHydrateError({error, operation: 'loadHistorySnapshot'})
                }

                if (me.isDestroyed) {
                    throw Neo.isDestroyed
                }
            }
        }

        let pipelineRecoveryId = snapshot
            ? await me.trap(me.resolvePipelineRecoveryId(response))
            : null;

        if (me.isDestroyed) {
            throw Neo.isDestroyed
        }

        commitRows?.();

        if (!wasLoaded && me.isLoaded) {
            me.isLoaded = false
        }

        let {replayedOps, skippedOps} = entries.length > 0
            ? me.applyOfflineJournal({entries, totalCount})
            : {replayedOps: 0, skippedOps: []};

        if (replayedOps > 0) {
            let didFilter = !me.remoteFilter && me.filters.some(filter => !filter.disabled && filter.effective);

            if (didFilter) {
                me.filter(true)
            } else if (!me.remoteSort && me.autoSort && me.sorters.length > 0) {
                me.doSort(me._items, true)
            }
        }

        let historyResult = {historyAttached: false, historyDepth: 0};

        if (!hadReadError && snapshot && me.history && !me.history.isDestroyed) {
            historyResult = me.rehydrateHistory({
                recoveryContext: {
                    entries,
                    expectedRecoveryId,
                    meta,
                    pipelineRecoveryId,
                    skippedOps
                },
                snapshot
            })
        }

        let summary = {
            durationMs     : Math.max(0, now() - startTime),
            historyAttached: historyResult.historyAttached,
            historyDepth   : historyResult.historyDepth,
            recordCount    : me.count,
            replayedOps,
            skippedOps
        };

        me.emitLocalHydrate(summary);

        return summary
    }

    /**
     * @summary Instantiates an owned `OfflineJournal` when `offlineJournalConfig` is configured and `offlineJournal` was not explicitly nulled.
     * @protected
     */
    initOfflineJournal() {
        let me                  = this,
            explicitNullJournal = Boolean(
                me.originalConfig
                && Object.hasOwn(me.originalConfig, 'offlineJournal')
                && me.originalConfig.offlineJournal === null
            );

        if (!me.isAllItems && !me.offlineJournal && me.offlineJournalConfig && !explicitNullJournal) {
            me.offlineJournal = {}
        }
    }

    /**
     * @summary Checks whether a journal record's `after` state is already held by `row`, either directly or via a
     * valid causal chain of subsequent journal entries on the same row.
     * @param {Object}                 data
     * @param {String|Number}          data.canonicalKey Canonical key of `row`
     * @param {Number}                 data.entryIndex   Index of the current entry in `ordered`
     * @param {Object[]}               data.ordered      Ascending-`seq` journal entries
     * @param {Object}                 data.rec          Current journal record `{key, before, after}`
     * @param {Object|Neo.data.Record} data.row          Live store row
     * @returns {Boolean}
     * @protected
     */
    isReplayRecordAlreadyApplied({canonicalKey, entryIndex, ordered, rec, row}) {
        let me          = this,
            tracked     = Neo.clone(rec.after, true),
            matchesLive = () => {
                let names   = Object.keys(tracked),
                    current = me.history ? me.history.readValues(row, names) : me.readRowValues(row, names);

                for (const name of names) {
                    if (!Neo.isEqual(me.toPlainDeltaValue(current[name]), tracked[name])) {
                        return false
                    }
                }

                return true
            };

        if (matchesLive()) {
            return true
        }

        for (let i = entryIndex + 1; i < ordered.length; i++) {
            let nextEntry = ordered[i];

            if (!Array.isArray(nextEntry?.records)) {
                continue
            }

            for (const nextRec of nextEntry.records) {
                let nextKey = nextRec?.key;

                if ((typeof nextKey !== 'string' && !Number.isFinite(nextKey))
                    || me.getCanonicalKey(nextKey) !== canonicalKey) {
                    continue
                }

                if (!me.isValidReplayRecord({rec: nextRec, row})) {
                    return false
                }

                let nextBeforeKeys = Object.keys(nextRec.before),
                    nextAfterKeys  = Object.keys(nextRec.after),
                    overlaps       = nextBeforeKeys.some(name => Object.hasOwn(tracked, name))
                        || nextAfterKeys.some(name => Object.hasOwn(tracked, name));

                if (!overlaps) {
                    continue
                }

                for (const name of nextBeforeKeys) {
                    if (Object.hasOwn(tracked, name) && !Neo.isEqual(nextRec.before[name], tracked[name])) {
                        return false
                    }
                }

                for (const name of nextAfterKeys) {
                    tracked[name] = Neo.clone(nextRec.after[name], true)
                }

                if (matchesLive()) {
                    return true
                }
            }
        }

        return false
    }

    /**
     * @summary Validates that a journal record carries writable model fields and valid `before`/`after` plain maps.
     * @param {Object}                 data
     * @param {Object}                 data.rec Journal record `{key, before, after}`
     * @param {Object|Neo.data.Record} data.row Target store row
     * @returns {Boolean}
     * @protected
     */
    isValidReplayRecord({rec, row}) {
        let me              = this,
            keyProperty     = me.getKeyProperty(),
            {model}         = me,
            {after, before} = rec;

        if (!Neo.isObject(before) || !Neo.isObject(after)
            || (!RecordFactory.isRecord(row) && model && me.modelOf(row) !== model)) {
            return false
        }

        let beforeKeys = Object.keys(before),
            afterKeys  = Object.keys(after);

        if (beforeKeys.length === 0 || afterKeys.length === 0) {
            return false
        }

        if (model) {
            for (const name of new Set([...beforeKeys, ...afterKeys])) {
                let field = model.getField(name);

                if (!field || field.calculate || name === keyProperty) {
                    return false
                }
            }
        }

        return true
    }

    /**
     * @summary Verifies that every record endpoint on `side` (`'before'` or `'after'`) of a history step matches the store's live rows.
     * @param {Object} step Snapshot history step containing `records`
     * @param {String} side `'before'` or `'after'`
     * @returns {Boolean}
     * @protected
     */
    matchesSnapshotStep(step, side) {
        let me = this;

        if (!Array.isArray(step?.records) || step.records.length === 0) {
            return false
        }

        for (const rec of step.records) {
            let expected = side === 'after' ? rec?.after : rec?.before;

            if (!Neo.isObject(expected)) {
                return false
            }

            let item = me.getRow(rec.key);

            if (item === undefined) {
                return false
            }

            let names   = Object.keys(expected),
                current = me.history.readValues(item, names);

            for (const name of names) {
                if (!Neo.isEqual(me.toPlainDeltaValue(current[name]), expected[name])) {
                    return false
                }
            }
        }

        return true
    }

    /**
     * @summary Invokes each registered delta observer with a committed `{origin, records}` payload.
     *
     * Observer exceptions are isolated via `Neo.logError` so a failing observer never corrupts store state
     * or blocks sibling observers.
     * @param {Object}   delta
     * @param {String}   delta.origin
     * @param {Object[]} delta.records
     * @protected
     */
    notifyDeltaObservers(delta) {
        let me = this;

        if (!delta?.records?.length || !me.hasDeltaObservers()) {
            return
        }

        for (const observer of [...me[deltaObserversSymbol]]) {
            try {
                observer(delta)
            } catch (error) {
                Neo.logError(error)
            }
        }
    }

    /**
     * @summary Normalizes and queues or delivers an ordinary single-record field edit to registered delta observers.
     *
     * When `defer` is true (during `Store#onRecordChange`), opens a delta scope and queues the committed delta
     * before `recordChange` listeners run so any nested listener edit queues strictly after this outer edit.
     * @param {Object}          data
     * @param {Boolean}         [data.defer=false] True to open a delivery scope and defer until {@link #flushPendingDeltas}
     * @param {Object[]}        data.fields        `{name, oldValue, value}` entries from `recordChange`
     * @param {String}          data.origin        Active write origin
     * @param {Neo.data.Record} data.record        Changed record instance
     * @protected
     */
    notifyRecordDelta({defer=false, fields, origin, record}) {
        let me = this;

        defer && me.beginDeltaScope();

        if (!me.hasDeltaObservers() || !me.shouldRecordHistory(origin) || !fields?.length) {
            return
        }

        let records = me.buildDeltaRecords([{changes: fields, key: me.getKey(record)}]);

        if (records.length > 0) {
            me.queuePendingDelta({origin, records});
            !defer && !(me[deltaScopeDepthSymbol] > 0) && me.flushPendingDeltas()
        }
    }

    /**
     * @summary Queues a committed delta for FIFO delivery once publication completes.
     * @param {Object|null} delta Committed `{origin, records}` payload
     * @protected
     */
    queuePendingDelta(delta) {
        if (delta?.records?.length) {
            (this[pendingDeltasSymbol] ??= []).push(delta)
        }
    }

    /**
     * @summary Reads model field values from a hydrated record or raw Turbo Mode row without hydrating it.
     * @param {Object|Neo.data.Record} item  Target row
     * @param {String[]}               names Field names (dotted for nested fields)
     * @returns {Object}
     * @protected
     */
    readRowValues(item, names) {
        return StoreOffline.readRowValues(item, names)
    }

    /**
     * @summary Registers a callback invoked with `{origin, records}` after each committed local edit or batch.
     * @param {Function} observer Callback receiving `{origin, records}`
     */
    registerDeltaObserver(observer) {
        if (typeof observer !== 'function') {
            throw new TypeError(`${this.className}: delta observer must be a function`)
        }

        (this[deltaObserversSymbol] ??= new Set()).add(observer)
    }

    /**
     * @summary Rehydrates `StoreHistory` only when lineage, staleness, sequence/cursor, and live row endpoints all match.
     *
     * Refuses cleanly with `{historyAttached: false, historyDepth: 0}` without calling `history.hydrateState`
     * whenever any same-recovery invariant fails.
     * @param {Object}      [data={}]
     * @param {Object|null} [data.recoveryContext=null] Recovery metadata, replayed entries, expected/pipeline lineage, and skipped ops
     * @param {Object|null} [data.snapshot=null]        Persisted `StoreHistory` snapshot
     * @returns {{historyAttached: Boolean, historyDepth: Number}}
     * @protected
     */
    rehydrateHistory({recoveryContext=null, snapshot=null}={}) {
        let me      = this,
            refused = {historyAttached: false, historyDepth: 0};

        if (!me.history || me.history.isDestroyed || !snapshot || !recoveryContext) {
            return refused
        }

        if (!Neo.isObject(snapshot) || !Array.isArray(snapshot.rows) || !Number.isInteger(snapshot.cursor)) {
            return refused
        }

        if (snapshot.cursor < -1 || snapshot.cursor >= snapshot.rows.length) {
            return refused
        }

        let {entries, expectedRecoveryId, meta, pipelineRecoveryId, skippedOps} = recoveryContext;

        if (Array.isArray(skippedOps) && skippedOps.length > 0) {
            return refused
        }

        if (!meta || meta.snapshotStale === true) {
            return refused
        }

        let pipelineDbName = me.pipeline?.connection?.dbName,
            journalDbName  = me.offlineJournal?.connection?.dbName;

        if (typeof pipelineDbName === 'string' && pipelineDbName.length > 0
            && typeof journalDbName === 'string' && journalDbName.length > 0
            && pipelineDbName !== journalDbName) {
            return refused
        }

        if (pipelineRecoveryId && pipelineRecoveryId !== meta.recoveryId) {
            return refused
        }

        if (expectedRecoveryId && expectedRecoveryId !== meta.recoveryId) {
            return refused
        }

        if (meta.historySequence != null && snapshot.sequence !== meta.historySequence) {
            return refused
        }

        if (meta.historyCursor != null && snapshot.cursor !== meta.historyCursor) {
            return refused
        }

        if (Array.isArray(entries) && entries.length > 0) {
            let maxEntrySeq      = 0,
                lastHistoryEntry = null;

            for (const entry of entries) {
                if (Number.isFinite(entry?.seq) && entry.seq > maxEntrySeq) {
                    maxEntrySeq = entry.seq
                }

                if (entry?.historySequence != null && Number.isFinite(entry?.seq)) {
                    if (!lastHistoryEntry || entry.seq > lastHistoryEntry.seq) {
                        lastHistoryEntry = entry
                    }
                }
            }

            if (!Number.isFinite(meta.snapshotHeadSeq) || maxEntrySeq > meta.snapshotHeadSeq) {
                return refused
            }

            if (lastHistoryEntry && lastHistoryEntry.seq === meta.snapshotHeadSeq
                && (lastHistoryEntry.historySequence !== snapshot.sequence || lastHistoryEntry.historyCursor !== snapshot.cursor)) {
                return refused
            }
        }

        for (const row of snapshot.rows) {
            if (!Array.isArray(row?.records) || row.records.length === 0) {
                return refused
            }

            for (const rec of row.records) {
                if ((typeof rec?.key !== 'string' && !Number.isFinite(rec?.key)) || me.getRow(rec.key) === undefined) {
                    return refused
                }
            }
        }

        if (snapshot.cursor >= 0 && !me.matchesSnapshotStep(snapshot.rows[snapshot.cursor], 'after')) {
            return refused
        }

        if (snapshot.cursor + 1 < snapshot.rows.length && !me.matchesSnapshotStep(snapshot.rows[snapshot.cursor + 1], 'before')) {
            return refused
        }

        try {
            me.history.hydrateState(snapshot)
        } catch (error) {
            me.emitLocalHydrateError({error, operation: 'rehydrateHistory'});
            return refused
        }

        return {
            historyAttached: true,
            historyDepth   : snapshot.rows.length
        }
    }

    /**
     * @summary Resolves any recovery lineage identifier published by the snapshot pipeline response or distinct local connection.
     * @param {Object|null} response Raw pipeline read response
     * @returns {Promise<String|null>}
     * @protected
     */
    async resolvePipelineRecoveryId(response) {
        let direct = response?.recoveryId ?? response?.meta?.recoveryId ?? null;

        if (typeof direct === 'string' && direct.length > 0) {
            return direct
        }

        let me           = this,
            pipelineConn = me.pipeline?.connection,
            journal      = me.offlineJournal,
            journalConn  = journal?.connection;

        if (!pipelineConn || pipelineConn === journalConn || typeof pipelineConn.read !== 'function') {
            return null
        }

        let isLocalConnection = Boolean(
            pipelineConn.dbName
            || Array.isArray(pipelineConn.objectStores)
            || pipelineConn.stores instanceof Map
        );

        if (!isLocalConnection) {
            return null
        }

        let metaStoreName = journal?.metaStoreName || 'meta';

        if (Array.isArray(pipelineConn.objectStores)
            && !pipelineConn.objectStores.some(spec => spec?.name === metaStoreName)) {
            return null
        }

        try {
            let result = await pipelineConn.read({
                    keys     : ['historySnapshot', 'journalHead'],
                    storeName: metaStoreName
                }),
                rows   = result?.data || [],
                head   = rows.find(item => item?.id === 'journalHead')     || null,
                snap   = rows.find(item => item?.id === 'historySnapshot') || null;

            if (typeof journal?.selectRecoveryId === 'function') {
                return journal.selectRecoveryId(head, snap)
            }

            return head?.recoveryId || snap?.recoveryId || null
        } catch {
            return null
        }
    }

    /**
     * @summary Discards staged batch deltas and restores raw rows when a write seal throws before finalization.
     * @param {Object[]} snapshots Raw-row snapshots captured by `prepareRawRow`
     * @protected
     */
    rollbackRowBatch(snapshots) {
        let me    = this,
            depth = me[deltaScopeDepthSymbol] || 0,
            stack = stagedRowBatches.get(me),
            entry = stack?.at(-1)?.depth === depth ? stack.pop() : null,
            state = reviewedBatches.get(me);

        if (entry?.reviewedState) {
            entry.reviewedState.step = null
        } else if (state?.armed && !state.final && depth === state.depth) {
            state.step = null
        }

        me.restoreRawRows(snapshots)
    }

    /**
     * @summary Runs synchronous mutations under an explicit write origin on the owning Store and restores the prior
     * origin afterwards.
     *
     * Marks `recordChange`, `rowsChange`, and record-observer publications emitted during `fn` with `origin`.
     * Non-local origins (`'history'`, `'hydrate'`, `'sync'`) suppress recording new {@link #history} undo steps
     * while preserving reactive view and observer notifications. Must be called on the owning Store rather than an
     * internal `allItems` projection mirror. Throws if `this.isAllItems` is true, `origin` is invalid, or `fn` returns
     * a Promise/thenable so an async boundary can never leak a store-wide write origin or start deferred work.
     * @param {String}   origin One of `'local'`, `'history'`, `'hydrate'`, or `'sync'`
     * @param {Function} fn     Synchronous callback whose writes run under `origin`
     * @returns {*} The synchronous return value of `fn`
     */
    runWithWriteOrigin(origin, fn) {
        let me       = this,
            previous = me.writeOrigin,
            result;

        if (me.isAllItems) {
            throw new TypeError(`${me.className}: runWithWriteOrigin must be called on the owning Store, not its allItems projection`)
        }

        if (!me.constructor.validWriteOrigins.has(origin)) {
            throw new TypeError(`${me.className}: invalid writeOrigin "${origin}"`)
        }

        if (typeof fn !== 'function') {
            throw new TypeError(`${me.className}: runWithWriteOrigin expects a synchronous function`)
        }

        me.writeOrigin = origin;

        try {
            result = fn();

            if (result && (typeof result === 'object' || typeof result === 'function') && typeof result.then === 'function') {
                // Only native Promises need unhandled-rejection suppression; Promise.resolve() invokes a custom thenable's .then().
                if (result instanceof Promise) {
                    try {
                        Promise.prototype.then.call(result, undefined, () => {})
                    } catch {}
                }

                throw new TypeError(`${me.className}: runWithWriteOrigin callback must be synchronous`)
            }

            return result
        } finally {
            me.writeOrigin = previous
        }
    }

    /**
     * @summary Returns true when the given write origin should record undo/redo steps in {@link #history}.
     * @param {String} [origin=this.writeOrigin] Active write origin
     * @returns {Boolean}
     * @protected
     */
    shouldRecordHistory(origin=this.writeOrigin) {
        return origin === 'local'
    }

    /**
     * @summary Keeps an attached `OfflineJournal` synchronized when `Store#history` changes.
     * @param {Neo.data.StoreHistory|null} value    New history instance
     * @param {Neo.data.StoreHistory|null} oldValue Previous history instance
     * @protected
     */
    syncOfflineJournalHistory(value, oldValue) {
        let me      = this,
            journal = me.offlineJournal;

        if (!journal || journal.isDestroyed || Neo.typeOf(journal) !== 'NeoInstance' || journal.store !== me) {
            return
        }

        if ((me[ownsOfflineJournalSymbol] && !me[explicitNullJournalHistorySymbol])
            || (oldValue && journal.history === oldValue)) {
            journal.history = value || null
        }
    }

    /**
     * @summary Converts a field value to lossless structured-cloneable plain JSON data.
     *
     * Converts `Date` instances to ISO strings and `undefined` to `null`; deep-copies arrays and plain objects
     * with cycle detection; returns `undefined` for non-finite numbers, invalid `Date`s, functions, symbols,
     * class instances, or cyclic graphs.
     * @param {*}   value  Candidate field value
     * @param {Set} [path] Active ancestor references for cycle detection
     * @returns {*}
     * @protected
     */
    toPlainDeltaValue(value, path=new Set()) {
        let me   = this,
            type = Neo.typeOf(value),
            out, plain;

        if (type === null) {
            return null
        }

        if (type === 'Date') {
            return Number.isNaN(value.getTime()) ? undefined : value.toISOString()
        }

        if (type === 'Array' || type === 'Object') {
            if (path.has(value)) {
                return
            }

            out = type === 'Array' ? [] : {};
            path.add(value);

            for (const key of Object.keys(value)) {
                plain = me.toPlainDeltaValue(value[key], path);

                if (plain === undefined) {
                    path.delete(value);
                    return
                }

                out[key] = plain
            }

            path.delete(value);

            return out
        }

        if (typeof value === 'number') {
            return Number.isFinite(value) ? value : undefined
        }

        return typeof value === 'boolean' || typeof value === 'string' ? value : undefined
    }

    /**
     * @summary Removes a previously registered delta observer callback.
     * @param {Function} observer Callback passed to {@link #registerDeltaObserver}
     */
    unregisterDeltaObserver(observer) {
        this[deltaObserversSymbol]?.delete(observer)
    }

    /**
     * @summary Runs {@link Neo.data.Store#updateRows} with invocation-bound strict admission for a reviewed batch.
     *
     * Binds `admission` strictly to this invocation's adoption seal so nested or later writes never inherit strict
     * mode. Throws inside the rollback boundary if any target row goes missing, any proposed value fails adoption,
     * or `history.recordBatch` fails to record the exact expected step.
     * @param {Object[]} changes   `[{key, values}]` entries as `Store#updateRows` accepts
     * @param {Object}   admission `{expectedAdopted, expectedEffective, history, onAdmitted}`
     * @returns {{errors: Error[], missing: Array}}
     * @protected
     */
    updateRowsReviewed(changes, admission) {
        let me = this;

        if (!changes.length || changes.some(({key}) => me.getRow(key) === undefined)) throw new Error(`${me.className}: reviewed batch target row is missing`);

        let state = {admission, depth: 0, entries: new Set(changes), final: false, step: null};

        reviewedBatches.set(me, state);

        try {
            let result = me.updateRows(changes);
            if (result.missing.length || !state.final) throw new Error(`${me.className}: reviewed batch target row is missing`);
            return result
        } finally {
            reviewedBatches.get(me) === state && reviewedBatches.delete(me)
        }
    }

    /**
     * @summary Verifies inside the adoption seal that every row and field of a reviewed batch adopted its exact
     * expected scalar value, throwing to trigger full rollback on any mismatch or missing target.
     * @param {Object[]} rows            `{item, key, values}` batch rows after record and raw adoption
     * @param {Map}      expectedAdopted `Map<key, Map<field, proposedValue>>`
     * @protected
     */
    verifyReviewedAdoption(rows, expectedAdopted) {
        let me = this, seen = new Set();

        if (rows.length !== expectedAdopted.size) throw new Error(`${me.className}: reviewed batch row count mismatch`);

        for (const {item, key} of rows) {
            let expectedFields = expectedAdopted.get(key),
                isRecord       = RecordFactory.isRecord(item);

            if (!expectedFields || seen.has(key)) throw new Error(`${me.className}: reviewed batch unexpected key ${key}`);
            seen.add(key);

            for (const [field, expectedValue] of expectedFields.entries()) {
                let adopted = isRecord ? (field.includes('.') ? item.get(field) : item[field]) : (field.includes('.') ? Neo.ns(field, false, item) : item[field]);
                if (!Object.is(adopted, expectedValue)) throw new Error(`${me.className}: reviewed batch failed to adopt ${field} for ${key}`)
            }
        }
    }

    /**
     * @summary Verifies inside the adoption seal that `history.recordBatch` admitted a fresh frozen step at the
     * cursor whose `records` cover precisely the expected effective edits.
     * @param {Object}                data
     * @param {Map}                   data.expectedEffective `Map<key, Map<field, {base, proposed}>>`
     * @param {Neo.data.StoreHistory} data.history           Expected owning StoreHistory instance
     * @param {Number|null}           [data.seqBefore=null]  History sequence captured before `recordBatch`
     * @param {Object|null}           data.step              Step returned by `StoreHistory#recordBatch`
     * @protected
     */
    verifyReviewedStep({expectedEffective, history, seqBefore=null, step}) {
        let me = this, seen = new Set();

        if (!step || !Object.isFrozen(step) || !history.isAdmittedNextUndo(step) || (seqBefore !== null && history.sequence <= seqBefore)) {
            throw new Error(`${me.className}: reviewed batch was not positively recorded by history`)
        }
        if (!Array.isArray(step.records) || step.records.length !== expectedEffective.size) {
            throw new Error(`${me.className}: reviewed history step row count mismatch`)
        }

        for (const {after, before, key} of step.records) {
            let expectedFields = expectedEffective.get(key);

            if (!expectedFields || seen.has(key)) throw new Error(`${me.className}: reviewed history step unexpected key ${key}`);
            seen.add(key);

            if (Object.keys(before).length !== expectedFields.size || Object.keys(after).length !== expectedFields.size) {
                throw new Error(`${me.className}: reviewed history step field count mismatch for ${key}`)
            }

            for (const [field, {base, proposed}] of expectedFields.entries()) {
                if (!Object.hasOwn(before, field) || !Object.hasOwn(after, field) || !Object.is(before[field], base) || !Object.is(after[field], proposed)) {
                    throw new Error(`${me.className}: reviewed history step value mismatch for ${key}.${field}`)
                }
            }
        }
    }
}

export default Neo.setupClass(StoreOffline);
