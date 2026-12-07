import Viewport from './Viewport.mjs';

/**
 * @summary Opens the desk in the theme the address names, else in the night scheme: night is where a watch is stood.
 * The ship's clock runs unless the visitor prefers reduced motion or the address holds it (`clock=held`).
 * @returns {Neo.controller.Application}
 */
export const onStart = () => {
    const {prefersReducedMotion, themes, url} = Neo.config,
          night                               = 'neo-theme-mnemosyne-dark',
          params                              = new URLSearchParams(url?.search),
          requested                           = params.get('theme'),
          running                             = !prefersReducedMotion && params.get('clock') !== 'held',
          theme                               = themes.includes(requested) ? requested : themes.includes(night) ? night : themes[0];

    return Neo.app({
        mainView: {module: Viewport, running, theme},
        name    : 'Neo.examples.theme.middleWatch'
    })
};
