import Button from '../../../src/button/Base.mjs';

/**
 * @summary Show the app's refusal in the desk that received the click.
 *
 * The ordinary button runs the saved handler. This subclass only presents its answer.
 * @class Neo.examples.grid.dealActions.DealButton
 * @extends Neo.button.Base
 */
class DealButton extends Button {
    static config = {
        /**
         * @member {String} className='Neo.examples.grid.dealActions.DealButton'
         * @protected
         */
        className: 'Neo.examples.grid.dealActions.DealButton'
    }

    /**
     * @summary Announce a failed or interrupted edit and preserve the base handler's result.
     * @param {Object} data The activation event
     * @returns {Promise<Object|undefined>} The saved action's answer or the callback's empty result
     * @protected
     */
    async callHandler(data) {
        let provider = this.getStateProvider(),
            result   = await super.callHandler(data);

        if (provider && !provider.isDestroyed) {
            provider.setData('notice', result?.status === 'refused' ? 'Read only. This copy stays unchanged.' : result?.message ?? '')
        }
        return result
    }
}

export default Neo.setupClass(DealButton);
