import Base          from '../core/Base.mjs';
import RecordFactory from './RecordFactory.mjs';
import Store         from './Store.mjs';
import TreeStore     from './TreeStore.mjs';

const
    emptyRecord          = Object.freeze({}),
    supportedScalarTypes = new Set(['auto', 'boolean', 'float', 'html', 'int', 'integer', 'number', 'string']);

/**
 * @summary Stages field edits for a fixed set of rows beside one flat local Store, explains live conflicts,
 * and resolves pending entries without writing to or hydrating the Store.
 *
 * `Neo.data.StoreProposal` is an opt-in sibling of {@link Neo.data.StoreHistory} that captures canonical keys,
 * opaque row membership proofs, and canonical scalar baselines for the selected target fields and declared
 * prerequisite inputs at construction time. Calling {@link #inspect} reads fresh live values for only the
 * captured keys, classifies conflicts, runs an optional trusted synchronous {@link #validate} callback over
 * detached selected rows, and returns a detached plain review structure `{status, entries}` without mutating
 * or hydrating the Store.
 *
 * **Status values:** `'closed'` (disposed or owning Store destroyed), `'empty'` (active with zero remaining
 * entries), `'conflict'` (at least one entry has a non-null `reason`), or `'ready'` (every entry is clean and
 * validation succeeded).
 *
 * **Entry conflict precedence:** `'missing'` > `'replaced'` > `'target-changed'` > `'input-changed'` >
 * `'rule-failed'` > `null`.
 *
 * **Trusted `validate` callback contract:** Pass a synchronous controller or model method (optionally with
 * {@link #validateScope}) accepting one detached options object `{entries, rows}`. Each item in `rows` has
 * detached `{key, exists, held, base, current, values, proposed, dependencies}` snapshots for the remaining
 * selection. Return `true` or `{ok: true}` for explicit approval, or `{ok: false, refusedKeys: [key, ...]}`
 * for explicit per-key refusal. Thrown, asynchronous (thenable), false, or malformed results fail closed as
 * `'rule-failed'` without writing to the Store. Never execute rules stored inside Store records.
 *
 * @example
 * import Neo           from './node_modules/neo.mjs/src/Neo.mjs';
 * import Store         from './node_modules/neo.mjs/src/data/Store.mjs';
 * import StoreProposal from './node_modules/neo.mjs/src/data/StoreProposal.mjs';
 *
 * const store = Neo.create(Store, {
 *     data       : [{id: 'cedar-library', owner: 'Avery', amount: 10000, status: 'discovery'}],
 *     keyProperty: 'id',
 *     model      : {
 *         fields: [
 *             {name: 'id',     type: 'String'},
 *             {name: 'owner',  type: 'String'},
 *             {name: 'amount', type: 'Float'},
 *             {name: 'status', type: 'String'}
 *         ]
 *     }
 * });
 *
 * const controller = {
 *     validateDealBatch({rows}) {
 *         const refusedKeys = rows
 *             .filter(row => row.proposed.owner === 'Morgan' && row.current.amount < 8000)
 *             .map(row => row.key);
 *
 *         return refusedKeys.length ? {ok: false, refusedKeys} : {ok: true}
 *     }
 * };
 *
 * const proposal = Neo.create(StoreProposal, {
 *     store,
 *     validate     : controller.validateDealBatch,
 *     validateScope: controller,
 *     changes      : [{
 *         key    : 'cedar-library',
 *         values : {owner: 'Morgan'},
 *         depends: ['amount', 'status']
 *     }]
 * });
 *
 * const view = proposal.inspect();
 * proposal.discard();
 *
 * @class Neo.data.StoreProposal
 * @extends Neo.core.Base
 */
class StoreProposal extends Base {
    static config = {
        /**
         * @member {String} className='Neo.data.StoreProposal'
         * @protected
         */
        className: 'Neo.data.StoreProposal',
        /**
         * Construction-time list of staged row edits (`[{key, values, depends}]`).
         * Plain config: replacing it after construction never retargets the captured proposal.
         * @member {Object[]|null} changes=null
         */
        changes: null,
        /**
         * Owning flat local Store whose rows this proposal stages edits against.
         * Plain config: replacing it after construction never retargets the captured proposal.
         * @member {Neo.data.Store|null} store=null
         */
        store: null,
        /**
         * Trusted synchronous app validation callback invoked on detached selected rows during {@link #inspect}.
         * Plain config: replacing it after construction never retargets the captured proposal.
         * @member {Function|null} validate=null
         */
        validate: null,
        /**
         * Optional `this` scope (for example a controller or model instance) bound when invoking {@link #validate}.
         * Plain config: replacing it after construction never retargets the captured proposal.
         * @member {Object|null} validateScope=null
         */
        validateScope: null
    }

    /**
     * Reentrancy guard active while {@link #accept} evaluates and dispatches the reviewed batch.
     * @member {Boolean} #accepting=false
     * @private
     */
    #accepting = false
    /**
     * Current lifecycle state (`'ready'` while active, `'closed'` after disposal or owner teardown).
     * @member {String} #status='ready'
     * @private
     */
    #status = 'ready'
    /**
     * Private owning Store captured at construction; isolated from public `store` rewrites.
     * @member {Neo.data.Store|null} #store=null
     * @private
     */
    #store = null
    /**
     * Cleanup callback returned by `observeConfig(store, 'isDestroying', ...)`.
     * @member {Function|null} #storeDestroyCleanup=null
     * @private
     */
    #storeDestroyCleanup = null
    /**
     * Authoritative per-instance captured targets (`[{key, membership, values: [{base, depends, field, proposed}]}]`).
     * Never exposed directly to callers or projection overrides.
     * @member {Object[]} #targets=[]
     * @private
     */
    #targets = []
    /**
     * Private trusted validation callback captured at construction; isolated from public `validate` rewrites.
     * @member {Function|null} #validate=null
     * @private
     */
    #validate = null
    /**
     * Private scope captured at construction for invoking {@link ##validate}.
     * @member {Object|null} #validateScope=null
     * @private
     */
    #validateScope = null
    /**
     * Active validation nesting depth keeping `keepCurrent()` and `revise()` blocked until the outermost callback exits.
     * @member {Number} #validationDepth=0
     * @private
     */
    #validationDepth = 0

