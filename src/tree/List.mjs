import Base            from '../list/Base.mjs';
import ClassSystemUtil from '../util/ClassSystem.mjs';
import Collection      from '../collection/Base.mjs';
import NeoArray        from '../util/Array.mjs';
import StringUtil      from '../util/String.mjs';
import TreeModel       from '../selection/TreeModel.mjs';
import VDomUtil        from "../util/VDom.mjs";

/**
 * @summary A hierarchical list component supporting nested folders, expansion, and sticky headers.
 *
 * This component renders hierarchical data structures (trees) using a flat store managed by a `Neo.selection.TreeModel`.
 * It provides built-in support for:
 * - **Recursive rendering:** Efficiently renders deeply nested folder structures.
 * - **Collapsible folders:** Interactive expand/collapse functionality for branch nodes.
 * - **Sticky Headers:** Folder headers use CSS `position: sticky` to remain visible while scrolling through their content.
 * - **Stuck State Detection:** When `saveScrollPosition` is enabled, the component tracks the sticky state via JS and applies
 *   a `.neo-stuck` class to headers that are currently pinned. This is useful for visual customization, such as applying
 *   backgrounds to transparent items.
 * - **Drag and Drop:** Supports reordering via `dragResortable` or moving items between lists via `draggable`.
 * - **Filtering:** Deep-filtering that preserves folder structures for matched leaf nodes.
 * - **Type-ahead:** Optional literal-prefix navigation through visible records, disabled by default.
 *
 * Keywords: `Hierarchical Data`, `Tree View`, `Recursive List`, `Sticky Headers`, `Folder View`, `Type-ahead`
 *
 * @class Neo.tree.List
 * @extends Neo.list.Base
 * @see Neo.selection.TreeModel
 */
class Tree extends Base {
    static config = {
        /**
         * @member {String} className='Neo.tree.List'
         * @protected
         */
        className: 'Neo.tree.List',
        /**
         * @member {String} ntype='treelist'
         * @protected
         */
        ntype: 'treelist',
        /**
         * @member {String[]} baseCls=['neo-tree-list']
         */
        baseCls: ['neo-tree-list'],
        /**
         * True clears the selection and keeps items from getting selected, while a click still toggles a folder
         * @member {Boolean} disableSelection=false
         * @reactive
         */
        disableSelection: false,
        /**
         * @member {Boolean} dragResortable_=false
         * @reactive
         */
        dragResortable_: false,
        /**
         * @member {Neo.draggable.tree.DragZone|null} dragZone=null
         */
        dragZone: null,
        /**
         * @member {String} folderCls='neo-list-folder'
         */
        folderCls: 'neo-list-folder',
        /**
         * @member {Boolean} showCollapseExpandAllIcons=true
         */
        showCollapseExpandAllIcons: true,
        /**
         * @member {Neo.draggable.tree.SortZone|null} sortZone=null
         */
        sortZone: null,
        /**
         * @member {Object} dragZoneConfig=null
         */
        sortZoneConfig: null,
        /**
         * True enables literal prefix navigation through visible, navigable records. Disabled by default, so
         * existing trees keep their current keyboard behavior unless an app explicitly opts in.
         * @member {Boolean} typeAhead_=false
         * @reactive
         */
        typeAhead_: false,
        /**
         * Milliseconds of inactivity before the literal type-ahead prefix resets.
         * @member {Number} typeAheadTimeout=500
         */
        typeAheadTimeout: 500,
        /**
         * @member {String[]} wrapperCls=[]
         * @reactive
         */
        wrapperCls: [],
        /**
         * Set this config to true to monitor the scroll position of the list.
         * This enables the `onScrollCapture` logic which calculates if sticky folder headers
         * are currently in a "stuck" state (pinned to the top), applying the `.neo-stuck` CSS class.
         * Useful for applying visual changes (e.g. background opacity) only when headers are sticking.
         * @member {Boolean} saveScrollPosition=false
         */
        saveScrollPosition: false,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {cn: [
            {tag: 'ul', cls: ['neo-list-container', 'neo-list'], role: 'tree', tabIndex: -1, cn: []}
        ]}
    }

