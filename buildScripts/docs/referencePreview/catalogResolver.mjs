import {foldClassMembers}    from '../../../src/util/MemberFold.mjs';
import {buildTypeReferences} from './jsdocParser.mjs';

/**
 * @module buildScripts/docs/referencePreview/catalogResolver
 * @summary Disambiguates duplicate class declarations, resolves inheritance/mixin chains and
 * catalog-linked type references, and builds the sorted `class-hierarchy.json` map.
 */

/**
 * @summary Disambiguates colliding class records (e.g. duplicate childapp `LivePreview.MainContainer`
 * declarations) using each record's path-derived canonical ID while preserving `declaredClassName`
 * and recording a `duplicateClassName` diagnostic.
 * @param {Object[]} rawClasses
 * @returns {Object[]}
 */
function disambiguateCollisions(rawClasses) {
    const groups = new Map();

    for (const cls of rawClasses) {
        if (!groups.has(cls.id)) groups.set(cls.id, []);
        groups.get(cls.id).push(cls)
    }

    const usedIds    = new Set(),
          normalized = [];

    for (const cls of rawClasses) {
        const group = groups.get(cls.id);

        if (group.length === 1) {
            usedIds.add(cls.id);
            normalized.push(cls);
            continue
        }

        const declared  = cls.id;
        let   candidate = cls.pathClassName || declared;

        if (!candidate || candidate === declared || usedIds.has(candidate)) {
            let suffix = 2;
            while (usedIds.has(`${candidate || declared}__${suffix}`)) suffix++;
            candidate = `${candidate || declared}__${suffix}`
        }

        usedIds.add(candidate);

        const dotIdx    = candidate.lastIndexOf('.'),
              shortName = dotIdx > -1 ? candidate.slice(dotIdx + 1) : candidate,
              namespace = dotIdx > -1 ? candidate.slice(0, dotIdx) : '';

        normalized.push({
            ...cls,
            declaredClassName: declared,
            diagnostics      : [
                ...cls.diagnostics,
                {
                    code           : 'duplicateClassName',
                    declared,
                    disambiguatedId: candidate,
                    line           : cls.line,
                    message        : `Duplicate className '${declared}' across ${group.length} files; disambiguated to '${candidate}'`
                }
            ],
            id  : candidate,
            name: shortName,
            namespace
        })
    }

    return normalized
}

/**
 * @summary Normalizes a POSIX source path so `node_modules/neo.mjs/` and workspace-relative paths
 * resolve to the same lookup key.
 * @param {String|null|undefined} filePath
 * @returns {String}
 */
