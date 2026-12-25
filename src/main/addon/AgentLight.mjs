import Base      from './Base.mjs';
import DomAccess from '../DomAccess.mjs';

/**
 * @summary Shows a light on the component an agent points at, drawn beside the app in this window.
 *
 * The app owns its nodes, so a light never writes to them: it is an element of its own at the end of the body. It follows
 * the visible box of its target from frame to frame, so it stays on a target that scrolls, moves or is cut by an
 * ancestor, and it lets pointer events through. This addon owns a light's place and lifetime, the sheet owns its look.
 *
 * The Neural Link imports it into a window with the first light: {@link Neo.ai.client.ComponentService#highlightComponent}.
 * @class Neo.main.addon.AgentLight
 * @extends Neo.main.addon.Base
 */
class AgentLight extends Base {
    static config = {
        /**
         * @member {String} className='Neo.main.addon.AgentLight'
         * @protected
         */
        className: 'Neo.main.addon.AgentLight',
        /**
         * The space in px a light keeps to the window's edges. Its frame is drawn around the target, and around a target
         * that fills the window nobody would see it.
         * @member {Number} edgeGap=4
         */
        edgeGap: 4,
        /**
         * No external files delay the first light.
         * @member {Boolean} preloadFilesDelay=false
         * @protected
         */
        preloadFilesDelay: false,
        /**
         * @member {Object} remote={app: ['show']}
         * @protected
         */
        remote: {app: ['show']}
    }

    /**
     * The request for the next frame. Null while no light shines.
     * @member {Number|null} frameId=null
     * @protected
     */
    frameId = null
    /**
     * The lights of this window by the id of their target: `{id, leaving, node, until}`.
     * @member {Map<String, Object>} lights=new Map()
     * @protected
     */
    lights = new Map()

    /**
     * Takes every light with it.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        cancelAnimationFrame(me.frameId);
        me.lights.forEach(({node}) => node.remove());
        me.lights.clear();

        super.destroy(...args)
    }

    /**
     * @summary Keeps each light on its target and lets go of those whose time is over, once per frame while one shines.
     * @protected
     */
    follow() {
        let me  = this,
            now = performance.now();

        me.lights.forEach(light => {
            me.place(light);
            !light.leaving && light.until <= now && me.leave(light)
        });

        me.frameId = me.lights.size > 0 ? requestAnimationFrame(me.follow.bind(me)) : null
    }

    /**
     * @summary Fades a light out as its sheet says, then removes it. A light renewed meanwhile stays.
     * @param {Object} light
     * @protected
     */
    async leave(light) {
        let {id, node} = light;

        light.leaving = true;
        node.classList.add('neo-agent-light-leaving');

        await Promise.allSettled(node.getAnimations().map(({finished}) => finished));

        if (light.leaving) {
            node.remove();
            this.lights.delete(id)
        }
    }

    /**
     * @summary Puts a light onto the visible box of its target, or hides it while there is none in this window.
     * @param {Object} light
     * @returns {Boolean} Whether there is something to see
     * @protected
     */
    place({id, node}) {
        let {edgeGap}                 = this,
            {innerHeight, innerWidth} = window,
            origin                    = DomAccess.getFixedOrigin(),
            target                    = DomAccess.getElement(id),
            rect                      = target && DomAccess.getClippedRect({id}) || {},
            left                      = Math.max(rect.left   - origin.x, edgeGap),
            top                       = Math.max(rect.top    - origin.y, edgeGap),
            right                     = Math.min(rect.right  - origin.x, innerWidth  - edgeGap),
            bottom                    = Math.min(rect.bottom - origin.y, innerHeight - edgeGap),
            isVisible                 = right > left && bottom > top;

        node.hidden = !isVisible;

        isVisible && Object.assign(node.style, {
            borderRadius: getComputedStyle(target).borderRadius,
            height      : `${bottom - top}px`,
            transform   : `translate(${left}px, ${top}px)`,
            width       : `${right - left}px`
        });

        return isVisible
    }

    /**
     * @summary Lights up a target, or renews the light it has.
     * @param {Object}  data
     * @param {String}  data.color
     * @param {Number}  data.duration     In ms, before the light fades out
     * @param {Boolean} [data.glow=false] True lets the frame shine
     * @param {String}  data.id           The target's DOM id
     * @param {String}  [data.windowId]   Routes the call into the target's window
     * @returns {Boolean} Whether there is something to see: false for a target that is not in the DOM, or out of sight
     */
    show({color, duration, glow=false, id}) {
        let me    = this,
            light = me.lights.get(id),
            node  = light?.node || document.createElement('div');

        node.ariaHidden = 'true';
        node.className  = 'neo-agent-light';
        node.classList.toggle('neo-agent-light-glow', glow);

        // Not the sheet's: a light takes no room in the app and no click from it, also before its sheet arrived
        Object.assign(node.style, {left: 0, pointerEvents: 'none', position: 'fixed', top: 0});
        node.style.setProperty('--neo-agent-light-color', color);

        if (!light) {
            light = {id, node};
            me.lights.set(id, light);
            document.body.append(node)
        }

        light.leaving = false;
        light.until   = performance.now() + duration;

        me.frameId ??= requestAnimationFrame(me.follow.bind(me));

        return me.place(light)
    }
}

export default Neo.setupClass(AgentLight);
