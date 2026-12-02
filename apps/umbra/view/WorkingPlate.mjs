import Image from '../../../src/component/Image.mjs';

/**
 * @class Umbra.view.WorkingPlate
 * @extends Neo.component.Image
 * @summary Clicking the working plate places the blade tip in physical stock coordinates.
 * The adjacent sliders offer the same placement with a keyboard.
 */
class WorkingPlate extends Image {
    static config = {
        /** @member {String} className='Umbra.view.WorkingPlate' */
        className: 'Umbra.view.WorkingPlate'
    };

    /** @summary Registers a physical click against this plate's own image. */
    onConstructed() {
        super.onConstructed();
        this.addDomListeners({click: this.onPlateClick, scope: this});
    }

    /** @summary Maps a pointer to the 104 × 64 plate inside its six-unit paper margin.
     * @param {Object} event
     */
    async onPlateClick({clientX, clientY}) {
        const me  = this,
            desk  = me.getStateProvider(),
            brief = desk.current,
            rect  = await me.getDomRect();
        if (!rect || me.isDestroyed || brief !== desk.current) return;
        desk.blade({
            stop : ((clientX - rect.x) * 116) / rect.width - 58,
            start: ((clientY - rect.y) * 76) / rect.height - 6 - brief.height / 2,
            depth: desk.draft.depth || 100
        });
    }
}
export default Neo.setupClass(WorkingPlate);
