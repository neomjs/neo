import Process  from '../../../../src/component/Process.mjs';
import Progress from '../../../../src/component/Progress.mjs';
import Card     from './Base.mjs';

/**
 * @summary Kitchen Sink showcase card demonstrating `Neo.component.Progress` and `Neo.component.Process`.
 * @class Neo.examples.theme.kitchenSink.card.ProgressProcess
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class ProgressProcessCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.ProgressProcess'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.ProgressProcess',
        /**
         * @member {String} category='Display'
         * @reactive
         */
        category : 'Display',
        /**
         * @member {String} docsClass='Neo.component.Progress'
         * @reactive
         */
        docsClass: 'Neo.component.Progress',
        /**
         * @member {Object} items
         * @reactive
         */
        items    : {
            heading: {text: 'Progress & Process'},
            purpose: {text: 'Reports task completion and a short sequence of work.'},
            body   : {items: [
                {module: Progress, labelText: 'Uploading', value: 40},
                {module: Process, horizontal: false, items: [
                    {iconCls: 'fa fa-pen', header: 'Draft', text: 'Prepare the update.'},
                    {iconCls: 'fa fa-check', header: 'Review', text: 'Approve the change.'}
                ]}
            ]}
        },
        /**
         * @member {String} span='1x1'
         * @reactive
         */
        span        : '1x1',
        /**
         * @member {String} workbenchUrl='../../component/progress/index.html'
         * @reactive
         */
        workbenchUrl: '../../component/progress/index.html'
    }
}

export default Neo.setupClass(ProgressProcessCard);
