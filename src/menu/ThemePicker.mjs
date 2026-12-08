import Catalog                   from '../localization/Catalog.mjs';
import Component                 from '../component/Base.mjs';
import Container                 from '../container/Base.mjs';
import {isDescriptor, mergeFrom} from '../core/ConfigSymbols.mjs';
import {reapplyOnThemeMap}       from '../util/Theme.mjs';
import Search                    from '../form/field/Search.mjs';
import Segmented                 from '../button/Segmented.mjs';
import ThemeList                 from './ThemeSwitcher.mjs';

/**
 * @summary Anchored chooser for a window with several themes.
 *
 * The search and scheme controls remain in place while the list animates changes to its own store.
 * The trigger owns the actual theme switch.
 *
 * @class Neo.menu.ThemePicker
 * @extends Neo.container.Base
 * @private
 */
class ThemePicker extends Container {
    /**
     * English defaults and translator context for the theme chooser.
     * @member {Object} i18n
     * @static
     */
    static i18n = {
        'neo.menu.themePicker.all'   : {context: 'Show every color scheme', default: 'All'},
        'neo.menu.themePicker.browse': {
            context: 'Result count and scroll instruction when matching cards exceed the available height',
            default: {one: '{count} theme · Scroll to browse', other: '{count} themes · Scroll to browse'},
            params : ['count']
        },
        'neo.menu.themePicker.count' : {
            context: 'Result count when all matching cards fit',
            default: {one: '{count} theme', other: '{count} themes'},
            params : ['count']
        },
        'neo.menu.themePicker.dark'  : {context: 'Show only dark themes', default: 'Dark'},
        'neo.menu.themePicker.empty' : {context: 'Status when filtering leaves no choices', default: 'No matching themes'},
        'neo.menu.themePicker.light' : {context: 'Show only light themes', default: 'Light'},
        'neo.menu.themePicker.scheme': {context: 'Accessible name of the scheme filter toolbar', default: 'Color scheme'},
        'neo.menu.themePicker.search': {context: 'Search field placeholder and accessible name', default: 'Search themes'},
        'neo.menu.themePicker.title' : {context: 'Accessible name of the theme chooser', default: 'Choose a theme'}
    }

    static config = {
        /**
         * @member {String} className='Neo.menu.ThemePicker'
         * @protected
         */
        className: 'Neo.menu.ThemePicker',
        /**
         * Available theme IDs and their display names.
         * @member {Object[]|null} choices_=null
         * @reactive
         */
        choices_: null,
        /**
         * Scopes the chooser stylesheet.
         * @member {String[]} cls=['neo-themeswitcher-menu']
         * @reactive
         */
        cls: ['neo-themeswitcher-menu'],
        /**
         * Search, scheme control, results and their live count.
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                search: {
                    module   : Search,
                    listeners: {change: 'up.onFilterChange'},
                    reference: 'search',
                    weight   : 10
                },
                scheme: {
                    module   : Segmented,
                    listeners: {change: 'up.onFilterChange'},
                    reference: 'scheme',
                    weight   : 20
                },
                results: {
                    module      : ThemeList,
                    [mergeFrom] : 'listConfig',
                    domListeners: {resize: 'up.syncSize'},
                    reference   : 'results',
                    weight      : 30
                },
                status: {
                    module   : Component,
                    cls      : ['neo-themepicker-status'],
                    reference: 'status',
                    role     : 'status',
                    weight   : 40
                }
            }
        },
        /**
         * Keys shared by the search, filters and list.
         * @member {Object} keys
         * @reactive
         */
        keys: {Escape: 'onDismiss'},
        /**
         * @member {String} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * Overrides for the contained theme list.
         * @member {Object|null} listConfig_=null
         * @reactive
         */
        listConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * @member {Boolean} localized=true
         * @reactive
         */
        localized: true,
        /**
         * The component, or its id, whose center the theme reveal grows from, for pointer and keyboard picks
         * alike. `null` reveals a pointer pick from the pointer that chose the card, for a picker used without
         * a trigger.
         * @member {Neo.component.Base|String|null} revealOrigin=null
         */
        revealOrigin: null,
        /**
         * @member {String} role='dialog'
         * @reactive
         */
        role: 'dialog'
    }

