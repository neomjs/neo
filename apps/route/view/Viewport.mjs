import Base     from '../../../src/container/Viewport.mjs';
import MainView from './MainView.mjs';

/**
 * @summary Viewport of the Route app, which fits the main view into the browser window.
 *
 * @class Route.view.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends Base {
    static config = {
        className: 'Route.view.Viewport',
        layout: { ntype: 'fit' },
        items: [{ module: MainView }]
    }
}

export default Neo.setupClass(Viewport);
