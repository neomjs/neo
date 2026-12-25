import CheckBox              from '../../../src/form/field/CheckBox.mjs';
import ConfigurationViewport from '../../ConfigurationViewport.mjs';
import Container             from '../../../src/container/Base.mjs';
import NumberField           from '../../../src/form/field/Number.mjs';
import Splitter              from '../../../src/component/Splitter.mjs';

/**
 * @summary An interactive example demonstrating the Neo.component.Splitter.
 *
 * This class creates a viewport that showcases the `Neo.component.Splitter`, which allows for the resizing
 * of adjacent components. It extends the `ConfigurationViewport` to provide a side-by-side view, with the
 * live component example on one side and a configuration panel on the other. The panel allows for the
 * dynamic modification of the splitter's properties, such as its orientation (`direction`), to demonstrate
 * its reactivity and flexibility.
 *
 * This class is a practical demonstration of how to compose UI and handle user interaction to dynamically
 * update component configurations.
 *
 * @class Neo.examples.component.splitter.MainContainer
 * @extends Neo.examples.ConfigurationViewport
 * @see Neo.component.Splitter
 */
class MainContainer extends ConfigurationViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.splitter.MainContainer'
         * @protected
         */
        className: 'Neo.examples.component.splitter.MainContainer',
        /**
         * @member {Boolean} autoMount=true
         */
        autoMount: true,
        /**
         * @member {Number} configItemLabelWidth=110
         */
        configItemLabelWidth: 110,
        /**
         * @member {Number} configItemWidth=230
         */
        configItemWidth: 230,
        /**
         * The layout for the viewport, arranging the configuration panel and the example component horizontally.
         * @member {Object} layout={ntype: 'hbox', align: 'stretch'}
         */
        layout: {ntype: 'hbox', align: 'stretch'}
    }

    /**
     * Overridden from `ConfigurationViewport`. This method defines the set of form fields that will be
     * displayed in the configuration panel. These fields are bound to the properties of the example
     * component, allowing for real-time manipulation of the splitter's container and the splitter itself.
     * @returns {Object[]} An array of component configuration objects.
     */
    createConfigurationComponents() {
        let me = this;

        return [{
            module   : NumberField,
            clearable: true,
            labelText: 'height',
            listeners: {change: me.onConfigChange.bind(me, 'height')},
            maxValue : 1000,
            minValue : 200,
            stepSize : 5,
            value    : me.exampleComponent.height
        }, {
            module   : CheckBox,
            checked  : me.exampleComponent.direction === 'horizontal',
            labelText: 'horizontal',
            listeners: {change: me.switchDirection.bind(me)},
            style    : {marginTop: '10px'}
        }, {
            module   : CheckBox,
            checked  : me.exampleComponent.down({module: Splitter}).liveResize,
            labelText: 'live resize',
            listeners: {change: me.onLiveResizeChange.bind(me)}
        }, {
            module   : NumberField,
            clearable: true,
            labelText: 'width',
            listeners: {change: me.onConfigChange.bind(me, 'width')},
            maxValue : 1000,
            minValue : 200,
            stepSize : 5,
            style    : {marginTop: '10px'},
            value    : me.exampleComponent.width
        }]
    }

    /**
     * Overridden from `ConfigurationViewport`. This method describes the component to be demonstrated:
     * a container with two child components separated by a `Splitter`, which is the focus of this example.
     * @returns {Object} A container config object.
     */
    createExampleComponent() {
        return {
            module: Container,
            cls   : ['neo-examples-splitter-panes'],
            height: 600,
            layout: {ntype: 'hbox', align: 'stretch'},
            width : 600,
            items : [{
                ntype: 'component',
                cls  : ['neo-examples-splitter-pane'],
                vdom : {cn: [
                    {tag: 'h3', text: 'Folders'},
                    {tag: 'ul', cn: [
                        {tag: 'li', text: 'Inbox'},
                        {tag: 'li', text: 'Drafts'},
                        {tag: 'li', text: 'Sent'},
                        {tag: 'li', text: 'Archive'}
                    ]}
                ]}
            }, {
                module    : Splitter,
                liveResize: true
            }, {
                ntype: 'component',
                cls  : ['neo-examples-splitter-pane'],
                vdom : {cn: [
                    {tag: 'h3', text: 'Inbox'},
                    {tag: 'p',  text: 'Drag the bar between the panels: one side grows as the other shrinks.'},
                    {tag: 'p',  text: 'Keyboard: Tab to the bar between Folders and Inbox — the bar resizes the Inbox pane to its right. Arrow keys: left/right here, up/down in horizontal mode.'},
                    {tag: 'p',  text: 'With live resize on, both panels follow the pointer; with it off, they resize on release.'}
                ]}
            }]
        }
    }

    /**
     * Switches between the proxy-first compatibility path and direct live sibling resizing.
     * @param {Object} data
     * @param {Boolean} data.value
     */
    onLiveResizeChange(data) {
        this.exampleComponent.down({module: Splitter}).liveResize = data.value
    }

    /**
     * Handles the change event from the 'horizontal' checkbox in the configuration panel.
     * This method demonstrates how to dynamically alter the behavior and layout of components in response
     * to user input. It changes both the splitter's `direction` and the parent container's `layout`
     * to ensure the UI correctly reflects the new orientation.
     * @param {Object} data The event data from the checkbox change event.
     * @param {Boolean} data.value The new checked state of the checkbox.
     */
    switchDirection(data) {
        this.exampleComponent.down({module: Splitter}).direction = data.value ? 'horizontal' : 'vertical';

        this.exampleComponent.layout = {
            ntype: data.value ? 'vbox' : 'hbox',
            align: 'stretch'
        }
    }
}

export default Neo.setupClass(MainContainer);
