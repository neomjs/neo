import MainContainer   from './view/MainContainer.mjs';
import {getStartTheme} from '../../../src/util/Theme.mjs';

/**
 * @summary Starts the editor in the theme the window paints first (`Neo.util.Theme#getStartTheme`).
 * @returns {Neo.controller.Application}
 */
export const onStart = () => Neo.app({
    mainView: {module: MainContainer, theme: getStartTheme(Neo.config)},
    name    : 'Neo.examples.toolbar.application'
});
