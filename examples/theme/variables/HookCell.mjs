import Component from '../../../src/component/Base.mjs';

/**
 * @summary Renders a recyclable Component Hooks variable cell and keeps its copy action in sync with the current record.
 * @class Neo.examples.theme.variables.HookCell
 * @extends Neo.component.Base
 */
class HookCell extends Component {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.variables.HookCell'
         * @protected
         */
        className: 'Neo.examples.theme.variables.HookCell',
        /**
         * @member {String[]} cls=['theme-hook-variable']
         */
        cls: ['theme-hook-variable'],
        /**
         * The CSS variable represented by this pooled cell.
         * @member {String|null} cssVariable_=null
         * @reactive
         */
        cssVariable_: null,
        /**
         * The supported visual preview for the current hook, or null when no preview applies.
         * @member {Object|null} preview_=null
         * @reactive
         */
        preview_: null,
        /**
         * @member {Object} _vdom={tag:'span'}
         */
        _vdom: {tag: 'span'}
    }

    /**
     * @summary Applies a recycled CSS variable to the cell VDOM.
     * @param {String|null} value
     * @param {String|null} oldValue
     * @reactive
     */
    afterSetCssVariable(value, oldValue) {
        if (this.isConstructed) {
            this.applyHookState()
        }
    }

    /**
     * @summary Applies a recycled preview to the cell VDOM.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @reactive
     */
    afterSetPreview(value, oldValue) {
        if (this.isConstructed) {
            this.applyHookState()
        }
    }

    /**
     * @summary Rebuilds the cell VDOM from current hook state for construction and pooled reuse.
     * @returns {void}
     */
    applyHookState() {
        let me           = this,
            cssVariable  = me.cssVariable,
            preview      = me.preview,
            vdom         = me.vdom,
            buttonNode   = vdom.cn?.find(node => node.cls?.includes('theme-hook-name')),
            previewNodes = [];

        if (!cssVariable) {
            return
        }

        if (preview) {
            previewNodes.push({
                tag  : 'span',
                cls  : ['theme-hook-preview', `theme-hook-preview--${preview.className}`],
                style: preview.style,
                cn   : preview.text ? [{tag: 'span', text: preview.text}] : []
            })
        }

        // Keep the button vnode object so TreeBuilder's generated id remains stable across pooled-cell updates.
        // Replacing the whole child config would assign a new id and replace the native button DOM node.
        buttonNode ??= {
            tag : 'button',
            type: 'button',
            cls : ['theme-hook-name']
        };

        buttonNode['aria-label'] = `Copy CSS variable var(${cssVariable})`;
        buttonNode.data          = {...buttonNode.data, variable: cssVariable};
        buttonNode.text          = cssVariable;
        previewNodes.push(buttonNode);

        vdom.cn = previewNodes;
        me.update()
    }

    /**
     * @summary Applies the initial hook state after the component lifecycle initializes its VDOM.
     * Reactive properties are assigned before construction finishes for a new cell; apply them after
     * the component lifecycle has initialized its VDOM as well.
     * @returns {void}
     */
    onConstructed() {
        super.onConstructed();
        this.applyHookState()
    }
}

export default Neo.setupClass(HookCell);
