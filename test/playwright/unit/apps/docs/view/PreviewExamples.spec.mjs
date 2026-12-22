import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'DocsExamplesTest'}});

import {expect, test}   from '@playwright/test';
import Neo              from '../../../../../../src/Neo.mjs';
import * as core        from '../../../../../../src/core/_export.mjs';
import MainContainer    from '../../../../../../docs/app/preview/MainContainer.mjs';
import ReferenceArticle from '../../../../../../docs/app/preview/ReferenceArticle.mjs';

const button = {
    id            : 'Neo.button.Base',
    isEngineSource: true,
    examples      : [{title: 'Base', path: 'examples/button/base/index.html'}]
};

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
 * @summary The example links and buttons at the top of a class page.
 * @param {Object} reader
 * @param {Object} record
 * @returns {Object[]|undefined}
 */
function exampleNodes(reader, record) {
    return reader.renderClass(record)[0].cn.find(node => node.cls?.includes('class-examples'))?.cn
}

test('a verified link alone does not grant an editor or supply executable source', () => {
    const configs = Neo.windowConfigs,
          article = Object.create(ReferenceArticle.prototype, {windowId: {value: 'docs'}}),
          reader  = createReader({article});

    try {
        Neo.windowConfigs = {docs: {mainThreadAddons: []}};

        const links = record => exampleNodes(reader, record);

        expect(links(button)).toMatchObject([{href: 'https://neomjs.com/examples/button/base/index.html'}]);
        Neo.windowConfigs.docs.mainThreadAddons = ['MonacoEditor'];
        expect(links({...button, id: 'Other.Button'})).toHaveLength(1);
        expect(links({...button, isEngineSource: false})).toHaveLength(1);
        expect(links({...button, examples: [{path: 'examples/grid/container/index.html'}]})).toHaveLength(1);
        expect(links({...button, examples: [
            {path: 'examples/../private/index.html'}, {path: 'https://other.test/index.html'}, {path: 'demo.mjs'}
        ]})).toBeUndefined();
        expect(links(button)).toMatchObject([{tag: 'a'}, {tag: 'button', 'aria-expanded': 'false'}])
    } finally {
        if (configs === undefined) delete Neo.windowConfigs;
        else Neo.windowConfigs = configs
    }
});

test('an example of another class says whose it is, on the class page and on a member page', () => {
    const text   = 'Open the grid.Container example',
          row    = {id: 'Neo.grid.Row', examples: [{title: 'Container', path: 'examples/grid/container/index.html', of: 'Neo.grid.Container'}]},
          reader = createReader({
              article      : {exampleAction: () => null},
              catalog      : {},
              currentClass : row,
              currentMember: {kind: 'method', name: 'createVdom'},
              error        : ''
          });

    expect(exampleNodes(reader, row)).toMatchObject([{tag: 'a', cn: [{}, {text}, {}]}]);
    expect(reader.renderMember().at(-1).cn).toMatchObject([{href: 'https://neomjs.com/examples/grid/container/index.html', text}])
});

test('a class with more than four examples shows three and folds the others', () => {
    const reader = createReader({article: {exampleAction: () => null}}),
          nodes  = count => exampleNodes(reader, {
              id      : 'Neo.grid.Container',
              examples: Array.from({length: count}, (_, index) => ({title: `${index}`, path: `examples/grid/e${index}/index.html`}))
          }),
          fold   = nodes(5)[3];

    expect(nodes(4).map(node => node.tag)).toEqual(['a', 'a', 'a', 'a']);
    expect(nodes(5).map(node => node.tag)).toEqual(['a', 'a', 'a', 'details']);
    expect(fold.cn.map(node => node.tag)).toEqual(['summary', 'a', 'a']);
    expect(fold.cn[0].text).toBe('2 more examples')
});

test('a stale preview import cannot take over a return visit to the same class', async () => {
    const article = Neo.create(ReferenceArticle),
          configs = Neo.windowConfigs;

    try {
        Neo.windowConfigs = {[article.windowId]: {mainThreadAddons: ['MonacoEditor']}};
        const first   = article.exampleAction(button),
              pending = article.onToggleExample();

        expect(first.text).toBe('Loading…');
        article.clearExample();
        const second = article.exampleAction(button);

        await pending;
        expect(article.items).toHaveLength(0);
        expect(second.text).toBe('Try it here');
        expect(second).not.toBe(first)
    } finally {
        if (configs === undefined) delete Neo.windowConfigs;
        else Neo.windowConfigs = configs;
        article.destroy()
    }
});
