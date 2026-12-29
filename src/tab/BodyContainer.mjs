import Container from '../container/Base.mjs';

/**
 * @summary Card-layout container holding the content panels of a Neo.tab.Container.
 *
 * @class Neo.tab.BodyContainer
 * @extends Neo.container.Base
 */
class BodyContainer extends Container {
    static config = {
        /**
         * @member {String} className='Neo.tab.BodyContainer'
         * @protected
         */
        className: 'Neo.tab.BodyContainer',
        /**
         * @member {String[]} baseCls=['neo-tab-body-container','neo-container']
         * @protected
         */
        baseCls: ['neo-tab-body-container', 'neo-container']
    }

    /**
     * @summary The names the owning tab container reads from the config of its cards.
     * @returns {String[]}
     * @protected
     */
    getChildConfigKeys() {
        return this.parent?.getChildConfigKeys?.() || []
    }

    /**
     * @summary What the tab container gives a card, with authored item defaults taking precedence over flex and role.
     * @param {Neo.component.Base} item
     * @returns {Object|null}
     * @protected
     */
    getSlotDefaults(item) {
        let defaults = super.getSlotDefaults(item);

        return defaults && this.parent?.getCardContainer?.() === this
            ? {flex: 1, role: 'tabpanel', ...defaults, isTab: true}
            : defaults
    }

    /**
     * When adding an existing tab into a different container, it will get automatically from the closest parent.
     * In this case, we also want to remove the tab.header.Button from the tab.header.Toolbar.
     * Use case: SharedCovid.view.MainContainerController
     * @param {Neo.component.Base} component
     * @param {Boolean} [destroyItem=true]
     * @param {Boolean} [silent=false]
     * @param {Boolean} [keepMounted=false]
     * @returns {Neo.component.Base|null}
     */
    remove(component, destroyItem, silent, keepMounted) {
        if (component?.isTab) {
            return this.parent.remove(component, destroyItem, silent, keepMounted)
        } else {
            return super.remove(component, destroyItem, silent, keepMounted)
        }
    }
}

export default Neo.setupClass(BodyContainer);
