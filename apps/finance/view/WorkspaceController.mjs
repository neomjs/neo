import Controller from '../../../src/controller/Component.mjs';

/**
 * @summary Routes watchlist search and feed controls to the owning desk.
 * @class Finance.view.WorkspaceController
 * @extends Neo.controller.Component
 */
class WorkspaceController extends Controller {
    static config = {
        /**
         * @member {String} className='Finance.view.WorkspaceController'
         * @protected
         */
        className: 'Finance.view.WorkspaceController'
    }

    /**
     * @summary Filters the visible watchlist by symbol, company or sector.
     * @param {Object} data
     * @param {String} data.value
     */
    onSearchChange({value}) {
        this.getStore('companies').getFilter(null, 'finance-search').value = value ?? ''
    }

    /**
     * @summary Resumes the current desk's simulation.
     */
    onStartButtonClick() {
        this.component.getStateProvider().start()
    }

    /**
     * @summary Pauses the current desk's simulation.
     */
    onStopButtonClick() {
        this.component.getStateProvider().stop()
    }
}

export default Neo.setupClass(WorkspaceController);
