import Image from '../../../src/component/Image.mjs';

/**
 * @summary Clicking the working plate places the blade tip in physical stock coordinates.
 * The adjacent sliders offer the same placement with a keyboard.
 * @class Umbra.view.WorkingPlate
 * @extends Neo.component.Image
 */
class WorkingPlate extends Image {
    static config = {
        /** @member {String} className='Umbra.view.WorkingPlate' */
        className: 'Umbra.view.WorkingPlate'
    };

    /**
     * @summary Registers a physical click against this plate's own image.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        me.addDomListeners({click: me.onPlateClick, scope: me})
    }

    /**
     * @summary Maps a pointer to the 104 × 64 plate inside its six-unit paper margin.
     * @param {Object} event
     */
    async onPlateClick({clientX, clientY}) {
        let me    = this,
            desk  = me.getStateProvider(),
            brief = desk.current,
            rect  = await me.getDomRect();

        if (!rect || me.isDestroyed || brief !== desk.current) return;

        let scale = Math.min(rect.width / 116, rect.height / 76);

        if (!scale) return;

        let x = (clientX - rect.x - (rect.width - 116 * scale) / 2) / scale,
            y = (clientY - rect.y - (rect.height - 76 * scale) / 2) / scale;

        if (x < 6 || x > 110 || y < 6 || y > 70) return;

        desk.blade({
            stop : x - 58,
            start: y - 6 - brief.height / 2,
            depth: desk.draft.depth || 100
        })
    }
}
export default Neo.setupClass(WorkingPlate);
