/**
 * @module Docs.preview.referenceSearch
 * @summary Pure lookup, label, and search-index traversal helpers for the API reference reader.
 */

export const kindLabels = {
    accessor      : 'Accessor',
    config        : 'Config',
    event         : 'Event',
    field         : 'Field',
    getter        : 'Getter',
    method        : 'Method',
    'static-field': 'Static field'
};

export const codeToKind = {
    a : 'accessor',
    c : 'config',
    e : 'event',
    f : 'field',
    g : 'getter',
    m : 'method',
    sf: 'static-field'
};

export const accessCodeMap = {
    p: 'public',
    r: 'protected',
    v: 'private'
};

/**
 * @summary Returns catalog IDs from the root to the immediate parent, stopping at missing or repeated classes.
 * @param {Map<String, Object>} catalogClasses Class index keyed by canonical ID.
 * @param {Object}              record         Class record or index entry.
 * @returns {String[]}
 */
export function getAncestorChain(catalogClasses, record) {
    let chain = [],
        seen  = new Set([record.id]);

    for (let entry = catalogClasses.get(record.parent); entry && !seen.has(entry.id); entry = catalogClasses.get(entry.parent)) {
        seen.add(entry.id);
        chain.push(entry.id)
    }

    return chain.reverse()
}

/**
 * @summary Lists immediate subclasses in alphabetical order by canonical ID.
 * @param {Map<String, Object>} catalogClasses Class index keyed by canonical ID.
 * @param {String}              classId        Parent class ID.
 * @returns {Object[]}
 */
export function getDirectSubclasses(catalogClasses, classId) {
    return [...catalogClasses.values()]
        .filter(entry => entry.parent === classId && entry.id !== classId)
        .sort((a, b) => a.id.localeCompare(b.id))
}

/**
 * @summary Distinguishes reactive configs from static configuration.
 * @param {Object} member Member descriptor.
 * @returns {String}
 */
export function kindLabel(member) {
    return member.reactive && member.kind === 'config' ? 'Reactive config' : kindLabels[member.kind] || member.kind
}

/**
 * @summary Rehydrates visible slots from an inline declaration index without duplicating them in cold JSON.
 * @param {Map<String, Object>} catalogClasses Class index map keyed by canonical class ID.
 * @param {Object|null}         entry          Class index entry.
 * @returns {Object[]}
 */
export function indexMembers(catalogClasses, entry) {
    let visited = new Set(),
        slots   = new Map();

    for (let owner = entry; owner && !visited.has(owner.id); owner = catalogClasses.get(owner.parent)) {
        visited.add(owner.id);
        for (let member of owner.members || []) {
            let key = member.kind + '/' + member.name;
            if (!slots.has(key)) slots.set(key, member)
        }
    }

    return [...slots.values()]
}

/**
 * @summary Tells whether a member is declared directly on the active class rather than inherited or mixed in.
 * @param {Object} member  Member descriptor.
 * @param {String} classId Active canonical class ID.
 * @returns {Boolean}
 */
export function isOwnMember(member, classId) {
    return !member?.declaringClass || member.declaringClass === classId
}

/**
 * @summary Partitions class members so own members always precede inherited and mixin members while preserving
 * relative alphabetical order inside each partition.
 * @param {Object[]} members Member descriptors for one class section.
 * @param {String}   classId Active canonical class ID.
 * @returns {Object[]}
 */
export function orderOwnMembersFirst(members, classId) {
    let own       = [],
        inherited = [];

    for (let member of members || []) {
        if (isOwnMember(member, classId)) {
            own.push(member)
        } else {
            inherited.push(member)
        }
    }

    return [...own, ...inherited]
}

/**
 * @summary Computes a relevance tier for a matching catalog class so exact class IDs rank first ahead of
 * short names, `ntype` aliases, prefixes, ID substrings, and prose-only summary hits.
 * @param {Object}   entry      Class index entry.
 * @param {String}   normalized Lowercased trimmed query.
 * @param {Function} matchesAll Predicate checking whether all query tokens appear in a string.
 * @returns {Number}
 */
function classMatchRank(entry, normalized, matchesAll) {
    let idLower    = entry.id.toLowerCase(),
        nameLower  = (entry.name || entry.id.split('.').pop()).toLowerCase(),
        ntypeLower = (entry.ntype || '').toLowerCase();

    if (idLower === normalized) return 0;
    if (nameLower === normalized || (ntypeLower && ntypeLower === normalized)) return 1;
    if (idLower.startsWith(normalized)) return 2;
    if (nameLower.startsWith(normalized) || (ntypeLower && ntypeLower.startsWith(normalized))) return 3;
    if (matchesAll(idLower + ' ' + ntypeLower)) return 4;

    return 5
}

/**
 * @summary Computes a relevance tier for a matching member entry.
 * @param {Object} member     Member match entry.
 * @param {String} normalized Lowercased trimmed query.
 * @returns {Number}
 */
function memberMatchRank(member, normalized) {
    let nameLower = String(member.name || '').toLowerCase();

    if (nameLower === normalized) return 0;
    if (nameLower.startsWith(normalized)) return 1;

    return 2
}

/**
 * @summary Identifies Engine `Neo.*` class IDs so core API symbols tie-break ahead of app/example classes.
 * @param {String} classId Canonical class identifier.
 * @returns {Boolean}
 */
function isEngineClassId(classId) {
    return classId === 'Neo' || classId.startsWith('Neo.')
}

/**
 * @summary Finds classes and members from `index.json` plus lazy `search.json` without fetching class shards,
 * ranking exact class-ID matches ahead of prefix, substring, and prose summary hits.
 * @param {Object}              params
 * @param {Object|null}         params.catalog
 * @param {Map<String, Object>} params.catalogClasses
 * @param {Function}            params.isVisibleMember
 * @param {String}              params.query
 * @param {Array|null}          params.searchEntries
 * @param {Boolean}             params.showProtected
 * @returns {Object[]}
 */
