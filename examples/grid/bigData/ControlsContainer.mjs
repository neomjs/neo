import * as selection from '../../../src/selection/grid/_export.mjs';
import CheckBox       from '../../../src/form/field/CheckBox.mjs';
import ComboBox       from '../../../src/form/field/ComboBox.mjs';
import Container      from '../../../src/container/Base.mjs';
import MainStore      from './MainStore.mjs';
import Radio          from '../../../src/form/field/Radio.mjs';
import TabContainer   from '../../../src/tab/Container.mjs';

/**
 * @class Neo.examples.grid.bigData.ControlsContainer
 * @extends Neo.container.Base
 */
class ControlsContainer extends Container {
    /**
     * We need to add a 1-frame delay here. Rationale: the change events trigger huge computational logic.
     * We need to ensure that a ComboBox list selection first updates the field input value node,
     * and then continues with the grid update, to maintain a great UX.
     * @member {Object} delayable
     * @static
     */
    static delayable = {
        onAmountColumnsChange    : {type: 'buffer', timer: 15},
        onAmountRowsChange       : {type: 'buffer', timer: 15},
        onBufferColumnRangeChange: {type: 'buffer', timer: 15},
        onBufferRowRangeChange   : {type: 'buffer', timer: 15}
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.grid.bigData.ControlsContainer'
         * @protected
         */
        className: 'Neo.examples.grid.bigData.ControlsContainer',
        /**
         * @member {String[]} cls=['neo-examples-bigdata-controls-container']
         * @reactive
         */
        cls: ['neo-examples-bigdata-controls-container'],
        /**
         * Controls whether the Settings panel is expanded.
         * @member {Boolean} expanded_=false
         * @reactive
         */
        expanded_: false,
        /**
         * @member {Object[]} items
         */
        items: [{
            ntype    : 'button',
            cls      : ['controls-container-button'],
            handler  : 'up.onControlsToggleButtonClick',
            iconCls  : 'fas fa-bars',
            reference: 'controls-toggle-button',
            vdom     : {
                'aria-expanded': 'false',
                'aria-label'   : 'Toggle Settings'
            }
        }, {
            module        : TabContainer,
            cls           : ['neo-examples-bigdata-controls-container-content'],
            dragResortable: true,
            reference     : 'content',
            vdom          : {inert: true},

            headerToolbar: {
                sortZoneConfig: {
                    adjustItemRectsToParent: true
                }
            },

            items: [{
                module: Container,
                header: {text: 'Settings'},
                layout: 'vbox',

                itemDefaults: {
                    module      : ComboBox,
                    clearable   : false,
                    displayField: 'id',
                    editable    : false
                },

                items: [{
                    labelText : 'Amount Rows',
                    labelWidth: 120,
                    listeners : {change: 'up.onAmountRowsChange'},
                    store     : MainStore.amountRowsOptions.map(String),
                    value     : '20000',
                    width     : 200
                }, {
                    labelText : 'Amount Columns',
                    labelWidth: 145,
                    listeners : {change: 'up.onAmountColumnsChange'},
                    store     : MainStore.amountColumnsOptions.map(String),
                    value     : '50',
                    width     : 200
                }, {
                    labelText : 'Buffer Rows',
                    labelWidth: 145,
                    listeners : {change: 'up.onBufferRowRangeChange'},
                    store     : ['0', '3', '5', '10', '25', '50'],
                    value     : '5',
                    width     : 200
                }, {
                    labelText : 'Buffer Columns',
                    labelWidth: 145,
                    listeners : {change: 'up.onBufferColumnRangeChange'},
                    store     : ['0', '3', '5', '10', '20'],
                    value     : '3',
                    width     : 200
                }, {
                    module    : Radio,
                    checked   : true,
                    labelText : 'Theme',
                    labelWidth: 70,
                    listeners : {change: 'up.onThemeRadioChange'},
                    name      : 'theme',
                    reference : 'theme-dark-radio',
                    style     : {marginTop: '2em'},
                    value     : 'neo-theme-dark',
                    valueLabel: 'Dark'
                }, {
                    module    : Radio,
                    labelText : '',
                    labelWidth: 70,
                    listeners : {change: 'up.onThemeRadioChange'},
                    name      : 'theme',
                    reference : 'theme-light-radio',
                    style     : {marginTop: '.3em'},
                    value     : 'neo-theme-light',
                    valueLabel: 'Light'
                }, {
                    module    : CheckBox,
                    hideLabel : true,
                    listeners : {change: 'up.onColumnMenuChange'},
                    reference : 'column-menu',
                    style     : {marginTop: '2em'},
                    valueLabel: 'Column menus'
                }, {
                    ntype: 'label',
                    style: {marginTop: '2em'},
                    text : 'Filters'
                }, {
                    ntype     : 'textfield',
                    clearable : true,
                    editable  : true,
                    labelText : 'Firstname',
                    labelWidth: 90,
                    listeners : {change: 'up.onFilterFieldChange'},
                    name      : 'firstname',
                    style     : {marginTop: '.3em'},
                    width     : 200
                }, {
                    ntype     : 'textfield',
                    clearable : true,
                    editable  : true,
                    labelText : 'Lastname',
                    labelWidth: 90,
                    listeners : {change: 'up.onFilterFieldChange'},
                    name      : 'lastname',
                    width     : 200
                }]
            }, {
                module: Container,
                header: {text: 'Selection'},
                layout: 'vbox',

                itemDefaults: {
                    module        : Radio,
                    hideLabel     : true,
                    hideValueLabel: false,
                    labelText     : '',
                    listeners     : {change: 'up.onSelectionModelChange'},
                    name          : 'selectionModel',
                    style         : {marginTop: '.3em'},
                    width         : 200
                },

                items: [{
                    ntype: 'label',
                    style: {marginTop: 0},
                    text : 'Pick the Selection Model'
                }, {
                    style         : {marginTop: '1em'},
                    selectionModel: selection.CellModel,
                    valueLabel    : 'Cell'
                }, {
                    selectionModel: selection.ColumnModel,
                    valueLabel    : 'Column'
                }, {
                    checked       : true,
                    selectionModel: selection.RowModel,
                    valueLabel    : 'Row'
                }, {
                    selectionModel: selection.CellColumnModel,
                    valueLabel    : 'Cell & Column'
                }, {
                    selectionModel: selection.CellRowModel,
                    valueLabel    : 'Cell & Row'
                }, {
                    selectionModel: selection.CellColumnRowModel,
                    valueLabel    : 'Cell & Column & Row'
                }]
            }]
        }],
        /**
         * @member {Object} keys={Escape:'onKeyDownEscape'}
         * @reactive
         */
        keys: {
            Escape: 'onKeyDownEscape'
        },
        /**
         * @member {Object} layout={ntype:'vbox'}
         * @reactive
         */
        layout: {ntype: 'fit'},
        /**
         * @member {String} tag='aside'
         * @reactive
         */
        tag: 'aside'
    }