function normalizeSourceKey(filePath) {
    return String(filePath || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^node_modules\/neo\.mjs\//, '')
}

/**
 * @summary Canonicalizes `parent` and `mixinEntries` IDs against the actual class records extracted
 * from each imported file (`parentBinding.source` / `mixin.source`), independent of configured
 * `appNames` casing (e.g. `WebDesktop.view.apps.GlassGrid` vs path-derived `Webdesktop...`).
 * @param {Object[]} classes
 * @returns {Object[]}
 */
function canonicalizeBindingTargets(classes) {
    const bySource = new Map();

    const registerSource = (rawPath, cls) => {
        const key = normalizeSourceKey(rawPath);
        if (!key) {
            return
        }
        if (!bySource.has(key)) {
            bySource.set(key, [])
        }
        const bucket = bySource.get(key);
        if (!bucket.includes(cls)) {
            bucket.push(cls)
        }
    };

    for (const cls of classes) {
        registerSource(cls.srcPath, cls);
        registerSource(cls.repoPath, cls);
        registerSource(cls.source, cls)
    }

    const resolveTargetId = (sourcePath, symbol, fallbackId) => {
        const key        = normalizeSourceKey(sourcePath),
              candidates = key ? bySource.get(key) : null;

        if (!candidates?.length) {
            return null
        }
        if (candidates.length === 1) {
            return candidates[0].id
        }

        const matched = candidates.find(item => item.id === fallbackId || item.name === symbol);
        return matched ? matched.id : null
    };

    return classes.map(cls => {
        let parent = cls.parent;

        if (cls.parentBinding?.source) {
            const resolvedParent = resolveTargetId(cls.parentBinding.source, cls.parentBinding.symbol, cls.parent);
            if (resolvedParent) {
                parent = resolvedParent
            }
        }

        let   mixinsChanged = false;
        const mixinEntries  = (cls.mixinEntries || []).map(entry => {
            if (!entry?.source) {
                return entry
            }

            const resolvedMixin = resolveTargetId(entry.source, entry.symbol, entry.classId);
            if (resolvedMixin && resolvedMixin !== entry.classId) {
                mixinsChanged = true;
                return {...entry, classId: resolvedMixin}
            }

            return entry
        });

        if (parent === cls.parent && !mixinsChanged) {
            return cls
        }

        return {
            ...cls,
            mixinEntries,
            mixins: mixinEntries.map(entry => entry.classId),
            parent
        }
    })
}

/**
 * @summary Resolves inheritance chains (`parentState`, `ancestors`), `Neo.setupClass`-exact mixin
 * precedence, inherited reactivity, `overrides`, inherited `@event` blocks, lifecycle hooks,
 * duplicate childapp `className` disambiguation, and catalog-linked `typeReferences`.
 * @param {Object[]} rawClasses
 * @returns {Map<String, Object>} Resolved per-class normalized manifests keyed by canonical `id`.
 */
export function resolveClassCatalog(rawClasses) {
    const classes = canonicalizeBindingTargets(disambiguateCollisions(rawClasses)),
          byId    = new Map();

    for (const cls of classes) {
        byId.set(cls.id, cls)
    }

    const catalogIds = new Set(byId.keys()),
          resolved   = new Map();

    const getChainRootToLeaf = cls => {
        const chain = [],
              seen  = new Set();
        let current = cls;

        while (current && !seen.has(current.id)) {
            seen.add(current.id);
            chain.push(current);
            current = current.parent ? byId.get(current.parent) : null
        }

        return chain.reverse()
    };

    const decorateMember = member => {
        const out = {...member};
        if (typeof out.type === 'string' && out.type) {
            const refs = buildTypeReferences(out.type, catalogIds);
            if (refs.length > 0) out.typeReferences = refs
        }
        if (Array.isArray(out.params)) {
            out.params = out.params.map(p => {
                const refs = buildTypeReferences(p.type || '', catalogIds);
                return refs.length > 0 ? {...p, typeReferences: refs} : p
            })
        }
        if (Array.isArray(out.returns)) {
            out.returns = out.returns.map(r => {
                const refs = buildTypeReferences(r.type || '', catalogIds);
                return refs.length > 0 ? {...r, typeReferences: refs} : r
            })
        }
        if (Array.isArray(out.payload)) {
            out.payload = out.payload.map(p => {
                const refs = buildTypeReferences(p.type || '', catalogIds);
                return refs.length > 0 ? {...p, typeReferences: refs} : p
            })
        }
        if (Array.isArray(out.throws)) {
            out.throws = out.throws.map(t => {
                const refs = buildTypeReferences(t.type || '', catalogIds);
                return refs.length > 0 ? {...t, typeReferences: refs} : t
            })
        }
        return out
    };

    const sortByName = (a, b) => a.name.localeCompare(b.name) || Number(Boolean(a.static)) - Number(Boolean(b.static));

    for (const cls of classes) {
        const chain       = getChainRootToLeaf(cls),
              ancestors   = chain.slice(0, -1).reverse().map(c => c.id),
              parentState = !cls.parent ? 'root' : (byId.has(cls.parent) ? 'resolved' : 'external'),
              folded      = foldClassMembers({
                  chain,
                  decorate    : decorateMember,
                  getMembers  : item => [...item.configs, ...item.fields, ...item.accessors, ...item.methods, ...item.events],
                  getMixins   : item => item.mixinEntries,
                  resolveClass: id => byId.get(id)
              }),
              ownMembers  = [...cls.configs, ...cls.fields, ...cls.accessors, ...cls.methods, ...cls.events].map(member => decorateMember({
                  ...member,
                  declaringClass: cls.id,
                  id            : `${cls.id}#${member.kind}/${member.name}`,
                  provenance    : {declaringClass: cls.id, via: 'own'}
              })).sort(sortByName);

        const resolvedEventNames  = new Set(folded.events.map(e => e.name)),
              filteredDiagnostics = cls.diagnostics.filter(diag =>
                  diag.code !== 'fireSiteWithoutAuthoredEvent' || !resolvedEventNames.has(diag.event)
              );

        const {accessors, allMixins, configs, events, fields, members, methods} = folded;

        resolved.set(cls.id, {
            accessors,
            additionalThemeFiles: cls.additionalThemeFiles,
            ancestors,
            ...(cls.codeExamples?.length ? {codeExamples: cls.codeExamples} : {}),
            configs,
            ...(cls.declaredClassName ? {declaredClassName: cls.declaredClassName} : {}),
            ...(cls.deprecated ? {deprecated: cls.deprecated} : {}),
            description    : cls.description,
            descriptionHtml: cls.descriptionHtml,
            diagnostics    : filteredDiagnostics,
            directMixins   : cls.mixinEntries.map(m => m.classId),
            endLine        : cls.endLine,
            events,
            fields,
            id             : cls.id,
            isEngineSource : cls.isEngineSource,
            ...(cls.isModule ? {isModule: true} : {}),
            line         : cls.line,
            members,
            methods,
            mixins       : [...allMixins.values()].sort((a, b) => a.classId.localeCompare(b.classId)),
            name         : cls.name,
            namespace    : cls.namespace,
            ntype        : cls.ntype,
            ownMembers,
            parent       : cls.parent,
            parentBinding: cls.parentBinding,
            parentState,
            repoPath     : cls.repoPath,
            root         : cls.root,
            ...(cls.see?.length ? {see: cls.see} : {}),
            singleton: cls.singleton,
            source   : cls.source,
            srcPath  : cls.srcPath,
            summary  : cls.summary
        })
    }

    return resolved
}

/**
 * @summary Builds the sorted `className -> superClassName | null` map written to `docs/output/class-hierarchy.json`.
 *
 * Excludes `@module` entries (`Neo`, `Neo.config`), keeps all ES classes, `defineComponent`
 * components, and `@class` singletons (`EffectManager`, `StringFromVnode`), and retains an
 * unambiguous `declaredClassName` alias when disambiguated childapps share the same parent so
 * Knowledge Base `SourceParser` and `check-rendered-surfaces.mjs` resolve `static config.className`
 * at 100%.
 * @param {Map<String, Object>|Object[]} catalogOrClasses
 * @returns {Object<String, String|null>}
 */
export function buildClassHierarchy(catalogOrClasses) {
    const entries = catalogOrClasses instanceof Map
              ? [...catalogOrClasses.values()]
              : canonicalizeBindingTargets(disambiguateCollisions(catalogOrClasses)),
          rawHierarchy    = {},
          declaredParents = new Map();

    for (const cls of entries) {
        if (!cls?.id || cls.isModule || cls.id === 'Neo') continue;

        const parent = cls.parent || null;
        rawHierarchy[cls.id] = parent;

        if (cls.declaredClassName && cls.declaredClassName !== cls.id) {
            if (!declaredParents.has(cls.declaredClassName)) {
                declaredParents.set(cls.declaredClassName, new Set())
            }
            declaredParents.get(cls.declaredClassName).add(parent)
        }
    }

    for (const [declaredName, parents] of declaredParents.entries()) {
        if (!Object.hasOwn(rawHierarchy, declaredName) && parents.size === 1) {
            rawHierarchy[declaredName] = [...parents][0]
        }
    }

    const sorted = {};
    for (const key of Object.keys(rawHierarchy).sort()) {
        sorted[key] = rawHierarchy[key]
    }

    return sorted
}
