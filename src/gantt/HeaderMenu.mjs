import BaseMenu from '../grid/header/Menu.mjs';
import Catalog  from '../localization/Catalog.mjs';

/**
 * @summary Opt-in Gantt command menu contributing an Add task column submenu beside Columns.
 * @class Neo.gantt.HeaderMenu
 * @extends Neo.grid.header.Menu
 */
class HeaderMenu extends BaseMenu {
    /**
     * Extends the Grid command map with {@link #getAddTaskColumnItems} immediately after `columns`.
     * @member {Object} defaultActions
     * @static
     */
    static defaultActions = {
        ...BaseMenu.defaultActions,
        addTaskColumn: {weight: 45}
    }

    /**
     * @member {Object} i18n English labels and translator context for Gantt commands.
     * @static
     */
    static i18n = {
        'neo.gantt.headerMenu.addTaskColumn': {
            default: 'Add task column',
            context: 'Add an unconfigured task field to this Gantt chart'
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.gantt.HeaderMenu'
         * @protected
         */
        className: 'Neo.gantt.HeaderMenu',
        /**
         * @member {String} ntype='gantt-header-menu'
         * @protected
         */
        ntype: 'gantt-header-menu'
    }

    /**
     * @summary Projects the `addTaskColumn` submenu alongside inherited Grid commands.
     * @param {Object} action The merged definition, including its key
     * @param {Object} ctx    The live invocation, accepted by {@link #isCurrent}
     * @returns {Object[]}
     */
    createActionItems(action, ctx) {
        if (action.key !== 'addTaskColumn') {
            return super.createActionItems(action, ctx)
        }

        let me                                         = this,
            {button, column}                           = ctx,
            {columnOnly, disabled, iconCls, key, text} = action;

        if (columnOnly && !column) return [];

        let items      = me.getAddTaskColumnItems(ctx),
            isDisabled = typeof disabled === 'function'
                ? disabled({grid: me.parent, column, button})
                : Boolean(disabled),
            row        = {
                disabled: isDisabled || !items.length,
                iconCls,
                id      : `${me.opening}-action-${key}`,
                text    : text ?? me.t('neo.gantt.headerMenu.addTaskColumn')
            };

        if (!row.disabled) {
            row.items = items
        }

        return [row]
    }

    /**
     * @summary Builds submenu records for unconfigured addable task columns on the owning Gantt.
     * @param {Object} ctx The live invocation, accepted by {@link #isCurrent}
     * @returns {Object[]}
     */
    getAddTaskColumnItems(ctx) {
        let me      = this,
            gantt   = me.parent,
            addable = gantt?.getAddableColumns?.() || {};

        return Object.entries(addable).map(([key, column]) => {
            let {dataField} = column;

            return {
                handler: record => {
                    let level = me.activeSubMenu;

                    if (
                        level?.store.get(record.id) === record &&
                        me.parent === gantt &&
                        me.isCurrent(ctx) &&
                        gantt.getAddableColumns?.()[key]?.dataField === dataField
                    ) {
                        let focused = level.containsFocus ? level : me.containsFocus ? me : null,
                            target  = me.control;

                        me.invocation = null;
                        me.unmount();
                        gantt.addTaskColumn(key);
                        focused && (target || (ctx.field ? gantt.getButton(ctx.field) : null))
                            ?.focus({preventScroll: true, restoreFrom: focused.id})
                    }
                },
                id  : `${me.opening}-add-${key}`,
                text: column.text || dataField || key
            }
        })
    }
}

Catalog.registerDefaults(HeaderMenu.i18n, 'Neo.gantt.HeaderMenu');

export default Neo.setupClass(HeaderMenu);
