import {architecture}                                                   from './illustrations.mjs';
import {getAncestorChain, getDirectSubclasses, indexMembers, kindLabel} from './referenceSearch.mjs';

/**
 * @module Docs.preview.referenceRenderer
 * @summary Pure VDOM projection and source-link helpers for `Docs.preview.MainContainer`.
 */

export const SCHEMA_VERSION = 2;

/**
 * @summary Filters the six member sections while keeping ancestor and subclass navigation available.
 * @param {Object} reader Active `Docs.preview.MainContainer` instance.
 * @param {Object} record Active class manifest record.
 * @returns {Object[]}
 */
export function renderClass(reader, record) {
    let allMembers = reader.allClassMembers(record),
        kinds      = reader.activeMemberKinds,
        filter     = reader.memberFilter.trim(),
        query      = filter.toLowerCase(),
        matches    = text => String(text ?? '').toLowerCase().includes(query),
        filterFn   = m => reader.isVisibleMember(m) &&
            (reader.showInherited || !m.declaringClass || m.declaringClass === record.id) &&
            (!query || [m.name, m.summary, m.description, m.type].some(matches)),
        configs    = (record.configs   || allMembers.filter(m => m.kind === 'config')).filter(filterFn),
        fields     = (record.fields    || allMembers.filter(m => m.kind === 'field' || m.kind === 'static-field')).filter(filterFn),
        accessors  = (record.accessors || allMembers.filter(m => m.kind === 'getter' || m.kind === 'accessor')).filter(filterFn),
        methods    = (record.methods   || allMembers.filter(m => m.kind === 'method')).filter(filterFn),
        events     = (record.events    || allMembers.filter(m => m.kind === 'event')).filter(filterFn),
        ancestors  = getAncestorChain(reader.catalogClasses, record),
        parentName = record.parent || record.parentBinding?.symbol,
        themeHooks = reader.getClassThemeHooks(record).filter(hook => !query || matches(hook.name) || hook.roles?.some(matches)),
        section    = (kind, label, items, renderItem) => ({
            id  : reader.id + '__sec-' + kind,
            items,
            kind,
            renderItem,
            text: `${label} (${items.length})`
        }),
        groups     = [
            section('configs',    'Configs',     configs),
            section('fields',     'Fields',      fields),
            section('accessors',  'Accessors',   accessors),
            section('methods',    'Methods',     methods),
            section('events',     'Events',      events),
            section('themehooks', 'Theme Hooks', themeHooks, hook => ({
                tag: 'li',
                cls: ['member-card'],
                cn : [
                    {tag: 'code', text: hook.name},
                    ...(hook.roles?.length ? [{tag: 'small', text: '→ ' + hook.roles.join(', ')}] : []),
                    {tag: 'small', text: hook.className}
                ]
            }))
        ],
        visible    = groups.filter(sec => sec.items.length && (!kinds.size || kinds.has(sec.kind))),
        subclasses = getDirectSubclasses(reader.catalogClasses, record.id),
        sections   = [
            ...visible,
            ...(subclasses.length ? [{
                id        : reader.id + '__sec-subclasses',
                items     : subclasses,
                text      : `Subclasses (${subclasses.length})`,
                heading   : `Direct Subclasses (${subclasses.length})`,
                listCls   : 'subclass-list',
                renderItem: entry => ({
                    tag: 'li',
                    cn : [{tag: 'a', href: reader.classHref(entry.id), text: entry.id}]
                })
            }] : [])
        ],
        filterName = 'Filter members in ' + record.id,
        sourceNode = sourceLinkNode(reader, {line: record.line, record, sourcePath: record.source || record.repoPath});

    let intro = [
        {
            tag: 'p',
            cls: ['class-path'],
            cn : [
                {tag: 'a', href: reader.usesPathname ? '/docs' : '#/reference', text: 'API Reference'},
                {tag: 'span', 'aria-hidden': 'true', cls: ['fa-solid', 'fa-chevron-right']},
                {tag: 'span', text: record.namespace || record.root || 'API'}
            ]
        },
        {tag: 'h1', id: reader.headingId, tabindex: -1, text: record.id},
        ...(record.ntype || record.singleton ? [{
            cls: ['class-badges'],
            cn : [
                ...(record.ntype ? [{tag: 'span', cls: ['badge'], text: `ntype: ${record.ntype}`}] : []),
                ...(record.singleton ? [{tag: 'span', cls: ['badge', 'badge-accent'], text: 'singleton'}] : [])
            ]
        }] : []),
        ...(record.description ? [{tag: 'p', cls: ['summary'], cn: renderProse(reader, record.description)}] : []),
        ...(ancestors.length ? [{
            tag: 'p',
            cls: ['extends-line'],
            cn : [
                {tag: 'span', text: 'Extends '},
                ...ancestors.flatMap((id, index) => {
                    let link = {tag: 'a', href: reader.classHref(id), text: id};

                    return index ? [{tag: 'span', 'aria-hidden': 'true', text: ' → '}, link] : [link]
                })
            ]
        }] : parentName && parentName !== record.id ? [{
            tag: 'p',
            cls: ['extends-line'],
            cn : [{tag: 'span', text: 'Extends '}, {tag: 'code', text: parentName}]
        }] : []),
        ...(record.mixins?.length ? [{
            tag: 'p',
            cls: ['mixins-line'],
            cn : [
                {tag: 'span', text: 'Mixins: '},
                ...record.mixins.flatMap((mixin, idx) => {
                    let mixinId = typeof mixin === 'string' ? mixin : (mixin.classId || mixin.symbol),
                        node    = reader.catalogClasses.has(mixinId)
                            ? {tag: 'a', href: reader.classHref(mixinId), text: mixinId}
                            : {tag: 'code', text: mixinId};

                    return idx > 0 ? [{tag: 'span', text: ', '}, node] : [node]
                })
            ]
        }] : [])
    ], rail = [
        ...(sections.length ? [{
            tag         : 'nav',
            'aria-label': 'On this page',
            cls         : ['section-toc'],
            cn          : [
                {tag: 'span', text: 'On this page'},
                ...sections.map(sec => ({
                    tag         : 'button',
                    'aria-label': 'Jump to ' + sec.text,
                    cls         : ['section-jump'],
                    data        : {sectionTarget: sec.id},
                    text        : sec.text,
                    type        : 'button'
                }))
            ]
        }] : []),
        ...(sourceNode ? [{tag: 'nav', 'aria-label': 'Class source', cls: ['member-resources'], cn: [sourceNode]}] : [])
    ], items = [
        {
            cls: ['filter-line'],
            cn : [
                {
                    tag         : 'input',
                    id          : reader.memberFilterId,
                    'aria-label': filterName,
                    autocomplete: 'off',
                    cls         : ['member-filter-input'],
                    placeholder : filterName + '…',
                    type        : 'search',
                    value       : reader.memberFilter
                },
                {
                    cls: ['visibility-options'],
                    cn : [
                        {tag: 'button', 'aria-pressed': String(reader.showInherited), cls: ['inherited-toggle'], type: 'button', text: 'Show inherited'},
                        {tag: 'button', 'aria-pressed': String(reader.showProtected), cls: ['protected-toggle'], type: 'button', text: 'Show protected'}
                    ]
                }
            ]
        }, {
            role        : 'group',
            'aria-label': 'Filter by member kind',
            cls         : ['member-kinds'],
            cn          : groups.map(({kind, text}) => ({
                tag           : 'button',
                'aria-pressed': String(kinds.has(kind)),
                cls           : ['member-kind-chip'],
                data          : {kind},
                text,
                type          : 'button'
            }))
        },
        ...(!visible.length && (query || kinds.size) ? [{
            tag : 'p',
            role: 'status',
            text: query ? `No members match "${filter}"` : 'No members match the selected kinds'
        }, {
            tag : 'button',
            cls : ['member-filter-clear'],
            text: 'Clear filters',
            type: 'button'
        }] : []),
        ...sections.flatMap(sec => [
            {tag: 'h2', id: sec.id, cls: ['section-heading'], text: sec.heading || sec.text},
            {
                tag: 'ul',
                cls: [sec.listCls || 'member-cards'],
                cn : sec.items.map(sec.renderItem || (member => renderMemberCard(reader, record, member)))
            }
        ])
    ];

    return [
        {cls: ['class-intro'], cn: intro},
        {tag: 'aside', cls: ['class-rail'], cn: rail},
        {cls: ['class-items'], cn: items}
    ]
}

