import Viewport from './Viewport.mjs';

export const onStart = () => {
    let {prefersDarkTheme, themes, url} = Neo.config,
        requested                       = new URLSearchParams(url?.search).get('theme'),
        theme                           = themes.includes(requested) ? requested : (prefersDarkTheme ? 'neo-theme-ada-dark' : 'neo-theme-ada-light');

    return Neo.app({
        mainView: {module: Viewport, theme},
        name    : 'Neo.examples.theme.noteG'
    })
};
