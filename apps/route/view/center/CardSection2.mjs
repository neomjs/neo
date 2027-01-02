import Container from '../../../../src/container/Base.mjs';
import Label     from '../../../../src/component/Label.mjs';

/**
 * @summary Section 2 page of the Route app, shown for the /section2 route.
 *
 * @class Route.view.center.CardSection2
 * @extends Neo.container.Base
 */
class CardSection2 extends Container {
    static config = {
        /**
         * @member {String} className='Route.view.center.CardSection2'
         * @protected
         */
        className: 'Route.view.center.CardSection2',
        baseCls: ['route_card_simple_page','neo-container'],

        vdom: {
            tag : 'h1',
            text: 'This is section 2 of the example.'
        }

    }
}

export default Neo.setupClass(CardSection2);
