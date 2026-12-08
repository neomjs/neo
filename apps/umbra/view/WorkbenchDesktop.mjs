import Desktop          from '../../../src/desktop/Container.mjs';
import Provider         from '../../../src/state/Provider.mjs';
import ProjectionScreen from './ProjectionScreen.mjs';
import Turntable        from './Turntable.mjs';

/**
 * @class Umbra.view.WorkbenchDesktop
 * @extends Neo.desktop.Container
 * @summary Owns the projection dialog and reuses the desktop's native title-bar tear-out and return.
 */
class WorkbenchDesktop extends Desktop {
    static config = {
        /** @member {String} className='Umbra.view.WorkbenchDesktop' */
        className: 'Umbra.view.WorkbenchDesktop',
        /** @member {Object} appWindowConfigs The movable proof instrument. */
        appWindowConfigs: {proof: {view: ProjectionScreen, width: 350, height: 300}},
        /**
         * @member {String[]} cls=['umbra-desktop']
         */
        cls: ['umbra-desktop'],
        /** @member {Object} items The permanent sculpture table occupies the desktop workspace. */
        items: {workspace: {items: {table: {module: Turntable, flex: 1, weight: 20}}}},
        /** @member {Object} launcherConfig The workbench owns the instrument's launch control. */
        launcherConfig: {hidden: true, arrangementKey: 'umbra-proof-tool'},
        /** @member {Object} taskbarConfig Keep the work surface available at phone widths. */
        taskbarConfig: {hidden: true},
        /** @member {String} tearOutUrl='./index.html' */
        tearOutUrl: './index.html'
    };
    /**
     * @summary Retains the originating desk as the explicit provider parent even when the proof moves windows.
     * @param {Object} record
     * @returns {Promise<Object>}
     */
    async getWindowConfig(record) {
        let config = await super.getWindowConfig(record);

        config.items[0].stateProvider = {module: Provider, parent: this.getStateProvider(), data: {followLamp: false}};
        config.animateTargetId        = null;

        return config
    }
}
export default Neo.setupClass(WorkbenchDesktop);
