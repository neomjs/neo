/**
 * @module Neo.util.MemberFold
 * @summary Dependency-free class-member folding helpers shared by the Docs runtime and reference extractor.
 */

/**
 * @summary Merges reactive config descriptors across inheritance and mixin layers using Neo's last-defined-wins semantics.
 * @param {Object|null} cur  Incoming descriptor from the overriding class or mixin.
 * @param {Object|null} prev Inherited descriptor from the prior class or mixin in the fold order.
 * @returns {Object|null}
 */
export function mergeConfigDescriptors(cur, prev) {
    if (!prev && !cur) return null;

    if (!cur) {
        return {
            mergeFrom: [...(prev.mergeFrom || [])],
            options  : {...(prev.options || {})}
        }
    }

    if (!prev) {
        return {
            mergeFrom: [...(cur.mergeFrom || [])],
            options  : {...(cur.options || {})}
        }
    }

    const mergedFrom = new Map();
    for (const item of [...(prev.mergeFrom || []), ...(cur.mergeFrom || [])]) {
        mergedFrom.set((item.path || []).join('.'), item)
    }

    return {
        mergeFrom: [...mergedFrom.values()],
        options  : {...(prev.options || {}), ...(cur.options || {})}
    }
}

/**
 * @summary Folds a root-to-leaf inheritance chain and its installed mixins into effective class members.
 * Shared single source of truth between the Node reference extractor (`resolveClassCatalog`) and the
 * browser Docs reader (`MainContainer#loadClassRecord`) so installation-specific mixin overrides,
 * inherited prose, descriptors, and lifecycle hooks stay bit-for-bit identical across compaction and replay.
 * @param {Object}   options
 * @param {Object[]} options.chain          Root-to-leaf class records ending with the target class.
 * @param {Function} options.resolveClass   Lookup `(classId) => classRecord | null` for installed mixins.
 * @param {Function} [options.getMembers]   Extractor `(classRecord) => Object[]` returning raw own members.
 * @param {Function} [options.getMixins]    Extractor `(classRecord) => Array<String|Object>` returning direct mixins.
 * @param {Function} [options.decorate]     Optional post-fold member decorator (e.g. `typeReferences`).
 * @param {Function} [options.stampExtra]   Optional `(member, declaringRecord) => Object` extra metadata hook.
 * @returns {{accessors: Object[], allMixins: Map<String, Object>, configs: Object[], events: Object[], fields: Object[], members: Object[], methods: Object[]}}
 */
