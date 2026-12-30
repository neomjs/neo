import BaseList        from '../list/Base.mjs';
import Blueprint       from '../core/Blueprint.mjs';
import ClassSystemUtil from '../util/ClassSystem.mjs';
import DataStore       from '../data/Store.mjs';
import ListModel       from '../selection/menu/ListModel.mjs';
import Store           from './Store.mjs';
import TreeStore       from '../data/TreeStore.mjs';
import {isDescriptor}  from '../core/ConfigSymbols.mjs';

/**
 * @summary Floating or inline hierarchical menu list supporting nested items, shared TreeStore sources, and checkable commands.
 *
 * A floating root menu forms one interaction island with its exact align target and every mounted
 * descendant submenu. A leaf with a boolean `checked` field toggles that field before its handler runs
 * and keeps the cascade open for further choices. The mounted root listens on its app main view for outside
 * presses, including on non-focusable targets. Focus movement uses the same interaction island.
 *
 * @class Neo.menu.List
 * @extends Neo.list.Base
 */
class List extends BaseList {
    static config = {
        /**
         * @member {String} className='Neo.menu.List'
         * @protected
         */
        className: 'Neo.menu.List',
        /**
         * @member {String} ntype='menu-list'
         * @protected
         */
        ntype: 'menu-list',
        /**
         * Read only. We are storing the currently visible subMenu instance.
         * @member {Neo.menu.List|Neo.menu.Panel|null} activeSubMenu=null
         */
        activeSubMenu: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * Opts this menu into a directional entrance: it fades up while sliding in from the side it
         * spawned on, so a submenu reads as emerging from the item that opened it.
         *
         * Deliberately NOT the inherited `list.Base#animate_`, which is a different concept — that one
         * loads `list/plugin/Animate.mjs` to transition items between positions inside a list that is
         * already on screen. This animates the arrival of the floating surface itself.
         *
         * The direction is not configured: `Neo.main.addon.DomAccess` publishes the resolved side as
         * `neo-aligned-{top|right|bottom|left}`, so the entrance follows the zone the alignment search
         * actually chose — including when it flips for want of space.
         * @member {Boolean} animateSpawn_=false
         * @reactive
         */
        animateSpawn_: false,
        /**
         * @member {String[]} baseCls=['neo-menu-list','neo-list']
         */
        baseCls: ['neo-menu-list', 'neo-list'],
        /**
         * Hides a floating list on leaf item click, in case it has a parentComponent
         * @member {Boolean} hideOnLeafItemClick=true
         */
        hideOnLeafItemClick: true,
        /**
         * Internal flag.
         * True for a top level menu, false for sub-menus.
         * @member {Boolean} isRoot=true
         * @protected
         */
        isRoot: {[isDescriptor]: true, blueprint: false, value: true},
        /**
         * Optionally pass menu.Store data directly. A leaf with `checked: true` or `checked: false`
         * passes its updated record to the handler. Writing `record.checked` also updates an open menu.
         * @member {Object[]|null} items_=null
         * @reactive
         */
        items_: null,
        /**
         * Whether focus is inside the cascade, read on the root: every level below belongs to the root's focus
         * branch. Turning false closes the cascade.
         * @member {Boolean} menuFocus_=false
         * @protected
         * @reactive
         */
        menuFocus_: {[isDescriptor]: true, blueprint: false, value: false},
        /**
         * Extends the inherited set with the separator, so a rule is excluded from the click delegate
         * and from arrow-key navigation by the same declaration.
         *
         * Adding the class here rather than only in `createItem()` is what makes a separator
         * genuinely inert: the class alone paints it, while `list.Base` builds both the navigator
         * selector and the delegate check from this config. Rendering the class without extending
         * this list would produce a rule that looks correct and still takes focus on the first
         * arrow-down — which is the defect this ticket exists to remove, in a subtler form.
         * Derived from the base set rather than restated, so a fourth non-interactive concept added
         * to `list.Base` reaches menus without a second edit here. Restating the two inherited names
         * would rebuild, one level down, exactly the drift this config was introduced to remove.
         * @member {String[]} nonInteractiveItemCls=[...BaseList.config.nonInteractiveItemCls,'neo-menu-separator']
         */
        nonInteractiveItemCls: [...BaseList.config.nonInteractiveItemCls, 'neo-menu-separator'],
        /**
         * Storing the list item index of the parent menu in case it exists.
         * @member {Number} parentIndex=0
         * @protected
         */
        parentIndex: {[isDescriptor]: true, blueprint: false, value: 0},
        /**
         * Storing a reference to the parent menu in case it exists.
         * @member {Neo.menu.List|Neo.menu.Panel|null} parentMenu=null
         * @protected
         */
        parentMenu: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * The key of the record whose children this level renders.
         *
         * Only relevant when the menu is driven by a `Neo.data.TreeStore`. The root menu keeps the
         * default and renders the tree roots; every submenu is created with the key of the item that
         * opened it. Distinct from the inherited `parentId`, which is the VDOM parent node.
         * @member {String|Number} parentRecordId='root'
         */
        parentRecordId: 'root',
        /** @member {String} role='menu' */
        role: 'menu',
        /**
         * Value for the list.Base selectionModel_ config
         * @member {Neo.selection.menu.ListModel} selectionModel=ListModel
         * @reactive
         */
        selectionModel: ListModel,
        /**
         * True shows a parent item's submenu once the pointer or keyboard focus rests on it, and hides it once a
         * rest lands on another item. A rest previews: it neither selects nor moves focus, while a click, Enter or
         * ArrowRight still enters the submenu. False leaves submenus to click and keyboard, where a click on the
         * parent toggles. Read from the root menu, so a whole cascade follows one value.
         * @member {Boolean} showSubMenuOnHover=true
         */
        showSubMenuOnHover: true,
        /**
         * Value for the list.Base store_ config.
         *
         * Accepts either a flat `Neo.menu.Store` (nested `items` arrays on each record) or a
         * `Neo.data.TreeStore` (hierarchy expressed via `parentId`). See `beforeSetStore()` for why a
         * tree store is not rendered directly.
         * @member {Neo.menu.Store|Neo.data.TreeStore} store=Store
         * @reactive
         */
        store: Store,
        /**
         * The distance in px between a menu and a child menu
         * See: https://github.com/neomjs/neo/issues/2569
         * @member {Number} subMenuGap=0
         */
        subMenuGap: 0,
        /**
         * How long, in ms, the pointer or keyboard focus must rest on an item before `showSubMenuOnHover` acts on
         * it. A pointer crossing a row on its way into an open submenu stays shorter than this, so the submenu
         * survives the trip, and arrowing past items previews only the one focus stops on. 0 acts at once.
         * Read from the root menu.
         * @member {Number} subMenuHoverDelay=200
         */
        subMenuHoverDelay: 200,
        /**
         * Storing childMenus by record keyProperty
         * @member {Object} subMenuMap=null
         * @protected
         */
        subMenuMap: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * Optional explicit `z-index` override; `null` uses `.neo-floating` (`1000`) and DOM order, while a number cascades `+ 1` per submenu.
         * @member {Number|null} zIndex_=null
         * @reactive
         */
        zIndex_: null,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'ul', cn: []}
    }

    /** @member {String} itemRole='menuitem' */
    itemRole = 'menuitem'
    /**
     * The exact listener config attached to the owning app's main view while this floating root is mounted.
     * @member {Object|null} outsidePointerListener=null
     * @protected
     */
    outsidePointerListener = null
    /**
     * The main view currently carrying `outsidePointerListener`.
     * @member {Neo.component.Base|null} outsidePointerListenerOwner=null
     * @protected
     */
    outsidePointerListenerOwner = null
    /**
     * The timeout id of a pointer or focus rest still pending on one of this menu's items.
     * @member {Number|null} restTimeoutId=null
     * @protected
     */
    restTimeoutId = null
    /**
     * The hierarchy source, when this menu is driven by a `Neo.data.TreeStore`.
     *
     * The tree store is the single source of truth and is shared by every level of the cascade. One handed in as
     * an instance stays its owner's; one the root built from a class or config is the root's, and only the root
     * destroys it. Each level renders the flat `store` derived from it. Null for the classic nested-`items` API.
     * @member {Neo.data.TreeStore|null} sourceStore=null
     * @protected
     */
    sourceStore = null
    /**
     * True when this menu built its `sourceStore` from a class or config, so destroy() takes it along.
     * @member {Boolean} #ownsSourceStore=false
     */
    #ownsSourceStore = false

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners({
            mouseenter: me.onItemMouseEnter,
            mouseleave: me.cancelRest,
            delegate  : me.getNavigableItemSelector(),
            scope     : me
        })
    }

    /**
     * @summary Toggles the entrance-animation opt-in across this menu and every cached descendant.
     *
     * Triggered after the animateSpawn config got changed.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetAnimateSpawn(value, oldValue) {
        this[value ? 'addCls' : 'removeCls']('neo-animate-spawn');

        // Submenus are cached in `subMenuMap` and reused across open/close cycles, so the value copied
        // into `showSubMenu()`'s create config only ever reaches the ones created after the change. A
        // cascade whose levels disagreed would be worse than one that does not animate at all, so the
        // change follows `afterSetTheme()`'s shape and reaches every level that already exists.
        Object.values(this.subMenuMap || {}).forEach(menu => {
            menu.animateSpawn = value
        })
    }

    /**
     * Triggered after the items config got changed
     * @param {Object[]} value
     * @param {Object[]} oldValue
     * @protected
     */
    afterSetItems(value, oldValue) {
        let me      = this,
            {store} = me;

        if (oldValue) {
            // A submenu is built once from its item's nested items, so items that replace them need their own
            me.destroySubMenus();
            store.clear() // we can not use remove() here, since items are no records => often no id
        }

        value && store.add(value)
    }

    /**
     * Triggered after the menuFocus config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMenuFocus(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && !value && me.isRoot) {
            me[me.floating ? 'unmount' : 'hideSubMenu']()
        }
    }

    /**
     * Keeps the app-root outside-pointer listener symmetric with the floating root's mounted lifecycle.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        let me           = this,
            {parentMenu} = me,
            {target}     = me.align || {};

        if (oldValue !== undefined) {
            me.isRoot && me.floating && me.syncOutsidePointerListener(value);

            if (parentMenu) {
                // A level can unmount itself, on Escape for one, without its parent's hideSubMenu()
                if (!value && parentMenu.activeSubMenu === me) {
                    parentMenu.activeSubMenu = null
                }

                // showSubMenu() aligns a submenu to the item that opened it, so its target is that item's node id
                Neo.isString(target) && parentMenu.setItemExpanded(target, value)
            }
        }
    }

    /**
     * Triggered after the store config got changed. A tree store that replaces another after construction fills
     * this level and gets its listeners here; onConstructed() does it for the first one.
     * @param {Neo.data.Store|null} value
     * @param {Neo.data.Store|null} oldValue
     * @protected
     */
    afterSetStore(value, oldValue) {
        super.afterSetStore(value, oldValue);
        this.isConstructed && this.bindSource()
    }

    /**
     * Triggered after the theme config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetTheme(value, oldValue) {
        super.afterSetTheme(value, oldValue);

        Object.values(this.subMenuMap || {}).forEach(menu => {
            menu.theme = value
        })
    }

    /**
     * @summary Propagates windowId changes to cached submenus so the full cascade stays in the same window.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        super.afterSetWindowId(value, oldValue);

        Object.values(this.subMenuMap || {}).forEach(menu => {
            menu.windowId = value
        })
    }

    /**
     * @summary Syncs explicit `z-index` overrides onto root style and cached submenus; `null` defers to `.neo-floating`.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetZIndex(value, oldValue) {
        let me = this;

        // Skip the initial null so style stays untouched and .neo-floating governs; a later null clears a prior override
        if (value !== null || oldValue !== undefined) {
            me.style = {...me.style, zIndex: value};

            Object.values(me.subMenuMap || {}).forEach(menu => {
                menu.zIndex = Neo.isNumber(value) ? value + 1 : null
            })
        }
    }

    /**
     * Triggered before the store config gets changed.
     *
     * A `Neo.data.TreeStore` is deliberately NOT handed to `list.Base` for rendering. The inherited
     * index math walks the full store: `getSelectedIndex()` and `getHeaderlessIndex()` both index into
     * `store.items`. A level rendering only a subset of a shared tree store would therefore resolve
     * selection and key navigation against every record in the tree while its DOM held one level —
     * it would render correctly and mis-target silently.
     *
     * Instead the tree store is kept as `sourceStore` and this level receives its own flat store
     * holding exactly the records it renders. `syncLevelRecords()` fills it once the configs are applied.
     * A class or config is built first, so a tree store is recognised however it arrives. A store that replaces
     * another after construction first retires the cascade the old source drove; the current store or tree source
     * assigned again changes nothing.
     * @param {Object|Neo.data.Store|Neo.data.TreeStore} value
     * @param {Object|Neo.data.Store} oldValue
     * @returns {Neo.data.Store|undefined} Nothing for a store or source that is already in place
     * @protected
     */
    beforeSetStore(value, oldValue) {
        let me    = this,
            built = !!value && Neo.typeOf(value) !== 'NeoInstance';

        if (me.isConstructed) {
            // Assigned again: the level, its source's listeners and who owns that source stay as they are
            if (value && (value === oldValue || value === me.sourceStore)) {
                return
            }

            me.releaseSource()
        }

        built && (value = ClassSystemUtil.beforeSetInstance(value, DataStore));

        if (value instanceof TreeStore) {
            me.sourceStore      = value;
            me.#ownsSourceStore = built;

            // The level store reuses the tree store's model CLASS, so its records keep every field the
            // hierarchy declares (isLeaf, parentId, depth) next to the menu fields. Re-adding records
            // under menu.Model instead would silently drop them, and hasChildren() reads isLeaf.
            // A fresh instance, not the shared one: a level owns and destroys its own store, never the source.
            value = {model: value.model.constructor, module: Store}
        }

        return this.normalizeStore(value, built || Neo.typeOf(value) !== 'NeoInstance')
    }

    /**
     * A mutation anywhere in the shared tree is broadcast to every level. Only the records parented by
     * this level's `parentRecordId` belong here.
     * @param {Object} record
     * @returns {Boolean}
     * @protected
     */
    belongsToLevel(record) {
        return (record.parentId || 'root') === this.parentRecordId
    }

    /**
     * Fills this level from its tree source and listens to it, if it has one.
     * @protected
     */
    bindSource() {
        let me            = this,
            {sourceStore} = me;

        if (sourceStore) {
            me.syncLevelRecords();

            // Its own object: Observable#on() and #un() CONSUME keys from what they are handed
            // (`scope` among them), so the two calls can never share one literal.
            sourceStore.on({
                filter      : me.onSourceStoreFilter,
                mutate      : me.onSourceStoreMutate,
                recordChange: me.onSourceStoreRecordChange,
                sort        : me.onSourceStoreSort,
                scope       : me
            })
        }
    }

    /**
     * Drops the rest still pending on one of this menu's items, if any, whichever input started it.
     * @protected
     */
    cancelRest() {
        clearTimeout(this.restTimeoutId);
        this.restTimeoutId = null
    }

    /**
     * Renders ordinary, checkable, and submenu commands with their accessible roles and separators as rules.
     *
     * The class is what the stylesheet paints and what `nonInteractiveItemCls` excludes, so this and
     * that config are two halves of one contract — see the config's own note.
     *
     * Two corrections to what the base class produced for it. `createItemContent()` returns an empty
     * array for a separator, and `list.Base` reads "every child is removeDom" as "hide the item", so
     * `removeDom` is cleared explicitly — an empty rule is the point, not an absent one. And the item
     * is taken out of the accessibility tree's command set: `role="separator"` is what it is,
     * `aria-selected` is meaningless on something that cannot be selected, and dropping `tabIndex`
     * keeps it off the sequential focus path even if a caller drives focus by hand.
     *
     * @param {Object} record
     * @param {Number} index
     * @param {Number} [poolIndex=index]
     * @returns {Object} The list item vdom object
     */
    createItem(record, index, poolIndex=index) {
        let me   = this,
            item = super.createItem(record, index, poolIndex);

        if (!item) return item;

        if (record.separator) {
            item.cls.push('neo-menu-separator');

            item.removeDom = false;
            item.role      = 'separator';

            delete item.tabIndex
        } else if (me.hasChildren(record)) {
            item['aria-expanded'] = !!me.getSubMenu(record)?.mounted;
            item['aria-haspopup'] = 'menu'
        } else if (me.isCheckableCommand(record)) {
            item.role            = 'menuitemcheckbox';
            item['aria-checked'] = String(record.checked)
        }

        if (item.role === 'separator' || item.role?.startsWith('menuitem')) delete item['aria-selected'];

        return item
    }

    /**
     * Override this method for custom renderers
     * @param {Object} record
     * @param {Number} index
     * @returns {Object|Object[]|String} Either a config object to assign to the item, a vdom cn array or a html string
     */
    createItemContent(record, index) {
        let me        = this,
            {iconCls} = record,
            id        = me.store.getKey(record),
            vdomCn;

        // A separator is a rule, not a command: no text slot, no icon slot, no submenu arrow. It
        // renders as its own empty box, which is what lets the stylesheet give it margin — a border
        // on the preceding item cannot be spaced without moving that whole row.
        if (record.separator) {
            return []
        }

        vdomCn = [{tag: 'span', cls: ['neo-content'], text: record[me.displayField]}];

        if (iconCls && iconCls !== '') {
            vdomCn.unshift({tag: 'i', cls: ['neo-menu-icon', 'neo-icon', iconCls], id: me.getIconId(id)})
        }

        if (me.hasChildren(record)) {
            vdomCn.push({tag: 'i', cls: ['neo-arrow-icon', 'neo-icon', 'fas fa-chevron-right'], id: me.getArrowIconId(id)})
        } else if (me.isCheckableCommand(record)) {
            vdomCn.push({tag: 'span', cls: ['neo-menu-check'], 'aria-hidden': true, text: record.checked ? '✓' : ''})
        }

        return vdomCn
    }

    /**
     * @summary Releases outside listeners, tree-source subscriptions, and cached submenus before destroying the list.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.syncOutsidePointerListener(false);
        me.releaseSource();
        // The submenus of the classic nested-items API; a tree source's went with it
        me.destroySubMenus();

        super.destroy(...args)
    }

    /**
     * Hides the open submenu and destroys every cached one, so the next `showSubMenu()` builds from the current records
     * @protected
     */
    destroySubMenus() {
        let me = this;

        me.hideSubMenu(false);
        Object.values(me.subMenuMap || {}).forEach(menu => menu.destroy());
        me.subMenuMap = null
    }

    /**
     * @param {Number|String} recordId
     * @returns {String}
     */
    getArrowIconId(recordId) {
        return `${this.id}__arrow_icon__${recordId}`
    }

    /**
     * @summary The tree store somebody gave, rather than the flat store a level renders from it.
     * Omits the default flat store when its state matches the `items` that `afterSetItems()` loaded into it.
     * @param {Neo.menu.Store|Neo.data.TreeStore} value
     * @returns {Neo.menu.Store|Neo.data.TreeStore|undefined}
     * @protected
     */
    getAuthoredStore(value) {
        let me = this;

        if (me.sourceStore) {
            return me.sourceStore
        }

        if (me.items && value && Blueprint.getChanges(value, {className: Store.config.className, data: me.items}).length === 0) {
            return undefined
        }

        return value
    }

    /**
     * @param {Number|String} recordId
     * @returns {String}
     */
    getIconId(recordId) {
        return `${this.id}__icon__${recordId}`
    }

    /**
     * recordIds can be Numbers, so we do need a prefix
     * @param {Number|String} recordId
     * @returns {String}
     */
    getMenuMapId(recordId) {
        return `menu__${recordId}`
    }

    /**
     * @summary Returns the top level of this cascade.
     * @returns {Neo.menu.List}
     */
    getRootMenu() {
        let menu = this;

        while (menu.parentMenu) {
            menu = menu.parentMenu
        }

        return menu
    }

    /**
     * @summary Returns the submenu a record opened, if one was created.
     *
     * Resolves through the record's store key, which is what `showSubMenu()` caches under. A rendered item id
     * carries the internalId instead (`list.Base#useInternalId`), so a lookup built from a node id never hits.
     * @param {Object} record
     * @returns {Neo.menu.List|undefined}
     * @protected
     */
    getSubMenu(record) {
        let me = this;

        return me.subMenuMap?.[me.getMenuMapId(me.store.getKey(record))]
    }

    /**
     * Returns the data-related configs for a child level, for whichever store shape drives this menu.
     *
     * Tree-driven levels share the one `sourceStore` and identify their slice by `parentRecordId`;
     * classic levels keep handing down the nested `items` array. Kept as its own method so both shapes
     * stay side by side and visible, instead of hiding a branch inside `showSubMenu()`'s config literal.
     * @param {Object} record The item that opened the submenu
     * @returns {Object}
     * @protected
     */
    getSubMenuData(record) {
        let me = this;

        if (me.sourceStore) {
            return {
                parentRecordId: me.store.getKey(record),
                store         : me.sourceStore
            }
        }

        return {items: record.items}
    }

    /**
     * Checks if a record has items
     * @param {Object} record
     * @returns {Boolean}
     */
    hasChildren(record) {
        // TreeModel declares isLeaf: true by default, so a branch node opts in explicitly. Testing the
        // declared flag rather than childCount keeps async subtree loading intact: a branch whose
        // children have not arrived yet must still render its arrow and open.
        if (this.sourceStore) {
            return record.isLeaf === false
        }

        return Array.isArray(record.items) && record.items.length > 0
    }

    /**
     * Hides the open submenu once its item has left this tree-driven level, so no floating level outlives the
     * item that opened it. Focus inside that submenu has no item left to return to.
     * @protected
     */
    hideOrphanedSubMenu() {
        let me              = this,
            {activeSubMenu} = me;

        if (activeSubMenu && !me.store.get(activeSubMenu.parentRecordId)) {
            me.hideSubMenu(false)
        }
    }

    /**
     * @summary Hides the submenu showing for one of this menu's items, with every level below it.
     *
     * Focus inside that branch moves to the item that opened it first, while the branch is still mounted, so it
     * travels between two items of the cascade and never leaves it. Focus on a node that unmounts drops to the
     * document body, where no key reaches the menu. A level that is closing itself passes false: focus then belongs
     * to the level that stays, or to the root's return.
     * @param {Boolean} [focus=true]
     */
    hideSubMenu(focus=true) {
        let me              = this,
            {activeSubMenu} = me,
            // showSubMenu() aligns a submenu to the item that opened it, so its target is that item's node id
            target          = activeSubMenu?.align?.target;

        if (activeSubMenu) {
            focus && Neo.isString(target) && activeSubMenu.containsFocus && me.focus(target);
            activeSubMenu.unmount();
            me.activeSubMenu = null
        }
    }

    /**
     * @summary A boolean on a command leaf is its checked state. Explicit list checkboxes retain their selection model.
     * @param {Object} record
     * @returns {Boolean}
     */
    isCheckableCommand(record) {
        let me = this;

        return me.role === 'menu' && !me.useCheckBoxes && typeof record.checked === 'boolean' && !record.separator && !me.hasChildren(record)
    }

    /**
     * @summary Tests whether a serialized DOM path belongs to this menu tree or its exact trigger.
     * @param {Object[]} [path]
     * @returns {Boolean}
     * @protected
     */
    isInteractionPath(path=[]) {
        let ids   = new Set(path.map(item => item.id).filter(Boolean)),
            root  = this.getRootMenu(),
            menus = [root],
            menu;

        while ((menu = menus.pop())) {
            if (ids.has(menu.id)) {
                return true
            }

            Object.values(menu.subMenuMap || {}).forEach(submenu => {
                submenu?.mounted && menus.push(submenu)
            })
        }

        return Neo.isString(root.align?.target) && ids.has(root.align.target)
    }

    /**
     * @summary Hides this submenu and puts focus back on the item that opened it, through the parent's
     * `hideSubMenu()`. A root menu has nothing to leave.
     */
    leaveSubMenu() {
        this.parentMenu?.hideSubMenu()
    }

    /**
     * Dismisses a floating root from pointer input outside the complete menu interaction island.
     * @param {Object}   data
     * @param {Object[]} [data.path]
     * @protected
     */
    onAppMouseDown(data) {
        let me = this;

        if (me.isRoot && me.floating && !me.isInteractionPath(data.path)) {
            me.unmount()
        }
    }

    /**
     * @summary Binds the tree source once construction completes.
     */
    onConstructed() {
        super.onConstructed();
        this.bindSource()
    }

    /**
     * @param {Object} data
     * @param {Object[]} data.path
     */
    onFocusEnter(data) {
        super.onFocusEnter(data);
        this.menuFocus = true
    }

    /**
     * @param {Object} data
     * @param {Object[]} data.oldPath
     */
    onFocusLeave(data) {
        super.onFocusLeave(data);

        let me = this;

        // Only the root's leave ends the cascade's focus: to nowhere, away from its own tree (a leave reports where focus
        // was), or to a node outside the menu and its trigger (a move reports where it went)
        if (me.isRoot && (!data.relatedTarget || data.oldPath?.some(item => item.id === me.id) || !me.isInteractionPath(data.oldPath))) {
            me.menuFocus = false
        }
    }

    /**
     * @summary Keyboard navigation between this menu's items rests on the item focus landed on.
     *
     * `manager.Focus` fires this on the closest component the two paths share. A submenu is owned by the level that
     * opened it, so a move into the submenu, and Left's move back out, arrive here as well as a move between this
     * level's items. Only the last is a rest: arrowing between siblings previews the new item's submenu and drops
     * the one the old item was showing, while a rest on the item Left returned to would reopen what Left closed.
     * @param {Object} data
     * @param {Object[]} data.path Dom node infos of the focused element upwards
     * @param {Object[]} data.oldPath
     * @protected
     */
    onFocusMove({oldPath, path}) {
        let me      = this,
            itemIdx = me.getInteractiveItemIndex(path),
            inLevel = nodes => nodes.some(node => node.id === me.id);

        inLevel(path) && inLevel(oldPath) && Neo.isNumber(itemIdx) && me.startRest(path[itemIdx].id)
    }

    /**
     * @param {Object} node
     * @param {Object} data
     */
    onItemClick(node, data) {
        if (node.cls?.some(cls => this.nonInteractiveItemCls.includes(cls))) return;

        super.onItemClick(node, data);

        this.onKeyDownEnter(node.id)
    }

    /**
     * Starts a pointer rest on the item just entered, when the root menu shows submenus on hover.
     * @param {Object} data
     * @param {String} data.currentTarget The entered item's node id
     * @protected
     */
    onItemMouseEnter({currentTarget}) {
        this.startRest(currentTarget)
    }

    /**
     * @summary Previews the submenu of the item a pointer or focus rest landed on, or hides the showing one for a leaf.
     *
     * A preview neither selects nor moves focus. The rest resumes on a timer, so liveness is checked where it
     * resumes: `hide()` can unmount through `removeDom` without `unmount()` cancelling the rest, and a destroyed
     * menu still reads as mounted.
     * @param {String} nodeId
     * @protected
     */
    onItemRest(nodeId) {
        let me     = this,
            record = !me.isDestroyed && me.mounted && me.store.get(me.getItemRecordId(nodeId));

        if (record) {
            me.hasChildren(record) ? me.showSubMenu(nodeId, record, false) : me.hideSubMenu()
        }
    }

    /**
     * @param {String} nodeId
     */
    onKeyDownEnter(nodeId) {
        if (nodeId) {
            let me     = this,
                record = me.store.get(me.getItemRecordId(nodeId)),
                checkable, hasChildren;

            if (!record || record.separator || record[me.disabledField]) return;

            hasChildren = me.hasChildren(record);
            checkable   = me.isCheckableCommand(record);

            if (checkable) record.checked = !record.checked;

            me.callback(record.handler, me, [record]);

            record.route && Neo.Main.setRoute({
                appName: me.appName,
                value  : record.route
            });

            // hasChildren() is the single branch predicate: it is store-shape aware, and it does not
            // treat an empty `items: []` array as a parent the way a raw truthiness test would.
            if (me.hideOnLeafItemClick && !hasChildren && !checkable) {
                // The root closes the cascade and this level with it. An embedded root only collapses its submenus,
                // so its own leaf still unmounts it here
                me.getRootMenu().menuFocus = false;
                me.mounted && me.unmount()
            }

            // Only a submenu this item already showed toggles. The first show belongs to the selection the same
            // click makes, and that listener runs after this one. While hover shows submenus, a click on the
            // parent enters its submenu instead: a tap reaches it as mouseenter plus click.
            if (hasChildren && me.getSubMenu(record)) {
                if (me.getRootMenu().showSubMenuOnHover) {
                    me.showSubMenu(nodeId, record)
                } else {
                    me.toggleSubMenu(nodeId, record)
                }
            }
        }
    }

    /**
     * Escape leaves a submenu for the item that opened it, and dismisses a floating root.
     * @param {Object} data
     */
    onKeyDownEscape(data) {
        let me = this;

        if (me.parentMenu) {
            me.leaveSubMenu()
        } else {
            me.floating && me.unmount()
        }
    }

    /**
     * @param {String[]} items
     */
    onSelect(items) {
        let me     = this,
            nodeId = items[0],
            record;

        // `selection.Model` also hands a selection to the view's parent component, and a submenu's parent is this level
        if (me.getVdomChild(nodeId)) {
            record = me.store.get(me.getItemRecordId(nodeId));
            me.hasChildren(record) ? me.showSubMenu(nodeId, record) : me.hideSubMenu()
        }
    }

    /**
     * Re-derives this level after the tree store's filters change.
     *
     * A filter changes which nodes the store keeps without adding or removing any, so, as with a sort, there
     * is nothing to splice.
     * @protected
     */
    onSourceStoreFilter() {
        this.syncLevelRecords();
        this.hideOrphanedSubMenu()
    }

    /**
     * Splices this level for a tree mutation, rather than re-deriving it.
     *
     * Records contributed to a group after mount therefore appear without rebuilding the cascade, and
     * order follows the Structural Layer — so a sort applied to the tree store reaches every level.
     * Additions the tree store's filters hide stay out.
     *
     * A level renders structure, not expansion: a collapse projects rows out that `TreeStore#get()` still
     * resolves, so only a node the tree no longer holds leaves the level, and an expansion re-adds none it lists.
     * @param {Object} data
     * @param {Object[]} data.addedItems
     * @param {Object[]} data.removedItems
     * @protected
     */
    onSourceStoreMutate(data) {
        let me                   = this,
            {sourceStore, store} = me,
            removed              = (data.removedItems || [])
                .filter(record => me.belongsToLevel(record) && !sourceStore.get(sourceStore.getKey(record))),
            added                = (data.addedItems || [])
                .filter(record => me.belongsToLevel(record) && sourceStore.isKept(record) && !store.get(sourceStore.getKey(record)))
                // Resolve every addition through the source before inserting it. The mutate payload can
                // carry raw data, and letting the level store hydrate that would mint a SECOND record
                // instance for the same key. Levels resolve a later recordChange by identity, so a clone
                // is not merely wasteful — the row silently stops updating for the rest of its life.
                .map(record => sourceStore.get(sourceStore.getKey(record)) || record);

        // Splicing the level store is enough to repaint it: the collection turns a mutation into a
        // `load` (via onCollectionMutate), which list.Base already re-renders on. Calling createItems()
        // here as well rendered the level twice per contribution.
        removed.length && store.remove(removed);
        added.length   && store.add(added);

        me.hideOrphanedSubMenu()
    }

    /**
     * Repaints the single row a changed record occupies, if this level renders it.
     *
     * A level shares record INSTANCES with the tree store, so the data is already current — only the
     * rendering needs to catch up. `data.index` from the source is the tree's projection index and is
     * meaningless here, so the row is resolved against this level's own store.
     * @param {Object} data
     * @param {Object} data.record
     * @protected
     */
    onSourceStoreRecordChange(data) {
        let me    = this,
            index = me.store.indexOf(data.record);

        index > -1 && me.onStoreRecordChange({...data, index})
    }

    /**
     * Re-derives this level after the tree store sorts.
     *
     * A sort reorders the Structural Layer wholesale, so sibling order is controlled at the tree and
     * every level follows it. Re-deriving is correct here precisely because nothing is spliceable —
     * unlike a mutation, a sort has no added or removed set.
     * @protected
     */
    onSourceStoreSort() {
        // syncLevelRecords() clears and refills the level store, and that mutation repaints it through
        // the same load path a contribution uses. No explicit re-render here either.
        this.syncLevelRecords()
    }

    /**
     * @summary Refreshes a cached submenu instance before reopening it.
     *
     * Called by {@link #showSubMenu} only when reusing an already-cached submenu from `subMenuMap`
     * (initial creation receives its data from {@link #getSubMenuData}). Subclasses whose record `items`
     * can change while a submenu is closed override this hook to sync the cached submenu before mount.
     * @param {Neo.menu.List} subMenu Cached submenu instance being reopened
     * @param {Object}        record  Parent menu item record
     * @protected
     */
    refreshSubMenu(subMenu, record) {}

    /**
     * Retires what a tree source drove: the submenus derived from it and this level's listeners. A source this
     * menu built goes with them; one handed in stays its owner's.
     * @protected
     */
    releaseSource() {
        let me            = this,
            {sourceStore} = me;

        if (sourceStore) {
            sourceStore.un({
                filter      : me.onSourceStoreFilter,
                mutate      : me.onSourceStoreMutate,
                recordChange: me.onSourceStoreRecordChange,
                sort        : me.onSourceStoreSort,
                scope       : me
            });

            me.destroySubMenus();

            me.#ownsSourceStore && sourceStore.destroy();

            me.sourceStore      = null;
            me.#ownsSourceStore = false
        }
    }

    /**
     * Marks whether the submenu of an item is showing.
     * @param {String}  nodeId
     * @param {Boolean} expanded
     * @protected
     */
    setItemExpanded(nodeId, expanded) {
        let me   = this,
            item = me.getVdomChild(nodeId);

        if (item) {
            item['aria-expanded'] = expanded;
            me.update()
        }
    }

    /**
     * @param {String}  nodeId
     * @param {Object}  record
     * @param {Boolean} [focus=true] False previews: the submenu shows without taking focus
     */
    showSubMenu(nodeId, record, focus=true) {
        let me           = this,
            {store}      = me,
            recordId     = store.getKey(record),
            subMenuMap   = me.subMenuMap || (me.subMenuMap = {}),
            subMenuMapId = me.getMenuMapId(recordId),
            cached       = subMenuMap[subMenuMapId],
            subMenu      = cached || (subMenuMap[subMenuMapId] = Neo.create({
                module: List,
                align : {
                    target      : nodeId,
                    edgeAlign   : 'l0-r0',
                    axisLock    : true,
                    targetMargin: me.subMenuGap
                },
                // Inherited deliberately: the entrance exists to make a CASCADE legible, so a submenu
                // that did not animate while its root did would invert the effect it is there for.
                animateSpawn: me.animateSpawn,
                appName     : me.appName,
                displayField: me.displayField,
                floating    : true,
                ...me.getSubMenuData(record),
                isRoot         : false,
                parentComponent: me,
                // Floating roots keep submenus in their own portal; inline roots escape their host container to body
                parentId   : me.floating ? me.parentId : 'document.body',
                parentIndex: store.indexOf(record),
                parentMenu : me,
                theme      : me.theme,
                windowId   : me.windowId,
                zIndex     : Neo.isNumber(me.zIndex) ? me.zIndex + 1 : null
            }));

        // Every way into a submenu comes through here, so this ends a pending rest: a focus rest has no leave event,
        // and would otherwise reopen what Right and Left closed, or take over the submenu Right just entered
        me.cancelRest();

        // At most one submenu per level: a sibling's left mounted would have nothing tracking it
        if (me.activeSubMenu !== subMenu) {
            cached && me.refreshSubMenu(subMenu, record);
            me.hideSubMenu();
            me.activeSubMenu     = subMenu;
            subMenu.focusOnMount = focus;
            subMenu.initVnode(true)
        } else if (focus) {
            // Entering a preview: a mount still in flight takes focus when it lands
            subMenu.focusOnMount = true;
            subMenu.mounted && subMenu.focus({children: true})
        }
    }

    /**
     * @summary Starts a rest on one of this menu's items: the pointer entered it, or the keyboard moved onto it.
     *
     * One timer for both, so the last rest wins whichever input started it, and either cancels the other's
     * pending one. The configs are read from the root menu, so a whole cascade follows one switch.
     * @param {String} nodeId
     * @protected
     */
    startRest(nodeId) {
        let me                                      = this,
            {showSubMenuOnHover, subMenuHoverDelay} = me.getRootMenu();

        me.cancelRest();

        if (showSubMenuOnHover) {
            if (subMenuHoverDelay > 0) {
                me.restTimeoutId = setTimeout(() => {
                    me.restTimeoutId = null;
                    me.onItemRest(nodeId)
                }, subMenuHoverDelay)
            } else {
                me.onItemRest(nodeId)
            }
        }
    }

    /**
     * Fills this level's flat store with exactly the records it renders: the children of `parentRecordId`
     * that the tree store's filters keep. `TreeStore#getChildren()` reads the Structural Layer and returns
     * filtered-out children too, so the level applies `TreeStore#isKept()` itself.
     *
     * A no-op for the classic nested-`items` API, where `afterSetItems()` already owns the contents.
     * Driven from `onConstructed()` rather than a config setter because the derivation needs both
     * `sourceStore` and `parentRecordId`, and config application order is not a contract worth
     * depending on.
     * @protected
     */
    syncLevelRecords() {
        let me            = this,
            {sourceStore} = me;

        if (sourceStore) {
            me.store.clear();
            me.store.add(sourceStore.getChildren(me.parentRecordId).filter(record => sourceStore.isKept(record)))
        }
    }

    /**
     * Adds or removes the outside-press listeners on the owning app main view.
     * @param {Boolean} attach
     * @protected
     */
    syncOutsidePointerListener(attach) {
        let me    = this,
            owner = me.outsidePointerListenerOwner;

        if (attach && !owner) {
            owner = me.app?.mainView;

            if (owner) {
                me.outsidePointerListener ||= {mousedown: me.onAppMouseDown, touchstart: me.onAppMouseDown, scope: me};
                owner.addDomListeners(me.outsidePointerListener);
                me.outsidePointerListenerOwner = owner
            }
        } else if (!attach && owner) {
            owner.removeDomListeners(me.outsidePointerListener);
            me.outsidePointerListenerOwner = null
        }
    }

    /**
     * @param {String} nodeId
     * @param {Object} record
     */
    toggleSubMenu(nodeId, record) {
        let me = this;

        if (!me.getSubMenu(record)?.mounted) {
            me.showSubMenu(nodeId, record)
        } else {
            me.hideSubMenu()
        }
    }

    /**
     * @summary Unmounts this level with every level below it.
     *
     * Each submenu belongs to the level that opened it, so focus moving between levels never leaves the root. A root
     * closing while its cascade holds focus therefore returns it to where it entered, through the inherited
     * `revertFocus()` that unmounting runs.
     */
    unmount() {
        let me = this;

        me.cancelRest();

        me._menuFocus = false;
        me.selectionModel?.deselectAll(true); // silent update
        me.hideSubMenu(false);

        super.unmount()
    }
}

export default Neo.setupClass(List);
