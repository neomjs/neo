import Viewport        from './Viewport.mjs';
import {getStartTheme} from '../../../src/util/Theme.mjs';

/**
 * @summary Starts the office move cascade example in the theme the window paints first
 * (`Neo.util.Theme#getStartTheme`).
 * @returns {Neo.controller.Application}
 */
export const onStart = () => Neo.app({
    mainView: {module: Viewport, theme: getStartTheme(Neo.config)},
    name    : 'GanttCascade'
});
