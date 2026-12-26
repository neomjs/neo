import {getStartTheme} from '../../../src/util/Theme.mjs';
import Viewport        from './Viewport.mjs';

/**
 * @summary Starts the record-sleeve press in its configured scheme.
 */
export const onStart = () => Neo.app({
    mainView: {module: Viewport, theme: getStartTheme(Neo.config)},
    name    : 'Neo.examples.theme.overprint'
});
