import Button         from './Base.mjs';
import Catalog        from '../localization/Catalog.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

/**
 * @summary Switches the owning viewport between configured themes, as a toggle for two or a menu for more.
 * @description Reads the viewport's effective theme on boot and follows subsequent theme writes. A circular
 * reveal starts in the viewport's window when motion is allowed. Applying the theme remains independent of
 * whether the window supports the animation. A theme the window lacks loads first, and the trigger and its
 * menu row mark the choice meanwhile.
 * @class Neo.button.ThemeSwitcher
 * @extends Neo.button.Base
 */
class ThemeSwitcher extends Button {
    /** @member {Object} i18n English defaults and translator context for the trigger's text and accessible name. */
    static i18n = {
        'neo.button.themeSwitcher.current' : {default: 'Theme: {theme}', context: 'Accessible name of a trigger that opens the theme menu, naming the current theme', params: ['theme']},
        'neo.button.themeSwitcher.switchTo': {default: 'Switch to {theme}', context: 'Text and accessible name of a two-theme toggle, naming the theme a click applies', params: ['theme']},
        'neo.button.themeSwitcher.theme'   : {default: 'Theme', context: 'Trigger text while no theme is known'}
    }

    static config = {
        /**
         * @member {String} className='Neo.button.ThemeSwitcher'
         * @protected
         */
        className: 'Neo.button.ThemeSwitcher',
        /**
         * @member {String} ntype='themeswitcher'
         * @protected
         */
        ntype: 'themeswitcher',
        /**
         * @member {String[]} baseCls=['neo-button','neo-themeswitcher']
         * @protected
         */
        baseCls: ['neo-button', 'neo-themeswitcher'],
        /**
         * The theme of the choice that waits for its sheets, else `null`. Consumers observe this state; the switcher
         * owns its writes.
         * @member {String|null} loadingTheme_=null
         * @readonly
         * @reactive
         */
        loadingTheme_: null,
        /**
         * Shows text beside the icon: for two themes the action, which is also the accessible name
         * (`Switch to Neo Light`), for more the current theme's label.
         * @member {Boolean} showText_=true
         * @reactive
         */
        showText_: true,
        /**
         * Viewport or component to theme, or its component id. Defaults to the nearest viewport.
         * @member {Neo.component.Base|String|null} target_=null
         * @reactive
         */
        target_: null,
        /**
         * Display names keyed by theme ID. Custom entries extend the built-in labels per switcher.
         * Declare the theme in the workspace's <code>neo-config.json</code> to make it available.
         * Themes without a label use a name derived from their ID.
         * @example
         * {module: ThemeSwitcher, themeLabels: {'neo-theme-company-dark': 'Company Dark'}}
         * @member {Object} themeLabels_
         * @reactive
         */
        themeLabels_: {
            [isDescriptor]: true,
            merge         : 'shallow',
            value         : {
                'neo-theme-neo-light'       : 'Neo Light',
                'neo-theme-neo-dark'        : 'Neo Dark',
                'neo-theme-light'           : 'Classic Light',
                'neo-theme-dark'            : 'Classic Dark',
                'neo-theme-cyberpunk'       : 'Cyberpunk',
                'neo-theme-material-light'  : 'Material Light',
                'neo-theme-material-dark'   : 'Material Dark',
                'neo-theme-blue-slate-light': 'Blue Slate Light',
                'neo-theme-blue-slate-dark' : 'Blue Slate Dark',
                'neo-theme-teal-alloy-light': 'Teal Alloy Light',
                'neo-theme-teal-alloy-dark' : 'Teal Alloy Dark',
                'neo-theme-emmy-light'      : 'Amber Thread Light',
                'neo-theme-emmy-dark'       : 'Amber Thread Dark',
                'neo-theme-julia-light'     : 'Campanile Light',
                'neo-theme-julia-dark'      : 'Campanile Dark',
                'neo-theme-sophie-light'    : 'Copper Threshold Light',
                'neo-theme-sophie-dark'     : 'Copper Threshold Dark',
                'neo-theme-euclid-light'    : 'Margin Rule Light',
                'neo-theme-euclid-dark'     : 'Margin Rule Dark',
                'neo-theme-maryam-light'    : 'Floor Sheet Light',
                'neo-theme-maryam-dark'     : 'Floor Sheet Dark',
                'neo-theme-clio-light'      : 'In Order Light',
                'neo-theme-clio-dark'       : 'In Order Dark',
                'neo-theme-mnemosyne-light' : 'Kept Knot Light',
                'neo-theme-mnemosyne-dark'  : 'Kept Knot Dark',
                'neo-theme-grace-light'     : 'Moth Light',
                'neo-theme-grace-dark'      : 'Moth Light Dark',
                'neo-theme-vega-light'      : 'Seam and Sprig Light',
                'neo-theme-vega-dark'       : 'Seam and Sprig Dark',
                'neo-theme-ada-light'       : 'Two Pans Light',
                'neo-theme-ada-dark'        : 'Two Pans Dark',
                'neo-theme-overprint-light' : 'Overprint Light',
                'neo-theme-overprint-dark'  : 'Overprint Dark'
            }
        },
        /**
         * Optional ordered subset of the themes configured for the target window.
         * @member {String[]|null} themes_=null
         * @reactive
         */
        themes_: null,
        /**
         * @member {String} ui='ghost'
         * @protected
         */
        ui: 'ghost',
        /**
         * @member {Boolean} useRippleEffect_=false
         * @reactive
         */
        useRippleEffect: false,
        /**
         * Uses the circular reveal when the window and the user's motion preference allow it.
         * @member {Boolean} useViewTransition_=true
         * @reactive
         */
        useViewTransition_: true
    }

