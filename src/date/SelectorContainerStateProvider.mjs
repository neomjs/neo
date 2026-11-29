import {isDescriptor} from '../core/ConfigSymbols.mjs';
import StateProvider  from '../state/Provider.mjs';

/**
 * @summary Holds shared display and range state for `Neo.date.SelectorContainer` and its `DayViewComponent` items.
 *
 * @class Neo.date.SelectorContainerStateProvider
 * @extends Neo.state.Provider
 */
class SelectorContainerStateProvider extends StateProvider {
    static config = {
        /**
         * @member {String} className='Neo.date.SelectorContainerStateProvider'
         * @protected
         */
        className: 'Neo.date.SelectorContainerStateProvider',
        /**
         * @member {Object} data
         * @reactive
         */
        data: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : {
                /**
                 * @member {String} data.headerText=''
                 */
                headerText: '',
                /**
                 * @member {Intl.DateTimeFormat|null} data.intlFormatDay=null
                 */
                intlFormatDay: null,
                /**
                 * @member {String|null} data.maxValue=null
                 */
                maxValue: null,
                /**
                 * @member {String|null} data.minValue=null
                 */
                minValue: null,
                /**
                 * @member {Boolean} data.showDisabledDays=true
                 */
                showDisabledDays: true,
                /**
                 * @member {Boolean} data.showWeekends=true
                 */
                showWeekends: true,
                /**
                 * @member {String|null} data.value=null
                 */
                value: null,
                /**
                 * 0-6 => Sun-Sat
                 * @member {Number} data.weekStartDay=0
                 */
                weekStartDay: 0
            }
        }
    }
}

export default Neo.setupClass(SelectorContainerStateProvider);
