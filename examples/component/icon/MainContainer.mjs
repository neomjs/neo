import ConfigurationViewport from '../../ConfigurationViewport.mjs';
import Icon                  from '../../../src/component/Icon.mjs';
import TextField             from '../../../src/form/field/Text.mjs';

/**
 * @summary Show one large icon. Typing another icon class swaps the picture.
 * @class Neo.examples.component.icon.MainContainer
 * @extends Neo.examples.ConfigurationViewport
 */
class MainContainer extends ConfigurationViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.icon.MainContainer'
         */
        className    : 'Neo.examples.component.icon.MainContainer',
        /**
         * @member {String} componentName='Icon'
         */
        componentName: 'Icon',
        /**
         * @member {Number} configItemLabelWidth=168
         */
        configItemLabelWidth: 168,
        /**
         * @member {Number} configItemWidth=300
         */
        configItemWidth: 300,
        /**
         * @member {String} description
         */
        description: 'Type another icon class and the icon follows.'
    }

    /**
     * @returns {Object[]} One text field holding the icon classes as text.
     */
    createConfigurationComponents() {
        let me = this;

        return [{
            module   : TextField,
            clearable: true,
            labelText: 'cellIconCls',
            listeners: {change: me.onConfigChange.bind(me, 'cellIconCls')},
            value    : me.exampleComponent.cellIconCls.join(' ')
        }]
    }

    /**
     * @returns {Object} One house icon large enough to see clearly.
     */
    createExampleComponent() {
        return {
            module     : Icon,
            cellIconCls: 'fa fa-house',
            style      : {fontSize: '64px'}
        }
    }
}

export default Neo.setupClass(MainContainer);
