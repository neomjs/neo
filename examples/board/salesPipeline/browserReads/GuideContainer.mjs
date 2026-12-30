import Button                   from '../../../../src/button/Base.mjs';
import Container                from '../../../../src/container/Base.mjs';
import GuideContainerController from './GuideContainerController.mjs';
import Label                    from '../../../../src/component/Label.mjs';
import StateProvider            from '../../../../src/state/Provider.mjs';

/**
 * @summary Says that the browser can read the board, offers three questions to copy, and stops the sharing.
 * @class Neo.examples.board.salesPipeline.browserReads.GuideContainer
 * @extends Neo.container.Base
 */
class GuideContainer extends Container {
    static config = {
        /**
         * @member {String} className='Neo.examples.board.salesPipeline.browserReads.GuideContainer'
         * @protected
         */
        className: 'Neo.examples.board.salesPipeline.browserReads.GuideContainer',
        /**
         * @member {String[]} cls=['sales-pipeline-guide']
         */
        cls: ['sales-pipeline-guide'],
        /**
         * @member {Neo.controller.Component} controller=GuideContainerController
         */
        controller: GuideContainerController,
        /**
         * @member {Object} itemDefaults
         */
        itemDefaults: {flex: 'none'},
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Container,
            cls   : ['sales-pipeline-guide-status'],
            layout: null,

            items: [{
                module: Label,
                cls   : ['sales-pipeline-guide-sharing'],
                tag   : 'span',
                text  : 'Browser reads are on'
            }, {
                module : Button,
                bind   : {text: data => data.questionsVisible ? 'Hide questions' : 'Show questions'},
                cls    : ['sales-pipeline-guide-toggle'],
                handler: 'onToggleQuestions',
                ui     : 'ghost'
            }, {
                module : Button,
                cls    : ['sales-pipeline-guide-stop'],
                handler: 'onStopSharing',
                text   : 'Stop sharing'
            }]
        }, {
            module: Container,
            bind  : {hidden: data => !data.questionsVisible},
            cls   : ['sales-pipeline-guide-questions'],
            layout: null,

            itemDefaults: {
                module : Button,
                cls    : ['sales-pipeline-guide-question'],
                handler: 'onCopyQuestion',
                iconCls: 'fa fa-copy',
                ui     : 'ghost'
            },

            items: [
                {text: 'How many deals are in this pipeline?'},
                {text: 'Who owns Harbor Museum, what is it worth, and which stage is it in?'},
                {text: 'Read the pipeline again. What changed in Proposal and Negotiation?'}
            ]
        }, {
            module: Label,
            bind  : {hidden: data => !data.questionsVisible},
            cls   : ['sales-pipeline-guide-hint'],
            tag   : 'p',
            text  : 'Advance Harbor Museum before the third question. Wait for each answer before you move a deal. If one moved during an answer, ask again from the start.'
        }, {
            module: Label,
            bind  : {text: data => data.copyStatus},
            cls   : ['sales-pipeline-guide-copy-status'],
            role  : 'status',
            tag   : 'span'
        }],
        /**
         * @member {Object|null} layout=null
         */
        layout: null,
        /**
         * @member {Object} stateProvider
         */
        stateProvider: {
            module: StateProvider,
            data  : {copyStatus: '', questionsVisible: true}
        }
    }
}

export default Neo.setupClass(GuideContainer);