/**
 * @summary Renders a member in the context of the viewed class, including inherited members.
 * @param {Object} reader Active `Docs.preview.MainContainer` instance.
 * @param {Object} record Active class manifest record.
 * @param {Object} member Member descriptor.
 * @returns {Object}
 */
function renderMemberCard(reader, record, member) {
    let snippet = member.summary || (member.description ? member.description.split(/\n\s*\n/)[0] : '');

    return {
        tag: 'li',
        cls: ['member-card'],
        cn : [
            {
                cls: ['member-card-head'],
                cn : [
                    {tag: 'a', href: reader.memberHref(record.id, member), text: member.name},
                    ...(member.reactive && member.kind === 'config' ? [{tag: 'span', cls: ['badge', 'badge-accent'], text: 'reactive'}] : []),
                    ...(member.static ? [{tag: 'span', cls: ['badge'], text: 'static'}] : []),
                    ...(member.readOnly ? [{tag: 'span', cls: ['badge'], text: 'readonly'}] : []),
                    ...(member.declaringClass && member.declaringClass !== record.id
                        ? [{tag: 'span', cls: ['badge', 'badge-muted'], text: member.installedOn ? 'mixin' : 'inherited'}]
                        : [])
                ]
            },
            ...(member.type ? [{cls: ['member-card-type'], cn: [renderType(reader, member.type, member.typeReferences)]}] : []),
            ...(snippet ? [{tag: 'p', cls: ['member-card-summary'], cn: renderProse(reader, snippet)}] : [])
        ]
    }
}

