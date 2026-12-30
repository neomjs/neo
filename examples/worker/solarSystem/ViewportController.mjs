import ComponentController from '../../../src/controller/Component.mjs';
import DeskCoordinator     from './DeskCoordinator.mjs';

/**
 * @summary What the buttons, the scale switch and the keyboard of the solar system page do.
 * @class Neo.examples.worker.solarSystem.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.solarSystem.ViewportController'
         * @protected
         */
        className: 'Neo.examples.worker.solarSystem.ViewportController'
    }

    /**
     * @summary Registers this window's canvas when it becomes ready.
     * @param {Object} data
     * @param {String} data.canvasId
     * @param {String} data.windowId
     */
    onCanvasReady({canvasId, windowId}) {
        let view = this.component;

        DeskCoordinator.registerWindow({
            canvas : view.getReference('canvas'),
            canvasId,
            isOwner: view.isOwner,
            windowId
        })
    }

    /**
     * @summary Picks the body under a click inside this window's canvas.
     * @param {Object} data
     * @param {Number} data.localX
     * @param {Number} data.localY
     * @param {String} data.windowId
     */
    onCanvasPick({localX, localY, windowId}) {
        DeskCoordinator.pick({localX, localY, windowId})
    }

    /**
     * @summary Forwards a canvas resize to the desk so every window's view rect stays current.
     * @param {Object} data
     * @param {Object} data.canvasRect
     * @param {Number} data.dpr
     * @param {String} data.windowId
     */
    onCanvasRectChange({canvasRect, dpr, windowId}) {
        DeskCoordinator.updateCanvasRect({canvasRect, dpr, windowId})
    }

    /**
     * @summary Opens the next window beside this desk's windows.
     * @returns {Promise<void>}
     */
    onOpenWindowClick() {
        let me   = this,
            view = me.component;

        return DeskCoordinator.openNextWindow({callerWindowId: view.windowId, theme: view.getTheme() || 'neo-theme-neo-dark'})
    }

    /**
     * @summary Lets the day run, or holds it.
     */
    onPlayClick() {
        this.getStateProvider().getRootProvider().togglePlaying()
    }

    /**
     * @summary Switches between true and visible distances.
     * @param {Object} data
     * @param {String} data.value `'true'` or `'visible'`
     */
    onScaleChange({value}) {
        this.setState('scaleMode', value)
    }

    /**
     * @summary Brings the day back to today.
     */
    onTodayClick() {
        this.getStateProvider().getRootProvider().today()
    }

    /**
     * @summary Moves the day by one day with the arrow keys, by one month with PageUp/PageDown, and by one year with
     * Shift and an arrow key.
     * @param {Object} data
     * @param {String} data.key `KeyboardEvent.key`
     * @param {Boolean} data.shiftKey
     * @returns {Boolean} False for keys this page does not own
     */
    onViewportKeyDown({key, shiftKey}) {
        let provider = this.getStateProvider().getRootProvider();

        if (key === 'ArrowRight') {
            shiftKey ? provider.stepYears(1) : provider.stepDays(1);
            return true
        }

        if (key === 'ArrowLeft') {
            shiftKey ? provider.stepYears(-1) : provider.stepDays(-1);
            return true
        }

        if (key === 'PageUp') {
            provider.stepMonths(1);
            return true
        }

        if (key === 'PageDown') {
            provider.stepMonths(-1);
            return true
        }

        return false
    }
}

export default Neo.setupClass(ViewportController);
