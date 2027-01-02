import Container from '../../../../src/container/Base.mjs';
import Label     from '../../../../src/component/Label.mjs';

/**
 * @summary Administration page of the Route app, which names the active user it granted access to.
 *
 * @class Route.view.center.CardAdministration
 * @extends Neo.container.Base
 */
class CardAdministration extends Container {
    static config = {
        /**
         * @member {String} className='Route.view.center.CardAdministration'
         * @protected
         */
        className: 'Route.view.center.CardAdministration',
        baseCls: ['route_card_simple_page', 'neo-container'],

        /**
         * Username rendered in the access-granted heading.
         * @member {String} username_=''
         * @reactive
         */
        username_: '',

        vdom: {
            tag : 'h1',
            text: 'Access Granted.'
        }
    }


    afterSetUsername(value, oldValue) {
        this.vdom.text = `Access Granted to ${this.username}.`;
    }
}

export default Neo.setupClass(CardAdministration);
