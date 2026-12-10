import Button          from '../../../src/button/Base.mjs';
import Component       from '../../../src/component/Base.mjs';
import Image           from '../../../src/component/Image.mjs';
import Container       from '../../../src/container/Base.mjs';
import {briefs, stock} from '../model/Carving.mjs';
import {shadowImage}   from '../model/Projection.mjs';

/**
 * @summary Two commissions on the same physical blank, each protecting the other view.
 * @class Umbra.view.CommissionBook
 * @extends Neo.container.Base
 */
class CommissionBook extends Container {
    static config = {
        /** @member {String} className='Umbra.view.CommissionBook' */
        className: 'Umbra.view.CommissionBook',
        /**
         * @member {String[]} cls=['umbra-book']
         */
        cls: ['umbra-book'],
        /** @member {Object[]} items Briefs and links to their workbenches. */
        items: [
            {module: Component, tag: 'h2', text: 'Commission book'},
            {
                module: Component,
                cls   : ['umbra-lede'],
                text  : 'One sculpture casts a cat and a teapot. Change one shadow while the other holds its shape.'
            },
            {
                module: Container,
                cls   : ['umbra-pair'],
                layout: 'base',
                items : briefs.map((b) => ({
                    module: Container,
                    cls   : ['umbra-commission'],
                    layout: 'base',
                    items : [
                        {
                            module: Image,
                            cls   : ['umbra-cover'],
                            src   : shadowImage(stock, b.axis ? 90 : 0),
                            alt   : b.working + ' silhouette of the original blank'
                        },
                        {
                            module: Component,
                            cls   : ['umbra-register'],
                            text  : b.working + ' working plate · ' + b.pinned + ' pinned'
                        },
                        {module: Component, tag: 'h3', text: b.title},
                        {module: Component, text: b.brief},
                        {
                            module   : Button,
                            text     : 'Open commission',
                            ariaLabel: 'Open ' + b.title,
                            url      : '#/studio/' + b.id,
                            urlTarget: '_self'
                        }
                    ]
                }))
            }
        ],
        /** @member {String} layout='base' */
        layout: 'base'
    };
}
export default Neo.setupClass(CommissionBook);
