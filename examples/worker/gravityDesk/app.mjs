import {decodeSceneHash}   from './urlCodec.mjs';
import DeskCoordinator     from './DeskCoordinator.mjs';
import DeskWindow          from './DeskWindow.mjs';
import GravityViewport     from './Viewport.mjs';
import {resolveStartTheme} from '../../../src/util/Theme.mjs';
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
        owner                       = DeskCoordinator.windows.get(ownerId),
        groups                      = Neo.currentWorker.canvasGroups.windows,
        popup                       = owner && groups.has(windowId) && groups.get(windowId) === groups.get(ownerId) && DeskCoordinator.admit(owner, url.searchParams.get('popup'));

    return Neo.app({
        mainView: popup ? {
            module: Viewport,
            items : [{module: DeskWindow, deskRole: popup.role, ownerId, popup}],
            layout: 'fit',
            theme
        } : {
            module      : GravityViewport,
            openingScene: decodeSceneHash(url.hash),
            theme
        },
        name: 'Neo.examples.worker.gravityDesk'
    })
};
