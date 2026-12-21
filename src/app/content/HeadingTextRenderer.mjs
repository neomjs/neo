import {marked} from '../../../dist/marked.mjs';

/**
 * @summary Extracts heading text for anchors while skipping HTML and images.
 */
class HeadingTextRenderer extends marked.TextRenderer {
    /** @returns {String} An empty string for HTML tokens. */
    html() {
        return ''
    }

    /** @returns {String} An empty string for image tokens. */
    image() {
        return ''
    }
}

export default Neo.gatekeep(HeadingTextRenderer, 'Neo.app.content.HeadingTextRenderer');
