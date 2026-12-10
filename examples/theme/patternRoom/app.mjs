import Viewport from './Viewport.mjs';

/**
 * @summary Starts Pattern Room in the requested or system-preferred Emmy theme.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => {
    let {prefersDarkTheme, themes, url} = Neo.config,
        requested                       = new URLSearchParams(url?.search).get('theme'),
        theme                           = themes.includes(requested) ? requested : (prefersDarkTheme ? 'neo-theme-emmy-dark' : 'neo-theme-emmy-light');

    return Neo.app({
        mainView: {module: Viewport, theme},
        name    : 'Neo.examples.theme.patternRoom'
    })
};
