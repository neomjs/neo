import {isDescriptor, mergeFrom}  from '../../../src/core/ConfigSymbols.mjs';
import DeskView                   from './DeskView.mjs';
import MainContainerController    from './MainContainerController.mjs';
import MainContainerStateProvider from './MainContainerStateProvider.mjs';
import Viewport                   from '../../../src/container/Viewport.mjs';

/**
 * @summary Owner viewport for `examples/grid/localFirstDesk`.
 *
 * Owns the single {@link Neo.examples.grid.localFirstDesk.MainContainerStateProvider} (`stores.orders`),
 * {@link Neo.examples.grid.localFirstDesk.MainContainerController}, and declarative {@link DeskView} seam
 * (`deskConfig_` merged via `[mergeFrom]`).
 *
 * @class Neo.examples.grid.localFirstDesk.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.grid.localFirstDesk.MainContainer'
         * @protected
         */
        className: 'Neo.examples.grid.localFirstDesk.MainContainer',
        /**
         * @member {String[]} cls=['neo-examples-grid-local-first-desk']
         */
        cls: ['neo-examples-grid-local-first-desk'],
        /**
         * @member {Neo.controller.Component} controller=MainContainerController
         */
        controller: MainContainerController,
        /**
         * Optional config overrides merged into the child {@link DeskView} via `[mergeFrom]`.
         * @member {Object|null} deskConfig_=null
         * @reactive
         */
        deskConfig_: {
            [isDescriptor]: true,
            merge         : 'deep',
            value         : null
        },
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            [isDescriptor]: true,
            clone         : 'deep',
            merge         : 'deep',
            value         : {
                desk: {
                    [mergeFrom]: 'deskConfig',
                    module     : DeskView,
                    reference  : 'desk'
                }
            }
        },
        /**
         * @member {String} layout='fit'
         */
        layout: 'fit',
        /**
         * @member {Neo.state.Provider} stateProvider=MainContainerStateProvider
         */
        stateProvider: MainContainerStateProvider
    }
}

export default Neo.setupClass(MainContainer);
