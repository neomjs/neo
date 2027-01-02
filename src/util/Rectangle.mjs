const
    emptyArray   = Object.freeze([]),
    oppositeEdge = {
        t: 'b',
        r: 'l',
        b: 't',
        l: 'r'
    },
    edgeZone      = {
        t: 0,
        r: 1,
        b: 2,
        l: 3
    },
    zoneNames     = ['top', 'right', 'bottom', 'left'],
    zoneEdges     = ['t', 'r', 'b', 'l'],
    zoneDimension = ['width', 'height'],
    zoneCoord     = [0, 1, 0, 1],
    zeroMargins   = [0, 0, 0, 0],
    edgeAlignRE   = /^([trblc])(\d*)(%|px)?-([trblc])(\d*)(%|px)?$/;

/**
 * @summary A `DOMRect` with tests for overlap and containment, and with copies fitted into bounds or aligned to a
 * target.
 *
 * {@link Neo.component.Base#getDomRect} returns it in the App worker, and {@link Neo.main.DomAccess} calls
 * {@link #alignTo} on it to align elements. It extends `DOMRect`, not {@link Neo.core.Base}, so create one with `new`.
 * @class Neo.util.Rectangle
 * @extends DOMRect
 */
class Rectangle extends DOMRect {
    static config = {
        /**
         * @member {String} className='Neo.util.Rectangle'
         * @protected
         */
        className: 'Neo.util.Rectangle'
    }

    /**
     * @member {Number|null} minHeight=null
     */
    minHeight = null
    /**
     * @member {Number|null} minWidth=null
     */
    minWidth = null

    /**
     * @summary Finds the point on the resolved side nearest the visible target's center. A shifted box may share
     * only part of that span with its target. An overlapping box, or one wholly to the side, has no pointing edge.
     * @param {Neo.util.Rectangle} target Visible target in viewport coordinates
     * @param {Neo.util.Rectangle} box Final positioned subject
     * @returns {{offset: Number, gap: Number, vertical: Boolean}|null} Offset relative to the subject's border box
     */
    static anchorBetween(target, box) {
        const {position} = box,
              vertical   = position === 'top' || position === 'bottom',
              start      = vertical ? 'left' : 'top',
              end        = vertical ? 'right' : 'bottom',
              low        = Math.max(box[start], target[start]),
              high       = Math.min(box[end], target[end]),
              gap        = {
                  top   : target.top - box.bottom,
                  right : box.left - target.right,
                  bottom: box.top - target.bottom,
                  left  : target.left - box.right
              }[position];

        if (gap > 0 && high > low) {
            const center = (target[start] + target[end]) / 2;
            return {offset: Math.min(high, Math.max(low, center)) - box[start], gap, vertical}
        }

        return null
    }

    /**
     * Reconstitutes an edge-alignment rule string with both edges flipped to their opposite sides.
     * @param {Object} edges Parsed alignment descriptor from {@link .parseEdgeAlign}
     * @returns {String}
     * @protected
     * @static
     */
    static createReversedEdgeAlign(edges) {
        let ourEdge   = oppositeEdge[edges.ourEdge],
            theirEdge = oppositeEdge[edges.theirEdge];

        return `${ourEdge}${edges.ourEdgeOffset}${edges.ourEdgeUnit}-${theirEdge}${edges.theirEdgeOffset}${edges.theirEdgeUnit}`
    }

    /**
     * Checks if rect1 does not have an intersection with rect2
     * !includes() is true for intersections as well
     * @param {Object} rect1
     * @param {Object} rect2
     * @returns {Boolean}
     */
    static excludes(rect1, rect2) {
        return rect1.bottom < rect2.top     // rect2 is below rect1
            || rect1.left   > rect2.right   // rect2 is left of rect1
            || rect1.right  < rect2.left    // rect2 is right of rect1
            || rect1.top    > rect2.bottom; // rect2 is above rect1
    }

