import Base                            from '../../../src/core/Base.mjs';
import {BODY_LIMIT, MAX_MASS, presets} from './presets.mjs';

/**
 * @summary The shared link format used by the App Worker and the Canvas Worker.
 *
 * A link records massive bodies at the instant of sharing. The receiver reconstructs visual history.
 * @class Neo.examples.worker.gravityDesk.SceneCodec
 * @extends Neo.core.Base
 */
class SceneCodec extends Base {
    /**
     * @member {String} prefix='#gravity='
     * @static
     */
    static prefix = '#gravity='

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.gravityDesk.SceneCodec'
         * @protected
         */
        className: 'Neo.examples.worker.gravityDesk.SceneCodec'
    }

    /**
     * @summary Accepts a preset name or a versioned snapshot. Discard the whole snapshot on a
     * malformed record so removing a bad mass never silently changes a valid trajectory.
     * @param {String} [hash='']
     * @returns {Object|null}
     */
    static decode(hash='') {
        if (typeof hash !== 'string' || !hash.startsWith(this.prefix) || hash.length > 16384) {
            return null
        }

        let encoded = hash.slice(this.prefix.length);

        if (Object.hasOwn(presets, encoded)) {
            return {preset: encoded}
        }

        try {
            let [version, preset, rows] = JSON.parse(atob(encoded.replaceAll('-', '+').replaceAll('_', '/'))),
                bodies                  = [];

            if (version !== 1 || typeof preset !== 'string' || !Object.hasOwn(presets, preset) ||
                !Array.isArray(rows) || !rows.length || rows.length > BODY_LIMIT) {
                return null
            }

            for (let row of rows) {
                if (!Array.isArray(row) || row.length !== 7) {
                    return null
                }

                let [type, name, mass, x, y, vx, vy] = row;

                if (!['planet', 'star', 'blackHole'].includes(type) || typeof name !== 'string' ||
                    !/^[A-Za-z0-9 -]{1,32}$/.test(name) || !Number.isFinite(mass) || mass < 1 || mass > BODY_LIMIT * MAX_MASS ||
                    ![x, y, vx, vy].every(n => Number.isFinite(n) && Math.abs(n) <= 1e12)) {
                    return null
                }

                bodies.push({type, name, mass, x, y, vx, vy})
            }

            return {preset, bodies}
        } catch {
            return null
        }
    }

    /**
     * @summary Serializes massive bodies at full precision. Trails and massless disks are
     * regenerated locally. A preset without a snapshot has a short human-readable address.
     * @param {Object} scene
     * @returns {String}
     */
    static encode({preset, bodies}) {
        if (!bodies) {
            return this.prefix + preset
        }

        let rows = bodies.map(({type, name, mass, x, y, vx, vy}) => [type, name, mass, x, y, vx, vy]);

        return this.prefix + btoa(JSON.stringify([1, preset, rows])).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
    }
}

export default Neo.setupClass(SceneCodec);