    /**
     * @member {Boolean} firstFiltering=true
     */
    firstFiltering = true

    get grid() {
        return this.parent.getItem('grid')
    }

    /**
     * @summary Synchronizes panel classes, parent reservation class, toggle ARIA state, content inertness, and focus.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetExpanded(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && me.isConstructed) {
            me.syncExpandedState(value, oldValue)
        }
    }

    /**
     * @param {Object} data
     */
    async onAmountColumnsChange(data) {
        if (data.oldValue) {
            let me = this;

            me.grid.isLoading = 'Is Loading';
            await me.timeout(5);
            me.grid.amountColumns = parseInt(data.value.id)
        }
    }

    /**
     * @param {Object} data
     */
    async onAmountRowsChange(data) {
        if (data.oldValue) {
            let me = this;

            me.grid.isLoading = 'Is Loading';
            await me.timeout(5);
            me.grid.store.amountRows = parseInt(data.value.id)
        }
    }

    /**
     * @param {Object} data
     */
    onBufferColumnRangeChange(data) {
        if (data.oldValue) {
            this.grid.body.bufferColumnRange = parseInt(data.value.id)
        }
    }

    /**
     * @param {Object} data
     */
    onBufferRowRangeChange(data) {
        if (data.oldValue) {
            this.grid.view.bufferRowRange = parseInt(data.value.id)
        }
    }

