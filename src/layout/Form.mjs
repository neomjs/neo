import Base     from './Base.mjs';
import NeoArray from '../util/Array.mjs';

/**
 * @summary Two-track CSS Grid + subgrid form layout aligning field labels and inputs across items.
 * @class Neo.layout.Form
 * @extends Neo.layout.Base
 */
class Form extends Base {
    static config = {
        /**
         * @member {String} className='Neo.layout.Form'
         * @protected
         */
        className: 'Neo.layout.Form',
        /**
         * @member {String} ntype='layout-form'
         * @protected
         */
        ntype: 'layout-form',
        /**
         * @member {String|null} containerCls='neo-layout-form'
         * @protected
         * @reactive
         */
        containerCls: 'neo-layout-form',
        /**
         * CSS Grid `gap` (`row-gap column-gap`) applied to the bound container's wrapper style.
         * @member {String|null} gap_=null
         * @reactive
         */
        gap_: null
    }

    /**
     * @summary Syncs the bound container's CSS Grid `gap` style when `gap` changes.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetGap(value, oldValue) {
        let {container} = this;

        if ((!value && !oldValue) || !container) return;

        let {wrapperStyle} = container;

        wrapperStyle.gap       = value;
        container.wrapperStyle = wrapperStyle
    }

    /**
     * @summary Stamps form-layout wrapper classes (`subfieldset`, `legend`, or `item`) onto non-ignored children.
     * @param {Neo.component.Base} item
     * @param {Number} index
     */
    applyChildAttributes(item, index) {
        if (!item.ignoreLayout) {
            if (item.ntype === 'fieldset') {
                item.wrapperCls = NeoArray.union(item.wrapperCls, 'neo-layout-form-subfieldset')
            } else if (item.ntype === 'legend') {
                item.wrapperCls = NeoArray.union(item.wrapperCls, 'neo-layout-form-legend')
            } else {
                item.wrapperCls = NeoArray.union(item.wrapperCls, 'neo-layout-form-item')
            }
        }
    }

    /**
     * @summary Reapplies the container gap after base render attributes so layout switches preserve the incoming form's gap.
     * @param {Boolean} [silent=false]
     * @protected
     */
    applyRenderAttributes(silent=false) {
        super.applyRenderAttributes(silent);
        this.afterSetGap(this.gap, null)
    }

    /**
     * @returns {Object}
     * @protected
     */
    getContainerStyle() {
        return {gap: this.gap}
    }

    /**
     * @summary Strips form-layout wrapper classes from a child item when switching away from this layout.
     * @param {Neo.component.Base} item
     * @param {Number} index
     * @protected
     */
    removeChildAttributes(item, index) {
        let {wrapperCls} = item;

        if (!item.ignoreLayout && wrapperCls) {
            item.wrapperCls = NeoArray.remove(wrapperCls, ['neo-layout-form-subfieldset', 'neo-layout-form-legend', 'neo-layout-form-item'])
        }
    }

    /**
     * @summary Clears the container's form-layout CSS class and grid `gap` style when switching layouts.
     * @protected
     */
    removeRenderAttributes() {
        super.removeRenderAttributes();

        let {container, gap} = this;

        if (gap && container) {
            container.wrapperStyle = {...container.wrapperStyle, gap: null}
        }
    }

    /**
     * @summary Serializes the layout instance into a JSON-compatible object for the Neural Link.
     * @returns {Object}
     */
    toJSON() {
        return {
            ...super.toJSON(),
            gap: this.gap
        }
    }
}

export default Neo.setupClass(Form);
