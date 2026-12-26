import AccordionItem   from './AccordionItem.mjs';
import AccordionModel  from '../selection/AccordionModel.mjs';
import ClassSystemUtil from '../util/ClassSystem.mjs';
import NeoArray        from '../util/Array.mjs';
import Panel           from './Panel.mjs';

/**
 * @summary Accordion container supporting collapsible AccordionItems, selection, and keyboard navigation.
 * @class Neo.container.Accordion
 * @extends Neo.container.Panel
 */
class Accordion extends Panel {
    static config = {
        /**
         * @member {String} className='Neo.container.Accordion'
         * @protected
         */
        className: 'Neo.container.Accordion',
        /**
         * @member {String} ntype='accordion'
         * @protected
         */
        ntype: 'accordion',
        /**
         * @member {String[]} baseCls=['neo-accordion']
         */
        baseCls: ['neo-accordion'],
        /**
         * @member {Boolean} disableSelection_=false
         * @reactive
         */
        disableSelection_: false,
        /**
         * Keep track of currently open items
         * @member {String[]} expandedItems_=[]
         * @private
         * @reactive
         */
        expandedItems_: [],
        /**
         * Add zero based numbers, which accordion items you want initially expanded
         * @member {Number[]} initialOpen_=[]
         * @reactive
         */
        initialOpen_: [],
        /**
         * @member {Object} itemDefaults={ntype:'accordionitem'}
         * @reactive
         */
        itemDefaults: {ntype: 'accordionitem'},
        /**
         * @member {Object[]} items=[]
         * @reactive
         */
        items: [],
        /**
         * Additional used keys for the selection model
         * @member {Object} keys={}
         */
        keys: {},
        /**
         * Max number of accordion items, which can be expanded at the same time; 0 for no limit.
         * A fraction counts whole items. Lowering it closes the items opened first until the rest fit.
         * @member {Number} maxExpandedItems_=1
         * @reactive
         */
        maxExpandedItems_: 1,
        /**
         * Either pass a selection.Model module, an instance or a config object
         * @member {Object|Neo.selection.Model|null} selectionModel_=null
         * @reactive
         */
        selectionModel_: null,
        /**
         * Creates a top header
         * @member {String|null} title_=null
         * @reactive
         */
        title_: null
    }

    /**
     * @summary Clears the active selection when `disableSelection` is set to `true` and syncs header roving tabIndex.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetDisableSelection(value, oldValue) {
        if (this.isConstructed && this.selectionModel) {
            value && this.selectionModel.deselectAll();
            this.selectionModel.syncTabIndices?.(!this.vnodeInitialized)
        }
    }

    /**
     * @param {Number[]} value
     * @param {Number[]} oldValue
     */
    afterSetInitialOpen(value, oldValue) {
        let me                     = this,
            {expandedItems, items} = me,
            id, item;

        value.forEach((itemNo) => {
            item = items[itemNo];

            if (item) {
                id            = item.id || Neo.getId(me.itemDefaults?.ntype || 'accordionitem');
                item.expanded = true;
                item.id       = id;
                NeoArray.add(expandedItems, id)
            }
        });

        me.expandedItems = expandedItems
    }

    /**
     * @summary A lower limit closes the items opened first until the rest fit.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetMaxExpandedItems(value, oldValue) {
        oldValue !== undefined && this.collapseOverflow(value)
    }

    /**
     * @summary Registers a newly assigned selectionModel once the Accordion is constructed.
     * @param {Neo.selection.Model|null} value
     * @param {Neo.selection.Model|null} oldValue
     * @protected
     */
    afterSetSelectionModel(value, oldValue) {
        this.isConstructed && value?.register(this)
    }

    /**
     * After changes to title config, we add a header
     * @param {String|null} value
     * @param {String|null} oldValue
     */
    afterSetTitle(value, oldValue) {
        let me      = this,
            titleEl = me.down({flag: 'titleEl'});

        if (value && !titleEl) {
            me.headers = [{
                baseCls: 'neo-accordion-title',
                cls    : ['neo-accordion-title'],
                dock   : 'top',
                text   : value
            }]
        }
    }

    /**
     * @summary A positive limit counts whole items: it rounds down, to one at the least, because the item about to
     * open always opens. 0 or less stays no limit.
     * @param {Number} value
     * @param {Number} oldValue
     * @returns {Number}
     * @protected
     */
    beforeSetMaxExpandedItems(value, oldValue) {
        return value > 0 ? Math.max(1, Math.floor(value)) : value
    }

    /**
     * @summary Resolves `selectionModel` configs into a `Neo.selection.AccordionModel` instance.
     * @param {Neo.selection.Model|Object|null} value
     * @param {Neo.selection.Model|null} oldValue
     * @returns {Neo.selection.Model|null}
     * @protected
     */
    beforeSetSelectionModel(value, oldValue) {
        oldValue?.destroy();

        if (!value && oldValue !== undefined) {
            return null
        }

        return ClassSystemUtil.beforeSetInstance(value, AccordionModel)
    }

    /**
     * Called by accordion items.
     * Checks for maxExpandedItems
     * @param {Object}                      data
     * @param {Boolean}                     data.expanded newState
     * @param {Neo.container.AccordionItem} data.target   accordion item
     * @protected
     */
    childExpandChange(data) {
        let me                 = this,
            {expanded, target} = data,
            targetId           = target.id,
            expandedItems;

        // Room for the item about to open
        if (expanded && !me.expandedItems.includes(targetId)) {
            me.collapseOverflow(me.maxExpandedItems, 1)
        }

        // Read after the overflow closed: the getter hands out a copy
        expandedItems   = me.expandedItems;
        target.expanded = expanded;
        NeoArray[expanded ? 'add' : 'remove'](expandedItems, targetId);

        me.expandedItems = expandedItems
    }

    /**
     * @summary Closes the items opened first until no more than `max` stay open, minus `room` places kept free.
     * @param {Number} max 0 for no limit
     * @param {Number} [room=0] Places to keep free, for an item about to open
     * @protected
     */
    collapseOverflow(max, room=0) {
        let me              = this,
            {expandedItems} = me;

        if (max > 0) {
            while (expandedItems.length > max - room) {
                let item = Neo.get(expandedItems.shift());

                if (item) {
                    item.expanded = false
                }
            }

            me.expandedItems = expandedItems
        }
    }

    /**
     * @summary Destroys the owned selectionModel before tearing down the Accordion.
     * @param {...*} args
     */
    destroy(...args) {
        this.selectionModel?.destroy();

        super.destroy(...args)
    }

    /**
     * @summary Returns the AccordionItem child components whether direct or inside Panel's bodyContainer.
     * @returns {Neo.container.AccordionItem[]}
     */
    getAccordionItems() {
        let container = this.getReference('bodyContainer') || this;

        return (container.items || []).filter(item => item?.ntype === 'accordionitem')
    }

    /**
     * @summary Registers the configured selectionModel after construction.
     */
    onConstructed() {
        super.onConstructed();

        this.selectionModel?.register(this)
    }
}

/**
 * Fires when an item gets selected, by the user or by code.
 * @event select
 * @param {Object}                        data
 * @param {Neo.container.AccordionItem[]} data.records   The new items
 * @param {String[]}                      data.selection The ids of all selected items
 */

/**
 * Fires when an arrow key moves on from the last item. Nothing is selected any more by then. Carries no data.
 * @event selectPostLastItem
 */

/**
 * Fires when an arrow key moves back from the first item. Nothing is selected any more by then. Carries no data.
 * @event selectPreFirstItem
 */

export default Neo.setupClass(Accordion);
