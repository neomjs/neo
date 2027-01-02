import {resolveStartTheme} from '../../../src/util/Theme.mjs';
import Viewport            from './Viewport.mjs';
import Provider            from '../../../src/state/Provider.mjs';

/**
 * @summary Boots the Solar System page, or a popup window joined to the opener's shared desk and state.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => {
    let {bootingWindowId: windowId} = Neo,
        config                      = Neo.windowConfigs?.[windowId] || Neo.config,
        params                      = new URLSearchParams(config.url?.search || ''),
        ownerId                     = params.get('owner'),
        ownerApp                    = ownerId && Neo.apps?.[ownerId],
        ownerProvider               = ownerApp?.mainView?.getStateProvider?.(),
        isPopup                     = params.get('desk') === '1' && Boolean(ownerProvider),
        theme                       = resolveStartTheme(config),
        mainView                    = {module: Viewport, isOwner: !isPopup, theme};

    if (isPopup) {
        mainView.stateProvider = Neo.create(Provider, {parent: ownerProvider})
    }

    return Neo.app({
        mainView,
        name: 'Neo.examples.worker.solarSystem',
        windowId
    })
};
