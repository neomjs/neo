import {internalId}  from '../core/ConfigSymbols.mjs';
import Base          from '../core/Base.mjs';
import EffectManager from '../core/EffectManager.mjs';
import Model         from './Model.mjs';

const
    dataSymbol         = Symbol.for('data'),
    initialIndexSymbol = Symbol.for('initialIndex'),
    isModifiedSymbol   = Symbol.for('isModified'),
    noValueSymbol      = Symbol.for('noValue'),
    originalDataSymbol = Symbol.for('originalData'),
    ownValuesSymbol    = Symbol.for('ownValues'),
    versionSymbol      = Symbol.for('version');

let instance;

/**
 * @summary Creates the records of a {@link Neo.data.Model}: one class per model, with accessors for its fields.
 *
 * {@link Neo.data.Store} creates records through it, and {@link Neo.data.Model} rebuilds the class when its `fields`
 * change. A committed change reaches the record's store, listeners added with {@link #observeRecord}, and reactive
 * effects that opted into fine-grained tracking through {@link #readField}.
 * @class Neo.data.RecordFactory
 * @extends Neo.core.Base
 * @singleton
 */
class RecordFactory extends Base {
    static config = {
        /**
         * @member {String} className='Neo.data.RecordFactory'
         * @protected
         */
        className: 'Neo.data.RecordFactory',
        /**
         * @member {String} recordNamespace='Neo.data.record'
         */
        recordNamespace: 'Neo.data.record',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Unregister callback for the `EffectManager` after-flush sweep hook.
     * @member {Function|null} #afterFlushCleanup=null
     * @private
     */
    #afterFlushCleanup = null
    /**
     * Bound callback registered lazily with `EffectManager.addAfterFlushHook` while idle points await batch exit.
     * @member {Function} #afterFlushHook
     * @private
     */
    #afterFlushHook = () => this.sweepIdleTrackedPoints()
    /**
     * Maps each generated record class back to the Model that created it.
     * @member {WeakMap} #classModels=new WeakMap()
     * @private
     */
    #classModels = new WeakMap()
    /**
     * @summary Records currently executing constructor field initialization.
     * @member {WeakSet} #constructingRecords=new WeakSet()
     * @private
     */
    #constructingRecords = new WeakSet()
    /**
     * Tracked field subscription points whose subscriber count dropped to zero and are awaiting sweep.
     * @member {Set} #idleTrackedPoints=new Set()
     * @private
     */
    #idleTrackedPoints = new Set()
    /**
     * @summary Active admission frames, present only while prepared field sets are being adopted.
     * @member {Map|null} #preparedFields=null
     * @private
     */
    #preparedFields = null
    /**
     * @summary Stable internal IDs for raw (unhydrated) row objects without mutating the objects.
     * @member {WeakMap} #rawInternalIds=new WeakMap()
     * @private
     */
    #rawInternalIds = new WeakMap()
    /**
     * The record class each Model last got from createRecordClass(), so a release removes only its own:
     * a released Model's id may already name a successor's class.
     * @member {WeakMap} #recordClasses=new WeakMap()
     * @private
     */
    #recordClasses = new WeakMap()
    /**
     * @summary Subscribers to committed changes, keyed by the record so store-less records can publish too.
     * @member {WeakMap} #recordObservers
     * @private
     */
    #recordObservers = new WeakMap()
    /**
     * @summary Monotonic write counter per generated record class for derived store caches.
     * @member {WeakMap} #recordWriteEpochs=new WeakMap()
     * @private
     */
    #recordWriteEpochs = new WeakMap()
    /**
     * True while a coalesced microtask sweep for `#idleTrackedPoints` is queued.
     * @member {Boolean} #sweepMicrotaskScheduled=false
     * @private
     */
    #sweepMicrotaskScheduled = false
    /**
     * Active tracked-field registries keyed strictly by record object identity (never Store internalId).
     * @member {WeakMap} #trackedRecords=new WeakMap()
     * @private
     */
    #trackedRecords = new WeakMap()
    /**
     * Monotonic and live telemetry counters for tracked record-field subscriptions.
     * @member {Object} #trackedStats
     * @private
     */
    #trackedStats = {
        createdObservers: 0,
        createdPoints   : 0,
        liveObservers   : 0,
        livePoints      : 0
    }

    /**
     * @summary Adds field accessors to an existing record class for fields a Model inferred after records exist.
     * A model whose class was not created yet needs no work: its next class reads `model.fields`.
     * @param {Neo.data.Model} model
     * @param {String[]} fieldNames
     * @protected
     */
    addFields(model, fieldNames) {
        let cls = this.#recordClasses.get(model);

        if (cls) {
            fieldNames.forEach(name => {
                this.createField({field: {name}, model, proto: cls.prototype})
            })
        }
    }

    /**
     * @summary Resolves field mappings (dot and `[index]` segments, preserving falsy leaves and yielding `undefined` when absent so `defaultValue` applies) and assigns model default values.
     * @param {Object}         data
     * @param {Neo.data.Model} model
     * @returns {Object}
     */
    assignDefaultValues(data, model) {
        model.fieldsMap.forEach((field, fieldName) => {
            if (field.virtual) return;

            if (field.mapping && !Object.hasOwn(data, fieldName)) {
                let ns  = field.mapping.split('.'),
                    key = ns.pop(),
                    source;

                if (key.endsWith(']')) {
                    let value = Neo.nsWithArrays(field.mapping, false, data);

                    if (value !== undefined) {
                        data[fieldName] = value
                    }
                } else {
                    if (ns.length > 0) {
                        source = Neo.nsWithArrays(ns, false, data)
                    } else {
                        source = data
                    }

                    if (source && Object.hasOwn(source, key)) {
                        data[fieldName] = source[key]
                    }
                }
            }

            if (Object.hasOwn(field, 'defaultValue')) {
                let defaultValue = Neo.isFunction(field.defaultValue) ? field.defaultValue() : field.defaultValue;

                // We could always use Neo.assignToNs() => the check is just for improving the performance
                if (model.hasNestedFields) {
                    Neo.assignToNs(fieldName, defaultValue, data, false)
                } else if (data[fieldName] === undefined) {
                    data[fieldName] = defaultValue
                }
            }
        });

        return data
    }

