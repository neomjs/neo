import {resolveStartTheme} from '../../../src/util/Theme.mjs';
import OpticsViewport      from './Viewport.mjs';

/**
 * @summary Boots Neon Optics in the requested `?theme=` (defaulting to Neo Dark for incandescent caustic contrast).
 * @returns {Neo.controller.Application}
 */
export const onStart = () => Neo.app({
    mainView: {module: OpticsViewport, theme: resolveStartTheme(Neo.config)},
    name    : 'Neo.examples.worker.neonOptics'
});
