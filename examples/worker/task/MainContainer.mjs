import Button                  from '../../../src/button/Base.mjs';
import Component               from '../../../src/component/Base.mjs';
import Container               from '../../../src/container/Base.mjs';
import Label                   from '../../../src/component/Label.mjs';
import MainContainerController from './MainContainerController.mjs';
import Progress                from '../../../src/component/Progress.mjs';
import Text                    from '../../../src/form/field/Text.mjs';
import ThemeSwitcher           from '../../../src/button/ThemeSwitcher.mjs';
import Viewport                from '../../../src/container/Viewport.mjs';

/**
 * @summary Compares how the same calculation affects the UI in two different workers.
 *
 * Runs identical prime-counting workloads in the Task Worker and the App Worker beside a live
 * heartbeat bar and text input so visitors can feel main-app responsiveness directly.
 *
 * @class Neo.examples.worker.task.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.task.MainContainer'
         * @protected
         */
        className: 'Neo.examples.worker.task.MainContainer',
        /**
         * @member {String[]} cls=['neo-task-worker-example']
         * @reactive
         */
        cls: ['neo-task-worker-example'],
        /**
         * @member {Neo.controller.Component} controller=MainContainerController
         * @reactive
         */
        controller: MainContainerController,
        /**
         * @member {Object[]} items
         * @reactive
         */
        items: [{
            module: Container,
            cls   : ['neo-task-worker-header'],
            flex  : 'none',
            layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
            items : [{
                module: Component,
                flex  : 1,
                tag   : 'h1',
                text  : 'Heavy work off the UI'
            }, {
                module: ThemeSwitcher
            }]
        }, {
            module: Component,
            flex  : 'none',
            tag   : 'p',
            text  : 'Run the same prime count in each worker. Watch the heartbeat and try typing during each run. ' +
                    'A Task Worker run can be stopped between its batches.'
        }, {
            module: Container,
            cls   : ['neo-task-worker-lanes'],
            flex  : 1,
            layout: null,
            items : [{
                handler  : 'onRunTaskButtonClick',
                name     : 'Task Worker',
                prefix   : 'task',
                stoppable: true
            }, {
                handler: 'onRunAppButtonClick',
                name   : 'App Worker',
                prefix : 'app'
            }].map(({name, prefix, handler, stoppable}) => ({
                module: Container,
                cls   : ['neo-task-worker-card', 'neo-task-worker-lane'],
                layout: {ntype: 'vbox', align: 'stretch'},
                items : [{
                    module: Component,
                    tag   : 'h2',
                    text  : name
                }, {
                    module: Container,
                    cls   : ['neo-task-worker-actions'],
                    flex  : 'none',
                    layout: {ntype: 'hbox', wrap: 'wrap'},
                    items : [{
                        module   : Button,
                        handler,
                        reference: `${prefix}-run`,
                        text     : `Run in ${name}`
                    }, stoppable && {
                        module   : Button,
                        disabled : true,
                        handler  : 'onStopTaskButtonClick',
                        reference: `${prefix}-stop`,
                        text     : `Stop ${name} run`
                    }].filter(Boolean)
                }, {
                    module   : Progress,
                    labelText: 'Numbers checked',
                    reference: `${prefix}-progress`,
                    value    : 0
                }, {
                    module   : Label,
                    cls      : ['neo-task-worker-result'],
                    reference: `${prefix}-result`,
                    role     : 'status',
                    text     : 'Ready to count primes up to 16,000,000.'
                }, {
                    module   : Label,
                    cls      : ['neo-task-worker-readout'],
                    reference: `${prefix}-clock`,
                    text     : 'App Worker updates during job: —'
                }]
            }))
        }, {
            module: Container,
            cls   : ['neo-task-worker-card'],
            flex  : 'none',
            layout: {ntype: 'vbox', align: 'stretch'},
            items : [{
                module   : Progress,
                cls      : ['neo-task-worker-heartbeat'],
                labelText: 'App Worker heartbeat',
                reference: 'heartbeat',
                value    : 0
            }, {
                module         : Text,
                cls            : ['neo-task-worker-input'],
                labelPosition  : 'top',
                labelText      : 'Type while the job runs',
                listeners      : {change: 'onInputChange'},
                placeholderText: 'Try typing during either run',
                reference      : 'input'
            }, {
                module   : Label,
                cls      : ['neo-task-worker-readout'],
                reference: 'echo',
                text     : 'App Worker received 0 characters.'
            }]
        }],
        /**
         * @member {Object} layout
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * @member {Object} listeners
         */
        listeners: {mounted: 'onMounted'}
    }
}

export default Neo.setupClass(MainContainer);
