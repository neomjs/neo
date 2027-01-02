import TreeModel from './TreeModel.mjs';

/**
 * @summary Selection model of {@link Neo.tree.Accordion}: Left and Right act on the focused row, not the selected
 * one, and move focus and selection together whenever they move to another row. Up and Down stay with the
 * Main-thread Navigator, which moves focus only. Right opens a closed folder (leaving selection untouched), moves
 * into the first child of an open folder, or advances to the next sibling / next ancestor sibling (firing
 * `selectPostLastItem` past the last item). Left closes an open, collapsible folder (leaving selection untouched),
 * or moves to the previous sibling first and then the parent (firing `selectPreFirstItem` before the first item).
 *
 * {@link Neo.tree.Accordion} creates it by default. `Escape` clears the selection.
 * @class Neo.selection.TreeAccordionModel
 * @extends Neo.selection.TreeModel
 */
class TreeAccordionModel extends TreeModel {
    static config = {
        /**
         * @member {String} className='Neo.selection.TreeAccordionModel'
         * @protected
         */
        className: 'Neo.selection.TreeAccordionModel',
        /**
         * @member {String} ntype='selection-treeaccordionmodel'
         * @protected
         */
        ntype: 'selection-treeaccordionmodel'
    }

    /**
     * Tries to find a child and returns it
     * @param {Object} record
     * @returns {Object|null}
     */
    checkForChild(record) {
        let {view}      = this,
            recordId    = record[view.getKeyProperty()],
            childRecord = null;

        for (let i = 0; i < view.store.count; i++) {
            let item = view.store.getAt(i);

            if (item.parentId === recordId) {
                childRecord = item;
                break
            }
        }

        return childRecord
    }

    /**
     * Return the parent record if any
     * @param {Object} record
     * @returns {Object|null}
     */
    checkForParent({parentId}) {
        return parentId != null ? this.view.store.get(parentId) : null
    }

    /**
     * Depending on {-1|1} step return
     * -1: previous record OR parent record
     *  1: next record or null
     *
     * @param {Object} record
     * @param {Number} step
     * @returns {Object|null}
     */
    checkForSibling(record, step) {
        let {view}         = this,
            {store}        = view,
            parentRecordId = record.parentId,
            recordId       = record[view.getKeyProperty()],
            hasFoundNext   = false,
            nextItemRecord = null,
            previousItemRecord;

        for (let i = 0; i < store.count; i++) {
            let item = store.getAt(i);

            if (hasFoundNext && item.parentId === parentRecordId) {
                nextItemRecord = item;
                break
            }

            if (!hasFoundNext && item.parentId === parentRecordId) {
                if (!hasFoundNext && item[view.getKeyProperty()] === recordId) {
                    if (step === -1) break;
                    hasFoundNext = true
                } else {
                    previousItemRecord = item
                }
            }
        }

        return step === 1 ? nextItemRecord : (previousItemRecord || store.get(parentRecordId))
    }

    /**
     * Find the next sibling of a parent item
     * @param {Object} record
     * @returns {Object|null}
     */
    checkNextParentSibling(record) {
        let me     = this,
            parent = record?.parentId != null ? me.view.store.get(record.parentId) : null,
            parentSibling;

        // Reached the root: there is no ancestor left which could have a next sibling
        if (!parent) {
            return null
        }

        parentSibling = me.checkForSibling(parent, 1);

        if (!parentSibling && parent.parentId != null) {
            parentSibling = me.checkNextParentSibling(parent)
        }

        return parentSibling
    }

    /**
     * @summary Keeps `ArrowDown` and `ArrowUp` with the Main-thread `Navigator` while claiming
     * `ArrowLeft` and `ArrowRight` for accordion fold and traversal logic.
     * @param {Neo.tree.List} view The registered accordion tree view
     * @returns {String[]}
     */
    getWorkerKeys(view) {
        return ['ArrowLeft', 'ArrowRight']
    }

    /**
     * @summary ArrowDown stays with the Navigator, which moves the focus. `Neo.selection.TreeModel` moves the selection
     * on ArrowDown, the accordion keeps its own navigation on ArrowLeft and ArrowRight.
     * @param {Object} data
     */
    onKeyDownDown(data) {}

    /**
     * @summary Enter belongs to the Navigator, as in `Neo.selection.TreeModel`: it clicks the focused item, which opens
     * or closes a folder and selects a leaf. Acting on the selection here as well moved it one item past the focused one.
     * @param {Object} data
     */
    onKeyDownEnter(data) {}

    /**
     * Called by keys (List.mjs:register)
     * Deselect all and fire event selectPostLastItem
     * @param {Object} data
     */
    onKeyDownEscape(data) {
        this.deselectAll()
    }

