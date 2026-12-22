import TreeModel from './TreeModel.mjs';
import NeoArray  from "../util/Array.mjs";

/**
 * @summary Selection model of {@link Neo.tree.Accordion}: the arrow keys move the selection, and ArrowRight opens a
 * closed group.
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
     * Collapse folder or select previous
     * @param {Object} data
     */
    onKeyDownLeft(data) {
        let me     = this,
            {view} = me,
            itemId = me.getSelection()[0],
            record;

        if (!itemId) {
            me.selectRoot();
            return
        }

        record = view.store.get(view.getItemRecordId(itemId));

        if (record.isLeaf || record.collapsed || !view.rootParentsAreCollapsible) {
            me.onNavKey(data, -1)
        } else {
            me.toggleCollapsed(record, itemId, true)
        }
    }

    /**
     * Open folder or select next
     * @param {Object} data
     */
    onKeyDownRight(data) {
        let me     = this,
            {view} = me,
            itemId = me.getSelection()[0],
            record;

        if (!itemId) {
            me.selectRoot();
            return
        }

        record = view.store.get(view.getItemRecordId(itemId));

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
     * Handles 'up' and 'down' keys
     * @param {Object} data
     * @param {Number} step
     */
    onNavKey(data, step) {
        let me     = this,
            {view} = me,
            item   = me.getSelection()[0],
            newRecord, record, recordId;

        if (item) {
            recordId = view.getItemRecordId(item);
            record   = view.store.get(recordId);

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
            me.selectRoot()
        }

        if (newRecord) {
            let itemId = view.getItemId(newRecord[me.view.getKeyProperty()]);

            me.selectAndScrollIntoView(itemId)
        }
    }

    /**
     * Select an item and scroll the tree to show the item in the center
     * @param {String} itemId
     */
    selectAndScrollIntoView(itemId) {
        this.select(itemId);

        Neo.main.DomAccess.scrollIntoView({
            id      : itemId,
            block   : 'center',
            windowId: this.view.windowId
        })
    }

    /**
     * Select the root item of the tree
     */
    selectRoot() {
        let {view}  = this,
            {store} = view,
            record, rootItemId;

        for (let i = 0; i < store.count; i++) {
            let record = store.getAt(i);

            if (!record.parentId) {
                rootItemId = view.getItemId(record[view.getKeyProperty()]);
                break
            }
        }

        this.selectAndScrollIntoView(rootItemId)
    }

    /**
     * Return the parent record if any
     * @param {Object} record
     * @param {String} itemId
     * @param {Boolean} collapse
     */
    toggleCollapsed(record, itemId, collapse) {
        let item  = this.view.getVdomChild(itemId),
            clsFn = collapse ? 'remove' : 'add';

        NeoArray[clsFn](item.cls, 'neo-folder-open');
        item['aria-expanded'] = !collapse;
        this.view.update();

        record.collapsed = collapse
    }
}

export default Neo.setupClass(TreeAccordionModel);
