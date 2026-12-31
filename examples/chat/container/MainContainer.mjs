import ChatContainer from '../../../src/chat/Container.mjs';
import ReplayAgent   from '../../../src/chat/agent/Replay.mjs';
import Viewport      from '../../../src/container/Viewport.mjs';

/**
 * @summary Standalone replay page mounting one {@link Neo.chat.Container} with a declarative {@link Neo.chat.agent.Replay} session config.
 * @class Neo.examples.chat.container.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.chat.container.MainContainer'
         * @protected
         */
        className: 'Neo.examples.chat.container.MainContainer',
        /**
         * @member {Object[]} items
         */
        items: [{
            module : ChatContainer,
            session: {
                agent: {
                    module: ReplayAgent,
                    runs  : [
                        '../../resources/examples/chat/long-answer.jsonl',
                        '../../resources/examples/chat/tool-calls.jsonl'
                    ]
                }
            },
            suggestions: [
                {label: 'Explain worker isolation', text: 'How do Neo.mjs workers keep the main thread free?'},
                {label: 'Inspect tool calls',       text: 'Run a repository check with tool calls.'}
            ]
        }],
        /**
         * @member {Object} layout={ntype:'fit'}
         */
        layout: {ntype: 'fit'}
    }
}

export default Neo.setupClass(MainContainer);
