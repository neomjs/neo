import Component from './Base.mjs';

/**
 * @summary Convenience class to render a legend with a text, used inside form.Fieldset.
 * @class Neo.component.Legend
 * @extends Neo.component.Base
 */
class Legend extends Component {
    static config = {
        /**
         * @member {String} className='Neo.component.Legend'
         * @protected
         */
        className: 'Neo.component.Legend',
        /**
         * @member {String} ntype='legend'
         * @protected
         */
        ntype: 'legend',
        /**
         * @member {String[]} baseCls=['neo-legend']
         */
        baseCls: ['neo-legend'],
        /**
         * @member {String} iconCls_='far fa-check'
         * @reactive
         */
        iconCls_: 'far fa-check',
        /**
         * @member {String} text=''
         * @reactive
         */
        text: '',
        /**
         * @member {Boolean} useIcon_=true
         * @reactive
         */
        useIcon_: true,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'legend', cn:[
            {tag: 'i'},
            {vtype: 'text'}
        ]}
    }

    /**
     * @summary Updates the icon element's classes without placing HTML in a text vnode.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetIconCls(value, oldValue) {
        this.vdom.cn[0].cls = ['neo-legend-icon', value];
        this.update()
    }

    /**
     * Triggered after the text config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetText(value, oldValue) {
        this.vdom.cn[1].text = value;
        this.update()
    }

    /**
     * Triggered after the useIcon config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetUseIcon(value, oldValue) {
        this.vdom.cn[0].removeDom = !value;
        this.update()
    }
}

export default Neo.setupClass(Legend);
