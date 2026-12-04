import List             from './List.mjs';
import Catalog          from '../localization/Catalog.mjs';
import SearchFilter     from '../collection/SearchFilter.mjs';
import {declaredScheme} from '../util/Theme.mjs';

/**
 * @summary Animated grid of radio choices in the theme picker. Each miniature uses four paints from
 * the built theme catalog, including when that theme has not been loaded in the window.
 * @class Neo.menu.ThemeSwitcher
 * @extends Neo.menu.List
 * @private
 */
class ThemeSwitcher extends List {
    /** @member {Object} i18n English default for an unresolved preview. */
    static i18n = {
        'neo.menu.themePicker.previewUnavailable': {default: 'Preview unavailable', context: 'Theme card whose colors could not be resolved'}
    }

    static config = {
        /**
         * @member {String} className='Neo.menu.ThemeSwitcher'
         * @protected
         */
        className: 'Neo.menu.ThemeSwitcher',
        /** @member {Boolean} animate=true */
        animate: true,
        /** @member {String[]} cls Identifies the picker card layout. */
        cls: ['neo-themepicker-cards'],
        /** @member {Number} itemHeight=86 */
        itemHeight: 86,
        /**
         * @member {Boolean} localized=true
         * @reactive
         */
        localized: true,
        /** @member {Object} pluginAnimateConfig Fluid card widths and filter timing. */
        pluginAnimateConfig: {itemMargin: 8, minItemWidth: 140, transitionDuration: 400, useOwnerStyles: true},
        /** @member {String} role='menu' */
        role: 'menu',
        /** @member {Boolean} showSubMenuOnHover=false */
        showSubMenuOnHover: false
    }

    /** @member {Object|null} #pointer=null @private */
    #pointer = null

    /** @member {Object} navigator The worker knows the current columns and immediately filtered membership. */
    navigator = {workerKeys: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']}

    /** @summary Maps physical arrow keys onto the painted card grid. */
    onConstructed() {
        super.onConstructed();
        this.addDomListeners({keydown: {fn: this.onCardKey, scope: this, bubble: true}})
    }

    /**
     * @summary Selects a focus target from the filtered records while other cards are still moving.
     * @param {Object} data
     */
    onCardKey({key, path}) {
        if (!this.navigator.workerKeys.includes(key)) return;
        const node = path[this.getInteractiveItemIndex(path)];
        if (!node) return;
        const store = this.store, current = store.indexOf(store.get(this.getItemRecordId(node.id))),
              last  = store.getCount() - 1, columns = this.getPlugin('list-animate')?.columns || 1;
        if (current < 0 || last < 0) return;
        const targets = {
            ArrowLeft: current - 1, ArrowRight: current + 1, ArrowUp: current - columns,
            ArrowDown: current + columns, Home: 0, End: last
        };
        const target = store.getAt(Math.max(0, Math.min(last, targets[key])));
        this.focus(this.getItemId(this.getRecordId(target)))
    }

    /**
     * @summary Projects the effective theme and the loading choice independently of transient menu focus.
     * @param {Object} record
     * @param {Number} index
     * @param {Number} [poolIndex=index]
     * @returns {Object|null}
     * @protected
     */
    createItem(record, index, poolIndex=index) {
        const item = super.createItem(record, index, poolIndex);

        if (item) {
            delete item['aria-selected'];
            item.role            = 'menuitemradio';
            item['aria-label']   = record.text;
            item['data-theme-id'] = record.id;
            Object.assign(item, this.choiceState(record.id))
        }

        return item
    }

    /** @summary The radio state of one theme, independent of filters or transient keyboard focus. */
    choiceState(id) {
        const button = this.parent?.parentComponent;
        return {'aria-checked': String(id === button?.activeTheme), 'aria-busy': id === button?.loadingTheme ? 'true' : null}
    }

    /**
     * @summary Renders a common sample of canvas, surface, ink and accent, so every theme can be compared at a glance.
     * @param {Object} record Theme option.
     * @returns {Object[]}
     */
    createItemContent(record) {
        const colors = Neo.cssMap?.fileInfo?.previews?.[record.id];
        return [
            colors ? {
                cls  : ['neo-themepicker-card-sample'], 'aria-hidden': 'true',
                style: {'--neo-themepicker-sample-canvas': colors.canvas, '--neo-themepicker-sample-surface': colors.surface, '--neo-themepicker-sample-ink': colors.ink, '--neo-themepicker-sample-accent': colors.accent},
                cn   : [{cls: ['neo-themepicker-card-window'], cn: [
                    {cls: ['neo-themepicker-card-rail']},
                    {cls: ['neo-themepicker-card-sheet'], cn: [{tag: 'i'}, {tag: 'i'}, {tag: 'b'}]}
                ]}]
            } : {cls: ['neo-themepicker-card-unavailable'], i18n: {text: 'neo.menu.themePicker.previewUnavailable'}},
            {cls: ['neo-themepicker-card-label'], text: record.text}
        ]
    }

    /** @summary Fluid list geometry determines the number of rows the surrounding popup needs. */
    afterSetItemWidth() {
        this.parent?.syncSize?.()
    }

    /**
     * @summary Writes only the picker's named Store contribution. A replacement Store or filter list
     * acquires a missing contribution on its next active query, preserving the caller's filters.
     * @param {String} ownerRole
     * @param {String} value
     */
    setPickerFilter(ownerRole, value) {
        const store  = this.store, query = ownerRole === 'theme-query', property = query ? null : 'id',
              filter = store.getFilter(property, ownerRole);

        if (filter) {
            filter.value = value
        } else if (query ? value : value !== 'all') {
            const config = query ? {module: SearchFilter, fields: ['id', 'text']}
                : {filterBy: ({item, value}) => value !== 'all' && declaredScheme(item.id) !== value};
            store.filters = [...store.filters, {...config, ownerRole, property, value}]
        }
    }

    /** @summary Updates selection markers on existing cards without disturbing an in-flight filter animation. */
    refreshSelection() {
        for (const row of this.getVdomRoot().cn || []) {
            if (!row?.id) continue;
            const record = this.store.get(this.getItemRecordId(row.id));
            if (record) Object.assign(row, this.choiceState(record.id))
        }
        this.update()
    }

    /**
     * @summary Takes fading cards out of hit testing and the accessibility tree immediately.
     * A query can restore the same node before its exit motion finishes.
     */
    syncFilteredCards() {
        const visible = new Set(this.store.items.map(record => this.getItemId(this.getRecordId(record))));
        for (const row of this.getVdomRoot().cn || []) {
            if (row?.id) row.inert = visible.has(row.id) ? null : true
        }
        this.update()
    }

    /**
     * @summary Carries the pointer origin through the standard menu's shared pointer/Enter dispatch.
     * @param {Object} node
     * @param {Object} data
     * @protected
     */
    onItemClick(node, data) {
        this.#pointer = data;

        try {
            super.onItemClick(node, data)
        } finally {
            this.#pointer = null
        }
    }

    /**
     * @summary Applies the chosen theme before the standard leaf command closes the menu.
     * @param {String} nodeId
     * @protected
     */
    onKeyDownEnter(nodeId) {
        const me     = this,
              record = nodeId && me.store.get(me.getItemRecordId(nodeId));

        if (record) {
            me.parent.choose(record.id, me.#pointer)
        }
    }

    /** @summary Escape anywhere in the card grid closes its popup. */
    onKeyDownEscape() {this.parent.onDismiss()}
}

Catalog.registerDefaults(ThemeSwitcher.i18n, 'Neo.menu.ThemeSwitcher');
export default Neo.setupClass(ThemeSwitcher);
