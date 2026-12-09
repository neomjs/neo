import Catalog          from '../localization/Catalog.mjs';
import DateUtil         from '../util/Date.mjs';
import DayViewComponent from './DayViewComponent.mjs';

/**
 * @summary Presents the range selector's shared selection and focus in one rendered month.
 * @class Neo.date.RangeDayViewComponent
 * @extends Neo.date.DayViewComponent
 */
class RangeDayViewComponent extends DayViewComponent {
    /**
     * Accessible date labels for the draft anchor and committed range boundaries.
     * @member {Object} i18n
     * @static
     */
    static i18n = {
        'neo.date.rangeDay.anchor': {context: 'Check-in selected; checkout is still open', default: '{date}, range start, choose an end date', params: ['date']},
        'neo.date.rangeDay.end'   : {context: 'Final date in a committed interval', default: '{date}, range end', params: ['date']},
        'neo.date.rangeDay.single': {context: 'A single date is both endpoints', default: '{date}, range start and end', params: ['date']},
        'neo.date.rangeDay.start' : {context: 'First date in a committed interval', default: '{date}, range start', params: ['date']}
    }

    static config = {
        /**
         * @member {String} className='Neo.date.RangeDayViewComponent'
         * @protected
         */
        className: 'Neo.date.RangeDayViewComponent',
        /**
         * Month, date formatter and shared selection state supplied by the owning selector.
         * @member {Object|null} presentation_=null
         * @protected
         * @reactive
         */
        presentation_: null,
        /**
         * Boundary messages inherited from the range selector. A grid can override individual keys.
         * @member {Object|null} rangeI18nOverrides_=null
         * @protected
         * @reactive
         */
        rangeI18nOverrides_: null,
        /**
         * @member {String} role='grid'
         * @reactive
         */
        role: 'grid',
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {
            'aria-multiselectable': true,
            'data-neo-worker-keys': 'ArrowLeft ArrowRight ArrowUp ArrowDown Home End PageUp PageDown Enter Escape',
            cn                    : []
        }
    }

    /**
     * @summary Moves the grid to its new month or refreshes the existing cells' range state.
     * @param {Object|null} value
     * @protected
     */
    afterSetPresentation(value) {
        let me = this;

        if (value?.month) {
            if (me.currentDate?.getTime() !== value.month.getTime()) {
                me.currentDate = value.month
            } else if (me.isConstructed) {
                me.decorateCells(me.vdom);
                me.update()
            }
        }
    }

    /**
     * @summary Repaints boundary labels when the selector changes its instance overrides.
     * @protected
     */
    afterSetRangeI18nOverrides() {
        if (this.isConstructed) {
            this.onLocaleChange({reason: 'overrides'})
        }
    }

    /**
     * @summary Builds the ordinary month grid before decorating the enabled range cells.
     * @param {Boolean} [silent=false]       True to suppress the update call
     * @param {Object}  [containerEl=vdom]   Target VDOM container node
     */
    createContent(silent=false, containerEl=this.vdom) {
        let me = this;

        super.createContent(true, containerEl);
        me.decorateCells(containerEl);
        !silent && me.update()
    }

    /**
     * @summary Marks the draft or committed interval and assigns the shared day tab stop.
     * @param {Object} grid Month grid VDOM node
     * @protected
     */
    decorateCells(grid) {
        let me           = this,
            presentation = me.presentation,
            activeDate, anchor, boundary, date, day, earliest, end, formatDate, heading, latest, overrides, rangeClasses, selected, start;

        if (!presentation) {
            return
        }

        ({activeDate, anchor, end, formatDate, heading, start} = presentation);

        overrides    = me.rangeI18nOverrides && {...me.rangeI18nOverrides, ...me.i18nOverrides};
        earliest     = anchor && (anchor < activeDate ? anchor : activeDate);
        latest       = anchor && (anchor > activeDate ? anchor : activeDate);
        rangeClasses = ['neo-range-anchor', 'neo-range-day', 'neo-range-end', 'neo-range-preview', 'neo-range-start'];

        grid['aria-label'] = heading;

        for (let row of grid.cn.slice(1)) {
            for (let cell of row.cn) {
                if (cell['aria-disabled'] || cell.removeDom) {
                    continue
                }

                day      = cell.id.split('__').at(-1);
                selected = !anchor && start && day >= start && day <= end;
                date     = formatDate.format(DateUtil.toLocalNoon(day));
                boundary = null;

                cell.cls              = cell.cls.filter(cls => !rangeClasses.includes(cls));
                cell.tabIndex         = day === activeDate ? 0 : -1;
                cell['aria-selected'] = Boolean(selected);

                if (anchor && day >= earliest && day <= latest) {
                    cell.cls.push('neo-range-preview');

                    if (day === anchor) {
                        cell.cls.push('neo-range-anchor');
                        boundary = 'anchor'
                    }
                } else if (selected) {
                    cell.cls.push('neo-range-day');

                    if (start === end) {
                        cell.cls.push('neo-range-start', 'neo-range-end');
                        boundary = 'single'
                    } else if (day === start) {
                        cell.cls.push('neo-range-start');
                        boundary = 'start'
                    } else if (day === end) {
                        cell.cls.push('neo-range-end');
                        boundary = 'end'
                    }
                }

                cell['aria-label'] = date;

                if (boundary) {
                    cell.i18n = {'aria-label': {key: 'neo.date.rangeDay.' + boundary, params: {date}}, overrides}
                } else {
                    delete cell.i18n
                }
            }
        }
    }

    /**
     * @summary Refreshes boundary declarations when the grid overrides a selector-supplied label.
     * @param {Object} payload Locale-provider notification.
     * @protected
     */
    onLocaleChange(payload) {
        if (payload.reason === 'overrides') {
            this.decorateCells(this.vdom)
        }

        super.onLocaleChange(payload)
    }
}

Catalog.registerDefaults(RangeDayViewComponent.i18n, 'Neo.date.RangeDayViewComponent');
export default Neo.setupClass(RangeDayViewComponent);
