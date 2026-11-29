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
                 * Localized month and year label bound by the header toolbar button
                 * @member {String} data.headerText=''
                 */
                headerText: '',
                /**
                 * Formatter producing weekday column headings for the active locale and `dayNameFormat`
                 * @member {Intl.DateTimeFormat|null} data.intlFormatDay=null
                 */
                intlFormatDay: null,
                /**
                 * Upper inclusive `yyyy-mm-dd` selectable date bound
                 * @member {String|null} data.maxValue=null
                 */
                maxValue: null,
                /**
                 * Lower inclusive `yyyy-mm-dd` selectable date bound
                 * @member {String|null} data.minValue=null
                 */
                minValue: null,
                /**
                 * True renders day numbers inside adjacent-month overflow cells
                 * @member {Boolean} data.showDisabledDays=true
                 */
                showDisabledDays: true,
                /**
                 * True keeps Saturday and Sunday columns in the month grid
                 * @member {Boolean} data.showWeekends=true
                 */
                showWeekends: true,
                /**
                 * Committed `yyyy-mm-dd` selection marked `.neo-selected` in `DayViewComponent`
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
