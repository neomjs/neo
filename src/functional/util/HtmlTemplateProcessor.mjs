import Base           from '../../../src/core/Base.mjs';
import {HtmlTemplate} from './html.mjs';
import * as parse5    from '../../../dist/parse5.mjs';

// This file uses several regular expressions to parse and transform the template string.
// Defining them as constants at the module level is a performance best practice,
// as it prevents them from being re-created on every function call.
const
    // Finds an attribute name right before an interpolated value (e.g., `... testText="${...}"` or `cn='${...}'`)
    // This is crucial for preserving the original mixed-case spelling of attributes.
    regexAttribute            = /\s+([a-zA-Z][^=\s>]*)\s*=\s*["']?$/,
    // Finds a placeholder for a dynamic value that is the entire attribute value.
    regexDynamicValue         = /^__DYNAMIC_VALUE_(\d+)__$/,
    // Finds all dynamic value placeholders within a string (globally).
    regexDynamicValueG        = /__DYNAMIC_VALUE_(\d+)__/g,
    // Finds placeholders for nested templates or dynamic component tags to re-index them.
    regexNested               = /(__DYNAMIC_VALUE_|neotag)(\d+)/g,
    // Extracts the original tag name from its source code string to preserve case sensitivity.
    regexOriginalTagName      = /<([\w\.]+)/,
    // parse5 cannot handle self-closing tags, this regex will add closing tags for all custom components
    selfClosingComponentRegex = /<((?:[A-Z][\w\.]*)|(?:neotag\d+))([^>]*?)\/>/g;

/**
 * @summary A singleton that converts HtmlTemplate tagged template literals into a valid Neo.mjs VDOM structure.
 *
 * A singleton class responsible for processing HtmlTemplate objects.
 * The core challenge is to convert a tagged template literal (which is just strings and values)
 * into a valid Neo.mjs VDOM structure. This requires several steps:
 * 1. Flattening nested templates into a single string with placeholders.
 * 2. Using a robust HTML parser (`parse5`) to create an Abstract Syntax Tree (AST).
 * 3. Traversing the AST and converting it back into a Neo.mjs VDOM object, re-inserting
 *    the original dynamic values (like functions, objects, and components) in the correct places.
 * @class Neo.functional.util.HtmlTemplateProcessor
 * @extends Neo.core.Base
 * @singleton
 */
class HtmlTemplateProcessor extends Base {
    static config = {
        /**
         * @member {String} className='Neo.functional.util.HtmlTemplateProcessor'
         * @protected
         */
        className: 'Neo.functional.util.HtmlTemplateProcessor',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * @summary Flattens an interpolated child array into the template stream.
     * @param {Array<*>} items
     * @param {Object}   state
     * @protected
     */
    appendArrayValue(items, state) {
        items.forEach(item => {
            if (item === false || item == null) {
                return
            }

            if (item instanceof HtmlTemplate) {
                this.appendNestedTemplate(item, state)
            } else if (Array.isArray(item)) {
                this.appendArrayValue(item, state)
            } else {
                state.flatString += `__DYNAMIC_VALUE_${state.flatValues.length}__`;
                state.flatValues.push(item)
            }
        })
    }

    /**
     * @summary Merges a nested HtmlTemplate into the flattening state with re-indexed placeholders.
     * @param {Neo.functional.util.HtmlTemplate} nestedTemplate
     * @param {Object}                           state
     * @protected
     */
    appendNestedTemplate(nestedTemplate, state) {
        let nested       = this.flattenTemplate(nestedTemplate),
            offset       = state.flatValues.length,
            nestedString = nested.flatString.replace(regexNested, (match, p1, p2) => {
                let oldIndex = parseInt(p2, 10),
                    newIndex = oldIndex + offset;

                if (nested.attributeNameMap[oldIndex]) {
                    state.attributeNameMap[newIndex] = nested.attributeNameMap[oldIndex]
                }

                return `${p1}${newIndex}`
            });

        state.flatString += nestedString;
        state.flatValues.push(...nested.flatValues)
    }

    /**
     * Recursively converts a single parse5 AST node into a Neo.mjs VDOM node.
     * This is the heart of the transformation process.
     * @param {Object}   node             The parse5 AST node
     * @param {Array<*>} values           The array of interpolated values from the flattened template
     * @param {String}   originalString   The flattened template string
     * @param {Object}   attributeNameMap A map of dynamic value indices to original, case-sensitive attribute names
     * @returns {Object|Array<Object>|null} A VDOM node, an array of VDOM nodes, or null if the node is empty
     */
    convertNodeToVdom(node, values, originalString, attributeNameMap) {
        // 1. Handle text nodes: Convert text content, re-inserting any dynamic values or VDOM nodes.
        if (node.nodeName === '#text') {
            let text = node.value.trim();
            if (!text) return null;

            let parts   = text.split(/(__DYNAMIC_VALUE_\d+__)/g).filter(Boolean),
                entries = [];

            parts.forEach(part => {
                let match = part.match(regexDynamicValue);

                if (match) {
                    let value = values[parseInt(match[1], 10)];

                    if (Neo.isObject(value)) {
                        entries.push({kind: 'node', value})
                    } else {
                        let str = String(value);
                        entries.push({kind: str.trim() === '' ? 'space' : 'text', value: str})
                    }
                } else {
                    entries.push({kind: part.trim() === '' ? 'space' : 'text', value: part})
                }
            });

            let children    = [],
                hasText     = false,
                pendingText = '',
                flushText   = () => {
                    if (hasText) {
                        children.push({vtype: 'text', text: pendingText});
                        hasText     = false;
                        pendingText = ''
                    }
                };

            for (let i = 0; i < entries.length; i++) {
                let entry = entries[i];

                if (entry.kind === 'node') {
                    flushText();
                    children.push(entry.value)
                } else if (entry.kind === 'text') {
                    hasText      = true;
                    pendingText += entry.value
                } else if (hasText) {
                    let j = i + 1;

                    while (entries[j]?.kind === 'space') {
                        j++
                    }

                    if (entries[j]?.kind === 'text') {
                        pendingText += entry.value
                    }
                }
            }

            flushText();

            if (children.length === 0) return null;
            return children.length === 1 ? children[0] : children
        }

        // 2. Handle element nodes: This is where most of the logic resides.
        if (node.nodeName && node.sourceCodeLocation?.startTag) {
            let
                vdom    = {},
                tagName = node.tagName;

            // A `neotag` is a placeholder for a dynamically injected component constructor (e.g., `<${Button}>`).
            if (tagName.startsWith('neotag')) {
                let index = parseInt(tagName.replace('neotag', ''), 10);
                vdom.module = values[index]
            } else {
                // parse5 lowercases all tag names. To support case-sensitive component tags (e.g., `<MyComponent>`),
                // we must retrieve the original tag name from the source string.
                let
                    {startTag}      = node.sourceCodeLocation,
                    startTagStr     = originalString.substring(startTag.startOffset, startTag.endOffset),
                    originalTagName = startTagStr.match(regexOriginalTagName)[1];

                // By convention, a tag starting with an uppercase letter is a Neo.mjs component.
                if (originalTagName[0] === originalTagName[0].toUpperCase()) {
                    let resolvedModule = Neo.ns(originalTagName, false);

                    if (resolvedModule) {
                        vdom.module = resolvedModule
                    } else {
                        throw new Error(`Could not resolve component tag <${originalTagName}> from global namespace.`)
                    }
                } else {
                    vdom.tag = originalTagName
                }
            }

            // Re-construct attributes, re-inserting dynamic values and preserving original case.
            node.attrs?.forEach(attr => {
                let match = attr.value.match(regexDynamicValue);
                // If the entire attribute is a dynamic value, we can directly assign the rich data type (object, array, function).
                if (match) {
                    let
                        dynamicValueIndex = parseInt(match[1], 10),
                        attrName          = attributeNameMap[dynamicValueIndex] || attr.name; // Use the map

                    vdom[attrName] = values[dynamicValueIndex]
                } else {
                    // If the attribute is a mix of strings and dynamic values, we must coerce everything to a string.
                    vdom[attr.name] = attr.value.replace(regexDynamicValueG, (m, i) => values[parseInt(i, 10)])
                }
            });

            // Recursively process child nodes without clobbering an explicit `cn` attribute on empty bodies.
            if (node.childNodes?.length > 0) {
                let children = node.childNodes.flatMap(child => this.convertNodeToVdom(child, values, originalString, attributeNameMap) ?? []).filter(Boolean);

                if (children.length > 0) {
                    // Optimization: hoist a single anonymous text child directly onto `text`,
                    // preserving keyed or attributed `{vtype: 'text', id: ...}` VNodes in `cn`.
                    if (children.length === 1 && this.isAnonymousTextNode(children[0]) && vdom.text === undefined) {
                        vdom.text = children[0].text
                    } else {
                        vdom.cn = children
                    }
                }
            }

            return vdom
        }

        return null
    }

    /**
     * Kicks off the AST to VDOM conversion for the entire template.
     * @param {Object}   ast              The root parse5 AST
     * @param {Array<*>} values           Interpolated values
     * @param {String}   originalString   The flattened template string
     * @param {Object}   attributeNameMap The original attribute names with mixed case, mapped by dynamic value index
     * @returns {Object} The final Neo.mjs VDOM
     */
    convertAstToVdom(ast, values, originalString, attributeNameMap) {
        if (!ast.childNodes || ast.childNodes.length < 1) {
            return {}
        }

        let children = ast.childNodes.flatMap(child => this.convertNodeToVdom(child, values, originalString, attributeNameMap) ?? []).filter(Boolean);

        // If the template has only one root node, we return it directly.
        // Otherwise, we return a fragment-like object with children in a `cn` array.
        if (children.length === 1) {
            return children[0]
        }

        return {cn: children}
    }

    /**
     * Flattens a potentially nested HtmlTemplate object into a single string and a corresponding array of values.
     * This is a necessary pre-processing step before parsing with parse5, which only accepts a single string.
     * @param {Neo.functional.util.HtmlTemplate} template The root template object
     * @returns {{flatString: string, flatValues: Array<*>, attributeNameMap: Object}}
     */
    flattenTemplate(template) {
        let me    = this,
            state = {
                attributeNameMap: {},
                flatString      : '',
                flatValues      : []
            };

        for (let i = 0; i < template.strings.length; i++) {
            let str = template.strings[i];
            state.flatString += str;

            if (i < template.values.length) {
                let value     = template.values[i],
                    inTag     = me.isInsideStartTag(state.flatString),
                    attrMatch = inTag ? str.match(regexAttribute) : null;

                // If a value is another HtmlTemplate in child position, recursively flatten and merge it.
                if (!inTag && value instanceof HtmlTemplate) {
                    me.appendNestedTemplate(value, state)
                }
                // Arrays interpolated in child position flatten nested templates, arrays, and child entries.
                // Arrays inside start tags (single-quoted, double-quoted, or mixed attributes) remain intact.
                else if (!inTag && Array.isArray(value)) {
                    me.appendArrayValue(value, state)
                }
                // Falsy values like false, null, and undefined should not be rendered.
                // This is crucial for enabling conditional rendering with `&&`.
                else if (value !== false && value != null) {
                    // If a dynamic value is a component constructor, we replace it with a special `neotag` placeholder.
                    if (inTag && (str.trim().endsWith('<') || str.trim().endsWith('</'))) {
                        state.flatString += `neotag${state.flatValues.length}`
                    } else {
                        state.flatString += `__DYNAMIC_VALUE_${state.flatValues.length}__`
                    }

                    state.flatValues.push(value);
                    if (attrMatch) {
                        // Store attribute name by its dynamic value index
                        state.attributeNameMap[state.flatValues.length - 1] = attrMatch[1]
                    }
                }
            }
        }

        return state
    }

    /**
     * @summary Returns whether a VDOM child is an anonymous plain text node safe to hoist onto `text`.
     * @param {*} node
     * @returns {Boolean}
     * @protected
     */
    isAnonymousTextNode(node) {
        if (!Neo.isObject(node) || node.vtype !== 'text') {
            return false
        }

        return Object.keys(node).every(key => key === 'vtype' || key === 'text')
    }

    /**
     * @summary Returns whether the end of a partial HTML markup stream sits inside an open start or end tag.
     * @param {String} markup
     * @returns {Boolean}
     * @protected
     */
    isInsideStartTag(markup) {
        let inTag = false,
            quote = null;

        for (let i = 0; i < markup.length; i++) {
            let ch = markup[i];

            if (inTag) {
                if (quote) {
                    if (ch === quote) {
                        quote = null
                    }
                } else if (ch === '"' || ch === "'") {
                    quote = ch
                } else if (ch === '>') {
                    inTag = false
                }
            } else if (ch === '<') {
                let next = markup[i + 1];

                if (!next || /[a-zA-Z/!]/.test(next)) {
                    inTag = true
                }
            }
        }

        return inTag
    }

    /**
     * The main entry point for processing a template.
     * It orchestrates the flattening, parsing, and VDOM conversion, and then passes the result
     * back to the component to continue its update lifecycle.
     * @param {Neo.functional.util.HtmlTemplate} template  The root template object
     * @param {Neo.functional.component.Base}    component The component instance
     */
    process(template, component) {
        let
            me                                         = this,
            {flatString, flatValues, attributeNameMap} = me.flattenTemplate(template), // Change variable name
            stringWithClosingTags                      = flatString.replace(selfClosingComponentRegex, '<$1$2></$1>'),
            ast                                        = parse5.parseFragment(stringWithClosingTags, {sourceCodeLocationInfo: true}),
            parsedVdom                                 = me.convertAstToVdom(ast, flatValues, stringWithClosingTags, attributeNameMap);

        component.continueUpdateWithVdom(parsedVdom)
    }
}

export default Neo.setupClass(HtmlTemplateProcessor);
