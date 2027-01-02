import ConfigurationViewport from '../../ConfigurationViewport.mjs';
import EmptyState            from '../../../src/component/EmptyState.mjs';
import Radio                 from '../../../src/form/field/Radio.mjs';
import TextField             from '../../../src/form/field/Text.mjs';

/**
 * @summary Change the message, hint, icon, button and alignment of a search without a match.
 * @class Neo.examples.component.emptyState.MainContainer
 * @extends Neo.examples.ConfigurationViewport
 */
class MainContainer extends ConfigurationViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.emptyState.MainContainer'
         * @protected
         */
        className: 'Neo.examples.component.emptyState.MainContainer',
        /**
         * @member {Number} configItemLabelWidth=110
         */
        configItemLabelWidth: 110,
        /**
         * @member {Number} configItemWidth=330
         */
        configItemWidth: 330,
        /**
         * Without it, the stage header repeats the `description` of the example component.
         * @member {String} description='Clear a field to remove its part.'
         */
        description: 'Clear a field to remove its part.'
    }

    /**
     * @summary Offers the four texts and both alignments. The docs generator reads each control from the source text.
     * @returns {Object[]}
     */
    createConfigurationComponents() {
        let me = this;

        return [{
            module   : TextField,
            clearable: true,
            labelText: 'text',
            listeners: {change: me.onConfigChange.bind(me, 'text')},
            value    : me.exampleComponent.text
        }, {
            module   : TextField,
            clearable: true,
            labelText: 'description',
            listeners: {change: me.onConfigChange.bind(me, 'description')},
            value    : me.exampleComponent.description
        }, {
            module   : TextField,
            clearable: true,
            labelText: 'iconCls',
            listeners: {change: me.onConfigChange.bind(me, 'iconCls')},
            value    : me.exampleComponent.iconCls
        }, {
            module   : TextField,
            clearable: true,
            labelText: 'actionText',
            listeners: {change: me.onConfigChange.bind(me, 'actionText')},
            value    : me.exampleComponent.actionText
        }, {
            module        : Radio,
            checked       : me.exampleComponent.contentAlign === 'start',
            hideValueLabel: false,
            labelText     : 'contentAlign',
            listeners     : {change: me.onRadioChange.bind(me, 'contentAlign', 'start')},
            name          : 'contentAlign',
            valueLabel    : 'start'
        }, {
            module        : Radio,
            checked       : me.exampleComponent.contentAlign === 'center',
            hideValueLabel: false,
            labelText     : '',
            listeners     : {change: me.onRadioChange.bind(me, 'contentAlign', 'center')},
            name          : 'contentAlign',
            valueLabel    : 'center'
        }]
    }

    /**
     * @summary Shows every part: an icon, a message, a hint and a button.
     * @returns {Object}
     */
    createExampleComponent() {
        return {
            module      : EmptyState,
            actionText  : 'Clear search',
            contentAlign: 'start',
            description : 'Check the spelling or try another ingredient.',
            iconCls     : 'fa fa-magnifying-glass',
            text        : 'No recipes match "saffron"',
            width       : 360
        }
    }
}

export default Neo.setupClass(MainContainer);
