import Button        from '../../../src/button/Base.mjs';
import ChatContainer from '../../../src/chat/Container.mjs';
import Component     from '../../../src/component/Base.mjs';
import ShiftMessage  from './ShiftMessage.mjs';

/**
 * @summary The conversation of one agent, with its name on top and a window of its own.
 * @class Neo.examples.chat.fiftyAgents.Conversation
 * @extends Neo.chat.Container
 */
class Conversation extends ChatContainer {
    static config = {
        /**
         * @member {String} className='Neo.examples.chat.fiftyAgents.Conversation'
         * @protected
         */
        className: 'Neo.examples.chat.fiftyAgents.Conversation',
        /**
         * The ID of the agent this conversation belongs to.
         * @member {String|null} agentId=null
         */
        agentId: null,
        /**
         * @member {String} agentName_=''
         * @reactive
         */
        agentName_: '',
        /**
         * @member {String[]} cls=['fifty-agents-conversation']
         * @reactive
         */
        cls: ['fifty-agents-conversation'],
        /**
         * @member {Object} composerConfig={files:false}
         */
        composerConfig: {files: false},
        /**
         * The way back is for phones, where the conversation covers the list.
         * @member {Object} headerConfig
         */
        headerConfig: {
            items: [{
                module   : Button,
                cls      : ['fifty-agents-back'],
                handler  : 'onBackClick',
                iconCls  : 'fa fa-arrow-left',
                reference: 'back',
                text     : 'All agents',
                ui       : 'ghost'
            }, {
                module   : Component,
                cls      : ['fifty-agents-conversation-name'],
                reference: 'agentName',
                tag      : 'h2'
            }]
        },
        /**
         * @member {Object} listConfig={itemConfig:{module:ShiftMessage}}
         */
        listConfig: {itemConfig: {module: ShiftMessage}},
        /**
         * @member {String} windowUrl='./child/index.html'
         */
        windowUrl: './child/index.html'
    }

    /**
     * @summary Shows the name in the header.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetAgentName(value, oldValue) {
        this.isConstructed && this.syncAgentName()
    }

    /**
     * @summary Follows what a visitor writes.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.getComposer().on('draftChange', me.onDraftChange, me);
        me.syncAgentName()
    }

    /**
     * @summary Passes on what a visitor writes, for the shift.
     * @param {Object} data
     * @param {Object} data.draft
     * @protected
     */
    onDraftChange({draft}) {
        /**
         * Fires while a visitor writes, and when the text is sent or gone.
         * @event draft
         * @param {Object} data
         * @param {String} data.agentId
         * @param {String} data.draft
         */
        this.fire('draft', {agentId: this.agentId, draft: draft.text})
    }

    /**
     * @summary Writes the name into the header, once it exists.
     * @protected
     */
    syncAgentName() {
        this.getHeader().items.find(({reference}) => reference === 'agentName').text = this.agentName
    }
}

export default Neo.setupClass(Conversation);
