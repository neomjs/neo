import {resolveStartTheme} from '../../src/util/Theme.mjs';
import MainContainer       from './view/MainContainer.mjs';

/**
 * @summary Starts SharedCovid in the scheme requested by its catalog launch.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => Neo.app({
    appThemeFolder: 'covid',
    mainView      : {module: MainContainer, theme: resolveStartTheme(Neo.config)},
    name          : 'SharedCovid'
});