    /**
     * @param {Object} data
     * @param {Boolean} data.value
     */
    onColumnMenuChange({value}) {
        this.grid.columnMenu = value
    }

    /**
     * @summary Toggles the authoritative `expanded` state for the Settings panel.
     */
    onControlsToggleButtonClick() {
        this.expanded = !this.expanded
    }

    onConstructed() {
        super.onConstructed();

        let me     = this,
            {grid} = me;

        // The checkbox mirrors the grid, never a default of its own
        me.getItem('column-menu').checked = grid.columnMenu;

        if (me.parent) {
            me.observeConfig(me.parent, 'theme', () => me.syncThemeRadios())
        }

        me.syncExpandedState(me.expanded, false);
        me.syncThemeRadios();

        grid.on('columnMenuChange', me.onGridColumnMenuChange, me)
    }

    /**
     * @summary Aligns the Settings theme radio buttons with the parent viewport's active theme.
     */
    syncThemeRadios() {
        let me     = this,
            theme  = me.parent?.getTheme() || me.getTheme(),
            target = me.getReference(theme === 'neo-theme-light' ? 'theme-light-radio' : 'theme-dark-radio');

        if (target && !target.checked) {
            target.checked = true
        }
    }

    /**
     * @param {Object} data
     */
    async onFilterFieldChange(data) {
        let me = this;

        if (me.firstFiltering) {
            me.firstFiltering = false;
            me.grid.isLoading = 'Is Loading';
            await me.timeout(5);
        }

        me.grid.store.getFilter(data.component.name).value = data.value;
        me.grid.isLoading = false
    }

    /**
     * Keeps the checkbox in line when the grid's columnMenu changes elsewhere, e.g. through the Neural Link.
     * @param {Object} data
     * @param {Boolean} data.value
     */
    onGridColumnMenuChange({value}) {
        this.getItem('column-menu').checked = value
    }

    /**
     * @summary Collapses the Settings panel on Escape and returns focus to the toggle button.
     */
    onKeyDownEscape() {
        let me = this;

        if (me.expanded) {
            me.expanded = false;
            me.getReference('controls-toggle-button')?.focus()
        }
    }

    /**
     * @param {Object} data
     */
    onSelectionModelChange(data) {
        this.grid.view.selectionModel = data.component.selectionModel
    }

    /**
     * @summary Applies the expanded state to CSS classes, ARIA attributes, content `inert`, and focus restoration.
     * @param {Boolean} expanded
     * @param {Boolean} wasExpanded
     * @protected
     */
    syncExpandedState(expanded, wasExpanded) {
        let me           = this,
            content      = me.getReference('content'),
            toggleButton = me.getReference('controls-toggle-button'),
            shouldReturn = Boolean(wasExpanded && !expanded && content?.containsFocus);

        if (me.isDestroyed || me.isDestroying) {
            return
        }

        me.toggleCls('neo-expanded', expanded);
        me.parent?.toggleCls('neo-controls-expanded', expanded);

        if (toggleButton) {
            toggleButton.vdom['aria-expanded'] = String(expanded);

            if (content?.id) {
                toggleButton.vdom['aria-controls'] = content.id
            }

            toggleButton.update()
        }

        if (content) {
            if (expanded) {
                delete content.vdom.inert
            } else {
                content.vdom.inert = true
            }

            content.update()
        }

        if (shouldReturn) {
            toggleButton?.focus()
        }
    }
}

export default Neo.setupClass(ControlsContainer);
