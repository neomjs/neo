import {architecture}           from './illustrations.mjs';
import {renderPractice}         from './practiceLinks.mjs';
import {referenceLandingTopics} from './referenceLandingTopics.mjs';
import {
    hasBlockMarkdown,
    renderCodeBlock,
    renderCodeExamples,
    renderDeprecationNotice,
    renderInlineProse,
    renderMarkdown,
    renderSeeAlso
} from './referenceMarkdown.mjs';
import {
    SEARCH_RESULT_LIMIT,
    getAncestorChain,
    getDirectSubclasses,
    isOwnMember,
    kindLabel,
    orderOwnMembersFirst,
    routeKind
} from './referenceSearch.mjs';

/**
 * @module Docs.view.referenceRenderer
 * @summary Pure VDOM projection and source-link helpers for `Docs.view.MainContainer`.
 */

export const SCHEMA_VERSION = 2;

/**
 * @summary Gives every node without an id one made of its parent's id and its position. A page which is rendered
 * again then keeps its nodes, and only what differs reaches the DOM.
 *
 * A functional component counts through its whole tree instead (`generateIds()`). On a page, one node which appears in
 * the head would then rename the filter and the lists below it.
 * @param {Object} node The root of a tree, with an id.
 */
export function assignIds({cn=[], id}) {
    cn.forEach((child, index) => {
        if (!child.componentId) {
            child.id ??= `${id}__${index}`;
            assignIds(child)
        }
    })
}

/**
 * @summary Accepts only canonical example directories from the generated class index.
 * @param {Object} record Current class manifest.
 * @returns {Object[]}
 */
export function classExamples(record) {
    return Array.isArray(record.examples)
        ? record.examples.filter(entry => typeof entry?.path === 'string' && /^examples\/(?:[\w$-]+\/)+index\.html$/.test(entry.path))
        : []
}

/**
 * @summary Names an example which is about another class: it says whose it is.
 * @param {String} of Id of the class the example is about.
 * @returns {String}
 */
function borrowedExampleName(of) {
    return `the ${of.replace(/^Neo\./, '')} example`
}

/**
 * @summary Finds the control with which a visitor changes a config or a class field of the running example.
 * @param {Object} reader Active reader.
 * @param {Object} member Member descriptor.
 * @returns {Object|undefined} An entry of the example's `configs`
 */
function findControl(reader, {kind, name}) {
    let [stage] = reader.article.items;

    return ['config', 'field'].includes(kind) ? stage?.configs.find(config => config.name === name) : undefined
}

/**
 * @summary Folds a long row of example links after its third one, so the first config stays on the first screen.
 * @param {String}   id    Differs per class, so the next class starts folded.
 * @param {Object[]} links
 * @returns {Object[]}
 */
function foldExampleLinks(id, links) {
    return links.length < 5 ? links : [...links.slice(0, 3), {
        tag: 'details',
        id,
        cls: ['more-examples'],
        cn : [{tag: 'summary', text: `${links.length - 3} more examples`}, ...links.slice(3)]
    }]
}

/**
 * @summary Renders the code which creates the component on the stage, beside it or folded below it.
 * @param {Object}                 reader Active reader.
 * @param {Docs.view.ExampleStage} stage
 * @returns {Object}
 */
function renderExampleCode(reader, {controls}) {
    return {
        tag: 'details',
        cls: ['stage-code'],
        cn : [
            {tag: 'summary', text: 'Code'},
            ...(controls ? [renderCodeBlock(reader, {lang: 'javascript', ...controls.getCode()})] : [])
        ]
    }
}

/**
 * @summary Renders the links to the examples of a class, below a bar with the first one running where this host can
 * show it.
 * @param {Object} reader Active reader.
 * @param {Object} record Class record.
 * @returns {Object[]}
 */