    /**
     * @summary Unregisters the lazy `EffectManager` after-flush sweep hook if currently active.
     * @protected
     */
    clearAfterFlushSweepHook() {
        let me = this;

        if (me.#afterFlushCleanup) {
            me.#afterFlushCleanup();
            me.#afterFlushCleanup = null
        }
    }

    /**
     * @summary Copies an existing raw-row `WeakMap` internal ID from `source` to `target` without mutating either object.
     *
     * Preserves pre-assigned identity when a caller clones a raw row (for example to attach an auto-generated
     * primary key in {@link Neo.data.Store#createRecord}) before passing the clone to {@link #createRecord}.
     * @param {Object|null} source Original raw row object
     * @param {Object|null} target Cloned raw row object receiving the same internal ID
     * @protected
     */
    copyRawInternalId(source, target) {
        if (!source || typeof source !== 'object' || !target || typeof target !== 'object') {
            return
        }

        let id = this.#rawInternalIds.get(source);

        if (id && !Object.hasOwn(target, internalId)) {
            this.#rawInternalIds.set(target, id)
        }
    }

    /**
     * @summary Copies selected fields from a live `Record` or resolved raw row into a fresh detached plain object.
     *
     * Reads each flat or dotted field name through {@link #readRowField} and clones every value via
     * `Neo.clone(value, true, true)` so mutating the returned snapshot (including `Date`, `Array`, or nested
     * objects) never mutates the underlying row or `Record`.
     * @param {Object|Neo.data.Record} row        Live `Record` or resolved raw row copy
     * @param {String[]}               fieldNames Field names (or dotted paths) to copy
     * @returns {Object} Fresh detached plain object containing the requested fields
     * @protected
     */
    copyRowFields(row, fieldNames) {
        let me       = this,
            snapshot = {};

        for (const name of fieldNames) {
            if (typeof name === 'string' && name && name !== '__proto__' && name !== 'constructor' && name !== 'prototype') {
                snapshot[name] = Neo.clone(me.readRowField(row, name), true, true)
            }
        }

        return snapshot
    }

    /**
     * @param {Object} data
     * @param {Object} data.field
     * @param {Neo.data.Model} data.model
     * @param {String} data.path=''
     * @param {Object} data.proto
     */
    createField({field, model, path='', proto}) {
        let fieldName = field.name,
            fieldPath = path === '' ? fieldName : `${path}.${fieldName}`,
            properties;

        if (field.fields) {
            field.fields.forEach(childField => {
                this.createField({field: childField, model, path: fieldPath, proto})
            })
        } else {
            if (field.virtual) {
                properties = {
                    [fieldPath]: {
                        configurable: true,
                        enumerable  : true,
                        get() {
                            return field.calculate(this[dataSymbol], this)
                        }
                    }
                }
            } else {
                properties = {
                    [fieldPath]: {
                        configurable: true,
                        enumerable  : true,
                        get() {
                            if (model.hasNestedFields) {
                                return Neo.ns(fieldPath, false, this[dataSymbol])
                            }

                            return this[dataSymbol][fieldName]
                        },
                        set(value) {
                            this.notifyChange({fields: {[fieldPath]: value}, model, record: this})
                        }
                    }
                }
            }

            Object.defineProperties(proto, properties)
        }
    }

    /**
     * @param {Neo.data.Model} model
     * @param {Object} config
     * @returns {Object}
     */
    createRecord(model, config) {
        let recordClass = Neo.ns(`${this.recordNamespace}.${model.className}.${model.id}`);

        if (!recordClass) {
            recordClass = this.createRecordClass(model)
        }

        return new recordClass(config)
    }

