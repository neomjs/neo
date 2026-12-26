const isHtmlTemplate = Symbol.for('neo.isHtmlTemplate');

/**
 * @summary A container for the result of an `html` tagged template literal.
 *
 * Holds the static strings and dynamic values captured by the `html` tagged template literal
 * until {@link Neo.functional.util.HtmlTemplateProcessor} compiles them into VDOM.
 * @class Neo.functional.util.HtmlTemplate
 */
class HtmlTemplate {
    /**
     * @param {Array<String>} strings The static parts of the template
     * @param {Array<*>}      values  The dynamic values of the template
     */
    constructor(strings, values) {
        this.strings         = strings;
        this.values          = values;
        this[isHtmlTemplate] = true
    }
}

export {HtmlTemplate, isHtmlTemplate};
export default HtmlTemplate;
