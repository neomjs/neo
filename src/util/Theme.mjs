/**
 * @module Neo.util.Theme
 * @summary Dependency-free theme rules shared by the runtime and source tooling.
 */

/**
 * The class that resolves component bindings against local roles in an enclosing theme.
 * @type {String}
 */
export const THEME_SCOPE_CLASS = 'neo-theme-scope';

/**
 * The engine density classes that re-value the `--neo-control-*` sizing family.
 * @type {String[]}
 */
export const DENSITY_CLASSES = Object.freeze([
    'neo-density-compact',
    'neo-density-comfortable'
]);

/**
 * The allowed category stems of theme role custom properties.
 * @type {String[]}
 */
export const ROLE_CATEGORIES = Object.freeze([
    'color', 'space', 'control', 'font', 'line-height', 'letter-spacing', 'radius',
    'border-width', 'focus-ring', 'opacity', 'elevation', 'duration', 'ease'
]);

const roleName = new RegExp(`^--neo-(?:${ROLE_CATEGORIES.join('|')})-[a-z0-9]+(?:-[a-z0-9]+)*$`);

/**
 * @summary Identifies an engine density class (`neo-density-compact`, `neo-density-comfortable`).
 * @param {String} cls CSS class token.
 * @returns {Boolean}
 */
export function isDensityClass(cls) {
    return DENSITY_CLASSES.includes(cls)
}

/**
 * @summary Identifies a named theme carrier. A role scope keeps the enclosing theme.
 * @param {String} cls CSS class token.
 * @returns {Boolean}
 */
export function isThemeClass(cls) {
    return cls !== THEME_SCOPE_CLASS && cls.startsWith('neo-theme-')
}

/**
 * @summary Identifies a role custom property using the same grammar as the theme build.
 * @param {String} name CSS custom property name.
 * @returns {Boolean}
 */
export function isThemeRole(name) {
    return typeof name === 'string' && roleName.test(name)
}

/**
 * @summary Reports whether a VDOM node needs an automatic `neo-theme-scope` carrier.
 *
 * Inline theme-role custom properties (`--neo-color-*`, etc.) and nested density classes without a sibling
 * `neo-theme-*` carrier require `neo-theme-scope` so component `theme-base` bindings re-evaluate locally.
 *
 * @param {Object} node VDOM node carrying `cls` and/or `style`.
 * @returns {Boolean}
 */
export function needsThemeScope(node) {
    const {cls, style} = node ?? {};

    if (style && Object.keys(style).some(name => isThemeRole(name) && style[name] != null && style[name] !== '')) {
        return true
    }

    if (!cls) {
        return false
    }

    if (typeof cls === 'string') {
        if (!cls.includes('neo-density-')) {
            return false
        }

        const tokens = cls.trim().split(/\s+/);
        return tokens.some(isDensityClass) && !tokens.some(isThemeClass)
    }

    return cls.some(isDensityClass) && !cls.some(isThemeClass)
}

/**
 * @summary Maps a class to its theme-map namespace, omitting only the leading application view segment.
 * @param {String} className Class name used by the theme loader.
 * @param {String|null} [appThemeFolder] Optional application theme-root projection.
 * @returns {String} The namespace used in the theme map's fileInfo.
 */
export function getThemeNamespace(className, appThemeFolder) {
    if (className.startsWith('Neo.')) return className;

    const parts = className.split('.'), root = parts.shift();

    if (parts[0] === 'view') parts.shift();

    return `apps.${appThemeFolder || root.toLowerCase()}.${parts.join('.')}`
}

/**
 * @summary Converts a theme-map namespace into its CSS path below a theme folder.
 * @param {String} namespace Resolved by {@link getThemeNamespace} for an app class.
 * @returns {String} Stylesheet path, including its extension.
 */
export function getThemeSheetPath(namespace) {
    return (namespace.startsWith('Neo.') ? namespace.substring(4) : namespace).replaceAll('.', '/') + '.css'
}