    /**
     * @summary Applies the documented final offset while preserving alignment metadata.
     *
     * `moveBy()` is intentionally immutable and its clone carries geometric minima only. Alignment
     * consumers also need the resolved zone/position, so the finishing step transfers those two
     * semantic fields onto the moved clone. Every successful `alignTo()` return passes through this
     * helper; otherwise constrained and overlap returns silently skip the same public option.
     * @param {Neo.util.Rectangle} result Positioned rectangle before final offset
     * @param {Number[]|undefined} offset Optional `[x, y]` vector applied after alignment/constraint
     * @returns {Neo.util.Rectangle}
     * @protected
     * @static
     */
    static finishAlignResult(result, offset) {
        if (!offset) {
            return result
        }

        let {position, zone} = result,
            moved            = result.moveBy(offset);

        moved.position = position;
        moved.zone     = zone;

        return moved
    }

    /**
     * Resolves a DOMRect, HTMLElement, or DOM element id into a {@link Neo.util.Rectangle}.
     * @param {DOMRect|HTMLElement|Neo.util.Rectangle|String|null|undefined} el Target rect, element, or id
     * @returns {Neo.util.Rectangle|null|undefined}
     * @protected
     * @static
     */
    static getElRect(el) {
        let r = el instanceof DOMRect ? el : (el?.nodeType === 1 ? el : typeof el === 'string' ? document.getElementById(el) : null)?.getBoundingClientRect();

        // Convert DOMRect into Rectangle
        return r && new Rectangle(r.x, r.y, r.width, r.height)
    }

    /**
     * Parses an edge-alignment spec string (e.g. `'t50-b50'`) into edge, offset, unit, and zone metadata.
     * @param {String} edgeAlign Edge alignment specification string
     * @returns {Object}
     * @protected
     * @static
     */
    static parseEdgeAlign(edgeAlign) {
        let edgeParts     = edgeAlignRE.exec(edgeAlign),
            ourEdgeZone   = edgeZone[edgeParts[1]],
            theirEdgeZone = edgeZone[edgeParts[4]];

        return {
            ourEdge        : edgeParts[1],
            ourEdgeOffset  : parseInt(edgeParts[2] || 50),
            ourEdgeUnit    : edgeParts[3] || '%',
            ourEdgeZone,
            theirEdge      : edgeParts[4],
            theirEdgeOffset: parseInt(edgeParts[5] || 50),
            theirEdgeUnit  : edgeParts[6] || '%',
            theirEdgeZone,

            // Aligned to an edge, *outside* of the target.
            // A normal align as a combo dropdown might request
            edgeAligned: (ourEdgeZone & 1) === (theirEdgeZone & 1) && ourEdgeZone !== theirEdgeZone
        }
    }

    /**
     * Converts shorthand edge values into the canonical `[top, right, bottom, left]` 4-element form.
     * @param {Number|Number[]} [e=0] Single value or 1–4 element CSS-style edge array
     * @returns {Number[]}
     * @protected
     * @static
     */
    static parseEdgeValue(e = 0) {
        if (!Array.isArray(e)) {
            e = [e]
        }

        switch (e.length) {
            case 1:
                e.length = 4;
                return e.fill(e[0], 1, 4);
            case 2: // top&bottom, left&right
                return [e[0], e[1], e[0], e[1]];
            case 3: // top, left&right, bottom
                return [e[0], e[1], e[2], e[1]]
        }

        return e
    }

    /**
     * @summary The gap between a target and a subject aligned beside it, relative to the subject's box: on the side
     * that faces the target, as deep as the gap, and across both boxes along that side. A pointer on its way from the
     * target to the subject crosses it; one beside the subject anywhere else does not.
     * @param {{height: Number, width: Number, x: Number, y: Number}} target
     * @param {{height: Number, width: Number, x: Number, y: Number}} subject
     * @returns {{height: Number, left: Number, top: Number, width: Number}|null} Null when the boxes touch or overlap
     */
    static gapBetween(target, subject) {
        let targetBottom  = target.y  + target.height,
            targetRight   = target.x  + target.width,
            subjectBottom = subject.y + subject.height,
            subjectRight  = subject.x + subject.width,
            // Across both boxes, for a gap above or below the subject, and beside it
            across        = {left: Math.min(target.x, subject.x) - subject.x, width: Math.max(targetRight, subjectRight) - Math.min(target.x, subject.x)},
            along         = {top : Math.min(target.y, subject.y) - subject.y, height: Math.max(targetBottom, subjectBottom) - Math.min(target.y, subject.y)};

        if (subject.y > targetBottom) {
            return {...across, height: subject.y - targetBottom, top: targetBottom - subject.y}
        }

        if (subjectBottom < target.y) {
            return {...across, height: target.y - subjectBottom, top: subject.height}
        }

        if (subject.x > targetRight) {
            return {...along, left: targetRight - subject.x, width: subject.x - targetRight}
        }

        if (subjectRight < target.x) {
            return {...along, left: subject.width, width: target.x - subjectRight}
        }

        return null
    }