    /**
     * @summary Closes the focused open, collapsible folder (leaving selection untouched), or moves to the previous
     * sibling first and then the parent, firing `selectPreFirstItem` before the first item. Moving to another row
     * moves focus and selection together.
     * @param {Object} data
     */
    onKeyDownLeft(data) {
        let me     = this,
            {view} = me,
            record = me.getNavigationRecord(data),
            itemId;

        if (!record) {
            me.selectRoot(data);
            return
        }

        itemId = view.getItemId(record[view.getKeyProperty()]);

        if (record.isLeaf || record.collapsed || !view.rootParentsAreCollapsible) {
            me.onNavKey(data, -1)
        } else {
            me.toggleCollapsed(record, itemId, true)
        }
    }

    /**
     * @summary Opens the focused closed folder (leaving selection untouched), moves into the first child of an open
     * folder, or advances to the next sibling / next ancestor sibling, firing `selectPostLastItem` past the last
     * item. Moving to another row moves focus and selection together.
     * @param {Object} data
     */
    onKeyDownRight(data) {
        let me     = this,
            {view} = me,
            record = me.getNavigationRecord(data),
            itemId;

        if (!record) {
            me.selectRoot(data);
            return
        }

        itemId = view.getItemId(record[view.getKeyProperty()]);

        if (record.isLeaf || !record.collapsed) {
            me.onNavKey(data, 1)
        } else {
            me.toggleCollapsed(record, itemId, false)
        }
    }

    /**
     * @summary ArrowUp stays with the Navigator, as ArrowDown does. See `onKeyDownDown()`.
     * @param {Object} data
     */
    onKeyDownUp(data) {}

    /**
     * @summary Moves to the next or previous accordion row from the focused record.
     * @param {Object} data
     * @param {Number} step
     */
    onNavKey(data, step) {
        let me     = this,
            {view} = me,
            record = me.getNavigationRecord(data),
            newRecord;

        if (record) {
            if (step === 1) {
                if (!record.isLeaf && !record.collapsed) {
                    // find first child
                    newRecord = me.checkForChild(record)
                }

                // leaf, collapsed folder or expanded folder without children
                if (!newRecord) {
                    // find next sibling
                    newRecord = me.checkForSibling(record, step);
                    // no ==> loop through parent next siblings until no parent
                    if (!newRecord) {
                        newRecord = me.checkNextParentSibling(record)
                    }
                }
                // current item was the last item
                if (!newRecord) {
                    me.deselectAll();
                    view.fire('selectPostLastItem')
                }
            } else if (step === -1) {
                // check previous sibling
                newRecord = me.checkForSibling(record, step);
                // no ==> get parent
                if (!newRecord) {
                    newRecord = me.checkForParent(record)
                }
                // current item was the first item
                if (!newRecord) {
                    me.deselectAll();
                    view.fire('selectPreFirstItem')
                }
            }
        } else {
            me.selectRoot(data)
        }

        if (newRecord) {
            me.selectAndScrollIntoView(view.getItemId(newRecord[view.getKeyProperty()]), data)
        }
    }

    /**
     * @summary Selects an item, moves focus to it and scrolls the tree to show it in the center.
     * @param {String} itemId
     * @param {Object} [data] Native key event, when available
     */
    selectAndScrollIntoView(itemId, data) {
        let me     = this,
            {view} = me,
            record = view.store.get(view.getItemRecordId(itemId));

        if (data && record) {
            me.selectRecord(record, data)
        } else {
            me.select(itemId)
        }

        Neo.main.DomAccess.scrollIntoView({
            id      : itemId,
            block   : 'center',
            windowId: view.windowId
        })
    }

    /**
     * @summary Selects the first root item of the tree.
     * @param {Object} [data] Native key event, when available
     */
    selectRoot(data) {
        let {view}  = this,
            {store} = view,
            rootItemId;

        for (let i = 0; i < store.count; i++) {
            let record = store.getAt(i);

            if (!record.parentId) {
                rootItemId = view.getItemId(record[view.getKeyProperty()]);
                break
            }
        }

        rootItemId && this.selectAndScrollIntoView(rootItemId, data)
    }

    /**
     * @summary Opens or closes a folder through the tree's `toggleFolder()` so its VDOM, `aria-expanded` and record
     * state stay in sync.
     * @param {Object} record
     * @param {String} itemId Retained for callers of the existing signature
     * @param {Boolean} collapse
     * @returns {Boolean|Promise<Boolean>|undefined} Whether the folder open state changed
     */
    toggleCollapsed(record, itemId, collapse) {
        return this.view.toggleFolder?.(record, !collapse)
    }
}

export default Neo.setupClass(TreeAccordionModel);
