import Base from '../core/Base.mjs';

const focusableTags = {
    BODY    : 1,
    BUTTON  : 1,
    EMBED   : 1,
    IFRAME  : 1,
    INPUT   : 1,
    OBJECT  : 1,
    SELECT  : 1,
    TEXTAREA: 1
};

/**
 * @summary Static DOM helpers for main thread code: find elements, check focusability and build reveal animations.
 *
 * {@link Neo.main.DomAccess} and {@link Neo.main.addon.Navigator} use it.
 * @class Neo.main.DomUtils
 * @extends Neo.core.Base
 * @singleton
 */
class DomUtils extends Base {
    /**
     * The mask of an edge reveal per entering edge: the gradient's direction, the axis its box moves along, and the
     * box's position on that axis in the first and the last frame.
     * @member {Object} revealEdges
     * @protected
     * @static
     */
    static revealEdges = {
        bottom: {axis: 'y', direction: 'to top',    from: 0,   to: 100},
        left  : {axis: 'x', direction: 'to right',  from: 100, to: 0},
        right : {axis: 'x', direction: 'to left',   from: 0,   to: 100},
        top   : {axis: 'y', direction: 'to bottom', from: 100, to: 0}
    }

    static config = {
        /**
         * @member {String} className='Neo.main.DomUtils'
         * @protected
         */
        className: 'Neo.main.DomUtils'
    }

    /**
     * @summary Runs both snapshot layers of a `createRevealAnimation()` payload in this document's view transition.
     * @param {Object}      data
     * @param {Animation[]} data.effects   Takes each effect as it starts, so the caller can cancel them, also when one fails
     * @param {Object}      data.reveal    The payload
     * @param {Number}      [data.startAt] The `Date.now()` moment at which the reveal begins. By default it begins now
     */
    static animateReveal({effects, reveal, startAt}) {
        for (let layer of [reveal.oldLayer, reveal]) {
            effects.push(document.documentElement.animate(layer.keyframes, layer.options))
        }

        if (startAt) {
            // `startTime`, not `currentTime`: that one only counts from this window's next frame
            let startTime = performance.now() + startAt - Date.now();

            effects.forEach(effect => effect.startTime = startTime)
        }
    }

    /**
     * Analogous to the `HTMLElement` `closest` method. Searches starting at the passed element for
     * an element for which the passed `filterFn` returns `true`
     * @param {HTMLElement} el The element to start from.
     * @param {Function} filterFn A function which returns `true` when the desired element is reached.
     * @param {HTMLElement} [limit] The element to stop at. This is *not* considered for matching.
     * @returns {HTMLElement}
     */
    static closest(el, filterFn, limit = document.body) {
        while (el?.nodeType === Node.ELEMENT_NODE && el !== limit) {
            if (filterFn(el)) {
                return el
            }

            el = el.parentNode
        }
    }

    /**
     * @summary Builds edge-reveal effects: the new state enters from one edge behind a soft band and crosses the viewport.
     *
     * The new snapshot wears a mask of three stretches along the crossing: opaque, a feather, transparent. The mask's
     * box is as long as the viewport, the feather and the viewport again, so the first frame shows none of the new
     * state, the last frame all of it, and the whole duration is visible motion. The old snapshot stays opaque behind
     * it, as for the circle, so at every moment a place shows one state or the band between them, never a blend of
     * both across the screen. Every length is a percentage of the pseudo-element's own box, for the reason
     * `createRevealAnimation()` gives. A browser that ignores a mask on the pseudo-element shows the new state at once.
     * @param {Object} reveal
     * @param {Number} [reveal.duration=1200]
     * @param {String} [reveal.easing='ease-in-out']
     * @param {String} reveal.edge                   `bottom`, `left`, `right` or `top`: where the new state enters
     * @param {Number} [reveal.feather=0.3]          The band's length as a share of the viewport along the crossing
     * @returns {Object|null} A new-layer `Element.animate()` payload with an `oldLayer` companion, or null for an
     * unknown edge
     */
    static createEdgeRevealAnimation(reveal) {
        let edge = DomUtils.revealEdges[reveal?.edge];

        if (!edge) {
            return null
        }

        let feather  = Math.max(0, reveal.feather ?? 0.3),
            length   = 2 + feather,
            round    = value => Math.round(value * 1000) / 1000,
            layer    = {mixBlendMode: 'normal', opacity: 1},
            mask     = {
                ...layer,
                maskImage : `linear-gradient(${edge.direction}, #000 ${round(100 / length)}%, transparent ${round(100 * (1 + feather) / length)}%)`,
                maskRepeat: 'no-repeat',
                maskSize  : edge.axis === 'y' ? `100% ${round(length * 100)}%` : `${round(length * 100)}% 100%`
            },
            options  = {
                // Nullish defaults preserve an explicit zero-duration reduced-motion reveal.
                duration: reveal.duration ?? 1200,
                easing  : reveal.easing   ?? 'ease-in-out',
                fill    : 'both'
            },
            position = value => edge.axis === 'y' ? `0% ${value}%` : `${value}% 0%`;

        return {
            keyframes: [
                {...mask, maskPosition: position(edge.from)},
                {...mask, maskPosition: position(edge.to)}
            ],
            options: {
                ...options,
                pseudoElement: '::view-transition-new(root)'
            },
            oldLayer: {
                keyframes: [layer, layer],
                options  : {...options, pseudoElement: '::view-transition-old(root)'}
            }
        }
    }

