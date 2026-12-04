import Catalog  from '../../../src/localization/Catalog.mjs';
import Viewport from './Viewport.mjs';
import catalogs from './catalogs.mjs';
import de       from '../../../src/localization/catalogs/de.mjs';

/**
 * @summary Opens the page in the theme the address names, else in the scheme the system prefers, and in the voice it
 * names: `?lang=de` for German, English otherwise. The Engine's own German catalog is registered first, since it is
 * what translates the search above the page.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => {
    let {prefersDarkTheme, themes, url} = Neo.config,
        params                          = new URLSearchParams(url?.search),
        lang                            = params.get('lang'),
        requested                       = params.get('theme'),
        theme                           = themes.includes(requested) ? requested : (prefersDarkTheme ? 'neo-theme-clio-dark' : 'neo-theme-clio-light');

    Catalog.registerEngineCatalog('de', de);

    return Neo.app({
        mainView: {module: Viewport, localeProvider: {locale: Object.hasOwn(catalogs, lang) ? lang : 'en'}, theme},
        name    : 'Neo.examples.theme.daybook'
    })
};
