import Base           from '../core/Base.mjs';
import RecordFactory  from './RecordFactory.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

/**
 * @summary Defines the fields mapping, conversion and computed values for the records a Store holds.
 *
 * @class Neo.data.Model
 * @extends Neo.core.Base
 *
 * @summary Defines the schema and data processing logic for records in a Store.
 *
 * Models define the `fields` array, which maps raw data keys to canonical field names, handles
 * data conversion, and defines computed values.
 *
 * ### Calculated Fields & Dependencies
 *
 * Fields can dynamically compute their values using a `calculate` function.
 * If a calculated field relies on other calculated fields, you **MUST** declare them in the `depends` array.
 *
 * This is critical for performance when the Store operates in "Turbo Mode" (`autoInitRecords: false`).
 * In Turbo Mode, the Store performs "Soft Hydration" on raw JSON objects. Declaring `depends` ensures
 * the Store recursively resolves and caches the dependencies before executing your calculate function,
 * preventing massive performance bottlenecks (like redundant array reductions).
 *
 * @example
 * fields: [{
 *     name: 'total',
 *     type: 'Integer',
 *     calculate: data => data.a + data.b
 * }, {
 *     name: 'ratio',
 *     type: 'Float',
 *     depends: ['total'], // Crucial for Turbo Mode performance!
 *     calculate: data => data.total === 0 ? 0 : data.a / data.total
 * }]
 */
class Model extends Base {
    static config = {
        /**
         * @member {String} className='Neo.data.Model'
         * @protected
         */
        className: 'Neo.data.Model',
        /**
         * @member {String} ntype='model'
         * @protected
         */
        ntype: 'model',
        /**
         * Field definitions (`{name, type, mapping, defaultValue, calculate, convert, blueprint, ...}`).
         * `mapping` supports dot and `[index]` array segments (`items[0].name`, `tags[1]`), preserves falsy leaves (`0`, `false`, `''`), and yields `undefined` when absent so `defaultValue` applies.
         * `blueprint: false` keeps the field out of saved rows.
         * @member {Object[]|null} fields_
         * @reactive
         */
        fields_: {
            [isDescriptor]: true,
            merge         : 'deepArrays',
            value         : null
        },
        /**
         * @member {String} keyProperty_='id'
         * @reactive
         */
        keyProperty_: 'id',
        /**
         * @member {String|null} storeId=null
         * @protected
         */
        storeId: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * Set this config to true in case you want to track modified fields.
         * Be aware that this will double the amount of data inside each record,
         * since each field will get an original value flag.
         * @member {Boolean} trackModifiedFields=false
         */
        trackModifiedFields: false
    }

    /**
     * Internally storing all fields, which have a calculate property
     * @member {Map} calculatedFieldsMap=new Map()
     * @protected
     */
    calculatedFieldsMap = new Map()
    /**
     * Internally storing all fields inside a flat map => nested fields included
     * @member {Map} fieldsMap=new Map()
     * @protected
     */
    fieldsMap = new Map()
    /**
     * @member {Boolean} hasComplexFields=false
     * @protected
     */
    hasComplexFields = false
    /**
     * @member {Boolean} hasNestedFields=false
     * @protected
     */
    hasNestedFields = false
    /**
     * True once `fields` was inferred from a store's rows, so later rows may add more fields.
     * @member {Boolean} fieldsInferred=false
     * @protected
     */
    fieldsInferred = false

    /**
     * @summary Adds untyped fields for keys a store inferred from its rows, keeping existing records on the same class.
     * A model with declared `fields` is left unchanged.
     * @param {String[]} names The row keys to add
     * @protected
     */
    addFields(names) {
        let me = this;

        if (me._fields !== null && !me.fieldsInferred) return;

        let added = names.filter(name => !me.fieldsMap.has(name));

        if (added.length) {
            let fields = me._fields ? me._fields.slice() : [];

            added.forEach(name => fields.push({name}));

            me.fieldsInferred = true;
            me._fields        = fields;
            me.updateFieldsMap(fields);
            RecordFactory.addFields(me, added)
        }
    }

    /**
     Triggered after the fields config got changed
     * @param {Object[]|null} value
     * @param {Object[]|null} oldValue
     * @protected
     */
    afterSetFields(value, oldValue) {
        if (value) {
            let me = this;

            me.fieldsInferred = false;
            me.updateFieldsMap(value);

            // Fields can get changed multiple times before the model instance is getting constructed.
            // We only need the latest state before construction & honor run-time changes.
            if (me.isConstructed) {
                RecordFactory.createRecordClass(me, true)
            }
        }
    }

    /**
     * @summary Drops the record class cached for this Model, while it is still this Model's, before retiring it.
     * A record retained past an explicit destroy cannot read its schema anymore; a Store therefore releases the
     * Model it created instead (release()).
     */
    destroy() {
        RecordFactory.releaseRecordClass(this);
        super.destroy()
    }

    /**
     * @summary The fields somebody declared. Inferred fields are left out, so a saved model infers again from its rows.
     * @param {Object[]|null} value
     * @returns {Object[]|null|undefined}
     * @protected
     */
    getAuthoredFields(value) {
        return this.fieldsInferred ? undefined : value
    }

    /**
     * Finds a field config by a given field name
     * @param {String} name
     * @returns {Object|null} The field config object or null if no match was found
     */
    getField(name) {
        return this.fieldsMap.get(name) || null
    }

    /**
     * Finds a field type by a given field name
     * @param {String} name
     * @returns {String|null} The lowercase field type or null if no match was found
     */
    getFieldType(name) {
        return this.getField(name)?.type?.toLowerCase() || null
    }

    /**
     * @summary Drops the global references that keep this Model reachable, without destroying it.
     * Records read their schema through the Model that created them and can outlive their Store: a field may
     * re-resolve a retained record by its key after that Store is gone. The Store that created this Model releases it
     * when the Store ends or replaces it, and the Model is collected with the last record that still reads it. Each
     * reference is dropped only while it still names this Model: a successor that reused the id keeps its own.
     */
    release() {
        let me = this;

        RecordFactory.releaseRecordClass(me);

        if (Base.instanceManagerAvailable === true) {
            Neo.manager.Instance.unregister(me)
        } else if (Neo.idMap?.[me.id] === me) {
            delete Neo.idMap[me.id]
        }
    }

    /**
     * Serializes the instance into a JSON-compatible object for the Neural Link.
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            fields             : me.serializeConfig(me.fields),
            keyProperty        : me.keyProperty,
            storeId            : me.storeId,
            trackModifiedFields: me.trackModifiedFields
        }
    }

    /**
     * @param {Object[]} fields
     * @param {Boolean} isRoot=true
     * @param {String} path=''
     */
    updateFieldsMap(fields, isRoot=true, path='') {
        let me = this,
            {calculatedFieldsMap, fieldsMap} = me,
            fieldName;

        if (isRoot) {
            calculatedFieldsMap.clear();
            fieldsMap.clear();
            me.hasComplexFields = false; // Reset flag
            me.hasNestedFields  = false
        }

        fields.forEach(field => {
            fieldName = path + field.name

            if (field.fields) {
                me.hasNestedFields = true;
                me.updateFieldsMap(field.fields, false, fieldName + '.')
            } else {
                fieldsMap.set(fieldName, field);

                if (field.calculate) {
                    calculatedFieldsMap.set(fieldName, field)
                }

                // Check for complex fields (Soft Hydration Optimization)
                if (field.calculate || field.convert || field.mapping) {
                    me.hasComplexFields = true
                }
            }
        })
    }
}

export default Neo.setupClass(Model);