    /** @member {String[]} #choices @private */
    #choices = []

    /** @member {Neo.component.Base|null} #host @private */
    #host = null

    /** @member {Function|null} #releaseTheme @private */
    #releaseTheme = null

    /** @member {Number} #request @private */
    #request = 0

    /**
     * @summary Reads the theme currently shown by the target, including its window's boot default.
     * @returns {String|undefined}
     */
    get activeTheme() {
        return this.#host?.getTheme()
    }

    /**
     * @summary Marks the loading choice on the trigger and its menu row.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetLoadingTheme(value, oldValue) {
        this.isConstructed && this.syncPresentation()
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);
        value && this.bindThemeTarget()
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowText(value, oldValue) {
        this.isConstructed && this.syncPresentation()
    }

    /**
     * @param {Neo.component.Base|String|null} value
     * @param {Neo.component.Base|String|null} oldValue
     * @protected
     */
    afterSetTarget(value, oldValue) {
        this.isConstructed && this.bindThemeTarget()
    }

    /**
     * @summary Refreshes the button and menu when workspace labels change.
     * @param {Object} value
     * @param {Object} oldValue
     * @protected
     */
    afterSetThemeLabels(value, oldValue) {
        this.isConstructed && this.syncPresentation()
    }

    /**
     * @param {String[]|null} value
     * @param {String[]|null} oldValue
     * @protected
     */
    afterSetThemes(value, oldValue) {
        this.isConstructed && this.syncPresentation()
    }

    /**
     * @summary Reuses the Button skin corresponding to this subclass's configured UI.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetUi(value, oldValue) {
        super.afterSetUi(value, oldValue);
        this.removeAddCls(oldValue && 'neo-button-' + oldValue, value && 'neo-button-' + value)
    }

    /**
     * @summary Follows the viewport's theme config without adding a second theme writer. A new target ends the
     * choice pending on the old one, and its loading mark with it.
     * @protected
     */
    bindThemeTarget() {
        const me       = this,
              {target} = me,
              host     = Neo.isString(target) ? Neo.getComponent(target) : target || me.up('viewport');

        if (host !== me.#host) {
            me.#releaseTheme?.();
            me.#host = host;
            me.#request++;
            me.loadingTheme = null;
            me.#releaseTheme = host ? me.observeConfig(host, 'theme', () => me.syncPresentation()) : null
        }

        me.syncPresentation()
    }

    /**
     * @summary Human-readable label for named built-in and custom themes.
     * @param {String} theme
     * @returns {String}
     * @protected
     */
    getThemeLabel(theme) {
        const themeLabels = this.themeLabels, defaults = this.constructor.config.themeLabels;

        return themeLabels && Object.hasOwn(themeLabels, theme) ? themeLabels[theme]
            : Object.hasOwn(defaults, theme) ? defaults[theme]
            : theme.replace(/^neo-theme-/, '').replaceAll('-', ' ').replace(/(^|\s)[a-z]/g, part => part.toUpperCase())
    }

    /**
     * @summary Loads the searchable picker for multi-theme windows. Two-choice toggles never import it.
     * @returns {Promise<Object>}
     */
    loadMenuModule() {
        return import('../menu/ThemePicker.mjs')
    }

