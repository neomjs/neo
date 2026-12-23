import CheckBox              from '../../../src/form/field/CheckBox.mjs';
import ConfigurationViewport from '../../ConfigurationViewport.mjs';
import Segmented             from '../../../src/button/Segmented.mjs';
import TextField             from '../../../src/form/field/Text.mjs';

/**
 * @summary Choose a calendar view by pointer or keyboard. Arrow keys move past disabled choices; Space selects one.
 * @class Neo.examples.button.segmented.MainContainer
 * @extends Neo.examples.ConfigurationViewport
 */
class MainContainer extends ConfigurationViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.button.segmented.MainContainer'
         */
        className    : 'Neo.examples.button.segmented.MainContainer',
        /**
         * @member {String} componentName='Calendar view'
         */
        componentName: 'Calendar view',
        /**
         * @member {String} description
         */
        description: 'Use the arrow keys to move, then press Space to select a view.'
    }

    /**
     * @returns {Object[]} Controls shared with the API reference preview.
     */
    createConfigurationComponents() {
        let me = this;

        return [{
            module   : TextField,
            labelText: 'ariaLabel',
            listeners: {change: me.onConfigChange.bind(me, 'ariaLabel')},
            value    : me.exampleComponent.ariaLabel
        }, {
            module   : CheckBox,
            checked  : me.exampleComponent.disabled,
            labelText: 'disabled',
            listeners: {change: me.onConfigChange.bind(me, 'disabled')}
        }]
    }

    /**
     * @returns {Object} Single-choice toolbar initially showing the week.
     */
    createExampleComponent() {
        return {
            module   : Segmented,
            ariaLabel: 'Calendar view',
            choices  : [
                {value: 'day',   text: 'Day'},
                {value: 'week',  text: 'Week'},
                {value: 'month', text: 'Month', disabled: true},
                {value: 'year',  text: 'Year'}
            ],
            value    : 'week'
        }
    }
}

export default Neo.setupClass(MainContainer);
