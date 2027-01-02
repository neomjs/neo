import DateUtil from '../util/Date.mjs';
import Model    from './Model.mjs';

/**
 * @summary Navigates calendar days with immediate selection or an uncommitted destination selected on Enter.
 *
 * @class Neo.selection.DateSelectorModel
 * @extends Neo.selection.Model
 * @summary Navigates calendar days with immediate selection or an uncommitted destination selected on Enter.
 */
class DateSelectorModel extends Model {
    static config = {
        /**
         * @member {String} className='Neo.selection.DateSelectorModel'
         * @protected
         */
        className: 'Neo.selection.DateSelectorModel',
        /**
         * @member {String} ntype='selection-dateselectormodel'
         * @protected
         */
        ntype: 'selection-dateselectormodel',
        /**
         * @member {String} navigationCls='neo-navigated'
         */
        navigationCls: 'neo-navigated',
        /**
         * The uncommitted keyboard destination; selection items remain committed.
         * @member {String|null} navigationId=null
         * @protected
         */
        navigationId: null,
        /**
         * True selects on arrow navigation; false highlights a destination and commits on Enter.
         * @member {Boolean} selectOnNavigate=true
         */
        selectOnNavigate: true,
        /**
         * true to stay inside the same column when navigating up or downwards
         * @member {Boolean} stayInColumn=false
         */
        stayInColumn: false,
        /**
         * true to stay inside the current month when navigating with the arrow keys,
         * false to walk into adjacent months and years.
         * @member {Boolean} stayInMonth=true
         */
        stayInMonth: true
    }

    /**
     * @summary Writes the selection annotations and roving `tabIndex` onto one resolved vdom node.
     * @param {Object|null} node a vdom node resolved via `view.getVdomChild()`
     * @param {String} [selectedCls]
     * @protected
     */
    annotateItem(node, selectedCls) {
        super.annotateItem(node, selectedCls);

        if (node && !this.navigationId) {
            node.tabIndex = 0
        }
    }

    /**
     * @summary Removes the temporary keyboard annotation when a selection replaces it.
     */
    clearNavigation() {
        let me = this;

        if (me.navigationId) {
            let {view} = me,
                node   = view.getVdomChild(me.navigationId),
                selectedNode;

            if (node) {
                node.cls      = node.cls.filter(cls => cls !== me.navigationCls);
                node.tabIndex = me.isSelected(me.navigationId) ? 0 : -1
            }

            me.navigationId = null;

            selectedNode = me.items[0] && view.getVdomChild(me.items[0]);

            if (selectedNode) {
                selectedNode.tabIndex = 0
            }

            view.update()
        }
    }

    /**
     * @summary Removes the selection annotations and resets roving `tabIndex` on one resolved vdom node.
     * @param {Object|null} node a vdom node resolved via `view.getVdomChild()`
     * @param {String} [selectedCls]
     * @protected
     */
    deannotateItem(node, selectedCls) {
        super.deannotateItem(node, selectedCls);

        if (node && node.id !== this.navigationId) {
            node.tabIndex = -1
        }
    }

    /**
     * @summary Reads the uncommitted destination first when navigation and selection are separate.
     * @param {Object} data
     * @returns {Date}
     */
    getCellDate(data) {
        let me           = this,
            selection    = me.getSelection(),
            navigationId = !me.selectOnNavigate && me.navigationId,
            idArray;

        if (navigationId) {
            idArray = navigationId.split('__')
        } else if (selection[0]) {
            idArray = selection[0].split('__')
        } else {
            idArray = data.path[0].id.split('__')
        }

        return DateUtil.toLocalNoon(idArray[1])
    }

    /**
     * @summary Routes arrow movement to committed selection or to the view's uncommitted date display.
     * @param {String} id
     * @protected
     */
    navigate(id) {
        let me = this;

        if (me.selectOnNavigate) {
            me.select(id)
        } else {
            me.navigationId = id;
            me.view.navigateToDate(DateUtil.toLocalNoon(id.split('__')[1]))
        }
    }

    /**
     * @param {Object} data
     */
    onKeyDownDown(data) {
        this.onNavKeyRow(data, 7)
    }

    /**
     * @summary Commits the active or navigated day cell on Enter, including an unchanged initial day in an empty
     * field's picker, without hijacking the header's buttons or month / year label.
     * @param {Object} data
     */
    onKeyDownEnter(data) {
        let me       = this,
            inHeader = data.path?.some(node => node.cls?.includes('neo-dateselector-header'));

        if (!inHeader) {
            let targetId = data.path?.[0]?.cls?.includes('neo-cell') ? data.path[0].id : null,
                id       = (!me.selectOnNavigate && me.navigationId) || me.items[0] || targetId;

            id && me.view.selectDate(id.split('__')[1])
        }
    }

    /**
     * @param {Object} data
     */
    onKeyDownLeft(data) {
        this.onNavKeyColumn(data, -1)
    }

    /**
     * @param {Object} data
     */
    onKeyDownRight(data) {
        this.onNavKeyColumn(data, 1)
    }

    /**
     * @param {Object} data
     */
    onKeyDownUp(data) {
        this.onNavKeyRow(data, -7)
    }

