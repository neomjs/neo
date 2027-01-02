import ComponentController from '../../../src/controller/Component.mjs';
import DeskCoordinator     from './DeskCoordinator.mjs';
import TreeState           from './TreeState.mjs';

/**
 * @summary What the tree and the controls of a window do.
 * @class Neo.examples.worker.livingTree.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.livingTree.ViewportController'
         * @protected
         */
        className: 'Neo.examples.worker.livingTree.ViewportController'
    }

    /**
     * @summary Lets the chosen light go.
     */
    onCloseClick() {
        this.setState('chosen', null)
    }

    /**
     * @summary Lets the tree grow, or holds it.
     */
    onGrowClick() {
        let me = this;

        if (me.getState('isGrowing')) {
            TreeState.setData('isGrowing', false)
        } else {
            TreeState.grow()
        }
    }

    /**
     * @summary A window that is on the desk brings the history, if it's the first one.
     */
    onJoin() {
        DeskCoordinator.plant()
    }

    /**
     * @param {Object} data
     * @param {Number} data.index
     */
    onNodeClick({index}) {
        this.setState('chosen', index)
    }

    /**
     * @summary Opens another window next to this one. It shows what lies behind it.
     * @returns {Promise<void>}
     */
    async onOpenWindowClick() {
        let {theme, windowId} = this.component,
            name              = await DeskCoordinator.openDeskWindow({openerWindowId: windowId, theme});

        TreeState.setData('isBlocked', !name)
    }
}

export default Neo.setupClass(ViewportController);
