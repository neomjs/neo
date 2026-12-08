import Image from '../../../src/component/Image.mjs';

/**
 * @class Umbra.view.Sculpture
 * @extends Neo.component.Image
 * @summary Turns the desk's solid by a horizontal pan. The separate range control exposes the
 * same angle to keyboard users and follows the original desk across windows.
 */
class Sculpture extends Image {
    static config = {
        /** @member {String} className='Umbra.view.Sculpture' */
        className: 'Umbra.view.Sculpture',
        /** @member {Object} vdom The pan gesture owns dragging on this image. */
        vdom: {draggable: 'false'}
    };

    /**
     * @summary Registers the native pan recognizer on the physical image.
     */
    onConstructed() {
        super.onConstructed();

        let me  = this,
            pan = {fn: me.onPan, local: true, bubble: false};

        me.addDomListeners({
            'pan:start' : pan,
            'pan:move'  : {...pan},
            'pan:end'   : {...pan},
            'pan:cancel': {...pan},
            scope       : me
        })
    }

    /**
     * @summary Uses cumulative movement from the captured angle so reversing the hand reverses the turntable.
     * @param {Object} data
     */
    onPan({phase, deltaX, contacts}) {
        let me   = this,
            desk = me.getStateProvider();

        if (phase === 'start') me.startAngle = desk.current ? desk.draft.angle : null;
        if (contacts?.length > 1) me.startAngle = null;
        if (Number.isFinite(me.startAngle) && phase !== 'cancel') desk.turn(me.startAngle + deltaX * 0.35);
        if (phase === 'end' || phase === 'cancel') me.startAngle = null
    }
}
export default Neo.setupClass(Sculpture);
