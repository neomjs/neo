import {HtmlTemplate, isHtmlTemplate} from './HtmlTemplate.mjs';

/**
 * A tagged template literal function that creates an `HtmlTemplate` instance.
 * This function does not perform any parsing or string concatenation itself.
 * It simply captures the template's parts for later processing.
 * @param {Array<String>} strings The static parts of the template
 * @param {...*}          values  The dynamic values of the template
 * @returns {Neo.functional.util.HtmlTemplate} An instance of HtmlTemplate
 */
const html = (strings, ...values) => new HtmlTemplate(strings, values);

export {html, isHtmlTemplate, HtmlTemplate};