/**
 * @summary Shows only descriptor facts the producer could resolve.
 * @param {Object|null} descriptor Config descriptor metadata.
 * @returns {Object[]}
 */
export function renderDescriptor(descriptor) {
    if (!descriptor) return [];

    let options = Object.entries(descriptor.options ?? {}),
        sources = descriptor.mergeFrom ?? [],
        rows    = [
            ...options.flatMap(([label, fact]) => [
                {tag: 'dt', text: label},
                {tag: 'dd', cn: [{tag: 'code', text: fact.state === 'literal' ? JSON.stringify(fact.value) : fact.state === 'callable' ? 'Callable' : 'Unresolved'}]}
            ]),
            ...sources.flatMap(({path, source}) => [
                {tag: 'dt', cn: [{tag: 'code', text: path.join('.')}]},
                {tag: 'dd', cn: [{tag: 'code', text: source.state === 'literal' ? String(source.value) : 'Unresolved'}]}
            ])
        ];

    return rows.length ? [{tag: 'h2', text: 'Descriptor'}, {tag: 'dl', cls: ['facts'], cn: rows}] : []
}

/**
 * @summary Renders the API Reference landing overview when no class is selected.
 * @param {Object} reader Active `Docs.preview.MainContainer` instance.
 * @returns {Object[]}
 */
export function renderLanding(reader) {
    let counts   = reader.catalog?.counts,
        overview = [
            ['Neo.button.Base',     'Buttons',       'circle-dot',        'Use icons, menus and click handlers.'],
            ['Neo.grid.Container',  'Data grids',    'table-cells',       'Build tables with columns, sorting and editing.'],
            ['Neo.data.Store',      'Stores',        'database',          'Load, filter and update records.'],
            ['Neo.component.Base',  'Components',    'cube',              'Create a view and handle its lifecycle.'],
            ['Neo.container.Base',  'Containers',    'layer-group',       'Arrange children and manage their layout.'],
            ['Neo.state.Provider',  'State',         'diagram-project',   'Bind views to shared data and formulas.'],
            ['Neo.core.Base',       'Class system',  'code',              'Define configs, hooks and inheritance.'],
            ['Neo.button.Split',    'Split buttons', 'square-caret-down', 'Pair a primary action with a menu.'],
            ['Neo.grid.View',       'Grid views',    'grip',              'Render and navigate rows and cells.']
        ].filter(([id]) => reader.catalogClasses.has(id));

    return [
        {
            cls: ['docs-hero'],
            cn : [
                {tag: 'img', cls: ['hero-plate'], alt: '', src: architecture},
                {tag: 'h1', id: reader.headingId, tabindex: -1, cn: [{tag: 'span', text: 'Neo.mjs '}, {tag: 'span', text: 'API Reference'}]},
                {tag: 'p', text: 'Explore classes, trace inheritance and find the members you need.'},
                ...(counts ? [{
                    cls: ['landing-stats'],
                    cn : ['classes', 'configs', 'methods', 'events'].map(key => ({
                        cls: ['stat-card'],
                        cn : [
                            {tag: 'strong', text: (counts[key] ?? 0).toLocaleString('en-US')},
                            {tag: 'span', text: key[0].toUpperCase() + key.slice(1)}
                        ]
                    }))
                }] : [])
            ]
        },
        ...(overview.length ? [
            {tag: 'h2', cls: ['entry-heading'], text: 'Explore by topic'},
            {tag: 'ul', cls: ['landing-grid'], cn: overview.map(([id, name, icon, intro]) => ({
                tag: 'li', cls: ['landing-card'], cn: [
                    {tag: 'a', href: reader.classHref(id), cn: [
                        {tag: 'span', 'aria-hidden': 'true', cls: ['topic-icon', 'fa-solid', 'fa-' + icon]},
                        {tag: 'span', 'aria-hidden': 'true', cls: ['topic-arrow', 'fa-solid', 'fa-arrow-right']},
                        {tag: 'strong', text: name},
                        {tag: 'code', text: id},
                        {tag: 'span', cls: ['topic-intro'], text: intro}
                    ]}
                ]
            }))}
        ] : [])
    ]
}

