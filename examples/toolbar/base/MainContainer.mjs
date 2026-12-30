import ConfigurationViewport from '../../ConfigurationViewport.mjs';
import Radio                 from '../../../src/form/field/Radio.mjs';
import Toolbar               from '../../../src/toolbar/Base.mjs';

/**
 * @summary Switch the toolbar's dock to arrange its buttons in a row or column.
 * @class Neo.examples.toolbar.base.MainContainer
 * @extends Neo.examples.ConfigurationViewport
 */
class MainContainer extends ConfigurationViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.toolbar.base.MainContainer'
         * @protected
         */
        className: 'Neo.examples.toolbar.base.MainContainer'
    }

    /**
     * @summary Offers each edge as a dock position.
     * @returns {Object[]}
     */
    createConfigurationComponents() {
        let me = this;

        return ['top', 'right', 'bottom', 'left'].map(dock => ({
            module        : Radio,
            checked       : me.exampleComponent.dock === dock,
            hideValueLabel: false,
            labelText     : 'dock',
            listeners     : {change: me.onRadioChange.bind(me, 'dock', dock)},
            name          : 'dock',
            valueLabel    : dock
        }))
    }

    /**
     * @summary Starts with two buttons in a horizontal toolbar.
     * @returns {Object}
     */
    createExampleComponent() {
        return {
            module: Toolbar,
            dock  : 'top',
            items : [{text: 'New'}, {text: 'Save'}]
        }
    }
}

export default Neo.setupClass(MainContainer);
