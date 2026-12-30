import Model from '../../data/Model.mjs';

/**
 * @summary Defines the record schema for a single chat message inside a {@link Neo.chat.store.Messages} store.
 *
 * Each message carries an ordered `parts` array (text, reasoning, toolCall, interrupt, file) alongside lifecycle
 * `status` (`'streaming'`, `'complete'`, `'stopped'`, `'failed'`) and an extensible `metadata` map. Subclasses can
 * declare additional `fields`, which merge cleanly into this base schema via `Neo.data.Model`'s `deepArrays` strategy.
 *
 * @class Neo.chat.model.Message
 * @extends Neo.data.Model
 */
class Message extends Model {
    static config = {
        /**
         * @member {String} className='Neo.chat.model.Message'
         * @protected
         */
        className: 'Neo.chat.model.Message',
        /**
         * Message fields ordered alphabetically by name.
         * `status` tracks the message lifecycle: `'streaming'`, `'complete'`, `'stopped'`, or `'failed'`.
         * @member {Object[]} fields
         */
        fields: [{
            defaultValue: null,
            name        : 'createdAt',
            type        : 'String'
        }, {
            name: 'id',
            type: 'String'
        }, {
            defaultValue: () => ({}),
            name        : 'metadata',
            type        : 'Object'
        }, {
            defaultValue: null,
            name        : 'parentId',
            type        : 'String'
        }, {
            defaultValue: () => [],
            name        : 'parts',
            type        : 'Array'
        }, {
            defaultValue: 'assistant',
            name        : 'role',
            type        : 'String'
        }, {
            defaultValue: 'complete',
            name        : 'status',
            type        : 'String'
        }]
    }
}

export default Neo.setupClass(Message);
