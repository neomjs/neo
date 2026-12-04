import Viewport        from './Viewport.mjs';
import {getStartTheme} from '../../../src/util/Theme.mjs';

/**
 * @summary Boots the dental practice's appointment editor example in the theme the window paints first.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => Neo.app({
    mainView: {module: Viewport, theme: getStartTheme(Neo.config)},
    name    : 'SchedulerEventEditor'
});
