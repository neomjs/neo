import {decodeSceneHash}   from './urlCodec.mjs';
import DeskCoordinator     from './DeskCoordinator.mjs';
import {deskRoles}         from './deskRoles.mjs';
import DeskWindow          from './DeskWindow.mjs';
import GravityViewport     from './Viewport.mjs';
import {resolveStartTheme} from '../../../src/util/Theme.mjs';
import Viewport            from '../../../src/container/Viewport.mjs';

/**
 * @summary Opens the observatory in the requested theme.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => {
    let config   = Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config,
        url      = new URL(config.url.href),
        deskRole = url.searchParams.get('desk'),
        ownerId  = url.searchParams.get('owner'),
        theme    = resolveStartTheme(config),
        popup    = Object.hasOwn(deskRoles, deskRole) && DeskCoordinator.windows.get(ownerId)?.deskRole === 'overview';

    return Neo.app({
        mainView: popup ? {
            module: Viewport,
            items : [{module: DeskWindow, deskRole, ownerId}],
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