    /**
     * Listener retained until the popup leaves its app window.
     * @member {Object|null} outsideListener=null
     */
    outsideListener = null
    /**
     * The main view on which the listener was installed.
     * @member {Neo.component.Base|null} outsideListenerOwner=null
     */
    outsideListenerOwner = null

    /**
     * @summary Store of the selectable cards.
     * @returns {Neo.data.Store|undefined}
     */
    get store() {
        return this.getReference('results')?.store
    }

    /**
     * @summary Replaces the catalogue only when the configured choices themselves change.
     * @param {Object[]|null} value
     * @protected
     */
    afterSetChoices(value) {
        let me = this;

        if (me.store) {
            me.store.data = value || [];
            me.syncSize()
        }
    }

    /**
     * @summary Keeps the controls usable inside one focus island and focuses search when the picker opens.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        let me     = this,
            button = me.parentComponent,
            main;

        if (!value) {
            me.detachOutsideListener()
        }

        if (button?.menuList !== me) {
            return
        }

        button.syncMenuAria();
        main = me.app?.mainView;

        if (value) {
            if (main && me.outsideListenerOwner !== main) {
                me.detachOutsideListener();
                me.outsideListener      ||= {mousedown: me.onOutsidePress, scope: me};
                main.addDomListeners(me.outsideListener);
                me.outsideListenerOwner   = main
            }

            me.getReference('search').value = '';
            me.getReference('scheme').value = 'all';
            me.refreshSelection();
            me.getReference('search').focus();
            me.syncSize()
        }
    }

    /**
     * @summary Dispatches a pointer or keyboard choice through the trigger's window-aware readiness path.
     *
     * With a `revealOrigin`, the reveal grows from that component's center. Without one, it grows from the pointer,
     * and a keyboard pick leaves the origin to `selectTheme()`.
     * @param {String}  id      Selected theme id
     * @param {Object}  pointer Pointer event payload, if activated by click
     * @returns {Promise<void>}
     */
    async choose(id, pointer) {
        let me     = this,
            origin = me.revealOrigin,
            data   = pointer,
            rect;

        if (!me.store.items.some(record => record.id === id)) {
            return
        }

        if (origin) {
            origin = Neo.isString(origin) ? Neo.getComponent(origin) : origin;
            data   = null;

            if (origin?.mounted) {
                try {
                    rect = await origin.getDomRect()
                } catch {
                    // Without a measurement, selectTheme() keeps its own fallback
                }
            }

            if (me.isDestroyed) {
                return
            }

            if (rect) {
                data = {clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2}
            }
        }

        me.parentComponent.selectTheme(id, data);
        me.onDismiss()
    }

    /**
     * @summary Releases any outside press listener before destroying the chooser.
     * @param {...*} args Forwarded destroy arguments
     */
    destroy(...args) {
        this.detachOutsideListener();
        super.destroy(...args)
    }

    /**
     * @summary Releases the outside press listener from the same view that registered it.
     */
    detachOutsideListener() {
        let me    = this,
            owner = me.outsideListenerOwner;

        if (owner && !owner.isDestroyed) {
            owner.removeDomListeners(me.outsideListener)
        }

        me.outsideListenerOwner = null
    }

    /**
     * @summary Publishes choices once all children exist and wires keyboard entry from the text field.
     */
    onConstructed() {
        super.onConstructed();

        let me           = this,
            search       = me.getReference('search'),
            list         = me.getReference('results'),
            {itemMargin} = list.pluginAnimateConfig;

        list.addStyle({
            '--neo-themepicker-gap': itemMargin + 'px',
            '--neo-themepicker-row': list.itemHeight + itemMargin + 'px'
        });

        me.syncLocalizedControls();
        search.addDomListeners({keydown: {bubble: true, fn: me.onSearchKey, scope: me}});
        me.afterSetChoices(me.choices);

        reapplyOnThemeMap(me, () => {
            list.store.filter();
            list.createItems();
            me.syncSize()
        })
    }

    /**
     * @summary An Escape or a completed choice returns keyboard focus to the trigger.
     */
    onDismiss() {
        let me = this;

        me.hidden = true;
        me.parentComponent?.focus()
    }