    /**
     * @param {Neo.data.Model} model
     * @param {Boolean} overwrite=false
     * @returns {Object}
     */
    createRecordClass(model, overwrite=false) {
        if (model instanceof Model) {
            let me        = this,
                className = `${me.recordNamespace}.${model.className}.${model.id}`,
                ns        = Neo.ns(className),
                key, nsArray, cls;

            if (!ns || overwrite) {
                nsArray = className.split('.');
                key     = nsArray.pop();
                ns      = Neo.ns(nsArray, true);

                if (overwrite) {
                    delete ns[key]
                }

                cls = Neo.gatekeep(class Record {
                    // We do not want to minify the ctor class name in dist/production
                    static name = 'Record';

                    [dataSymbol]         = {};
                    [initialIndexSymbol] = null;
                    /**
                     * The current version of the record. Increments on every modification.
                     * Used for change tracking and optimization (e.g. short-circuiting grid rendering).
                     * @member {Number} [versionSymbol]=0
                     */
                    [versionSymbol] = 0;

                    /**
                     * The stable, globally unique internal ID for this record instance.
                     * @member {String} internalId
                     */
                    [internalId] = Neo.getId('record');

                    get isModified() {
                        let me = this;

                        if (model.trackModifiedFields) {
                            return !Neo.isEqual(me[dataSymbol], me[originalDataSymbol])
                        }

                        return me[isModifiedSymbol]
                    }

                    /**
                     * Returns the current version of the record.
                     * @returns {Number}
                     */
                    get version() {
                        return this[versionSymbol]
                    }

                    /**
                     * @param {Object} config
                     */
                    constructor(config) {
                        let me = this;

                        if (Object.hasOwn(config, initialIndexSymbol)) {
                            me[initialIndexSymbol] = config[initialIndexSymbol];
                            delete config[initialIndexSymbol]
                        }

                        let existingInternalId = (Object.hasOwn(config, internalId) && config[internalId]) || instance.#rawInternalIds.get(config);

                        if (existingInternalId) {
                            me[internalId] = existingInternalId
                        }

                        // the record parses the row's own data, never a value Soft Hydration kept on it
                        if (Object.hasOwn(config, ownValuesSymbol)) {
                            instance.restoreOwnValues(config)
                        }

                        config = instance.assignDefaultValues(config, model);

                        instance.#constructingRecords.add(me);

                        try {
                            if (model.trackModifiedFields) {
                                me[originalDataSymbol] = {};
                                me.setOriginal(config)
                            } else {
                                me[isModifiedSymbol] = false
                            }

                            me.setSilent(config) // We do not want to fire change events when constructing
                        } finally {
                            instance.#constructingRecords.delete(me)
                        }
                    }

                    /**
                     * @param {String} field
                     * @returns {*}
                     */
                    get(field) {
                        if (model.getField(field)) {
                            return this[field]
                        }

                        if (field.includes('.')) {
                            return Neo.ns(field, false, this[dataSymbol])
                        }

                        return this[dataSymbol][field]
                    }

                    /**
                     * Compares a field value with its baseline. Nested fields use their full dotted path,
                     * e.g. `'user.address.city'`. Absent nested scopes count as unchanged.
                     * @param {String} fieldName
                     * @returns {Boolean|null} null in case the model does not use trackModifiedFields, true in case a change was found
                     */
                    isModifiedField(fieldName) {
                        let me = this;

                        if (model.trackModifiedFields) {
                            let leafName = fieldName,
                                dataScope, originalDataScope;

                            if (model.hasNestedFields && fieldName?.includes('.')) {
                                let nsArray = fieldName.split('.');

                                leafName          = nsArray.pop();
                                dataScope         = Neo.ns(nsArray, false, me[dataSymbol]);
                                originalDataScope = Neo.ns(nsArray, false, me[originalDataSymbol])
                            } else {
                                dataScope         = me[dataSymbol];
                                originalDataScope = me[originalDataSymbol]
                            }

                            // Check if the field exists
                            if (
                                !model.getField(fieldName) &&                                        // Check for declared fields (leaf or full dotted path)
                                !(dataScope != null && Object.hasOwn(dataScope, leafName))         // Check the data tree
                            ) {
                                console.error('The record does not contain the field', fieldName, me)
                            }

                            return !Neo.isEqual(dataScope?.[leafName], originalDataScope?.[leafName])
                        }

                        return null
                    }

                    /**
                     * @summary Admits a native write. An interceptor sees the proposed fields before conversion.
                     * A sequence sees that the method ran, including attempts a prepared edit may later refuse.
                     * Subscribe through RecordFactory.observeRecord() for changes that have committed.
                     * @param {Object}         data
                     * @param {Object}         data.fields
                     * @param {Neo.data.Model} data.model
                     * @param {Object}         data.record
                     * @param {Boolean}        silent=false
                     * @returns {Object}
                     */
                    notifyChange(data, silent=false) {
                        let frame = instance.#preparedFields?.get(this);
                        if (frame) {
                            if (frame.expected !== data.fields || silent) throw new Error('Record is adopting prepared fields');
                            frame.expected = null;
                            data = {...data, changedFields: frame.changes};
                            silent = true
                        }
                        let param = {...data, silent}
                        instance.setRecordFields(param);
                        return param
                    }

                    /**
                     * @summary Restores tracked originals, or accepts supplied fields as the new baseline and applies them.
                     * A baseline-only reset can change dirty indicators without publishing a field change.
                     * @param {Object} [fields]
                     * @throws {Error} When called without fields and the model does not track originals.
                     */
                    reset(fields) {
                        if (fields === undefined) {
                            return instance.restoreRecord(this, model)
                        }

                        let version = this.version;

                        this.setOriginal(fields);
                        let baselineVersion = this.version;

                        this.set(fields);

                        if (baselineVersion !== version) {
                            Neo.get(model.storeId)?.onRecordBaselineChange({
                                record      : this,
                                valueChanged: this.version !== baselineVersion
                            })
                        }
                    }

                    /**
                     * Bulk-update multiple record fields at once
                     * @param {Object} fields
                     */
                    set(fields) {
                        this.notifyChange({fields, model, record: this})
                    }

                    /**
                     * If the model uses trackModifiedFields, we will store the original data
                     * for tracking the dirty state (changed fields)
                     * @param {Object} fields
                     * @protected
                     */
                    setOriginal(fields) {
                        instance.setRecordFields({fields, model, record: this, silent: true, useOriginalData: true})
                    }

                    /**
                     * Bulk-update multiple record fields at once without triggering a change event
                     * @param {Object} fields
                     */
                    setSilent(fields) {
                        this.notifyChange({fields, model, record: this}, true)
                    }

                    /**
                     * When using JSON.stringify(this), we want to get the raw data
                     * @returns {Object}
                     */
                    toJSON() {
                        return structuredClone(this[dataSymbol])
                    }
                }, className);

                if (Array.isArray(model.fields)) {
                    model.fields.forEach(field => {
                        instance.createField({field, model, proto: cls.prototype})
                    })
                }

                Object.defineProperty(cls.prototype, 'isRecord', {value: true});
                Object.defineProperty(cls, 'isClass', {value: true});

                me.#recordClasses.set(model, cls);
                me.#classModels.set(cls, model);

                return cls
            }

            return ns
        }
    }

