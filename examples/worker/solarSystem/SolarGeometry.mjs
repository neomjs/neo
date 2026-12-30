import Base  from '../../../src/core/Base.mjs';
import Orbit from './Orbit.mjs';

const fullTurn = Math.PI * 2;

/**
 * @summary How the solar system is laid out on the shared desk, and which windows see each body.
 *
 * The desk is one plane of desktop CSS pixels shared by every window. `screenPoint()` places a planet around the
 * Sun in either the true linear scale or the visible compressed scale that puts Neptune on one desk; `orbitPoints()`
 * samples a planet's whole ellipse with that same mapping; `windowsForBody()` decides which windows intersect a
 * body's circle so a body crossing a border lands in both windows and never in none.
 *
 * @class Neo.examples.worker.solarSystem.SolarGeometry
 * @extends Neo.core.Base
 */
class SolarGeometry extends Base {
    /**
     * The display radius of each body in CSS pixels. Sizes are schematic in both scale modes.
     * @member {Object<String, Number>} radii
     * @static
     */
    static radii = Object.freeze({earth: 6, jupiter: 12, mars: 5, mercury: 4, neptune: 8, saturn: 11, sun: 16, uranus: 8, venus: 6})

    /**
     * Pixels per AU in the true distance mode; Neptune at 30 AU lies about 2400 px from the Sun, so finding it takes
     * several windows dragged apart.
     * @member {Number} trueScale=80
     * @static
     */
    static trueScale = 80

    /**
     * Fallback pixels per square-root AU in the visible distance mode; the desk computes a size that fits each primary
     * window and sends it as `visibleScale`.
     * @member {Number} visibleScale=60
     * @static
     */
    static visibleScale = 60

    static config = {
        /**
         * @member {String} className='Neo.examples.worker.solarSystem.SolarGeometry'
         * @protected
         */
        className: 'Neo.examples.worker.solarSystem.SolarGeometry'
    }

    /**
     * @summary The display radius of a body in CSS pixels.
     * @param {String} id Body id, or `sun`
     * @returns {Number} Radius in CSS pixels
     * @static
     */
    static radiusOf(id) {
        return this.radii[id] ?? 5
    }

    /**
     * @summary The visible-distance scale that puts Neptune's orbit inside a window of the given size.
     * @param {{height: Number, width: Number}} size Window canvas size in CSS pixels
     * @returns {Number} Pixels per square-root AU, clamped to keep inner planets apart and the outer planet visible
     * @static
     */
    static visibleScaleFor({height, width}) {
        let reach = Math.min(width, height) / 2 - 36;

        return Math.max(18, Math.min(76, reach / Math.sqrt(30.07)))
    }

    /**
     * @summary The distance from the Sun in desk pixels for an orbital radius, under the chosen scale mode.
     * @param {Number} distanceAu Distance from the Sun in AU
     * @param {String} scaleMode `'true'` for linear distances or `'visible'` for sqrt-compressed distances
     * @param {Number} [visibleScale=this.visibleScale] Pixels per square-root AU in visible mode
     * @returns {Number} Pixels from the Sun
     * @static
     */
    static distancePixels(distanceAu, scaleMode, visibleScale=this.visibleScale) {
        return scaleMode === 'true'
            ? distanceAu * this.trueScale
            : visibleScale * Math.sqrt(Math.max(0, distanceAu))
    }

    /**
     * @summary The desk position of a heliocentric ecliptic vector, seen from above the ecliptic plane.
     * @param {Number[]} position `[x, y, z]` in AU
     * @param {Object}   layout
     * @param {String}   layout.scaleMode `'true'` or `'visible'`
     * @param {{x: Number, y: Number}} layout.sun Desk position of the Sun in CSS pixels
     * @param {Number}   [layout.visibleScale=this.visibleScale] Pixels per square-root AU in visible mode
     * @returns {{x: Number, y: Number}} Desk position in CSS pixels
     * @static
     */
    static screenPoint(position, {scaleMode, sun, visibleScale=this.visibleScale}) {
        let radius   = Math.hypot(position[0], position[1], position[2]) || 1,
            distance = this.distancePixels(radius, scaleMode, visibleScale);

        return {
            x: sun.x + (position[0] / radius) * distance,
            y: sun.y - (position[1] / radius) * distance
        }
    }

    /**
     * @summary A planet's whole orbit as desk positions, under the chosen scale mode.
     * @param {Object} body      A planet row from `Orbit.bodies`
     * @param {Number} jd        Julian Day the elements are taken at
     * @param {Object} layout
     * @param {String} layout.scaleMode `'true'` or `'visible'`
     * @param {{x: Number, y: Number}} layout.sun Desk position of the Sun
     * @param {Number} [layout.visibleScale=this.visibleScale] Pixels per square-root AU in visible mode
     * @returns {Array<{x: Number, y: Number}>} Desk points around the ellipse, closed at the end
     * @static
     */
    static orbitPoints(body, jd, {scaleMode, sun, visibleScale=this.visibleScale}) {
        return Orbit.orbitPath(body, jd).map(position => this.screenPoint(position, {scaleMode, sun, visibleScale}))
    }

