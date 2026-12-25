import {isDescriptor}     from '../core/ConfigSymbols.mjs';
import ClassSystemUtil    from '../util/ClassSystem.mjs';
import NeoArray           from '../util/Array.mjs';
import TreeList           from '../tree/List.mjs';
import TreeAccordionModel from '../selection/TreeAccordionModel.mjs';
import VDomUtil           from '../util/VDom.mjs';

/**
 * @summary A tree list in accordion style, with sticky folder headers and items which show a title and a line of text.
 *
 * Its records are tree records (`id`, `parentId`, `isLeaf`, `collapsed`) with `name`, `content` and `iconCls`, and a
 * root has `parentId: null`. {@link #fields} can name other fields for the title, text and icon CSS classes, both
 * when items are created and when records change. Leaves show the icon unless {@link #showIcon} is false. Root
 * folders start open and a click does not close them, unless {@link #rootParentsAreCollapsible} is true.
 * {@link #selection} holds the records selected last, for bindings.
 * @class Neo.tree.Accordion
 * @extends Neo.tree.List
 */
class AccordionTree extends TreeList {
    static config = {
        /**
         * @member {String} className='Neo.tree.Accordion'
         * @protected
         */
        className: 'Neo.tree.Accordion',
        /**
         * @member {String} ntype='treeaccordion'
         * @protected
         */
        ntype: 'treeaccordion',
        /**
         * @member {String[]} baseCls=['neo-tree-accordion']
         */
        baseCls: ['neo-tree-list'],
        /**
         * Define the field names for the store to show header, text and icon.
         * Partial overrides are shallow-merged with the defaults.
         * @member {Object} fields_={header:'name',icon:'iconCls',text:'content'}
         * @reactive
         */
        fields_: {
            [isDescriptor]: true,
            merge         : 'shallow',
            value         : {
                header: 'name',
                icon  : 'iconCls',
                text  : 'content'
            }
        },
        /**
         * Set to false to hide the initial root item
         * @member {Boolean} firstParentIsVisible_=true
         * @reactive
         */
        firstParentIsVisible_: true,
        /**
         * Set to false will auto expand root parent items and disallow collapsing
         * @member {Boolean} rootParentsAreCollapsible_=false
         * @reactive
         */
        rootParentsAreCollapsible_: false,
        /**
         * Currently selected item, which is bindable
         * @member {Record[]|null} selection_=null
         * @reactive
         *
         * @example
         * [{
         *     module: AccordionTree,
         *     bind  : {selection: {key: 'selection', twoWay: true}}
         * }, {
         *     ntype: 'component',
         *     bind : {html: data => data.selection[0].name}
         * }]
         */
        selection_: null,
        /**
         * Set to false will hide the icons for all leaf items
         * @member {Boolean} showIcon_=true
         * @reactive
         */
        showIcon_: true,
        /**
         * @member {Boolean} showCollapseExpandAllIcons=true
         */
        showCollapseExpandAllIcons: false,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {cn: [
            {tag: 'ul', cls: ['neo-list-container', 'neo-list', 'neo-accordion-style'], role: 'tree', cn: []}
        ]}
    }

    /**
     *
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.addDomListeners({
            focusin: me.onFocus,
            scope  : me
        })
    }

    /**
     * Called when changing firstParentIsVisible
     * First store item gets marked and additional css class
     *
     * @param {Boolean} value
     * @param {Boolean} oldValue
     */
    afterSetFirstParentIsVisible(value, oldValue) {
        let firstRecord = this.store.first();

        this.toggleCls('first-parent-not-visible', !value);

        if (firstRecord) {
            firstRecord.visible = value
        }
    }

    /**
     * @summary Syncs root-folder collapsibility classes and expands collapsed root folders when `false`.
     * @param {Boolean} value    New collapsibility flag
     * @param {Boolean} oldValue Previous collapsibility flag
     */
    afterSetRootParentsAreCollapsible(value, oldValue) {
        let me = this;

        me[!value ? 'addCls' : 'removeCls']('root-not-collapsible');

        if (oldValue !== undefined && me.store) {
            let needsUpdate = false;

            me.store.forEach(record => {
                if (record.parentId === null && !record.isLeaf) {
                    let node = me.getVdomChild(me.getItemId(me.store.getKey(record)));

                    if (node) {
                        NeoArray[value ? 'remove' : 'add'](node.cls, 'neo-not-collapsible');
                        needsUpdate = true
                    }

                    if (value === false) {
                        me.expandItem(record)
                    }
                }
            });

            needsUpdate && me.update()
        }
    }

