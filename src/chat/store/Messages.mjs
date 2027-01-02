import Message from '../model/Message.mjs';
import Store   from '../../data/Store.mjs';

/**
 * @summary Ordered collection of {@link Neo.chat.model.Message} records representing a chat conversation.
 *
 * Consumed by chat UI views and updated in coalesced batches by {@link Neo.chat.EventReducer}.
 *
 * @class Neo.chat.store.Messages
 * @extends Neo.data.Store
 */
class Messages extends Store {
    static config = {
        /**
         * @member {String} className='Neo.chat.store.Messages'
         * @protected
         */
        className: 'Neo.chat.store.Messages',
        /**
         * @member {String} ntype='chat-messages-store'
         * @protected
         */
        ntype: 'chat-messages-store',
        /**
         * @member {Neo.data.Model} model=Message
         */
        model: Message
    }
}

export default Neo.setupClass(Messages);
