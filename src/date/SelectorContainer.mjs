import ClassSystemUtil                from '../util/ClassSystem.mjs';
import {isDescriptor, mergeFrom}      from '../core/ConfigSymbols.mjs';
import Container                      from '../container/Base.mjs';
import DateSelectorModel              from '../selection/DateSelectorModel.mjs';
import DayViewComponent               from './DayViewComponent.mjs';
import DateUtil                       from '../util/Date.mjs';
import NeoArray                       from '../util/Array.mjs';
import SelectorContainerStateProvider from './SelectorContainerStateProvider.mjs';
import Toolbar                        from '../toolbar/Base.mjs';

const defaultToday = Symbol('SelectorContainer default day');

/**
 * @summary Composite calendar container pairing a month/year header toolbar with a state-bound `Neo.date.DayViewComponent`.
 *
 * @class Neo.date.SelectorContainer
 * @extends Neo.container.Base
 */
class SelectorContainer extends Container {
    static config = {
        /**
         * @member {String} className='Neo.date.SelectorContainer'
         * @protected
         */
        className: 'Neo.date.SelectorContainer',
        /**
         * @member {String} ntype='date-selector'
         * @protected
         */
        ntype: 'date-selector',
        /**
         * @member {String[]} baseCls=['neo-dateselector','neo-container']
         */
        baseCls: ['neo-dateselector', 'neo-container'],
        /**
         * Date object created on the value config
         * @member {Date|null} currentDate_=null
         * @protected
         * @reactive
         */
        currentDate_: null,
        /**
         * @member {String} dateFormat='Y-m-d'
         */
        dateFormat: 'Y-m-d',
        /**
         * The format of the column headers.
         * Valid values are: narrow, short & long
         * @member {String} dayNameFormat_='short'
         * @reactive
         */
        dayNameFormat_: 'short',
        /**
         * Child configuration merged into the primary `DayViewComponent` item.
         * @member {Object|null} dayViewConfig_=null
         * @reactive
         */
        dayViewConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * Child configuration merged into the header `Toolbar` item.
         * @member {Object|null} headerToolbarConfig_=null
         * @reactive
         */
        headerToolbarConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * @member {Intl.DateTimeFormat|null} intlFormatDay_=null
         * @protected
         * @reactive
         */
        intlFormatDay_: null,
        /**
         * Internal flag to prevent changing the date while change animations are still running
         * @member {Boolean} isUpdating_=false
         * @protected
         * @reactive
         */
        isUpdating_: false,
        /**
         * @member {Object} items
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                'header-toolbar': {
                    module     : Toolbar,
                    [mergeFrom]: 'headerToolbarConfig',
                    cls        : ['neo-header-toolbar'],
                    flex       : 'none',

                    itemDefaults: {
                        ntype: 'button',
                        ui   : 'tertiary'
                    },

                    items: {
                        'prev-button': {
                            handler: 'up.onPrevButtonClick',
                            iconCls: 'fas fa-circle-chevron-left'
                        },
                        'header-button': {
                            bind: {text: data => data.headerText},
                            flex: 1
                        },
                        'next-button': {
                            handler: 'up.onNextButtonClick',
                            iconCls: 'fas fa-circle-chevron-right'
                        }
                    }
                },
                'body-container': {
                    module: Container,
                    layout: 'card',
                    items : {
                        'day-view': {
                            module     : DayViewComponent,
                            [mergeFrom]: 'dayViewConfig'
                        },
                        'day-view-next': {
                            module: DayViewComponent
                        }
                    }
                }
            }
        },
        /**
         * Additional used keys for the selection model
         * @member {Object} keys
         */
        keys: {},
        /**
         * @member {String} locale_=Neo.config.locale
         * @reactive
         */
        locale_: Neo.config.locale,
        /**
         * The last day a click or a key can select, as yyyy-mm-dd, or `null` for no limit
         * @member {String|null} maxValue_=null
         * @reactive
         */
        maxValue_: null,
        /**
         * The first day a click or a key can select, as yyyy-mm-dd, or `null` for no limit
         * @member {String|null} minValue_=null
         * @reactive
         */
        minValue_: null,
        /**
         * Used for wheel events. min value = 1.
         * @member {Number} mouseWheelDelta=1
         */
        mouseWheelDelta: 1,
        /**
         * True to scroll new years in from the top
         * @member {Boolean} scrollNewYearFromTop=false
         */
        scrollNewYearFromTop: false,
        /**
         * Either pass a selection.Model module, an instance or a config object
         * @member {Object|Neo.selection.Model} selectionModel_=null
         * @reactive
         */
        selectionModel_: null,
        /**
         * True to show inner cell & header cell borders
         * @member {Boolean} showCellBorders_=false
         * @reactive
         */
        showCellBorders_: false,
        /**
         * True to show the days of the previous or next month (not selectable)
         * @member {Boolean} showDisabledDays_=true
         * @reactive
         */
        showDisabledDays_: true,
        /**
         * @member {Boolean} showWeekends_=true
         * @reactive
         */
        showWeekends_: true,
        /**
         * @member {Neo.state.Provider} stateProvider=SelectorContainerStateProvider
         * @reactive
         */
        stateProvider: SelectorContainerStateProvider,
        /**
         * True to use sliding animations
         * @member {Boolean} useAnimations=true
         */
        useAnimations: true,
        /**
         * @member {String} value_
         * @reactive
         */
        value_: defaultToday,
        /**
         * 0-6 => Sun-Sat
         * @member {Number} weekStartDay_=0
         * @reactive
         */
        weekStartDay_: 0
    }

