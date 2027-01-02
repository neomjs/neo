import Component from '../../../src/component/Base.mjs';

/**
 * @summary One number of the meter with its name.
 * @class Neo.examples.chat.fiftyAgents.Stat
 * @extends Neo.component.Base
 */
class Stat extends Component {
    static config = {
        /**
         * @member {String} className='Neo.examples.chat.fiftyAgents.Stat'
         * @protected
         */
        className: 'Neo.examples.chat.fiftyAgents.Stat',
        /**
         * @member {String[]} baseCls=['fifty-agents-stat']
         */
        baseCls: ['fifty-agents-stat'],
        /**
         * @member {String} label_=''
         * @reactive
         */
        label_: '',
        /**
         * @member {Number|String} value_=''
         * @reactive
         */
        value_: '',
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {cn: [
            {tag: 'dt'},
            {tag: 'dd'}
        ]}
    }

    /**
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetLabel(value, oldValue) {
        this.vdom.cn[0].text = value;
        this.update()
    }

    /**
     * @param {Number|String} value
     * @param {Number|String} oldValue
     * @protected
     */
    afterSetValue(value, oldValue) {
        this.vdom.cn[1].text = String(value);
        this.update()
    }
}

export default Neo.setupClass(Stat);