    /**
     * @summary Lazily creates the tree's DragZone once `draggable` is enabled and syncs item drag classes on runtime toggles.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetDraggable(value, oldValue) {
        let me = this;

        if (value) {
            if (me.dragResortable) {
                console.error('tree.List can be either draggable or dragResortable, not both.', me.id)
            } else if (!me.dragZone) {
                import('../draggable/tree/DragZone.mjs').then(module => {
                    if (me.isDestroying || me.isDestroyed || !me.draggable || me.dragZone) return;

                    me.dragZone = Neo.create({
                        module  : module.default,
                        appName : me.appName,
                        owner   : me,
                        windowId: me.windowId,
                        ...me.dragZoneConfig
                    })
                })
            } else {
                me.dragZone.adjustListItemCls(true)
            }
        } else if (me.dragZone) {
            me.dragZone.adjustListItemCls(false)
        }
    }

    /**
     * @summary Lazily creates the tree's SortZone once `dragResortable` is enabled and syncs item drag classes on runtime toggles.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetDragResortable(value, oldValue) {
        let me = this;

        if (value) {
            if (me.draggable) {
                console.error('tree.List can be either draggable or dragResortable, not both.', me.id)
            } else if (!me.sortZone) {
                import('../draggable/tree/SortZone.mjs').then(module => {
                    if (me.isDestroying || me.isDestroyed || !me.dragResortable || me.sortZone) return;

                    me.sortZone = Neo.create({
                        module             : module.default,
                        appName            : me.appName,
                        boundaryContainerId: me.id,
                        owner              : me,
                        windowId           : me.windowId,
                        ...me.sortZoneConfig
                    })
                })
            } else {
                me.sortZone.adjustListItemCls(true)
            }
        } else if (me.sortZone) {
            me.sortZone.adjustListItemCls(false)
        }
    }

    /**
     * @summary Triggered after the typeAhead config got changed; the selection model owns listeners and prefix state.
     * @param {Boolean} value
     * @protected
     */
    afterSetTypeAhead(value) {
        this.selectionModel?.onTypeAheadChange?.(value)
    }

    /**
     * Triggered before the selectionModel config gets changed.
     * @param {Neo.selection.Model} value
     * @param {Neo.selection.Model} oldValue
     * @returns {Neo.selection.Model}
     * @protected
     */
    beforeSetSelectionModel(value, oldValue) {
        oldValue?.destroy();

        return ClassSystemUtil.beforeSetInstance(value, TreeModel)
    }

    /**
     * Triggered before the store config gets changed.
     * @param {Object|Neo.data.Store} value
     * @param {Object|Neo.data.Store} oldValue
     * @returns {Neo.data.Store}
     * @protected
     */
    beforeSetStore(value, oldValue) {
        if (!value) {
            value = {module: Collection, keyProperty: 'id'}
        }

        return super.beforeSetStore(value, oldValue)
    }


    /**
     * @summary Collapses all folders, skipping records without a rendered item.
     * @param {Boolean} [silent]=false Set silent to true to prevent a vnode update
     */
    collapseAll(silent=false) {
        let me       = this,
            hasMatch = false,
            node;

        me.store.forEach(item => {
            if (!item.isLeaf) {
                node = me.getVdomChild(me.getItemId(me.getRecordId(item)), me.vdom);

                if (node && me.#setFolderOpen(node, false, item)) {
                    hasMatch = true
                }
            }
        });

        if (hasMatch && !silent) {
            me.update()
        }
    }

