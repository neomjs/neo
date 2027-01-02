import StateProvider from '../../../src/state/Provider.mjs';
import TreeState     from './TreeState.mjs';

/**
 * @summary What belongs to one window. All the rest it reads from the state of the tree, which lies above every window.
 * @class Neo.examples.worker.livingTree.ViewportStateProvider
 * @extends Neo.state.Provider
 */
class ViewportStateProvider extends StateProvider {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.livingTree.ViewportStateProvider'
         * @protected
         */
        className: 'Neo.examples.worker.livingTree.ViewportStateProvider',
        /**
         * `isMain` is true for a window with the words and the slider.
         * @member {Object} data
         */
        data: {
            isMain: true
        }
    }

    /**
     * @returns {Neo.state.Provider}
     */
    getParent() {
        return TreeState
    }
}

export default Neo.setupClass(ViewportStateProvider);
