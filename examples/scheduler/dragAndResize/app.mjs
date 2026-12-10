import Viewport        from './Viewport.mjs';
import {getStartTheme} from '../../../src/util/Theme.mjs';

export const onStart = () => Neo.app({
    mainView: {module: Viewport, theme: getStartTheme(Neo.config)},
    name    : 'SchedulerDragAndResize'
});