function renderExamples(reader, record) {
    let examples = classExamples(record);

    if (!examples.length) return [];

    let {article} = reader,
        [{of}]    = examples,
        [stage]   = article.items,
        popout    = stage?.getPlugin?.('popout'),
        sharing   = stage?.getExperimentRecipe?.(),
        status    = sharing?.unsupported ? 'Some changed settings cannot be shared.' : stage?.experimentStatus || '',
        liveText  = status === 'Shared configuration restored.' ? 'Shared' : of ? `Live: ${of.replace(/^Neo\./, '')}` : 'Live',
        linkText  = ({title}, index) => index === 0 && stage || examples.length === 1 && !of ? 'Open example' :
            of ? `Open ${borrowedExampleName(of)}` : title,
        navigation = {
            tag         : 'nav',
            'aria-label': 'Examples',
            cls         : ['class-examples'],
            cn          : foldExampleLinks(`${reader.id}__examples-${record.id}`, examples.map((example, index) => ({
                tag   : 'a',
                cls   : ['example-link'],
                href  : reader.exampleLink(example.path).href,
                target: '_blank',
                rel   : 'noopener',
                cn    : [
                    {tag: 'span', text: linkText(example, index)},
                    {tag: 'span', 'aria-hidden': 'true', cls: ['fa-solid', 'fa-arrow-up-right-from-square']}
                ]
            })))
        };

    return stage ? [{
        cls: ['stage-dock'],
        cn : [{
            tag         : 'section',
            'aria-label': 'Live example',
            cls         : ['class-stage'],
            cn          : [{
                cls: ['stage-bar'],
                cn : [
                    {tag: 'span', cls: ['stage-live'], text: liveText},
                    {tag: 'button', 'aria-label': 'Reset the example', cls: ['stage-button', 'stage-reset'], text: 'Reset', type: 'button'},
                    ...(sharing?.recipe ? [{
                        tag         : 'button',
                        'aria-label': 'Copy experiment link',
                        cls         : ['stage-button', 'stage-copy-experiment'],
                        text        : status === 'Experiment link copied.' ? 'Copied' : status === 'The experiment link could not be copied.' ? 'Retry copy' : 'Copy link',
                        title       : 'Copy the changed inspector settings only',
                        type        : 'button'
                    }] : sharing?.unsupported || status === 'This shared configuration could not be fully restored.' ? [{
                        tag  : 'span',
                        cls  : ['stage-button'],
                        text : sharing?.unsupported ? 'Cannot share' : 'Link invalid',
                        title: status
                    }] : []),
                    ...(popout ? [renderPopoutButton(popout)] : []),
                    navigation
                ]
            },
            article.getVdomItemsRoot(),
            ...(stage.configs.length ? [renderExampleCode(reader, stage)] : []),
            ...(stage.eventList      ? [{componentId: stage.eventList.id}] : [])]
        },
        {tag: 'p', role: 'status', cls: ['route-status', 'stage-experiment-status'], text: status}]
    }] : [navigation]
}

/**
 * @summary Renders the button which moves the example into a window of its own, or back.
 * @param {Neo.plugin.Popout} popout
 * @returns {Object}
 */
function renderPopoutButton({target}) {
    let [text, label] = target ? ['Bring back', 'Bring back the example'] : ['Pop out', 'Pop out the example into its own window'];

    return {tag: 'button', 'aria-label': label, cls: ['stage-button', 'stage-popout'], text, title: label, type: 'button'}
}

/**
 * @summary Links the classes above this one, or names a parent which the catalog doesn't know.
 * @param {Object} reader Active reader.
 * @param {Object} record Class record.
 * @returns {Object[]}
 */
function renderExtends(reader, record) {
    let ancestors  = getAncestorChain(reader.catalogClasses, record),
        parentName = record.parent || record.parentBinding?.symbol,
        nodes      = ancestors.length
            ? ancestors.flatMap((id, index) => [
                ...(index ? [{tag: 'span', 'aria-hidden': 'true', text: ' → '}] : []),
                {tag: 'a', href: reader.classHref(id), text: id}
            ])
            : parentName && parentName !== record.id ? [{tag: 'code', text: parentName}] : [];

    return nodes.length ? [{tag: 'p', cls: ['extends-line'], cn: [{tag: 'span', text: 'Extends '}, ...nodes]}] : []
}

/**
 * @summary Links the mixins of a class.
 * @param {Object} reader Active reader.
 * @param {Object} record Class record.
 * @returns {Object[]}
 */
