import Button      from '../../../../src/button/Base.mjs';
import Chip        from '../../../../src/component/Chip.mjs';
import EmptyState  from '../../../../src/component/EmptyState.mjs';
import Progress    from '../../../../src/component/Progress.mjs';
import StatusBadge from '../../../../src/component/StatusBadge.mjs';
import Card        from './Base.mjs';
import Row         from './Row.mjs';

/**
 * @summary The small components: chips, status badges in every state, progress, an empty state and a toast.
 * @class Neo.examples.theme.kitchenSink.card.Component
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class ComponentCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Component'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Component',
        /**
         * @member {String} category='Display'
         * @reactive
         */
        category: 'Display',
        /**
         * @member {String} docsClass='Neo.component.Base'
         * @reactive
         */
        docsClass: 'Neo.component.Base',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Component'},
            purpose: {text: 'Small parts that label and report: chips, status, progress, empty states and toasts.'},
            body   : {items: [{
                module: Row,
                items : [
                    {module: Chip, iconCls: 'fa fa-tag', text: 'Design'},
                    {module: Chip, closable: false, text: 'Fixed'},
                    {module: Chip, disabled: true, text: 'Disabled'}
                ]
            }, {
                module: Row,
                items : [
                    {module: StatusBadge, state: 'info'},
                    {module: StatusBadge, state: 'success'},
                    {module: StatusBadge, state: 'alert'},
                    {module: StatusBadge, state: 'error'},
                    {module: StatusBadge, state: 'neutral'}
                ]
            }, {
                module   : Progress,
                labelText: 'Uploading',
                value    : 40
            }, {
                module     : EmptyState,
                description: 'Try another word in the filter.',
                iconCls    : 'fa fa-magnifying-glass',
                text       : 'No matches'
            }, {
                module: Row,
                items : [{module: Button, handler: 'onShowToast', text: 'Show toast'}]
            }]}
        },
        /**
         * @member {String} span='1x2'
         * @reactive
         */
        span: '1x2',
        /**
         * @member {String} workbenchUrl='../../component/chip/index.html'
         * @reactive
         */
        workbenchUrl: '../../component/chip/index.html'
    }
}

export default Neo.setupClass(ComponentCard);