export function findReferenceMatches({catalog, catalogClasses, isVisibleMember, query, searchEntries, showProtected}) {
    let normalized = (query || '').trim().toLowerCase();

    if (!normalized || !catalog) return [];

    let classes      = catalog.classes || [],
        tokens       = normalized.split(/\s+/).filter(Boolean),
        matchesAll   = haystack => tokens.every(token => haystack.includes(token)),
        classMatches = classes
            .filter(entry => matchesAll((entry.id + ' ' + (entry.ntype || '') + ' ' + (entry.summary || '')).toLowerCase()))
            .map(entry => ({
                entry,
                rank: classMatchRank(entry, normalized, matchesAll)
            }))
            .sort((a, b) =>
                a.rank - b.rank ||
                Number(isEngineClassId(b.entry.id)) - Number(isEngineClassId(a.entry.id)) ||
                a.entry.id.length - b.entry.id.length ||
                a.entry.id.localeCompare(b.entry.id)
            )
            .map(({entry}) => ({classId: entry.id, kind: null, name: entry.id})),
        memberMatches = [];

    if (Array.isArray(searchEntries)) {
        let byClassIdx = new Map(),
            seen       = new Set(),
            pushTuple  = (classId, tuple) => {
                let [, kindCode, name, sourceKey, accCode, flags] = tuple,
                    access                                        = accessCodeMap[accCode] || 'public';

                if (access === 'private') return;
                if (access === 'protected' && !showProtected) return;

                let kind     = codeToKind[kindCode] || kindCode,
                    key      = classId + '#' + kind + '/' + name,
                    reactive = Boolean(flags & 1),
                    label    = reactive && kind === 'config' ? 'reactive config' : (kindLabels[kind] || kind).toLowerCase(),
                    haystack = (classId + ' ' + name + ' ' + (sourceKey || '') + ' ' + label).toLowerCase();

                if (!seen.has(key) && matchesAll(haystack)) {
                    seen.add(key);
                    memberMatches.push({access, classId, kind, name, reactive})
                }
            };

        for (let tuple of searchEntries) {
            let classIdx = tuple[0],
                entry    = classes[classIdx];

            if (!entry) continue;

            let bucket = byClassIdx.get(classIdx);
            if (!bucket) {
                bucket = [];
                byClassIdx.set(classIdx, bucket)
            }
            bucket.push(tuple);
            pushTuple(entry.id, tuple)
        }

        if (tokens.length > 1) {
            let classIndexById = new Map(classes.map((entry, idx) => [entry.id, idx]));

            for (let entry of classes) {
                let idLower = (entry.id + ' ' + (entry.ntype || '')).toLowerCase();
                if (!tokens.some(token => idLower.includes(token))) continue;

                let visited = new Set([entry.id]),
                    queue   = [];

                if (entry.parent) queue.push(entry.parent);
                for (let mixinId of entry.mixins || []) queue.push(mixinId);

                while (queue.length) {
                    let sourceId = queue.shift();
                    if (!sourceId || visited.has(sourceId)) continue;
                    visited.add(sourceId);

                    let srcIdx = classIndexById.get(sourceId);
                    if (srcIdx !== undefined) {
                        for (let tuple of byClassIdx.get(srcIdx) || []) {
                            pushTuple(entry.id, tuple)
                        }
                        let srcEntry = classes[srcIdx];
                        if (srcEntry?.parent) queue.push(srcEntry.parent);
                        for (let mixinId of srcEntry?.mixins || []) queue.push(mixinId)
                    }
                }
            }
        }
    } else {
        for (let entry of classes) {
            for (let member of indexMembers(catalogClasses, entry)) {
                let haystack = (entry.id + ' ' + member.name + ' ' + kindLabel(member)).toLowerCase();

                if (isVisibleMember(member) && matchesAll(haystack)) {
                    memberMatches.push({classId: entry.id, ...member})
                }
            }
        }
    }

    memberMatches.sort((a, b) =>
        memberMatchRank(a, normalized) - memberMatchRank(b, normalized) ||
        Number(isEngineClassId(b.classId)) - Number(isEngineClassId(a.classId))
    );

    return [...classMatches, ...memberMatches]
}

export const SEARCH_RESULT_LIMIT = 60;

/**
 * @summary Moves the highlighted search result with wraparound inside the visible rows.
 * @param {Object} params
 * @param {Number} params.current Highlighted row index.
 * @param {Number} params.count   Visible row count.
 * @param {String} params.key     Pressed key name.
 * @returns {Number}
 */
export function moveSearchIndex({current, count, key}) {
    let visible = Math.min(count, SEARCH_RESULT_LIMIT);

    if (!visible) return 0;

    let step = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0;

    return (Math.min(Math.max(current, 0), visible - 1) + step + visible) % visible
}

/**
 * @summary Tells whether a key press should jump focus into the search box.
 * @param {Object}      data DOM keydown event payload.
 * @param {Boolean}     [data.altKey]
 * @param {Boolean}     [data.ctrlKey]
 * @param {String}      data.key
 * @param {Boolean}     [data.metaKey]
 * @param {Object|null} [data.target]
 * @returns {Boolean}
 */
export function isSearchFocusKey({altKey, ctrlKey, key, metaKey, target}) {
    let tagName = String(target?.tagName || '').toLowerCase();

    return key === '/' && !altKey && !ctrlKey && !metaKey && !target?.isContentEditable &&
        !['input', 'select', 'textarea'].includes(tagName)
}
