import BaseMenu from '../../../src/grid/header/Menu.mjs';

/**
 * @summary Adds a view-wide command that restores the complete issue layout.
 * @class Neo.examples.grid.issues.HeaderMenu
 * @extends Neo.grid.header.Menu
 */
class HeaderMenu extends BaseMenu {
    /**
     * @member {Object} defaultActions
     * @static
     */
    static defaultActions = {
        ...BaseMenu.defaultActions,
        restoreAll: {text: 'Show all columns', weight: 60, handler: 'up.showAllIssueColumns',
            disabled: ({grid}) => grid.columns.items.every(column => !column.hidden)}
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.grid.issues.HeaderMenu'
         * @protected
         */
        className: 'Neo.examples.grid.issues.HeaderMenu'
    }
}

export default Neo.setupClass(HeaderMenu);