    /**
     * Stores the last date change which got triggered while a month / year transition was running
     * @member {Date|null} cachedUpdate=null
     * @protected
     */
    cachedUpdate = null

    /**
     * Convenience shortcut
     * @returns {Neo.date.DayViewComponent|null}
     */
    get dayView() {
        return this.getReference('day-view')
    }

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners({
            click: me.onComponentClick,
            scope: me
        })
    }

    /**
     * Triggered after the currentDate config got changed
     * @param {Date|null} value
     * @param {Date|null} oldValue
     * @protected
     */
    afterSetCurrentDate(value, oldValue) {
        if (value) {
            let me = this;

            if (me.dayView) {
                me.dayView.currentDate = value
            }

            me.syncStateProvider();

            if (oldValue !== undefined) {
                me.fire('dateChange', {
                    component: me,
                    oldValue,
                    value
                })
            }
        }
    }

    /**
     * Triggered after the dayNameFormat config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetDayNameFormat(value, oldValue) {
        this.updateHeaderDays(value, oldValue)
    }

    /**
     * Triggered after the locale config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetLocale(value, oldValue) {
        if (oldValue !== undefined) {
            let me = this;

            me.intlFormatDay = new Intl.DateTimeFormat(value, {weekday: me.dayNameFormat});
            me.syncStateProvider()
        }
    }

    /**
     * Triggered after the maxValue config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetMaxValue(value, oldValue) {
        if (oldValue !== undefined) {
            this.syncStateProvider();
            this.syncSelectionModel()
        }
    }

    /**
     * Triggered after the minValue config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetMinValue(value, oldValue) {
        if (oldValue !== undefined) {
            this.syncStateProvider();
            this.syncSelectionModel()
        }
    }

    /**
     * Triggered after the selectionModel config got changed
     * @param {Neo.selection.Model} value
     * @param {Neo.selection.Model} oldValue
     * @protected
     */
    afterSetSelectionModel(value, oldValue) {
        oldValue !== undefined && value?.register(this)
    }

    /**
     * Triggered after the showCellBorders config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowCellBorders(value, oldValue) {
        let me    = this,
            {cls} = me;

        NeoArray.toggle(cls, 'neo-hide-inner-borders', !value);
        me.cls = cls
    }

    /**
     * Triggered after the showDisabledDays config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowDisabledDays(value, oldValue) {
        oldValue !== undefined && this.syncStateProvider()
    }

    /**
     * Triggered after the showWeekends config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowWeekends(value, oldValue) {
        oldValue !== undefined && this.syncStateProvider()
    }

    /**
     * Triggered after the value config got changed
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetValue(value, oldValue) {
        let me = this;

        me.selectionModel?.clearNavigation?.();

        if (value) {
            if (!me.isUpdating) {
                me.currentDate = DateUtil.toLocalNoon(value);
                me.syncStateProvider();
                me.syncSelectionModel();

                me.fire('change', {
                    component: me,
                    oldValue,
                    value
                })
            } else {
                me.cacheUpdate()
            }
        } else {
            me.syncStateProvider();
            me.syncSelectionModel()
        }
    }

    /**
     * Triggered after the weekStartDay config got changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetWeekStartDay(value, oldValue) {
        oldValue !== undefined && this.syncStateProvider()
    }

    /**
     * Triggered before the dayNameFormat config gets changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetDayNameFormat(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'dayNameFormat', DateUtil.prototype.dayNameFormats)
    }

    /**
     * Triggered before the selectionModel config gets changed.
     * @param {Neo.selection.Model} value
     * @param {Neo.selection.Model} oldValue
     * @protected
     */
    beforeSetSelectionModel(value, oldValue) {
        oldValue && oldValue.destroy();

        return ClassSystemUtil.beforeSetInstance(value, DateSelectorModel)
    }

    /**
     * @summary Resolves the initial local-day default and normalizes explicit `Date` values.
     * @param {Date|String|Symbol|null} value
     * @param {String|null} oldValue
     * @returns {String|null}
     * @protected
     */
    beforeSetValue(value, oldValue) {
        if (value === defaultToday) {
            return DateUtil.convertToyyyymmdd(new Date())
        }

        if (Neo.typeOf(value) === 'Date') {
            return DateUtil.convertToyyyymmdd(value)
        }

        return value
    }

    /**
     * Triggered before the weekStartDay config gets changed
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    beforeSetWeekStartDay(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'weekStartDay', DateUtil.prototype.weekStartDays)
    }

    /**
     * Stores the last date change which could not get applied while a transition was running
     * @param {Date} [date=this.currentDate]
     * @protected
     */
    cacheUpdate(date=this.currentDate) {
        this.cachedUpdate = date
    }

    /**
     * @summary Advances or rewinds the selected month while clamping to the target month's length and `[minValue, maxValue]`.
     * @param {Number} increment
     */
    changeMonth(increment) {
        let me   = this,
            date = DateUtil.shiftMonth({date: me.currentDate, step: increment});

        me.value = DateUtil.convertToyyyymmdd(me.clampDateToBounds(date))
    }

    /**
     * @summary Clamps a `Date` instance into `[minValue, maxValue]` when either bound is configured.
     * @param {Date} date
     * @returns {Date}
     * @protected
     */
    clampDateToBounds(date) {
        let me      = this,
            target  = DateUtil.toLocalNoon(date),
            maxDate = me.maxValue && DateUtil.toLocalNoon(me.maxValue),
            minDate = me.minValue && DateUtil.toLocalNoon(me.minValue);

        if (minDate && target < minDate) {
            return minDate
        }

        if (maxDate && target > maxDate) {
            return maxDate
        }

        return date
    }

    /**
     * @summary Destroys the owned selection model before tearing down the date selector container.
     * @param {...*} args
     */
    destroy(...args) {
        this.selectionModel?.destroy?.();
        super.destroy(...args)
    }

    /**
     * @summary Formats the displayed month and year for the header toolbar button.
     * @returns {String}
     * @protected
     */
    formatHeaderText() {
        return this.currentDate
            ? new Intl.DateTimeFormat(this.locale, {month: 'long', year: 'numeric'}).format(this.currentDate)
            : ''
    }

    /**
     * @summary Delegates cell DOM id construction to the active `DayViewComponent` for `DateSelectorModel` navigation.
     * @param {Number|String} year
     * @param {Number|String} month
     * @param {Number|String} day
     * @returns {String}
     */
    getCellId(year, month, day) {
        return this.dayView.getCellId(year, month, day)
    }

    /**
     * @summary Resolves day-cell VDOM nodes inside the active `DayViewComponent` before falling back to container VDOM.
     * @param {String} id
     * @returns {Object|null}
     */
    getVdomChild(id) {
        return this.dayView?.getVdomChild(id) || super.getVdomChild(id)
    }

    /**
     * @summary Reports whether a date falls outside `minValue` or `maxValue`.
     * @param {Date|String|null} value
     * @returns {Boolean}
     */
    isDateDisabled(value) {
        if (!value) {
            return true
        }

        let me   = this,
            date = DateUtil.toLocalNoon(value),
            maxDate, minDate;

        if (Number.isNaN(date.getTime())) {
            return true
        }

        maxDate = me.maxValue && DateUtil.toLocalNoon(me.maxValue);
        minDate = me.minValue && DateUtil.toLocalNoon(me.minValue);

        return Boolean(maxDate && date > maxDate || minDate && date < minDate)
    }

    /**
     * @summary Updates the displayed month when `DateSelectorModel` previews an uncommitted keyboard destination.
     * @param {Date} date
     */
    navigateToDate(date) {
        if (!this.isDateDisabled(date)) {
            this.currentDate = date
        }
    }

    /**
     * @summary Commits an enabled day cell clicked inside the `DayViewComponent`.
     * @param {Object} data
     * @protected
     */
    onComponentClick(data) {
        let cellNode = data.path?.find(node => node.cls?.includes('neo-cell') && !node.cls.includes('neo-disabled'));

        if (cellNode?.id?.includes('__')) {
            this.selectDate(cellNode.id.split('__')[1])
        }
    }

    /**
     * @summary Initializes weekday formatting, registers the selection model, and pushes initial state to child views.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.intlFormatDay = new Intl.DateTimeFormat(me.locale, {weekday: me.dayNameFormat});
        me.selectionModel?.register(me);
        me.syncStateProvider(true);

        if (me.dayView && me.currentDate) {
            me.dayView.currentDate = me.currentDate
        }

        me.syncSelectionModel()
    }

    /**
     * @param {Object} data
     */
    onNextButtonClick(data) {
        this.changeMonth(1)
    }

    /**
     * @param {Object} data
     */
    onPrevButtonClick(data) {
        this.changeMonth(-1)
    }

    /**
     * @param {String[]} items
     */
    onSelect(items) {
        let value = items[0]?.split('__')[1];

        if (value && !this.isDateDisabled(value)) {
            this.value = value
        }
    }

    /**
     * @summary Commits an enabled `yyyy-mm-dd` date string and notifies listeners even when re-confirming on Enter.
     * @param {String} value
     */
    selectDate(value) {
        let me = this;

        if (me.isDateDisabled(value)) {
            return
        }

        if (me.value === value) {
            me.afterSetValue(value, null)
        } else {
            me.value = value
        }
    }

    /**
     * @summary Synchronizes the selection model's tracked cell ID with the active `DayViewComponent` and `value`.
     * @protected
     */
    syncSelectionModel() {
        let me = this;

        if (me.selectionModel && me.dayView) {
            me.selectionModel.items = me.value && !me.isDateDisabled(me.value)
                ? [`${me.dayView.id}__${me.value}`]
                : []
        }
    }

    /**
     * @summary Publishes container configs and formatted header text into `SelectorContainerStateProvider`.
     * @param {Boolean} [force=false] True during `onConstructed` before `isConstructed` flips.
     * @protected
     */
    syncStateProvider(force=false) {
        let me = this;

        if (force || me.isConstructed) {
            me.setState({
                headerText      : me.formatHeaderText(),
                intlFormatDay   : me.intlFormatDay,
                maxValue        : me.maxValue,
                minValue        : me.minValue,
                showDisabledDays: me.showDisabledDays,
                showWeekends    : me.showWeekends,
                value           : me.value,
                weekStartDay    : me.weekStartDay
            })
        }
    }

    /**
     * @param {String} value
     * @param {String} oldValue
     * @param {Boolean} [silent=false]
     */
    updateHeaderDays(value, oldValue, silent=false) {
        let me = this;

        me.intlFormatDay = new Intl.DateTimeFormat(me.locale, {weekday: value});

        if (oldValue !== undefined) {
            me.syncStateProvider();
            !silent && me.update()
        }
    }
}

/**
 * Fires after `value` changed, at creation too. Setting it to null fires nothing.
 * @event change
 * @param {Object}                     data
 * @param {Neo.date.SelectorContainer} data.component
 * @param {String|null|undefined}      data.oldValue  Undefined at creation
 * @param {String}                     data.value     yyyy-mm-dd
 */

/**
 * Fires after the day the calendar shows as current changed: with each value change, before `change`, and at creation.
 * With `selectionModel.selectOnNavigate: false` the arrow keys fire it too, before a day is selected.
 * @event dateChange
 * @param {Object}                     data
 * @param {Neo.date.SelectorContainer} data.component
 * @param {Date|null}                  data.oldValue  Null at creation
 * @param {Date}                       data.value
 */

/**
 * Fires when a click or a key selects a day, once `value` holds it. Code which sets `value` fires only
 * `change`.
 * @event select
 * @param {Object}   data
 * @param {String[]} data.records   The same as `selection`, a day has no record
 * @param {String[]} data.selection The DOM id of the day, which ends with the date as yyyy-mm-dd
 */

export default Neo.setupClass(SelectorContainer);
