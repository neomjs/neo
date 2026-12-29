import FormContainer  from '../form/Container.mjs';
import Legend         from '../component/Legend.mjs';
import NeoArray       from '../util/Array.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

/**
 * @summary Collapsible form container that renders a `<fieldset>` with an optional `<legend>`.
 * @class Neo.form.Fieldset
 * @extends Neo.form.Container
 */
class Fieldset extends FormContainer {
    static config = {
        /**
         * @member {String} className='Neo.form.Fieldset'
         * @protected
         */
        className: 'Neo.form.Fieldset',
        /**
         * @member {String} ntype='fieldset'
         * @protected
         */
        ntype: 'fieldset',
        /**
         * @member {String[]} baseCls=['neo-fieldset'],
         */
        baseCls: ['neo-fieldset'],
        /**
         * @member {Boolean} collapsed_=false,
         * @reactive
         */
        collapsed_: false,
        /**
         * True shows an icon in the legend, and a click on the legend collapses or expands the fieldset
         * @member {Boolean} collapsible_=true,
         * @reactive
         */
        collapsible_: true,
        /**
         * @member {Boolean} disableItemsOnCollapse_=true,
         * @reactive
         */
        disableItemsOnCollapse_: true,
        /**
         * @member {Boolean} hasLabelClickListener=false,
         * @protected
         */
        hasLabelClickListener: {[isDescriptor]: true, blueprint: false, value: false},
        /**
         * Icon CSS class rendered on the legend when expanded (defaults to `'far fa-check'`).
         * @member {String} iconClsChecked_
         * @reactive
         */
        iconClsChecked_: 'far fa-check',
        /**
         * Icon CSS class rendered on the legend when collapsed (defaults to `'far fa-square'`).
         * @member {String} iconClsUnchecked_
         * @reactive
         */
        iconClsUnchecked_: 'far fa-square',
        /**
         * Internally stores the ids of disabled items when collapsing the fieldset
         * and re-applies keeps the disabled state when expanding.
         * @member {String[]|null} itemsDisabledMap=null
         * @protected
         */
        itemsDisabledMap: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * @member {Neo.component.Legend|null} legend=null
         */
        legend: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * @member {Object|null} legendConfig=null
         */
        legendConfig: null,
        /**
         * The text of the legend, which disappears when both this text and its icon class are empty
         * @member {String} title_=''
         * @reactive
         */
        title_: '',
        /**
         * @member {Object} vdom={tag:'fieldset',cn:[]}
         */
        vdom:
        {tag: 'fieldset', cn: []}
    }

    /**
     * Triggered after the collapsed config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetCollapsed(value, oldValue) {
        let me = this;

        NeoArray[value ? 'add' : 'remove'](me._cls, 'neo-collapsed');

        if (oldValue !== undefined) {
            me.items.forEach((item, index) => {
                if (index === 0 && item instanceof Legend) {
                    item.iconCls = value ? me.iconClsUnchecked : me.iconClsChecked
                } else {
                    if (me.disableItemsOnCollapse) {
                        me.itemsDisabledMap = me.itemsDisabledMap || [];

                        if (value) {
                            if (item.disabled) {
                                me.itemsDisabledMap.push(item.id)
                            } else {
                                item._disabled = true // silent update
                            }
                        } else {
                            if (!me.itemsDisabledMap.includes(item.id)) {
                                item._disabled = false // silent update
                            }
                        }
                    }

                    item.vdom.removeDom = value
                }
            });

            if (!value) {
                // reset the disabled items map when expanding
                me.itemsDisabledMap = []
            }
        }

        me.update()
    }

    /**
     * Triggered after the collapsible config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetCollapsible(value, oldValue) {
        let me            = this,
            {cls, legend} = me;

        NeoArray[value ? 'add' : 'remove'](cls, 'neo-collapsible');
        me.cls = cls;

        if (legend) {
            legend.useIcon = value;
        }

        if (value && !me.hasLabelClickListener) {
            me.hasLabelClickListener = true;

            me.addDomListeners({
                click   : me.onLegendClick,
                delegate: 'neo-legend'
            })
        }
    }

    /**
     * Triggered after the iconClsChecked config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetIconClsChecked(value, oldValue) {
        if (oldValue !== undefined) {
            this.updateLegend()
        }
    }

    /**
     * Triggered after the iconClsUnchecked config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetIconClsUnchecked(value, oldValue) {
        if (oldValue !== undefined) {
            this.updateLegend()
        }
    }

    /**
     * Triggered after the title config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetTitle(value, oldValue) {
        this.updateLegend()
    }

    /**
     * @summary The children somebody added, without the legend this fieldset built from its own configs.
     * @param {Array|null} items
     * @returns {Array|null|undefined}
     * @protected
     */
    getAuthoredItems(items) {
        let {legend} = this;

        return super.getAuthoredItems(items)?.filter(item => item !== legend)
    }

    /**
     * @summary Adds `disabled` for a child that this fieldset disabled when it closed. One that was disabled before
     * is in `itemsDisabledMap`, and says so itself.
     * @param {Neo.component.Base} item
     * @returns {Object|null}
     * @protected
     */
    getSlotDefaults(item) {
        let me       = this,
            defaults = super.getSlotDefaults(item);

        if (defaults && item.disabled && me.collapsed && me.disableItemsOnCollapse && !me.itemsDisabledMap?.includes(item.id)) {
            return {...defaults, disabled: true}
        }

        return defaults
    }

    /**
     *
     */
    onConstructed() {
        super.onConstructed();

        this.collapsed && this.afterSetCollapsed(true, false)
    }

    /**
     * @param {Object} data
     */
    onLegendClick(data) {
        let me = this;

        if (me.collapsible) {
            me.collapsed = !me.collapsed
        }
    }

    /**
     * @summary Syncs the legend with the current title and icon. An empty pair takes the legend out of the DOM, any
     * other pair renders it, creating the legend on first use. The legend changes silently, so the fieldset's own
     * update carries it whole, even when a child's update merges into that cycle.
     */
    updateLegend() {
        let me              = this,
            iconCls         = me.collapsed ? me.iconClsUnchecked : me.iconClsChecked,
            {legend, title} = me;

        if (iconCls === '' && title === '') {
            if (legend) {
                legend.vdom.removeDom = true;
                me.updateDepth        = 2;
                me.denseUpdate        = true
            }
        } else {
            if (legend) {
                me.updateDepth = 2;
                me.denseUpdate = true;

                legend.setSilent({
                    iconCls,
                    text: title
                });

                delete legend.vdom.removeDom
            } else {
                me.legend = me.insert(0, {
                    module: Legend,
                    iconCls,
                    text  : title,
                    ...me.legendConfig
                })
            }
        }

        me.update()
    }
}

export default Neo.setupClass(Fieldset);
