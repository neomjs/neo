/**
 * @summary Loads the generated theme catalog before Main resolves the start theme. Keeps configured choices first
 * and places each matching light/dark pair together without adding an unregistered opposite scheme.
 * @param {String[]} preferred Configured themes in startup preference order.
 * @param {String|null} requested Theme explicitly named by the page URL.
 * @returns {Promise<String[]>}
 */
async function loadThemeCatalog(preferred, requested) {
    const url = new URL('../resources/theme-map.json', import.meta.url);

    try {
        const response = await fetch(url);

        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const {themes} = await response.json(),
              names    = new Set([...preferred, ...Object.keys(themes)]),
              ordered  = new Set();

        // Main paints the first configured theme before the App Worker starts.
        for (const name of names.has(requested) ? [requested, ...names] : names) {
            if (ordered.has(name)) continue;

            const alternate = name.endsWith('-dark') ? name.replace(/-dark$/, '-light') : name.replace(/-light$/, '-dark');

            ordered.add(name);
            if (names.has(alternate)) ordered.add(alternate)
        }

        return [...ordered]
    } catch (error) {
        console.warn(`Could not load the theme catalog from ${url}: ${error.message}`);
        return preferred
    }
}

/**
 * @summary Reads the theme an app stored for its user, or `null` when there is no key or storage is unavailable.
 * @param {String|null} key The `localStorage` key the app keeps its theme choice under (`themeStorageKey`).
 * @returns {String|null}
 */
function readStoredTheme(key) {
    try {
        return key ? globalThis.localStorage.getItem(key) : null
    } catch {
        return null
    }
}

/**
 * @summary The theme the window paints first, by the rules of `Neo.util.Theme#resolveStartTheme`: `?theme=` when the
 * app offers it, else the first offered theme with the requested light or dark suffix, else the stored choice when the
 * app offers it, else on a dark system `neo-theme-neo-dark` when it is configured or the first configured theme's own
 * dark scheme, else the first configured theme. This module ships alone (builds copy it, and a workspace keeps its own
 * copy), so it cannot import that function: `test/playwright/unit/main/MicroLoaderStartTheme.spec.mjs` drives both over
 * one table.
 * @param {Object}      config
 * @param {String[]}    [config.offered]          Every theme a request or stored choice may name, `themes` by default
 * @param {Boolean}     [config.prefersDarkTheme] Whether the system prefers a dark theme
 * @param {String|null} [config.stored]           The theme the user chose on an earlier visit
 * @param {String[]}    config.themes             The configured theme names, in the app's order
 * @param {Object|URL}  [config.url]              The page location, whose search may name a theme
 * @returns {String}
 */
function resolveStartTheme({offered, prefersDarkTheme, stored, themes, url}) {
    const requested = new URLSearchParams(url?.search).get('theme'),
          dark      = 'neo-theme-neo-dark',
          first     = themes[0],
          available = offered || themes;

    if (available.includes(requested)) return requested;

    const scheme   = /^neo-theme-(?:[\w-]+-)?(light|dark)$/.exec(requested)?.[1],
          fallback = scheme && available.find(theme => theme.startsWith('neo-theme-') && theme.endsWith('-' + scheme));

    if (fallback) return fallback;
    if (available.includes(stored)) return stored;

    if (prefersDarkTheme) {
        const own = first?.endsWith('-dark') ? first : first?.replace(/-light$/, '-dark');

        if (themes.includes(dark)) return dark;
        if (themes.includes(own)) return own;
    }

    return first
}

import(new URL('./neo-config.json', document.baseURI).href, {with: {type: 'json'}}).then(async ({default: {themeCatalog, ...config}}) => {
    // The app's own order: a catalog widens what a request may name, never what the system preference picks
    const configured = config.themes;

    if (themeCatalog) {
        const requested = new URLSearchParams(document.location.search).get('theme');

        config.themes = await loadThemeCatalog(config.themes, requested)
    }

    // The theme the window paints first, settled before Main stamps it and the workers receive the config.
    if (config.themes?.length) {
        config.startTheme = resolveStartTheme({
            offered         : config.themes,
            prefersDarkTheme: globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches,
            stored          : readStoredTheme(config.themeStorageKey),
            themes          : configured?.length ? configured : config.themes,
            url             : document.location
        })
    }

    globalThis.Neo = {config};
    import(config.mainPath)
})
