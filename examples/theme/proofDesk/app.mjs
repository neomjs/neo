import Component           from '../../../src/component/Base.mjs';
import BaseViewport        from '../../../src/container/Viewport.mjs';
import StateProvider       from '../../../src/state/Provider.mjs';
import {resolveStartTheme} from '../../../src/util/Theme.mjs';
import Desk                from './Viewport.mjs';
import Loom                from './Loom.mjs';
import Paper               from './Paper.mjs';

/**
 * @summary Boots the requested view in its own window. A detached proof borrows only the provider
 * of the specific live desk that opened it.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => {
    const config = Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config,
          params = new URLSearchParams(config.url.search),
          mode   = params.get('view'),
          theme  = resolveStartTheme(config);
    let mainView = {module: mode === 'loom' ? Loom : Desk, theme};
    if (mode === 'proof') {
        const owner = Neo.apps[params.get('ownerWindowId')]?.mainView;
        mainView = {
            module: BaseViewport, cls: ['loom-detached'], layout: 'base', theme: 'neo-theme-emmy-light',
            items : owner instanceof Desk && !owner.isDestroyed ? [{
                module: Paper, stateProvider: {module: StateProvider, parent: owner.getStateProvider(), data: {face: 'Front'}}
            }] : [{module: Component, text: 'Open Proof Desk and choose Detach proof to view a live sheet.'}]
        }
    }
    return Neo.app({mainView, name: 'Neo.examples.theme.proofDesk'})
};
