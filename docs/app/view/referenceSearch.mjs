/**
 * @module Docs.view.referenceSearch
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
 * @summary Lists immediate subclasses inside the reference's scope in alphabetical order by canonical ID.
 * @param {Map<String, Object>} catalogClasses Class index keyed by canonical ID.
 * @param {String}              classId        Parent class ID.
 * @returns {Object[]}
 */
export function getDirectSubclasses(catalogClasses, classId) {
    return [...catalogClasses.values()]
        .filter(entry => entry.parent === classId && entry.id !== classId && isListedClass(entry))
        .sort((a, b) => a.id.localeCompare(b.id))
}

/**
 * @summary Decides which classes the reference counts, lists and finds: the Engine's own API and, inside a workspace,
 * the classes of the workspace. The Engine's apps stay in the catalog, so their pages keep working by address.
 * @param {Object} entry Class index entry.
 * @returns {Boolean}
 */
export function isListedClass(entry) {
    return entry.root === 'src' || !entry.isEngineSource
}

/**
 * @summary Distinguishes reactive configs from static configuration, and the members of a class from those of its instances.
 * @param {Object} member Member descriptor.
 * @returns {String}
 */
export function kindLabel({kind, reactive, static: isStatic}) {
    if (kind === 'config' && reactive) return 'Reactive config';

    let label = kindLabels[kind] || kind;

    return isStatic && kind !== 'static-field' ? 'Static ' + label.toLowerCase() : label
}

/**
 * @summary Names the kind of a member in its route. A static member may share its name and kind with an instance member,
 * now or in a later version, so its route always says `static`.
 * @param {Object} member Member descriptor.
 * @returns {String}
 */
export function routeKind(member) {
    return member.static ? 'static' : member.kind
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
 * @summary Shortest query token that typo correction considers. Shorter tokens are too ambiguous to correct
 * without flooding results with unrelated classes.
 * @type {Number}
 */
export const FUZZY_MIN_TOKEN_LENGTH = 4;

/**
 * @summary Caps how many corrected queries one typo query expands into.
 * @type {Number}
 */
const FUZZY_MAX_QUERIES = 6;

const fuzzyClassVocabCache  = new WeakMap(),
      fuzzyMemberVocabCache = new WeakMap();

/**
 * @summary Computes the optimal string alignment distance (Levenshtein plus adjacent transpositions), stopping early
 * once the distance exceeds `max`.
 * @param {String} a
 * @param {String} b
 * @param {Number} max Largest distance of interest.
 * @returns {Number} The distance, or `max + 1` when it is larger than `max`.
 */
export function editDistance(a, b, max) {
    if (a === b) return 0;
    if (Math.abs(a.length - b.length) > max) return max + 1;

    let prevPrev = null,
        prev     = Array.from({length: b.length + 1}, (_, idx) => idx),
        i, j, current, rowMin;

    for (i = 1; i <= a.length; i++) {
        current = [i];
        rowMin  = i;

        for (j = 1; j <= b.length; j++) {
            let cost  = a[i - 1] === b[j - 1] ? 0 : 1,
                value = Math.min(prev[j] + 1, current[j - 1] + 1, prev[j - 1] + cost);

            if (prevPrev && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
                value = Math.min(value, prevPrev[j - 2] + 1)
            }

            current[j] = value;
            if (value < rowMin) rowMin = value
        }

        if (rowMin > max) return max + 1;

        prevPrev = prev;
        prev     = current
    }

    return Math.min(prev[b.length], max + 1)
}

/**
 * @summary Splits an identifier into lowercase search words: the whole value, its `.`, `-`, `_` and whitespace
 * segments, and the camelCase parts of each segment (`Neo.form.field.TextField` gives `textfield`, `text`, `field`).
 * @param {String} value
 * @param {Set<String>} target Set that receives the words.
 */
function addSearchWords(value, target) {
    if (!value) return;

    let text = String(value);

    target.add(text.toLowerCase());

    for (let segment of text.split(/[.\-_\s]+/)) {
        if (!segment) continue;
        target.add(segment.toLowerCase());

        for (let part of segment.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/)) {
            part && target.add(part.toLowerCase())
        }
    }
}

/**
 * @summary Builds (and caches per catalog and per `search.json` payload) the words that typo correction may
 * suggest: class ID segments, `ntype` aliases, and member names of the classes inside the reference's scope.
 * @param {Object[]}   classes       `index.json` class entries.
 * @param {Array|null} searchEntries Lazy `search.json` tuples, if loaded.
 * @returns {String[]}
 */
function getFuzzyVocabulary(classes, searchEntries) {
    let classWords = fuzzyClassVocabCache.get(classes);

    if (!classWords) {
        let words = new Set();

        for (let entry of classes) {
            if (!isListedClass(entry)) continue;

            addSearchWords(entry.id, words);
            addSearchWords(entry.name, words);
            addSearchWords(entry.ntype, words)
        }

        classWords = [...words];
        fuzzyClassVocabCache.set(classes, classWords)
    }

    if (!Array.isArray(searchEntries)) return classWords;

    let allWords = fuzzyMemberVocabCache.get(searchEntries);

    if (!allWords) {
        let words = new Set(classWords);

        for (let tuple of searchEntries) {
            let entry = classes[tuple[0]];
            entry && isListedClass(entry) && addSearchWords(tuple[2], words)
        }

        allWords = [...words];
        fuzzyMemberVocabCache.set(searchEntries, allWords)
    }

    return allWords
}