    /**
     * Captures isolated per-instance proposal authority and disposes cleanly if validation fails so no
     * half-constructed instance remains registered.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        try {
            me.captureProposal()
        } catch (error) {
            me.destroy();
            throw error
        }
    }

    /**
     * @summary Synchronously validates and commits the remaining reviewed edits as one reversible Store batch.
     *
     * Recomputes the live comparison and runs the trusted {@link #validate} callback over detached selected rows,
     * then rechecks authoritative membership, canonical scalar validity, non-empty effective edits, local write
     * origin, and the same idle {@link Neo.data.StoreHistory} immediately before dispatching through
     * `Store#updateRowsReviewed`.
     *
     * Inside the Store's rollback seal, verifies that every target adopted its proposed scalar values and that
     * `StoreHistory#recordBatch` admitted a fresh frozen step covering precisely the effective edits. Consumes
     * this proposal before any record, Store, or history listener runs.
     *
     * **Return value and error semantics:**
     * - Returns `{status: 'committed', step}` on clean commit, where `step` is the exact frozen admitted step
     *   (keep `step` with the local owner; check `history.isNextUndo(step)` before action-specific Undo).
     * - If a post-adoption listener (`recordChange` or `rowsChange`) throws after commit, the commit stands and
     *   is never turned into a retryable refusal: returns `{status: 'committed', step, errors: Error[]}`.
     * - Refuses before any live effect (leaving rows, history flags, redo tail, and notifications unchanged)
     *   with `{status: 'refused', reason, entries}` where `reason` is one of `'closed'`, `'busy'`, `'empty'`,
     *   `'origin'`, `'no-history'`, `'history-busy'`, `'store-ineligible'`, `'conflict'`, `'invalid'`,
     *   `'no-op'`, or `'admission-failed'`.
     * @returns {{entries?: Object[], errors?: Error[], reason?: String, status: 'committed'|'refused', step?: Object}}
     */
    accept() {
        let me    = this,
            store = me.#store;

        if (me.#status === 'closed' || me.isDestroyed || me.isDestroying || !store || store.isDestroyed || store.isDestroying) {
            me.#status = 'closed';

            return {
                entries: [],
                reason : 'closed',
                status : 'refused'
            }
        }

        if (me.#validationDepth > 0 || me.#accepting) {
            return {
                entries: [],
                reason : 'busy',
                status : 'refused'
            }
        }

        if (!me.#targets.length) {
            return {
                entries: [],
                reason : 'empty',
                status : 'refused'
            }
        }

        me.#accepting = true;

        try {
            let initialCheck = me.checkWriteEligibility(store);

            if (!initialCheck.ok) {
                return {
                    entries: me.projectEntries(me.buildEntries().entries),
                    reason : initialCheck.reason,
                    status : 'refused'
                }
            }

            let {entries, rows} = me.buildEntries(),
                evaluated       = me.evaluateValidation({entries, rows});

            if (me.#status === 'closed' || me.isDestroyed || me.isDestroying || store.isDestroyed || store.isDestroying) {
                me.#status = 'closed';

                return {
                    entries: [],
                    reason : 'closed',
                    status : 'refused'
                }
            }

            if (evaluated.some(entry => entry.reason !== null)) {
                return {
                    entries: me.projectEntries(evaluated),
                    reason : 'conflict',
                    status : 'refused'
                }
            }

            let postCheck = me.checkWriteEligibility(store, initialCheck.history);

            if (!postCheck.ok) {
                return {
                    entries: me.projectEntries(me.buildEntries().entries),
                    reason : postCheck.reason,
                    status : 'refused'
                }
            }

            let postEntries = me.buildEntries().entries;

            if (postEntries.some(entry => entry.reason !== null)) {
                return {
                    entries: me.projectEntries(postEntries),
                    reason : 'conflict',
                    status : 'refused'
                }
            }

            let plan = me.buildReviewedCommitPlan(store);

            if (!plan.ok) {
                return {
                    entries: me.projectEntries(postEntries),
                    reason : plan.reason,
                    status : 'refused'
                }
            }

            let committedStep = null,
                admission     = {
                    expectedAdopted  : plan.expectedAdopted,
                    expectedEffective: plan.expectedEffective,
                    history          : postCheck.history,
                    onAdmitted       : step => {
                        committedStep = step;
                        me.consumeCommitted()
                    },
                    verifyPrerequisites: (rows, before) => me.verifyReviewedPrerequisites({before, plan, rows, store}),
                    writeErrors        : null
                },
                commitErrors  = [];

            try {
                let outcome = store.updateRowsReviewed(plan.changes, admission);

                if (outcome.errors?.length) {
                    commitErrors = outcome.errors
                }
            } catch (error) {
                if (!committedStep) {
                    let isAlive = me.#status !== 'closed' && !me.isDestroyed && !me.isDestroying && !store.isDestroyed && !store.isDestroying;

                    return {
                        entries: isAlive ? me.projectEntries(me.buildEntries().entries) : [],
                        reason : isAlive ? 'admission-failed' : 'closed',
                        status : 'refused'
                    }
                }

                commitErrors = [...(admission.writeErrors || []), error]
            }

            if (!committedStep) {
                let isAlive = me.#status !== 'closed' && !me.isDestroyed && !me.isDestroying && !store.isDestroyed && !store.isDestroying;

                return {
                    entries: isAlive ? me.projectEntries(me.buildEntries().entries) : [],
                    reason : isAlive ? 'admission-failed' : 'closed',
                    status : 'refused'
                }
            }

            let result = {
                status: 'committed',
                step  : committedStep
            };

            if (commitErrors.length) {
                result.errors = commitErrors
            }

            return result
        } finally {
            me.#accepting = false
        }
    }

    /**
     * @summary Ensures the proposal and its owning Store are active before a resolution operation.
     * @returns {Neo.data.Store}
     * @protected
     */
    assertActive() {
        let me    = this,
            store = me.#store;

        if (me.#validationDepth > 0) {
            throw new TypeError('StoreProposal cannot modify selection during validation')
        }

        if (me.#status === 'closed' || me.isDestroyed || me.isDestroying || !store || store.isDestroyed || store.isDestroying) {
            me.#status = 'closed';
            throw new TypeError('StoreProposal cannot modify a closed proposal')
        }

        return store
    }