    /**
     * @summary Wraps within the current month when `stayInMonth` is `true`, or walks into adjacent months/years when
     * `false`, staying put when the step or destination falls on a disabled day.
     * @param {Object} data
     * @param {Number} step
     */
    onNavKeyColumn(data, step) {
        let me           = this,
            cellDate     = me.getCellDate(data),
            stepDate     = DateUtil.clone(cellDate),
            initialMonth = cellDate.getMonth(),
            initialYear  = cellDate.getFullYear(),
            {view}       = me,
            daysInMonth, id, newDay, targetDate;

        stepDate.setDate(stepDate.getDate() + step);

        if (me.stayInMonth) {
            daysInMonth = DateUtil.getDaysInMonth(cellDate);
            newDay      = (cellDate.getDate() + step) % daysInMonth;
            newDay      = newDay === 0 ? daysInMonth : newDay;
            targetDate  = DateUtil.clone(cellDate);
            targetDate.setDate(newDay)
        } else {
            cellDate   = stepDate;
            newDay     = cellDate.getDate();
            targetDate = cellDate
        }

        if (view.isDateDisabled?.(stepDate) || view.isDateDisabled?.(targetDate)) {
            return
        }

        id = view.getCellId(cellDate.getFullYear(), cellDate.getMonth() + 1, newDay);

        me.navigate(id);

        if (me.selectOnNavigate && cellDate.getMonth() === initialMonth && cellDate.getFullYear() === initialYear) {
            view.focus(id)
        }
    }

    /**
     * @summary Folds back into the current month when `stayInMonth` is `true`, or walks into adjacent months/years when
     * `false`, staying put when the step or destination falls on a disabled day.
     * @param {Object} data
     * @param {Number} step
     */
    onNavKeyRow(data, step) {
        let me           = this,
            cellDate     = me.getCellDate(data),
            stepDate     = DateUtil.clone(cellDate),
            initialMonth = cellDate.getMonth(),
            initialYear  = cellDate.getFullYear(),
            {view}       = me,
            daysInMonth, id, newDay, targetDate;

        stepDate.setDate(stepDate.getDate() + step);

        if (me.stayInMonth) {
            daysInMonth = DateUtil.getDaysInMonth(cellDate);
            newDay      = cellDate.getDate() + step;

            if (newDay > daysInMonth) {
                if (!me.stayInColumn) {
                    newDay += 1
                }

                while (newDay > 7) {
                    newDay -= step
                }
            } else if (newDay < 1) {
                if (!me.stayInColumn) {
                    newDay -= 1
                }

                while (newDay < daysInMonth - 6) {
                    newDay -= step
                }
            }

            targetDate = DateUtil.clone(cellDate);
            targetDate.setDate(newDay)
        } else {
            cellDate   = stepDate;
            newDay     = cellDate.getDate();
            targetDate = cellDate
        }

        if (view.isDateDisabled?.(stepDate) || view.isDateDisabled?.(targetDate)) {
            return
        }

        id = view.getCellId(cellDate.getFullYear(), cellDate.getMonth() + 1, newDay);

        me.navigate(id);

        if (me.selectOnNavigate && cellDate.getMonth() === initialMonth && cellDate.getFullYear() === initialYear) {
            view.focus(id)
        }
    }

    /**
     * @param {Neo.component.Base} component
     */
    register(component) {
        super.register(component);

        let scope  = {scope: this.id},
            {view} = this;

        view.keys?._keys.push(
            {fn: 'onKeyDownDown'  ,key: 'Down'  ,...scope},
            {fn: 'onKeyDownEnter' ,key: 'Enter' ,...scope},
            {fn: 'onKeyDownLeft'  ,key: 'Left'  ,...scope},
            {fn: 'onKeyDownRight' ,key: 'Right' ,...scope},
            {fn: 'onKeyDownUp'    ,key: 'Up'    ,...scope}
        )
    }

    /**
     * @summary Refuses selection of disabled calendar days before delegating to `Neo.selection.Model#select`.
     * @param {Object|Object[]|String[]} items
     * @param {Object[]|String[]} [itemCollection=this.items]
     * @param {String} [selectedCls]
     */
    select(items, itemCollection=this.items, selectedCls) {
        let target  = Array.isArray(items) ? items[0] : items,
            dateStr = Neo.isString(target) && target.includes('__') ? target.split('__')[1] : null;

        if (dateStr && this.view?.isDateDisabled?.(dateStr)) {
            return
        }

        super.select(items, itemCollection, selectedCls)
    }

    /**
     * @returns {Object}
     */
    toJSON() {
        let me = this;

        return {
            ...super.toJSON(),
            navigationCls   : me.navigationCls,
            selectOnNavigate: me.selectOnNavigate,
            stayInColumn    : me.stayInColumn,
            stayInMonth     : me.stayInMonth
        }
    }

    /**
     *
     */
    unregister() {
        let scope  = {scope: this.id},
            {view} = this;

        view.keys?.removeKeys([
            {fn: 'onKeyDownDown'  ,key: 'Down'  ,...scope},
            {fn: 'onKeyDownEnter' ,key: 'Enter' ,...scope},
            {fn: 'onKeyDownLeft'  ,key: 'Left'  ,...scope},
            {fn: 'onKeyDownRight' ,key: 'Right' ,...scope},
            {fn: 'onKeyDownUp'    ,key: 'Up'    ,...scope}
        ]);

        super.unregister()
    }
}

export default Neo.setupClass(DateSelectorModel);
