import Viewport from '../../examples/theme/specimen/Viewport.mjs';

export const onStart = () => Neo.app({
    mainView: {module: Viewport, theme: 'neo-theme-thread-desk-light'},
    name    : 'ThreadDesk'
});