/**
 * @summary Locates a theme resource relative to the App worker in the current build.
 * @param {String} filename Resource filename.
 * @param {Object} config Worker configuration.
 * @returns {String} Worker-relative resource path.
 */
export function getThemeResourcePath(filename, {environment, workerBasePath}) {
    let prefix = environment === 'development' || environment === 'dist/esm' ? '../../' : '';

    if (workerBasePath?.includes('node_modules')) prefix += '../../';

    return (prefix || './') + 'resources/' + filename
}

/**
 * @summary Expands an app's configured theme list with every registered theme from `theme-map.json`, keeping
 * configured choices first and placing each matching light/dark pair together without adding an unregistered
 * opposite scheme.
 * @param {Object}      [data={}]
 * @param {String[]}    [data.catalog=[]]     Registered theme class names from `resources/theme-map.json`
 * @param {String[]}    [data.preferred=[]]   Configured themes in startup preference order
 * @param {String|null} [data.requested=null] Theme explicitly named by the page URL
 * @returns {String[]}
 */
export function expandThemeCatalog({catalog=[], preferred=[], requested=null}={}) {
    let names   = new Set([...(preferred || []), ...(catalog || [])]),
        ordered = new Set(),
        alternate;

    for (const name of names.has(requested) ? [requested, ...names] : names) {
        if (ordered.has(name)) {
            continue
        }

        alternate = name.endsWith('-dark') ? name.replace(/-dark$/, '-light') : name.replace(/-light$/, '-dark');

        ordered.add(name);
        names.has(alternate) && ordered.add(alternate)
    }

    return [...ordered]
}

/**
 * @summary Resolves the theme an app starts in: the theme `?theme=` names when the app offers it, else the first
 * offered theme with the requested light or dark suffix, else the user's stored choice when the app offers it, else an
 * explicit `startTheme` configured by the app, else on a dark system `neo-theme-neo-dark` when it is configured or the
 * first configured theme's own dark scheme, else the first configured theme. An explicit request outranks a stored
 * choice, both outrank an app-configured `startTheme`, and all three outrank the system preference.
 *
 * A theme catalog offers every registered theme beside the configured ones: a request or a stored choice may name any
 * of them, while the system preference and the default read only the app's own configured order (`configuredThemes`
 * when present, else `themes`).
 * @param {Object}      config
 * @param {String[]}    [config.configuredThemes] The app's own configured theme order before catalog expansion
 * @param {String[]}    [config.offered]          Every theme a request or stored choice may name, `themes` by default
 * @param {Boolean}     [config.prefersDarkTheme] Whether the system prefers a dark theme
 * @param {String|null} [config.startTheme]       Explicit start theme configured by the app
 * @param {String|null} [config.stored]           The theme the user chose on an earlier visit, as the app stored it
 * @param {String|null} [config.storedTheme]      Raw host-forwarded value of `themeStorageKey` from `Neo.config`
 * @param {String[]}    config.themes             The configured or expanded theme names, in the app's order
 * @param {Object|URL}  [config.url]              The current URL as Neo.config.url holds it, or a URL: its search may name a theme
 * @returns {String} The theme name to start in.
 */
export function resolveStartTheme({configuredThemes, offered, prefersDarkTheme, startTheme, stored, storedTheme, themes, url}) {
    let requested = new URLSearchParams(url?.search).get('theme'),
        dark      = 'neo-theme-neo-dark',
        preferred = configuredThemes?.length ? configuredThemes : themes,
        first     = preferred?.[0],
        available = offered || themes || preferred || [],
        saved     = stored ?? storedTheme,
        fallback, own, scheme;

    if (available.includes(requested)) return requested;

    scheme   = /^neo-theme-(?:[\w-]+-)?(light|dark)$/.exec(requested)?.[1];
    fallback = scheme && available.find(theme => theme.startsWith('neo-theme-') && theme.endsWith('-' + scheme));

    if (fallback) return fallback;
    if (available.includes(saved)) return saved;
    if (startTheme) return startTheme;

    if (prefersDarkTheme) {
        // The first theme's own dark scheme: itself when it is dark, else its configured `-dark` partner
        own = first?.endsWith('-dark') ? first : first?.replace(/-light$/, '-dark');

        if (preferred?.includes(dark)) return dark;
        if (preferred?.includes(own)) return own;
    }

    return first
}