/**
 * @summary Renders a selected member's API facts, provenance, and verified/unverified Source link.
 * @param {Object} reader Active `Docs.preview.MainContainer` instance.
 * @returns {Object[]}
 */
export function renderMember(reader) {
    let {catalog, currentClass, currentMember: member, error} = reader;

    if (error) {
        return [{tag: 'p', role: 'alert', text: error}]
    }

    if (!catalog) {
        return [{tag: 'p', role: 'status', text: 'Loading reference…'}]
    }

    if (!currentClass) {
        return renderLanding(reader)
    }

    if (!member) {
        return renderClass(reader, currentClass)
    }

    let inherited     = Boolean(member.declaringClass && member.declaringClass !== currentClass.id),
        fromMixin     = Boolean(member.installedOn && member.installedOn !== member.declaringClass),
        type          = Array.isArray(member.type) ? member.type.join(' | ') : member.type,
        parameters    = member.kind === 'method' ? member.params ?? member.payload : member.payload,
        defaultState  = member.default?.state,
        sourceNode    = sourceLinkNode(reader, {line: member.source?.line, member, record: currentClass, sourcePath: member.source?.path}),
        memberExample = currentClass.examples?.[0]?.path,
        payload       = parameters || [];

    return [
        {tag: 'p', cls: ['class-path'], cn: [{tag: 'a', href: reader.classHref(currentClass.id), text: currentClass.id}]},
        {tag: 'h1', id: reader.headingId, tabindex: -1, text: member.name},
        {tag: 'p', cls: ['member-kind'], text: kindLabel(member)},
        ...(member.description ? [{tag: 'p', cls: ['summary'], cn: renderProse(reader, member.description)}] : []),
        {tag: 'dl', cls: ['facts'], cn: [
            ...(member.signature ? [{tag: 'dt', text: 'Signature'}, {tag: 'dd', cn: [{tag: 'code', text: member.signature}]}] : []),
            ...(type ? [{tag: 'dt', text: 'Type'}, {tag: 'dd', cls: ['reference-type'], cn: [renderType(reader, type, member.typeReferences)]}] : []),
            ...(member.readOnly ? [{tag: 'dt', text: 'Mutability'}, {tag: 'dd', text: 'Read only'}] : []),
            ...(member.overrides ? [{tag: 'dt', text: 'Overrides'}, {tag: 'dd', cn: [
                {tag: 'a', href: reader.memberHref(member.overrides, member), text: member.overrides}
            ]}] : []),
            ...(defaultState === 'literal' ? [{tag: 'dt', text: 'Default'}, {
                tag: 'dd', cn: [{tag: 'code', text: JSON.stringify(member.default.value)}]
            }] : []),
            ...(defaultState === 'computed' ? [{tag: 'dt', text: 'Value'}, {tag: 'dd', text: 'Computed at runtime'}] : []),
            ...(defaultState === 'unresolved' ? [{tag: 'dt', text: 'Default'}, {tag: 'dd', text: 'Unresolved from source'}] : []),
            ...(member.access && member.access !== 'public' ? [{tag: 'dt', text: 'Access'}, {
                tag: 'dd', text: member.access
            }] : []),
            {tag: 'dt', text: fromMixin ? 'From mixin' : inherited ? 'Inherited from' : 'Declared in'},
            {tag: 'dd', cn: inherited
                ? [{tag: 'a', href: reader.memberHref(member.declaringClass, member), text: member.declaringClass}]
                : [{tag: 'code', text: member.declaringClass || currentClass.id}]},
            ...(fromMixin ? [
                {tag: 'dt', text: 'Installed on'},
                {tag: 'dd', cn: currentClass.id === member.installedOn
                    ? [{tag: 'code', text: member.installedOn}]
                    : [{tag: 'a', href: reader.memberHref(member.installedOn, member), text: member.installedOn}]}
            ] : [])
        ]},
        ...(member.hooks?.length ? [{tag: 'h2', text: 'Lifecycle hooks'}, {tag: 'ul', cn: member.hooks.map(hook => ({tag: 'li', cn: [{tag: 'code', text: hook}]}))}] : []),
        ...renderDescriptor(member.descriptor),
        ...(member.eventProvenance ? [{tag: 'p', cls: ['event-origin'], text: member.eventProvenance.placement === 'inline'
            ? 'Inline event comment in ' + member.eventProvenance.method
            : 'File-tail event comment'}] : []),
        ...(payload.length ? [
            {tag: 'h2', text: member.kind === 'event' ? 'Event payload' : 'Parameters'},
            {tag: 'dl', cls: ['payload'], cn: payload.flatMap(field => [
                {tag: 'dt', cn: [{tag: 'code', text: field.name}, ...(field.type ? [{tag: 'small', cn: [renderType(reader, field.type, field.typeReferences)]}] : [])]},
                {tag: 'dd', cn: renderProse(reader, field.description || '—')}
            ])}
        ] : []),
        ...(member.returns?.length ? [{tag: 'h2', text: 'Returns'}, {tag: 'ul', cn: member.returns.map(result => ({tag: 'li', cn: [
            renderType(reader, result.type, result.typeReferences), ...(result.description ? [{tag: 'span', cn: renderProse(reader, ' ' + result.description)}] : [])
        ]}))}] : []),
        {tag: 'nav', 'aria-label': 'Related resources', cls: ['member-resources'], cn: [
            ...(sourceNode ? [sourceNode] : []),
            ...(memberExample ? [{tag: 'a', ...reader.exampleLink(memberExample)}] : [])
        ]}
    ]
}

