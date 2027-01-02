import {resolveStartTheme} from '../../../src/util/Theme.mjs';
import Viewport            from './Viewport.mjs';

/**
 * @summary Starts each window in the theme its own `?theme=` names, since a SharedWorker serves every window.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => Neo.app({
    mainView: {
        module: Viewport,
        theme : resolveStartTheme(Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config)
    },
    name: 'Neo.examples.worker.earthquakes'
});
