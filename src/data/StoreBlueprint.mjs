import Base          from '../core/Base.mjs';
import RecordFactory from './RecordFactory.mjs';

/**
 * @summary Tells the rows and pipeline somebody gave to a store from what the store and its model add on their own.
 *
 * {@link Neo.core.Base#toConfig} calls the `getAuthored*` hooks here so saved views keep edited, added and removed
 * rows while leaving out calculated fields, `blueprint: false` fields, values equal to `defaultValue`, and generated
 * negative keys that the given row did not have.
 * @class Neo.data.StoreBlueprint
 * @extends Neo.core.Base
 */
class StoreBlueprint extends Base {
    static config = {
        /**
         * @member {String} className='Neo.data.StoreBlueprint'
         * @protected
         */
        className: 'Neo.data.StoreBlueprint'
    }

    /**
     * @summary The rows this store currently holds, normalized so saved views keep user changes and omit derived fields.
     * @param {Object[]|null} value
     * @returns {Object[]|null|undefined}
     * @protected
     */
    getAuthoredData(value) {
        let me = this;

        if (me.hasDataSource()) {
            return undefined
        }

        if (!me.model?.fields?.length) {
            return value
        }

        let given      = Array.isArray(value) ? value : [],
            givenByKey = new Map(),
            givenOrder = new Map(),
            rows       = me.getBlueprintRows();

        if (!rows.length) {
            return []
        }

        given.forEach((row, index) => {
            if (row && typeof row === 'object') {
                let key = me.getKey(row);

                if (key != null) {
                    givenByKey.set(key, row);
                    givenOrder.set(key, index)
                }
            }
        });

        let result = rows.map(item => {
            let key  = me.getKey(item),
                base = key != null ? givenByKey.get(key) : undefined;

            return {
                key,
                row: me.normalizeBlueprintRow(item, base)
            }
        });

        if (me.sorters?.length > 0 && givenOrder.size > 0) {
            result.sort((a, b) => (givenOrder.get(a.key) ?? Infinity) - (givenOrder.get(b.key) ?? Infinity))
        }

        return result.map(({row}) => row)
    }

    /**
     * @summary The pipeline somebody chose. The one that `url` brings along is `null`, so a default of the class stays away.
     * @param {Neo.data.Pipeline|null} value
     * @returns {Neo.data.Pipeline|null}
     * @protected
     */
    getAuthoredPipeline(value) {
        return this.url && value?.matchesConfig({connection: {ntype: 'connection-xhr', url: this.url}}) ? null : value
    }

    /**
     * @summary The defaults of the class with `data` normalized the same way {@link #getAuthoredData} does,
     * so an untouched store emits no `data`.
     * @param {Object} [config]
     * @returns {Object}
     * @protected
     */
    getBlueprintBaseline(config) {
        let me       = this,
            baseline = super.getBlueprintBaseline(config),
            {data}   = baseline;

        if (Array.isArray(data) && me.model?.fields?.length) {
            baseline.data = data.map(row => me.normalizeBlueprintRow(row, row))
        }

        return baseline
    }

    /**
     * @summary Returns all rows held by the store, including rows hidden by active filters.
     * @returns {Array}
     * @protected
     */
    getBlueprintRows() {
        return (this.allItems || this)._items || []
    }

    /**
     * @summary Overlays a row's current data onto the given row of the same key and removes derived or default values.
     * @param {Object|Neo.data.Record} item
     * @param {Object} [base] The given row with the same key, when one exists
     * @returns {Object}
     * @protected
     */
    normalizeBlueprintRow(item, base) {
        let me          = this,
            keyProperty = me.getKeyProperty(),
            raw         = RecordFactory.isRecord(item) ? item.toJSON() : {...item},
            data        = base ? {...base, ...raw} : raw;

        me.model.fieldsMap.forEach((field, fieldName) => {
            if (field.calculate || field.blueprint === false) {
                delete data[fieldName]
            } else if (Object.hasOwn(field, 'defaultValue')) {
                let defaultValue = Neo.isFunction(field.defaultValue) ? field.defaultValue() : field.defaultValue;

                if (Neo.isEqual(data[fieldName], defaultValue)) {
                    delete data[fieldName]
                }
            }
        });

        if (!base && !me.shouldKeepGeneratedIds()) {
            let key = data[keyProperty];

            if (Neo.isNumber(key) && Number.isInteger(key) && key < 0) {
                delete data[keyProperty]
            }
        }

        return data
    }

    /**
     * @summary Whether generated negative keys (`-1`, `-2`, …) that were not in the given row stay in saved data.
     * Flat stores drop them; {@link Neo.data.TreeStore} keeps them because children reference them in `parentId`.
     * @returns {Boolean}
     * @protected
     */
    shouldKeepGeneratedIds() {
        return false
    }
}

export default Neo.setupClass(StoreBlueprint);
