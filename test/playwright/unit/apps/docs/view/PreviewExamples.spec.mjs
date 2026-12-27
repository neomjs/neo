import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'DocsExamplesTest'}});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import MainContainer  from '../../../../../../docs/app/view/MainContainer.mjs';

const
    button    = {id: 'Neo.button.Base', examples: [{title: 'Base', path: 'examples/button/base/index.html'}]},
    row       = {id: 'Neo.grid.Row', examples: [{title: 'Container', path: 'examples/grid/container/index.html', of: 'Neo.grid.Container'}]},
    stageBody = {cls: ['stage-body'], cn: []},
    // An article whose host can run the first example, and one whose host can not
    live      = {getVdomItemsRoot: () => stageBody, items: [{configs: []}]},
    linksOnly = {getVdomItemsRoot: () => stageBody, items: []};

/**
 * @summary A reader of a consumer workspace, without a window behind it.
 * @param {Object} state Fields the rendered page reads.
 * @returns {Object}
 */
function createReader(state) {
    const reader = Object.assign(Object.create(MainContainer.prototype), {
        activeMemberKinds: new Set(),
        catalogClasses   : new Map(),
        memberFilter     : '',
        ...state
    });

    Object.defineProperties(reader, {
        docsRoot   : {value: new URL('https://host.test/node_modules/neo.mjs/docs/')},
        id         : {value: 'reader'},
        routePrefix: {value: '#/reference/'},
        windowId   : {value: 'docs'}
    });

    return reader
}

/**
 * @summary The nodes of a class page.
 * @param {Object} article
 * @param {Object} record
 * @returns {Object[]}
 */
function renderPage(article, record) {
    return createReader({article}).renderClass(record)
}

/**
 * @param {Object[]} nodes
 * @param {String} cls
 * @returns {Object|undefined}
 */
function findNode(nodes, cls) {
    for (const node of nodes) {
        const found = node.cls?.includes(cls) ? node : findNode(node.cn || [], cls);

        if (found) return found
    }
}

test('only the page of an example becomes a link', () => {
    const links = examples => findNode(renderPage(linksOnly, {...button, examples}), 'class-examples')?.cn;

    expect(links(button.examples)).toMatchObject([{
        cn    : [{text: 'Open example'}, {}],
        href  : 'https://neomjs.com/examples/button/base/index.html',
        target: '_blank'
    }]);

    expect(links([
        {path: 'examples/../private/index.html'}, {path: 'https://other.test/index.html'}, {path: 'demo.mjs'}
    ])).toBeUndefined()
});

test('an example of another class says whose it is, on the class page, on its stage and on a member page', () => {
    const text   = 'Open the grid.Container example',
          reader = createReader({
              article      : linksOnly,
              catalog      : {},
              currentClass : row,
              currentMember: {kind: 'method', name: 'createVdom'},
              error        : ''
          }),
          stage  = findNode(renderPage(live, row), 'class-stage').cn;

    expect(findNode(renderPage(linksOnly, row), 'class-examples').cn).toMatchObject([{tag: 'a', cn: [{text}, {}]}]);
    expect(findNode(stage, 'stage-live').text).toBe('Live: grid.Container');
    expect(findNode(stage, 'class-examples').cn).toMatchObject([{tag: 'a', cn: [{text: 'Open example'}, {}]}]);
    expect(reader.renderMember().at(-1).cn).toMatchObject([{href: 'https://neomjs.com/examples/grid/container/index.html', text}])
});

test('a class with more than four examples shows three and folds the others', () => {
    const nodes = count => findNode(renderPage(linksOnly, {
              id      : 'Neo.grid.Container',
              examples: Array.from({length: count}, (_, index) => ({title: `${index}`, path: `examples/grid/e${index}/index.html`}))
          }), 'class-examples').cn,
          fold  = nodes(5)[3];

    expect(nodes(4).map(node => node.tag)).toEqual(['a', 'a', 'a', 'a']);
    expect(nodes(5).map(node => node.tag)).toEqual(['a', 'a', 'a', 'details']);
    expect(fold.cn.map(node => node.tag)).toEqual(['summary', 'a', 'a']);
    expect(fold.cn[0].text).toBe('2 more examples')
});

test('a running example stands right before the members, and leaves the first paragraph open', () => {
    const record  = {...button, description: 'A button.\n\nIt opens menus.', mixins: ['Neo.core.Observable']},
          page    = renderPage(live, record),
          [stage] = findNode(page, 'class-live').cn[0].cn,
          more    = findNode(page, 'class-more');

    expect(stage).toMatchObject({tag: 'section', cls: ['class-stage'], cn: [{cls: ['stage-bar']}, stageBody]});
    expect(stage.cn[0].cn).toMatchObject([
        {cls: ['stage-live'], text: 'Live'},
        {tag: 'button', 'aria-label': 'Reset the example', cls: ['stage-button', 'stage-reset']},
        {tag: 'nav', cls: ['class-examples']}
    ]);

    expect(findNode(page, 'summary').cn).toHaveLength(1);
    expect(more).toMatchObject({tag: 'details', cn: [{tag: 'summary'}, {}]});
    expect(more.cn[1].cn).toHaveLength(2);
    expect(findNode(more.cn, 'mixins-line')).toBeDefined()
});

test('the import keeps its clipboard index when the stage finishes loading', () => {
    const stage  = {configs: [{name: 'text'}]},
          reader = createReader({article: {...live, items: [stage]}, codeBlocks: []}),
          record = {...button, importName: 'Button', isEngineSource: true, repoPath: 'src/button/Base.mjs'},
          index  = findNode(reader.renderClass(record), 'md-code-copy').data.codeIndex;

    stage.controls    = {getCode: () => ({code: 'example'})};
    reader.codeBlocks = [];
    reader.renderClass(record);

    expect(reader.codeBlocks[index]).toBe("import Button from '../../../node_modules/neo.mjs/src/button/Base.mjs';");
    expect(reader.codeBlocks).toContain('example')
});

test('without a running example a short description stays open', () => {
    const page = renderPage(linksOnly, {...button, description: 'A button.\n\nIt opens menus.', mixins: ['Neo.core.Observable']});

    expect(findNode(page, 'class-stage')).toBeUndefined();
    expect(findNode(page, 'class-more')).toBeUndefined();
    expect(findNode(page, 'summary').cn).toHaveLength(2);
    expect(findNode(page, 'mixins-line')).toBeDefined()
});

test('the filter line names the kinds of members a class has, also while someone types', () => {
    const record = {id: 'Leaf', configs: [{kind: 'config', name: 'width'}], methods: [{kind: 'method', name: 'read'}]},
          kinds  = memberFilter => findNode(
              createReader({article: linksOnly, memberFilter}).renderClass(record), 'member-kinds'
          ).cn.map(({text}) => text);

    expect(kinds('')).toEqual(['Configs (1)', 'Methods (1)']);
    expect(kinds('read')).toEqual(['Configs (0)', 'Methods (1)'])
});
