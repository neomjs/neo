import {resolveStartTheme} from '../../../src/util/Theme.mjs';
import Viewport           from './WatchedViewport.mjs';
import WatcherViewport    from './WatcherViewport.mjs';
import {watcherAppName, watchedAppName} from './AppNames.mjs';

/**
 * @summary Starts the watched Calendar, or with `?watch=1` the watcher app in the same shared workers.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => {
    let windowId = Neo.bootingWindowId,
        config   = Neo.windowConfigs?.[windowId] || Neo.config,
        watching = new URLSearchParams(config.url?.search).has('watch'),
        theme    = resolveStartTheme(config);

    return Neo.app({
        mainView: {module: watching ? WatcherViewport : Viewport, theme},
        name    : watching ? watcherAppName : watchedAppName
    })
};