    /**
     * @summary Leaves the standard button in charge of opening the multi-theme menu.
     * @param {Object} data
     * @protected
     */
    onClick(data) {
        const me = this;

        if (me.disabled || me.#choices.length < 2) return;

        if (me.#choices.length === 2) {
            me.selectTheme(me.#choices.find(theme => theme !== me.activeTheme), data)
        }

        super.onClick(data)
    }

    /**
     * @summary Resolves a viewport even when the switcher is nested in a toolbar.
     * @protected
     */
    onConstructed() {
        super.onConstructed();
        this.bindThemeTarget()
    }

    /**
     * @summary Resolves the trigger's text and accessible name again in the new locale.
     * @param {Object} payload
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);

        let me = this;

        if (me.isConstructed && !me.isDestroying && !me.isDestroyed) {
            me.syncPresentation()
        }
    }

    /**
     * @summary Loads a supported theme, then applies it after the owning window captures the old theme for a
     * decorative reveal.
     *
     * The reveal starts once the theme's sheets are in, because the commit has to land inside its delay. A later
     * choice supersedes this one, the painted theme included. A failed load keeps the painted choice, and choosing
     * the theme again retries it.
     * @param {String} theme
     * @param {Object|null} [data]
     * @returns {Promise<void>}
     * @protected
     */
    async selectTheme(theme, data) {
        const me       = this,
              host     = me.#host,
              previous = me.activeTheme;

        if (!host || !me.#choices.includes(theme)) return;

        const request   = ++me.#request,
              isCurrent = () => !me.isDestroyed && !host.isDestroyed && request === me.#request,
              windowId  = host.windowId;

        me.loadingTheme = theme === previous ? null : theme;

        if (theme === previous) return;

        let loaded = false;

        try {
            loaded = await host.loadTheme(theme)
        } catch {
            // The failure leaves the painted choice selected
        }

        if (!isCurrent()) return;

        if (!loaded) {
            me.loadingTheme = null;
            return
        }

        if (me.useViewTransition && !Neo.config.prefersReducedMotion && Neo.main.DomAccess?.startViewTransition) {
            try {
                let x, y;

                if (windowId === me.windowId) {
                    x = data?.clientX;
                    y = data?.clientY;

                    if ((!Number.isFinite(x) || !Number.isFinite(y) || (x === 0 && y === 0)) && me.mounted) {
                        const rect = await me.getDomRect();

                        x = rect && rect.left + rect.width / 2;
                        y = rect && rect.top + rect.height / 2
                    }
                }

                if (isCurrent() && me.activeTheme === previous) {
                    await Neo.main.DomAccess.startViewTransition({delay: 100, reveal: {x, y}, windowId})
                }
            } catch {
                // Transport and animation failures must leave the interactive theme change available.
            }
        }

        if (isCurrent()) {
            me.loadingTheme = null;

            if (me.activeTheme === previous && me.#choices.includes(theme)) {
                host.theme = theme
            }
        }
    }

    /**
     * @summary Reflects the menu's mounted state and a loading choice without treating menu focus as the active theme.
     * @protected
     */
    syncMenuAria() {
        const me   = this,
              vdom = me.vdom;

        vdom['aria-busy']     = me.loadingTheme ? 'true' : null;
        vdom['aria-haspopup'] = me.menu ? 'dialog' : null;
        vdom['aria-expanded'] = me.menu ? String(Boolean(me.menuList?.mounted)) : null;
        vdom['aria-disabled'] = me.#choices.length < 2 ? 'true' : null;
        me.update()
    }

    /**
     * @summary Projects the effective choice onto the trigger and rebuilds the menu when its options or labels change.
     * @protected
     */
    syncPresentation() {
        const me        = this,
              windowId  = me.#host?.windowId ?? me.windowId,
              loaded    = (Neo.windowConfigs?.[windowId] || Neo.config).themes ?? [],
              choices   = me.#host ? [...new Set(me.themes ?? loaded)].filter(theme => loaded.includes(theme)) : [],
              active    = me.activeTheme,
              next      = choices.length === 2 ? choices.find(theme => theme !== active) : null,
              label     = (next || active) ? me.getThemeLabel(next || active) : me.t('neo.button.themeSwitcher.theme'),
              action    = next ? me.t('neo.button.themeSwitcher.switchTo', {theme: label}) : null,
              icon      = next?.endsWith('-dark') ? 'moon' : next?.endsWith('-light') ? 'sun' : 'palette',
              menuItems = choices.length > 2 ? choices.map(id => ({id, text: me.getThemeLabel(id)})) : null;

        me.#choices = choices;

        // Keep configured subsets in caller order. In the automatic catalog, show adjacent variants light first.
        if (menuItems && !me.themes) {
            for (let i = 1; i < menuItems.length; i++) {
                const previous = menuItems[i - 1], current = menuItems[i];
                if (previous.id.endsWith('-dark') && previous.id.slice(0, -4) + 'light' === current.id) {
                    [menuItems[i - 1], menuItems[i]] = [current, previous]
                }
            }
        }

        if (menuItems && me.menu) {
            if (!Neo.isEqual(menuItems, me.menu.choices)) {
                me.menu.choices = menuItems;
                if (me.menuList) me.menuList.choices = menuItems
            }
            me.menuList?.refreshSelection()
        } else if (menuItems || me.menu) {
            // The picker aligns to this button, and its theme reveal grows from the button's center too
            me.menu = menuItems ? {
                align       : {edgeAlign: 't100-b100', axisLock: true, target: me.id},
                choices     : menuItems,
                revealOrigin: me.id
            } : null
        }

        me.set({
            ariaLabel: action || me.t('neo.button.themeSwitcher.current', {theme: label}),
            iconCls  : 'neo-themeswitcher-icon-' + icon,
            text     : me.showText ? action || label : null
        });
        me.syncMenuAria()
    }
}

Catalog.registerDefaults(ThemeSwitcher.i18n, 'Neo.button.ThemeSwitcher');
export default Neo.setupClass(ThemeSwitcher);
