import TunnelViewport      from './Viewport.mjs';
import {resolveStartTheme} from '../../../src/util/Theme.mjs';

/**
 * @summary Boots Aether Tunnel in the requested theme, defaulting to Neo Dark for smoke contrast.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => Neo.app({
    mainView: {module: TunnelViewport, theme: resolveStartTheme(Neo.config)},
    name    : 'Neo.examples.worker.aetherTunnel'
});
