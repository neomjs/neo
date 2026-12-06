import HeaderButton from '../grid/header/Button.mjs';

/**
 * @summary The header of a Gantt's add-column cell: a menu of the task columns the chart does not show yet.
 *
 * {@link Neo.gantt.Container#addColumnControl} places it after the task columns. Each time it opens, it rebuilds its
 * items from {@link Neo.gantt.Container#getAddableColumns}, so a column added or removed elsewhere is never offered
 * twice. Picking an item calls {@link Neo.gantt.Container#addTaskColumn}.
 * @class Neo.gantt.AddColumnButton
 * @extends Neo.grid.header.Button
 */
class AddColumnButton extends HeaderButton {
    static config = {
        /**
         * @member {String} className='Neo.gantt.AddColumnButton'
         * @protected
         */
        className: 'Neo.gantt.AddColumnButton',
        /**
         * @member {String} ntype='gantt-add-column-button'
         * @protected
         */
        ntype: 'gantt-add-column-button',
        /**
         * @member {String[]} baseCls=['neo-gantt-add-column','neo-grid-header-button','neo-button']
         */
        baseCls: ['neo-gantt-add-column', 'neo-grid-header-button', 'neo-button'],
        /**
         * @member {Object} menu={cls:['neo-gantt-add-column-menu'],items:[]}
         * @reactive
         */
        menu: {cls: ['neo-gantt-add-column-menu'], items: []},
        /**
         * @member {Boolean} resizable=false
         * @reactive
         */
        resizable: false,
        /**
         * @member {Boolean} sortable=false
         * @reactive
         */
        sortable: false,
        /**
         * @member {String} text='+'
         * @reactive
         */
        text: '+'
    }

    /**
     * @summary Shows the accessible name as the native tooltip too, so the glyph says what it does on hover.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetAriaLabel(value, oldValue) {
        super.afterSetAriaLabel(value, oldValue);

        if (oldValue !== undefined || value) {
            this.changeVdomRootKey('title', value || null)
        }
    }

    /**
     * @summary Rebuilds the menu from the columns the chart can still add, then opens it.
     * @param {Object} data
     * @protected
     */
    onClick(data) {
        this.updateMenu();
        super.onClick(data)
    }

    /**
     * @summary Lists every addable column the chart does not show, or one disabled entry once all are shown.
     */
    updateMenu() {
        const
            me    = this,
            gantt = me.getGridContainer(),
            items = Object.entries(gantt?.getAddableColumns() || {}).map(([key, column]) => ({
                id     : key,
                text   : column.text,
                handler: () => gantt.addTaskColumn(key)
            })),
            apply = list => {
                if (list && !list.isDestroyed && !me.isDestroyed) {
                    list.selectionModel?.deselectAll(true);
                    list.items = items.length ? items : [{id: 'none', text: gantt?.labels.allColumnsShown, disabled: true}]
                }
            };

        if (me.menuList) {
            apply(me.menuList)
        } else {
            me.menuListReady?.then(() => apply(me.menuList))
        }
    }
}

export default Neo.setupClass(AddColumnButton);
