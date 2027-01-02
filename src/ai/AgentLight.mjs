import Base from '../core/Base.mjs';

/**
 * A generated part of an agent's id, with the separator in front of it
 * @type {RegExp}
 */
const uuidRE = /[-_:]?[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}/i;

/**
 * @summary Shows the person at the screen who acts on the app through the Neural Link, and on what.
 *
 * Agents know who else is in an app, the person watching does not: a text changes, and nothing says who did that. With
 * `Neo.config.agentLights` on, each write that succeeded leaves a light on the component it touched, in that component's
 * window: in the agent's own color, with its name and what it touched. A read, a refused write and a request without an
 * agent leave none.
 *
 * Who an agent is comes from the id the Bridge verified and from the app's config, never from the request, so no agent
 * can sign as another. {@link Neo.main.addon.AgentLight} draws beside the app and stays out of its state.
 * @class Neo.ai.AgentLight
 * @extends Neo.core.Base
 */
class AgentLight extends Base {
    /**
     * What a write touched and what its light says the agent did, by method: `(params, result, before) => {id, text, windowId}`,
     * or an array of them. `id` names a component, an instance that belongs to one, or a DOM node together with its
     * `windowId`. `before` is `{ntype, parentId}` of the target as the request came in. A method without an entry leaves
     * no light.
     * @member {Object} acts
     * @static
     */
    static acts = {
        call_method            : ({id, method, undoKind}, {result}, {ntype}) => undoKind === 'create_component'
            ? {id: result.id, text: `added ${result.ntype}`}
            : {id, text: undoKind === 'remove_component' ? `removed ${ntype}` : `called ${method}()`},
        create_instance        : (params, {className, id})          => ({id, text: `added ${className}`}),
        drive_drag             : ({source: {targetId, windowId}})   => ({id: targetId, text: 'dragged', windowId}),
        execute_dock_operation : ({componentId, descriptor})        => ({id: componentId, text: `ran ${descriptor.operation}`}),
        modify_state_provider  : ({data, providerId})               => ({id: providerId, text: `set ${Object.keys(data).join(', ')}`}),
        open_component_window  : ({componentId})                    => ({id: componentId, text: 'opened window'}),
        restore_perspective    : ({componentId, name})              => ({id: componentId, text: `opened ${name}`}),
        set_instance_properties: ({id, properties})                 => ({id, text: `set ${Object.keys(properties).join(', ')}`}),
        // A request without a window means the only one there is
        set_route     : ({hash, windowId=Object.keys(Neo.apps)[0]}) => ({id: Neo.apps[windowId]?.mainView?.id, text: `went to ${hash}`}),
        simulate_event: ({events})                         => events.map(({targetId, type, windowId}) => ({
            id: targetId, text: type === 'click' ? 'clicked' : `sent ${type}`, windowId
        }))
    }

    static config = {
        /**
         * @member {String} className='Neo.ai.AgentLight'
         * @protected
         */
        className: 'Neo.ai.AgentLight',
        /**
         * How long the light of a write shines, in ms
         * @member {Number} duration=2000
         */
        duration: 2000
    }

    /**
     * @summary The name and the color of an agent, or null while the app shows no lights. Reads the worker's own config,
     * so `manage_neo_config` turns the lights on and off at runtime, for example before an app gets filmed.
     * @param {String} [agentId] The id the Bridge stamped
     * @returns {{agentId: String, color: String, name: String}|null}
     */
    getAgent(agentId) {
        let {agentLights} = Neo.config;

        return agentLights && agentId ? {agentId, color: this.getColor(agentId), name: this.getName(agentId), ...agentLights[agentId]} : null
    }

    /**
     * @summary A color of its own for an agent the app's config does not list: the id picks the hue, and every hue is
     * equally light, so each one reads on a dark and on a light ground.
     * @param {String} agentId
     * @returns {String}
     */
    getColor(agentId) {
        let hue = 0;

        for (const char of agentId) {
            hue = (hue * 31 + char.codePointAt(0)) % 360
        }

        return `oklch(0.7 0.16 ${hue})`
    }

    /**
     * @summary The name of an agent the app's config does not list: its id, without the UUID a bridge gives an agent that
     * has no name of its own (`agent-3f2c…` is `agent`). The color still tells two of them apart.
     * @param {String} agentId
     * @returns {String}
     */
    getName(agentId) {
        return agentId.replace(uuidRE, '') || agentId
    }

    /**
     * @summary Whether a request changed something. A write that was refused throws, or answers that it did nothing:
     * `applied` for a dock operation, `switched` for a perspective, `success` for a window or a drag, and a plain `false`
     * for an event nobody received.
     * @param {*} result
     * @returns {Boolean}
     */
    hasChanged(result) {
        return ![result, result?.applied, result?.success, result?.switched].includes(false)
    }

    /**
     * @summary Draws a light in a window, which imports the addon and its sheet with its first one.
     * @param {Object} data          See {@link Neo.main.addon.AgentLight#show}
     * @param {String} data.windowId
     * @returns {Promise<Boolean>} Whether there is something to see
     */
    async light(data) {
        let {windowId} = data;

        Neo.currentWorker.insertThemeFiles(windowId, null, 'Neo.main.addon.AgentLight');

        return (await Neo.currentWorker.getAddon('AgentLight', windowId)).show(data)
    }

    /**
     * @summary Leaves a light on what a request changed. A light must not cost an agent its answer, so nobody waits for
     * this and it never throws.
     * @param {Object}      data
     * @param {Object}      data.before   `{ntype, parentId}` of the target as the request came in. One that is gone leaves its light to its parent.
     * @param {Object|null} data.context  The writer the Bridge stamped
     * @param {String}      data.method
     * @param {Object}      data.params
     * @param {*}           data.result
     * @returns {Promise<void>}
     */
    async show({before, context, method, params, result}) {
        let me    = this,
            agent = me.getAgent(context?.agentId),
            act   = agent && me.constructor.acts[method],
            component;

        if (!act || !me.hasChanged(result)) {
            return
        }

        try {
            for (let {id, text, windowId} of [act(params, result, before)].flat()) {
                component  = Neo.getComponent(id) || Neo.get(id)?.component || Neo.getComponent(before.parentId);
                windowId ||= component?.windowId;

                windowId && await me.light({...agent, duration: me.duration, glow: true, id: component?.id || id, text, windowId})
            }
        } catch (e) {
            console.warn(`Neo.ai.AgentLight: no light for ${method}`, e)
        }
    }
}

export default Neo.setupClass(AgentLight);
