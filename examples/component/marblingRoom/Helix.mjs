import BaseHelix   from '../../../src/component/Helix.mjs';
import {paperCard} from './paper.mjs';

/**
 * @summary Wraps the same edition around a rotating spindle. The enlarged clone retains its paper caption.
 * @class Neo.examples.component.marblingRoom.Helix
 * @extends Neo.component.Helix
 */
class Helix extends BaseHelix {
    static config = {
        /** @member {String} className='Neo.examples.component.marblingRoom.Helix' */
        className: 'Neo.examples.component.marblingRoom.Helix',
        /** @member {Boolean} showCloneInfo=false */
        showCloneInfo: false
    }

    /**
     * @summary Applies the edition's paper slip to the native Helix surface.
     * @param {Object} item
     * @param {Object} record
     * @returns {Object}
     */
    createItem(item, record) {
        return paperCard(item, record, this.getItemVnodeId(this.getRecordId(record)))
    }

    /**
     * @summary Fades the near side, reverses the faces, travels to the axis, then turns through
     * six bays. A fresh request retires the preceding flight and preserves its original outside pose.
     * @param {Object}   data
     * @param {Boolean}  data.animate
     * @param {Function} [data.cue] Reports visible milestones to the desk.
     * @param {Boolean}  data.inside
     */
    async tour({animate, cue=()=>{}, inside}={}) {
        let me     = this,
            flight = me.flight = Symbol(),
            angle, ink, outside, steps;

        if (!me.outsideView) {
            if (!inside) return;
            let {translateZ, rotationAngle, flipped, maxOpacity, minOpacity, followSelection} = me;
            me.outsideView = {translateZ, rotationAngle, flipped, maxOpacity, minOpacity, followSelection}
        }
        outside = me.outsideView;
        ink     = {maxOpacity: .05, minOpacity: .95, followSelection: false};
        angle   = outside.rotationAngle - 60;
        steps   = inside ? [
            [ink, 850, 'Fading the front to 5%. The back stays at 95%.'],
            [{flipped: true}, 1050, 'Turning the printed faces inward.'],
            [{translateZ: 1670}, 1750, 'Moving into the centre of the coil.'],
            ...Array.from({length: 6}, (_, i) => [{rotationAngle: outside.rotationAngle - 10*(i+1)}, 460, 'Turning through the panorama.'])
        ] : [
            [{translateZ: outside.translateZ, rotationAngle: outside.rotationAngle}, 1350, 'Returning to your outside view.'],
            [outside, 1050, 'Restoring the original faces and ink.']
        ];
        try {
            if (animate) {
                me.addCls('marbling-tour-motion');
                for (let [settings, duration, message] of steps) {
                    if (me.flight !== flight) return;
                    if (Neo.config.prefersReducedMotion) break;
                    me.style = {...me.style, '--marbling-tour-duration': duration + 'ms'};
                    await me.promiseUpdate();
                    if (me.flight !== flight) return;
                    cue(message);
                    me.set(settings);
                    await me.timeout(duration)
                }
            }
            if (me.flight !== flight || me.isDestroyed || me.isDestroying) return;
            me.removeCls('marbling-tour-motion');
            me.set(inside ? {...ink, flipped: true, translateZ: 1670, rotationAngle: angle} : outside);
            if (!inside) me.outsideView = null;
            cue(inside ? 'Inside the coil. Rotate to explore, or return outside.' : '')
        } catch (error) {
            if (error !== Neo.isDestroyed) throw error
        }
    }
}

export default Neo.setupClass(Helix);
