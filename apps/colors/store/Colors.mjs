import ColorModel from '../model/Color.mjs';
import Store      from '../../../src/data/Store.mjs';

/**
 * @summary Store with the rows of the Colors app's grid.
 *
 * @class Colors.store.Colors
 * @extends Neo.data.Store
 */
class Colors extends Store {
    static config = {
        /**
         * @member {String} className='Colors.store.Colors'
         * @protected
         */
        className: 'Colors.store.Colors',
        /**
         * @member {Neo.data.Model} model=ColorModel
         * @reactive
         */
        model: ColorModel
    }
}

export default Neo.setupClass(Colors);