function renderMixins(reader, record) {
    return record.mixins?.length ? [{
        tag: 'p',
        cls: ['mixins-line'],
        cn : [
            {tag: 'span', text: 'Mixins '},
            ...record.mixins.flatMap((mixin, idx) => {
                let mixinId = typeof mixin === 'string' ? mixin : (mixin.classId || mixin.symbol),
                    node    = reader.catalogClasses.has(mixinId)
                        ? {tag: 'a', href: reader.classHref(mixinId), text: mixinId}
                        : {tag: 'code', text: mixinId};

                return idx > 0 ? [{tag: 'span', text: ', '}, node] : [node]
            })
        ]
    }] : []
}

/**
 * @summary Renders `@throws` entries with catalog-linked error types and inline prose descriptions.
 * @param {Object}   reader       Active reader.
 * @param {Object[]} [throwsList] Parsed `throws` entries.
 * @returns {Object[]}
 */
function renderThrows(reader, throwsList) {
    if (!throwsList?.length) return [];

    return [
        {tag: 'h2', text: 'Throws'},
        {
            tag: 'ul',
            cls: ['member-throws'],
            cn : throwsList.map(({description, type, typeReferences}) => ({
                tag: 'li',
                cn : [
                    ...(type ? [renderType(reader, type, typeReferences)] : []),
                    ...(description ? [{tag: 'span', cn: renderInlineProse(reader, description)}] : [])
                ]
            }))
        }
    ]
}

/**
 * @summary Shows a copyable import relative to a view in the reader's workspace.
 * @param {Object} reader
 * @param {Object} record
 * @returns {Object[]}
 */
function renderImport(reader, record) {
    let path = record.repoPath || record.source;

    if (!path) return [];

    let prefix = record.isEngineSource && reader.docsRoot.pathname.includes('/node_modules/neo.mjs/') ? 'node_modules/neo.mjs/' : '',
        code   = `import ${record.importName || record.name} from '../../../${prefix}${path}';`;

    return [{
        cls: ['class-import'],
        cn : [
            renderCodeBlock(reader, {code}),
            {tag: 'small', text: 'From apps/<name>/view/ — adjust ../ for other depths.'}
        ]
    }]
}

/**
 * @summary Keeps the first paragraph and import above the example and member list.
 * @param {Object} reader Active reader.
 * @param {Object} record Class record.
 * @returns {Object[]}
 */
function renderClassIntro(reader, record) {
    let prose   = record.description ? renderMarkdown(reader, record.description) : [],
        fold    = reader.article.items.length > 0 || prose.length > 2,
        summary = fold ? prose.slice(0, 1) : prose,
        more    = [
            ...prose.slice(summary.length),
            ...renderMixins(reader, record),
            ...renderCodeExamples(reader, record.codeExamples, 'h3'),
            ...renderSeeAlso(reader, record.see, 'h3')
        ],
        sourceNode = sourceLinkNode(reader, {line: record.line, record, sourcePath: record.source || record.repoPath});

    return [
        {
            tag: 'p',
            cls: ['class-path'],
            cn : [
                {tag: 'a', href: reader.usesPathname ? '/docs' : '#/reference', text: 'API Reference'},
                {tag: 'span', 'aria-hidden': 'true', cls: ['fa-solid', 'fa-chevron-right']},
                {tag: 'span', text: record.namespace || record.root || 'API'},
                ...(sourceNode ? [{tag: 'span', cls: ['class-source'], cn: [sourceNode]}] : [])
            ]
        },
        {
            cls: ['title-line'],
            cn : [
                {tag: 'h1', id: reader.headingId, tabindex: -1, text: record.id},
                ...(record.ntype || record.singleton || record.deprecated ? [{
                    cls: ['class-badges'],
                    cn : [
                        ...(record.ntype ? [{tag: 'span', cls: ['badge'], text: `ntype: ${record.ntype}`}] : []),
                        ...(record.singleton ? [{tag: 'span', cls: ['badge', 'badge-accent'], text: 'singleton'}] : []),
                        ...(record.deprecated ? [{tag: 'span', cls: ['badge', 'badge-deprecated'], text: 'deprecated'}] : [])
                    ]
                }] : []),
                ...renderExtends(reader, record)
            ]
        },
        ...renderDeprecationNotice(reader, record.deprecated),
        ...renderPractice(reader, record),
        ...(summary.length ? [{cls: ['summary', 'md-prose'], cn: summary}] : []),
        ...renderImport(reader, record),
        ...(fold && more.length ? [{
            tag: 'details',
            id : `${reader.id}__more-${record.id}`,
            cls: ['class-more'],
            cn : [{tag: 'summary', text: 'More about this class'}, {cls: ['md-prose'], cn: more}]
        }] : more)
    ]
}

