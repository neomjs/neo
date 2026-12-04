import Base from '../../../src/core/Base.mjs';

/**
 * @summary Sets the notation of Note G's plate in markup. A superscript counts a variable's changes and a subscript
 * numbers it, as in ²V₁₁. Unicode's superscript and subscript digits render from fallback faces at a few pixels,
 * so `sup` and `sub` set them in the page's own face, at a size it can read.
 * @class Neo.examples.theme.noteG.Notation
 * @extends Neo.core.Base
 * @singleton
 */
class Notation extends Base {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.noteG.Notation'
         * @protected
         */
        className: 'Neo.examples.theme.noteG.Notation',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true,
        /**
         * The subscript digits, each at the index of the digit it writes.
         * @member {String} subscripts='₀₁₂₃₄₅₆₇₈₉'
         */
        subscripts: '₀₁₂₃₄₅₆₇₈₉',
        /**
         * The superscript digits, each at the index of the digit it writes.
         * @member {String} superscripts='⁰¹²³⁴⁵⁶⁷⁸⁹'
         */
        superscripts: '⁰¹²³⁴⁵⁶⁷⁸⁹'
    }

    /**
     * @summary Returns the text as a span whose runs of superscript and subscript digits are `sup` and `sub` nodes.
     * @param {String} text The plate's text, e.g. '¹V₁₁ ÷ ¹V₂'
     * @returns {Object} The span's vdom
     */
    typeset(text) {
        let me    = this,
            nodes = [],
            run   = null;

        for (const char of text || '') {
            let sup   = me.superscripts.indexOf(char),
                sub   = me.subscripts.indexOf(char),
                tag   = sup > -1 ? 'sup' : sub > -1 ? 'sub' : 'span',
                glyph = sup > -1 ? String(sup) : sub > -1 ? String(sub) : char;

            if (run?.tag === tag) {
                run.text += glyph
            } else {
                nodes.push(run = {tag, text: glyph})
            }
        }

        return nodes.length === 1 && nodes[0].tag === 'span' ? nodes[0] : {tag: 'span', cn: nodes}
    }
}

export default Neo.setupClass(Notation);
