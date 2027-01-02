import ChatContainer   from '../../../src/chat/Container.mjs';
import SuggestionAgent from './SuggestionAgent.mjs';
import Viewport        from '../../../src/container/Viewport.mjs';

const suggestions = [
    {label: 'Explain worker isolation', text: 'How do Neo.mjs workers keep the main thread free?'},
    {label: 'Inspect tool calls',       text: 'Run a repository check with tool calls.'}
];

/**
 * @summary Standalone replay page mounting one {@link Neo.chat.Container} with a declarative session config.
 *
 * {@link Neo.examples.chat.container.SuggestionAgent} plays the recording that belongs to the chosen suggestion.
 *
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
                    module: SuggestionAgent,
                    runs  : [
                        '../../resources/examples/chat/long-answer.jsonl',
                        '../../resources/examples/chat/tool-calls.jsonl'
                    ],
                    suggestions
                }
            },
            suggestions
        }],
        /**
         * @member {Object} layout={ntype:'fit'}
         */
        layout: {ntype: 'fit'}
    }
}

export default Neo.setupClass(MainContainer);
