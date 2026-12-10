import Viewport from './Viewport.mjs';

/**
 * @summary Starts the Seed Library in the scheme the visitor asked for (`?theme=`), else the one their system prefers.
 * `resolveStartTheme` follows a system preference only to `neo-theme-neo-dark`, so a page pinned to its own pair
 * chooses here.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => {
    let {prefersDarkTheme, themes, url} = Neo.config,
        requested                       = new URLSearchParams(url?.search).get('theme'),
        theme                           = themes.includes(requested) ? requested : (prefersDarkTheme ? 'neo-theme-vega-dark' : 'neo-theme-vega-light');

    return Neo.app({
        mainView: {module: Viewport, theme},
        name    : 'Neo.examples.theme.seedLibrary'
    })
};
