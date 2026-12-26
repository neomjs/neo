import EmailStore    from '../store/Emails.mjs';
import StateProvider from '../../../src/state/Provider.mjs';

/**
 * @summary State provider of the email demo app's viewport, exposing the email store to the app state.
 *
 * @class Email.view.ViewportStateProvider
 * @extends Neo.state.Provider
 */
class ViewportStateProvider extends StateProvider {
    static config = {
        /**
         * @member {String} className='Email.view.ViewportStateProvider'
         * @protected
         */
        className: 'Email.view.ViewportStateProvider',
        /**
         * @member {Object} stores
         */
        stores: {
            emails: {
                module: EmailStore
            }
        }
    }
}

export default Neo.setupClass(ViewportStateProvider);