    /**
     * @summary Builds reveal effects that own both snapshot layers' compositing: a circle that grows from a point,
     * or, for `reveal.edge`, a soft edge that crosses the viewport (`createEdgeRevealAnimation()`).
     *
     * The old snapshot stays opaque behind the growing new snapshot. Both effects override the
     * browser's cross-fade and additive blending, so consumers need no view-transition CSS.
     * Filled effects must be cancelled when the owning view transition settles, not when their
     * duration elapses: a zero-duration reveal still shares the browser's transition lifetime.
     *
     * The values are percentages on purpose. A view transition pseudo-element resolves a percentage
     * against its own box, while a pixel length depends on the coordinate space the browser resolves
     * lengths in — one browser resolved them in device pixels while the box stayed in CSS pixels,
     * halving both the origin and the radius on a HiDPI display. A percentage radius for `circle()`
     * resolves against `sqrt(width² + height²) / sqrt(2)`, which is what lets the end radius be
     * *derived* from the origin rather than guessed: the reveal ends exactly at its farthest corner.
     * An over-large fixed radius covers the box too, but only by finishing off-screen — the
     * predecessor here used a hardcoded 3000 and spent roughly half its duration outside the
     * viewport, which is invisible motion the easing curve still budgets time for.
     *
     * **Assumption, stated because it is not universal:** the incoming coordinates are viewport
     * relative, and the percentages are resolved against the pseudo-element's own box, so this is
     * exact only while that box is viewport-aligned. It is on desktop — measured identical to
     * `innerWidth`/`innerHeight` for `::view-transition`, `-group`, `-image-pair` and `-new`. It is
     * NOT guaranteed on mobile, where the snapshot containing block spans area the retractable
     * browser UI can occupy and its origin can sit above the layout viewport. Percentages remove the
     * unit hazard; they do not by themselves reconcile two different boxes. A caller that needs
     * exactness there has to map the snapshot box rather than pass `innerWidth`/`innerHeight`.
     * @param {Object} [reveal]
     * @param {Number} [reveal.duration=500]
     * @param {String} [reveal.easing='ease-in']
     * @param {String} [reveal.edge] An entering edge instead of an origin; it wins over `x` and `y`
     * @param {Number} [reveal.radius] The circle's radius at its end, in px of the viewport. By default it reaches the
     * viewport's farthest corner. Windows that draw parts of one circle need the same radius
     * @param {Number} [reveal.x] Viewport x coordinate to grow the new state from
     * @param {Number} [reveal.y] Viewport y coordinate to grow the new state from
     * @param {Number} [width=globalThis.innerWidth]
     * @param {Number} [height=globalThis.innerHeight]
     * @returns {Object|null} A new-layer `Element.animate()` payload with an `oldLayer` companion,
     * or null when there is no usable origin
     */
    static createRevealAnimation(reveal, width=globalThis.innerWidth, height=globalThis.innerHeight) {
        if (reveal?.edge) {
            return DomUtils.createEdgeRevealAnimation(reveal)
        }

        // `x` and `y` are compared to null, not tested for truthiness: 0 is a coordinate on the
        // viewport edge, not a missing one. A zero-sized viewport is a different miss — a hidden or
        // unrendered document reports 0 for every dimension, and dividing by it yields Infinity,
        // which is an accepted keyframe that renders nothing rather than a parse error.
        if (reveal?.x == null || reveal.y == null || !width || !height) {
            return null
        }

        // The circle has to reach whichever corner is farthest from the origin — no more, or the
        // tail of the animation plays outside the viewport where nothing can see it.
        const distance = reveal.radius ?? Math.max(
                  Math.hypot(reveal.x,         reveal.y),
                  Math.hypot(width - reveal.x, reveal.y),
                  Math.hypot(reveal.x,         height - reveal.y),
                  Math.hypot(width - reveal.x, height - reveal.y)
              ),
              options  = {
                  // Nullish defaults preserve an explicit zero-duration reduced-motion reveal.
                  duration: reveal.duration ?? 500,
                  easing  : reveal.easing   ?? 'ease-in',
                  fill    : 'both'
              },
              radius   = distance / (Math.hypot(width, height) / Math.SQRT2) * 100,
              x        = reveal.x / width  * 100,
              y        = reveal.y / height * 100;

        return {
            keyframes: [
                {clipPath: `circle(0% at ${x}% ${y}%)`, opacity: 1, mixBlendMode: 'normal'},
                {clipPath: `circle(${radius}% at ${x}% ${y}%)`, opacity: 1, mixBlendMode: 'normal'}
            ],
            options: {
                ...options,
                pseudoElement: '::view-transition-new(root)'
            },
            oldLayer: {
                keyframes: [
                    {opacity: 1, mixBlendMode: 'normal'},
                    {opacity: 1, mixBlendMode: 'normal'}
                ],
                options: {...options, pseudoElement: '::view-transition-old(root)'}
            }
        }
    }

