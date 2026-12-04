import Catalog                   from '../localization/Catalog.mjs';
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
 * @private
 */
class ThemePicker extends Container {
    /** @member {Object} i18n English defaults and translator context for the theme chooser. */
    static i18n = {
        'neo.menu.themePicker.title' : {default: 'Choose a theme', context: 'Accessible name of the theme chooser'},
        'neo.menu.themePicker.search': {default: 'Search themes', context: 'Search field placeholder and accessible name'},
        'neo.menu.themePicker.scheme': {default: 'Color scheme', context: 'Accessible name of the scheme filter toolbar'},
        'neo.menu.themePicker.all'   : {default: 'All', context: 'Show every color scheme'},
        'neo.menu.themePicker.light' : {default: 'Light', context: 'Show only light themes'},
        'neo.menu.themePicker.dark'  : {default: 'Dark', context: 'Show only dark themes'},
        'neo.menu.themePicker.empty' : {default: 'No matching themes', context: 'Status when filtering leaves no choices'},
        'neo.menu.themePicker.count' : {
            default: {one: '{count} theme', other: '{count} themes'}, params: ['count'],
            context: 'Result count when all matching cards fit'
        },
        'neo.menu.themePicker.browse': {
            default: {one: '{count} theme · Scroll to browse', other: '{count} themes · Scroll to browse'}, params: ['count'],
            context: 'Result count and scroll instruction when matching cards exceed the available height'
        }
    }

    static config = {
        /** @member {String} className='Neo.menu.ThemePicker' */
        className: 'Neo.menu.ThemePicker',
        /**
         * @member {Object[]|null} choices_=null Available theme IDs and their display names.
         * @reactive
         */
        choices_: null,
        /** @member {String[]} cls Scopes the chooser stylesheet. */
        cls: ['neo-themeswitcher-menu'],
        /** @member {Object} items Search, scheme control, results and their live count. */
        items: {
            [isDescriptor]: true, clone: 'deep', merge: 'deep', value: {
                search: {
                    module   : Search, reference: 'search',
                    listeners: {change: 'up.onFilterChange'}, weight: 10
                },
                scheme: {
                    module   : Segmented, reference: 'scheme',
                    listeners: {change: 'up.onFilterChange'}, weight: 20
                },
                results: {
                    module      : ThemeList, [mergeFrom]: 'listConfig', reference: 'results',
                    domListeners: {resize: 'up.syncSize'}, weight: 30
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
        /**
         * @member {Boolean} localized=true
         * @reactive
         */
        localized: true,
        /** @member {String} role='dialog' */
        role: 'dialog'
    }

    /** @member {Object|null} outsideListener Listener retained until the popup leaves its app window. */
    outsideListener = null
    /** @member {Neo.component.Base|null} outsideListenerOwner The main view on which the listener was installed. */
    outsideListenerOwner = null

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
        const search       = this.getReference('search'), list = this.getReference('results'),
              {itemMargin} = list.pluginAnimateConfig;
        list.addStyle({

            '--neo-themepicker-gap'          : itemMargin + 'px',
            '--neo-themepicker-row'          : list.itemHeight + itemMargin + 'px'
        });
        this.syncLocalizedControls();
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
        if (!value) me.detachOutsideListener();
        if (button?.menuList !== me) return;
        button.syncMenuAria();
        const main = me.app?.mainView;
        if (value) {
            if (main && me.outsideListenerOwner !== main) {
                me.detachOutsideListener();
                me.outsideListener ||= {mousedown: me.onOutsidePress, scope: me};
                main.addDomListeners(me.outsideListener);
                me.outsideListenerOwner = main
            }
            me.getReference('search').value = '';
            me.getReference('scheme').value = 'all';
            me.refreshSelection();
            me.getReference('search').focus();
            me.syncSize()
        }
    }

    /** @summary Releases the outside press from the same view that registered it. */
    detachOutsideListener() {
        const owner = this.outsideListenerOwner;
        if (owner && !owner.isDestroyed) owner.removeDomListeners(this.outsideListener);
        this.outsideListenerOwner = null
    }

    /** @summary A mounted chooser can be destroyed without being unmounted first. */
    destroy(...args) {
        this.detachOutsideListener();
        super.destroy(...args)
    }

    /** @summary Refreshes labels without resetting the search, selection or focused child. */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);
        if (this.isConstructed && !this.isDestroying && !this.isDestroyed) {
            this.syncLocalizedControls();
            this.syncSize()
        }
    }

    /** @summary Resolves the text field, segmented choices and dialog name against the current locale. */
    syncLocalizedControls() {
        const search = this.getReference('search'), scheme = this.getReference('scheme'),
              label  = this.t('neo.menu.themePicker.search');
        this.changeVdomRootKey('aria-label', this.t('neo.menu.themePicker.title'));
        search.placeholderText = label;
        search.changeInputElKey('aria-label', label);
        scheme.ariaLabel = this.t('neo.menu.themePicker.scheme');
        scheme.choices = ['all', 'light', 'dark'].map(value => ({value, text: this.t('neo.menu.themePicker.' + value)}))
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

    /** @summary Combines both controls on their own Store contributions, including after filter replacement. */
    onFilterChange() {
        const list = this.getReference('results');
        if (list) {
            list.setPickerFilter('theme-query', this.getReference('search').value || '');
            list.setPickerFilter('theme-scheme', this.getReference('scheme').value || 'all');
            list.syncFilteredCards();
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
              browse    = available > 0 && height > available + 1;
        list.height = `min(${height}px, var(--neo-themepicker-height-limit))`;
        status.text = count ? this.t(browse ? 'neo.menu.themePicker.browse' : 'neo.menu.themePicker.count', {count})
            : this.t('neo.menu.themePicker.empty')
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

Catalog.registerDefaults(ThemePicker.i18n, 'Neo.menu.ThemePicker');
export default Neo.setupClass(ThemePicker);
