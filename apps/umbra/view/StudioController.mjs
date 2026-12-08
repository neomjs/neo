import Controller from '../../../src/controller/Component.mjs';

/**
 * @class Umbra.view.StudioController
 * @extends Neo.controller.Component
 * @summary Dispatches physical tools and commits from this workbench to its desk provider.
 */
class StudioController extends Controller {
    static config = {
        /** @member {String} className='Umbra.view.StudioController' */
        className: 'Umbra.view.StudioController'
    };
    /**
     * @summary Aligns the blade footprint while retaining the visitor's depth.
     */
    onAlign() {
        let desk          = this.getStateProvider(),
            {start, stop} = desk.current;

        desk.blade({start, stop})
    }

    /**
     * @summary Rotates the turntable.
     * @param {Object} data
     */
    onAngle({value}) {
        let desk = this.getStateProvider();

        if (desk.current && desk.draft.angle !== Number(value)) desk.turn(Number(value))
    }

    /**
     * @summary Keeps the candidate cut.
     */
    onApply() {
        this.getStateProvider().applyCut()
    }

    /**
     * @summary Places one of the three blade parameters.
     * @param {Object} data
     */
    onBlade({component, value}) {
        let desk = this.getStateProvider();

        if (desk.current && desk.draft[component.name] !== Number(value)) desk.blade({[component.name]: Number(value)})
    }

    /**
     * @summary Looks straight at the cat plate.
     */
    onCat() {
        this.getStateProvider().turn(0)
    }

    /**
     * @summary Clears the pending cut without removing an accepted cut.
     */
    onDiscard() {
        this.getStateProvider().blade({depth: 0})
    }

    /**
     * @summary Opens or focuses the draggable proof window belonging to this workbench.
     */
    onOpenProjection() {
        let desktop = this.getReference('instruments');

        return desktop.openApp(desktop.appStore.get('proof'))
    }

    /**
     * @summary Looks straight at the teapot plate.
     */
    onPot() {
        this.getStateProvider().turn(90)
    }

    /**
     * @summary Saves the committed geometry and opens the archive if the visitor stayed on this bench.
     */
    async onSave() {
        let me       = this,
            desk     = me.getStateProvider(),
            id       = desk.current.id,
            windowId = me.component.windowId;

        if (
            (await desk.saveProof(windowId)) &&
            !me.isDestroyed &&
            desk.getData('page') === 'studio' &&
            desk.current.id === id
        ) {
            Neo.Main.setRoute({value: '/proofs', windowId})
        }
    }

    /**
     * @summary Keeps the working plate and the cutter together on a narrow workbench.
     */
    onShowBlade() {
        this.getStateProvider().setData('panel', 'blade')
    }

    /**
     * @summary Shows the sculpture and lamp on a narrow workbench.
     */
    onShowTable() {
        this.getStateProvider().setData('panel', 'table')
    }

    /**
     * @summary Rewinds the last accepted cut.
     */
    onUndo() {
        this.getStateProvider().undoCut()
    }
}
export default Neo.setupClass(StudioController);
