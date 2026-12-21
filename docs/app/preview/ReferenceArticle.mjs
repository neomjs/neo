import Container from '../../../src/container/Base.mjs';

/**
 * @summary Editable source owned by the reader. A catalog path is only a link.
 * @type {String}
 */
const BUTTON_SOURCE = `import Button from '../button/Base.mjs';
import Container from '../container/Base.mjs';

const label = 'Add item';
let count = 0;

class ButtonDemo extends Container {
    static config = {
        className: 'Docs.demo.Button',
        cls      : ['button-demo'],
        flex     : 1,
        layout   : {ntype: 'vbox', align: 'center', pack: 'center'},
        items    : [{
            module : Button,
            ui     : 'primary',
            iconCls: 'fa-solid fa-plus',
            text   : label + ' (0)',
            handler({component}) {
                component.text = label + ' (' + ++count + ')'
            }
        }]
    }
}

export default Neo.setupClass(ButtonDemo);`;

/**
 * @summary Owns the optional editor in a class article. Filtering members retains the live child.
 * @class Docs.preview.ReferenceArticle
 * @extends Neo.container.Base
 */
class ReferenceArticle extends Container {
    static config = {
        /**
         * @member {String} className='Docs.preview.ReferenceArticle'
         * @protected
         */
        className: 'Docs.preview.ReferenceArticle',
        /**
         * @member {Object[]} domListeners
         */
        domListeners: [{
            click   : 'onToggleExample',
            delegate: '.try-example'
        }],
        /**
         * @member {Object|null} layout=null
         */
        layout: null
    }

    previewAction = null
    previewRoot   = {cls: ['example-preview'], cn: []}

    /**
     * @summary Notifies the owning reader whenever a vnode update settles on the article subtree.
     * @param {Object[]|null} deltas
     * @protected
     */
    afterVnodeSync(deltas) {
        super.afterVnodeSync(deltas);
        this.fire('vnodeSync', {deltas})
    }

    /**
     * @summary Invalidates an outstanding import and releases the editor before replacing its article.
     */
    clearExample() {
        let me = this;

        me.previewAction = null;
        me.items.length && me.removeAt(0, true, true)
    }

    /**
     * @summary Binds the bundled Button sample only in a host that provides the editor.
     * @param {Object} record Current class manifest.
     * @returns {Object|null}
     */
    exampleAction(record) {
        let config = Neo.windowConfigs?.[this.windowId] || Neo.config;

        if (record.id !== 'Neo.button.Base' || !record.isEngineSource ||
            !record.examples?.some(entry => entry?.path === 'examples/button/base/index.html') ||
            !config.mainThreadAddons?.includes('MonacoEditor')) return null;

        return this.previewAction ||= {
            tag            : 'button',
            type           : 'button',
            cls            : ['try-example'],
            'aria-expanded': 'false',
            text           : 'Try it here'
        }
    }

    /**
     * @summary Separates the container's child list from its surrounding article markup.
     * @returns {Object}
     */
    getVdomItemsRoot() {
        return this.previewRoot
    }

    /**
     * @summary Loads LivePreview on the first click and drops late imports after navigation or teardown.
     * @returns {Promise<void>}
     */
    async onToggleExample() {
        let me              = this,
            {previewAction} = me;

        if (!previewAction || previewAction.disabled) return;

        if (me.items.length) {
            previewAction.text             = 'Try it here';
            previewAction['aria-expanded'] = 'false';
            me.removeAt(0);
            return
        }

        previewAction.disabled = true;
        previewAction.text     = 'Loading…';
        me.update();

        let module = await import('../../../src/code/LivePreview.mjs').catch(() => null);

        if (me.isDestroyed || me.previewAction !== previewAction) return;

        previewAction.disabled = false;
        if (!module) {
            previewAction.text = 'Retry example';
            me.update();
            return
        }

        previewAction.text             = 'Close example';
        previewAction['aria-expanded'] = 'true';
        me.add({module: module.default, activeView: 'preview', value: BUTTON_SOURCE})
    }
}

export default Neo.setupClass(ReferenceArticle);
