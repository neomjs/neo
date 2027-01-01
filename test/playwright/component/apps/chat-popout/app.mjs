import Button        from '../../../../../src/button/Base.mjs';
import ChatContainer from '../../../../../src/chat/Container.mjs';
import ReplayAgent   from '../../../../../src/chat/agent/Replay.mjs';
import Toolbar       from '../../../../../src/toolbar/Base.mjs';
import Viewport      from '../../../../../src/container/Viewport.mjs';

/**
 * @summary SharedWorker test viewport hosting one detachable {@link Neo.chat.Container} with a live theme switcher.
 * @class ChatPopoutTest.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
    static config = {
        /**
         * @member {String} className='ChatPopoutTest.MainContainer'
         * @protected
         */
        className: 'ChatPopoutTest.MainContainer',
        /**
         * @member {String} id='chat-popout-viewport'
         */
        id: 'chat-popout-viewport',
        /**
         * @member {Object[]} items
         */
        items: [{
            module   : Toolbar,
            cls      : ['chat-popout-host-bar'],
            flex     : 'none',
            reference: 'host-bar',
            items    : [{
                module   : Button,
                handler  : 'up.toggleTheme',
                reference: 'theme-toggle',
                text     : 'Switch theme'
            }]
        }, {
            module   : ChatContainer,
            flex     : 1,
            reference: 'chat',
            session  : {
                agent: {
                    module: ReplayAgent,
                    runs  : [
                        '../../resources/examples/chat/long-answer.jsonl',
                        '../../resources/examples/chat/tool-calls.jsonl',
                        '../../resources/examples/chat/long-answer.jsonl'
                    ],
                    speed : 1
                }
            },
            suggestions: [
                {label: 'Explain worker isolation', text: 'How do Neo.mjs workers keep the main thread free?'},
                {label: 'Inspect tool calls',       text: 'Run a repository check with tool calls.'}
            ],
            windowUrl: './child/index.html'
        }],
        /**
         * @member {Object} layout={align:'stretch',ntype:'vbox'}
         */
        layout: {align: 'stretch', ntype: 'vbox'}
    }

    /**
     * Captured conversation snapshots recorded synchronously on each `popout` and `popin` event.
     * @member {Array<Object>} #moveEvents=[]
     * @private
     */
    #moveEvents = []

    /**
     * @summary Returns a serializable snapshot of the live conversation store, state, and recorded move events for E2E verification.
     * @returns {{messages: Array<{id: String, role: String, status: String, text: String}>, moveEvents: Array<Object>, sessionStatus: String|null, state: String|null}}
     */
    get conversationSnapshot() {
        let chat  = this.getReference('chat'),
            store = chat?.session?.store;

        return {
            messages: store ? store.items.map(rec => ({
                id    : rec.id,
                role  : rec.role,
                status: rec.status,
                text  : (rec.parts || [])
                    .filter(part => part?.type === 'text')
                    .map(part => part.text || '')
                    .join('')
            })) : [],
            moveEvents   : [...this.#moveEvents],
            sessionStatus: chat?.session?.status ?? null,
            state        : chat?.state ?? null
        }
    }

    /**
     * @summary Subscribes to `popout` and `popin` events on the chat container to capture in-flight stream state at move time.
     * @protected
     */
    onConstructed() {
        super.onConstructed();

        let me   = this,
            chat = me.getReference('chat');

        chat?.on({
            popin : () => me.recordMoveEvent('popin'),
            popout: () => me.recordMoveEvent('popout')
        })
    }

    /**
     * @summary Records session and trailing-message stream state at the exact moment a window move fires.
     * @param {'popin'|'popout'} kind
     * @protected
     */
    recordMoveEvent(kind) {
        let snap    = this.conversationSnapshot,
            lastMsg = snap.messages.at(-1) ?? null;

        this.#moveEvents.push({
            kind,
            messageId    : lastMsg?.id ?? null,
            messageStatus: lastMsg?.status ?? null,
            sessionStatus: snap.sessionStatus,
            state        : snap.state,
            text         : lastMsg?.text ?? '',
            textLength   : lastMsg?.text?.length ?? 0
        })
    }

    /**
     * @summary Toggles between `neo-theme-neo-light` and `neo-theme-neo-dark` on the host viewport.
     */
    toggleTheme() {
        let me = this;

        me.theme = me.theme === 'neo-theme-neo-dark' ? 'neo-theme-neo-light' : 'neo-theme-neo-dark'
    }
}

MainContainer = Neo.setupClass(MainContainer);

export const onStart = () => Neo.app({
    mainView: MainContainer,
    name    : 'ChatPopoutTest'
});