    /**
     * Creates the VDOM object for a single tree item (leaf or folder).
     *
     * This method is the core VDOM factory for the tree. It constructs the `li` element
     * representing a record. Key responsibilities:
     * 1.  **Class Assignment:** Applies `itemCls`, `folderCls`, and `iconCls` based on record state.
     * 2.  **Hierarchy visualization:** Calculates `zIndex` and `padding` based on depth (`level`).
     * 3.  **Sticky Positioning:** Sets `position: sticky` and calculates `top` offsets for folder nodes
     *     to ensure they stack correctly while scrolling.
     * 4.  **Content:** Creates the label and icon structure.
     * 5.  **Selection:** An item the selection model holds renders as selected, so a render keeps the selection.
     *
     * @param {Object} record The data record from the store
     * @returns {Object} The VDOM object for the list item
     */
    createItem(record) {
        let me                   = this,
            {folderCls, itemCls} = me,
            cls                  = [itemCls],
            contentCls           = [itemCls + '-content'],
            keyProperty          = me.getKeyProperty(),
            {selectionModel}     = me,
            zone                 = me.dragZone || me.sortZone,
            itemVdom;

        if (record.iconCls) {
            if (Array.isArray(record.iconCls)) {
                contentCls.push(...record.iconCls)
            } else {
                contentCls.push(record.iconCls)
            }
        }

        if (record.isLeaf) {
            cls.push(itemCls + (record.singleton ? '-leaf-singleton' : '-leaf'))
        } else {
            cls.push(folderCls);

            if (!record.collapsed) {
                cls.push('neo-folder-open')
            }
        }

        // The zone marks the items that exist when it is created; an item rendered later marks itself
        if (zone?.isDragEnabled() && zone.isItemDraggable(record)) {
            cls.push('neo-draggable')
        }

        itemVdom = {
            tag         : 'li',
            cls,
            id          : me.getItemId(record[keyProperty]),
            level       : record.level,
            role        : 'treeitem',
            'aria-level': record.level + 1,
            cn          : [{
                tag  : 'span',
                cls  : contentCls,
                html : record[me.displayField],
                style: {pointerEvents: 'none'}
            }],
            style: {
                '--neo-tree-list-level': record.level,
                display                : record.hidden ? 'none' : 'flex',
                padding                : '10px',
                position               : (record.isLeaf || record.collapsed) ? null : 'sticky',
                top                    : (record.isLeaf || record.collapsed) ? null : (record.level * 38) + 'px',
                zIndex                 : record.isLeaf ? 1 : (10000 + record.level)
            }
        };

        // WAI-ARIA Tree View: only a parent node carries aria-expanded, a leaf leaves it out
        if (!record.isLeaf) {
            itemVdom['aria-expanded'] = !record.collapsed
        }

        if (me.itemsFocusable) {
            itemVdom.tabIndex = -1
        }

        // The model owns what "selected" looks like, as in `Neo.list.Base#createItem`
        if (!me.disableSelection && selectionModel?.isSelected(itemVdom.id)) {
            selectionModel.annotateItem(itemVdom)
        }

        return itemVdom
    }

    /**
     * @summary Recursively generates the VDOM tree structure starting from a given parent.
     *
     * This method implements the recursive logic required to turn a flat store into a
     * hierarchical DOM structure.
     * - It finds all direct children of the `parentId`.
     * - It creates a `ul` container for them.
     * - For each child, it calls `createItem` to generate the node.
     * - It recursively calls itself (`createItemLevel`) for each child to build the next level.
     *
     * This approach ensures that the visual hierarchy matches the data relationship,
     * supporting arbitrary depth.
     *
     * @param {String} [parentId] The parent node id (null for root level)
     * @param {Object} [vdomRoot] The vdom template root for the current sub tree
     * @param {Number} level The current hierarchy level (depth)
     * @param {Boolean} hidden=false Whether this branch is currently hidden (collapsed parent)
     * @returns {Object} vdomRoot
     * @protected
     */
    createItemLevel(parentId, vdomRoot, level, hidden=false) {
        let me    = this,
            items = me.store.find('parentId', parentId),
            tmpRoot;

        if (items.length > 0) {
            if (!vdomRoot.cn) {
                vdomRoot.cn = []
            }

            if (parentId !== null) {
                vdomRoot.cn.push({
                    tag      : 'ul',
                    cls      : ['neo-list'],
                    cn       : [],
                    removeDom: hidden,
                    role     : 'group',
                    style    : {
                        paddingLeft: '15px'
                    }
                });

                tmpRoot = vdomRoot.cn[vdomRoot.cn.length - 1]
            } else {
                tmpRoot = vdomRoot
            }

            items.forEach(record => {
                record.level = level;

                tmpRoot.cn.push(me.createItem(record));

                me.createItemLevel(me.getRecordId(record), tmpRoot, level + 1, record.hidden || hidden || record.collapsed)
            })
        }

        return vdomRoot
    }

    /**
     * The main entry point for rendering the tree's content.
     *
     * This method clears the current list content and initiates the recursive rendering process
     * by calling `createItemLevel` starting from the root (null parent).
     * It is typically called when the store is loaded or when a full refresh is needed.
     *
     * @protected
     */
    createItems() {
        let me        = this,
            itemsRoot = me.getListItemsRoot();

        itemsRoot.cn = [];

        me.createItemLevel(null, itemsRoot, 0);
        me.update()
    }

    /**
     * @summary Destroys the tree's sort zone before delegating list and component teardown.
     * @param {...*} args
     */
    destroy(...args) {
        this.sortZone?.destroy();
        super.destroy(...args)
    }