/**
 * @summary Filters the six member sections while keeping ancestor and subclass navigation available.
 * @param {Object} reader Active `Docs.view.MainContainer` instance.
 * @param {Object} record Active class manifest record.
 * @returns {Object[]}
 */
export function renderClass(reader, record) {
    // Register the intro's copy buttons before the stage can add its own code on a later render.
    let intro      = renderClassIntro(reader, record),
        allMembers = reader.allClassMembers(record),
        kinds      = reader.activeMemberKinds,
        filter     = reader.memberFilter.trim(),
        query      = filter.toLowerCase(),
        matches    = text => String(text ?? '').toLowerCase().includes(query),
        isListed   = m => reader.isVisibleMember(m) &&
            (reader.showInherited || !m.declaringClass || m.declaringClass === record.id),
        isMatch    = m => !query || [m.name, m.summary, m.description, m.type, ...(m.roles || [])].some(matches),
        // What a visitor can change on the stage leads
        select     = (members, ...memberKinds) => orderOwnMembersFirst(
            (members || allMembers.filter(({kind}) => memberKinds.includes(kind))).filter(isListed), record.id
        ).sort((a, b) => Boolean(findControl(reader, b)) - Boolean(findControl(reader, a))),
        configs    = select(record.configs,   'config'),
        fields     = select(record.fields,    'field', 'static-field'),
        accessors  = select(record.accessors, 'getter', 'accessor'),
        methods    = select(record.methods,   'method'),
        events     = select(record.events,    'event'),
        themeHooks = reader.getClassThemeHooks(record),
        section    = (kind, label, members, renderItem) => {
            // A member found by its name comes before the ones whose text mentions the word
            let items = members.filter(isMatch).sort((a, b) => matches(b.name) - matches(a.name));

            return {
                id  : reader.id + '__sec-' + kind,
                items,
                kind,
                members,
                renderItem,
                text: `${label} (${items.length})`
            }
        },
        groups     = [
            section('configs',    'Configs',     configs),
            section('fields',     'Fields',      fields),
            section('accessors',  'Accessors',   accessors),
            section('methods',    'Methods',     methods),
            section('events',     'Events',      events),
            section('themehooks', 'Theme Hooks', themeHooks, hook => ({
                tag: 'li',
                cls: ['theme-hook'],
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
                kind      : 'subclasses',
                text      : `Subclasses (${subclasses.length})`,
                heading   : `Direct Subclasses (${subclasses.length})`,
                listCls   : 'subclass-list',
                renderItem: entry => ({
                    tag: 'li',
                    cn : [{tag: 'a', href: reader.classHref(entry.id), text: entry.id}]
                })
            }] : [])
        ],
        rail       = sections.length ? [{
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
        }] : [];

    let leading = sections[0]?.items ?? [],
        // The members down to the last one with a field
        withField = leading.slice(0, leading.findLastIndex(item => findControl(reader, item)) + 1),
        heading   = sec => ({tag: 'h2', id: sec.id, cls: ['section-heading'], text: sec.heading || sec.text}),
        list      = (sec, rows, name=sec.kind) => ({tag: 'ul', id: `${record.id}/${name}`, cls: [sec.listCls || 'member-cards'], cn: rows});

    let live = [
        ...renderExamples(reader, record),
        {
            cls: ['filter-line'],
            cn : [
                {
                    role        : 'group',
                    'aria-label': 'Filter by member kind',
                    cls         : ['member-kinds'],
                    // Not by the typed filter: the line must not move while someone types into it
                    cn          : groups.filter(({kind, members}) => members.length || kinds.has(kind)).map(({kind, text}) => ({
                        tag           : 'button',
                        'aria-pressed': String(kinds.has(kind)),
                        cls           : ['member-kind-chip'],
                        data          : {kind},
                        text,
                        type          : 'button'
                    }))
                },
                {
                    tag         : 'input',
                    id          : reader.memberFilterId,
                    'aria-label': 'Filter members in ' + record.id,
                    autocomplete: 'off',
                    cls         : ['member-filter-input'],
                    placeholder : 'Filter…',
                    type        : 'search',
                    value       : reader.memberFilter
                }
            ]
        }, {
            cls: ['visibility-options'],
            cn : [
                {tag: 'button', 'aria-pressed': String(reader.showInherited), cls: ['inherited-toggle'], type: 'button', text: 'Show inherited'},
                {tag: 'button', 'aria-pressed': String(reader.showProtected), cls: ['protected-toggle'], type: 'button', text: 'Show protected'}
            ]
        },
        ...(withField.length ? [
            heading(sections[0]),
            list(sections[0], withField.map(member => renderMemberCard(reader, record, member)), 'live')
        ] : [])
    ];

    return [
        {cls: ['class-intro'], cn: intro},
        {tag: 'aside', cls: ['class-rail'], cn: rail},
        {
            cls: ['class-items'],
            cn : [
                // The stage stays on the screen inside this box, so it leaves with the last field
                {cls: ['class-live'], cn: live},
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
                ...sections.flatMap((sec, index) => {
                    let start = index ? 0 : withField.length;

                    return [
                        ...(start ? [] : [heading(sec)]),
                        list(sec, sec.renderItem ? sec.items.map(sec.renderItem) : renderMemberSectionItems(reader, record, sec.items, start))
                    ]
                })
            ]
        }
    ]
}

