import BasePanel       from '../container/Panel.mjs';
import ClassSystemUtil from '../util/ClassSystem.mjs';
import List            from './List.mjs';

/**
 * @summary Panel container wrapping a Neo.menu.List with config forwarding.
 * @class Neo.menu.Panel
 * @extends Neo.container.Panel
 */
class Panel extends BasePanel {
    static config = {
        /**
         * @member {String} className='Neo.menu.Panel'
         * @protected
         */
        className: 'Neo.menu.Panel',
        /**
         * @member {String} ntype='menu'
         * @protected
         */
        ntype: 'menu',
        /**
         * @member {String[]} baseCls=['neo-menu','neo-panel','neo-container']
         */
        baseCls: ['neo-menu', 'neo-panel', 'neo-container'],
        /**
         * @member {Neo.menu.List} list_=List
         * @protected
         * @reactive
         */
        list_: List,
        /**
         * Pass config options to the contained Neo.menu.List
         * @member {Object|null} listConfig=null
         */
        listConfig: null,
        /**
         * Optionally pass menu.Store data directly
         * @member {Object[]|null} listItems_=null
         * @reactive
         */
        listItems_: null,
        /**
         * The distance in px between a menu and a child menu
         * See: https://github.com/neomjs/neo/issues/2569
         * @member {Number} subMenuGap_=0
         * @reactive
         */
        subMenuGap_: 0
    }

    /**
     * Triggered after the list config got changed
     * @param {Neo.menu.List} value
     * @param {Neo.menu.List} oldValue
     * @protected
     */
    afterSetList(value, oldValue) {
        this.add(value)
    }

    /**
     * Triggered after the listItems config got changed
     * @param {Object[]} value
     * @param {Object[]} oldValue
     * @protected
     */
    afterSetListItems(value, oldValue) {
        // The initial config pass runs this hook with the static default pair (null, undefined) even
        // when listItems was never passed. Forwarding that null would wipe items the list already
        // received through listConfig.items (List#afterSetItems clears its store when it replaces a
        // truthy items value). Construction values and runtime changes (including clearing with null)
        // still forward.
        if (this.list && (value !== null || oldValue !== undefined)) {
            this.list.items = value
        }
    }

    /**
     * Triggered after the subMenuGap config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetSubMenuGap(value, oldValue) {
        // Same initial-pass guard as afterSetListItems(): the hook also fires with the static default
        // pair (0, undefined) when no subMenuGap was passed at all. Forwarding that 0 would overwrite
        // a subMenuGap the list already received through listConfig. A top-level subMenuGap (reactive
        // config, so it survives into originalConfig) still forwards, and every runtime change
        // (oldValue defined) does too.
        let me = this;

        if (me.list && (
            oldValue !== undefined ||
            value !== 0 ||
            Object.hasOwn(me.originalConfig || {}, 'subMenuGap')
        )) {
            me.list.subMenuGap = value
        }
    }

    /**
     * Triggered before the list config gets changed.
     * @param {Neo.menu.List} value
     * @param {Neo.menu.List} oldValue
     * @protected
     */
    beforeSetList(value, oldValue) {
        oldValue?.destroy();
        // listConfig is optional; beforeSetInstance() would pass null into Neo.create() and crash
        return ClassSystemUtil.beforeSetInstance(value, List, this.listConfig || {})
    }

    /**
     * @summary The children somebody added, without the list this panel built from its own configs.
     * @param {Array|null} items
     * @returns {Array|null|undefined}
     * @protected
     */
    getAuthoredItems(items) {
        let {list} = this;

        return super.getAuthoredItems(items)?.filter(item => item !== list)
    }

    /**
     * @summary The list, only once it is something other than what this panel's own configs make of it.
     * @param {Neo.menu.List} list
     * @returns {Neo.menu.List|undefined}
     * @protected
     */
    getAuthoredList(list) {
        let {listConfig, listItems, subMenuGap} = this;

        return list.matchesConfig({...listConfig, items: listItems, subMenuGap}) ? undefined : list
    }
}

export default Neo.setupClass(Panel);
