import Button from '../button/Base.mjs';

/**
 * @summary A menu button that adds hidden task columns to a {@link Neo.gantt.Container} without adding a body column.
 *
 * Place it inside any application toolbar with an explicit {@link #gantt} binding (component instance, id, or
 * ancestor `reference`), or let {@link Neo.gantt.Container#addColumnControl} mount it in a standalone chrome bar
 * outside the ARIA grid. Each open rebuilds the menu from {@link Neo.gantt.Container#getAddableColumns}, and both
 * item selection and `Escape` return focus to this persistent button.
 * @class Neo.gantt.AddColumnButton
 * @extends Neo.button.Base
 */
class AddColumnButton extends Button {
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
         * @member {String[]} baseCls=['neo-gantt-add-column','neo-button']
         */
        baseCls: ['neo-gantt-add-column', 'neo-button'],
        /**
         * Target Gantt chart instance, component id, or ancestor `reference`. When null, falls back to the nearest
         * ancestor `gantt` container so standalone chrome works without cross-targeting sibling charts.
         * @member {Neo.gantt.Container|String|null} gantt_=null
         * @reactive
         */
        gantt_: null,
        /**
         * Opts into `Neo.button.Base#syncToneUiCls` so toned appearances reuse `neo-button-<ui>` while untoned
         * buttons preserve their subclass-only fallback styling.
         * @member {Boolean} mapToneUiCls=true
         * @protected
         */
        mapToneUiCls: true,
        /**
         * @member {Object} menu={cls:['neo-gantt-add-column-menu'],items:[]}
         * @reactive
         */
        menu: {
            cls  : ['neo-gantt-add-column-menu'],
            items: []
        },
        /**
         * Button label; defaults to `'Add column'` and follows `gantt.labels.addColumn` unless overridden.
         * @member {String} text
         * @reactive
         */
        text: 'Add column',
        /**
         * @member {String} ui='ghost'
         * @reactive
         */
        ui: 'ghost',
        /**
         * @member {Boolean} useRippleEffect=false
         * @reactive
         */
        useRippleEffect: false
    }

    /**
     * Tracks the floating menu list currently wired for `Escape` focus return.
     * @member {Neo.menu.List|null} boundMenuList=null
     * @protected
     */
    boundMenuList = null
    /**
     * Increments on every menu build or target rebind to fence stale async menu writes.
     * @member {Number} menuGeneration=0
     * @protected
     */
    menuGeneration = 0
    /**
     * True while {@link #syncLabel} writes the chart's default label so {@link #afterSetText} keeps following it.
     * @member {Boolean} #syncingLabel=false
     * @private
     */
    #syncingLabel = false
    /**
     * True unless the caller configured custom button text, allowing `gantt.labels.addColumn` to drive the label.
     * @member {Boolean} usesDefaultLabel=true
     * @protected
     */
    usesDefaultLabel = true

    /**
     * @param {Object} config
     */
    construct(config) {
        this.usesDefaultLabel = !config?.text;
        super.construct(config)
    }

    /**
     * @summary Dismisses any stale menu and syncs the button label when the explicit Gantt target changes.
     * @param {Neo.gantt.Container|String|null} value
     * @param {Neo.gantt.Container|String|null} oldValue
     * @protected
     */
    afterSetGantt(value, oldValue) {
        let me = this;

        if (oldValue !== undefined) {
            me.menuGeneration++;

            if (me.menuList && !me.menuList.isDestroyed) {
                me.menuList.hidden = true;
                me.menuList.items  = []
            }
        }

        if (oldValue !== undefined || value) {
            me.syncLabel()
        }
    }

    /**
     * @summary Syncs the button label once mounted so sibling `gantt` references can resolve.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        if (value) {
            this.syncLabel()
        }
    }

    /**
     * @summary Records an explicit runtime text change so subsequent chart rebinds preserve the authored label.
     * @param {Object[]|String|null} value    The new button label
     * @param {Object[]|String|null} oldValue The previous button label
     * @protected
     */
    afterSetText(value, oldValue) {
        let me = this;

        if (oldValue !== undefined && !me.#syncingLabel) {
            me.usesDefaultLabel = !value;

            if (value === null) {
                me.syncLabel();

                if (me.text) {
                    return
                }
            }
        }

        super.afterSetText(value, oldValue)
    }

    /**
     * @summary Attaches `Escape` focus return once to the current floating menu list.
     * @param {Neo.menu.List} list
     * @protected
     */
    bindMenuFocusReturn(list) {
        let me = this;

        if (list && me.boundMenuList !== list) {
            me.boundMenuList = list;
            list.addDomListeners({keydown: me.onMenuKeyDown, scope: me})
        }
    }

    /**
     * @summary Reports the resolved Gantt label as the default `text` only while this button follows the chart.
     *
     * Explicit `text` (even `'Add column'`) uses a `null` baseline so {@link #toConfig} keeps the authored choice
     * across chart switches and round-trips.
     * @param {Object} [config] What the owner's default says about this instance
     * @returns {Object}
     * @protected
     */
    getBlueprintBaseline(config) {
        let me       = this,
            baseline = super.getBlueprintBaseline(config);

        if (!config || !Object.hasOwn(config, 'text')) {
            baseline.text = me.usesDefaultLabel
                ? me.resolveGantt()?.labels?.addColumn || me.constructor.config.text
                : null
        }

        return baseline
    }

    /**
     * @summary Returns `null` for `text` while following the chart's default label so replay restores default tracking instead of an explicit override.
     * @param {String} key Property being captured or checked for replay
     * @returns {*}
     * @protected
     */
    getReplayValue(key) {
        if (key === 'text' && this.usesDefaultLabel) {
            return null
        }

        return this[key]
    }

    /**
     * @summary Rebuilds the menu from the target chart's unshown columns, then opens it.
     * @param {Object} data
     * @protected
     */
    onClick(data) {
        this.syncLabel();
        this.updateMenu();
        super.onClick(data)
    }

    /**
     * @summary Syncs the button label once constructed if the target chart already exists.
     */
    onConstructed() {
        super.onConstructed();
        this.syncLabel()
    }

    /**
     * @summary Returns focus to the button when `Escape` dismisses its floating menu.
     * @param {Object} data
     * @protected
     */
    onMenuKeyDown(data) {
        if (data?.key === 'Escape' && !this.isDestroyed) {
            this.focus()
        }
    }

    /**
     * @summary Resolves the bound {@link Neo.gantt.Container} without cross-targeting sibling charts.
     * @returns {Neo.gantt.Container|null}
     */
    resolveGantt() {
        let me     = this,
            target = me.gantt;

        if (target && typeof target === 'object' && !Array.isArray(target)) {
            return target.isDestroyed ? null : target
        }

        if (Neo.isString(target)) {
            let component = Neo.getComponent(target);

            if (component) {
                return component.isDestroyed ? null : component
            }

            let parent = me.parent;

            while (parent) {
                let referenced = parent.getReference?.(target);

                if (referenced) {
                    return referenced.isDestroyed ? null : referenced
                }

                parent = parent.parent
            }

            return null
        }

        return me.up('gantt') || null
    }

    /**
     * @summary Appends the chosen column on the target chart and restores focus to this button.
     * @param {Object}                   data
     * @param {String|null}              [data.expectedDataField=null] Expected `dataField` for stale-click guard
     * @param {Neo.gantt.Container|null} [data.expectedGantt=null]     Expected target chart for stale-click guard
     * @param {String}                   data.key                      Addable column key
     * @returns {Boolean}
     */
    selectColumn({expectedDataField=null, expectedGantt=null, key}={}) {
        let me    = this,
            gantt = me.resolveGantt();

        if (!gantt || (expectedGantt && gantt !== expectedGantt)) {
            return false
        }

        if (expectedDataField && gantt.getAddableColumns?.()[key]?.dataField !== expectedDataField) {
            return false
        }

        let added = Boolean(gantt.addTaskColumn(key));

        if (!me.isDestroyed) {
            me.focus()
        }

        return added
    }

    /**
     * @summary Syncs button text from the target chart's `labels.addColumn` unless custom text was configured.
     * @protected
     */
    syncLabel() {
        let me    = this,
            label = me.resolveGantt()?.labels?.addColumn || me.constructor.config.text;

        if (label && me.usesDefaultLabel) {
            me.#syncingLabel = true;
            try {
                me.text = label
            } finally {
                me.#syncingLabel = false
            }
        }
    }

    /**
     * @summary Lists every addable column the target chart does not show, or one disabled entry once all are shown.
     */
    updateMenu() {
        let me         = this,
            generation = ++me.menuGeneration,
            gantt      = me.resolveGantt(),
            items      = Object.entries(gantt?.getAddableColumns() || {}).map(([key, column]) => ({
                id     : key,
                text   : column.text,
                handler: () => me.selectColumn({expectedDataField: column.dataField, expectedGantt: gantt, key})
            })),
            apply      = list => {
                if (generation === me.menuGeneration && list && !list.isDestroyed && !me.isDestroyed) {
                    me.bindMenuFocusReturn(list);
                    list.selectionModel?.deselectAll(true);
                    list.items = items.length ? items : [{
                        id      : 'none',
                        text    : gantt?.labels?.allColumnsShown || 'All columns shown',
                        disabled: true
                    }]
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
