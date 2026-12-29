import Base          from '../core/Base.mjs';
import RecordFactory from './RecordFactory.mjs';
import Store         from './Store.mjs';
import TreeStore     from './TreeStore.mjs';

const
    emptyRecord          = Object.freeze({}),
    supportedScalarTypes = new Set(['auto', 'boolean', 'float', 'html', 'int', 'integer', 'number', 'string']);

/**
 * @summary Stages field edits for a fixed set of rows beside one flat local Store without writing to or hydrating the Store.
 *
 * `Neo.data.StoreProposal` is an opt-in sibling of {@link Neo.data.StoreHistory} that captures canonical keys,
 * opaque row membership proofs, and canonical scalar baselines for the selected target fields and declared
 * prerequisite inputs at construction time. Calling {@link #inspect} reads fresh live values for only the
 * captured keys and returns a detached plain review structure `{status, entries}` without mutating or hydrating
 * the Store. Calling {@link #discard} disposes the proposal idempotently and releases all references.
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
 * const proposal = Neo.create(StoreProposal, {
 *     store,
 *     changes: [{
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
         * Reserved plain trusted synchronous validation callback for downstream comparison.
         * Plain config: replacing it after construction never retargets the captured proposal.
         * @member {Function|null} validate=null
         */
        validate: null
    }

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
     * Authoritative per-instance captured targets (`[{depends, key, membership, values}]`).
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
     * @summary Pulls fresh detached comparison entries from the owning Store for only the captured targets.
     * Never exposes membership tokens or live row references.
     * @returns {Object[]}
     * @protected
     */
    buildEntries() {
        let me      = this,
            store   = me.#store,
            entries = [];

        for (const target of me.#targets) {
            let isHeld     = store.hasMembership(target.key, target.membership),
                item       = isHeld ? store.getRow(target.key) : undefined,
                fieldNames = [
                    ...target.values.map(spec => spec.field),
                    ...target.depends.map(dep => dep.field)
                ],
                currentValues = me.readCurrentRowValues(item, fieldNames);

            for (const spec of target.values) {
                entries.push({
                    base        : spec.base,
                    current     : currentValues[spec.field],
                    dependencies: target.depends.map(dep => ({
                        base   : dep.base,
                        current: currentValues[dep.field],
                        field  : dep.field
                    })),
                    field   : spec.field,
                    key     : target.key,
                    proposed: spec.proposed,
                    reason  : null
                })
            }
        }

        return entries
    }

    /**
     * @summary Validates the owning Store, requested changes, declared dependencies, and row values, then
     * captures immutable per-instance proposal authority and observes owner teardown.
     * @protected
     */
    captureProposal() {
        let me       = this,
            store    = me.store,
            changes  = me.changes,
            validate = me.validate;

        me.validateStore(store);

        if (validate !== null && validate !== undefined && typeof validate !== 'function') {
            throw new TypeError('StoreProposal validate config must be a function or null')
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

            targets.push(Object.freeze({
                depends   : Object.freeze(depNames.map(field => Object.freeze({
                    base : baseValues[field],
                    field
                }))),
                key   : rowKey,
                membership,
                values: Object.freeze(proposedSpecs.map(({field, proposed}) => Object.freeze({
                    base    : baseValues[field],
                    field,
                    proposed
                })))
            }))
        }

        me.#status              = 'ready';
        me.#store               = store;
        me.#targets             = targets;
        me.#validate            = validate || null;
        me.#storeDestroyCleanup = me.observeConfig(store, 'isDestroying', me.onStoreIsDestroying.bind(me))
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

        me.set({
            changes : null,
            store   : null,
            validate: null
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
     * @summary Pulls fresh live values for the captured keys without hydrating or mutating the Store and
     * returns a detached `{status, entries}` review view.
     * @returns {{entries: Object[], status: String}} Detached review snapshot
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

        return {
            entries: me.projectEntries(me.buildEntries()),
            status : me.#status
        }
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
}

export default Neo.setupClass(StoreProposal);
