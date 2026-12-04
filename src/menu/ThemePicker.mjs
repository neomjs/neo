import Container                 from '../container/Base.mjs';
import Component                 from '../component/Base.mjs';
import Search                    from '../form/field/Search.mjs';
import Segmented                 from '../button/Segmented.mjs';
import ThemeList                 from './ThemeSwitcher.mjs';
import {isDescriptor, mergeFrom} from '../core/ConfigSymbols.mjs';
import {reapplyOnThemeMap}       from '../util/Theme.mjs';

/**
 * @summary Anchored chooser for a window with several themes. The search and scheme controls remain in
 * place while the list animates changes to its own store. The trigger owns the actual theme switch.
 * @class Neo.menu.ThemePicker
 * @extends Neo.container.Base
 */
class ThemePicker extends Container {
    static config = {
        /** @member {String} className='Neo.menu.ThemePicker' */
        className: 'Neo.menu.ThemePicker',
        /**
         * @member {Object[]|null} choices_=null Available theme IDs and their display names.
         * @reactive
         */
        choices_: null,
        /** @member {Object} items Search, scheme control, results and their live count. */
        items: {
            [isDescriptor]: true, clone: 'deep', merge: 'deep', value: {
                search: {
                    module   : Search, reference: 'search', placeholderText: 'Search themes',
                    listeners: {change: 'up.onSearch'}, weight: 10
                },
                scheme: {
                    module   : Segmented, reference: 'scheme', ariaLabel: 'Color scheme', value: 'all',
                    choices  : [{value: 'all', text: 'All'}, {value: 'light', text: 'Light'}, {value: 'dark', text: 'Dark'}],
                    listeners: {change: 'up.onScheme'}, weight: 20
                },
                results: {
                    module   : ThemeList, [mergeFrom]: 'listConfig', reference: 'results',
                    listeners: {resize: 'up.syncSize'}, weight: 30
                },
                status: {
                    module: Component, reference: 'status', role: 'status', cls: ['neo-themepicker-status'], weight: 40
                }
            }
        },
        /** @member {Object} keys Keys shared by the search, filters and list. */
        keys: {Escape: 'onDismiss'},
        /** @member {String} layout='base' */
        layout: 'base',
        /**
         * @member {Object|null} listConfig_=null Overrides for the contained theme list.
         * @reactive
         */
        listConfig_: {[isDescriptor]: true, merge: 'deep', value: null},
        /** @member {String} role='dialog' */
        role: 'dialog',
        /** @member {Object} vdom Accessible name of the nonmodal picker. */
        vdom: {'aria-label': 'Choose a theme'}
    }

    /** @member {Object|null} outsideListener Listener retained until the popup leaves its app window. */
    outsideListener = null

    /** @member {Neo.data.Store} store Store of the selectable cards. */
    get store() {return this.getReference('results')?.store}

    /** @summary Replaces the catalogue only when the configured choices themselves change. */
    afterSetChoices(value) {
        if (this.store) {
            this.store.data = value || [];
            this.syncSize()
        }
    }

    /** @summary Publishes choices once all children exist and wires keyboard entry from the text field. */
    onConstructed() {
        super.onConstructed();
        const search                           = this.getReference('search'), list = this.getReference('results');
        const {itemMargin, transitionDuration} = list.pluginAnimateConfig;
        list.addStyle({
            '--neo-themepicker-list-duration': transitionDuration + 'ms',
            '--neo-themepicker-gap'          : itemMargin + 'px',
            '--neo-themepicker-row'          : list.itemHeight + itemMargin + 'px'
        });
        search.getInputEl()['aria-label'] = 'Search themes';
        search.addDomListeners({keydown: {fn: this.onSearchKey, scope: this, bubble: true}});
        this.afterSetChoices(this.choices);
        reapplyOnThemeMap(this, () => {
            list.store.filter();
            list.createItems();
            this.syncSize()
        })
    }

    /** @summary Keeps the controls usable inside one focus island and focuses search when the picker opens. */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);
        const me = this, button = me.parentComponent;
        if (button?.menuList !== me) return;
        button.syncMenuAria();
        const main = me.app?.mainView;
        if (value) {
            if (main && !me.outsideListener) {
                me.outsideListener = {mousedown: me.onOutsidePress, scope: me};
                main.addDomListeners(me.outsideListener)
            }
            me.getReference('search').value = '';
            me.getReference('scheme').value = 'all';
            me.refreshSelection();
            me.getReference('search').focus();
            me.syncSize()
        } else if (me.outsideListener) {
            main?.removeDomListeners(me.outsideListener);
            me.outsideListener = null
        }
    }

    /** @summary Dismisses an outside press, leaving presses on the trigger to its usual toggle. */
    onOutsidePress({path}) {
        if (!path.some(node => node.id === this.id || node.id === this.parentComponent?.id)) this.hidden = true
    }

    /** @summary An Escape or a completed choice returns keyboard focus to the trigger. */
    onDismiss() {
        this.hidden = true;
        this.parentComponent?.focus()
    }

    /** @summary Dismisses the popup when keyboard focus moves out of the entire container. */
    onFocusLeave(data) {
        super.onFocusLeave(data);
        if (data.relatedTarget && data.relatedTarget.id !== this.parentComponent?.id && this.mounted) this.hidden = true
    }

    /** @summary Arrow down from search enters the filtered results. Enter picks the first match. */
    onSearchKey({key}) {
        const list = this.getReference('results'), first = list.store.getAt(0);
        if (!first) return;
        if (key === 'ArrowDown') list.focus(list.getItemId(list.getRecordId(first)));
        if (key === 'Enter') this.choose(first.id)
    }

    /** @summary Filters the stable options by display name and theme ID. */
    onSearch({value}) {
        if (this.store) {
            this.store.filters[0].value = value || '';
            this.getReference('results').syncFilteredCards();
            this.syncSize()
        }
    }

    /** @summary Combines the declared scheme filter with the current search. */
    onScheme({value}) {
        if (this.store) {
            this.store.filters[1].value = value;
            this.getReference('results').syncFilteredCards();
            this.syncSize()
        }
    }

    /** @summary Sets the results height from the same column geometry used by the animation plugin. */
    syncSize({rect}={}) {
        const list = this.getReference('results'), status = this.getReference('status');
        if (!list || !status) return;
        const count = list.store.getCount(), plugin = list.getPlugin('list-animate'),
              rows  = Math.ceil(count / (plugin?.columns || 1)), gap = list.pluginAnimateConfig.itemMargin;
        const height    = count ? rows * (list.itemHeight + gap) + gap : 0,
              available = (rect || plugin?.ownerRect)?.height,
              browse    = available > 0 && height > available + 1 ? ' · Scroll to browse' : '';
        list.height = `min(${height}px, var(--neo-themepicker-height-limit))`;
        status.text = count ? count + (count === 1 ? ' theme' : ' themes') + browse : 'No matching themes'
    }

    /** @summary Reflects a painted or pending choice without replacing the filtered Store. */
    refreshSelection() {
        if (this.mounted && !this.hidden) this.getReference('results')?.refreshSelection()
    }

    /** @summary Dispatches a pointer or keyboard choice through the trigger's window-aware readiness path. */
    choose(id, pointer) {
        if (!this.store.items.some(record => record.id === id)) return;
        this.parentComponent.selectTheme(id, pointer);
        this.onDismiss()
    }
}

export default Neo.setupClass(ThemePicker);
