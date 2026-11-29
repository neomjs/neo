import Component      from '../../../../src/component/Base.mjs';
import Container      from '../../../../src/container/Base.mjs';
import {isDescriptor} from '../../../../src/core/ConfigSymbols.mjs';

/**
 * @summary One component family on the kitchen sink: its name, its purpose and its live components in their states.
 *
 * A family card fills the three keyed children through `items`, which merges deeply: the `heading` and `purpose`
 * texts and the `body` items. The viewport's filter reads the two texts.
 *
 * @class Neo.examples.theme.kitchenSink.card.Base
 * @extends Neo.container.Base
 */
class Card extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Base'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Base',
        /**
         * @member {String[]} cls=['neo-kitchen-sink-card']
         * @reactive
         */
        cls: ['neo-kitchen-sink-card'],
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                heading: {module: Component, cls: ['neo-kitchen-sink-card-heading'], tag: 'h2', weight: 10},
                purpose: {module: Component, cls: ['neo-kitchen-sink-card-purpose'], tag: 'p', weight: 20},
                body   : {module: Container, cls: ['neo-kitchen-sink-card-body'], layout: 'base', weight: 30}
            }
        },
        /**
         * @member {String} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * True spans the card across its whole row, for a family that needs the width.
         * @member {Boolean} wide_=false
         * @reactive
         */
        wide_: false
    }

    /**
     * @summary Spans a wide card across its row.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetWide(value, oldValue) {
        this.toggleCls('neo-kitchen-sink-card-wide', value)
    }

    /**
     * @summary Tells the viewport's filter whether the card's heading or purpose contains the query.
     * @param {String} query The visitor's text in lower case
     * @returns {Boolean}
     */
    matches(query) {
        return this.items.some(item =>
            (item.reference === 'heading' || item.reference === 'purpose') && item.text.toLowerCase().includes(query)
        )
    }
}

export default Neo.setupClass(Card);
