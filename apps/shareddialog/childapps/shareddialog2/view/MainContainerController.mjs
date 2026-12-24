import ComponentController from '../../../../../src/controller/Component.mjs';

/**
 * @summary Controller of the shared-dialogs demo's docked window, forwarding dialog requests to the opener window's controller.
 *
 * @class SharedDialog2.view.MainContainerController
 * @extends Neo.controller.Component
 */
class MainContainerController extends ComponentController {
    static config = {
        /**
         * @member {String} className='SharedDialog2.view.MainContainerController'
         * @protected
         */
        className: 'SharedDialog2.view.MainContainerController'
    }

    /**
     * @param {Object} data
     */
    onCreateDialogButtonClick(data) {
        let params   = new URLSearchParams(Neo.config.url.search),
            openerId = params.get('openerId');

        if (openerId) {
            Neo.apps[openerId]?.mainView.controller.createDialog(data, this.component.appName)
        }
    }
}

export default Neo.setupClass(MainContainerController);