export function foldClassMembers({
    chain,
    resolveClass,
    getMembers = cls => cls.members || [],
    getMixins  = cls => cls.directMixins || cls.mixinEntries || [],
    decorate   = member => member,
    stampExtra = null
}) {
    const targetId    = chain[chain.length - 1]?.id,
          configMap   = new Map(),
          fieldMap    = new Map(),
          accessorMap = new Map(),
          methodMap   = new Map(),
          eventMap    = new Map(),
          allMixins   = new Map();

    const mergeInherited = (member, prev) => {
        const merged = {
            access     : member.access === 'public' && prev?.access && prev.access !== 'public' ? prev.access : member.access,
            description: member.description || prev?.description || '',
            overrides  : prev ? prev.declaringClass : null,
            summary    : member.summary || prev?.summary || ''
        };

        if ('descriptionHtml' in member || (prev && 'descriptionHtml' in prev)) {
            merged.descriptionHtml = member.descriptionHtml || prev?.descriptionHtml || ''
        }

        return merged
    };

    const applyMixin = (mixinEntry, installedOn, visited) => {
        const mixinId = typeof mixinEntry === 'string' ? mixinEntry : mixinEntry?.classId;
        if (!mixinId || visited.has(mixinId)) return;

        const mixinCls = resolveClass(mixinId);
        if (!mixinCls) return;

        visited.add(mixinId);

        if (!allMixins.has(mixinCls.id)) {
            allMixins.set(mixinCls.id, {
                classId: mixinCls.id,
                source : (typeof mixinEntry === 'object' && mixinEntry?.source) || mixinCls.source,
                symbol : (typeof mixinEntry === 'object' && mixinEntry?.symbol) || mixinCls.name
            })
        }

        const stamp = (member, extra = {}) => ({
            ...member,
            ...(stampExtra ? stampExtra(member, mixinCls) : null),
            declaringClass: mixinCls.id,
            id            : `${mixinCls.id}#${member.kind}/${member.name}`,
            installedOn,
            provenance    : {declaringClass: mixinCls.id, installedOn, via: 'mixin'},
            ...extra
        });

        for (const member of getMembers(mixinCls)) {
            const kind = member.kind;

            if (kind === 'config') {
                const prev = configMap.get(member.name);
                configMap.set(member.name, stamp(member, {
                    descriptor: mergeConfigDescriptors(member.descriptor, prev?.descriptor),
                    overrides : prev ? prev.declaringClass : null,
                    reactive  : Boolean((member.declaresReactivity ?? member.reactive) || prev?.reactive)
                }))
            } else if (kind === 'field' || kind === 'static-field') {
                fieldMap.set(`${member.static ? 'static:' : ''}${member.name}`, stamp(member))
            } else if (kind === 'getter' || kind === 'accessor') {
                accessorMap.set(`${member.static ? 'static:' : ''}${member.name}`, stamp(member))
            } else if (kind === 'method') {
                methodMap.set(`${member.static ? 'static:' : ''}${member.name}`, stamp(member))
            } else if (kind === 'event') {
                eventMap.set(member.name, stamp(member))
            }
        }

        for (const nested of getMixins(mixinCls)) {
            applyMixin(nested, installedOn, visited)
        }
    };

    for (const step of chain) {
        const via   = step.id === targetId ? 'own' : 'extends',
              stamp = (member, extra = {}) => ({
                  ...member,
                  ...(stampExtra ? stampExtra(member, step) : null),
                  declaringClass: step.id,
                  id            : `${step.id}#${member.kind}/${member.name}`,
                  provenance    : {declaringClass: step.id, via},
                  ...extra
              });

        for (const member of getMembers(step)) {
            const kind = member.kind;

            if (kind === 'config') {
                const prev = configMap.get(member.name);
                configMap.set(member.name, stamp(member, {
                    ...mergeInherited(member, prev),
                    descriptor: mergeConfigDescriptors(member.descriptor, prev?.descriptor),
                    reactive  : Boolean((member.declaresReactivity ?? member.reactive) || prev?.reactive)
                }))
            } else if (kind === 'field' || kind === 'static-field') {
                const key  = `${member.static ? 'static:' : ''}${member.name}`,
                      prev = fieldMap.get(key);
                fieldMap.set(key, stamp(member, mergeInherited(member, prev)))
            } else if (kind === 'getter' || kind === 'accessor') {
                const key  = `${member.static ? 'static:' : ''}${member.name}`,
                      prev = accessorMap.get(key);
                accessorMap.set(key, stamp(member, mergeInherited(member, prev)))
            } else if (kind === 'method') {
                const key  = `${member.static ? 'static:' : ''}${member.name}`,
                      prev = methodMap.get(key);
                methodMap.set(key, stamp(member, mergeInherited(member, prev)))
            } else if (kind === 'event') {
                eventMap.set(member.name, stamp(member))
            }
        }

        // Same-class mixins apply AFTER the class's own definitions (Neo.setupClass / applyMixins)
        for (const mixinEntry of getMixins(step)) {
            applyMixin(mixinEntry, step.id, new Set())
        }
    }

    // Recompute lifecycle hooks across effective instance methods
    const effectiveInstanceMethods = new Set(
        [...methodMap.values()].filter(m => !m.static).map(m => m.name)
    );

    for (const cfg of configMap.values()) {
        if (!cfg.reactive) {
            cfg.hooks = [];
            continue
        }

        const pascal = cfg.name.charAt(0).toUpperCase() + cfg.name.slice(1),
              hooks  = [];

        for (const prefix of ['beforeGet', 'beforeSet', 'afterSet']) {
            const candidate = `${prefix}${pascal}`;
            if (effectiveInstanceMethods.has(candidate)) {
                hooks.push(candidate)
            }
        }

        cfg.hooks = hooks
    }

    const sortByName = (a, b) => a.name.localeCompare(b.name) || Number(Boolean(a.static)) - Number(Boolean(b.static)),
          configs    = [...configMap.values()].map(decorate).sort(sortByName),
          fields     = [...fieldMap.values()].map(decorate).sort(sortByName),
          accessors  = [...accessorMap.values()].map(decorate).sort(sortByName),
          methods    = [...methodMap.values()].map(decorate).sort(sortByName),
          events     = [...eventMap.values()].map(decorate).sort(sortByName);

    return {
        accessors,
        allMixins,
        configs,
        events,
        fields,
        members: [...configs, ...fields, ...accessors, ...methods, ...events],
        methods
    }
}