/**
 * @summary Renders comment links and inline code as text or known reference routes.
 * @param {Object} reader Active `Docs.preview.MainContainer` instance.
 * @param {String} text   Authored markdown/JSDoc prose.
 * @returns {Object[]}
 */
export function renderProse(reader, text) {
    let start = 0,
        nodes = [];

    for (let match of text.matchAll(/\{@link\s+([^|\s}]+)(?:\s*\|\s*([^}]+)|\s+([^}]+))?\}|\x60([^\x60\n]+)\x60/g)) {
        let [full, target, pipeLabel, spaceLabel, code] = match;
        if (match.index > start) nodes.push({tag: 'span', text: text.slice(start, match.index)});

        if (code) {
            nodes.push({tag: 'code', text: code})
        } else {
            let [owner, memberId] = target.split('#'),
                entry             = reader.catalogClasses.get(owner || reader.currentClass?.id),
                member            = memberId && indexMembers(reader.catalogClasses, entry).find(item => item.name === memberId),
                label             = pipeLabel || spaceLabel || target;

            nodes.push(member
                ? {tag: 'a', href: reader.memberHref(entry.id, member), text: label}
                : entry && !memberId ? {tag: 'a', href: reader.classHref(entry.id), text: label} : {tag: 'code', text: label})
        }

        start = match.index + full.length
    }

    if (start < text.length) nodes.push({tag: 'span', text: text.slice(start)});

    return nodes
}

/**
 * @summary Renders search results (capped cleanly at 60 rows for instant UI responsiveness).
 * @param {Object}   reader  Active `Docs.preview.MainContainer` instance.
 * @param {Object[]} results Ranked search results.
 * @returns {Object[]}
 */
