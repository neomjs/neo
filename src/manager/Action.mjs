import Base       from '../core/Base.mjs';
import Expression from '../state/Expression.mjs';

/**
 * @summary Resolves a saved handler against its live application and dispatches to the domain that owns each edit.
 *
 * A handler carries data only. The caller supplies the host and writer on each invocation. Static names, targets
 * and grants are checked before dispatch. A method can have effects that no domain knows how to undo.
 * @class Neo.manager.Action
 * @extends Neo.core.Base
 * @singleton
 */
class Action extends Base {
    static config = {
        /**
         * @member {String} className='Neo.manager.Action'
         * @protected
         */
        className: 'Neo.manager.Action',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * @summary Require the same live component in the application's ownership tree.
     * @param {Neo.controller.Application} app  Owning application
     * @param {Neo.component.Base}         item Component to check
     * @protected
     */
    assertActionComponent(app, item) {
        let root = app.mainView;

        if (!root || !item || item.isDestroying || item.isDestroyed || Neo.getComponent(item.id) !== item ||
            (item !== root && item.up({id: root.id}) !== root)) {
            throw new Error('Action target is outside the live application')
        }
    }

    /**
     * @summary Validate each verb in a saved handler before a runtime writer installs it.
     * @param {Object} data
     * @param {Neo.component.Base} data.host Component receiving the config or parent of the new component
     * @param {Object|Object[]} data.config Config or nested item declarations
     * @param {String} data.writer Runtime writer kind
     */
    assertCanInstall({config, host, writer}) {
        let me = this, app;

        me.visitConfig({config, visit(key, value) {
            if (key === 'actionGrants') throw new Error('Only the application can grant actions');

            if (key === 'handler' && value && typeof value === 'object') {
                app ??= me.resolveApp(host);

                for (let action of Array.isArray(value) ? value : [value]) {
                    me.assertGrant({app, verb: me.getVerb(action), writer})
                }
            }
        }})
    }

    /**
     * @summary The default covers ordinary clicks from a local application. An explicit grant replaces it.
     * @param {Object} data
     * @param {Neo.controller.Application} data.app Owning app
     * @param {String} data.verb Requested operation
     * @param {String} data.writer Runtime writer kind
     * @protected
     */
    assertGrant({app, verb, writer}) {
        let grants = app.actionGrants,
            verbs  = grants == null && writer === 'person' ? ['set', 'create', 'remove'] : grants?.[writer];

        if (!['person', 'agent', 'remote'].includes(writer) || !Array.isArray(verbs) || !verbs.includes(verb)) {
            throw new Error(app.name + ' does not allow ' + verb + ' for ' + writer)
        }
    }

    /**
     * @summary Check registered component types and their declared config names without constructing children.
     * @param {Object} data          Creation input
     * @param {Object} data.defaults Container item defaults
     * @param {Set}    data.ids      Component ids already reserved by this list
     * @param {Object} data.values   Child configuration
     * @protected
     */
    checkActionItem({defaults, ids, values}) {
        let me        = this,
            ntype     = values.ntype ?? (!values.className && !defaults?.module ? defaults?.ntype : null),
            className = ntype ? Neo.ntypeMap[ntype] : values.className ?? defaults?.module?.config?.className ?? defaults?.className ?? 'Neo.component.Base',
            cls       = (Neo.manager.ClassHierarchy?.get(className) ?? Neo.classHierarchyMap?.[className])?.module;

        if (!cls?.prototype?.isComponent || values.module || (values.ntype && values.className) || (values.id && (ids.has(values.id) || Neo.get(values.id)))) {
            throw new Error('Invalid or occupied component target')
        }
        if (values.id) ids.add(values.id);

        for (let key of Object.keys(values)) {
            if (!Object.hasOwn(cls.config, key)) throw new Error('Unknown component config: ' + key)
        }

        if (values.items) {
            let items = Array.isArray(values.items) ? values.items : Object.values(values.items);
            for (let child of items) {
                if (typeof child !== 'string') me.checkActionItem({defaults: values.itemDefaults ?? cls.config.itemDefaults, ids, values: child})
            }
        }
    }

    /**
     * @summary Check the exact leaf owners used by Provider.setData, including declared undefined values.
     * @param {Object} data          State write
     * @param {Object} data.app      Owning application
     * @param {Object} data.provider Nearest state provider
     * @param {Object} data.values   State patch
     * @param {String} [data.prefix] Path to this nested patch
     * @returns {Map} Leaf paths and their providers
     * @protected
     */
    collectStateOwners({app, provider, values, prefix = ''}) {
        let me = this, owners = new Map();

        for (let [name, value] of Object.entries(values)) {
            let path = prefix + name;

            if (Neo.typeOf(value) === 'Object' && Object.keys(value).length) {
                for (let [leaf, owner] of me.collectStateOwners({app, prefix: path + '.', provider, values: value})) owners.set(leaf, owner)
            } else {
                let owner = provider.getOwnerOfDataProperty(path, false)?.owner;

                if (!owner || owner.isDestroyed || owner.isDestroying) throw new Error('Unknown state path: ' + path);
                if (owner.component) me.assertActionComponent(app, owner.component);
                owners.set(path, owner)
            }
        }
        return owners
    }

    /**
     * @summary Recheck identity before handing one evaluated call to the existing writer.
     * @param {Object} data        Prepared step
     * @param {Object} data.action Evaluated descriptor
     * @param {Object} data.app    Owning application
     * @param {Object} data.host   Invoking component
     * @param {Object} data.target Resolved identity
     * @param {String} data.verb   Granted verb
     * @returns {Object} Adopted result and whether the domain recorded an undo
     * @protected
     */
    dispatchStep({action, app, host, target, verb}) {
        let me         = this, {key, name, owner, target: item, type} = target,
            current    = me.resolveTarget({app, host, name, verb}),
            reversible = false, value;

        me.validateStep({action, app, host, plan: [], target: current, verb, executing: true});
        if (current.target !== item || current.owner !== owner || (type === 'record' && current.key !== key) || current.method !== target.method ||
            current.paths?.size !== target.paths?.size || current.paths && [...current.paths].some(([k, v]) => target.paths.get(k) !== v)) {
            throw new Error('Stale action target: ' + name)
        }

        if (verb === 'call') {
            value = current.method.apply(item, action.args ?? [])
        } else if (verb === 'create') {
            value = item.add(Neo.clone(action.create, true));
            if (type === 'store') value = item.getRow(current.key)
        } else if (verb === 'remove') {
            owner.remove(item);
            value = type === 'record' ? owner.getRow(key) !== item : !owner.items.includes(item)
        } else {
            let values = Neo.clone(action.set, true), keys = Object.keys(values);

            if (type === 'record') {
                let history           = owner.history, before = history?.readValues(item, keys),
                    {errors, missing} = owner.updateRows([{key, values}]);

                if (missing.length) throw new Error('Missing record: ' + key);
                errors.forEach(error => Neo.logError(error));
                value = Object.fromEntries(keys.map(field => [field, item.get(field)]));
                reversible = !!history && history.canUndo && history.toPlain(before) !== undefined &&
                    history.toPlain(value) !== undefined && !Neo.isEqual(history.toPlain(before), history.toPlain(value))
            } else if (type === 'state') {
                item.setData(values);
                value = Object.fromEntries([...current.paths.keys()].map(field => [field, item.getData(field)]))
            } else {
                item.set(values);
                value = Object.fromEntries(keys.map(field => [field, item[field]]))
            }
        }
        return {reversible, value}
    }

    /**
     * @summary Check the complete shape and choose exactly one verb. A handler cannot supply its writer.
     * @param {Object} action Handler step
     * @returns {String}
     * @protected
     */
    getVerb(action) {
        if (!Neo.isObject(action)) throw new Error('Expected an action object');

        let keys  = Object.keys(action),
            verbs = keys.filter(name => ['set', 'create', 'remove', 'call'].includes(name)),
            verb  = verbs[0],
            names = [verb, 'if', 'as'];

        if (verb === 'create') names.push('in');
        if (verb === 'set' || verb === 'call') names.push('on');
        if (verb === 'call') names.push('args');

        if (verbs.length !== 1 || keys.some(key => !names.includes(key)) ||
            verb === 'call' && (typeof action.call !== 'string' || !action.call || 'args' in action && !Array.isArray(action.args)) ||
            'as' in action && (!Expression.isPlainPath(action.as) || action.as.includes('.'))) {
            throw new Error('Invalid action descriptor')
        }

        return verb
    }

    /**
     * @summary The last app in a window may belong to a different root. Match the actual view.
     * @param {Neo.component.Base} host Invoking component
     * @returns {Neo.controller.Application}
     * @protected
     */
    resolveApp(host) {
        if (host && !host.isDestroyed && !host.isDestroying && Neo.getComponent(host.id) === host) {
            for (let node = host; node; node = node.parent) {
                let app = Neo.appsByName[node.appName]?.find(item => item.mainView === node && !item.isDestroyed && !item.isDestroying);

                if (app) return app
            }
        }
        throw new Error('Action requires a live application')
    }

    /**
     * @summary Resolve a local reference, provider, named Store or displayed record within the live app.
     * @param {Object} data        Invocation scope
     * @param {Object} data.app    Owning application
     * @param {Object} data.host   Invoking component
     * @param {String} [data.name] Omitted for the host
     * @param {String} data.verb   Requested operation
     * @returns {Object} Identity and domain owner used by the plan
     * @protected
     */
    resolveTarget({app, host, name, verb}) {
        let me = this, target = host, owner;

        me.assertActionComponent(app, host);
        if (name === 'state' || name?.startsWith('stores.')) {
            let provider = host.getStateProvider(), key = name.slice(7);

            if (name !== 'state') {
                while (provider && !Object.hasOwn(provider.stores ?? {}, key)) provider = provider.getParent()
            }
            if (!provider || provider.isDestroyed || provider.isDestroying) throw new Error('Unknown target: ' + name);
            if (provider.component) me.assertActionComponent(app, provider.component);
            if (name === 'state') return {name, owner: provider, target: provider, type: 'state'};
            target = provider.getStore(key);
            if (!target?.isStore || target.isDestroyed || target.isDestroying) throw new Error('Unavailable Store: ' + name);
            return {name, owner: target, target, type: 'store'}
        }
        if (name === 'record') {
            let grid = host.up('grid-container'), record = host.record, store = grid?.store ?? host.store,
                key  = record?.isRecord && store?.getKey(record);

            if (!record?.isRecord || !store?.isStore || store.isDestroyed || store.isDestroying ||
                (grid && host.parent?.record !== record) || store.getRow(key) !== record) throw new Error('No current record');
            return {key, name, owner: store, target: record, type: 'record'}
        }
        if (name !== undefined) {
            let matches = name && app.mainView.down({reference: name}, false);

            if (matches?.length !== 1) throw new Error('Unknown or ambiguous reference: ' + name);
            target = matches[0];
            me.assertActionComponent(app, target)
        }
        owner = verb === 'remove' ? target.parent : target;
        if (verb === 'remove' && (!owner?.isContainer || !owner.items.includes(target) || target === app.mainView)) throw new Error('Not a removable item');
        return {name, owner, target, type: 'component'}
    }

    /**
     * @summary Check an entire list before running it and report each completed operation, including irreversible calls.
     * @param {Object} data
     * @param {Object|Object[]} data.action Declarative action or ordered steps
     * @param {Neo.component.Base} data.host Invoking component
     * @param {String} data.writer Runtime kind (person, agent or remote)
     * @param {Boolean} [data.reversible=false] Require a single undo owner
     * @returns {Promise<Object>} Status and results of completed steps
     */
    async run({action, host, writer, reversible=false}) {
        let me      = this,
            steps   = Array.isArray(action) ? action : [action],
            plan    = [],
            owners  = new Set(),
            results = [];

        try {
            let app     = me.resolveApp(host),
                aliases = Object.create(null);

            if (!steps.length) throw new Error('Expected at least one action');

            for (let step of steps) {
                let verb = me.getVerb(step),
                    name = verb === 'remove' ? step.remove : verb === 'create' ? step.in : step.on;

                if (name !== undefined && (typeof name !== 'string' || !name)) throw new Error('Invalid action target');

                me.assertGrant({app, verb, writer});
                let target = me.resolveTarget({app, host, name, verb}),
                    entry  = {action: step, app, host, target, verb};

                if ('if' in step) me.template({source: step.if, mode: 'expression'});
                me.transformStep({action: step, verb});
                me.validateStep({...entry, plan});
                if (target.type === 'component') me.assertCanInstall({config: step[verb], host, writer});
                for (let owner of target.owners ?? [target.owner]) owners.add(owner);
                plan.push(entry)
            }

            if (reversible && owners.size > 1) throw new Error('One undo cannot span several owners');

            for (let entry of plan) {
                let {action: step, target, verb} = entry,
                    provider                     = host.getStateProvider();

                if (me.resolveApp(host) !== app) throw new Error('The action host moved');
                me.assertGrant({app, verb, writer});

                let scope = {aliases, host, provider};
                if ('if' in step && !me.template({source: step.if, mode: 'expression', scope})) continue;
                if (entry.retiresTarget) throw new Error('A later call needs the target of this removal');

                let evaluated = me.transformStep({action: step, verb, scope});
                if (target.type === 'component') me.assertCanInstall({config: evaluated[verb], host, writer});

                let result = me.dispatchStep({...entry, action: evaluated});
                if (result.value?.then) result.value = await result.value;
                if (step.as) aliases[step.as] = result.value;
                results.push(result)
            }

            return {status: 'committed', results}
        } catch (error) {
            return {status: results.length ? 'interrupted' : 'refused', message: error.message, results}
        }
    }

    /**
     * @summary Parse before dispatch. Evaluate only when the step runs, using the Provider and earlier results.
     * @param {Object} data
     * @param {String} data.source Expression or template
     * @param {String} data.mode Parser mode
     * @param {Object} [data.scope] Per-invocation values
     * @returns {*} Original source during preflight, typed result during dispatch
     * @protected
     */
    template({source, mode, scope}) {
        let parsed = Expression.parse(source, mode);

        if (parsed.error) throw new Error(parsed.error.message);
        if (!scope) return source;

        let {aliases, host, provider} = scope;

        if (provider && !Object.keys(aliases).length) {
            return provider.evaluateExpression(source, {component: host, mode})
        }

        let data = Object.create(provider?.getHierarchyData() ?? null, Object.getOwnPropertyDescriptors(aliases));

        return Expression.evaluate(parsed, {component: host, data})
    }

    /**
     * @summary Interpret only braced values, leaving ordinary text, target names and method names alone.
     * @param {Object} data
     * @param {Object} data.action Original descriptor
     * @param {String} data.verb Operation
     * @param {Object} [data.scope] Invocation values, omitted for preflight
     * @returns {Object} Detached descriptor
     * @protected
     */
    transformStep({action, verb, scope}) {
        let key = verb === 'call' ? 'args' : verb;

        if (verb === 'remove' || !(key in action)) return action;

        let transform = value => {
            if (typeof value === 'string' && /[{}]/.test(value)) return this.template({source: value, mode: 'template', scope});
            if (Array.isArray(value)) return value.map(transform);
            if (Neo.isObject(value)) {
                return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, transform(item)]))
            }
            return value
        };

        return {...action, [key]: transform(action[key])}
    }

    /**
     * @summary Check names, ownership and reserved keys before a list invokes its first writer.
     * @param {Object} data        Proposed step
     * @param {Object} data.action Call descriptor
     * @param {Object} data.app    Owning application
     * @param {Object} data.host   Invoking component
     * @param {Object[]} data.plan Earlier steps
     * @param {Boolean} [data.executing=false] Validate the evaluated step at its point of use
     * @param {Object} data.target Resolved identity
     * @param {String} data.verb   Requested verb
     * @protected
     */
    validateStep({action, app, host, plan, target, verb, executing=false}) {
        let {owner, target: item, type} = target, values = action[verb];

        for (let prior of plan) {
            let gone = prior.target.target;
            if (prior.verb === 'remove' && (item === gone || host === gone || gone.isComponent &&
                (item.up?.({id: gone.id}) || host.up({id: gone.id})))) {
                if (!('if' in prior.action)) throw new Error('Target removed earlier in list');
                prior.retiresTarget = true
            }
        }
        if (verb === 'remove') {
            if (!['component', 'record'].includes(type)) throw new Error('Cannot remove ' + type)
        } else if (verb === 'call') {
            let proto = item, descriptor;
            while (proto && proto !== Object.prototype && !descriptor) {
                descriptor = Object.getOwnPropertyDescriptor(proto, values);
                proto = Object.getPrototypeOf(proto)
            }
            if (typeof values !== 'string' || values === 'constructor' || typeof descriptor?.value !== 'function') throw new Error('Unknown method: ' + values);
            if (action.args !== undefined && !Array.isArray(action.args)) throw new Error('Expected an argument list');
            target.method = descriptor.value
        } else if (verb === 'set' || verb === 'create') {
            if (!Neo.isObject(values) || !Object.keys(values).length) throw new Error('Expected named values');
            if (verb === 'create' && type === 'component' && item.isContainer) {
                let ids = new Set(plan.filter(step => !('if' in step.action)).flatMap(step => step.target.ids ?? []));
                this.checkActionItem({defaults: item.itemDefaults, ids, values});
                target.ids = [...ids]
            } else if (verb === 'create' && type === 'store' || verb === 'set' && type === 'record') {
                if (verb === 'set' && owner.history?.applying) throw new Error('Cannot edit a record during history replay');
                let prop = owner.getKeyProperty();
                for (let name of Object.keys(values)) {
                    let field = owner.model.getField(name);
                    if (!field || field.calculate || (verb === 'set' && name === prop)) throw new Error('Invalid field: ' + name)
                }
                if (verb === 'create') {
                    let preceding = plan.filter(step => step.verb === 'create' && step.target.target === item && !('if' in step.action)),
                        reserved  = new Set(preceding.map(step => step.target.key)),
                        generated = !Object.hasOwn(values, prop);
                    // A previous result can supply the key. Only the live Store can allocate a generated one.
                    if (!executing && typeof values[prop] === 'string' && /[{}]/.test(values[prop])) return;
                    if (generated && owner.model.getField(prop)?.defaultValue != null) throw new Error('Explicit row key required');
                    target.key = owner.getCanonicalKey(generated ? owner.getNextKey({keys: reserved, preview: true}) : values[prop]);
                    if (target.key == null || owner.getRow(target.key) !== undefined || reserved.has(target.key)) {
                        throw new Error('Invalid or occupied key: ' + target.key)
                    }
                }
            } else if (verb !== 'set') throw new Error('Cannot create in ' + type);
            else if (type === 'state') {
                target.paths = this.collectStateOwners({app, provider: item, values});
                target.owners = [...new Set(target.paths.values())];
                target.owner = target.owners[0]
            } else {
                for (let key of Object.keys(values)) {
                    if (!Object.hasOwn(item.constructor.config, key)) throw new Error('Unknown config: ' + key)
                }
            }
        } else throw new Error('Unknown action: ' + verb)
    }

    /**
     * @summary Walk nested JSON configs without following instantiated Neo objects or revisiting shared input.
     * @param {Object} data
     * @param {Object|Object[]} data.config Config or list of configs
     * @param {Function} data.visit Callback receiving each name and value
     * @param {WeakSet} [data.seen] Previously visited objects
     * @protected
     */
    visitConfig({config, visit, seen=new WeakSet()}) {
        if (!config || typeof config !== 'object' || config instanceof Base || seen.has(config)) return;

        seen.add(config);
        for (let [name, value] of Object.entries(config)) {
            visit(name, value);
            this.visitConfig({config: value, visit, seen})
        }
    }
}

export default Neo.setupClass(Action);
