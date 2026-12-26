import DeskCoordinator     from './DeskCoordinator.mjs';
import DeskWindow          from './DeskWindow.mjs';
import GravityViewport     from './Viewport.mjs';
import {resolveStartTheme} from '../../../src/util/Theme.mjs';
import SceneCodec          from './SceneCodec.mjs';
import Viewport            from '../../../src/container/Viewport.mjs';

/**
 * @summary Opens the observatory in the requested theme.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => {
    let {bootingWindowId: windowId} = Neo,
        config                      = Neo.windowConfigs?.[windowId] || Neo.config,
        url                         = new URL(config.url.href),
        ownerId                     = url.searchParams.get('owner'),
        theme                       = resolveStartTheme(config),
        groups                      = Neo.currentWorker.canvasGroups.windows,
        popup                       = ownerId && groups.has(windowId) && groups.get(windowId) === groups.get(ownerId) && DeskCoordinator.admit(ownerId, url.searchParams.get('popup'));

    return Neo.app({
        mainView: popup ? {
            module: Viewport,
            items : [{module: DeskWindow, deskRole: popup.role, ownerId, popup}],
            layout: 'fit',
            theme
        } : {
            module      : GravityViewport,
            openingScene: SceneCodec.decode(url.hash),
            theme
        },
        name: 'Neo.examples.worker.gravityDesk'
    })
};
