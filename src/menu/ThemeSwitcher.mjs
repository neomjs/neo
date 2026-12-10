import Catalog          from '../localization/Catalog.mjs';
import {declaredScheme} from '../util/Theme.mjs';
import List             from './List.mjs';
import SearchFilter     from '../collection/SearchFilter.mjs';

/**
 * @summary Animated grid of radio choices in the theme picker.
 *
 * Each miniature uses four paints from the built theme catalog, including when that theme has not
 * been loaded in the window.
 *
 * @class Neo.menu.ThemeSwitcher
 * @extends Neo.menu.List
 * @private
 */
class ThemeSwitcher extends List {
    /**
     * English default for an unresolved preview.
     * @member {Object} i18n
     * @static
     */
    static i18n = {
        'neo.menu.themePicker.previewUnavailable': {
            context: 'Theme card whose colors could not be resolved',
            default: 'Preview unavailable'
        }
    }

    static config = {
        /**
         * @member {String} className='Neo.menu.ThemeSwitcher'
         * @protected
         */
        className: 'Neo.menu.ThemeSwitcher',
        /**
         * @member {Boolean} animate=true
         * @reactive
         */
        animate: true,
        /**
         * Identifies the picker card layout.
         * @member {String[]} cls=['neo-themepicker-cards']
         * @reactive
         */
        cls: ['neo-themepicker-cards'],
        /**
         * @member {Number} itemHeight=86
         * @reactive
         */
        itemHeight: 86,
        /**
         * @member {Boolean} localized=true
         * @reactive
         */
        localized: true,
        /**
         * Fluid card widths and filter timing.
         * @member {Object} pluginAnimateConfig
         */
        pluginAnimateConfig: {
            itemMargin        : 8,
            minItemWidth      : 140,
            transitionDuration: 400,
            useOwnerStyles    : true
        },
        /**
         * @member {Boolean} showSubMenuOnHover=false
         */
        showSubMenuOnHover: false
    }

