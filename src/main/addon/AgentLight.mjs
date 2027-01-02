import Base      from './Base.mjs';
import DomAccess from '../DomAccess.mjs';

/**
 * @summary Shows a light on the component an agent points at or changed, drawn beside the app in this window.
 *
 * The app owns its nodes, so a light never writes to them: it is an element of its own at the end of the body. It follows
 * the visible box of its target from frame to frame, so it stays on a target that scrolls, moves or is cut by an
 * ancestor, and it lets pointer events through. This addon owns a light's place and lifetime, the sheet owns its look.
 *
 * A target has one light, in the color of the agent who came last. Each agent who touched it has a tag on that light, with
 * its name and what it did, for a time of its own.
 *
 * The Neural Link imports it into a window with the first light: {@link Neo.ai.AgentLight#light}.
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
     * @member {Function} followLoop=this.follow.bind(this)
     * @protected
     */
    followLoop = this.follow.bind(this)
    /**
     * The request for the next frame. Null while no light shines.
     * @member {Number|null} frameId=null
     * @protected
     */
    frameId = null
    /**
     * The lights of this window by the id of their target: `{bar, id, leaving, node, shift, tags, until}`. `bar` holds the
     * tags, `shift` is how far it moved aside in px, and `tags` maps an agent's id to `{leaving, node, until}`.
     * @member {Map<String, Object>} lights=new Map()
     * @protected
     */
    lights = new Map()

    /**
     * @summary Adds a light without a color, a time or a tag.
     * @param {String} id The target's DOM id
     * @returns {Object}
     * @protected
     */
    createLight(id) {
        let bar   = document.createElement('div'),
            node  = document.createElement('div'),
            light = {bar, id, leaving: false, node, shift: 0, tags: new Map(), until: 0};

        bar.className   = 'neo-agent-light-tags';
        node.ariaHidden = 'true';
        node.className  = 'neo-agent-light';

        // Not the sheet's: a light takes no room in the app and no click from it, also before its sheet arrived
        Object.assign(node.style, {left: 0, pointerEvents: 'none', position: 'fixed', top: 0});

        node.append(bar);
        document.body.append(node);
        this.lights.set(id, light);

        return light
    }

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
     * @summary Keeps each light on its target and lets go of what had its time, once per frame while one shines.
     * @protected
     */
    follow() {
        let me  = this,
            now = performance.now();

        me.lights.forEach(me.place, me);
        me.spreadTags();

        me.lights.forEach((light, id) => {
            if (light.until <= now) {
                me.leave({item: light, items: me.lights, key: id})
            } else {
                light.tags.forEach((tag, agentId) => tag.until <= now && me.leave({item: tag, items: light.tags, key: agentId}))
            }
        });

        me.frameId = me.lights.size > 0 ? requestAnimationFrame(me.followLoop) : null
    }

    /**
     * @summary Fades a light or a tag out as the sheet says, then removes it. One that is renewed meanwhile stays.
     * @param {Object}              data
     * @param {Object}              data.item
     * @param {Map<String, Object>} data.items Where the item is kept
     * @param {String}              data.key
     * @protected
     */
    async leave({item, items, key}) {
        let {node} = item;

        if (item.leaving) {
            return
        }

        item.leaving = true;
        node.classList.add('neo-agent-light-leaving');

        await Promise.allSettled(node.getAnimations().map(({finished}) => finished));

        if (item.leaving) {
            node.remove();
            items.delete(key)
        }
    }

    /**
     * @summary Puts a light onto the visible box of its target, or hides it while there is none in this window: the light of
     * a component that an agent adds is there before the component is. The tags sit above the frame, below it when there is
     * no room, and inside a target that leaves room on neither side.
     * @param {Object} light
     * @returns {Boolean} Whether there is something to see
     * @protected
     */
    place({bar, id, node}) {
        let {edgeGap}                 = this,
            {classList}               = node,
            {innerHeight, innerWidth} = window,
            origin                    = DomAccess.getFixedOrigin(),
            target                    = DomAccess.getElement(id),
            rect                      = target && DomAccess.getClippedRect({id}) || {},
            left                      = Math.max(rect.left   - origin.x, edgeGap),
            top                       = Math.max(rect.top    - origin.y, edgeGap),
            right                     = Math.min(rect.right  - origin.x, innerWidth  - edgeGap),
            bottom                    = Math.min(rect.bottom - origin.y, innerHeight - edgeGap),
            isVisible                 = right > left && bottom > top,
            fitsAbove, fitsBelow, room;

        node.hidden = !isVisible;

        if (isVisible) {
            Object.assign(node.style, {
                borderRadius: getComputedStyle(target).borderRadius,
                height      : `${bottom - top}px`,
                transform   : `translate(${left}px, ${top}px)`,
                width       : `${right - left}px`
            });

            room      = bar.offsetHeight + 2 * edgeGap;
            fitsAbove = top >= room;
            fitsBelow = innerHeight - bottom >= room;

            classList.toggle('neo-agent-light-below',  !fitsAbove && fitsBelow);
            classList.toggle('neo-agent-light-inside', !fitsAbove && !fitsBelow);
            classList.toggle('neo-agent-light-end',    left + bar.offsetWidth > innerWidth - edgeGap)
        }

        return isVisible
    }

    /**
     * @summary Lights up a target, or renews the light it has.
     * @param {Object}  data
     * @param {String}  [data.agentId]    Whose tag this is, needed with a name
     * @param {String}  data.color
     * @param {Number}  data.duration     In ms, before the light fades out
     * @param {Boolean} [data.glow=false] True lets the frame shine
     * @param {String}  data.id           The target's DOM id
     * @param {String}  [data.name]       Adds the agent's tag
     * @param {String}  [data.text]       What the agent did, for its tag
     * @param {String}  [data.windowId]   Routes the call into the target's window
     * @returns {Boolean} Whether there is something to see: false for a target that is not in the DOM, or out of sight
     */
    show({agentId, color, duration, glow=false, id, name, text}) {
        let me     = this,
            light  = me.lights.get(id) || me.createLight(id),
            {node} = light,
            until  = performance.now() + duration;

        node.classList.remove('neo-agent-light-leaving');
        node.classList.toggle('neo-agent-light-glow', glow);
        node.style.setProperty('--neo-agent-light-color', color);

        // A short light doesn't end one that has longer to shine
        Object.assign(light, {leaving: false, until: light.leaving ? until : Math.max(light.until, until)});

        name && me.showTag({agentId, color, light, name, text, until});

        me.frameId ??= requestAnimationFrame(me.followLoop);

        return me.place(light)
    }

    /**
     * @summary Puts an agent's tag onto a light, or renews the one it has there.
     * @param {Object} data
     * @param {String} data.agentId
     * @param {String} data.color
     * @param {Object} data.light
     * @param {String} data.name
     * @param {String} [data.text]
     * @param {Number} data.until
     * @protected
     */
    showTag({agentId, color, light, name, text='', until}) {
        let {bar, tags} = light,
            tag         = tags.get(agentId),
            label;

        if (!tag) {
            tag = {node: document.createElement('span')};
            tag.node.className = 'neo-agent-light-tag';
            tags.set(agentId, tag);
            // The newest first: the older ones leave before it, so it never moves
            bar.prepend(tag.node)
        }

        label = document.createElement('strong');
        label.textContent = name;

        tag.node.classList.remove('neo-agent-light-leaving');
        tag.node.style.setProperty('--neo-agent-light-color', color);
        tag.node.replaceChildren(label, text);

        Object.assign(tag, {leaving: false, until})
    }

    /**
     * @summary Moves the tags of a light aside when they would cover those of an older one, which happens when a component
     * and its container are lit at once.
     * @protected
     */
    spreadTags() {
        let {edgeGap}    = this,
            {innerWidth} = window,
            boxes        = [];

        this.lights.forEach(light => {
            let {bar, node, shift, tags} = light,
                {bottom, top, width, x}  = bar.getBoundingClientRect(),
                left                     = x - shift;

            if (node.hidden || tags.size < 1) {
                return
            }

            boxes.forEach(box => {
                if (top < box.bottom && bottom > box.top && left < box.right + edgeGap && left + width > box.left - edgeGap) {
                    left = box.right + edgeGap;

                    if (left + width > innerWidth - edgeGap) {
                        left = box.left - edgeGap - width
                    }
                }
            });

            light.shift         = left - (x - shift);
            bar.style.translate = `${light.shift}px`;

            boxes.push({bottom, left, right: left + width, top})
        })
    }
}

export default Neo.setupClass(AgentLight);
