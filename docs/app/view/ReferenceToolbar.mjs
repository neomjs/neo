import {isDescriptor} from '../../../src/core/ConfigSymbols.mjs';
import Button         from '../../../src/button/Base.mjs';
import Component      from '../../../src/component/Base.mjs';
import SearchField    from '../../../src/form/field/Search.mjs';
import Toolbar        from '../../../src/toolbar/Base.mjs';

/**
 * @summary Both hosts keep search mounted while results, routes and filters change underneath it.
 * Hosts may insert their own actions before or after search using the keyed items.
 * @class Docs.view.ReferenceToolbar
 * @extends Neo.toolbar.Base
 */
class ReferenceToolbar extends Toolbar {
    static config = {
        /**
         * @member {String} className='Docs.view.ReferenceToolbar'
         * @protected
         */
        className: 'Docs.view.ReferenceToolbar',
        /**
         * @member {String[]} cls=['reader-tools']
         * @reactive
         */
        cls: ['reader-tools'],
        /**
         * @member {Object} itemDefaults
         * @reactive
         */
        itemDefaults: {module: Component},
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                browse: {
                    module   : Button,
                    ariaLabel: 'Browse classes',
                    cls      : ['browse-classes'],
                    iconCls  : 'fa-solid fa-bars',
                    reference: 'browse',
                    weight   : 10
                },
                search: {
                    module         : SearchField,
                    cls            : ['search-band'],
                    flex           : 1,
                    labelText      : 'Search API',
                    listeners      : {change: 'up.onSearchChange'},
                    placeholderText: 'Search classes and members',
                    reference      : 'search',
                    weight         : 30
                }
            }
        }
    }
}

export default Neo.setupClass(ReferenceToolbar);
