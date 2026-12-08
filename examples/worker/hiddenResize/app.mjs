import MainContainer       from './MainContainer.mjs';
import {resolveStartTheme} from '../../../src/util/Theme.mjs';

/**
 * @summary Boots the example in the theme `?theme=` names when it is configured, else in Neo Light/Dark.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => Neo.app({
    mainView: {module: MainContainer, theme: resolveStartTheme(Neo.config)},
    name    : 'Neo.examples.worker.hiddenResize'
});
