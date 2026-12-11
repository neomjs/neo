import Host from './app/view/Host.mjs';

export const onStart = () => {
    let windowId     = Neo.bootingWindowId,
        initialRoute = Neo.windowConfigs?.[windowId]?.hash ?? Neo.config.hash ?? '';

    return Neo.app({
        mainView: {module: Host, initialRoute},
        name    : 'Docs'
    })
};
