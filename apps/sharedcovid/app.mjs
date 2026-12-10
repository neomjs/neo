import {resolveStartTheme} from '../../src/util/Theme.mjs';
import MainContainer       from './view/MainContainer.mjs';

/**
 * @summary Starts SharedCovid in the scheme requested by its catalog launch. A SharedWorker serves multiple
 * windows, so the booting window's configuration determines the starting theme.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => Neo.app({
    appThemeFolder: 'covid',
    mainView      : {module: MainContainer, theme: resolveStartTheme(Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config)},
    name          : 'SharedCovid'
});