/**
 * @summary Suggests the closest known words for a typo. Tokens shorter than `FUZZY_MIN_TOKEN_LENGTH`, and tokens
 * already contained in a known word, are left alone. Allows one edit, or two for tokens of 8+ characters.
 * @param {String}   token      Lowercase query token without dots.
 * @param {String[]} vocabulary Known lowercase words.
 * @returns {String[]|null} The closest words, or `null` when the token needs no (or has no) correction.
 */
export function suggestCorrections(token, vocabulary) {
    if (token.length < FUZZY_MIN_TOKEN_LENGTH) return null;

    let max       = token.length >= 8 ? 2 : 1,
        best      = max + 1,
        bestWords = [];

    for (let word of vocabulary) {
        if (word.includes(token)) return null;
        if (word.length < FUZZY_MIN_TOKEN_LENGTH - 1 || Math.abs(word.length - token.length) > max) continue;

        let distance = editDistance(token, word, Math.min(max, best));

        if (distance < best) {
            best      = distance;
            bestWords = [word]
        } else if (distance === best && distance <= max) {
            bestWords.push(word)
        }
    }

    return bestWords.length ? bestWords.sort() : null
}

/**
 * @summary Rewrites a query whose tokens contain typos into corrected queries, one per combination of closest
 * words (capped at `FUZZY_MAX_QUERIES`). Dotted tokens such as `neo.buton` are corrected segment by segment.
 * @param {String[]} tokens     Lowercase query tokens.
 * @param {String[]} vocabulary Known lowercase words.
 * @returns {String[]} Corrected queries; empty when nothing was corrected.
 */
export function correctQuery(tokens, vocabulary) {
    let corrected = false,
        options   = tokens.map(token => {
            let partOptions = token.split('.').map(part => {
                let suggestions = suggestCorrections(part, vocabulary);

                if (suggestions) {
                    corrected = true;
                    return suggestions
                }

                return [part]
            });

            return partOptions.reduce(
                (acc, choices) => acc.flatMap(prefix => choices.map(choice => prefix === null ? choice : prefix + '.' + choice)),
                [null]
            )
        });

    if (!corrected) return [];

    return options
        .reduce((acc, choices) => acc.flatMap(prefix => choices.map(choice => prefix ? prefix + ' ' + choice : choice)), [''])
        .slice(0, FUZZY_MAX_QUERIES)
}

/**
 * @summary Builds a stable identity for a search result row so typo results never repeat exact results.
 * @param {Object} match
 * @returns {String}
 */
function matchKey(match) {
    return match.classId + '#' + (match.kind ? routeKind(match) : '') + '/' + match.name
}

/**
 * @summary Finds classes and members from `index.json` plus lazy `search.json` without fetching class shards,
 * ranking exact class-ID matches ahead of prefix, substring, and prose summary hits. A class outside the reference's
 * scope is found by its complete ID only.
 *
 * When the exact pass finds no class, typo tokens (`buton`, `gird`, `containr`) are corrected to the closest known
 * class, `ntype`, or member words, and the corrected query's matches are appended after every exact match, so
 * exact, prefix, and Engine-first results always rank first.
 * @param {Object}      params
 * @param {Object|null} params.catalog
 * @param {Boolean}     [params.fuzzy=true] Set to `false` to skip typo correction.
 * @param {String}      params.query
 * @param {Array|null}  params.searchEntries
 * @param {Boolean}     params.showProtected
 * @returns {Object[]}
 */
export function findReferenceMatches({catalog, fuzzy = true, query, searchEntries, showProtected}) {
    let normalized = (query || '').trim().toLowerCase();

    if (!normalized || !catalog) return [];

    let classes      = catalog.classes || [],
        tokens       = normalized.split(/\s+/).filter(Boolean),
        matchesAll   = haystack => tokens.every(token => haystack.includes(token)),
        // search.json names a class by its position in the catalog, so the catalog itself keeps every class
        found        = new Set(classes.filter(entry => isListedClass(entry) || entry.id.toLowerCase() === normalized)),
        classMatches = [...found]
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

                let member = {
                        access,
                        classId,
                        kind    : codeToKind[kindCode] || kindCode,
                        name,
                        reactive: Boolean(flags & 1),
                        static  : Boolean(flags & 2)
                    },
                    key      = classId + '#' + routeKind(member) + '/' + name,
                    haystack = (classId + ' ' + name + ' ' + (sourceKey || '') + ' ' + kindLabel(member)).toLowerCase();

                if (!seen.has(key) && matchesAll(haystack)) {
                    seen.add(key);
                    memberMatches.push(member)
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
            found.has(entry) && pushTuple(entry.id, tuple)
        }

        if (tokens.length > 1) {
            let classIndexById = new Map(classes.map((entry, idx) => [entry.id, idx]));

            for (let entry of found) {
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
    }

    memberMatches.sort((a, b) =>
        memberMatchRank(a, normalized) - memberMatchRank(b, normalized) ||
        Number(isEngineClassId(b.classId)) - Number(isEngineClassId(a.classId))
    );

    let results = [...classMatches, ...memberMatches];

    if (fuzzy && !classMatches.length) {
        let seen = new Set(results.map(matchKey));

        for (let correctedQuery of correctQuery(tokens, getFuzzyVocabulary(classes, searchEntries))) {
            let fuzzyMatches = findReferenceMatches({catalog, fuzzy: false, query: correctedQuery, searchEntries, showProtected});

            for (let match of fuzzyMatches) {
                let key = matchKey(match);

                if (!seen.has(key)) {
                    seen.add(key);
                    results.push(match)
                }
            }
        }
    }

    return results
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
