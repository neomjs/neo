import StateProvider from '../../../src/state/Provider.mjs';

/**
 * @summary State provider of the SharedCovid app: shared selected-country state that keeps the URL hash in sync.
 *
 * @class SharedCovid.view.MainContainerStateProvider
 * @extends Neo.state.Provider
 */
class MainContainerStateProvider extends StateProvider {
    static config = {
        /**
         * @member {String} className='SharedCovid.view.MainContainerStateProvider'
         * @protected
         */
        className: 'SharedCovid.view.MainContainerStateProvider',
        /**
         * @member {Object} data
         */
        data: {
            /**
             * @member {String|null} data.country=null
             */
            country: null,
            /**
             * We are storing the currently selected record of the SharedCovid.view.HeaderContainer SelectField
             * @member {Object} data.countryRecord=null
             */
            countryRecord: null,
            /**
             * @member {Boolean} data.summaryTimedOut=false
             * @summary Whether the summary request missed the time budget without any summary data.
             */
            summaryTimedOut: false
        }
    }

    /**
     * @param {String} key
     * @param {*} value
     * @param {*} oldValue
     */
    onDataPropertyChange(key, value, oldValue) {
        super.onDataPropertyChange(key, value, oldValue);

        if (oldValue !== undefined) {
            if (key === 'country') {
                Neo.Main.editRoute({
                    country : value,
                    windowId: this.windowId
                })
            }
        }
    }
}

export default Neo.setupClass(MainContainerStateProvider);
