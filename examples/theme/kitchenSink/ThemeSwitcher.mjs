import EngineThemeSwitcher                 from '../../../src/button/ThemeSwitcher.mjs';
import {declaredScheme, reapplyOnThemeMap} from '../../../src/util/Theme.mjs';

/**
 * @summary Selects a theme family derived dynamically from `resources/theme-map.json`, preserving the active scheme.
 *
 * Groups loaded theme classes by their theme-map folder (for example, `neo-theme-neo-light` and `neo-theme-neo-dark`
 * under `Neo`; `neo-theme-light` and `neo-theme-dark` under `Classic`; single-scheme `neo-theme-cyberpunk` under
 * `Cyberpunk (dark)`). Picking a family applies its matching light or dark class when available so light/dark
 * switching lives on the dedicated sibling toggle button.
 *
 * @class Neo.examples.theme.kitchenSink.ThemeSwitcher
 * @extends Neo.button.ThemeSwitcher
 */
class ThemeSwitcher extends EngineThemeSwitcher {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.ThemeSwitcher'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.ThemeSwitcher'
    }

    /**
     * @summary Derives a fallback theme folder key before `theme-map.json` arrives in the App worker.
     * @param {String} theme
     * @returns {String}
     * @protected
     */
    deriveFamilyFolder(theme) {
        if (theme === 'neo-theme-light' || theme === 'neo-theme-dark') {
            return 'theme-classic'
        }

        return 'theme-' + theme.replace(/^neo-theme-/, '').replace(/-(?:light|dark)$/, '')
    }

    /**
     * @summary Converts a theme folder key (`theme-blue-slate`) into its display name (`Blue Slate`).
     * @param {String} folder
     * @returns {String}
     * @protected
     */
    formatFamilyLabel(folder) {
        return folder
            .replace(/^theme-/, '')
            .replaceAll('-', ' ')
            .replace(/(^|\s)[a-z]/g, part => part.toUpperCase())
    }

    /**
     * @summary Resolves the active theme's family descriptor `{id, label, light, dark}` or `null`.
     * @returns {Object|null}
     */
    getActiveFamily() {
        let active = this.activeTheme;

        return this.getThemeFamilies().find(family => family.light === active || family.dark === active) || null
    }

    /**
     * @summary Resolves the scheme (`'light'|'dark'`) for a theme class via the build map or suffix fallback.
     * @param {String|null|undefined} theme
     * @returns {'light'|'dark'}
     */
    getScheme(theme) {
        return declaredScheme(theme) || (theme?.endsWith('-light') ? 'light' : 'dark')
    }

    /**
     * @summary Groups every loaded theme class by its `theme-map.json` folder into `{id, label, light, dark}` entries.
     * @returns {Object[]}
     */
    getThemeFamilies() {
        let me       = this,
            windowId = me.up('viewport')?.windowId ?? me.windowId,
            loaded   = (Neo.windowConfigs?.[windowId] || Neo.config).themes ?? [],
            themeMap = Neo.cssMap?.fileInfo?.themes ?? {},
            byFolder = new Map();

        loaded.forEach(theme => {
            let folder = themeMap[theme]?.[0] || me.deriveFamilyFolder(theme),
                scheme = me.getScheme(theme),
                family = byFolder.get(folder);

            if (!family) {
                family = {
                    dark : null,
                    id   : folder,
                    label: me.formatFamilyLabel(folder),
                    light: null
                };
                byFolder.set(folder, family)
            }

            family[scheme] ??= theme
        });

        return [...byFolder.values()].sort((a, b) => {
            if (a.id === 'theme-neo') return -1;
            if (b.id === 'theme-neo') return 1;
            return a.label.localeCompare(b.label)
        })
    }

    /**
     * @summary Labels each family choice cleanly, tagging single-scheme families with their declared scheme.
     * @param {String} theme
     * @returns {String}
     * @protected
     */
    getThemeLabel(theme) {
        let family = this.getThemeFamilies().find(entry => entry.light === theme || entry.dark === theme);

        if (!family) {
            return super.getThemeLabel(theme)
        }

        if (family.light && family.dark) {
            return family.label
        }

        return `${family.label} (${family.dark ? 'dark' : 'light'})`
    }

    /**
     * @summary Rebuilds family choices once the theme map reaches the App worker.
     */
    onConstructed() {
        super.onConstructed();
        reapplyOnThemeMap(this, () => this.syncPresentation())
    }

    /**
     * @summary Projects one choice per theme family matching the active scheme, then notifies listeners.
     * @protected
     */
    syncPresentation() {
        let me       = this,
            active   = me.activeTheme,
            scheme   = me.getScheme(active),
            families = me.getThemeFamilies(),
            choices  = families.map(family => {
                if (family.light === active || family.dark === active) {
                    return active
                }

                return family[scheme] || family.dark || family.light
            }).filter(Boolean);

        if (!Neo.isEqual(me.themes, choices)) {
            me._themes = choices
        }

        super.syncPresentation();

        let family = me.getActiveFamily();

        me.fire('familyStateChange', {
            activeFamily: family,
            activeScheme: scheme,
            activeTheme : active
        })
    }
}

export default Neo.setupClass(ThemeSwitcher);
