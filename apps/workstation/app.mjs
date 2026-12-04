import Viewport            from './view/Viewport.mjs';
import Transaction         from '../../src/manager/Transaction.mjs';
import {getStartTheme}     from '../../src/util/Theme.mjs';
import {resolveBootIntent} from './BootIntent.mjs';

/**
 * @summary Starts each Workstation window on its first viewport instance in the theme it paints first, which
 * `MicroLoader` resolves from the `?theme=` a popup carries.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => {
    const
        windowId = Neo.bootingWindowId,
        config   = Neo.windowConfigs?.[windowId] || Neo.config,
        theme    = getStartTheme(config),
        carried  = config.topologyIdentity;

    // A popup cannot cold-create its absent root before that root selects durable truth.
    if (resolveBootIntent(windowId).mode !== 'default' && carried?.groupId && !Transaction.get(carried.groupId)) {
        config.topologyIdentity = {}
    }

    return Neo.app({
        mainView: {module: Viewport, theme},
        name    : 'Workstation',
        windowId
    })
};