    /**
     * Returns the overlapping area of rect1 & rect2 as a new Rectangle
     * @param {DOMRect|Neo.util.Rectangle} rect1
     * @param {DOMRect|Neo.util.Rectangle} rect2
     * @returns {Neo.util.Rectangle|null} The intersecting rect
     */
    static getIntersection(rect1, rect2) {
        let x      = Math.max(rect1.x,      rect2.x),
            y      = Math.max(rect1.y,      rect2.y),
            right  = Math.min(rect1.right,  rect2.right),
            bottom = Math.min(rect1.bottom, rect2.bottom),
            width  = Math.max(0, right  - x),
            height = Math.max(0, bottom - y);

        if (height < 1 || width < 1) {
            return null
        }

        return new Rectangle(x, y, width, height)
    }

    /**
     * Checks if rect2 is fully contained inside rect1
     * @param {Object} rect1
     * @param {Object} rect2
     * @returns {Boolean}
     */
    static includes(rect1, rect2) {
        return rect1.bottom >= rect2.bottom
            && rect1.left   <= rect2.left
            && rect1.right  >= rect2.right
            && rect1.top    <= rect2.top;
    }

    /**
     * Checks if rect2 is not contained inside rect1.
     * This could be an intersection or being fully excluded.
     * @param {Object} rect1
     * @param {Object} rect2
     * @param {String} side bottom, left, right or top
     * @returns {Boolean}
     */
    static leavesSide(rect1, rect2, side) {
        if (Rectangle.includes(rect1, rect2)) {
            return false;
        }

        if (side === 'bottom') {
            return rect1.bottom < rect2.bottom;
        }

        if (side === 'left') {
            return rect1.left > rect2.left;
        }

        if (side === 'right') {
            return rect1.right < rect2.right;
        }

        if (side === 'top') {
            return rect1.top > rect2.top;
        }
    }

    /**
     * @summary Adjusts a DOMRect object to a new position.
     * @param {DOMRect|Neo.util.Rectangle|Object} rect A DOMRect instance, a
     * Neo.util.Rectangle or a plain rect object with x, y, width and height
     * @param {Number|null} [x=null] Pass null to leave the x axis unchanged
     * @param {Number|null} [y=null] Pass null to leave the y axis unchanged
     * @returns {Neo.util.Rectangle} movedRect A new rect with finite x, y, width,
     * height, top, right, bottom and left values; the source rect is not mutated
     */
    static moveBy(rect, x=null, y=null) {
        // The geometry of a DOMRect lives in prototype getters, not own
        // properties, so an object spread drops every coordinate (=> NaN
        // downstream). Read the fields via property access instead and shift
        // the origin only: left, right, top and bottom derive from x, y,
        // width and height.
        const movedRect = Rectangle.clone(rect);

        if (Neo.isNumber(x)) {
            movedRect.x += x;
        }

        if (Neo.isNumber(y)) {
            movedRect.y += y;
        }

        return movedRect;
    }