    /**
     * @summary The desk positions of the Sun and every planet at a Julian Day.
     * @param {Object[]} bodies Planet rows from `Orbit.bodies` or the Store's records
     * @param {Number}   jd     Julian Day
     * @param {Object}   layout
     * @param {String}   layout.scaleMode `'true'` or `'visible'`
     * @param {{x: Number, y: Number}} layout.sun Desk position of the Sun
     * @param {Number}   [layout.visibleScale=this.visibleScale] Pixels per square-root AU in visible mode
     * @returns {Object[]} `{id, name, radius, x, y}` per planet, Sun first as `{id: 'sun', ...}`
     * @static
     */
    static positions(bodies, jd, {scaleMode, sun, visibleScale=this.visibleScale}) {
        let list = [{id: 'sun', name: 'Sun', radius: this.radiusOf('sun'), x: sun.x, y: sun.y}];

        bodies.forEach(body => {
            let point = this.screenPoint(Orbit.position(body, jd), {scaleMode, sun, visibleScale});

            list.push({
                id    : body.id,
                name  : body.name,
                radius: this.radiusOf(body.id),
                x     : point.x,
                y     : point.y
            })
        });

        return list
    }

    /**
     * @summary The four Galilean moons of Jupiter as circles around Jupiter's desk position.
     * @param {Number}   jd     Julian Day
     * @param {{x: Number, y: Number}} center Jupiter's desk position
     * @returns {Object[]} `{id, name, orbitRadius, radius, x, y}` per moon
     * @static
     */
    static moons(jd, {x, y}) {
        return Orbit.moons.map(moon => {
            let angle = moon.phase + fullTurn * ((jd - 2451545) / moon.period);

            return {
                id         : moon.id,
                name       : moon.name,
                orbitRadius: moon.radius,
                radius     : 2.5,
                x          : x + Math.cos(angle) * moon.radius,
                y          : y + Math.sin(angle) * moon.radius
            }
        })
    }

    /**
     * @summary The axis-aligned rectangle a body's circle covers on the desk.
     * @param {{x: Number, y: Number}} center Body centre in desk CSS pixels
     * @param {Number} radius Body radius in CSS pixels
     * @returns {{height: Number, width: Number, x: Number, y: Number}}
     * @static
     */
    static bodyRect(center, radius) {
        return {
            height: radius * 2,
            width : radius * 2,
            x     : center.x - radius,
            y     : center.y - radius
        }
    }

    /**
     * @summary Grows a rectangle by a padding on every side.
     * @param {{height: Number, width: Number, x: Number, y: Number}} rect Rectangle in desk CSS pixels
     * @param {Number} pad Padding in CSS pixels
     * @returns {{height: Number, width: Number, x: Number, y: Number}}
     * @static
     */
    static expandedRect(rect, pad) {
        return {
            height: rect.height + pad * 2,
            width : rect.width  + pad * 2,
            x     : rect.x - pad,
            y     : rect.y - pad
        }
    }

    /**
     * @summary Whether two axis-aligned rectangles overlap.
     * @param {{height: Number, width: Number, x: Number, y: Number}} a First rectangle
     * @param {{height: Number, width: Number, x: Number, y: Number}} b Second rectangle
     * @returns {Boolean}
     * @static
     */
    static intersects(a, b) {
        return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
    }

    /**
     * @summary The positioned bodies whose circle touches a window's viewport, padded so labels near an edge draw.
     * @param {Object[]} positions Result of {@link #positions}
     * @param {{height: Number, width: Number, x: Number, y: Number}} viewRect Window viewport in desk CSS pixels
     * @param {Number}   [pad=40] Extra margin in CSS pixels for body radius and labels
     * @returns {Object[]} Each intersecting body once, in the input order
     * @static
     */
    static positionsInView(positions, viewRect, pad=40) {
        let layer = this.expandedRect(viewRect, pad);

        return positions.filter(body => this.intersects(layer, this.bodyRect(body, body.radius)))
    }

    /**
     * @summary The windows whose canvas rectangle intersects a body's circle on the desk.
     *
     * Each window is clipped to its own viewport, so a body crossing the border between two adjacent windows is
     * drawn as its visible half in both; a body wholly inside one window is listed once; overlapping windows both
     * show the same desk point. No window is ever returned twice for one body.
     * @param {{height: Number, width: Number, x: Number, y: Number}} rect Body rectangle in desk CSS pixels
     * @param {Object[]} views Window viewports, each with `canvasId`, `viewRect` and `windowId`
     * @returns {Object[]} The matching view entries, in view order, each at most once
     * @static
     */
    static windowsForBody(rect, views) {
        let seen    = new Set(),
            matches = [],
            right   = rect.x + rect.width,
            bottom  = rect.y + rect.height;

        views.forEach(view => {
            let r = view.viewRect;

            if (r && !seen.has(view.canvasId) && rect.x < r.x + r.width && right > r.x && rect.y < r.y + r.height && bottom > r.y) {
                seen.add(view.canvasId);
                matches.push(view)
            }
        });

        return matches
    }

    /**
     * @summary The planet under a desk position, if any, or the Sun.
     * @param {Object}   options
     * @param {Number}   options.x            Desk x in CSS pixels
     * @param {Number}   options.y            Desk y in CSS pixels
     * @param {Object[]} options.positions    Result of {@link #positions}
     * @param {Number}   [options.slack=10]   Extra hit radius in CSS pixels
     * @returns {String|null} The body id, or `null` when the click hit empty space
     * @static
     */
    static pick({positions, slack = 10, x, y}) {
        let best         = null,
            bestDistance = Infinity;

        positions.forEach(body => {
            let distance = Math.hypot(body.x - x, body.y - y),
                reach    = Math.max(body.radius + slack, 14);

            if (distance <= reach && distance < bestDistance) {
                bestDistance = distance;
                best         = body.id
            }
        });

        return best
    }
}

export default Neo.setupClass(SolarGeometry);
