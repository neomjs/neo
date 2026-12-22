import NativeTarget from './view/dock/NativeTarget.mjs';
import Viewport     from './view/Viewport.mjs';

export const onStart = () => {
    const windowId = Neo.bootingWindowId, config=Neo.windowConfigs?.[windowId]??Neo.config,
          vessel   = new URLSearchParams(config.url?.search).has('tearout');
    return Neo.app({
        name:'TidewatchWatchroom',windowId,
        mainView:vessel?NativeTarget:Viewport
    })
};
