import Container from '../../../../src/container/Base.mjs';

/**
 * @summary A wrapping row on a card: one group of states, such as the variants or the disabled controls.
 * @class Neo.examples.theme.kitchenSink.card.Row
 * @extends Neo.container.Base
 */
class Row extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Row'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Row',
        /**
         * @member {String[]} cls=['neo-kitchen-sink-row']
         * @reactive
         */
        cls: ['neo-kitchen-sink-row'],
        /**
         * @member {String} layout='base'
         * @reactive
         */
        layout: 'base'
    }
}

export default Neo.setupClass(Row);
