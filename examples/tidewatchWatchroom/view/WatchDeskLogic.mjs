import WatchroomBase from '../../../src/core/Base.mjs';

/** @summary Watch Desk Logic for the Tidewatch Watchroom. */
class WatchDeskLogic extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.view.WatchDeskLogic'
    };

    /**
     * @summary clock for this Watchroom module.
     */
    static clock() {return (new Date().toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}))}
}
Neo.setupClass(WatchDeskLogic);

export default WatchDeskLogic;
