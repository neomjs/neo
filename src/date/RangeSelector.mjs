import Button                    from '../button/Base.mjs';
import Catalog                   from '../localization/Catalog.mjs';
import Component                 from '../component/Base.mjs';
import Container                 from '../container/Base.mjs';
import DateUtil                  from '../util/Date.mjs';
import {isDescriptor, mergeFrom} from '../core/ConfigSymbols.mjs';
import RangeDayViewComponent     from './RangeDayViewComponent.mjs';
import StateProvider             from '../state/Provider.mjs';

/**
 * @summary Selects two civil dates while sharing one draft and keyboard focus target across visible months.
 * @class Neo.date.RangeSelector
 * @extends Neo.container.Base
 */
class RangeSelector extends Container {
    /**
     * English defaults for the range group and its calendar navigation.
     * @member {Object} i18n
     * @static
     */
    static i18n = {
        'neo.date.rangeSelector.label'   : {context: 'Accessible name for the range selector', default: 'Date range'},
        'neo.date.rangeSelector.next'    : {context: 'Move the displayed calendar forward a month', default: 'Next month'},
        'neo.date.rangeSelector.previous': {context: 'Move the displayed calendar back a month', default: 'Previous month'}
    }

    static config = {
        /**
         * @member {String} className='Neo.date.RangeSelector'
         * @protected
         */
        className: 'Neo.date.RangeSelector',
        /**
         * @member {String} ntype='date-range-selector'
         * @protected
         */
        ntype: 'date-range-selector',
        /**
         * Reuses the existing day-grid structure and theme variables.
         * @member {String[]} additionalThemeFiles=['Neo.date.SelectorContainer']
         */
        additionalThemeFiles: ['Neo.date.SelectorContainer'],
        /**
         * Whether choosing the draft anchor again commits a one-day range.
         * @member {Boolean} allowEqualEndpoints_=true
         * @reactive
         */
        allowEqualEndpoints_: true,
        /**
         * @member {String[]} baseCls=['neo-dateselector','neo-range-selector','neo-container']
         */
        baseCls: ['neo-dateselector', 'neo-range-selector', 'neo-container'],
        /**
         * Writing direction override. Null follows the surrounding document or component.
         * @member {String|null} direction_=null
         * @reactive
         */
        direction_: null,
        /**
         * Whether an earlier second choice orders the endpoints or starts a new draft.
         * @member {String} earlierSelectionMode_='order'
         * @reactive
         */
        earlierSelectionMode_: 'order',
        /**
         * Initial focused date as yyyy-mm-dd. Defaults to the range start or today.
         * @member {String|null} initialDate=null
         */
        initialDate: null,
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                navigation: {
                    module: Container,
                    cls   : ['neo-range-navigation'],
                    flex  : 'none',
                    layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
                    items : {
                        previous: {module: Button, handler: 'up.onPreviousMonth'},
                        next    : {module: Button, handler: 'up.onNextMonth'}
                    }
                },
                months: {
                    module: Container,
                    cls   : ['neo-range-months'],
                    flex  : 'none',
                    layout: {ntype: 'hbox', align: 'stretch', wrap: 'wrap'},
                    items : {
                        first: {
                            module: Container,
                            cls   : ['neo-range-month'],
                            flex  : '1 1 16rem',
                            layout: {ntype: 'vbox', align: 'stretch'},
                            items : {
                                title    : {module: Component, bind: {text: 'firstHeading'}, cls: ['neo-range-heading'], flex: 'none'},
                                firstGrid: {
                                    module     : RangeDayViewComponent,
                                    [mergeFrom]: 'monthGridConfig',
                                    bind       : {presentation: 'firstGrid'},
                                    flex       : 'none'
                                }
                            }
                        },
                        second: {
                            module: Container,
                            bind  : {hidden: data => !data.showSecondMonth},
                            cls   : ['neo-range-month'],
                            flex  : '1 1 16rem',
                            layout: {ntype: 'vbox', align: 'stretch'},
                            items : {
                                title     : {module: Component, bind: {text: 'secondHeading'}, cls: ['neo-range-heading'], flex: 'none'},
                                secondGrid: {
                                    module     : RangeDayViewComponent,
                                    [mergeFrom]: 'monthGridConfig',
                                    bind       : {presentation: 'secondGrid'},
                                    flex       : 'none'
                                }
                            }
                        }
                    }
                }
            }
        },
        /**
         * @member {Object} keys
         * @reactive
         */
        keys: {
            DOWN    : 'onDayKey',
            END     : 'onDayKey',
            ENTER   : 'onDayKey',
            ESCAPE  : 'onDayKey',
            HOME    : 'onDayKey',
            LEFT    : 'onDayKey',
            PAGEDOWN: 'onDayKey',
            PAGEUP  : 'onDayKey',
            RIGHT   : 'onDayKey',
            UP      : 'onDayKey'
        },
        /**
         * Explicit locale for calendar dates. Null follows the owning locale provider, or en-US when unattached.
         * @member {String|null} locale_=null
         * @reactive
         */
        locale_: null,
        /**
         * @member {Boolean} localized=true
         * @reactive
         */
        localized: true,
        /**
         * Presentation overrides merged onto each month grid.
         * @member {Object|null} monthGridConfig_=null
         * @reactive
         */
        monthGridConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * @member {String} role='group'
         * @reactive
         */
        role: 'group',
        /**
         * @member {Object} stateProvider
         * @reactive
         */
        stateProvider: {
            module: StateProvider,
            data  : {
                firstGrid       : {},
                firstHeading    : '',
                intlFormatDay   : null,
                secondGrid      : {},
                secondHeading   : '',
                showDisabledDays: false,
                showSecondMonth : false,
                value           : null,
                weekStartDay    : 1
            }
        },
        /**
         * Committed inclusive civil dates, ordered as {start, end}. Use null to clear.
         * @member {Object|null} value_=null
         * @reactive
         */
        value_: null,
        /**
         * Number of adjacent month grids to display, either 1 or 2.
         * @member {Number} visibleMonths_=1
         * @reactive
         */
        visibleMonths_: 1,
        /**
         * First weekday displayed, 0 (Sunday) through 6 (Saturday).
         * @member {Number} weekStartDay_=1
         * @reactive
         */
        weekStartDay_: 1,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {cn: []}
    }

    /**
     * @member {String|null} activeDate=null
     * @protected
     */
    activeDate = null
    /**
     * @member {String|null} anchor=null
     * @protected
     */
    anchor = null
    /**
     * @member {Intl.DateTimeFormat|null} dayFormatter=null
     * @protected
     */
    dayFormatter = null
    /**
     * @member {Date|null} firstMonth=null
     * @protected
     */
    firstMonth = null
    /**
     * Last captions written by the selector, used to preserve consumer customizations.
     * @member {Object} localeLabels={}
     * @protected
     */
    localeLabels = {}
    /**
     * @member {Intl.DateTimeFormat|null} monthFormatter=null
     * @protected
     */
    monthFormatter = null
    /**
     * The old DOM focus target while repeated keyboard moves await a rendered target.
     * @member {String|null} navigationSource=null
     * @protected
     */
    navigationSource = null
    /**
     * @member {Intl.DateTimeFormat|null} weekdayFormatter=null
     * @protected
     */
    weekdayFormatter = null

    /**
     * @summary Registers delegated events on the range region.
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners({click: me.onDayClick, scope: me})
    }

    /**
     * @summary Sets the range region's direction for both layout and focus movement.
     * @param {String|null} value
     * @protected
     */
    afterSetDirection(value) {
        this.changeVdomRootKey('dir', value)
    }

    /**
     * @summary Rebuilds the accessible and visible date labels for the new locale.
     * @protected
     */
    afterSetLocale() {
        let me = this;

        if (me.isConstructed) {
            me.createFormatters();
            me.syncMonths()
        }
    }

    /**
     * @summary Publishes the committed range after a user selection or config change.
     * @protected
     */
    afterSetValue() {
        let me = this;

        if (me.isConstructed) {
            me.anchor = null;
            me.publishSelection()
        }
    }

    /**
     * @summary Keeps the active date visible when the number of grids changes.
     * @protected
     */
    afterSetVisibleMonths() {
        let me = this,
            focused, history, previous;

        if (me.isConstructed) {
            previous = me.firstMonth;
            history  = Neo.manager.Focus?.history?.[me.windowId]?.[0];
            focused  = me.containsFocus && history && me.getDayCell(history.data);

            if (focused) {
                me.activeDate = focused.id.split('__').at(-1)
            }

            me.revealDate(me.activeDate);
            me.syncMonths();

            if (focused && previous !== me.firstMonth) {
                me.focusRenderedDay(me.activeDate, focused.id)
            }
        }
    }

    /**
     * @summary Refreshes weekday headings and alignment in both month grids.
     * @protected
     */
    afterSetWeekStartDay() {
        this.isConstructed && this.syncMonths()
    }

    /**
     * @param {String|null} value
     * @returns {String|null|undefined}
     * @protected
     */
    beforeSetDirection(value) {
        return value === null || value === 'ltr' || value === 'rtl' ? value : undefined
    }

    /**
     * @param {String} value
     * @returns {String|undefined}
     * @protected
     */
    beforeSetEarlierSelectionMode(value) {
        return value === 'order' || value === 'reanchor' ? value : undefined
    }

    /**
     * @summary Normalizes a pair to chronological order and rejects invalid civil dates.
     * @param {Object|null} value
     * @returns {Object|null|undefined}
     * @protected
     */
    beforeSetValue(value) {
        let me = this,
            end, start;

        if (value === null) {
            return null
        }

        ({end, start} = value || {});

        if (me.parseDate(start) && me.parseDate(end)) {
            return start <= end ? {end, start} : {end: start, start: end}
        }
    }

    /**
     * @param {Number} value
     * @returns {Number|undefined}
     * @protected
     */
    beforeSetVisibleMonths(value) {
        return value === 1 || value === 2 ? value : undefined
    }

    /**
     * @param {Number} value
     * @param {Number} oldValue
     * @returns {Number|undefined}
     * @protected
     */
    beforeSetWeekStartDay(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'weekStartDay', DateUtil.prototype.weekStartDays)
    }

    /**
     * @summary Clears the pending and committed dates without changing the displayed months.
     */
    clear() {
        let me = this;

        if (me.value) {
            me.value = null
        } else {
            me.anchor = null;
            me.publishSelection()
        }
    }

    /**
     * @summary Caches one formatter of each kind per locale.
     * @protected
     */
    createFormatters() {
        let me     = this,
            locale = me.locale ?? me.getLocaleProvider()?.getLocale() ?? 'en-US';

        me.setSilent({
            dayFormatter    : new Intl.DateTimeFormat(locale, {dateStyle: 'full'}),
            monthFormatter  : new Intl.DateTimeFormat(locale, {month: 'long', year: 'numeric'}),
            weekdayFormatter: new Intl.DateTimeFormat(locale, {weekday: 'short'})
        })
    }

    /**
     * @summary Focuses the rendered day only while navigation is current and the user has not left the grids.
     * @param {String} target        Target ISO civil date (yyyy-mm-dd)
     * @param {String} [restoreFrom] Previous DOM node id to restore focus from
     * @protected
     */
    async focusRenderedDay(target, restoreFrom) {
        let me = this,
            first, grid, leave, pending, removed;

        await me.promiseUpdate();

        if (me.isDestroyed || me.activeDate !== target) {
            return
        }

        pending = Neo.manager.Focus?.pendingFocusOut?.[me.windowId];
        leave   = pending?.componentPath?.includes(me.id);
        removed = leave && pending.data?.removedNodeId;

        if (restoreFrom || me.containsFocus && (!leave || removed)) {
            first = target.slice(0, 7) === DateUtil.convertToyyyymmdd(me.firstMonth).slice(0, 7);
            grid  = me.getReference(first ? 'firstGrid' : 'secondGrid');

            if (grid) {
                await Neo.main.DomAccess.focus({
                    id         : grid.id + '__' + target,
                    modality   : 'keyboard',
                    restoreFrom: restoreFrom || removed || undefined,
                    windowId   : me.windowId
                })
            }
        }
    }

    /**
     * @summary Resolves an enabled cell belonging to either visible month.
     * @param {Object} data DOM event payload containing composed path
     * @returns {Object|undefined}
     * @protected
     */
    getDayCell(data) {
        let me    = this,
            first = me.getReference('firstGrid'),
            next  = me.getReference('secondGrid'),
            cell  = data.path?.find(node => node.cls?.includes('neo-cell') && !node.cls.includes('neo-disabled'));

        if (cell?.id?.startsWith(first?.id + '__') || cell?.id?.startsWith(next?.id + '__')) {
            return cell
        }
    }

    /**
     * @summary Reads inherited writing direction for physical horizontal navigation.
     * @returns {Promise<String>}
     * @protected
     */
    async getWritingDirection() {
        let me = this,
            styles;

        if (me.direction) {
            return me.direction
        }

        styles = await Neo.main.DomAccess.getComputedStyle({id: me.id, style: 'direction', windowId: me.windowId})
            .catch(() => null);

        return me.direction ?? styles?.direction ?? 'ltr'
    }

    /**
     * @summary Sets the first visible month and its first active date.
     * @protected
     */
    onConstructed() {
        super.onConstructed();

        let me   = this,
            date = me.parseDate(me.initialDate) ?? me.parseDate(me.value?.start) ?? DateUtil.toLocalNoon(new Date());

        me.activeDate = DateUtil.convertToyyyymmdd(date);
        me.firstMonth = me.shiftMonth({date, day: 1, step: 0});
        me.syncLocaleText();
        me.createFormatters();
        me.syncMonths()
    }

    /**
     * @param {Object} data Click event payload
     * @protected
     */
    onDayClick(data) {
        let cell = this.getDayCell(data);

        cell && this.selectDate(cell.id.split('__').at(-1))
    }

    /**
     * @summary Handles grid keys within this range selector and restores focus after rendering.
     * @param {Object} data Keydown event payload
     * @protected
     */
    async onDayKey(data) {
        let me     = this,
            target = me.getDayCell(data),
            cell, date, direction, from, horizontal, key, next, step, weekday;

        if (!target || data.altKey || data.ctrlKey || data.metaKey || data.shiftKey) {
            return
        }

        ({key} = data);
        cell   = target.id.split('__').at(-1);
        from   = me.navigationSource === cell ? me.activeDate : cell;

        if (key === 'Enter') {
            me.selectDate(from);
            return
        }

        if (key === 'Escape') {
            if (me.anchor) {
                me.anchor = null;
                me.publishSelection()
            }

            return
        }

        horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
        direction  = horizontal && await me.getWritingDirection() === 'rtl' ? -1 : 1;

        if (me.isDestroyed) {
            return
        }

        date    = DateUtil.toLocalNoon(me.navigationSource === cell ? me.activeDate : cell);
        weekday = (date.getDay() - me.weekStartDay + 7) % 7;
        step    = {
            ArrowDown : 7,
            ArrowLeft : -direction,
            ArrowRight: direction,
            ArrowUp   : -7,
            End       : 6 - weekday,
            Home      : -weekday
        }[key];

        if (step === undefined) {
            date = me.shiftMonth({date, step: key === 'PageUp' ? -1 : 1})
        } else {
            date.setDate(date.getDate() + step)
        }

        next = DateUtil.convertToyyyymmdd(date);

        if (!me.parseDate(next)) {
            return
        }

        me.activeDate       = next;
        me.navigationSource = cell;
        me.revealDate(next);
        me.syncMonths();
        await me.focusRenderedDay(next);

        if (!me.isDestroyed && me.activeDate === next && me.navigationSource === cell) {
            me.navigationSource = null
        }
    }

    /**
     * @summary Refreshes captions, inherited date formats and the month grids' boundary overrides.
     * @param {Object} payload Locale-provider notification.
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);

        let me = this;

        if (me.isConstructed) {
            me.syncLocaleText();

            if (me.locale == null && ['locale', 'owner', 'parent'].includes(payload.reason)) {
                me.createFormatters();
                me.syncMonths()
            }
        }
    }

    /**
     * @protected
     */
    onNextMonth() {
        this.pageMonth(1)
    }

    /**
     * @protected
     */
    onPreviousMonth() {
        this.pageMonth(-1)
    }

    /**
     * @summary Advances the visible window and retains draft and committed selection.
     * @param {Number} step Signed month delta (+1 or -1)
     * @protected
     */
    pageMonth(step) {
        let me    = this,
            month = me.shiftMonth({date: me.firstMonth, day: 1, step}),
            date  = me.shiftMonth({date: DateUtil.toLocalNoon(me.activeDate), step}),
            key   = DateUtil.convertToyyyymmdd(date);

        if (me.parseDate(key) && me.parseDate(DateUtil.convertToyyyymmdd(me.shiftMonth({date: month, day: 1, step: me.visibleMonths - 1})))) {
            me.setSilent({
                activeDate      : key,
                firstMonth      : month,
                navigationSource: null
            });
            me.syncMonths()
        }
    }

    /**
     * @summary Validates a canonical four-digit ISO civil day against the local calendar.
     * @param {String} value Candidate yyyy-mm-dd date string
     * @returns {Date|null}
     * @protected
     */
    parseDate(value) {
        let date;

        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
            return null
        }

        date = DateUtil.toLocalNoon(value);

        return !Number.isNaN(date.getTime()) && DateUtil.convertToyyyymmdd(date) === value ? date : null
    }

    /**
     * @summary Updates both grids and reports the selection snapshot to the consumer.
     * @protected
     */
    publishSelection() {
        let me = this;

        me.syncMonths();
        me.fire('selectionChange', {anchor: me.anchor, value: me.value})
    }

    /**
     * @summary Moves the visible window only when the focused date is outside it.
     * @param {String} date Target ISO civil date (yyyy-mm-dd)
     * @protected
     */
    revealDate(date) {
        let me   = this,
            day  = DateUtil.toLocalNoon(date),
            next = me.shiftMonth({date: me.firstMonth, day: 1, step: me.visibleMonths});

        if (day < me.firstMonth) {
            me.firstMonth = me.shiftMonth({date: day, day: 1, step: 0})
        } else if (day >= next) {
            me.firstMonth = me.shiftMonth({date: day, day: 1, step: 1 - me.visibleMonths})
        }
    }

    /**
     * @summary Anchors the next selection or commits a range ending at the chosen date.
     * @param {String} date Chosen ISO civil date (yyyy-mm-dd)
     * @protected
     */
    selectDate(date) {
        let me       = this,
            {anchor} = me,
            value;

        me.activeDate       = date;
        me.navigationSource = null;

        if (!anchor || date < anchor && me.earlierSelectionMode === 'reanchor') {
            me.anchor = date;
            me.publishSelection()
        } else if (date === anchor && !me.allowEqualEndpoints) {
            me.syncMonths()
        } else {
            value     = date < anchor ? {end: anchor, start: date} : {end: date, start: anchor};
            me.anchor = null;

            if (Neo.isEqual(value, me.value)) {
                me.publishSelection()
            } else {
                me.value = value
            }
        }
    }

    /**
     * @summary Shifts a local civil date by months, clamping the day to the destination month.
     * @param {Object} data
     * @param {Date}   data.date                 Base civil date
     * @param {Number} [data.day=date.getDate()] Preferred day-of-month to preserve
     * @param {Number} data.step                 Signed month offset
     * @returns {Date}
     * @protected
     */
    shiftMonth({date, day=date.getDate(), step}) {
        let target = DateUtil.clone(date);

        target.setDate(1);
        target.setMonth(target.getMonth() + step);
        target.setDate(Math.min(day, DateUtil.getDaysInMonth(target)));

        return target
    }

    /**
     * @summary Updates only captions still owned by the selector, leaving custom labels and bindings in control.
     * @protected
     */
    syncLocaleText() {
        let me       = this,
            previous = me.localeLabels,
            nav      = me.getItem('navigation'),
            button, grid;

        if (me.vdom['aria-label'] === previous.label) {
            previous.label = me.t('neo.date.rangeSelector.label');
            me.changeVdomRootKey('aria-label', previous.label)
        }

        for (let key of ['previous', 'next']) {
            button = nav?.getItem(key);

            if (button && !button.bind?.text && button.text === (previous[key] ?? null)) {
                previous[key] = me.t('neo.date.rangeSelector.' + key);
                button.text   = previous[key]
            }
        }

        for (let key of ['firstGrid', 'secondGrid']) {
            grid = me.getReference(key);

            if (grid) {
                grid.rangeI18nOverrides = me.i18nOverrides
            }
        }
    }

    /**
     * @summary Supplies both month grids from the same draft, committed range and focus snapshot.
     * @protected
     */
    syncMonths() {
        let me = this,
            firstHeading, month, second, secondHeading, shared, value, visibleMonths, weekStartDay;

        if (me.firstMonth) {
            ({value, visibleMonths, weekStartDay} = me);
            month         = me.firstMonth;
            second        = me.shiftMonth({date: month, day: 1, step: 1});
            firstHeading  = me.monthFormatter.format(month);
            secondHeading = me.monthFormatter.format(second);
            shared        = {
                activeDate: me.activeDate,
                anchor    : me.anchor,
                end       : value?.end ?? null,
                formatDate: me.dayFormatter,
                start     : value?.start ?? null
            };

            me.getStateProvider().setDataAtSameLevel({
                firstGrid      : {...shared, heading: firstHeading,  month},
                firstHeading,
                intlFormatDay  : me.weekdayFormatter,
                secondGrid     : {...shared, heading: secondHeading, month: second},
                secondHeading,
                showSecondMonth: visibleMonths === 2,
                weekStartDay
            })
        }
    }
}

Catalog.registerDefaults(RangeSelector.i18n, 'Neo.date.RangeSelector');
/**
 * Fires when a range gets picked, changed or cleared, and after the first of its two days. Code which writes `value`
 * fires it too, not at creation.
 * @event selectionChange
 * @param {Object}      data
 * @param {String|null} data.anchor The first day, while the second one is missing
 * @param {Object|null} data.value  `{start, end}` as yyyy-mm-dd. While `anchor` is set it still holds the range from
 * before
 */

export default Neo.setupClass(RangeSelector);