    /**
     * @summary Creates a lightweight dependency point compatible with `Neo.core.Effect#addDependency`
     * and `Neo.functional.useMemo` without allocating a `Neo.core.Config` instance.
     * @param {Object}  data
     * @param {Object}  data.entry     Owning tracked-record registry entry.
     * @param {String}  data.fieldName Declared or dotted field name represented by this point.
     * @param {Boolean} data.isVirtual True when the field is a virtual calculated field.
     * @returns {Object} Dependency point exposing `get()`, `isEqual()`, `subscribe()`, and `notify()`.
     * @protected
     */
    createTrackedFieldPoint({entry, fieldName, isVirtual}) {
        let me          = this,
            subscribers = new Set(),
            point       = {
                entry,
                fieldName,
                isEqual: Neo.isEqual,
                isVirtual,
                subscribers,

                get() {
                    if (!EffectManager.isTrackingPaused && EffectManager.getActiveEffect()) {
                        if (entry.points.get(fieldName) === point) {
                            EffectManager.addDependency(point)
                        } else {
                            return me.readField(entry.record, fieldName)
                        }
                    }

                    return entry.record[fieldName]
                },

                notify() {
                    if (subscribers.size === 0) {
                        return
                    }

                    if (subscribers.size === 1) {
                        let sub = subscribers.values().next().value;

                        sub.fn.call(sub.scope || null);
                        return
                    }

                    for (const sub of [...subscribers]) {
                        if (subscribers.has(sub)) {
                            sub.fn.call(sub.scope || null)
                        }
                    }
                },

                subscribe({fn, scope}) {
                    let sub = {fn, scope};

                    subscribers.add(sub);
                    me.#idleTrackedPoints.delete(point);

                    return () => {
                        if (subscribers.delete(sub) && subscribers.size === 0) {
                            me.#idleTrackedPoints.add(point);

                            if (EffectManager.isPaused() || EffectManager.isFlushing()) {
                                me.ensureAfterFlushSweepHook()
                            } else {
                                me.scheduleTrackedPointSweep()
                            }
                        }
                    }
                }
            };

        return point
    }

    /**
     * @summary The value a record holds for one field without `calculate`: the field's datum in
     * {@link #deriveRecordData}'s result, passed through {@link #parseRecordValue} (convert, type).
     * @param {Object} recordData The result of `deriveRecordData()`
     * @param {Object} field
     * @param {String} fieldName The field's key in the model's `fieldsMap`: a nested field's path
     * @returns {*} The value, or `undefined` when the record holds none
     */
    deriveFieldValue(recordData, field, fieldName) {
        let value = Object.hasOwn(recordData, fieldName) ? recordData[fieldName] : noValueSymbol;

        if (value === noValueSymbol && fieldName.includes('.')) {
            value = Neo.ns(fieldName, false, recordData) ?? noValueSymbol
        }

        return value === noValueSymbol ? undefined : this.parseRecordValue({record: recordData, field, value})
    }

    /**
     * @summary The data a record created from `data` parses: the row's own values (Soft Hydration's kept ones
     * restored) after the record's own {@link #assignDefaultValues} pass, run on a copy, so `data` and its nested
     * objects stay unchanged. A mapping reads what the model's earlier fields assigned, as it does in the record.
     *
     * `Neo.data.Store` derives a raw Turbo Mode row's fields from it, so a row and its record share one derivation.
     * @param {Object}         data A raw row
     * @param {Neo.data.Model} model
     * @returns {Object} A new object
     */
    deriveRecordData(data, model) {
        let own = this.restoreOwnValues({...data});

        return this.assignDefaultValues(model.hasNestedFields ? Neo.clone(own, true) : own, model)
    }

    /**
     * @summary Unregisters any active after-flush sweep hook and releases idle tracked points on teardown.
     * @param {...*} args Arguments forwarded to `super.destroy()`
     */
    destroy(...args) {
        let me = this;

        me.clearAfterFlushSweepHook();
        me.sweepIdleTrackedPoints();
        super.destroy(...args)
    }

