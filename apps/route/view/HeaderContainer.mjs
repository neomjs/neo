import Component from '../../../src/component/Base.mjs';
import Container from '../../../src/container/Base.mjs';
import Label     from '../../../src/component/Label.mjs';

/**
 * @summary Header of the Route app, showing the Neo.mjs logo and the title of the showcase.
 *
 * @class Route.view.HeaderContainer
 * @extends Neo.container.Base
 */
class HeaderContainer extends Container {
    static config = {
        /**
         * @member {String} className='Route.view.HeaderContainer'
         * @protected
         */
        className: 'Route.view.HeaderContainer',
        baseCls: ['route', 'neo-container', 'route_header'],
        height: 242,
        /**
         * @member {Object[]} items
         */
        items: [
            {
                module: Component,
                reference: 'logo',
                width: 140,
                height: 140,
                cls: ['center'],
                vdom: {
                    tag: 'img',
                    src: 'https://raw.githubusercontent.com/neomjs/pages/main/resources_pub/images/logo_rounded.svg'
                }
            },
            {
                module: Label,
                text: 'neo.mjs routes showcase',
                cls: ['headline-caption']
            }
        ],
        layout: { ntype: 'vbox', align: 'stretch' }
    }
}

export default Neo.setupClass(HeaderContainer);
