import Component           from '../../../src/component/Base.mjs';
import Viewport            from '../../../src/container/Viewport.mjs';
import StateProvider       from '../../../src/state/Provider.mjs';
import {resolveStartTheme} from '../../../src/util/Theme.mjs';
import Board               from './Board.mjs';
import Desk                from './Viewport.mjs';

/**
 * @summary Boots a station desk or the board bound to the desk that opened it.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => {
    let config   = Neo.windowConfigs?.[Neo.bootingWindowId] || Neo.config,
        params   = new URLSearchParams(config.url.search),
        theme    = resolveStartTheme(config),
        mainView = {module: Desk, theme};

    if (params.has('board')) {
        let owner = Neo.apps[params.get('board')]?.mainView;

        mainView = {
            module: Viewport,
            cls   : ['connection-detached'],
            layout: 'base',
            theme,
            items : owner instanceof Desk && !owner.isDestroyed ? [{
                module       : Board,
                stateProvider: {module: StateProvider, parent: owner.getStateProvider()}
            }] : [{module: Component, text: 'Open Last Connection and choose Detach board to see live station calls.'}]
        }
    }

    return Neo.app({mainView, name: 'Neo.examples.theme.lastConnection'})
};