    /**
     * Called when changing showIcon
     * Changes the display of the icons
     *
     * @param {Boolean} value
     * @param {Boolean} oldValue
     */
    afterSetShowIcon(value, oldValue) {
        let me      = this,
            {store} = me,
            hide    = !value;

        store.forEach(record => {
            let vdom = me.getVdomChild(me.getItemId(me.store.getKey(record)));

            // An item not rendered yet takes showIcon when createItems() renders it
            if (vdom && record.isLeaf) {
                VDomUtil.getByFlag(vdom, 'iconCls').removeDom = hide
            }
        })

        me.update()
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

        return ClassSystemUtil.beforeSetInstance(value, TreeAccordionModel)
    }

    /**
     * Remove all items from the accordion
     * If you do not need to update the view after clearing, set `withUpdate = false`
     *
     * @param {Boolean} [withUpdate=true]
     */
    clear(withUpdate=true) {
        delete this.getVdomRoot().cn[0].cn

        withUpdate && this.update()
    }

    /**
     * Remove all items from the selection
     */
    clearSelection() {
        this.selectionModel.deselectAll();
    }

    /**
     * @summary Recursively builds the accordion's nested VDOM tree, stamping hierarchy `level`, ARIA tree roles, `aria-level`, and `aria-expanded` on folders.
     * @param {Number|String|null} [parentId] The parent node key (`null` for root level)
     * @param {Object}             [vdomRoot] The vdom template root for the current sub tree
     * @param {Number}             level      The hierarchy level of the tree
     * @returns {Object} vdomRoot
     * @protected
     */
    createItems(parentId, vdomRoot, level) {
        let me                   = this,
            {folderCls, itemCls} = me,
            items                = me.store.find('parentId', parentId),
            cls, id, itemIconCls, itemVdom, key, tmpRoot;

        if (items.length > 0) {
            if (!vdomRoot.cn) {
                vdomRoot.cn = []
            }

            if (parentId !== null) {
                vdomRoot.cn.push({
                    tag: 'ul',
                    cls: ['neo-list'],
                    cn : [],
                    id : `${me.id}__${parentId}__ul`,
                    // A collapsed folder keeps its children out of the DOM, as tree.List#createItemLevel does
                    removeDom: !!me.store.get(parentId)?.collapsed,
                    role     : 'group'
                });

                tmpRoot = vdomRoot.cn[vdomRoot.cn.length - 1]
            } else {
                tmpRoot = vdomRoot
            }

            items.forEach(item => {
                cls         = [itemCls];
                itemIconCls = ['neo-accordion-item-icon'];

                let iconCls = item[me.fields.icon];

                if (iconCls) {
                    NeoArray.add(itemIconCls, iconCls.split(' ').filter(Boolean))
                }

                if (item.isLeaf) {
                    cls.push(itemCls + (item.singleton ? '-leaf-singleton' : '-leaf'))
                } else {
                    cls.push(folderCls);

                    if (item.parentId === null && !me.rootParentsAreCollapsible) {
                        cls.push('neo-not-collapsible');

                        if (item.collapsed) {
                            item.collapsed = false
                        }
                    }

                    if (!item.collapsed) {
                        cls.push('neo-folder-open')
                    }
                }

                key = me.store.getKey(item);
                id  = me.getItemId(key);

                itemVdom = {
                    tag         : 'li',
                    'aria-level': level + 1,
                    tabIndex    : -1,
                    cls,
                    id,
                    level,
                    role        : 'treeitem',
                    cn          : [{
                        flag     : 'iconCls',
                        tag      : 'span',
                        cls      : itemIconCls,
                        id       : id + '__icon',
                        removeDom: (!item.isLeaf || !me.showIcon)
                    }, {
                        cls  : [itemCls + '-content'],
                        id   : id + '__item-content',
                        style: {pointerEvents: 'none'},
                        cn   : [{
                            flag: 'name',
                            tag : 'span',
                            cls : [itemCls + '-content-header'],
                            id  : id + '__item-content-header',
                            text: item[me.fields.header]
                        }, {
                            flag: 'content',
                            tag : 'span',
                            cls : [itemCls + '-content-text'],
                            id  : id + '__item-content-text',
                            text: item[me.fields.text]
                        }]
                    }],
                    style: {
                        position: item.isLeaf ? null : 'sticky',
                        top     : item.isLeaf ? null : (level * 38) + 'px',
                        zIndex  : item.isLeaf ? null : (20 / (level + 1))
                    }
                };

                if (!item.isLeaf) {
                    itemVdom['aria-expanded'] = !item.collapsed
                }

                tmpRoot.cn.push(itemVdom);

                tmpRoot = me.createItems(key, tmpRoot, level + 1)
            })
        }

        return vdomRoot
    }