    /**
     * The worker knows the current columns and immediately filtered membership.
     * @member {Object} navigator
     */
    navigator = {workerKeys: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']}
    /**
     * Pointer event payload carried through item activation.
     * @member {Object|null} #pointer=null
     * @private
     */
    #pointer = null

    /**
     * @summary Fluid list geometry determines the number of rows the surrounding popup needs.
     * @protected
     */
    afterSetItemWidth() {
        this.parent?.syncSize?.()
    }

    /**
     * @summary The radio state of one theme, independent of filters or transient keyboard focus.
     * @param {String} id Theme identifier
     * @returns {Object} ARIA checked/busy state attributes
     */
    choiceState(id) {
        let button = this.parent?.parentComponent;

        return {
            'aria-busy'   : id === button?.loadingTheme ? 'true' : null,
            'aria-checked': String(id === button?.activeTheme)
        }
    }

    /**
     * @summary Projects the effective theme and the loading choice independently of transient menu focus.
     * @param {Object} record            Store record for the theme option
     * @param {Number} index             Record index
     * @param {Number} [poolIndex=index] Pool slot index
     * @returns {Object|null}
     * @protected
     */
    createItem(record, index, poolIndex=index) {
        let item = super.createItem(record, index, poolIndex);

        if (item) {
            delete item['aria-selected'];
            item.role             = 'menuitemradio';
            item['aria-label']    = record.text;
            item['data-theme-id'] = record.id;
            Object.assign(item, this.choiceState(record.id))
        }

        return item
    }

    /**
     * @summary Renders a common sample of canvas, surface, ink and accent, so every theme can be compared at a glance.
     * @param {Object} record Theme option.
     * @returns {Object[]}
     */
    createItemContent(record) {
        let colors = Neo.cssMap?.fileInfo?.previews?.[record.id];

        return [
            colors ? {
                'aria-hidden': 'true',
                cls          : ['neo-themepicker-card-sample'],
                style        : {
                    '--neo-themepicker-sample-accent' : colors.accent,
                    '--neo-themepicker-sample-canvas' : colors.canvas,
                    '--neo-themepicker-sample-ink'    : colors.ink,
                    '--neo-themepicker-sample-surface': colors.surface
                },
                cn: [{
                    cls: ['neo-themepicker-card-window'],
                    cn : [
                        {cls: ['neo-themepicker-card-rail']},
                        {cls: ['neo-themepicker-card-sheet'], cn: [{tag: 'i'}, {tag: 'i'}, {tag: 'b'}]}
                    ]
                }]
            } : {
                cls : ['neo-themepicker-card-unavailable'],
                i18n: {text: 'neo.menu.themePicker.previewUnavailable'}
            },
            {cls: ['neo-themepicker-card-label'], text: record.text}
        ]
    }

    /**
     * @summary Selects a focus target from the filtered records while other cards are still moving.
     * @param {Object}   data      Keydown event payload
     * @param {String}   data.key  Pressed key name
     * @param {Object[]} data.path Composed event target path
     */
    onCardKey({key, path}) {
        let me = this,
            columns, current, last, node, store, target, targets;

        if (!me.navigator.workerKeys.includes(key)) {
            return
        }

        node = path[me.getInteractiveItemIndex(path)];

        if (!node) {
            return
        }

        store   = me.store;
        current = store.indexOf(store.get(me.getItemRecordId(node.id)));
        last    = store.getCount() - 1;
        columns = me.getPlugin('list-animate')?.columns || 1;

        if (current < 0 || last < 0) {
            return
        }

        targets = {
            ArrowDown : current + columns,
            ArrowLeft : current - 1,
            ArrowRight: current + 1,
            ArrowUp   : current - columns,
            End       : last,
            Home      : 0
        };

        target = store.getAt(Math.max(0, Math.min(last, targets[key])));
        me.focus(me.getItemId(me.getRecordId(target)))
    }

    /**
     * @summary Maps physical arrow keys onto the painted card grid.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.addDomListeners({keydown: {bubble: true, fn: me.onCardKey, scope: me}})
    }

    /**
     * @summary Carries the pointer origin through the standard menu's shared pointer/Enter dispatch.
     * @param {Object} node Clicked item VDOM node
     * @param {Object} data Pointer event payload
     * @protected
     */
    onItemClick(node, data) {
        let me = this;

        me.#pointer = data;

        try {
            super.onItemClick(node, data)
        } finally {
            me.#pointer = null
        }
    }

    /**
     * @summary Applies the chosen theme before the standard leaf command closes the menu.
     * @param {String} nodeId Focused item DOM node id
     * @protected
     */
    onKeyDownEnter(nodeId) {
        let me     = this,
            record = nodeId && me.store.get(me.getItemRecordId(nodeId));

        if (record) {
            me.parent.choose(record.id, me.#pointer)
        }
    }

    /**
     * @summary Escape anywhere in the card grid closes its popup.
     */
    onKeyDownEscape() {
        this.parent.onDismiss()
    }

    /**
     * @summary Updates selection markers on existing cards without disturbing an in-flight filter animation.
     */
    refreshSelection() {
        let me = this,
            record;

        for (let row of me.getVdomRoot().cn || []) {
            if (!row?.id) {
                continue
            }

            record = me.store.get(me.getItemRecordId(row.id));

            if (record) {
                Object.assign(row, me.choiceState(record.id))
            }
        }

        me.update()
    }

    /**
     * @summary Writes only the picker's named Store contribution.
     *
     * A replacement Store or filter list acquires a missing contribution on its next active query,
     * preserving the caller's filters.
     *
     * @param {String} ownerRole Filter ownership role key
     * @param {String} value     Filter query or color scheme value
     */
    setPickerFilter(ownerRole, value) {
        let store    = this.store,
            query    = ownerRole === 'theme-query',
            property = query ? null : 'id',
            filter   = store.getFilter(property, ownerRole),
            config;

        if (filter) {
            filter.value = value
        } else if (query ? value : value !== 'all') {
            config = query
                ? {fields: ['id', 'text'], module: SearchFilter}
                : {filterBy: ({item, value}) => value !== 'all' && declaredScheme(item.id) !== value};

            store.filters = [...store.filters, {...config, ownerRole, property, value}]
        }
    }

    /**
     * @summary Takes fading cards out of hit testing and the accessibility tree immediately.
     *
     * A query can restore the same node before its exit motion finishes.
     */
    syncFilteredCards() {
        let me      = this,
            visible = new Set(me.store.items.map(record => me.getItemId(me.getRecordId(record))));

        for (let row of me.getVdomRoot().cn || []) {
            if (row?.id) {
                row.inert = visible.has(row.id) ? null : true
            }
        }

        me.update()
    }
}

Catalog.registerDefaults(ThemeSwitcher.i18n, 'Neo.menu.ThemeSwitcher');
export default Neo.setupClass(ThemeSwitcher);