/**
 * @summary Writes a literal on one line, the way source code states it.
 * @param {*} value
 * @returns {String}
 */
function formatLiteral(value) {
    if (Array.isArray(value)) {
        return `[${value.map(formatLiteral).join(', ')}]`
    }

    if (Neo.isObject(value)) {
        return `{${Object.entries(value).map(([key, item]) =>
            `${/^[$\w]+$/.test(key) ? key : formatLiteral(key)}: ${formatLiteral(item)}`).join(', ')}}`
    }

    return typeof value === 'string'
        ? `'${JSON.stringify(value).slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'")}'`
        : String(value)
}

/**
 * @summary Renders the rows of a member section, with a separator between own and inherited/mixin members. A text in
 * the filter orders the rows by their match instead, and an inherited one names its class.
 * @param {Object}   reader    Active `Docs.view.MainContainer` instance.
 * @param {Object}   record    Active class manifest record.
 * @param {Object[]} items     Ordered member descriptors, without a text in the filter the own ones first.
 * @param {Number}   [start=0] The first one to render. Those before it have fields and stand beside the stage.
 * @returns {Object[]}
 */
function renderMemberSectionItems(reader, record, items, start=0) {
    let members   = items.slice(start),
        rows      = members.map(member => renderMemberCard(reader, record, member)),
        inherited = members.filter(member => !isOwnMember(member, record.id)).length;

    if (!reader.memberFilter.trim() && inherited && inherited < items.length) {
        rows.splice(-inherited, 0, {
            tag : 'li',
            cls : ['member-group-divider'],
            role: 'presentation',
            text: `Inherited & Mixin (${inherited})`
        })
    }

    return rows
}

/**
 * @summary Renders the cell in which a visitor changes a config. It stands before the component runs, and its field
 * follows then, so nothing moves.
 * @param {Docs.view.ExampleStage} stage
 * @param {Object}                 config An entry of the example's `configs`.
 * @returns {Object}
 */
function renderControl({controls}, {control, name}) {
    let field    = controls?.fields.get(name),
        isSlider = control === 'RangeField';

    return {
        cls: ['member-card-control', 'docs-live', ...(control === 'CheckBox' ? ['is-switch'] : isSlider ? ['is-slider'] : [])],
        cn : field ? [
            field.createVdomReference(),
            // A screen reader has it from the slider itself
            ...(isSlider ? [{tag: 'span', 'aria-hidden': 'true', text: String(controls.getValue(name))}] : [])
        ] : []
    }
}