    /**
     * @summary Expands all folders, skipping records without a rendered item.
     * @param {Boolean} silent=false Set silent to true to prevent a vnode update
     */
    expandAll(silent=false) {
        let me       = this,
            hasMatch = false,
            node;

        me.store.forEach(item => {
            if (!item.isLeaf) {
                node = me.getVdomChild(me.getItemId(me.getRecordId(item)), me.vdom);

                if (node && me.#setFolderOpen(node, true, item)) {
                    hasMatch = true
                }
            }
        });

        if (hasMatch && !silent) {
            me.update()
        }
    }

    /**
     * Expands all parent nodes of a given item and scrolls it into view once mounted.
     * @param {String|Number} itemId
     * @returns {Promise<void>}
     */
    async expandAndScrollToItem(itemId) {
        let me = this;

        me.expandParents(itemId);

        let
            id   = me.getItemId(itemId),
            rect = await me.waitForDomRect({id, attempts: 20, delay: 50});

        if (rect) {
            me.scrollToItem(itemId)
        }
    }

    /**
     * Expands all parent folders of a given item
     * @param {String|Number} itemId
     */
    expandParents(itemId) {
        let me       = this,
            item     = me.store.get(itemId),
            hasMatch = false,
            node, parentId;

        if (item) {
            parentId = item.parentId;

            while (parentId) {
                node = me.getVdomChild(me.getItemId(parentId));
                item = me.store.get(parentId);

                if (node && me.#setFolderOpen(node, true, item)) {
                    hasMatch = true
                }

                parentId = item ? item.parentId : null
            }
        }

        if (hasMatch) {
            me.update()
        }
    }

    /**
     * Hides Tree nodes which do not match the filter
     * @summary Filters tree items per node, hiding unmatched siblings/folders and collapsing child folders inside matched folders unless they contain a match.
     * @param {String} property The store field to filter by
     * @param {String} value The filter value
     * @param {Number|String|null} parentId The root id for the current filter call
     * @param {Boolean} [parentMatch]=false In case a parent folder matches the filter, show its child items
     * @returns {Boolean} true when no item on this level matches or contains a match
     */
    filter(property, value, parentId, parentMatch = false) {
        let me         = this,
            isFiltered = true,
            hasValue   = Boolean(value),
            valueRegEx = hasValue ? new RegExp(StringUtil.escapeRegExp(String(value)), 'gi') : null,
            childReturnValue, directMatch, html, itemFiltered, node, recordId;

        me.store.forEach(item => {
            if (item.parentId === parentId) {
                directMatch = false;
                recordId    = me.getRecordId(item);
                node        = me.getVdomChild(me.getItemId(recordId), me.vdom);
                html        = item[property];

                if (hasValue) {
                    html = html.replace(valueRegEx, match => {
                        directMatch = true;
                        return `<span class="neo-highlight-search">${match}</span>`
                    })
                }

                if (node) {
                    node.cn[0].html = html
                }

                if (item.isLeaf) {
                    childReturnValue = true
                } else {
                    childReturnValue = me.filter(property, value, recordId, directMatch || parentMatch);

                    node && me.#setFolderOpen(node, !hasValue || directMatch || !childReturnValue, item)
                }

                itemFiltered = hasValue && !(directMatch || parentMatch || !childReturnValue);

                if (!hasValue || directMatch || !childReturnValue) {
                    isFiltered = false
                }

                if (node) {
                    node.style.display = itemFiltered ? 'none' : 'flex'
                }
            }
        });

        if (parentId === null) {
            me.update()
        }

        return isFiltered
    }

    /**
     * Updates a folder VDOM node's open state, `aria-expanded`, sticky positioning, and child list visibility, and
     * writes the state to the folder's record as `collapsed`, so a render from the store keeps it.
     * @param {Object} node
     * @param {Boolean} isOpen
     * @param {Object|null} record The folder's record
     * @returns {Boolean} true if the folder open state changed
     */
    #setFolderOpen(node, isOpen, record) {
        let me      = this,
            wasOpen = node.cls.includes('neo-folder-open'),
            index, nextSibling, parentNode;

        if (wasOpen === isOpen) {
            return false
        }

        NeoArray[isOpen ? 'add' : 'remove'](node.cls, 'neo-folder-open');
        node['aria-expanded'] = isOpen;

        ({parentNode, index} = VDomUtil.find(me.vdom, node.id));
        nextSibling          = parentNode.cn[index + 1];

        node.style.position = isOpen ? 'sticky' : null;
        node.style.top      = isOpen ? (node.level * 38) + 'px' : null;

        if (nextSibling?.tag === 'ul') {
            nextSibling.removeDom = !isOpen
        }

