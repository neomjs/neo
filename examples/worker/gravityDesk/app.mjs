import GravityViewport     from './Viewport.mjs';
import {resolveStartTheme} from '../../../src/util/Theme.mjs';

/**
 * @summary Opens the observatory in the requested theme.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => Neo.app({
    mainView: {module: GravityViewport, theme: resolveStartTheme(Neo.config)},
    name    : 'Neo.examples.worker.gravityDesk'
});
