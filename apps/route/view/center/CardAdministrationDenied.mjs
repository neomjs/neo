import Container from '../../../../src/container/Base.mjs';
import Label     from '../../../../src/component/Label.mjs';

/**
 * @summary Access denied page of the Route app, shown when no user is active or the route contains the ID of a different user.
 *
 * @class Route.view.center.CardAdministrationDenied
 * @extends Neo.container.Base
 */
class CardAdministrationDenied extends Container {
    static config = {
        /**
         * @member {String} className='Route.view.center.CardAdministrationDenied'
         * @protected
         */
        className: 'Route.view.center.CardAdministrationDenied',
        baseCls: ['route_card_simple_page','neo-container'],

        vdom: {
            tag : 'h1',
            text: 'Access Denied.'
        }
    }
}

export default Neo.setupClass(CardAdministrationDenied);
