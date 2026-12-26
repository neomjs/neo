import Base from '../core/Base.mjs';

/**
 * @summary Compares two styles and returns only the properties which differ.
 *
 * A removed property is `null` in the result, and equal styles give `null`. {@link Neo.vdom.Helper} uses it for style
 * deltas, in the App worker or, with `useVdomWorker`, in the VDom worker.
 * @class Neo.util.Style
 * @extends Neo.core.Base
 */
class Style extends Base {
    static config = {
        /**
         * @member {String} className='Neo.util.Style'
         * @protected
         */
        className: 'Neo.util.Style'
    }

    /**
     * Creates an delta object, containing the styles of newStyle which are not included or different than in oldStyle
     * Styles included in oldStyle but missing in newStyle will get a value of null
     * see: https://developer.mozilla.org/en-US/docs/Web/API/HTMLElement/style
     * @param {Object|String} newStyle
     * @param {Object|String} oldStyle
     * @returns {Object} style delta
     */
    static compareStyles(newStyle, oldStyle) {
        let styles = {};

        if (Neo.isString(newStyle)) {
            newStyle = Neo.createStyleObject(newStyle)
        }

        if (Neo.isString(oldStyle)) {
            oldStyle = Neo.createStyleObject(oldStyle)
        }

        let normalize = style => {
            if (!style) {
                return style
            }

            return Object.entries(style).reduce((normalized, [key, value]) => {
                let cssKey = Neo.styleKeyToCssProperty(key);

                normalized[cssKey.startsWith('-') ? cssKey : key] = value;
                return normalized
            }, {})
        };

        newStyle = normalize(newStyle);
        oldStyle = normalize(oldStyle);

        if (!newStyle && !oldStyle) {
            return null
        } else if (!oldStyle) {
            return Neo.clone(newStyle)
        } else {
            newStyle && Object.keys(newStyle).forEach(style => {
                if (!Object.hasOwn(oldStyle, style) || oldStyle[style] !== newStyle[style]) {
                    styles[style] = newStyle[style]
                }
            });

            Object.keys(oldStyle).forEach(style => {
                if (!newStyle || !Object.hasOwn(newStyle, style)) {
                    styles[style] = null
                }
            });

            if (Object.keys(styles).length > 0) {
                return styles
            }

            return null
        }
    }
}

export default Neo.setupClass(Style);
