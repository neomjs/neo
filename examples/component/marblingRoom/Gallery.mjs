import BaseGallery from '../../../src/component/Gallery.mjs';
import {paperCard} from './paper.mjs';

/**
 * @summary A wall of paper slips with a tinted foot through which the next row can be read.
 * @class Neo.examples.component.marblingRoom.Gallery
 * @extends Neo.component.Gallery
 */
class Gallery extends BaseGallery {
    static config = {
        /** @member {String} className='Neo.examples.component.marblingRoom.Gallery' */
        className: 'Neo.examples.component.marblingRoom.Gallery',
        /** @member {Number} itemHeight=194 */
        itemHeight: 194,
        /** @member {Number} itemWidth=168 */
        itemWidth: 168
    }

    /**
     * @summary Applies the edition's paper slip to the native Gallery item.
     * @param {Object} item
     * @param {Object} record
     * @returns {Object}
     */
    createItem(item, record) {
        return paperCard(item, record, this.getItemVnodeId(this.getRecordId(record)))
    }
}

export default Neo.setupClass(Gallery);
