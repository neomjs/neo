import BodyModel from './BodyModel.mjs';
import Orbit     from './Orbit.mjs';
import Store     from '../../../src/data/Store.mjs';

/**
 * @summary The eight planets, seeded from `Orbit.bodies`, with their JPL Keplerian elements and rates.
 * @class Neo.examples.worker.solarSystem.Bodies
 * @extends Neo.data.Store
 */
class Bodies extends Store {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.solarSystem.Bodies'
         * @protected
         */
        className: 'Neo.examples.worker.solarSystem.Bodies',
        /**
         * @member {Boolean} autoLoad=true
         */
        autoLoad: true,
        /**
         * @member {Object[]} data
         */
        data: Orbit.bodies,
        /**
         * @member {Neo.data.Model} model=BodyModel
         * @reactive
         */
        model: BodyModel
    }
}

export default Neo.setupClass(Bodies);