        if (record?.isRecord) {
            record.setSilent({collapsed: !isOpen})
        } else if (record) {
            record.collapsed = !isOpen
        }

        return true
    }

    /**
     * Scrolls a list item into the visible area
     * @param {String|Number} itemId
     */
    scrollToItem(itemId) {
        let me = this;

        Neo.main.DomAccess.scrollIntoView({
            id      : me.getItemId(itemId),
            inline  : 'start',
            windowId: me.windowId
        })
    }

    /**
     * @returns {Object}
     */
    getListItemsRoot() {
        let me = this,
            cn = me.vdom.cn;

        if (cn.length >= 3 && cn[0].cls?.includes('neo-treelist-collapse-all-icon')) {
            return cn[2]
        }

        return cn[0]
    }

    /**
     * @summary A tree renders each item under its record's key, so a record resolves to that item:
     * `selectionModel.select(record)` finds it. A rendered id still resolves back through `store.get()`, which
     * reads every key the Store does.
     * @param {Object} record
     * @returns {Number|String}
     */
    getRecordId(record) {
        return this.store.getKey(record)
    }

    /**
     * @param {Object} data
     */
    onClick(data) {
        if (data.target.cls.includes('neo-treelist-menu-item')) {
            this.onMenuItemClick(data.target.cls)
        } else {
            super.onClick(data)
        }
    }

    /**
     *
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        if (me.showCollapseExpandAllIcons) {
            me.vdom.cn.unshift({
                cls: ['neo-treelist-menu-item', 'neo-treelist-collapse-all-icon'],
                cn : [{
                    tag: 'span',
                    cls: ['neo-treelist-menu-item-content']
                }]
            }, {
                cls: ['neo-treelist-menu-item', 'neo-treelist-expand-all-icon'],
                cn : [{
                    tag: 'span',
                    cls: ['neo-treelist-menu-item-content']
                }]
            });

            me.update()
        }
    }

    /**
     * @param {Object} node
     * @param {Object} data
     */
    async onItemClick(node, data) {
        let me          = this,
            {items}     = me.store,
            i           = 0,
            len         = items.length,
            keyProperty = me.getKeyProperty(),
            path        = data.path.map(e => e.id),
            item, record, tmpItem, vnodeId;

        for (; i < len; i++) {
            tmpItem = items[i];
            vnodeId = me.getItemId(tmpItem[keyProperty]);

            if (path.includes(vnodeId)) {
                record = tmpItem;
                item = me.getVdomChild(vnodeId);
                break
            }
        }

        if (item) {
            if (item.cls?.includes(me.folderCls)) {
                if (await me.onFolderItemClick(record, item, data) === false) {
                    return false
                }

                item = me.getVdomChild(vnodeId);

                if (!item) {
                    return false
                }

                let isOpen = !item.cls.includes('neo-folder-open');

                me.#setFolderOpen(item, isOpen, record);
                me.update()
            } else {
                me.onLeafItemClick(record);

                /**
                 * The leafItemClick event fires when a click occurs on a list item which does not have child items.
                 * Passes the item record to the event handler.
                 * @event leafItemClick
                 * @returns {Object} record
                 */
                me.fire('leafItemClick', record)
            }

            super.onItemClick(node, data)
        }
    }

    /**
     * Placeholder method
     * @param {Object} record
     */
    onLeafItemClick(record) {

    }

    /**
     * @summary Extension hook for subclasses that need to prepare a folder before its
     * open state is toggled, e.g. by loading children on demand.
     * @param {Object} record
     * @param {Object} item
     * @param {Object} data
     * @returns {Boolean|Promise<Boolean>|void} Return false to cancel the toggle.
     */
    onFolderItemClick(record, item, data) {

    }

    /**
     * Gets triggered by clicks on the collapse or expand all icons
     * @param {Array} cls
     * @protected
     */
    onMenuItemClick(cls) {
        if (cls.includes('neo-treelist-collapse-all-icon')) {
            this.collapseAll()
        } else {
            this.expandAll()
        }
    }

    /**
     * Captures the scroll stream from the Main Thread to detect sticky states.
     *
     * When `saveScrollPosition` is true, this method calculates which folder headers are currently
     * pinned ("stuck") to the top of the viewport by comparing their computed `top` style with
     * the current `scrollTop`. It toggles the `neo-stuck` class on these items, allowing for
     * conditional styling (e.g. background opacity) only when headers are sticking.
     *
     * @param {Object} data
     * @param {Number} data.scrollTop The current scroll position
     */
    onScrollCapture(data) {
        super.onScrollCapture(data);

        let me = this;

        if (me.saveScrollPosition) {
            let scrollTop       = data.scrollTop,
                needsUpdate     = false,
                y               = 0,
                stuckCandidates = {};

            let traverse = (node) => {
                if (!node.cn) return;

                let lastFolderOpen = true;

                node.cn.forEach(child => {
                    if (child.tag === 'li') {
                        if (child.cls.includes(me.folderCls)) {
                            let topStyle = child.style.top;

                            if (topStyle) {
                                let isStuck = scrollTop > 0 && (y - scrollTop) <= parseInt(topStyle);

                                if (isStuck) {
                                    let level = child.level || 0;
                                    stuckCandidates[level] ??= [];
                                    stuckCandidates[level].push(child)
                                } else {
                                    if (child.cls.includes('neo-stuck')) {
                                        NeoArray.remove(child.cls, 'neo-stuck');
                                        needsUpdate = true
                                    }
                                }
                            }

                            lastFolderOpen = child.cls.includes('neo-folder-open')
                        } else {
                            lastFolderOpen = true
                        }

                        if (child.style?.display !== 'none' && !child.removeDom) {
                            y += 51
                        }
                    } else if (child.tag === 'ul') {
                        if (lastFolderOpen && !child.removeDom) {
                            traverse(child)
                        }
                    }
                })
            };

            if (me.vdom.cn && me.vdom.cn[0]) {
                traverse(me.vdom.cn[0])
            }

            Object.values(stuckCandidates).forEach(items => {
                let last = items[items.length - 1];

                items.forEach(item => {
                    let shouldBeStuck = (item === last),
                        hasClass      = item.cls.includes('neo-stuck');

                    if (shouldBeStuck !== hasClass) {
                        NeoArray.toggle(item.cls, 'neo-stuck', shouldBeStuck);
                        needsUpdate = true
                    }
                })
            });

            if (needsUpdate) {
                me.update()
            }
        }
    }

    /**
     * @summary Re-renders the item of a mutated record. A record without a rendered item is ignored.
     * @param {Object} data
     * @param {Object[]} data.fields Each field object contains the keys: name, oldValue, value
     * @param {Number} data.index
     * @param {Neo.data.Model} data.model
     * @param {Object} data.record
     */
    onStoreRecordChange(data) {
        let me       = this,
            {record} = data,
            found    = VDomUtil.find(me.vdom, me.getItemId(me.getRecordId(record)));

        if (found?.parentNode) {
            found.parentNode.cn[found.index] = me.createItem(record);
            me.update()
        }
    }

    /**
     * @summary Opens or closes one folder, invoking `onFolderItemClick()` when expanding so lazy-loading
     * subclasses can load children before opening or cancel expansion by returning `false`.
     *
     * Keyboard navigation in `Neo.selection.TreeModel` uses this to expand and collapse folders.
     * Remains synchronous when `onFolderItemClick()` returns `undefined` or `false`, and returns a
     * Promise resolving to the change flag when `onFolderItemClick()` returns a thenable.
     * @param {Object}  record The folder's record
     * @param {Boolean} isOpen True to expand the folder, false to collapse it
     * @returns {Boolean|Promise<Boolean>} true if the folder open state changed
     */
    toggleFolder(record, isOpen) {
        let me      = this,
            vnodeId = record && !record.isLeaf ? me.getItemId(record[me.getKeyProperty()]) : null,
            node    = vnodeId ? me.getVdomChild(vnodeId) : null,
            hookResult;

        if (!node || node.cls.includes('neo-folder-open') === Boolean(isOpen)) {
            return false
        }

        if (isOpen) {
            hookResult = me.onFolderItemClick(record, node);

            if (hookResult === false) {
                return false
            }

            if (Neo.isFunction(hookResult?.then)) {
                return hookResult.then(result => {
                    if (result === false || me.isDestroyed) {
                        return false
                    }

                    let freshNode = me.getVdomChild(vnodeId);

                    if (freshNode && me.#setFolderOpen(freshNode, true, record)) {
                        me.update();
                        return true
                    }

                    return false
                })
            }

            node = me.getVdomChild(vnodeId)
        }

        if (node && me.#setFolderOpen(node, Boolean(isOpen), record)) {
            me.update();
            return true
        }

        return false
    }
}

export default Neo.setupClass(Tree);
