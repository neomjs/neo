import Container from '../../../../src/container/Base.mjs';
import Label from '../../../../src/component/Label.mjs';

/**
 * @summary Contact page of the Route app, with a link to the Neo.mjs repository on GitHub.
 *
 * @class Route.view.center.CardContact
 * @extends Neo.container.Base
 */
class CardContact extends Container {
    static config = {
        /**
         * @member {String} className='Route.view.center.CardContact'
         * @protected
         */
        className: 'Route.view.center.CardContact',
        baseCls: ['route_card_simple_page', 'neo-container'],

        items: [
            { cls : ['route_card_simple_page'], vdom: { cn: [
                {tag: 'h1', text: 'Contact' },
                {tag: 'a',  href: 'https://github.com/neomjs/neo', target: '_blank', text: 'please visit https://github.com/neomjs/neo'}
            ] } }
        ]
    }
}

export default Neo.setupClass(CardContact);
