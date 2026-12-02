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

import(new URL('./neo-config.json', document.baseURI).href, {with: {type: 'json'}}).then(async ({default: {themeCatalog, ...config}}) => {
    if (themeCatalog) {
        const requested = new URLSearchParams(document.location.search).get('theme');

        config.themes = await loadThemeCatalog(config.themes, requested)
    }

    globalThis.Neo = {config};
    import(config.mainPath)
})