/**
 * @summary Renders a member in the context of the viewed class: name, type and default, and beside them the first
 * paragraph of its text and, for an inherited member, the class it comes from. The row of a config which a visitor can
 * change on the stage ends with its field. The id of a row is its route.
 * @param {Object} reader Active `Docs.view.MainContainer` instance.
 * @param {Object} record Active class manifest record.
 * @param {Object} member Member descriptor.
 * @returns {Object}
 */
function renderMemberCard(reader, record, member) {
    let {name}    = member,
        [snippet] = (member.summary || member.description || '').split(/\n\s*\n/),
        control   = findControl(reader, member),
        [stage]   = reader.article.items;

    return {
        tag: 'li',
        id : [record.id, routeKind(member), name].join('/'),
        cls: ['member-card', ...(control && stage.controls?.isChanged(name) ? ['is-changed'] : [])],
        cn : [{
            cn: [{
                tag : 'a',
                cls : ['member-card-name'],
                href: reader.memberHref(record.id, member),
                text: name
            }, {
                cls: ['member-card-type'],
                cn : [
                    ...(member.type ? [renderType(reader, member.type, member.typeReferences)] : []),
                    ...(member.reactive && member.kind === 'config' ? [{tag: 'span', cls: ['badge', 'badge-accent'], text: 'reactive'}] : []),
                    ...(member.static ? [{tag: 'span', cls: ['badge'], text: 'static'}] : []),
                    ...(member.readOnly ? [{tag: 'span', cls: ['badge'], text: 'readonly'}] : []),
                    ...(member.deprecated ? [{tag: 'span', cls: ['badge', 'badge-deprecated'], text: 'deprecated'}] : []),
                    ...(member.throws?.length ? [{
                        tag : 'span',
                        cls : ['badge', 'badge-throws'],
                        text: ['throws', [...new Set(member.throws.map(t => t.type).filter(Boolean))].join(' | ')].filter(Boolean).join(' ')
                    }] : [])
                ]
            }, ...(member.default?.state === 'literal' ? [{
                cls: ['member-card-default'],
                cn : [{tag: 'span', text: 'Default '}, {tag: 'code', text: formatLiteral(member.default.value)}]
            }] : [])]
        }, {
            cn: [
                ...(snippet ? [{tag: 'p', cls: ['member-card-summary'], cn: renderProse(reader, snippet)}] : []),
                ...(isOwnMember(member, record.id) ? [] : [{cls: ['member-card-origin'], text: 'from ' + member.declaringClass}])
            ]
        }, ...(control ? [renderControl(stage, control)] : [])]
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
                {tag: 'dd', cn: [{tag: 'code', text: fact.state === 'literal' ? formatLiteral(fact.value) : fact.state === 'callable' ? 'Callable' : 'Unresolved'}]}
            ]),
            ...sources.flatMap(({path, source}) => [
                {tag: 'dt', cn: [{tag: 'code', text: path.join('.')}]},
                {tag: 'dd', cn: [{tag: 'code', text: source.state === 'literal' ? String(source.value) : 'Unresolved'}]}
            ])
        ];

    return rows.length ? [{tag: 'h2', text: 'Descriptor'}, {tag: 'dl', cls: ['facts'], cn: rows}] : []
}

/**
 * @summary Renders the API Reference landing overview when no class is selected. Its numbers cover the Engine's own API,
 * and a workspace reads how many classes it adds.
 * @param {Object} reader Active `Docs.view.MainContainer` instance.
 * @returns {Object[]}
 */
