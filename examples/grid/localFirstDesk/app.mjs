import BaseViewport        from '../../../src/container/Viewport.mjs';
import BorrowerContainer   from './BorrowerContainer.mjs';
import MainContainer       from './MainContainer.mjs';
import {resolveStartTheme} from '../../../src/util/Theme.mjs';

/**
 * @summary Boots the Owner Local-First Order Desk, or mounts a linked Borrower window attached strictly to
 * Window 1's single-owner `StateProvider` (`{parent: desk.getStateProvider()}`) validated by `Neo.bootingWindowId`
 * and `nativeRoute`.
 * @returns {Promise<Neo.controller.Application>}
 */
export async function onStart() {
    const windowId = Neo.bootingWindowId,
          config   = Neo.windowConfigs?.[windowId] || Neo.config,
          params   = new URLSearchParams(config?.url?.search || ''),
          theme    = resolveStartTheme(config);

    if (params.get('borrower') !== '1') {
        return Neo.app({
            mainView: {module: MainContainer, theme},
            name    : BorrowerContainer.ownerAppName,
            windowId
        })
    }

    const app = Neo.app({
        mainView: {
            cls   : ['neo-examples-grid-local-first-desk', 'neo-examples-grid-local-first-desk-borrower'],
            layout: 'fit',
            module: BaseViewport,
            theme
        },
        name    : 'LocalFirstDeskBorrower',
        windowId
    });

    const data = await Neo.Main.getWindowData({windowId}).catch(() => null);

    if (app.isDestroyed) {
        return app
    }

    const resolved = BorrowerContainer.resolveOwnerDesk({data, windowId}),
          desk     = resolved?.desk || null;

    if (desk) {
        app.mainView.theme = desk.getTheme();
        app.mainView.observeConfig(desk, 'theme', nextTheme => {
            if (!app.isDestroyed && !app.mainView.isDestroyed && nextTheme) {
                app.mainView.theme = nextTheme
            }
        })
    }

    app.mainView.add({
        module       : BorrowerContainer,
        ownerWindowId: resolved?.ownerWindowId || null,
        stateProvider: desk
            ? {
                data  : {isBorrower: true, isDisconnected: false},
                parent: desk.getStateProvider()
            }
            : {
                data: {...BorrowerContainer.disconnectedData}
            }
    });

    return app
}
