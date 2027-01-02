import TextArea from '../form/field/TextArea.mjs';

/**
 * @summary Keeps a message's unsent spaces and line breaks in the text area when focus leaves it.
 * @class Neo.chat.ComposerField
 * @extends Neo.form.field.TextArea
 */
class ComposerField extends TextArea {
    static config = {
        /**
         * @member {String} className='Neo.chat.ComposerField'
         * @protected
         */
        className: 'Neo.chat.ComposerField'
    }

    /**
     * @summary Displays the composer's exact draft for its normalized field value. A different value still wins.
     * @param {String|null} value Normalized field value
     * @returns {String|null} Text to keep in the input
     * @protected
     */
    inputValueRenderer(value) {
        let text = this.parent?.getText?.();

        return Neo.isString(text) && text.trim() === value ? text : super.inputValueRenderer(value)
    }
}

export default Neo.setupClass(ComposerField);
