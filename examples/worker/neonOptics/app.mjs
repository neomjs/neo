import BenchCodec          from './BenchCodec.mjs';
import OpticsViewport      from './Viewport.mjs';
import {resolveStartTheme} from '../../../src/util/Theme.mjs';

/**
 * @summary Boots Neon Optics in the requested `?theme=` and window mode (`bench`, `desk`, `desk-popup`, or `tearout`).
 * @returns {Neo.controller.Application}
 */
export const onStart = () => {
    let {bootingWindowId: windowId} = Neo,
        config                      = Neo.windowConfigs?.[windowId] || Neo.config,
        url                         = config.url?.href ? new URL(config.url.href) : null,
        params                      = url?.searchParams,
        windowMode                  = params?.has('tearout')
            ? 'tearout'
            : params?.has('desk')
                ? 'desk-popup'
                : params?.get('mode') === 'desk'
                    ? 'desk'
                    : 'bench';

    return Neo.app({
        mainView: {
            module        : OpticsViewport,
            deskRole      : params?.get('desk') || 'lamp',
            openingCircuit: windowMode === 'bench' && url?.hash ? BenchCodec.decode(url.hash) : null,
            ownerParam    : params?.get('owner') || null,
            theme         : resolveStartTheme(config),
            windowMode
        },
        name: 'Neo.examples.worker.neonOptics'
    })
};
