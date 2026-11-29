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
                headerText      : '',
                intlFormatDay   : null,
                maxValue        : null,
                minValue        : null,
                showDisabledDays: true,
                showWeekends    : true,
                value           : null,
                weekStartDay    : 0
            }
        }
    }
}

export default Neo.setupClass(SelectorContainerStateProvider);
