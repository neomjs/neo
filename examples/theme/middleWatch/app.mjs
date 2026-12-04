import Viewport from './Viewport.mjs';

/**
 * @summary Opens the desk in the theme the address names, else in the night scheme: night is where a watch is stood.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => {
    const {themes, url} = Neo.config,
          night         = 'neo-theme-mnemosyne-dark',
          requested     = new URLSearchParams(url?.search).get('theme'),
          theme         = themes.includes(requested) ? requested : themes.includes(night) ? night : themes[0];

    return Neo.app({
        mainView: {module: Viewport, theme},
        name    : 'Neo.examples.theme.middleWatch'
    })
};
