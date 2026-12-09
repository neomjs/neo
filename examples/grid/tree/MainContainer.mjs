import Button        from '../../../src/button/Base.mjs';
import Component     from '../../../src/component/Base.mjs';
import Container     from '../../../src/container/Base.mjs';
import GridContainer from './GridContainer.mjs';
import Viewport      from '../../../src/container/Viewport.mjs';

/**
 * @summary Viewport for the Tree Grid budget roll-up example, pairing a headline/instruction bar,
 * a visible-row count and Expand all / Reset / Theme controls with a full-stage `GridContainer`.
 *
 * @class Neo.examples.grid.tree.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.grid.tree.MainContainer'
         * @protected
         */
        className: 'Neo.examples.grid.tree.MainContainer',
        /**
         * @member {String[]} cls=['neo-examples-grid-tree']
         */
        cls: ['neo-examples-grid-tree'],
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Container,
            cls   : ['tree-grid-toolbar'],
            flex  : 'none',
            layout: {ntype: 'hbox', align: 'center'},
            items : [{
                module  : Component,
                cls     : ['tree-grid-intro'],
                flex    : 1,
                minWidth: 0,
                vdom    : {cn: [
                    {cls: ['tree-grid-title'], text: 'Tree Grid'},
                    {cls: ['tree-grid-instruction'], text: 'Expand a team with its arrow or ArrowRight / ArrowLeft — its seats, budget and spend add up to its department.'}
                ]}
            }, {
                module: Container,
                cls   : ['tree-grid-actions'],
                flex  : 'none',
                layout: {ntype: 'hbox', align: 'center'},
                items : [{
                    module   : Component,
                    cls      : ['tree-grid-count'],
                    reference: 'rowCount',
                    // Mounted with the toolbar, so the first change of the count is announced, without moving focus
                    role: 'status',
                    vdom: {'aria-atomic': 'true', 'aria-live': 'polite'}
                }, {
                    module   : Button,
                    handler  : 'up.onExpandAllClick',
                    iconCls  : 'fa-solid fa-maximize',
                    reference: 'expandAllButton',
                    text     : 'Expand all',
                    ui       : 'ghost'
                }, {
                    module   : Button,
                    disabled : true,
                    handler  : 'up.onResetClick',
                    iconCls  : 'fa-solid fa-rotate-left',
                    reference: 'resetButton',
                    text     : 'Reset',
                    ui       : 'ghost'
                }, {
                    module   : Button,
                    handler  : 'up.onThemeButtonClick',
                    iconCls  : 'fa-solid fa-moon',
                    reference: 'themeButton',
                    text     : 'Dark theme',
                    tooltip  : 'Switch between the light and dark theme',
                    ui       : 'ghost'
                }]
            }]
        }, {
            module   : GridContainer,
            flex     : 1,
            reference: 'treeGrid'
        }],
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'}
    }

    /**
     * @summary Counts the nodes under a parent, collapsed branches included.
     * @param {Neo.data.TreeStore} store
     * @param {String|Number} [parentId='root']
     * @returns {Number}
     */
    countNodes(store, parentId='root') {
        return store.getChildren(parentId).reduce((total, record) => total + 1 + this.countNodes(store, store.getKey(record)), 0)
    }

    /**
     * @summary Releases the page's observations of the grid's Store, which outlives the page.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.getReference('treeGrid')?.store?.un({
            load  : me.syncHierarchyControls,
            mutate: me.syncHierarchyControls,
            sort  : me.syncHierarchyControls,
            scope : me
        });

        super.destroy(...args)
    }

    /**
     * @summary Focuses a toolbar button once its render has landed: a button the click just enabled is still
     * disabled in the DOM until then, and a disabled button does not take focus.
     * @param {Neo.button.Base} button
     * @returns {Promise<void>}
     */
    async focusOnceEnabled(button) {
        await button.promiseUpdate();

        if (!button.disabled) {
            button.focus()
        }
    }

    /**
     * @summary Keeps the row count and the Expand all / Reset buttons in step with the hierarchy, and syncs the theme
     * toggle label to the initial boot theme (`?theme=` or `prefersDarkTheme`).
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        // Expand all, collapse all and a reset load the store, a single row's toggle mutates it, a header click sorts it
        me.getReference('treeGrid').store.on({
            load  : me.syncHierarchyControls,
            mutate: me.syncHierarchyControls,
            sort  : me.syncHierarchyControls,
            scope : me
        });

        me.syncHierarchyControls();
        me.syncThemeButton()
    }

    /**
     * @summary Expands every department and team node so all 52 rows can be inspected at once, then hands focus to
     * Reset: Expand all has nothing left to do and is disabled.
     * @returns {Promise<void>}
     */
    async onExpandAllClick() {
        let me = this;

        me.getReference('treeGrid').store.expandAll();
        await me.focusOnceEnabled(me.getReference('resetButton'))
    }

    /**
     * @summary Restores initial data, clears active sorters, and collapses teams back to the default first-level view,
     * then hands focus to Expand all: Reset has nothing left to do and is disabled.
     * @returns {Promise<void>}
     */
    async onResetClick() {
        let me   = this,
            grid = me.getReference('treeGrid');

        grid.store.resetHierarchy();
        grid.headerToolbar?.items?.forEach(column => {
            if (column.isSorted) {
                column.isSorted = null
            }
        });

        await me.focusOnceEnabled(me.getReference('expandAllButton'))
    }

    /**
     * @summary Switches between `neo-theme-neo-light` and `neo-theme-neo-dark`.
     * @param {Object} [data]
     * @returns {Promise<void>}
     */
    async onThemeButtonClick(data) {
        let me = this;

        await Neo.main.DomAccess.startViewTransition({
            delay   : 100,
            reveal  : {x: data?.clientX, y: data?.clientY},
            windowId: me.windowId
        }).catch(() => {});

        me.theme = me.getTheme() === 'neo-theme-neo-dark' ? 'neo-theme-neo-light' : 'neo-theme-neo-dark';
        me.syncThemeButton()
    }

    /**
     * @summary Writes how many rows are visible, of all rows, disables Expand all while every row is visible, and
     * disables Reset while the hierarchy is in its opening shape: no sort, departments expanded, teams collapsed.
     *
     * Sixteen visible rows alone do not prove that shape: collapsing a department of three teams and expanding a
     * team of three items also leaves sixteen. Every department is visible, so with every department expanded every
     * team is visible too, and the visible rows decide.
     */
    syncHierarchyControls() {
        let me      = this,
            store   = me.getReference('treeGrid').store,
            total   = me.countNodes(store),
            visible = store.getCount();

        me.getReference('rowCount').text = `${visible} of ${total} rows`;
        me.getReference('expandAllButton').disabled = visible === total;
        me.getReference('resetButton').disabled = !store.sorters?.length &&
            store.items.every(record => record.isLeaf || record.collapsed === (record.levelKind === 'Team'))
    }

    /**
     * @summary Updates the theme button icon and label to name the opposite skin.
     */
    syncThemeButton() {
        let dark = this.getTheme() === 'neo-theme-neo-dark';

        this.getReference('themeButton').set({
            iconCls: dark ? 'fa-solid fa-sun' : 'fa-solid fa-moon',
            text   : dark ? 'Light theme' : 'Dark theme'
        })
    }
}

export default Neo.setupClass(MainContainer);