    /**
     * @summary Validates that `value` is a canonical, reversible, non-null scalar for `field` without lossy
     * conversion, custom normalization, or length refusal.
     * @param {Object} data
     * @param {Object} data.field     Model field definition
     * @param {String} data.fieldName Canonical model field name (dotted for nested fields)
     * @param {String} data.role      Endpoint role (`'base'` or `'proposed'`)
     * @param {*}      data.value     Scalar value to validate
     * @returns {Boolean|Number|String}
     * @protected
     */
    assertCanonicalScalar({field, fieldName, role, value}) {
        let type = this.assertSupportedFieldDescriptor({field, fieldName, role});

        if (value === null || value === undefined) {
            throw new TypeError(`StoreProposal excludes null and missing values (${role}): ${fieldName}`)
        }

        let isValidType = false;

        if (type === 'string' || type === 'html') {
            isValidType = typeof value === 'string'
        } else if (type === 'boolean') {
            isValidType = typeof value === 'boolean'
        } else if (type === 'int' || type === 'integer') {
            isValidType = typeof value === 'number' && Number.isSafeInteger(value) && !Object.is(value, -0)
        } else if (type === 'float' || type === 'number') {
            isValidType = typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0)
        } else {
            isValidType = typeof value === 'string'
                || typeof value === 'boolean'
                || (typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0))
        }

        if (!isValidType) {
            throw new TypeError(`StoreProposal requires a canonical scalar value (${role}): ${fieldName}`)
        }

        let length = String(value).length;

        if (Object.hasOwn(field, 'maxLength') && length > field.maxLength) {
            throw new TypeError(`StoreProposal value exceeds maxLength (${role}): ${fieldName}`)
        }

        if (Object.hasOwn(field, 'minLength') && length < field.minLength) {
            throw new TypeError(`StoreProposal value is shorter than minLength (${role}): ${fieldName}`)
        }

        let parsed = RecordFactory.parseRecordValue({
            field,
            fieldName,
            record: emptyRecord,
            value
        });

        if (!Object.is(parsed, value)) {
            throw new TypeError(`StoreProposal refuses lossy conversion or normalization (${role}): ${fieldName}`)
        }

        return value
    }

    /**
     * @summary Ensures a canonical target key is an immutable string or finite numeric primitive before capture.
     * Rejects objects, arrays, symbols, booleans, `NaN`, `Infinity`, and `-0` so neither caller nor view can
     * mutate held row identity through `inspect()`.
     * @param {*} key Canonical or held row key
     * @returns {Number|String}
     * @protected
     */
    assertImmutableKey(key) {
        if (typeof key === 'string' || (typeof key === 'number' && Number.isFinite(key) && !Object.is(key, -0))) {
            return key
        }

        throw new TypeError(`StoreProposal requires an immutable string or finite numeric key: ${String(key)}`)
    }

    /**
     * @summary Validates a model field descriptor before reading or resolving any live row value.
     * Rejects undeclared, calculated, converted, mapped, and non-scalar field types without invoking converters.
     * @param {Object} data
     * @param {Object} data.field     Model field definition
     * @param {String} data.fieldName Canonical model field name
     * @param {String} data.role      Endpoint role (`'base'` or `'proposed'`)
     * @returns {String} Normalized lowercase field type
     * @protected
     */
    assertSupportedFieldDescriptor({field, fieldName, role}) {
        if (!field) {
            throw new TypeError(`StoreProposal requires a declared model field: ${fieldName}`)
        }

        if (field.calculate) {
            throw new TypeError(`StoreProposal does not support calculated field (${role}): ${fieldName}`)
        }

        if (field.convert) {
            throw new TypeError(`StoreProposal does not support custom field converters (${role}): ${fieldName}`)
        }

        if (field.mapping && field.mapping !== fieldName) {
            throw new TypeError(`StoreProposal does not support mapped fields (${role}): ${fieldName}`)
        }

        let type = field.type?.toLowerCase() || 'auto';

        if (!supportedScalarTypes.has(type)) {
            throw new TypeError(`StoreProposal does not support field type "${field.type}" (${role}): ${fieldName}`)
        }

        return type
    }

    /**
     * @summary Pulls fresh detached comparison entries and detached validation rows from the owning Store for
     * only the captured remaining targets, applying deterministic conflict precedence.
     * Never exposes membership tokens or live row references.
     * @returns {{entries: Object[], rows: Object[]}}
     * @protected
     */
    buildEntries() {
        let me      = this,
            store   = me.#store,
            entries = [],
            rows    = [];

        for (const target of me.#targets) {
            let liveItem  = store.getRow(target.key),
                exists    = Boolean(liveItem),
                held      = exists && Object.is(store.getKey(liveItem), target.key) && store.hasMembership(target.key, target.membership),
                item      = held ? liveItem : undefined,
                fieldSet  = new Set(),
                rowBase   = {},
                rowDeps   = {},
                rowValues = {};

            for (const spec of target.values) {
                fieldSet.add(spec.field);

                for (const dep of spec.depends) {
                    fieldSet.add(dep.field)
                }
            }

            let fieldNames    = [...fieldSet],
                currentValues = me.readCurrentRowValues(item, fieldNames),
                rowProposed   = {};

            for (const fieldName of fieldNames) {
                rowProposed[fieldName] = me.cloneDetachedValue(currentValues[fieldName])
            }

            for (const spec of target.values) {
                let reason = me.classifyEntry({currentValues, exists, held, spec});

                rowBase[spec.field]     = spec.base;
                rowValues[spec.field]   = spec.proposed;
                rowProposed[spec.field] = spec.proposed;

                for (const dep of spec.depends) {
                    if (!Object.hasOwn(rowBase, dep.field)) {
                        rowBase[dep.field] = dep.base
                    }

                    if (!Object.hasOwn(rowDeps, dep.field)) {
                        rowDeps[dep.field] = {
                            base   : dep.base,
                            current: me.cloneDetachedValue(currentValues[dep.field])
                        }
                    }
                }

                entries.push({
                    base        : spec.base,
                    current     : me.cloneDetachedValue(currentValues[spec.field]),
                    dependencies: spec.depends.map(dep => ({
                        base   : dep.base,
                        current: me.cloneDetachedValue(currentValues[dep.field]),
                        field  : dep.field
                    })),
                    field   : spec.field,
                    key     : target.key,
                    proposed: spec.proposed,
                    reason
                })
            }

            rows.push({
                base        : rowBase,
                current     : currentValues,
                dependencies: rowDeps,
                exists,
                held,
                key         : target.key,
                proposed    : rowProposed,
                values      : rowValues
            })
        }

        return {entries, rows}
    }

    /**
     * @summary Builds authoritative `updateRows` changes and strict adoption/history expectations directly from
     * private captured targets, re-verifying membership, model field descriptors, canonical scalar endpoints,
     * and that at least one effective edit exists.
     * @param {Neo.data.Store} store Owning Store
     * @returns {{changes?: Object[], expectedAdopted?: Map, expectedEffective?: Map, ok: Boolean, reason?: String}}
     * @protected
     */
    buildReviewedCommitPlan(store) {
        let me                  = this,
            keyProperty         = store.getKeyProperty(),
            model               = store.model,
            changes             = [],
            expectedAdopted     = new Map(),
            expectedDepends     = new Map(),
            expectedEffective   = new Map(),
            expectedMemberships = new Map();

        if (!model) {
            return {ok: false, reason: 'store-ineligible'}
        }

        for (const target of me.#targets) {
            let item = store.getRow(target.key);

            if (!item || !Object.is(store.getKey(item), target.key) || !store.hasMembership(target.key, target.membership)) {
                return {ok: false, reason: 'conflict'}
            }

            if (!RecordFactory.isRecord(item) && store.modelOf(item) !== model) {
                return {ok: false, reason: 'invalid'}
            }

            let fieldSet = new Set();

            for (const spec of target.values) {
                fieldSet.add(spec.field);

                for (const dep of spec.depends) {
                    fieldSet.add(dep.field)
                }
            }

            let liveValues;

            try {
                liveValues = me.readValidatedRowValues({fieldNames: [...fieldSet], item, model, store})
            } catch {
                return {ok: false, reason: 'invalid'}
            }

            let rowValues     = {},
                adoptedFields = new Map(),
                depFields     = new Map(),
                effFields     = new Map();

            for (const spec of target.values) {
                let field = model.getField(spec.field);

                if (!field || spec.field === keyProperty || field.calculate) {
                    return {ok: false, reason: 'invalid'}
                }

                try {
                    me.assertCanonicalScalar({
                        field,
                        fieldName: spec.field,
                        role     : 'proposed',
                        value    : spec.proposed
                    })
                } catch {
                    return {ok: false, reason: 'invalid'}
                }

                if (!Object.is(liveValues[spec.field], spec.base)) {
                    return {ok: false, reason: 'conflict'}
                }

                for (const dep of spec.depends) {
                    if (!Object.is(liveValues[dep.field], dep.base)) {
                        return {ok: false, reason: 'conflict'}
                    }
                    depFields.set(dep.field, dep.base)
                }

                rowValues[spec.field] = spec.proposed;
                adoptedFields.set(spec.field, spec.proposed);

                if (!Object.is(spec.base, spec.proposed)) {
                    effFields.set(spec.field, {base: spec.base, proposed: spec.proposed})
                }
            }

            changes.push({key: target.key, values: rowValues});
            expectedAdopted.set(target.key, adoptedFields);
            expectedMemberships.set(target.key, target.membership);
            depFields.size && expectedDepends.set(target.key, depFields);

            if (effFields.size) {
                expectedEffective.set(target.key, effFields)
            }
        }

        if (!expectedEffective.size) {
            return {ok: false, reason: 'no-op'}
        }

        return {
            changes,
            expectedAdopted,
            expectedDepends,
            expectedEffective,
            expectedMemberships,
            ok: true
        }
    }

    /**
     * @summary Validates the owning Store, requested changes, declared dependencies, and row values, then
     * captures immutable per-instance proposal authority and observes owner teardown.
     * @protected
     */
    captureProposal() {
        let me            = this,
            store         = me.store,
            changes       = me.changes,
            validate      = me.validate,
            validateScope = me.validateScope;

        me.validateStore(store);

        if (validate !== null && validate !== undefined && typeof validate !== 'function') {
            throw new TypeError('StoreProposal validate config must be a function or null')
        }

        if (validateScope !== null && validateScope !== undefined && typeof validateScope !== 'object') {
            throw new TypeError('StoreProposal validateScope config must be an object or null')
        }

        if (!Array.isArray(changes) || !changes.length) {
            throw new TypeError('StoreProposal requires a non-empty changes array')
        }

        let keyProperty = store.getKeyProperty(),
            model       = store.model,
            seenKeys    = new Set(),
            targets     = [];

        for (const change of changes) {
            if (!Neo.isObject(change)) {
                throw new TypeError('StoreProposal change entry must be a plain object')
            }

            if (change.key === null || change.key === undefined) {
                throw new TypeError('StoreProposal change entry requires a key')
            }

            let canonicalKey = store.getCanonicalKey(change.key);

            if (canonicalKey === undefined) {
                throw new TypeError(`StoreProposal cannot canonicalize key: ${change.key}`)
            }

            me.assertImmutableKey(canonicalKey);

            let item = store.getRow(canonicalKey);

            if (!item) {
                throw new TypeError(`StoreProposal target row was not found: ${canonicalKey}`)
            }

            let rowKey = store.getKey(item);

            me.assertImmutableKey(rowKey);

            if (!Object.is(rowKey, canonicalKey)) {
                throw new TypeError(`StoreProposal row key mismatch for: ${canonicalKey}`)
            }

            if (seenKeys.has(rowKey)) {
                throw new TypeError(`StoreProposal received duplicate canonical key: ${rowKey}`)
            }

            if (!RecordFactory.isRecord(item) && store.modelOf(item) !== model) {
                throw new TypeError(`StoreProposal requires rows matching the Store model: ${rowKey}`)
            }

            seenKeys.add(rowKey);

            if (!Neo.isObject(change.values)) {
                throw new TypeError(`StoreProposal change entry requires a values map: ${rowKey}`)
            }

            let valueNames = Object.keys(change.values);

            if (!valueNames.length) {
                throw new TypeError(`StoreProposal change entry requires at least one edited field: ${rowKey}`)
            }

            let proposedSpecs = [];

            for (const fieldName of valueNames) {
                let field = model.getField(fieldName);

                if (!field || fieldName === keyProperty || field.calculate) {
                    throw new TypeError(`StoreProposal requires a declared, writable, non-key field: ${fieldName}`)
                }

                let proposed = me.assertCanonicalScalar({
                    field,
                    fieldName,
                    role : 'proposed',
                    value: change.values[fieldName]
                });

                proposedSpecs.push({field: fieldName, proposed})
            }

            let depNames = [];

            if (change.depends !== undefined) {
                if (!Array.isArray(change.depends)) {
                    throw new TypeError(`StoreProposal depends must be an array of field names: ${rowKey}`)
                }

                let seenDepends = new Set();

                for (const depName of change.depends) {
                    if (typeof depName !== 'string' || !depName) {
                        throw new TypeError(`StoreProposal dependency name must be a non-empty string: ${rowKey}`)
                    }

                    let depField = model.getField(depName);

                    me.assertSupportedFieldDescriptor({field: depField, fieldName: depName, role: 'base'});

                    if (!seenDepends.has(depName)) {
                        seenDepends.add(depName);
                        depNames.push(depName)
                    }
                }
            }

            let selectedFields = [...new Set([...valueNames, ...depNames])],
                baseValues     = me.readValidatedRowValues({fieldNames: selectedFields, item, model, store}),
                membership     = store.captureMembership(rowKey);

            if (!membership) {
                throw new TypeError(`StoreProposal failed to capture membership for row: ${rowKey}`)
            }

            let initialDepends = Object.freeze(depNames.map(field => Object.freeze({
                base : baseValues[field],
                field
            })));

            targets.push({
                key   : rowKey,
                membership,
                values: proposedSpecs.map(({field, proposed}) => Object.freeze({
                    base   : baseValues[field],
                    depends: initialDepends,
                    field,
                    proposed
                }))
            })
        }

        me.#status              = 'ready';
        me.#store               = store;
        me.#targets             = targets;
        me.#validate            = validate || null;
        me.#validateScope       = validateScope || null;
        me.#storeDestroyCleanup = me.observeConfig(store, 'isDestroying', me.onStoreIsDestroying.bind(me))
    }

    /**
     * @summary Checks whether `store` is eligible for a reviewed local batch commit right now: complete local
     * population, `'local'` write origin (`shouldRecordHistory()`), and an active idle `StoreHistory` matching
     * `expectedHistory` when supplied.
     * @param {Neo.data.Store}             store             Owning Store
     * @param {Neo.data.StoreHistory|null} [expectedHistory] Previously verified history instance
     * @returns {{history?: Neo.data.StoreHistory, ok: Boolean, reason?: String}}
     * @protected
     */
    checkWriteEligibility(store, expectedHistory=null) {
        if (!store || store.isDestroyed || store.isDestroying) {
            return {ok: false, reason: 'closed'}
        }

        if (!store.model || store.isPipelinePushProjectionUncertain() || store.isPopulationIncomplete()) {
            return {ok: false, reason: 'store-ineligible'}
        }

        if (!store.shouldRecordHistory()) {
            return {ok: false, reason: 'origin'}
        }

        let history = store.history;

        if (!history || history.isDestroyed || history.isDestroying || history.store !== store) {
            return {ok: false, reason: 'no-history'}
        }

        if (expectedHistory && history !== expectedHistory) {
            return {ok: false, reason: 'no-history'}
        }

        if (history.applying || history.admitting) {
            return {ok: false, reason: 'history-busy'}
        }

        return {history, ok: true}
    }

    /**
     * @summary Classifies one entry's structural or staleness conflict according to strict precedence:
     * `'missing'` > `'replaced'` > `'target-changed'` > `'input-changed'` > `null`.
     * Overridable by subclasses without mutating private captured baselines.
     * @param {Object}  data
     * @param {Object}  data.currentValues Fresh detached current field values for the held row
     * @param {Boolean} data.exists        True when `store.getRow(key)` currently finds a row
     * @param {Boolean} data.held          True when `store.hasMembership(key, membership)` holds
     * @param {Object}  data.spec          Captured per-field `{base, depends, field, proposed}` spec
     * @returns {'missing'|'replaced'|'target-changed'|'input-changed'|null}
     * @protected
     */
    classifyEntry({currentValues, exists, held, spec}) {
        if (!exists) {
            return 'missing'
        }

        if (!held) {
            return 'replaced'
        }

        if (!Object.is(currentValues[spec.field], spec.base)) {
            return 'target-changed'
        }

        if (spec.depends.some(dep => !Object.is(currentValues[dep.field], dep.base))) {
            return 'input-changed'
        }

        return null
    }

    /**
     * @summary Returns a deeply detached copy of `value` so live mutable containers (`Map`, `Set`, `TypedArray`,
     * `DataView`, `ArrayBuffer`, `Date`, `RegExp`, `Array`, and objects) can never reach callers or projection
     * hooks by reference after a later live Store mutation.
     * @param {*}       value Live field value read from a held row
     * @param {WeakMap} [seen=new WeakMap()] Cycle-tracking map for recursive cloning
     * @returns {*}
     * @protected
     */
    cloneDetachedValue(value, seen=new WeakMap()) {
        if (value === null || (typeof value !== 'object' && typeof value !== 'function')) {
            return value
        }

        if (typeof value === 'function') {
            return undefined
        }

        if (seen.has(value)) {
            return seen.get(value)
        }

        if (value instanceof Date) {
            return new Date(value.getTime())
        }

        if (value instanceof RegExp) {
            return new RegExp(value.source, value.flags)
        }

        if (value instanceof ArrayBuffer) {
            return value.slice(0)
        }

        if (ArrayBuffer.isView(value)) {
            let bufferCopy = value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);

            return value instanceof DataView ? new DataView(bufferCopy) : new value.constructor(bufferCopy)
        }

        let me = this;

        if (value instanceof Map) {
            let copy = new Map();

            seen.set(value, copy);

            for (const [k, v] of value.entries()) {
                copy.set(me.cloneDetachedValue(k, seen), me.cloneDetachedValue(v, seen))
            }

            return copy
        }

        if (value instanceof Set) {
            let copy = new Set();

            seen.set(value, copy);

            for (const item of value.values()) {
                copy.add(me.cloneDetachedValue(item, seen))
            }

            return copy
        }

        if (Array.isArray(value)) {
            let copy = [];

            seen.set(value, copy);

            for (let i = 0; i < value.length; i++) {
                copy[i] = me.cloneDetachedValue(value[i], seen)
            }

            return copy
        }

        let copy = {};

        seen.set(value, copy);

        for (const [k, v] of Object.entries(value)) {
            copy[k] = me.cloneDetachedValue(v, seen)
        }

        return copy
    }

    /**
     * @summary Consumes and closes this proposal synchronously inside the adoption seal before any listener runs,
     * ensuring repeat `accept()`, `discard()`, or reentrant publication listeners can never commit another step.
     * @protected
     */
    consumeCommitted() {
        let me = this;

        me.#storeDestroyCleanup?.();
        me.#storeDestroyCleanup = null;
        me.#status              = 'closed';
        me.#store               = null;
        me.#targets             = [];
        me.#validate            = null;
        me.#validateScope       = null
    }

    /**
     * @summary Releases store observations, private authority, and config references, then unregisters the instance.
     * @param {...*} args Arguments forwarded to `super.destroy()`
     */
    destroy(...args) {
        let me = this;

        if (me.isDestroyed) {
            return
        }

        me.#storeDestroyCleanup?.();
        me.#storeDestroyCleanup = null;
        me.#status              = 'closed';
        me.#store               = null;
        me.#targets             = [];
        me.#validate            = null;
        me.#validateScope       = null;

        me.set({
            changes      : null,
            store        : null,
            validate     : null,
            validateScope: null
        });

        super.destroy(...args)
    }

    /**
     * @summary Closes and disposes this proposal idempotently without writing to or hydrating the Store.
     * Closed proposals cannot regain a Store or produce active entries.
     * @returns {{entries: Object[], status: String}} Detached closed review view
     */
    discard() {
        let me = this;

        me.#status = 'closed';

        if (!me.isDestroyed && !me.isDestroying) {
            me.destroy()
        }

        return {
            entries: [],
            status : 'closed'
        }
    }

    /**
     * @summary Runs the trusted synchronous {@link #validate} callback against deeply detached copies of the
     * remaining selected rows and applies `'rule-failed'` strictly below structural and staleness reasons.
     * Overridable by subclasses; thrown, asynchronous, or non-explicit results fail closed.
     * @param {Object}   data
     * @param {Object[]} data.entries Fresh classified entries for the current selection
     * @param {Object[]} data.rows    Fresh detached row snapshots for the current selection
     * @returns {Object[]} Entries with `'rule-failed'` applied where refused
     * @protected
     */
    evaluateValidation({entries, rows}) {
        let me       = this,
            validate = me.#validate;

        if (!validate || !entries.length) {
            return entries
        }

        let activeKeys      = new Set(rows.map(row => row.key)),
            detachedEntries = me.cloneDetachedValue(entries),
            detachedRows    = me.cloneDetachedValue(rows),
            outcome;

        me.#validationDepth++;

        try {
            let rawResult = validate.call(me.#validateScope || null, {
                entries: detachedEntries,
                rows   : detachedRows
            });

            outcome = me.normalizeValidationResult(rawResult, activeKeys)
        } catch {
            outcome = {failAll: true, ok: false, refusedKeys: new Set()}
        } finally {
            me.#validationDepth = Math.max(0, me.#validationDepth - 1)
        }

        if (outcome.ok) {
            return entries
        }

        for (const entry of entries) {
            if (entry.reason === null && (outcome.failAll || outcome.refusedKeys.has(entry.key))) {
                entry.reason = 'rule-failed'
            }
        }

        return entries
    }

    /**
     * @summary Checks uninterrupted membership for a captured key without exposing the opaque membership token.
     * @param {Number|String} key Canonical target key
     * @returns {Boolean}
     * @protected
     */
    hasTargetMembership(key) {
        let me    = this,
            store = me.#store;

        if (me.#status === 'closed' || !store || store.isDestroyed || store.isDestroying) {
            return false
        }

        let target = me.#targets.find(entry => Object.is(entry.key, key));

        return Boolean(target && store.hasMembership(target.key, target.membership))
    }

    /**
     * @summary Pulls fresh live values for the remaining captured keys without hydrating or mutating the Store,
     * classifies conflicts and app rules, and returns a detached `{status, entries}` review snapshot.
     * @returns {{entries: Object[], status: 'ready'|'conflict'|'empty'|'closed'}} Detached review snapshot
     */
    inspect() {
        let me    = this,
            store = me.#store;

        if (me.#status === 'closed' || me.isDestroyed || me.isDestroying || !store || store.isDestroyed || store.isDestroying) {
            me.#status = 'closed';

            return {
                entries: [],
                status : 'closed'
            }
        }

        if (!me.#targets.length) {
            return {
                entries: [],
                status : 'empty'
            }
        }

        let {entries, rows} = me.buildEntries(),
            evaluated       = me.evaluateValidation({entries, rows});

        if (me.#status === 'closed' || me.isDestroyed || me.isDestroying) {
            return {
                entries: [],
                status : 'closed'
            }
        }

        let hasConflict = evaluated.some(entry => entry.reason !== null);

        return {
            entries: me.projectEntries(evaluated),
            status : hasConflict ? 'conflict' : 'ready'
        }
    }

    /**
     * @summary Drops a pending row (`keepCurrent(key)`) or one named field on that row (`keepCurrent({key, field})`)
     * from the proposal so the current live value is kept, then re-evaluates the remaining selection.
     * Never writes to or hydrates the Store.
     * @param {Number|String|{field?: String, key: Number|String}} target Canonical row key or `{key, field}` descriptor
     * @returns {{entries: Object[], status: 'ready'|'conflict'|'empty'|'closed'}} Fresh detached review snapshot
     */
    keepCurrent(target) {
        let me    = this,
            store = me.assertActive(),
            field, rawKey;

        if (Neo.isObject(target)) {
            rawKey = target.key;
            field  = target.field
        } else {
            rawKey = target
        }

        if (rawKey === null || rawKey === undefined) {
            throw new TypeError('StoreProposal#keepCurrent requires a key')
        }

        if (field !== undefined && field !== null && (typeof field !== 'string' || !field)) {
            throw new TypeError('StoreProposal#keepCurrent field must be a non-empty string when provided')
        }

        let canonicalKey = store.getCanonicalKey(rawKey);

        if (canonicalKey === undefined) {
            throw new TypeError(`StoreProposal#keepCurrent cannot canonicalize key: ${rawKey}`)
        }

        me.assertImmutableKey(canonicalKey);

        let targetIndex = me.#targets.findIndex(entry => Object.is(entry.key, canonicalKey));

        if (targetIndex < 0) {
            throw new TypeError(`StoreProposal#keepCurrent target key is not pending: ${canonicalKey}`)
        }

        if (field === undefined || field === null) {
            me.#targets.splice(targetIndex, 1)
        } else {
            let entry      = me.#targets[targetIndex],
                fieldIndex = entry.values.findIndex(spec => spec.field === field);

            if (fieldIndex < 0) {
                throw new TypeError(`StoreProposal#keepCurrent field is not pending for key ${canonicalKey}: ${field}`)
            }

            entry.values.splice(fieldIndex, 1);

            if (!entry.values.length) {
                me.#targets.splice(targetIndex, 1)
            }
        }

        return me.inspect()
    }

    /**
     * @summary Interprets the raw return value of {@link #validate}, requiring explicit approval or explicit
     * per-key refusal and failing closed on asynchronous, false, or unrecognized outcomes.
     * @param {*}   result     Raw value returned by the validator callback
     * @param {Set} activeKeys Canonical keys currently present in the remaining selection
     * @returns {{failAll: Boolean, ok: Boolean, refusedKeys: Set}}
     * @protected
     */
    normalizeValidationResult(result, activeKeys) {
        let store = this.#store;

        if (result !== null && (typeof result === 'object' || typeof result === 'function') && typeof result.then === 'function') {
            // Prevent unhandled rejections from async validators while rejecting them fail-closed.
            Promise.resolve(result).catch(() => {});
            return {failAll: true, ok: false, refusedKeys: new Set()}
        }

        if (result === true) {
            return {failAll: false, ok: true, refusedKeys: new Set()}
        }

        if (!Neo.isObject(result)) {
            return {failAll: true, ok: false, refusedKeys: new Set()}
        }

        let explicitSuccess = result.ok === true || result.valid === true,
            explicitFailure = result.ok === false || result.valid === false,
            rawRefused      = result.refusedKeys ?? result.keys ?? result.refused,
            hasRefusedField = rawRefused !== undefined && rawRefused !== null,
            refusedKeys     = new Set();

        if (hasRefusedField) {
            let candidates = Array.isArray(rawRefused) || rawRefused instanceof Set
                ? [...rawRefused]
                : (Neo.isObject(rawRefused) ? Object.keys(rawRefused) : null);

            if (!candidates) {
                return {failAll: true, ok: false, refusedKeys: new Set()}
            }

            for (const key of candidates) {
                let canonical = activeKeys.has(key) ? key : store?.getCanonicalKey(key);

                if (canonical !== undefined && activeKeys.has(canonical)) {
                    refusedKeys.add(canonical)
                }
            }
        }

        if (
            explicitSuccess
            && !explicitFailure
            && refusedKeys.size === 0
            && (!hasRefusedField || (Array.isArray(rawRefused) && rawRefused.length === 0) || (rawRefused instanceof Set && rawRefused.size === 0))
        ) {
            return {failAll: false, ok: true, refusedKeys}
        }

        if (refusedKeys.size > 0) {
            return {failAll: false, ok: false, refusedKeys}
        }

        return {failAll: true, ok: false, refusedKeys}
    }

    /**
     * @summary Disposes this proposal immediately when its owning Store begins teardown.
     * @param {Boolean} value    New `isDestroying` flag on the owning Store
     * @param {Boolean} oldValue Previous `isDestroying` flag on the owning Store
     * @protected
     */
    onStoreIsDestroying(value, oldValue) {
        if (value) {
            this.discard()
        }
    }

    /**
     * @summary Overridable hook projecting detached comparison entries for display consumers.
     * Subclasses may override this method or {@link #projectEntry} without affecting captured private baselines.
     * @param {Object[]} entries Fresh detached comparison entries
     * @returns {Object[]}
     * @protected
     */
    projectEntries(entries) {
        return entries.map(entry => this.projectEntry(entry))
    }

    /**
     * @summary Overridable per-entry projection hook returning one detached comparison entry.
     * @param {Object} entry Fresh detached entry `{key, field, base, current, proposed, dependencies, reason}`
     * @returns {Object}
     * @protected
     */
    projectEntry(entry) {
        return {
            base        : entry.base,
            current     : entry.current,
            dependencies: entry.dependencies.map(dep => ({
                base   : dep.base,
                current: dep.current,
                field  : dep.field
            })),
            field   : entry.field,
            key     : entry.key,
            proposed: entry.proposed,
            reason  : entry.reason
        }
    }

    /**
     * @summary Reads fresh detached current values for only `fieldNames` from a held row via `Store#resolveRow()`.
     * Never hydrates a raw row and never mutates live data or Soft Hydration caches.
     * @param {Object|Neo.data.Record|undefined} item       Held row returned by `Store#getRow()`
     * @param {String[]}                         fieldNames Selected fields and declared dependencies
     * @returns {Object} Detached map of field name to current value
     * @protected
     */
    readCurrentRowValues(item, fieldNames) {
        let me     = this,
            values = {};

        if (!item) {
            return values
        }

        let resolved = me.#store.resolveRow(item, fieldNames);

        for (const fieldName of fieldNames) {
            values[fieldName] = me.cloneDetachedValue(me.readFieldValue(resolved, fieldName))
        }

        return values
    }

    /**
     * @summary Reads one field value from a resolved raw copy or live Record without creating a Record.
     * @param {Object|Neo.data.Record} row       Resolved raw copy or live Record
     * @param {String}                 fieldName Model field name (dotted for nested fields)
     * @returns {*}
     * @protected
     */
    readFieldValue(row, fieldName) {
        if (RecordFactory.isRecord(row)) {
            return fieldName.includes('.') ? row.get(fieldName) : row[fieldName]
        }

        return fieldName.includes('.') ? Neo.ns(fieldName, false, row) : row[fieldName]
    }

    /**
     * @summary Reads an own stored property path from a restored shallow raw row copy without prototype lookup.
     * @param {Object} rawOwn    Shallow copy restored with `RecordFactory.restoreOwnValues()`
     * @param {String} fieldName Model field name (dotted for nested fields)
     * @returns {{exists: Boolean, value: *}}
     * @protected
     */
    readOwnPath(rawOwn, fieldName) {
        if (!fieldName.includes('.')) {
            return Object.hasOwn(rawOwn, fieldName)
                ? {exists: true, value: rawOwn[fieldName]}
                : {exists: false, value: undefined}
        }

        let cursor = rawOwn,
            parts  = fieldName.split('.');

        for (const part of parts) {
            if (!cursor || typeof cursor !== 'object' || !Object.hasOwn(cursor, part)) {
                return {exists: false, value: undefined}
            }

            cursor = cursor[part]
        }

        return {exists: true, value: cursor}
    }

    /**
     * @summary Reads and validates selected scalar baselines on a held row using `Store#resolveRow()`.
     * For raw rows, restores cached Soft Hydration originals on a shallow copy before conversion and verifies
     * hydration stability while preserving the live row and its cache untouched.
     * @param {Object}                data
     * @param {String[]}              data.fieldNames Selected target and dependency field names
     * @param {Object|Neo.data.Record} data.item      Held row returned by `Store#getRow()`
     * @param {Neo.data.Model}        data.model      Owning Store model
     * @param {Neo.data.Store}        data.store      Owning Store
     * @returns {Object} Map of field name to validated scalar baseline
     * @protected
     */
    readValidatedRowValues({fieldNames, item, model, store}) {
        let me       = this,
            isRecord = RecordFactory.isRecord(item),
            fields   = new Map(),
            values   = {};

        for (const fieldName of fieldNames) {
            let field = model.getField(fieldName);

            me.assertSupportedFieldDescriptor({field, fieldName, role: 'base'});
            fields.set(fieldName, field)
        }

        if (isRecord) {
            let resolved = store.resolveRow(item, fieldNames);

            for (const fieldName of fieldNames) {
                let field = fields.get(fieldName),
                    value = me.readFieldValue(resolved, fieldName);

                values[fieldName] = me.assertCanonicalScalar({field, fieldName, role: 'base', value})
            }

            return values
        }

        let rawOwn = RecordFactory.restoreOwnValues({...item});

        for (const fieldName of fieldNames) {
            let field  = fields.get(fieldName),
                stored = me.readOwnPath(rawOwn, fieldName);

            if (!stored.exists) {
                throw new TypeError(`StoreProposal excludes missing field values (base): ${fieldName}`)
            }

            values[fieldName] = me.assertCanonicalScalar({field, fieldName, role: 'base', value: stored.value})
        }

        let resolved = store.resolveRow(item, fieldNames);

        for (const fieldName of fieldNames) {
            let resolvedValue = me.readFieldValue(resolved, fieldName);

            if (!Object.is(resolvedValue, values[fieldName])) {
                throw new TypeError(`StoreProposal requires stable typed values through hydration: ${fieldName}`)
            }
        }

        return values
    }

    /**
     * @summary Deliberately revises one staged field on a still-held original row, refreshing ONLY that field's
     * baseline, proposed value, and declared dependency baselines while leaving sibling fields and other rows
     * untouched, then re-evaluates the remaining selection. Refuses missing or replaced rows without mutation.
     * @param {Object}        change          `{key, field, proposed}` (or `{key, field, value}` / `{key, values: {[field]: proposed}}`)
     * @param {String}        [change.field]  Canonical staged field name to revise
     * @param {Number|String} change.key      Canonical row key
     * @param {*}             [change.proposed] New canonical scalar proposed value
     * @param {*}             [change.value]  Alias for `proposed` when `proposed` is omitted
     * @param {Object}        [change.values] Single-field `{[field]: proposed}` map
     * @returns {{entries: Object[], status: 'ready'|'conflict'|'empty'|'closed'}} Fresh detached review snapshot
     */
    revise(change) {
        let me    = this,
            store = me.assertActive();

        if (!Neo.isObject(change)) {
            throw new TypeError('StoreProposal#revise requires a plain change object')
        }

        if (change.key === null || change.key === undefined) {
            throw new TypeError('StoreProposal#revise requires a key')
        }

        let canonicalKey = store.getCanonicalKey(change.key);

        if (canonicalKey === undefined) {
            throw new TypeError(`StoreProposal#revise cannot canonicalize key: ${change.key}`)
        }

        me.assertImmutableKey(canonicalKey);

        let target = me.#targets.find(entry => Object.is(entry.key, canonicalKey));

        if (!target) {
            throw new TypeError(`StoreProposal#revise target key is not pending: ${canonicalKey}`)
        }

        let fieldName, rawProposed;

        if (typeof change.field === 'string' && change.field) {
            fieldName   = change.field;
            rawProposed = Object.hasOwn(change, 'proposed') ? change.proposed : change.value
        } else if (Neo.isObject(change.values)) {
            let valueKeys = Object.keys(change.values);

            if (valueKeys.length !== 1) {
                throw new TypeError('StoreProposal#revise values map must name exactly one field')
            }

            fieldName   = valueKeys[0];
            rawProposed = change.values[fieldName]
        } else {
            throw new TypeError('StoreProposal#revise requires a field name')
        }

        let specIndex = target.values.findIndex(spec => spec.field === fieldName);

        if (specIndex < 0) {
            throw new TypeError(`StoreProposal#revise field is not pending for key ${canonicalKey}: ${fieldName}`)
        }

        let item = store.getRow(target.key);

        if (!item) {
            throw new TypeError(`StoreProposal#revise cannot revise missing row: ${canonicalKey}`)
        }

        if (!store.hasMembership(target.key, target.membership)) {
            throw new TypeError(`StoreProposal#revise cannot revise replaced row: ${canonicalKey}`)
        }

        let model      = store.model,
            modelField = model.getField(fieldName),
            proposed   = me.assertCanonicalScalar({
                field: modelField,
                fieldName,
                role : 'proposed',
                value: rawProposed
            }),
            spec       = target.values[specIndex],
            depNames   = spec.depends.map(dep => dep.field),
            fieldNames = [...new Set([fieldName, ...depNames])],
            liveValues = me.readValidatedRowValues({fieldNames, item, model, store});

        target.values[specIndex] = Object.freeze({
            base   : liveValues[fieldName],
            depends: Object.freeze(depNames.map(depField => Object.freeze({
                base : liveValues[depField],
                field: depField
            }))),
            field  : fieldName,
            proposed
        });

        return me.inspect()
    }

    /**
     * @summary Ensures `store` is one live, flat, local owning `Neo.data.Store` with a Model.
     * Refuses `TreeStore`, internal `isAllItems` projections, remote/paged projections, and incomplete populations.
     * @param {Neo.data.Store|null} store Candidate Store instance
     * @protected
     */
    validateStore(store) {
        if (!(store instanceof Store) || store instanceof TreeStore) {
            throw new TypeError('StoreProposal requires a flat local Neo.data.Store instance')
        }

        if (store.isAllItems) {
            throw new TypeError('StoreProposal cannot bind to an internal allItems projection')
        }

        if (store.isDestroyed || store.isDestroying) {
            throw new TypeError('StoreProposal cannot bind to a destroyed Store')
        }

        if (!store.model) {
            throw new TypeError('StoreProposal requires a Store with a configured Model')
        }

        if (store.isPipelinePushProjectionUncertain() || store.isPopulationIncomplete()) {
            throw new TypeError('StoreProposal requires a complete local Store population')
        }
    }

    /**
     * @summary Rechecks live membership, pre-write base values, and dependency fields inside the write seal.
     * @param {Object} data
     * @param {Object[]} data.before Pre-write field maps in `rows` order
     * @param {Object} data.plan Commit plan built by {@link #buildReviewedCommitPlan}
     * @param {Object[]} data.rows `{item, key, values}` entries being admitted
     * @param {Neo.data.Store} data.store Owning Store
     * @protected
     */
    verifyReviewedPrerequisites({before, plan, rows, store}) {
        let me = this;

        if (me.#status === 'closed' || me.isDestroyed || me.isDestroying || store.isDestroyed || store.isDestroying) {
            throw new Error(`${me.className}: proposal or store closed before write admission`)
        }

        rows.forEach(({item, key}, index) => {
            let membership = plan.expectedMemberships.get(key);

            if (!membership || !store.hasMembership(key, membership) || store.getRow(key) !== item) {
                throw new Error(`${me.className}: target row identity changed before write: ${key}`)
            }

            for (const [field, {base}] of plan.expectedEffective.get(key) || []) {
                if (!Object.is(before[index]?.[field], base)) throw new Error(`${me.className}: target row base changed before write: ${key}.${field}`)
            }

            for (const [depField, depBase] of plan.expectedDepends.get(key) || []) {
                if (!Object.is(me.readFieldValue(item, depField), depBase)) throw new Error(`${me.className}: target row dependency changed before write: ${key}.${depField}`)
            }
        })
    }
}

export default Neo.setupClass(StoreProposal);
