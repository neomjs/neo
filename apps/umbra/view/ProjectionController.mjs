import Controller from '../../../src/controller/Component.mjs';

/**
 * @summary The instrument owns its display choice; the shared turntable always belongs to
 * its original desk, including after the instrument moves into a different browser window.
 * @class Umbra.view.ProjectionController
 * @extends Neo.controller.Component
 */
class ProjectionController extends Controller {
    static config = {
        /** @member {String} className='Umbra.view.ProjectionController' */
        className: 'Umbra.view.ProjectionController'
    };

    /**
     * @summary Follows the lamp angle on the bench.
     */
    onFollow() {
        this.getStateProvider().setData('followLamp', true)
    }

    /**
     * @summary Keeps the untouched commission silhouette visible while the bench turns.
     */
    onPin() {
        this.getStateProvider().setData('followLamp', false)
    }

    /**
     * @summary Changing the instrument's angle moves the originating bench's turntable.
     * @param {Object} data
     */
    onTurn({value}) {
        let desk = this.getStateProvider().parent;

        if (desk?.current && desk.draft.angle !== Number(value)) desk.turn(Number(value))
    }
}
export default Neo.setupClass(ProjectionController);
