import ElementModel from './Model.mjs';
import Store        from '../../../src/data/Store.mjs';

/**
 * @summary Reactive store holding all optical bench elements shared across the WebGL2 bench,
 * Elements Grid, and Spectral Analyzer — including across detached SharedWorker windows.
 * @class Neo.examples.worker.neonOptics.Store
 * @extends Neo.data.Store
 */
class ElementStore extends Store {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.neonOptics.Store'
         * @protected
         */
        className: 'Neo.examples.worker.neonOptics.Store',
        /**
         * @member {Neo.data.Model} model=ElementModel
         */
        model: ElementModel
    }

    /**
     * @summary Serializes every record in the store into plain objects suitable for `OpticsPhysics` and the Canvas Worker.
     * @returns {Object[]}
     */
    toPlainElements() {
        return this.items.map(rec => ({
            id        : rec.id,
            kind      : rec.kind,
            label     : rec.label,
            x         : rec.x,
            y         : rec.y,
            angle     : rec.angle,
            size      : rec.size,
            n0        : rec.n0,
            dispersion: rec.dispersion,
            curvature : rec.curvature,
            strength  : rec.strength,
            rays      : rec.rays,
            spread    : rec.spread,
            apexAngle : rec.apexAngle,
            mode      : rec.mode,
            wavelength: rec.wavelength,
            active    : rec.active
        }))
    }
}

export default Neo.setupClass(ElementStore);
