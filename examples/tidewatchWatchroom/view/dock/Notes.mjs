import Component from '../../../../src/component/Base.mjs';
import Container from '../../../../src/container/Base.mjs';
import TextField from '../../../../src/form/field/Text.mjs';

/** @summary Notes for the Tidewatch Watchroom. */
class Notes extends Container {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.dock.HandoffNotes',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tw-dock-notes'],
        /**
         * @member {Array} items Child components or their declarative configs.
         */
        items:[{module:Component,text:'This private draft follows the widget. It is not a committed handoff.'},
            {module:TextField,labelText:'Handoff draft',labelPosition:'top',placeholderText:'What should the next watch know?'}],
        /**
         * @member {Object} layout Layout used by the child views.
         */
        layout:{ntype:'vbox',align:'stretch'}
    };
}

export default Neo.setupClass(Notes);
