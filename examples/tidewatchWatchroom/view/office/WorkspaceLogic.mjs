import WatchroomBase  from '../../../../src/core/Base.mjs';
import {officeRoutes} from './Routes.mjs';

/** @summary Workspace Logic for the Tidewatch Watchroom. */
class WorkspaceLogic extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.view.office.WorkspaceLogic'
    };

    /**
     * @summary allowed for this Watchroom module.
     * @param {*} id The id used by this operation.
     */
    static allowed(id) {return (Object.hasOwn(officeRoutes,id))}
}
Neo.setupClass(WorkspaceLogic);

export default WorkspaceLogic;