    /**
     * @summary Adjusts a DOMRect object to a new position.
     * @param {DOMRect|Neo.util.Rectangle|Object} rect A DOMRect instance, a
     * Neo.util.Rectangle or a plain rect object with x, y, width and height
     * @param {Number|null} [x=null] Pass null to leave the x axis unchanged
     * @param {Number|null} [y=null] Pass null to leave the y axis unchanged
     * @returns {Neo.util.Rectangle} movedRect A new rect with finite x, y, width,
     * height, top, right, bottom and left values; the source rect is not mutated
     */
    static moveTo(rect, x=null, y=null) {
        // Same spread pitfall as #moveBy: clone via property access and move
        // the origin; right and bottom re-derive from the preserved width/height.
        const movedRect = Rectangle.clone(rect);

        if (Neo.isNumber(x)) {
            movedRect.x = x;
        }

        if (Neo.isNumber(y)) {
            movedRect.y = y;
        }

        return movedRect;
    }

    set bottom(b) {
        this.height += b - this.bottom;
    }
    get bottom() {
        return super.bottom;
    }

    set right(r) {
        this.width += r - this.right;
    }
    get right() {
        return super.right;
    }

    // Change the x without moving the Rectangle. The left side moves and the right side doesn't
    changeX(x) {
        const widthDelta = this.x - x;

        this.x = x;
        this.width += widthDelta;
    }

    // Change the y without moving the Rectangle. The top side moves and the bottom side doesn't
    changeY(y) {
        const heightDelta = this.y - y;

        this.y = y;
        this.height += heightDelta;
    }

    clone() {
        return Rectangle.clone(this);
    }

    static clone(r) {
        const result = new Rectangle(r.x, r.y, r.width, r.height);

        result.minWidth = r.minWidth;
        result.minHeight = r.minHeight;

        return result;
    }

    /**
     * Returns the area this Rectangle shares with the other one.
     *
     * A zero-size `other` has no area to share, so it returns `false`, the same as a disjoint one.
     * Rectangles that only touch along an edge do not overlap either.
     * To test whether a point lies inside this Rectangle, use {@link #containsPoint}.
     * @param {DOMRect|Neo.util.Rectangle|Object} other An object with x, y, width and height
     * @returns {Neo.util.Rectangle|Boolean} The overlapping area as a new Rectangle, or `false` if there is none
     */
    intersects(other) {
        const me = this;

        if (!(other.width > 0 && other.height > 0)) {
            return false;
        }

        const
            left   = Math.max(me.x, other.x),
            top    = Math.max(me.y, other.y),
            right  = Math.min(me.x + me.width, other.x + other.width),
            bottom = Math.min(me.y + me.height, other.y + other.height);

        if (left >= right || top >= bottom) {
            return false;
        }

        return new Rectangle(left, top, right - left, bottom - top);
    }

    /**
     * Returns `true` if the point lies inside this Rectangle.
     * Points on the edges count as inside.
     * @param {Number} x
     * @param {Number} y
     * @returns {Boolean}
     */
    containsPoint(x, y) {
        const me = this;

        return x >= me.x && x <= me.right && y >= me.y && y <= me.bottom;
    }

    /**
     * @summary Measures how far the farthest corner lies from a point: the radius of the circle around that point which
     * just covers this Rectangle. The point may lie outside.
     * @param {Number} x
     * @param {Number} y
     * @returns {Number}
     */
    getReach(x, y) {
        let me = this;

        return Math.hypot(
            Math.max(Math.abs(x - me.x), Math.abs(x - me.right)),
            Math.max(Math.abs(y - me.y), Math.abs(y - me.bottom))
        )
    }

    /**
     * Returns a clone of this Rectangle expanded according to the edges array.
     * @param {Number[]} edges
     * @returns {Rectangle}
     */
    expand(edges) {
        edges = Rectangle.parseEdgeValue(edges);

        return new this.constructor(this.x - edges[3], this.y - edges[0], this.width + edges[1] + edges[3], this.height + edges[0] + edges[2]);
    }

    moveBy(x = 0, y = 0) {
        const result = this.clone();

        if (Array.isArray(x)) {
            y = x[1];
            x = x[0];
        }
        result.x += x;
        result.y += y;
        return result;
    }

    /**
     * Returns `true` if this Rectangle completely contains the other Rectangle
     * @param {Rectangle} other
     */
    contains(other) {
        return Rectangle.includes(this, other)
    }