    /**
     * @summary Advances the write epoch of a record's generated class.
     * @param {Object} record
     * @private
     */
    #bumpWriteEpoch(record) {
        let cls = record?.constructor;
        if (cls) {
            this.#recordWriteEpochs.set(cls, (this.#recordWriteEpochs.get(cls) ?? 0) + 1)
        }
    }

    /**
     * @summary Lazily registers the after-flush sweep hook with {@link Neo.core.EffectManager} when absent.
     * @protected
     */
    ensureAfterFlushSweepHook() {
        let me = this;

        if (!me.#afterFlushCleanup) {
            me.#afterFlushCleanup = EffectManager.addAfterFlushHook(me.#afterFlushHook)
        }
    }

    /**
     * @summary Returns an item's stable internal ID, lazily assigning one without mutating raw objects.
     *
     * `Record` instances store their ID in their fast-mode `[internalId]` class field; pre-tagged objects
     * keep their existing `[internalId]` symbol; plain raw rows are indexed in a private `WeakMap` so wide
     * objects stay in V8 fast-properties mode and are garbage-collected automatically when unreferenced.
     * @param {Object|null} item A `Record` instance or raw row object
     * @returns {String|null} The stable internal ID (e.g. `'neo-record-1'`), or `null` for non-object inputs
     */
    ensureInternalId(item) {
        if (!item || typeof item !== 'object') {
            return null
        }

        let id = item[internalId];

        if (id) {
            return id
        }

        if (this.isRecord(item)) {
            return item[internalId] = Neo.getId('record')
        }

        let rawInternalIds = this.#rawInternalIds;

        id = rawInternalIds.get(item);

        if (!id) {
            id = Neo.getId('record');
            rawInternalIds.set(item, id)
        }

        return id
    }

    /**
     * @summary Looks up an item's existing internal ID without allocating or mutating the object.
     * @param {Object|null} item A `Record` instance or raw row object
     * @returns {String|null} The existing internal ID, or `null` if none has been assigned
     */
    getInternalId(item) {
        if (!item || typeof item !== 'object') {
            return null
        }

        return item[internalId] || this.#rawInternalIds.get(item) || null
    }

    /**
     * @summary Returns tracked record-field observer and subscription-point counters.
     * @returns {{createdObservers: Number, createdPoints: Number, liveObservers: Number, livePoints: Number, pendingSweepPoints: Number}}
     */
    getTrackedFieldStats() {
        let me = this;

        return {
            ...me.#trackedStats,
            pendingSweepPoints: me.#idleTrackedPoints.size
        }
    }

    /**
     * @summary Returns the monotonic field-write epoch for a record or generated record class.
     * @param {Function|Object} recordOrClass
     * @returns {Number}
     */
    getWriteEpoch(recordOrClass) {
        let cls = typeof recordOrClass === 'function' ? recordOrClass : recordOrClass?.constructor;
        return cls ? (this.#recordWriteEpochs.get(cls) ?? 0) : 0
    }

    /**
     * Tests if a given object is an instance of a class created by this factory
     * @param {Object} record
     * @returns {Boolean}
     */
    isRecord(record) {
        return record?.isRecord || false
    }

    /**
     * @summary Adopts non-key fields silently through each record's native writer, then publishes
     * their native change payloads, each marked `prepared: true`, so a subscriber tells them from an ordinary write
     * a listener makes during the publication. A failing conversion or seal restores the fields, including calculated
     * values, dirty state and version. The synchronous seal finishes any owner-managed work before the
     * first observer runs. Converters may normalize or retain the previous value; native deltas describe
     * what changed. An override that bypasses the admitted native write rejects the operation.
     * The seal must throw to refuse. Its owner manages membership and any external side effects.
     * @param {Neo.data.Model} model
     * @param {Object[]} updates Distinct current records of this model. The store owner manages membership: a record
     * joins when its store's `getRow()` answers it, the lookup `Neo.data.Store#updateRows` finds rows with.
     * @param {Object} updates[].record The original record instance.
     * @param {Object} updates[].fields Declared field names and their inputs. Use dotted names for nested fields.
     * @param {Function} [seal] Synchronous final adoption. Participating records reject further writes here.
     * @returns {Error[]} Errors for the caller to surface. Individual record notifications continue after a
     * subscriber throws. Binding effects flush through the ordinary reactive batch, whose error is also returned.
     */
    applyPreparedFields(model, updates, seal=Neo.emptyFn) {
        if (Object.prototype.toString.call(seal) === '[object AsyncFunction]') {
            throw new TypeError('Field adoption must be synchronous')
        }
        let Record = this.#recordClasses.get(model), store = Neo.get(model.storeId), key = store?.getKeyProperty() ?? model.keyProperty;
        if (store?.isSealingRowBatch?.()) {
            throw new Error('Cannot mutate records of a store while its updateRows seal is running')
        }
        let seen = new Set(), checkpoints = updates.map(({record, fields: input}) => {
            if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Expected a field map');
            let fields = Object.freeze({...input});
            if (!Record || !(record instanceof Record) || (store && store.getRow(store.getKey(record)) !== record) ||
                seen.has(record) || this.#preparedFields?.has(record) ||
                Object.hasOwn(fields, key)) {
                throw new TypeError('Expected non-key fields on a record of this model')
            }
            seen.add(record);
            let slots = [];
            for (const name of new Set([...Object.keys(fields), ...model.calculatedFieldsMap.keys()])) {
                if (!model.getField(name) || name === key) throw new TypeError('Expected a declared, non-key field');
                let path  = model.hasNestedFields ? name.split('.') : [name];
                let owner = record[dataSymbol], i = 0;
                // If a nested scope is absent, the write creates it. Restore its prior absence
                // instead of leaving an empty tree where a failed edit first created one.
                while (i < path.length - 1 && owner[path[i]] && typeof owner[path[i]] === 'object') {
                    owner = owner[path[i++]]
                }
                let field = path[i];
                slots.push({owner, field, existed: Object.hasOwn(owner, field), value: owner[field]})
            }
            return {record, fields, slots, changes: [], expected: null, version: record.version, modified: record[isModifiedSymbol]}
        });
        let preparing = this.#preparedFields ??= new Map();
        for (const frame of checkpoints) preparing.set(frame.record, frame);
        try {
            for (const frame of checkpoints) {
                let {record, fields} = frame;
                frame.expected = fields;
                try {
                    record.set(fields);
                    if (frame.expected) throw new Error('Record bypassed the prepared native field write')
                } finally { frame.expected = null }
            }
            let result = seal();
            if (result && typeof result.then === 'function') {
                Promise.resolve(result).catch(() => {});
                throw new TypeError('Field adoption must be synchronous')
            }
        } catch (error) {
            for (const {record, slots, version, modified} of checkpoints.reverse()) {
                for (const {owner, field, existed, value} of slots.reverse()) {
                    if (existed) owner[field] = value;
                    else delete owner[field]
                }
                record[versionSymbol] = version;
                this.#bumpWriteEpoch(record);
                if (!model.trackModifiedFields) record[isModifiedSymbol] = modified
            }
            throw error
        } finally {
            for (const {record} of checkpoints) preparing.delete(record);
            if (!preparing.size && this.#preparedFields === preparing) this.#preparedFields = null
        }
        let errors = [];
        try {
            Neo.batch(() => {
                for (const {record, changes} of checkpoints) {
                    if (changes.length) {
                        this.onRecordChange({model, prepared: true, record, fields: changes}, errors)
                    }
                }
            })
        } catch (error) {
            errors.push(error)
        }
        return errors
    }

    /**
     * @summary Identifies the exact prepared fields before a notifyChange interceptor delegates to the native
     * write. The admission is consumed there; a sequence running afterwards observes a method call.
     * @param {Object} record
     * @param {Object} fields
     * @returns {Boolean}
     */
    isApplyingPreparedFields(record, fields) {
        return !!fields && this.#preparedFields?.get(record)?.expected === fields
    }

    /**
     * @summary Dispatches a committed record change to matching tracked-field subscription points.
     *
     * Stored and non-virtual calculated points wake only when their field appears in `change.fields`.
     * Virtual field points wake on any committed field change on the record. When multiple tracked points
     * match one commit, wraps notification in `EffectManager.pause()` / `resume()` so an Effect reading
     * multiple changed fields executes once instead of once per field.
     * @param {Object} change Committed change payload from {@link #observeRecord}.
     * @protected
     */
    notifyTrackedRecord(change) {
        let me    = this,
            entry = me.#trackedRecords.get(change.record);

        if (!entry || !change.fields?.length) {
            return
        }

        let {points, virtualPoints} = entry,
            firstPoint              = null,
            matched                 = null,
            i                       = 0,
            len                     = change.fields.length,
            point;

        for (; i < len; i++) {
            point = points.get(change.fields[i].name);

            if (point && !point.isVirtual) {
                if (!firstPoint) {
                    firstPoint = point
                } else if (point !== firstPoint) {
                    if (!matched) {
                        matched = new Set([firstPoint])
                    }

                    matched.add(point)
                }
            }
        }

        if (virtualPoints?.size > 0) {
            for (const virtualPoint of virtualPoints) {
                if (!firstPoint) {
                    firstPoint = virtualPoint
                } else if (virtualPoint !== firstPoint) {
                    if (!matched) {
                        matched = new Set([firstPoint])
                    }

                    matched.add(virtualPoint)
                }
            }
        }

        if (!firstPoint) {
            return
        }

        if (!matched) {
            firstPoint.notify();
            return
        }

        EffectManager.pause();

        try {
            for (const target of matched) {
                target.notify()
            }
        } finally {
            EffectManager.resume()
        }
    }

    /**
     * Gets triggered after changing the value of a record field.
     * E.g. myRecord.foo = 'bar';
     * @param {Object} opts
     * @param {Object[]} opts.fields Each field object contains the keys: name, oldValue, value
     * @param {Neo.data.Model} opts.model The model instance of the changed record
     * @param {String} [opts.origin] Write origin (`'local'`, `'history'`, `'hydrate'`, or `'sync'`)
     * @param {Boolean} [opts.prepared] True for a change {@link #applyPreparedFields} publishes
     * @param {Object} opts.record
     * @param {Error[]} [errors] Prepared publication collects subscriber errors; ordinary writes propagate them.
     */
    onRecordChange(opts, errors) {
        let store = Neo.get(opts.model.storeId);

        opts = {...opts, origin: opts.origin ?? store?.writeOrigin ?? 'local'};

        try {
            store?.onRecordChange(opts)
        } catch (error) {
            if (!errors) throw error;
            errors.push(error)
        }
        let observers = this.#recordObservers.get(opts.record);
        if (observers) {
            for (const listener of [...observers]) {
                if (observers.has(listener)) {
                    try {
                        listener(opts)
                    } catch (error) {
                        if (!errors) throw error;
                        errors.push(error)
                    }
                }
            }
        }
    }

    /**
     * @summary Subscribes to committed native field changes on one record, with or without an owning store.
     * Ordinary non-silent writes publish immediately; prepared writes publish after their seal succeeds.
     * @param {Object} record
     * @param {Function} listener Receives the record, its model and its native old/new field deltas.
     * @returns {Function} Removes this subscription.
     */
    observeRecord(record, listener) {
        if (!this.isRecord(record) || typeof listener !== 'function') {
            throw new TypeError('Expected a record and a field change listener')
        }
        let observers = this.#recordObservers.get(record);
        if (!observers) {
            this.#recordObservers.set(record, observers = new Set())
        }
        let subscription = change => listener(change);
        observers.add(subscription);
        return () => {
            if (observers.delete(subscription) && !observers.size) {
                this.#recordObservers.delete(record)
            }
        }
    }

    /**
     * @summary Puts a raw row's own values back where Soft Hydration (`Neo.data.Store#resolveField()`) kept derived
     * ones, and drops its record of them. A kept value the caller has replaced since stays: an explicit write wins.
     *
     * `data[Symbol.for('ownValues')]` maps each kept field name to `[ownValue, keptValue]`, `ownValue` being
     * `Symbol.for('noValue')` when the row had none. A spread copy of the row carries the same map.
     * @param {Object} data
     * @returns {Object} data
     */
    restoreOwnValues(data) {
        let ownValues = data[ownValuesSymbol];

        if (ownValues) {
            for (const fieldName in ownValues) {
                let [ownValue, keptValue] = ownValues[fieldName];

                if (Object.is(data[fieldName], keptValue)) {
                    if (ownValue === noValueSymbol) {
                        delete data[fieldName]
                    } else {
                        data[fieldName] = ownValue
                    }
                }
            }

            delete data[ownValuesSymbol]
        }

        return data
    }

    /**
     * @summary Restores already converted values and publishes all changed fields in one write.
     * @param {Object} record
     * @param {Neo.data.Model} model
     * @protected
     */
    restoreRecord(record, model) {
        let me       = this,
            original = record[originalDataSymbol],
            fields   = [];

        if (!model.trackModifiedFields) {
            throw new Error('Record.reset() requires trackModifiedFields: true to restore original values')
        }

        if (me.#preparedFields?.has(record) || Neo.get(model.storeId)?.isSealingRowBatch?.()) {
            throw new Error('Record is adopting prepared fields')
        }

        model.fieldsMap.forEach((field, name) => {
            if (field.virtual) return;

            let oldValue = record[name],
                value    = model.hasNestedFields ? Neo.ns(name, false, original) : original[name];

            if (!Neo.isEqual(oldValue, value)) {
                fields.push({name, oldValue, value})
            }
        });

        if (fields.length) {
            record[dataSymbol] = model.hasNestedFields ? Neo.clone(original, true) : {...original};
            record[versionSymbol]++;
            me.#bumpWriteEpoch(record);
            me.onRecordChange({fields, model, record})
        }
    }

    /**
     * @summary Drops the record class cached for a Model, so a retired Model leaves no class in the record namespace.
     * Records created earlier keep their class. An entry that no longer holds this Model's class, because a successor
     * reused its id, stays.
     * @param {Neo.data.Model} model
     */
    releaseRecordClass(model) {
        let ns = Neo.ns(`${this.recordNamespace}.${model.className}`);

        if (ns && ns[model.id] === this.#recordClasses.get(model)) {
            delete ns[model.id]
        }
    }

    /**
     * @summary Tests whether a non-null scalar `value` already holds `field`'s canonical primitive type
     * without needing {@link #parseRecordValue} conversion or length validation.
     * @param {Object} field Model field definition
     * @param {*}      value Raw field value
     * @returns {Boolean}
     */
    isCanonicalFieldValue(field, value) {
        if (value === null || value === undefined || field.calculate || field.convert ||
            field.maxLength !== undefined || field.minLength !== undefined) {
            return false
        }

        let type = field.type;

        if (type === 'String' || type === 'string') {
            return typeof value === 'string' && !value.includes('<')
        }

        if (type === 'Integer' || type === 'integer' || type === 'Int' || type === 'int') {
            return Number.isSafeInteger(value)
        }

        let lc = type?.toLowerCase();

        if (lc === 'string') {
            return typeof value === 'string' && !value.includes('<')
        }

        if (lc === 'int' || lc === 'integer') {
            return Number.isSafeInteger(value)
        }

        if (lc === 'html') {
            return typeof value === 'string'
        }

        return lc === 'float' && typeof value === 'number' && Number.isFinite(value) && !Object.is(value, -0)
    }

    /**
     * @summary Parses, converts, and validates a record field value, resolving initial field mappings and the nested `fieldName` path.
     *
     * A `Date` field converts every value except `null` and `undefined`; only `nullable: false` refuses `null`.
     * @param {Object}  data
     * @param {Object}  data.record
     * @param {Object}  data.field
     * @param {*}       [data.value=null]
     * @param {Object}  [data.recordConfig=null]
     * @param {Boolean} [data.useOriginalData=false]
     * @param {String}  [data.fieldName] the field's key in the model's `fieldsMap`: a nested field's dotted path
     * @returns {*}
     */
    parseRecordValue({record, field, value=null, recordConfig=null, useOriginalData=false, fieldName}) {
        if (field.calculate) {
            return field.calculate(record[useOriginalData ? originalDataSymbol : dataSymbol], field)
        }

        if (field.convert) {
            value = field.convert(value, record)
        }

        fieldName                                     = fieldName ?? field.name;

        let {mapping, maxLength, minLength, nullable} = field,
            oldValue                                  = recordConfig?.[fieldName] ?? (useOriginalData
                ? Neo.ns(fieldName, false, record[originalDataSymbol])
                : record[fieldName]),
            type      = field.type?.toLowerCase();

        // only trigger mappings for initial values
        // dynamic changes of a field will not pass the recordConfig
        if (mapping && recordConfig) {
            if (mapping.endsWith(']')) {
                value = Neo.nsWithArrays(mapping, false, recordConfig)
            } else {
                let ns  = mapping.split('.'),
                    key = ns.pop();

                ns    = Neo.nsWithArrays(ns, true, recordConfig);
                value = ns[key]
            }
        }

        if (Object.hasOwn(field, 'maxLength')) {
            if (value?.toString().length > maxLength) {
                console.warn(`Setting record field: ${fieldName} value: ${value} conflicts with maxLength: ${maxLength}`);
                return oldValue
            }
        }

        if (Object.hasOwn(field, 'minLength')) {
            if (value?.toString().length < minLength) {
                console.warn(`Setting record field: ${fieldName} value: ${value} conflicts with minLength: ${minLength}`);
                return oldValue
            }
        }

        if (Object.hasOwn(field, 'nullable')) {
            if (nullable === false && value === null) {
                console.warn(`Setting record field: ${fieldName} value: ${value} conflicts with nullable: ${nullable}`);
                return oldValue
            }
        }

        if (type === 'date' && value != null && Neo.typeOf(value) !== 'Date') {
            return new Date(value)
        }

        else if (type === 'float' && value) {
            value = parseFloat(value)
        }

        else if (type === 'html' && value != null) {
            value = value + ''
        }

        else if ((type === 'int' || type === 'integer') && value) {
            if (!Number.isSafeInteger(value)) {
                value = Number.isFinite(value) ? Math.trunc(value) : parseInt(value)
            }
        }

        else if (type === 'string' && value != null) {
            if (typeof value !== 'string') {
                value = value + ''
            }

            if (value.includes('<')) {
                value = value.replace(/(<([^>]+)>)/ig, '')
            }
        }

        return value
    }

    /**
     * @summary Reads a record field and registers a fine-grained dependency when an active Effect is tracking.
     *
     * Outside a running Effect, while tracking is paused, or for non-record objects, returns `record?.[fieldName]`
     * directly with zero subscription-point or observer allocation. Inside a tracking Effect or `useMemo` collector,
     * shares one per-`(recordInstance, fieldName)` dependency point (`get()`, `isEqual()`, `subscribe()`) and one
     * per-record `observeRecord` listener across all readers. Generated field getters on record prototypes remain inert.
     * @param {Object} record    The record instance (or plain row object) to read from.
     * @param {String} fieldName The field name (or dotted path for nested fields) to read.
     * @returns {*} The current field value.
     */
    readField(record, fieldName) {
        let me = this;

        if (!me.isRecord(record) || typeof fieldName !== 'string' || !fieldName || EffectManager.isTrackingPaused) {
            return record?.[fieldName]
        }

        let activeEffect = EffectManager.getActiveEffect();

        if (!activeEffect) {
            return record[fieldName]
        }

        let entry = me.#trackedRecords.get(record);

        if (!entry) {
            entry = {
                points       : new Map(),
                record,
                stopObserving: null,
                virtualPoints: null
            };

            entry.stopObserving = me.observeRecord(record, change => me.notifyTrackedRecord(change));
            me.#trackedRecords.set(record, entry);
            me.#trackedStats.createdObservers++;
            me.#trackedStats.liveObservers++
        }

        let point = entry.points.get(fieldName);

        if (!point) {
            let model     = me.#classModels.get(record.constructor),
                isVirtual = Boolean(model?.getField(fieldName)?.virtual);

            point = me.createTrackedFieldPoint({entry, fieldName, isVirtual});
            entry.points.set(fieldName, point);

            if (isVirtual) {
                (entry.virtualPoints ??= new Set()).add(point)
            }

            me.#trackedStats.createdPoints++;
            me.#trackedStats.livePoints++
        }

        activeEffect.addDependency(point);

        return record[fieldName]
    }

    /**
     * @summary Reads one flat or dotted field value from a live `Record` or resolved raw row without hydrating or subscribing.
     * @param {Object|Neo.data.Record} row       Live `Record` or resolved raw row object
     * @param {String}                 fieldName Declared or dotted field path to read
     * @returns {*} Field value, or `undefined` when absent
     * @protected
     */
    readRowField(row, fieldName) {
        if (this.isRecord(row)) {
            if (fieldName in row) {
                return row[fieldName]
            }

            let value = Neo.ns(fieldName, false, row);

            return value !== undefined ? value : row.get(fieldName)
        }

        return fieldName.includes('.') ? Neo.ns(fieldName, false, row) : row[fieldName]
    }

    /**
     * @summary Schedules one coalesced microtask to sweep idle tracked-field points outside a batch.
     * @protected
     */
    scheduleTrackedPointSweep() {
        let me = this;

        if (!me.#sweepMicrotaskScheduled) {
            me.#sweepMicrotaskScheduled = true;

            queueMicrotask(() => {
                me.#sweepMicrotaskScheduled = false;

                if (me.#idleTrackedPoints.size === 0) {
                    return
                }

                if (EffectManager.isPaused() || EffectManager.isFlushing()) {
                    me.ensureAfterFlushSweepHook()
                } else {
                    me.sweepIdleTrackedPoints()
                }
            })
        }
    }

    /**
     * @param {Object}         data
     * @param {String}         data.fieldName
     * @param {Neo.data.Model} data.model
     * @param {Record}         data.record
     * @param {Boolean}        data.useOriginalData=false true will apply changes to the originalData symbol
     * @param {*}              data.value
     * @protected
     */
    setRecordData({fieldName, model, record, useOriginalData=false, value}) {
        if (useOriginalData && !model.trackModifiedFields) {
            return
        }

        let scope = useOriginalData ? originalDataSymbol : dataSymbol;

        if (model.hasNestedFields && fieldName.includes('.')) {
            let ns, nsArray;

            nsArray   = fieldName.split('.');
            fieldName = nsArray.pop();
            ns        = Neo.ns(nsArray, true, record[scope]);

            ns[fieldName] = value
        } else {
            record[scope][fieldName] = value
        }
    }

    /**
     * @summary Applies parsed field writes to a record, keeping refused values unchanged.
     * @param {Object}         data
     * @param {Object[]}       data.changedFields=[] Internal flag
     * @param {Object}         data.fields
     * @param {Neo.data.Model} data.model
     * @param {Object}         data.record
     * @param {Boolean}        data.silent=false
     * @param {Boolean}        data.useOriginalData=false true will apply changes to the originalData symbol
     */
    setRecordFields({changedFields=[], fields, model, record, silent=false, useOriginalData=false}) {
        let me    = this,
            frame = me.#preparedFields?.get(record);

        if (frame && (useOriginalData || !silent || changedFields !== frame.changes)) {
            throw new Error('Only the admitted native field write may change this record')
        }

        if (!frame && !me.#constructingRecords.has(record) && Neo.get(model.storeId)?.isSealingRowBatch?.()) {
            throw new Error('Cannot mutate records of a store while its updateRows seal is running')
        }

        let {calculatedFieldsMap, fieldsMap, trackModifiedFields} = model,
            fieldExists, hasChangedFields, oldValue;

        if (!trackModifiedFields && useOriginalData) {
            return
        }

        let original = useOriginalData ? record[originalDataSymbol] : null;

        Object.entries(fields).forEach(([key, value]) => {
            fieldExists = fieldsMap.has(key);

            if (Neo.isObject(value) && !fieldExists) {
                Object.entries(value).forEach(([childKey, childValue]) => {
                    me.setRecordFields({
                        changedFields,
                        fields: {[`${key}.${childKey}`]: childValue},
                        model,
                        record,
                        silent: true,
                        useOriginalData
                    })
                })
            } else if (fieldExists) {
                oldValue = original ? Neo.ns(key, false, original) : record[key];
                value    = me.parseRecordValue({record, field: model.getField(key), value, useOriginalData, fieldName: key});

                if (!Neo.isEqual(oldValue, value)) {
                    me.setRecordData({fieldName: key, model, record, useOriginalData, value});

                    if (!trackModifiedFields && !useOriginalData) {
                        record[isModifiedSymbol] = true
                    }

                    changedFields.push({name: key, oldValue, value})
                }
            }
        });

        hasChangedFields = Object.keys(changedFields).length > 0;

        if (hasChangedFields) {
            record[versionSymbol]++;

            if (!useOriginalData) {
                me.#bumpWriteEpoch(record)
            }

            calculatedFieldsMap.forEach((value, key) => {
                if (value.virtual) return;

                oldValue = original ? Neo.ns(key, false, original) : record[key];
                value    = me.parseRecordValue({record, field: model.getField(key), useOriginalData});

                if (!Neo.isEqual(oldValue, value)) {
                    me.setRecordData({fieldName: key, model, record, useOriginalData, value});

                    changedFields.push({name: key, oldValue, value})
                }
            })
        }

        if (!silent && !useOriginalData && hasChangedFields) {
            me.onRecordChange({fields: changedFields, model, record})
        }
    }

    /**
     * @summary Releases tracked-field subscription points that still have zero subscribers, detaching each
     * record's `observeRecord` listener once its last tracked point is swept, and removes the lazy after-flush hook.
     * @protected
     */
    sweepIdleTrackedPoints() {
        let me = this;

        me.clearAfterFlushSweepHook();

        if (me.#idleTrackedPoints.size === 0) {
            return
        }

        let idle = [...me.#idleTrackedPoints];

        me.#idleTrackedPoints.clear();

        for (const point of idle) {
            if (point.subscribers.size > 0) {
                continue
            }

            let {entry, fieldName, isVirtual} = point;

            if (entry.points.get(fieldName) !== point) {
                continue
            }

            entry.points.delete(fieldName);
            me.#trackedStats.livePoints--;

            if (isVirtual && entry.virtualPoints) {
                entry.virtualPoints.delete(point)
            }

            if (entry.points.size === 0 && me.#trackedRecords.get(entry.record) === entry) {
                me.#trackedRecords.delete(entry.record);
                entry.stopObserving?.();
                entry.stopObserving = null;
                me.#trackedStats.liveObservers--
            }
        }

        if (me.#idleTrackedPoints.size > 0 && (EffectManager.isPaused() || EffectManager.isFlushing())) {
            me.ensureAfterFlushSweepHook()
        }
    }
}

instance = Neo.setupClass(RecordFactory);

export default instance;