    /**
     * @summary Returns true when `e` is connected, visible, enabled, non-inert, and focusable.
     * @param {HTMLElement} e
     * @param {HTMLElement} [root] Optional subtree boundary limiting which `[inert]` ancestors count.
     * @returns {Boolean}
     */
    static isFocusable(e, root) {
        // May be used as a scopeless callback, so use "DomUtils", not "this"
        if (!e?.isConnected || e.disabled || DomUtils.isInert(e, root) || e.matches?.(':disabled')) {
            return false
        }

        let {nodeName} = e,
            style      = getComputedStyle(e),
            tabIndex   = e.getAttribute('tabIndex');

        if (style.display === 'none' || style.getPropertyValue('visibility') === 'hidden' || (!e.offsetParent && (style.position !== 'fixed' || e.getClientRects?.().length === 0))) {
            return false
        }

        return focusableTags[nodeName] ||
            ((nodeName === 'A' || nodeName === 'LINK') && !!e.href) ||
            (tabIndex != null && tabIndex.trim() !== '' && !Number.isNaN(Number(tabIndex))) ||
            e.contentEditable === 'true'
    }

    /**
     * @summary Returns true when `e` is inert itself or sits inside an `[inert]` ancestor subtree.
     * @param {HTMLElement} e
     * @param {HTMLElement} [root] Optional subtree boundary limiting which `[inert]` ancestors count.
     * @returns {Boolean}
     */
    static isInert(e, root) {
        let host = e?.closest?.('[inert]') ?? (e?.inert ? e : null);

        return Boolean(host && (!root || root.contains(host)))
    }

    /**
     * @summary Returns true when `e` can receive keyboard focus via the sequential Tab order.
     * @param {HTMLElement} e
     * @param {HTMLElement} [root] Optional subtree boundary limiting which `[inert]` ancestors count.
     * @returns {Boolean}
     */
    static isTabbable(e, root) {
        let tabIndex = e?.getAttribute?.('tabIndex');

        // Negative tabIndex is focusable programmatically, but excluded from sequential Tab order.
        if (tabIndex != null && Number(tabIndex) < 0) {
            return false
        }

        return DomUtils.isFocusable(e, root)
    }

    /**
     * Analogous to the `HTMLElement` `querySelector` method. Searches the passed element
     * and all descendants for the first element for which the passed `filterFn` returns `true`.
     * @param {HTMLElement} el The element to start from.
     * @param {Function} filterFn A function which returns `true` when the desired element is reached.
     * @returns {HTMLElement} The first matching element
     */
    static query(el, filterFn) {
        return [el, ...el.querySelectorAll('*')].find(node => filterFn(node))
    }

    /**
     * Analogous to the `HTMLElement` `querySelectorAll` method. Searches the passed element
     * and all descendants for all elements for which the passed `filterFn` returns `true`.
     * @param {HTMLElement} el The element to start from.
     * @param {Function} filterFn A function which returns `true` when a desired element is reached.
     * @returns {HTMLElement[]} An array of matching elements
     */
    static queryAll(el, filterFn) {
        return [el, ...el.querySelectorAll('*')].filter(node => filterFn(node))
    }
}

export default Neo.setupClass(DomUtils);
