import ContentComponent from './Component.mjs';
import Controller       from './MainContainerController.mjs';
import SharedContainer  from '../../../../src/app/content/Container.mjs';
import StateProvider    from './MainContainerStateProvider.mjs';

/**
 * @summary Content container of the learn view, driving the sidenav and page sections.
 * @class Portal.view.learn.MainContainer
 * @extends Neo.app.content.Container
 */
class MainContainer extends SharedContainer {
    static config = {
        /**
         * @member {String} className='Portal.view.learn.MainContainer'
         * @protected
         */
        className: 'Portal.view.learn.MainContainer',
        /**
         * @member {String[]} cls=['portal-shared-background']
         */
        cls: ['portal-shared-background'],
        /**
         * @member {Neo.controller.Component} controller=MainContainerController
         * @reactive
         */
        controller: Controller,
        /**
         * @member {Object} pageContainerConfig
         */
        pageContainerConfig: {
            contentConfig: {
                module       : ContentComponent,
                listeners    : {routeSection: 'onRouteSection'},
                routeSections: true
            }
        },
        /**
         * @member {Neo.state.Provider} stateProvider=MainContainerStateProvider
         * @reactive
         */
        stateProvider: StateProvider
    }
}

export default Neo.setupClass(MainContainer);
