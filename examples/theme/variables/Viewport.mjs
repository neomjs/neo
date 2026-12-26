import Component         from '../../../src/component/Base.mjs';
import Container         from '../../../src/container/Base.mjs';
import Viewport          from '../../../src/container/Viewport.mjs';
import Toolbar           from '../../../src/toolbar/Base.mjs';
import Segmented         from '../../../src/button/Segmented.mjs';
import SearchField       from '../../../src/form/field/Search.mjs';
import ComboBox          from '../../../src/form/field/ComboBox.mjs';
import {ROLE_CATEGORIES} from '../../../src/util/Theme.mjs';
import Controller        from './ViewportController.mjs';
import ThemeSwitcher     from '../../../src/button/ThemeSwitcher.mjs';

/**
 * @summary Explores semantic theme roles and component CSS hooks.
 * @class Neo.examples.theme.variables.Viewport
 * @extends Neo.container.Viewport
 */
class VariablesViewport extends Viewport {
    static config = {
        /**
         * @member {String} className
         * @protected
         */
        className: 'Neo.examples.theme.variables.Viewport',
        /**
         * @member {String[]} cls
         * @protected
         */
        cls: ['theme-variables-viewport'],
        /**
         * @member {Neo.controller.Component} controller
         * @protected
         */
        controller: Controller,
        /**
         * @member {Object[]} items
         * @protected
         */
        items: [{
            module: Toolbar,
            cls   : ['theme-variables-header'],
            flex  : 'none',
            items : [{
                module: Component,
                tag   : 'h1',
                text  : 'Theme Variables Explorer'
            }, '->', {
                module         : SearchField,
                flex           : 'none',
                placeholderText: 'Search theme variables...',
                reference      : 'search-field',
                listeners      : {
                    change: 'onSearchChange'
                },
                width: 280
            }, {
                module   : Segmented,
                ariaLabel: 'Density',
                choices  : [
                    {text: 'Default', value: 'default'},
                    {text: 'Compact', value: 'compact'},
                    {text: 'Comfortable', value: 'comfortable'}
                ],
                listeners: {
                    change: 'onDensityChange'
                },
                reference: 'density-selector',
                value    : 'default'
            }, {
                module: ThemeSwitcher
            }]
        }, {
            module: Container,
            cls   : ['theme-variables-navigation'],
            flex  : 'none',
            layout: 'base',
            items : [{
                module   : Segmented,
                ariaLabel: 'Explorer section',
                choices  : [
                    {text: 'Semantic Roles', value: 'roles'},
                    {text: 'Component Hooks', value: 'hooks'}
                ],
                listeners: {
                    change: 'onTabChange'
                },
                reference: 'section-selector',
                value    : 'roles'
            }, {
                module       : ComboBox,
                cls          : ['theme-variables-role-filter'],
                displayField : 'text',
                editable     : false,
                labelPosition: 'top',
                labelText    : 'Role category',
                queryMode    : 'local',
                reference    : 'role-filter',
                store        : [{id: 'all', text: 'All categories'}, ...ROLE_CATEGORIES.map(category => ({id: category, text: category}))],
                triggerAction: 'all',
                useFilter    : false,
                value        : 'all',
                valueField   : 'id',
                width        : 190,
                listeners    : {
                    change: 'onRoleCategoryChange'
                }
            }, {
                module       : ComboBox,
                cls          : ['theme-variables-component-filter'],
                displayField : 'text',
                editable     : false,
                hidden       : true,
                labelPosition: 'top',
                labelText    : 'Component',
                queryMode    : 'local',
                reference    : 'component-filter',
                store        : [{id: 'all', text: 'All components'}],
                triggerAction: 'all',
                useFilter    : false,
                value        : 'all',
                valueField   : 'id',
                width        : 210,
                listeners    : {
                    change: 'onHookComponentChange'
                }
            }]
        }, {
            module   : Container,
            cls      : ['theme-variables-content'],
            flex     : 1,
            layout   : 'base',
            reference: 'content',
            items    : [{
                module   : Component,
                cls      : ['theme-variables-placeholder'],
                reference: 'content-placeholder',
                text     : 'Loading theme variables...'
            }]
        }],
        /**
         * @member {Object} layout
         * @protected
         */
        layout: {
            ntype: 'vbox',
            align: 'stretch'
        }
    };

    /**
     * @summary Initializes the Explorer views after the viewport mounts.
     * @param {Boolean} isMounted Whether the viewport is mounted.
     * @param {Boolean} wasMounted Whether the viewport was mounted before this change.
     * @returns {void}
     */
    afterSetMounted(isMounted, wasMounted) {
        if (isMounted) {
            this.controller.initializeViews();
        }
    }
}

export default Neo.setupClass(VariablesViewport);
