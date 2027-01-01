import Model from '../../data/Model.mjs';

/**
 * @summary Defines the record schema for a single chat thread inside a {@link Neo.chat.store.Threads} store.
 *
 * Each thread carries an `id`, display `title`, untitled fallback `preview`, run `status`
 * (`'idle'`, `'running'`, `'waiting'`, `'failed'`), `pinned` flag, `unread` indicator, and `updatedAt`
 * timestamp. Applications can subclass or pass custom model fields to extend the schema cleanly.
 *
 * @class Neo.chat.model.Thread
 * @extends Neo.data.Model
 */
class Thread extends Model {
    static config = {
        /**
         * @member {String} className='Neo.chat.model.Thread'
         * @protected
         */
        className: 'Neo.chat.model.Thread',
        /**
         * Thread fields ordered alphabetically by name.
         * `status` tracks thread run state: `'idle'`, `'running'`, `'waiting'`, or `'failed'`.
         * @member {Object[]} fields
         */
        fields: [{
            name: 'id',
            type: 'String'
        }, {
            defaultValue: false,
            name        : 'pinned',
            type        : 'Boolean'
        }, {
            defaultValue: '',
            name        : 'preview',
            type        : 'String'
        }, {
            defaultValue: 'idle',
            name        : 'status',
            type        : 'String'
        }, {
            defaultValue: '',
            name        : 'title',
            type        : 'String'
        }, {
            defaultValue: false,
            name        : 'unread',
            type        : 'Boolean'
        }, {
            defaultValue: null,
            name        : 'updatedAt',
            type        : 'Date'
        }]
    }
}

export default Neo.setupClass(Thread);
