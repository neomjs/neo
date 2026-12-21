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

test('a verified link alone does not grant an editor or supply executable source', () => {
    const configs = Neo.windowConfigs,
          article = Object.create(ReferenceArticle.prototype, {windowId: {value: 'docs'}}),
          reader  = Object.assign(Object.create(MainContainer.prototype), {
              activeMemberKinds: new Set(),
              article,
              catalogClasses   : new Map(),
              memberFilter     : ''
          });

    Object.defineProperties(reader, {
        docsRoot   : {value: new URL('https://host.test/node_modules/neo.mjs/docs/')},
        id         : {value: 'reader'},
        routePrefix: {value: '#/reference/'},
        windowId   : {value: 'docs'}
    });

    try {
        Neo.windowConfigs = {docs: {mainThreadAddons: []}};

        const links = record => reader.renderClass(record)[0].cn.find(node => node.cls?.includes('class-examples'))?.cn;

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
