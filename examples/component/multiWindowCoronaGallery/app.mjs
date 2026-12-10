import {resolveStartTheme} from '../../../src/util/Theme.mjs';
import Viewport            from './Viewport.mjs';

/**
 * @summary Starts the Gallery in the booting window's requested scheme. In a SharedWorker,
 * `Neo.config` belongs to the first window, so use the booting window's own configuration.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => Neo.app({
    mainView: {module: Viewport, theme: resolveStartTheme(Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config)},
    name    : 'Neo.examples.component.multiWindowCoronaGallery'
});
