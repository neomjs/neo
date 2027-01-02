import Replay from '../../../src/chat/agent/Replay.mjs';

/**
 * @summary Replays the recording that belongs to the suggestion a visitor chose or typed.
 *
 * Each entry of {@link #suggestions} belongs to the recording at the same index of `runs`. A message matches when it
 * equals the label or the text of a suggestion. Any other message is free-form input: it plays the next recording of
 * `runs` in order, like {@link Neo.chat.agent.Replay} does. A matched suggestion does not move that order on.
 *
 * @class Neo.examples.chat.container.SuggestionAgent
 * @extends Neo.chat.agent.Replay
 */
class SuggestionAgent extends Replay {
    static config = {
        /**
         * @member {String} className='Neo.examples.chat.container.SuggestionAgent'
         * @protected
         */
        className: 'Neo.examples.chat.container.SuggestionAgent',
        /**
         * The suggestions of the chat, in the order of their recordings in `runs`.
         * @member {Array<{label: String, text: String}>} suggestions=[]
         */
        suggestions: []
    }

    /**
     * @summary Chooses the recording by the last user message, and falls back to the next one in `runs`.
     * @param {Object} [input] AG-UI `RunAgentInput` payload of the run
     * @returns {String|Object[]}
     * @protected
     */
    resolveSource(input) {
        let me       = this,
            question = input?.messages?.findLast(({role}) => role === 'user')?.content,
            prompt   = Neo.isString(question) ? question.trim() : null,
            index    = me.suggestions.findIndex(({label, text}) => prompt === label || prompt === text);

        return me.runs?.[index] ?? super.resolveSource(input)
    }
}

export default Neo.setupClass(SuggestionAgent);
