import BaseHelix   from '../../../src/component/Helix.mjs';
import {paperCard} from './paper.mjs';

/**
 * @class Neo.examples.component.marblingRoom.Helix
 * @extends Neo.component.Helix
 * @summary Wraps the same edition around a rotating spindle. The enlarged clone retains its paper caption.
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
}

export default Neo.setupClass(Helix);