export function renderSearch(reader, results) {
    let visible = results.slice(0, 60);

    return [
        {tag: 'h2', text: 'Search results'},
        {tag: 'p', 'aria-live': 'polite', cls: ['result-count'], text: results.length === 1 ? '1 match' : results.length + ' matches'},
        ...visible.map(result => ({
            tag : 'a',
            cls : ['result-link'],
            href: reader.resultHref(result),
            cn  : [
                {tag: 'span', text: result.name},
                {tag: 'small', text: result.kind ? result.classId : 'Class'}
            ]
        }))
    ]
}

/**
 * @summary Links known classes using producer-supplied spans without parsing type syntax in the reader.
 * @param {Object}   reader          Active `Docs.preview.MainContainer` instance.
 * @param {String}   text            Authored type expression text.
 * @param {Object[]} [references=[]] Producer-supplied class-reference spans.
 * @returns {Object}
 */
export function renderType(reader, text, references=[]) {
    let start = 0,
        nodes = [];

    for (let {start: offset, end, classId} of references) {
        if (offset < start || end <= offset || end > text.length ||
            !reader.catalogClasses.has(classId) || text.slice(offset, end) !== classId) continue;

        if (offset > start) nodes.push({tag: 'span', text: text.slice(start, offset)});
        nodes.push({tag: 'a', href: reader.classHref(classId), text: classId});
        start = end
    }

    if (!nodes.length) return {tag: 'code', text};
    if (start < text.length) nodes.push({tag: 'span', text: text.slice(start)});

    return {tag: 'code', cn: nodes}
}

/**
 * @summary Builds a GitHub blob link for verified Engine sources (requiring a 40-char commit SHA
 * and `sha256:` package digest), a local workspace file link for workspace-owned classes, or an
 * explicit unverified source badge whenever Engine provenance fails verification.
 * @param {Object}      reader             Active `Docs.preview.MainContainer` instance.
 * @param {Object}      data
 * @param {Object|null} [data.member=null] Active member descriptor (carries declaring shard provenance when inherited).
 * @param {Object}      data.record        Active class manifest record.
 * @param {String|null} data.sourcePath    Engine- or workspace-relative POSIX file path.
 * @param {Number|null} [data.line=null]   Optional 1-based declaration line number.
 * @returns {Object|null}
 */
export function sourceLinkNode(reader, {line=null, member=null, record, sourcePath}) {
    if (!sourcePath) return null;

    let isEngine = member?.declaringIsEngineSource ?? record?.isEngineSource,
        rev      = member?.declaringSourceRevision ?? record?.sourceRevision,
        cleanRel = String(sourcePath).replace(/^node_modules\/neo\.mjs\//, '').replace(/^\/+/, ''),
        linePart = line ? `#L${line}` : '';

    if (isEngine === false) {
        let safeRel = cleanRel && !cleanRel.includes('..') && !/^[a-z][a-z0-9+.-]*:/i.test(cleanRel);

        if (safeRel) {
            let basePath = reader.referenceOutputBase?.pathname || '/',
                rootPath = basePath
                    .replace(/docs\/output\/(?:reference-preview\/)?$/, '')
                    .replace(/dist\/(?:development|production|esm)\/$/, '');

            return {
                tag : 'a',
                href: `${rootPath}${cleanRel}${linePart}`,
                text: 'Source'
            }
        }
    }

    let commit   = typeof rev?.commit === 'string' && /^[0-9a-f]{40}$/i.test(rev.commit) ? rev.commit : null,
        digestOk = typeof rev?.packageDigest === 'string' && /^sha256:[0-9a-f]{64}$/i.test(rev.packageDigest),
        verified = Boolean(rev && rev.status === 'verified' && commit && digestOk && isEngine !== false),
        repoUrl  = rev?.repoUrl || 'https://github.com/neomjs/neo';

    if (verified && commit) {
        return {
            tag : 'a',
            href: `${repoUrl}/blob/${commit}/${cleanRel}${linePart}`,
            text: 'Source'
        }
    }

    return {
        tag                 : 'span',
        cls                 : ['source-unverified'],
        'data-source-status': 'unverified',
        text                : `Source unverified (${cleanRel}${linePart})`
    }
}
