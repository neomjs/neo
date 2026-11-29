import DateSelector from '../../../../src/component/DateSelector.mjs';
import Card         from './Base.mjs';

/**
 * @summary A date selector with a selected day and days outside its range.
 * @class Neo.examples.theme.kitchenSink.card.Date
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class DateCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Date'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Date',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Date'},
            purpose: {text: 'Picks a day: today, the selected day and days outside the allowed range.'},
            body   : {items: [{
                module  : DateSelector,
                height  : 300,
                maxValue: '2026-12-22',
                minValue: '2026-12-03',
                value   : '2026-12-09',
                width   : 300
            }]}
        }
    }
}

export default Neo.setupClass(DateCard);