export function renderLanding(reader) {
    let {src, workspace} = reader.catalog?.counts || {},
        ownClasses       = workspace?.classes,
        added            = ownClasses ? ` Your workspace adds ${ownClasses.toLocaleString('en-US')} ${ownClasses === 1 ? 'class' : 'classes'}.` : '',
        overview         = referenceLandingTopics.filter(([id]) => reader.catalogClasses.has(id)),
        scopeLink        = id => reader.catalogClasses.has(id)
            ? {tag: 'a', href: reader.classHref(id), cn: [{tag: 'code', text: id}]}
            : {tag: 'code', text: id},
        scopeNote        = {
            tag: 'p',
            cls: ['landing-scope-note'],
            cn : [
                {tag: 'span', text: 'Engine classes include foundational primitives (like '},
                scopeLink('Neo.component.Markdown'),
                {tag: 'span', text: ' and '},
                scopeLink('Neo.tree.List'),
                {tag: 'span', text: ') and reusable application building blocks under '},
                {tag: 'code', text: 'Neo.app.content'},
                {tag: 'span', text: ' (like '},
                scopeLink('Neo.app.content.Component'),
                {tag: 'span', text: ' and '},
                scopeLink('Neo.app.content.TreeList'),
                {tag: 'span', text: '). Bundled example apps live outside these counts.'}
            ]
        };

    return [
        {
            cls: ['docs-hero'],
            cn : [
                {tag: 'img', cls: ['hero-plate'], alt: '', src: architecture},
                {tag: 'h1', id: reader.headingId, tabindex: -1, cn: [{tag: 'span', text: 'Neo.mjs '}, {tag: 'span', text: 'API Reference'}]},
                {tag: 'p', text: 'Explore classes, trace inheritance and find the members you need.' + added},
                ...(src ? [{
                    cls: ['landing-stats'],
                    cn : [['classes', 'Engine classes'], ['configs', 'Configs'], ['methods', 'Methods'], ['events', 'Events']].map(([key, text]) => ({
                        cls: ['stat-card'],
                        cn : [{tag: 'strong', text: src[key].toLocaleString('en-US')}, {tag: 'span', text}]
                    }))
                }] : []),
                scopeNote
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
 * @param {Object} reader Active `Docs.view.MainContainer` instance.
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
        practice      = renderPractice(reader, currentClass, member),
        memberExample = classExamples(currentClass)[0],
        payload       = parameters || [];

    return [
        {tag: 'p', cls: ['class-path'], cn: [{tag: 'a', href: reader.classHref(currentClass.id), text: currentClass.id}]},
        {tag: 'h1', id: reader.headingId, tabindex: -1, text: member.name},
        {tag: 'p', cls: ['member-kind'], text: kindLabel(member)},
        ...(member.deprecated ? [{tag: 'span', cls: ['badge', 'badge-deprecated', 'member-deprecated'], text: 'deprecated'}] : []),
        ...renderDeprecationNotice(reader, member.deprecated),
        ...(member.description ? [{cls: ['summary', 'md-prose'], cn: renderMarkdown(reader, member.description)}] : []),
        ...practice,
        {tag: 'dl', cls: ['facts'], cn: [
            ...(member.signature ? [{tag: 'dt', text: 'Signature'}, {tag: 'dd', cn: [{tag: 'code', text: member.signature}]}] : []),
            ...(type ? [{tag: 'dt', text: 'Type'}, {tag: 'dd', cls: ['reference-type'], cn: [renderType(reader, type, member.typeReferences)]}] : []),
            ...(member.readOnly ? [{tag: 'dt', text: 'Mutability'}, {tag: 'dd', text: 'Read only'}] : []),
            ...(member.overrides ? [{tag: 'dt', text: 'Overrides'}, {tag: 'dd', cn: [
                {tag: 'a', href: reader.memberHref(member.overrides, member), text: member.overrides}
            ]}] : []),
            ...(defaultState === 'literal' ? [{tag: 'dt', text: 'Default'}, {
                tag: 'dd', cn: [{tag: 'code', text: formatLiteral(member.default.value)}]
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
        ...(payload.length ? [
            {tag: 'h2', text: member.kind === 'event' ? 'Event payload' : 'Parameters'},
            {tag: 'dl', cls: ['payload'], cn: payload.flatMap(field => [
                {tag: 'dt', cn: [{tag: 'code', text: field.name}, ...(field.type ? [{tag: 'small', cn: [renderType(reader, field.type, field.typeReferences)]}] : [])]},
                {
                    tag: 'dd',
                    ...(hasBlockMarkdown(field.description) ? {cls: ['md-prose']} : {}),
                    cn : hasBlockMarkdown(field.description)
                        ? renderMarkdown(reader, field.description)
                        : renderProse(reader, field.description || '—')
                }
            ])}
        ] : []),
        ...(member.returns?.length ? [{tag: 'h2', text: 'Returns'}, {tag: 'ul', cn: member.returns.map(result => ({tag: 'li', cn: [
            renderType(reader, result.type, result.typeReferences), ...(result.description ? [{tag: 'span', cn: renderProse(reader, ' ' + result.description)}] : [])
        ]}))}] : []),
        ...renderThrows(reader, member.throws),
        ...renderCodeExamples(reader, member.codeExamples, 'h2'),
        ...renderSeeAlso(reader, member.see, 'h2'),
        {tag: 'nav', 'aria-label': 'Related resources', cls: ['member-resources'], cn: [
            ...(sourceNode ? [sourceNode] : []),
            ...(memberExample ? [{
                tag: 'a',
                ...reader.exampleLink(memberExample.path),
                target: '_blank',
                rel   : 'noopener noreferrer',
                ...(practice.length && {text: 'Class example'}),
                ...(memberExample.of && {text: `Open ${borrowedExampleName(memberExample.of)}`})
            }] : [])
        ]}
    ]
}

/**
 * @summary Renders comment links, inline code, and inline emphasis as text or known reference routes.
 * @param {Object} reader Active `Docs.view.MainContainer` instance.
 * @param {String} text   Authored markdown/JSDoc prose.
 * @returns {Object[]}
 */
export function renderProse(reader, text) {
    return renderInlineProse(reader, text)
}

/**
 * @summary Use the same capped option index for the toolbar and the listbox.
 * @param {Object} reader Active Docs reader.
 * @param {Object[]} results Ranked matches.
 * @returns {Number} The selected index, or -1 for no matches.
 */
function activeResultIndex(reader, results) {
    return Math.min(Math.max(reader.activeSearchIndex || 0, 0), Math.min(results.length, SEARCH_RESULT_LIMIT) - 1)
}

/**
 * @summary Renders search results (capped at `SEARCH_RESULT_LIMIT` rows) in an ARIA listbox.
 * @param {Object}   reader  Active `Docs.view.MainContainer` instance.
 * @param {Object[]} results Ranked search results.
 * @returns {Object[]}
 */
export function renderSearch(reader, results) {
    let visible     = results.slice(0, SEARCH_RESULT_LIMIT),
        listboxId   = reader.id + '__results',
        activeIndex = activeResultIndex(reader, results);

    return [
        {tag: 'h2', text: 'Search results'},
        {tag: 'p', 'aria-live': 'polite', cls: ['result-count'], text: results.length === 1 ? '1 match' : results.length + ' matches'},
        {
            cls         : ['result-list'],
            id          : listboxId,
            role        : 'listbox',
            'aria-label': 'API results',
            cn          : visible.map((result, index) => ({
                tag            : 'a',
                id             : reader.id + '__result-' + index,
                role           : 'option',
                'aria-selected': String(index === activeIndex),
                cls            : index === activeIndex ? ['result-link', 'result-active'] : ['result-link'],
                href           : reader.resultHref(result),
                cn             : [
                    {tag: 'span', text: result.name},
                    {tag: 'small', text: result.kind ? result.classId + (result.static ? ' · static' : '') : 'Class'}
                ]
            }))
        }
    ]
}

/**
 * @summary Links known classes using producer-supplied spans without parsing type syntax in the reader.
 * @param {Object}   reader          Active `Docs.view.MainContainer` instance.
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
 * @summary Ties the toolbar's search field to the active option in the separate results pane.
 * @param {Object} reader Active Docs reader.
 * @param {Object[]} results Ranked matches for this query.
 * @returns {Object} The attributes which make the field's input a combobox.
 */
export function searchFieldAttributes(reader, results) {
    let index = activeResultIndex(reader, results);

    return {
        role                   : 'combobox',
        'aria-activedescendant': index >= 0 ? reader.id + '__result-' + index : null,
        'aria-autocomplete'    : 'list',
        'aria-controls'        : reader.query.trim() ? reader.id + '__results' : null,
        'aria-expanded'        : String(index >= 0),
        enterkeyhint           : 'search'
    }
}

/**
 * @summary Builds a GitHub blob link for verified Engine sources (requiring a 40-char commit SHA
 * and `sha256:` package digest), a local workspace file link for workspace-owned classes, or an
 * explicit unverified source badge whenever Engine provenance fails verification.
 * @param {Object}      reader             Active `Docs.view.MainContainer` instance.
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
