import MessageView from '../../../src/chat/MessageView.mjs';

/**
 * @summary A message that names who asked: a customer, the warehouse or the day shift. Only a visitor is "You".
 * @class Neo.examples.chat.fiftyAgents.ShiftMessage
 * @extends Neo.chat.MessageView
 */
class ShiftMessage extends MessageView {
    static config = {
        /**
         * @member {String} className='Neo.examples.chat.fiftyAgents.ShiftMessage'
         * @protected
         */
        className: 'Neo.examples.chat.fiftyAgents.ShiftMessage'
    }

    /**
     * @summary Prefers the name the shift has written into the message.
     * @param {String} role
     * @returns {String}
     */
    getRoleLabel(role) {
        return this.record?.metadata?.from || super.getRoleLabel(role)
    }
}

export default Neo.setupClass(ShiftMessage);