    /**
     * @summary Combines both controls on their own Store contributions, including after filter replacement.
     */
    onFilterChange() {
        let me   = this,
            list = me.getReference('results');

        if (list) {
            list.setPickerFilter('theme-query',  me.getReference('search').value || '');
            list.setPickerFilter('theme-scheme', me.getReference('scheme').value || 'all');
            list.syncFilteredCards();
            me.syncSize()
        }
    }

    /**
     * @summary Dismisses the popup when keyboard focus moves out of the entire container.
     * @param {Object} data Focus-leave event payload
     */
    onFocusLeave(data) {
        super.onFocusLeave(data);

        let me = this;

        if (data.relatedTarget && data.relatedTarget.id !== me.parentComponent?.id && me.mounted) {
            me.hidden = true
        }
    }

    /**
     * @summary Refreshes labels without resetting the search, selection or focused child.
     * @param {Object} payload Locale-provider notification
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);

        let me = this;

        if (me.isConstructed && !me.isDestroying && !me.isDestroyed) {
            me.syncLocalizedControls();
            me.syncSize()
        }
    }

    /**
     * @summary Dismisses an outside press, leaving presses on the trigger to its usual toggle.
     * @param {Object}   data      Mousedown event payload
     * @param {Object[]} data.path Composed event target path
     */
    onOutsidePress({path}) {
        let me = this;

        if (!path.some(node => node.id === me.id || node.id === me.parentComponent?.id)) {
            me.hidden = true
        }
    }

    /**
     * @summary Arrow down from search enters the filtered results. Enter picks the first match.
     * @param {Object} data     Keydown event payload
     * @param {String} data.key Pressed key name
     */
    onSearchKey({key}) {
        let me    = this,
            list  = me.getReference('results'),
            first = list.store.getAt(0);

        if (!first) {
            return
        }

        if (key === 'ArrowDown') {
            list.focus(list.getItemId(list.getRecordId(first)))
        }

        if (key === 'Enter') {
            me.choose(first.id)
        }
    }

    /**
     * @summary Reflects a painted or pending choice without replacing the filtered Store.
     */
    refreshSelection() {
        let me = this;

        if (me.mounted && !me.hidden) {
            me.getReference('results')?.refreshSelection()
        }
    }

    /**
     * @summary Resolves the text field, segmented choices and dialog name against the current locale.
     */
    syncLocalizedControls() {
        let me     = this,
            search = me.getReference('search'),
            scheme = me.getReference('scheme'),
            label  = me.t('neo.menu.themePicker.search');

        me.changeVdomRootKey('aria-label', me.t('neo.menu.themePicker.title'));
        search.placeholderText = label;
        search.changeInputElKey('aria-label', label);
        scheme.ariaLabel       = me.t('neo.menu.themePicker.scheme');
        scheme.choices         = ['all', 'light', 'dark'].map(value => ({text: me.t('neo.menu.themePicker.' + value), value}))
    }

    /**
     * @summary Sets the results height from the same column geometry used by the animation plugin.
     * @param {Object} [data={}]      Resize event payload
     * @param {Object} [data.rect]    Latest measured bounding rectangle
     */
    syncSize({rect}={}) {
        let me     = this,
            list   = me.getReference('results'),
            status = me.getReference('status'),
            available, browse, count, gap, height, plugin, rows;

        if (!list || !status) {
            return
        }

        count     = list.store.getCount();
        plugin    = list.getPlugin('list-animate');
        rows      = Math.ceil(count / (plugin?.columns || 1));
        gap       = list.pluginAnimateConfig.itemMargin;
        height    = count ? rows * (list.itemHeight + gap) + gap : 0;
        available = (rect || plugin?.ownerRect)?.height;
        browse    = available > 0 && height > available + 1;

        list.height = `min(${height}px, var(--neo-themepicker-height-limit))`;
        status.text = count
            ? me.t(browse ? 'neo.menu.themePicker.browse' : 'neo.menu.themePicker.count', {count})
            : me.t('neo.menu.themePicker.empty')
    }
}

Catalog.registerDefaults(ThemePicker.i18n, 'Neo.menu.ThemePicker');
export default Neo.setupClass(ThemePicker);
