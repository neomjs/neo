import ComponentController from '../../../src/controller/Component.mjs';

/**
 * @summary What the wind button, the two sliders and the globe's tap do.
 * @class Neo.examples.worker.earthquakes.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.earthquakes.ViewportController'
         * @protected
         */
        className: 'Neo.examples.worker.earthquakes.ViewportController'
    }

    /**
     * @summary Turns the strength filter, which the grid and the globe both follow.
     * @param {Object} data
     * @param {Number} data.value
     */
    onMagnitudeChange({value}) {
        this.getStateProvider().setMinMagnitude(value)
    }

    /**
     * @summary Winds the month to the share of it the moment slider names.
     * @param {Object} data
     * @param {Number} data.value From 0 to 1
     */
    onMomentChange({value}) {
        let provider = this.getStateProvider();

        // The binding keeps the slider at the run's moment, which fires `change` too; that echo is no user move.
        if (Math.abs(Number(value) - provider.getData('momentFraction')) < 1e-9) {
            return
        }

        provider.setMomentFraction(value)
    }

    /**
     * @summary Winds the month, or holds it. From its last quake it starts over at the first.
     */
    onWindClick() {
        this.getStateProvider().setPlaying(!this.getState('playing'))
    }
}

export default Neo.setupClass(ViewportController);
