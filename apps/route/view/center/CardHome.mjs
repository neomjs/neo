import Container from '../../../../src/container/Base.mjs';
import Label     from '../../../../src/component/Label.mjs';

/**
 * @summary Landing page of the Route app, shown by default and for the /home route.
 *
 * @class Route.view.center.CardHome
 * @extends Neo.container.Base
 */
class CardHome extends Container {
    static config = {
        /**
         * @member {String} className='Route.view.center.CardHome'
         * @protected
         */
        className: 'Route.view.center.CardHome',
        baseCls: ['route_card_simple_page','neo-container'],

        vdom: {
            tag : 'h1',
            text: 'This is the landing page of the example.'
        }
    }
}

export default Neo.setupClass(CardHome);