    /**
     * @summary Fits the current size into bounds. When a minimum exceeds the bounds, the leading
     * edge remains reachable on that axis.
     * @param {Rectangle} bounds
     * @param {Number|null} [minWidth=0]
     * @param {Number|null} [minHeight=0]
     * @returns {Rectangle}
     */
    #fitToBounds(bounds, minWidth=0, minHeight=0) {
        const result = this.clone();

        result.width  = Math.max(minWidth,  Math.min(this.width,  bounds.width));
        result.height = Math.max(minHeight, Math.min(this.height, bounds.height));
        result.x      = Math.max(bounds.x, Math.min(this.x, bounds.right  - result.width));
        result.y      = Math.max(bounds.y, Math.min(this.y, bounds.bottom - result.height));

        return result
    }

    /**
     * Returns a copy of this Rectangle constrained to fit within the passed Rectangle
     * @param {Rectangle} constrainTo
     * @returns {Rectangle|Boolean} A new constrained Rectangle, or false if it could not be constrained.
     */
    constrainTo(constrainTo) {
        const
            me        = this,
            minWidth  = me.minWidth  || me.width,
            minHeight = me.minHeight || me.height;

        // Not possible, even when shrunk to minima
        if (minHeight > constrainTo.height || minWidth > constrainTo.width) {
            return false;
        }

        return me.#fitToBounds(constrainTo)
    }

    /**
     * @summary Returns a copy of this Rectangle inside the bounds: moved by the smallest distance, and shrunk only on
     * an axis it cannot fit on, never below its `minWidth` and `minHeight`. A minimum larger than the bounds keeps the
     * leading edge inside, as {@link #alignTo} does when no side fits. A Rectangle inside the bounds comes back as it is.
     * @param {DOMRect|Neo.util.Rectangle} bounds
     * @returns {Neo.util.Rectangle}
     */
    fitTo(bounds) {
        return this.#fitToBounds(bounds, this.minWidth, this.minHeight)
    }

    /**
     * @summary Returns an immutable Rectangle aligned to a target, optionally constrained and offset.
     * If no side fits at the usual size, use the side with the largest usable area and shrink to
     * its bounds. If the declared minima rule out every side, keep the leading edges reachable
     * in the overall constraint. The final offset applies after placement.
     * @param {Object} align
     * @param {Boolean|String} [align.axisLock]
     * @param {DOMRect|HTMLElement|Rectangle|String} [align.constrainTo]
     * @param {String} align.edgeAlign
     * @param {Boolean} [align.matchSize]
     * @param {Number[]} [align.offset] Final `[x, y]` vector applied after alignment/constraint.
     * @param {DOMRect|HTMLElement|Rectangle|String} align.target
     * @param {Number|Number[]} [align.targetMargin]
     * @returns {Rectangle}
     */
    alignTo(align) {
        const
            me             = this,
            {
                constrainTo,    // Element or Rectangle result must fit into
                target,         // Element or Rectangle to align to
                edgeAlign,      // t50-b50 type string
                axisLock,       // true for flip, 'flexible' for flip, then try the other edges
                offset,         // Final [x, y] vector to move the result by.
                matchSize
            }              = align,
            targetMargin   = align.targetMargin ? Rectangle.parseEdgeValue(align.targetMargin) : zeroMargins,
            targetRect     = Rectangle.getElRect(target),
            constrainRect  = Rectangle.getElRect(constrainTo),
            edges          = Rectangle.parseEdgeAlign(edgeAlign),
            matchDimension = zoneDimension[edges.theirEdgeZone & 1];

        let result = me.clone();

        if (matchSize) {
            result[matchDimension] = targetRect[matchDimension];
        }

        // Must do the calculations after the aligned side has been matched in size if requested.
        const
            myPoint     = result.getAnchorPoint(edges.ourEdgeZone, edges.ourEdgeOffset, edges.ourEdgeUnit),
            targetPoint = targetRect.getAnchorPoint(edges.theirEdgeZone, edges.theirEdgeOffset, edges.theirEdgeUnit, targetMargin),
            vector      = [targetPoint[0] - myPoint[0], targetPoint[1] - myPoint[1]];

        result = result.moveBy(vector);

        // A useful property in the resulting rectangle which specifies which zone of the target
        // It is being places in, T,R,B or L - 0, 1, 2, 3
        // Some code may want to treat DOM elements differently depending on the zone
        result.zone = edges.theirEdgeZone;
        result.position = zoneNames[result.zone];

        // Now we create the four Rectangles around the target, into which we may be constrained
        // Zones T,R,B,L 0 9, 1, 2, 3:
        // +-----------------------------------------------------------------------------------+
        // | +-------------------------+------------------------+----------------------------+ |
        // | |          ^              |                        |             ^              | |
        // | |          |              |                        |             |              | |
        // | |  <-------+--------------+---------Zone 0---------+-------------+---------->   | |
        // | |          |              |                        |             |              | |
        // | |          |              |                        |             |              | |
        // | +----------+--------------+------------------------+-------------+--------------+ |
        // | |          |              | +--------------------+ |             |              | |
        // | |          |              | |                    | |             |              | |
        // | |          |              | |                    | |             |              | |
        // | |       Zone 3            | |                    | |          Zone 1            | |
        // | |          |              | |                    | |             |              | |
        // | |          |              | |                    | |             |              | |
        // | |          |              | +--------------------+ |             |              | |
        // | ++---------+--------------+------------------------+-------------+--------------+ |
        // | |          |              |                        |             |              | |
        // | |          |              |                        |             |              | |
        // | |          |              |                        |             |              | |
        // | |  <-------+--------------+--------Zone 2----------+-------------+------------> | |
        // | |          |              |                        |             |              | |
        // | |          v              |                        |             v              | |
        // | ++------------------------+------------------------+----------------------------+ |
        // +-----------------------------------------------------------------------------------+
        if (constrainRect && !constrainRect.contains(result)) {
            // They asked to overlap the target, for example t0-t0
            // In these cases, we just return the result
            if (targetRect.intersects(result)) {
                return Rectangle.finishAlignResult(result, offset);
            }

            // This is the zone we try to fit into first, the one that was asked for
            let zone = edges.theirEdgeZone;

            // We create an array of four rectangles into which we try to fit with appropriate align specs.
            // We must start with the requested zone, whatever that is.
            const zonesToTry = [{
                zone,
                edgeAlign
            }];

            if (axisLock) {
                // Flip to the opposite side for the second try.
                // The alignment string has to be reversed
                // so r20-l30 has to become l20-r30.
                // The other two zones revert to centered so are easier
                zonesToTry[1] = {
                    zone     : zone = (zone + 2) % 4,
                    edgeAlign: Rectangle.createReversedEdgeAlign(edges)
                }

                // Fall back to the other two zones.
                zonesToTry.push({
                    zone     : zone = (edges.theirEdgeZone + 1) % 4,
                    edgeAlign: `${oppositeEdge[zoneEdges[zone]]}-${zoneEdges[zone]}`
                });
                zonesToTry.push({
                    zone     : zone = (edges.theirEdgeZone + 3) % 4,
                    edgeAlign: `${oppositeEdge[zoneEdges[zone]]}-${zoneEdges[zone]}`
                });
            }
            else {
                // go through the other zones in order
                for (let i = 1; i < 4; i++) {
                    zonesToTry.push({
                        zone     : zone = (zone + 1) % 4,
                        edgeAlign: `${oppositeEdge[zoneEdges[zone]]}-${zoneEdges[zone]}`
                    });
                }
            }

            // Calculate the constraint Rectangle for each zone
            for (let i = 0; i < zonesToTry.length; i++) {
                // We clone the outer constraining rectangle
                // and move it into position
                const c = constrainRect.clone();

                switch (zonesToTry[i].zone) {
                    case 0:
                        // The zone i2 above the target - zone 0/T
                        c.bottom = targetRect.y - targetMargin[0];
                        break;
                    case 1:
                        // The zone is to the right of the target - zone 1/R
                        c.changeX(targetRect.right + targetMargin[1]);
                        break;
                    case 2:
                        // The zone is below the target - zone 2/B
                        c.changeY(targetRect.bottom + targetMargin[2]);
                        break;
                    case 3:
                        // The zone is to the left of the target - zone 3/L
                        c.right = targetRect.x - targetMargin[3];
                        break;
                }
                zonesToTry[i].constrainRect = c;
            }

            // Preserve the first ordinary fit. When every side needs a smaller rectangle, keep the
            // one that shows the most content. Equal areas retain the existing side preference.
            const requested = result;
            let   bestFit   = null, bestArea = 0;

            for (let i = 0; i < zonesToTry.length; i++) {
                const
                    {
                        zone,
                        edgeAlign,
                        constrainRect
                    }    = zonesToTry[i],
                    edge = zoneEdges[zone];

                if (matchSize) {
                    // If we are aligning to the requested edge, or it's opposite edge then
                    // match that edge size, else revert it to our own size
                    result[matchDimension] = edge === edges.theirEdge || edge == oppositeEdge[edges.theirEdge] ? targetRect[matchDimension] : me[matchDimension];
                }

                // Do a simple align to the current edge
                result = result.alignTo({
                    target : targetRect,
                    edgeAlign,
                    targetMargin
                });

                let solution = result.constrainTo(constrainRect);

                // As soon as we find a zone into which the result is willing to be constrained. return it
                if (solution) {
                    solution.zone = zone;
                    solution.position = zoneNames[zone];
                    return Rectangle.finishAlignResult(solution, offset);
                }

                const fitted = result.#fitToBounds(constrainRect, result.minWidth, result.minHeight),
                      area   = fitted.width * fitted.height;

                if (area > bestArea && constrainRect.contains(fitted)) {
                    bestArea         = area;
                    bestFit          = fitted;
                    bestFit.zone     = zone;
                    bestFit.position = zoneNames[zone]
                }
            }

            if (bestFit) {
                return Rectangle.finishAlignResult(bestFit, offset)
            }
            // No side can accommodate the explicit minima. Keep the start of the subject accessible.
            result          = requested.#fitToBounds(constrainRect, requested.minWidth, requested.minHeight);
            result.zone     = requested.zone;
            result.position = requested.position
        }

        return Rectangle.finishAlignResult(result, offset);
    }

    getAnchorPoint(edgeZone, edgeOffset, edgeUnit, margin = emptyArray) {
        const me = this;

        let result;

        // Edge zones go top, right, bottom, left
        // Each one calculates the start point of that edge then moves along it by
        // the edgeOffset, then moves *away* from it by the margin for that edge if there's a margin.
        switch (edgeZone) {
            case 0:
                result = [me.x, me.y - (margin[0] || 0), me.width, 0];
                break;
            case 1:
                result = [me.x + me.width + (margin[1] || 0), me.y, me.height, 1];
                break;
            case 2:
                result = [me.x, me.y + me.height + (margin[2] || 0), me.width, 0];
                break;
            case 3:
                result = [me.x - (margin[3] || 0), me.y, me.height, 1];
        }
        result[result[3]] += edgeUnit === '%' ? result[2] / 100 * edgeOffset : edgeOffset;
        result.length = 2;
        return result;
    }

    equals(other) {
        return other instanceof DOMRect &&
            other.x === this.x &&
            other.y === this.y &&
            other.height === this.height &&
            other.width === this.width;
    }

    // For debugging purposes only
    show(color = 'red') {
        const div = document.createElement('div');

        div.style = `
            position:absolute;
            transform:translate3d(${this.x}px, ${this.y}px, 0);
            height:${this.height}px;
            width:${this.width}px;
            background-color:${color}
        `;
        document.body.appendChild(div);
        setTimeout(() => div.remove(), 30000);
        return div;
    }

    /**
     * When using JSON.stringify(this), we want to add minHeight & minWidth to the output.
     * @returns {Object}
     */
    toJSON() {
        const {bottom, height, left, minHeight, minWidth, right, top, width, x, y} = this;
        return {bottom, height, left, minHeight, minWidth, right, top, width, x, y}
    }
}

export default Neo.gatekeep(Rectangle, 'Neo.util.Rectangle');
