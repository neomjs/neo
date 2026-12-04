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
 * @summary The theme the window paints first, by the rules of `Neo.util.Theme#resolveStartTheme`: `?theme=` when it is
 * configured, else the first configured theme with the requested light or dark suffix, else the stored choice when it
 * is configured, else `neo-theme-neo-dark` when the system prefers dark and that theme is configured, else the first
 * configured theme. This module ships alone (builds copy it, and a workspace keeps its own copy), so it cannot import
 * that function: `test/playwright/unit/main/MicroLoaderStartTheme.spec.mjs` drives both over one table.
 * @param {Object}      config
 * @param {Boolean}     [config.prefersDarkTheme] Whether the system prefers a dark theme
 * @param {String|null} [config.stored]           The theme the user chose on an earlier visit
 * @param {String[]}    config.themes             The configured theme names
 * @param {Object|URL}  [config.url]              The page location, whose search may name a theme
 * @returns {String}
 */
function resolveStartTheme({prefersDarkTheme, stored, themes, url}) {
    const requested = new URLSearchParams(url?.search).get('theme'),
          dark      = 'neo-theme-neo-dark';

    if (themes.includes(requested)) return requested;

    const scheme   = /^neo-theme-(?:[\w-]+-)?(light|dark)$/.exec(requested)?.[1],
          fallback = scheme && themes.find(theme => theme.startsWith('neo-theme-') && theme.endsWith('-' + scheme));

    if (fallback) return fallback;
    if (themes.includes(stored)) return stored;
    if (prefersDarkTheme && themes.includes(dark)) return dark;

    return themes[0]
}

import(new URL('./neo-config.json', document.baseURI).href, {with: {type: 'json'}}).then(async ({default: {themeCatalog, ...config}}) => {
    if (themeCatalog) {
        const requested = new URLSearchParams(document.location.search).get('theme');

        config.themes = await loadThemeCatalog(config.themes, requested)
    }

    // The theme the window paints first, settled before Main stamps it and the workers receive the config.
    if (config.themes?.length) {
        config.startTheme = resolveStartTheme({
            prefersDarkTheme: globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches,
            stored          : readStoredTheme(config.themeStorageKey),
            themes          : config.themes,
            url             : document.location
        })
    }

    globalThis.Neo = {config};
    import(config.mainPath)
})
