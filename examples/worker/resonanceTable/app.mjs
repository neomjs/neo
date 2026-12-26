import ResonanceViewport   from './Viewport.mjs';
import {resolveStartTheme} from '../../../src/util/Theme.mjs';

/**
 * @summary Boots Resonance Table in the requested `?theme=` (defaulting to Neo Dark for luminescent wave contrast).
 * @returns {Neo.controller.Application}
 */
export const onStart = () => Neo.app({
    mainView: {module: ResonanceViewport, theme: resolveStartTheme(Neo.config)},
    name    : 'Neo.examples.worker.resonanceTable'
});
