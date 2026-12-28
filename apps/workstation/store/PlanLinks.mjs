import DependencyStore   from '../../../src/gantt/DependencyStore.mjs';
import {releaseLinkRows} from './plan.mjs';

/**
 * @summary The release plan's links: finish-to-start dependencies between the tasks of `Workstation.store.PlanTasks`.
 *
 * @class Workstation.store.PlanLinks
 * @extends Neo.gantt.DependencyStore
 */
class PlanLinks extends DependencyStore {
    static config = {
        /**
         * @member {String} className='Workstation.store.PlanLinks'
         * @protected
         */
        className: 'Workstation.store.PlanLinks'
    }

    /**
     * @summary Seeds the links once, unless records were passed in.
     *
     * The unfiltered projection (`allItems`) is created empty and receives the records of its owner, so it must
     * not seed its own.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        if (!me.isAllItems && !me.getCount()) {
            me.add(me.generateData())
        }
    }

    /**
     * @summary Builds one finish-to-start link record per plan row, keyed by its two task ids.
     * @returns {Object[]}
     */
    generateData() {
        return releaseLinkRows.map(([fromId, toId]) => ({id: `${fromId}--${toId}`, fromId, lagUnit: 'day', toId, type: 'FS'}))
    }
}

export default Neo.setupClass(PlanLinks);