/**
 * @summary The theme a window paints first: `startTheme`, which the App worker resolves from the window config
 * (`Neo.worker.App#resolveWindowThemes`). A config whose `startTheme` is unset resolves on demand via
 * {@link #resolveStartTheme}. Main stamps it on the body via `Stylesheet#setThemeMap`, and boot loads only its sheets.
 * @param {Object}      config                    A window's `Neo.config`
 * @param {String[]}    [config.configuredThemes] The app's own configured theme order before catalog expansion
 * @param {Boolean}     [config.prefersDarkTheme] Whether the system prefers a dark theme
 * @param {String|null} [config.startTheme]       The resolved start theme
 * @param {String|null} [config.storedTheme]      Raw host-forwarded value of `themeStorageKey`
 * @param {String[]}    [config.themes]           The themes the app offers
 * @param {Object}      [config.url]              The window's URL, whose search may name a theme
 * @returns {String|undefined}
 */
export function getStartTheme(config) {
    let {startTheme, themes} = config;

    return startTheme || (themes?.length ? resolveStartTheme(config) : themes?.[0])
}

/**
 * @summary The color scheme a theme declares: its `--neo-color-scheme`, which the theme build writes into
 * `theme-map.json` as `schemes`. `null` until that map reaches the App worker, and for a theme the build never saw.
 * @param {String|null} theme A theme class name.
 * @returns {'dark'|'light'|null}
 */
export function declaredScheme(theme) {
    return (theme && globalThis.Neo?.cssMap?.fileInfo?.schemes?.[theme]) || null
}

/**
 * @summary Resolves a component's renderer value for a theme. An explicit `themeMap` entry wins, a `null` one
 * included; otherwise the theme's declared scheme picks from `schemeMap`.
 * @param {String|null} theme A theme class name.
 * @param {Object} themeMap Theme class → renderer value.
 * @param {Object} schemeMap `{dark, light}` → renderer value.
 * @returns {*} `undefined` when neither answers.
 */
export function resolveThemeValue(theme, themeMap, schemeMap) {
    if (theme && Object.hasOwn(themeMap, theme)) return themeMap[theme];

    const scheme = declaredScheme(theme);
    return scheme ? schemeMap[scheme] : undefined
}

/**
 * @summary Re-applies a component's color scheme once the theme map arrives, if it has not yet. A component built
 * before the map resolves a theme its `themeMap` does not name to its fallback; the declared scheme can only
 * answer after `Neo.worker.App#createThemeMap` fires `themeMapLoaded`.
 * @param {Neo.component.Base} component Offers `themeMap`, `getTheme()` and `applyColorScheme()`.
 * @param {Function} [reapply] Replaces the default: `applyColorScheme()` for a theme `themeMap` does not name.
 */
export function reapplyOnThemeMap(component, reapply = () => {
    Object.hasOwn(component.themeMap, component.getTheme() ?? '') || component.applyColorScheme()
}) {
    const {Neo} = globalThis;

    !Neo?.cssMap?.fileInfo && Neo?.currentWorker?.on?.('themeMapLoaded', () => {
        component.isDestroyed || reapply()
    }, component, {once: true})
}

const themeHookRequests = new Map();

/**
 * @summary Loads the current build's CSS hook manifest once per resource path.
 * @param {Object} config App worker configuration.
 * @returns {Promise<Object|null>} Version 1 manifest, or null when the build has none.
 */
export function loadThemeHookManifest(config) {
    const path = getThemeResourcePath('theme-hooks.json', config);

    if (!themeHookRequests.has(path)) {
        themeHookRequests.set(path, fetch(path)
            .then(response => response.ok ? response.json() : null)
            .then(manifest => manifest?.schemaVersion === 1 ? manifest : null)
            .catch(() => null))
    }

    return themeHookRequests.get(path)
}
