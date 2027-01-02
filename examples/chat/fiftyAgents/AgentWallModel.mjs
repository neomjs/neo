import ListModel from '../../../src/selection/ListModel.mjs';

/**
 * @summary Moves the focus over the rows and columns of the wall, and marks the agent whose conversation is open.
 *
 * The mark is `aria-current` on the button of a tile, because a plain list item has no `aria-selected`.
 *
 * @class Neo.examples.chat.fiftyAgents.AgentWallModel
 * @extends Neo.selection.ListModel
 */
class AgentWallModel extends ListModel {
    static config = {
        /**
         * @member {String} className='Neo.examples.chat.fiftyAgents.AgentWallModel'
         * @protected
         */
        className: 'Neo.examples.chat.fiftyAgents.AgentWallModel'
    }

    /**
     * @summary Marks the tile of the open conversation.
     * @param {Object} node
     * @param {String} [selectedCls]
     */
    annotateItem(node, selectedCls) {
        if (node) {
            super.annotateItem(node, selectedCls);
            delete node['aria-selected'];
            node.cn[0]['aria-current'] = 'true'
        }
    }

    /**
     * @summary Takes the mark away.
     * @param {Object} node
     * @param {String} [selectedCls]
     */
    deannotateItem(node, selectedCls) {
        if (node) {
            super.deannotateItem(node, selectedCls);
            delete node.cn[0]['aria-current']
        }
    }

    /**
     * @summary Moves the focus one row down.
     * @param {Object} data
     */
    onKeyDownDown(data) {
        this.view.moveFocus(this.view.columns)
    }

    /**
     * @summary Moves the focus one tile back.
     * @param {Object} data
     */
    onKeyDownLeft(data) {
        this.view.moveFocus(-1)
    }

    /**
     * @summary Moves the focus one tile on.
     * @param {Object} data
     */
    onKeyDownRight(data) {
        this.view.moveFocus(1)
    }

    /**
     * @summary Moves the focus one row up.
     * @param {Object} data
     */
    onKeyDownUp(data) {
        this.view.moveFocus(-this.view.columns)
    }

    /**
     * @summary Selects nothing. The controller marks the open agent, in the wall and in the list alike.
     * @param {Object} data
     */
    onListClick(data) {}

    /**
     * @summary Lets the Tab stop follow the focus.
     * @param {Object} data
     */
    onListNavigate(data) {
        super.onListNavigate(data);
        this.view.syncTabStop()
    }
}

export default Neo.setupClass(AgentWallModel);
