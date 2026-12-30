import Base   from '../../core/Base.mjs';
import Sorter from '../../collection/Sorter.mjs';

/**
 * @summary Local evidence for one flat Store projection. Keep keys and membership tokens outside exported operations.
 * @class Neo.ai.client.BrowserProjection
 * @extends Neo.core.Base
 */
class BrowserProjection extends Base {
    static config = {
        /**
         * @member {String} className
         * @protected
         */
        className: 'Neo.ai.client.BrowserProjection'
    }

    /**
     * @summary Let the Store reconcile children and publish. Restore tie order through its own sort notification.
     * @param {Object} data Local evidence and the two endpoints
     * @returns {Boolean}
     */
    static apply({entry, from, to}) {
        let me      = this, {store} = entry,
            current = from;

        // Anchor the original population before a first sort can become the next filter's backing order.
        if (!store.allItems && !to.filters.length && to.sorters.length) {
            store.filter(true);
            if (!me.matches(entry, from)) return false
        }

        for (let key of ['filters', 'sorters']) {
            if (Neo.isEqual(current[key], to[key])) continue;
            let rows = key === 'filters' ? (store.allItems || store).items : store.items;
            current = {...current, [key]: to[key]};
            current.order = me.order({store, endpoint: current, rows});
            store[key] = structuredClone(to[key]);
            if (!me.matches(entry, current)) return false
        }

        if (!Neo.isEqual(current.order, to.order)) {
            if (!me.possible(entry, to)) return false;
            store.items = to.order.map(key => store.getRow(key));
            store.doSort()
        }

        return me.matches(entry, to)
    }

    /**
     * @summary Plan selection before sorting regardless of input order. Limit the inverse to the same literal vocabulary.
     * @param {Object} entry Local edit evidence
     * @param {Object} properties Requested literal changes
     * @returns {Boolean}
     */
    static capture(entry, properties) {
        let me     = this, {store, policy} = entry,
            before = me.settings(store, policy),
            after  = {...before, ...properties};

        if (!before ||
            !Object.keys(properties).every(key => ['filters', 'sorters'].includes(key)) ||
            Object.hasOwn(properties, 'filters') && !policy.filters.some(filter => Neo.isEqual(properties.filters, [filter])) ||
            Object.hasOwn(properties, 'sorters') && !policy.directions.some(direction => Neo.isEqual(properties.sorters, [{property: policy.sort, direction}])) ||
            Neo.isEqual(before, after)) return false;

        let rows = (store.allItems || store).items;
        entry.population = rows.map(row => store.getKey(row));
        entry.tokens     = entry.population.map(key => store.captureMembership(key));
        entry.before     = {...before, order: store.items.map(row => store.getKey(row))};
        entry.after      = {...after, order: me.order({store, endpoint: after, rows: Neo.isEqual(before.filters, after.filters) ? store.items : rows})};

        return me.matches(entry, entry.before) && me.possible(entry, entry.before)
    }

    /**
     * @summary Reject replaced rows, changed settings or a later local reorder before moving either cursor.
     * @param {Object} entry Local edit evidence
     * @param {Object} endpoint Expected projection
     * @returns {Boolean}
     */
    static matches(entry, endpoint) {
        let {store, policy, population, tokens} = entry,
            {filters, sorters, order}           = endpoint,
            rows                                = (store.allItems || store).items;

        return Neo.isEqual(this.settings(store, policy), {filters, sorters}) &&
            rows.length === population.length && rows.every((row, i) =>
                (!store.allItems || store.getKey(row) === population[i]) && store.hasMembership(population[i], tokens[i])) &&
            store.count === order.length && store.items.every((row, i) => store.getKey(row) === order[i])
    }

    /**
     * @summary Predict the supported equality filter and field sort, preserving stable ties in the supplied order.
     * @param {Object} data Store, requested projection and candidate rows
     * @returns {Array}
     */
    static order({store, endpoint: {filters, sorters}, rows}) {
        let [filter] = filters, [sorter] = sorters,
            selected = filter ? rows.filter(row => row[filter.property] === filter.value) : rows.slice();

        if (sorter) {
            let {property, direction} = sorter;
            selected.sort((a, b) => Sorter.compareValues(a[property], b[property], direction === 'ASC' ? 1 : -1))
        }
        return selected.map(row => store.getKey(row))
    }

    /**
     * @summary Refuse incompatible live filter membership or sort values even if their keys still match.
     * @param {Object} entry Local edit evidence
     * @param {Object} endpoint Expected projection
     * @returns {Boolean}
     */
    static possible(entry, endpoint) {
        let {store} = entry,
            rows    = endpoint.order.map(key => store.getRow(key)),
            filter  = endpoint.filters[0],
            all     = (store.allItems || store).items;

        return rows.every(Boolean) && rows.length === (filter ? all.filter(row => row[filter.property] === filter.value).length : all.length) &&
            this.order({store, endpoint, rows}).every((key, i) => key === endpoint.order[i]) &&
            (!filter || rows.every(row => row[filter.property] === filter.value))
    }

    /**
     * @summary Admit only simple local predicates and field sorters the application can restore exactly.
     * @param {Neo.data.Store} store Live local Store
     * @param {Object} policy Application declaration
     * @returns {Object|undefined}
     */
    static settings(store, policy) {
        let {filters, sorters} = store, [filter] = filters, [sorter] = sorters;

        if (store.remoteSort || store.remoteFilter || store.isLoading || !store.autoSort || store.isTreeStore ||
            filters.length > 1 || sorters.length > 1 ||
            filter && (filter.className !== 'Neo.collection.Filter' || filter.filterBy || filter.disabled ||
                filter.operator !== '===' || !policy.filters.some(choice => filter.property === choice.property && filter.value === choice.value) ||
                filter.reapplyOnRecordChange || filter.fields || filter.ownerRole || !filter.includeEmptyValues) ||
            sorter && (sorter.className !== 'Neo.collection.Sorter' || sorter.sortBy || sorter.property !== policy.sort ||
                sorter.reapplyOnRecordChange || !sorter.useTransformValue || !policy.directions.includes(sorter.direction))) return;

        return {
            filters: filter ? [{property: filter.property, value: filter.value}] : [],
            sorters: sorter ? [{property: sorter.property, direction: sorter.direction}] : []
        }
    }
}

export default Neo.setupClass(BrowserProjection);
