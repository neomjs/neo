import Viewport from './Viewport.mjs';

export const onStart = () => {
    const {prefersDarkTheme, themes, url} = Neo.config,
          requested                       = new URLSearchParams(url?.search).get('theme'),
          theme                           = themes.includes(requested)
              ? requested
              : (prefersDarkTheme ? 'neo-theme-maryam-dark' : 'neo-theme-maryam-light');

    return Neo.app({
        mainView: {module: Viewport, theme},
        name    : 'Neo.examples.theme.floorSheet'
    })
};
