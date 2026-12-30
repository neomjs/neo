import {isDescriptor}    from '../../core/ConfigSymbols.mjs';
import MarkdownComponent from '../../component/markdown/Component.mjs';

/**
 * @summary Renders a chat message text part through the streaming pure-VDOM markdown component.
 *
 * Keeps `virtualize` off so text parts expand naturally inside message rows, and binds the reactive
 * {@link #part} config with reference equality so untouched part objects skip redraws in O(1).
 * Swapping a pooled row to a different message record or part identity resets the markdown parser
 * before rendering the next source so text from the previous message never lingers for even one frame,
 * while streaming appends on the same text part preserve incremental settled-block parsing.
 *
 * @class Neo.chat.part.Text
 * @extends Neo.component.markdown.Component
 */
class Text extends MarkdownComponent {
    static config = {
        /**
         * @member {String} className='Neo.chat.part.Text'
         * @protected
         */
        className: 'Neo.chat.part.Text',
        /**
         * @member {String} ntype='chat-part-text'
         * @protected
         */
        ntype: 'chat-part-text',
        /**
         * @member {String[]} baseCls=['neo-chat-part-text','neo-markdown-vdom']
         * @protected
         */
        baseCls: ['neo-chat-part-text', 'neo-markdown-vdom'],
        /**
         * Message part object rendered by this component. Uses reference equality without cloning so
         * unchanged part references in a streaming message skip redraws cleanly.
         * @member {Object|null} part_={[isDescriptor]: true, blueprint: false, clone: 'none', isEqual: (a, b) => a === b, value: null}
         * @reactive
         */
        part_: {
            [isDescriptor]: true,
            blueprint     : false,
            clone         : 'none',
            isEqual       : (a, b) => a === b,
            value         : null
        },
        /**
         * Owning message record reference for context. Not reactive; updated by {@link Neo.chat.MessageView}
         * prior to updating {@link #part}.
         * @member {Object|null} record={[isDescriptor]: true, blueprint: false, value: null}
         */
        record: {
            [isDescriptor]: true,
            blueprint     : false,
            value         : null
        },
        /**
         * Disabled so message text parts size naturally inside pooled message rows.
         * @member {Boolean} virtualize=false
         * @reactive
         */
        virtualize: false
    }

    /**
     * Last owning message record identity rendered into this component, used to distinguish
     * pooled-row record swaps from streaming appends on the same message.
     * @member {*} #lastRecordKey=undefined
     * @private
     */
    #lastRecordKey = undefined

    /**
     * @summary Syncs the markdown source from the incoming part, resetting parser state on record or part switches.
     * @param {Object|null} value    Incoming part object
     * @param {Object|null} oldValue Previous part object
     * @protected
     */
    afterSetPart(value, oldValue) {
        let me             = this,
            source         = me.getSource(value),
            recordKey      = me.record?.id ?? me.record ?? null,
            recordSwitched = me.#lastRecordKey !== undefined && me.#lastRecordKey !== recordKey,
            partSwitched   = Boolean(oldValue?.id && value?.id && oldValue.id !== value.id);

        me.#lastRecordKey = recordKey;

        if (!value || !source) {
            me.parser.reset();

            if (me.value) {
                me.value = null
            } else if (me.vdom.cn?.length > 0) {
                me.vdom.cn = [];
                me.update()
            }

            return
        }

        if (recordSwitched || partSwitched) {
            me.parser.reset();

            if (me.value === source) {
                me.renderWindow(me.parser.update(source), false);
                return
            }
        }

        me.value = source
    }

    /**
     * @summary Omits runtime message text from authored blueprints.
     * @returns {undefined}
     * @protected
     */
    getAuthoredValue() {
        return undefined
    }

    /**
     * @summary Extracts the markdown source string from a text part. Subclasses may override this seam.
     * @param {Object|null} part Message part object
     * @returns {String}
     * @protected
     */
    getSource(part) {
        return typeof part?.text === 'string' ? part.text : ''
    }

    /**
     * @summary Captures the initial owning record identity after construction configs settle.
     * @protected
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.#lastRecordKey = me.record?.id ?? me.record ?? null
    }
}

export default Neo.setupClass(Text);