    /**
     * @summary Expands a folder item based on its record, delegating to `tree.List#toggleFolder()`.
     * @param {Object} record The folder record to expand
     * @returns {Boolean|Promise<Boolean>} True if the folder open state changed
     */
    expandItem(record) {
        return this.toggleFolder(record, true)
    }

    /**
     * @param {Object} item
     * @param {Object} data
     * @returns {Promise<Boolean|void>}
     */
    async onItemClick(item, data) {
        if (await super.onItemClick(item, data) === false) {
            return false
        }

        let me               = this,
            {selectionModel} = me,
            itemId           = item.id,
            id               = me.getItemRecordId(itemId),
            record           = me.store.get(id);

        selectionModel.select(item.id);

        if (!record.isLeaf) {
            /**
             * The folderItemClick event fires when a click occurs on a list item which does have child items.
             * Passes the item record to the event handler.
             * @event folderItemClick
             * @returns {Object} record
             */
            me.fire('folderItemClick', {record});
        }
    }

    /**
     * To place the root item at the correct location
     * @returns {Object}
     */
    getListItemsRoot() {
        return this.vdom.cn[0]
    }

    /**
     * Accordion gaining focus without selection => setSelection
     * @param {Object} data
     */
    onFocus(data) {
        let me               = this,
            {selectionModel} = me,
            selection        = selectionModel.getSelection()[0];

        !selection && selectionModel.selectRoot()
    }

    /**
     * Called from SelectionModel select()
     * @param {String[]} value
     */
    onSelect(value) {
        let me      = this,
            records = [];

        value.forEach((selectItemId) => {
            let id     = me.getItemRecordId(selectItemId),
                record = me.store.get(id);

            records.push(record)
        });

        me.selection = records
    }

    /**
     * After the store loaded, create the items for the list
     * @param {Record[]} records
     */
    onStoreLoad(records) {
        let me = this;

        me.clear(false);

        if (!me.mounted && me.isVnodeInitializing) {
            me.on('mounted', () => {
                me.createItems(null, me.getListItemsRoot(), 0);
                me.update()
            }, me, {once: true})
        } else {
            me.createItems(null, me.getListItemsRoot(), 0);
            me.update()
        }
    }

    /**
     * Update a record
     * @param {Object}         data
     * @param {Object[]}       data.fields
     * @param {Number}         data.index
     * @param {Neo.data.Model} data.model
     * @param {Record}         data.record
     */
    onStoreRecordChange(data) {
        let me               = this,
            {fields, record} = data,
            itemId           = me.getItemId(me.store.getKey(record)),
            vdom             = me.getVdomChild(itemId);

        if (!vdom) {
            return
        }

        let fieldMappings = [
            ['iconCls', me.fields.icon],
            ['name',    me.fields.header],
            ['content', me.fields.text]
        ];

        fields.forEach(field => {
            fieldMappings.forEach(([flag, fieldName]) => {
                if (field.name === fieldName) {
                    let itemVdom = VDomUtil.getByFlag(vdom, flag);

                    if (itemVdom) {
                        if (flag === 'iconCls') {
                            let cls = ['neo-accordion-item-icon'];

                            if (field.value) {
                                NeoArray.add(cls, field.value.split(' ').filter(Boolean))
                            }

                            itemVdom.cls = cls
                        } else {
                            itemVdom.text = field.value
                        }
                    }
                }
            })
        });

        me.update()
    }

    /**
     * Set the selection either bei record id or record.
     * You can pass a record or a recordId as value
     *
     * @param {Record|Record[]|Number|Number[]|String|String[]} value
     */
    setSelection(value) {
        if (value === null) {
            this.clearSelection();
            return
        }

        // In case you pass in an array use only the first item
        if (Neo.isArray(value)) {
            value = value[0]
        }

        let me = this,
            recordKeyProperty, elId;

        if (Neo.isRecord(value)) {
            recordKeyProperty = me.store.getKey(value);
        } else {
            // RecordId
            recordKeyProperty = value;
        }

        elId = me.getItemId(recordKeyProperty);

        me.selectionModel.selectAndScrollIntoView(elId)
    }
}

/**
 * Fires when an arrow key moves on from the last visible item. Nothing is selected any more by then. Carries no data.
 * @event selectPostLastItem
 */

/**
 * Fires when an arrow key moves back from the first visible item. Nothing is selected any more by then. Carries no data.
 * @event selectPreFirstItem
 */

export default Neo.setupClass(AccordionTree)
