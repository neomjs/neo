import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'DocsJsdocMetadataTest'}});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import MainContainer  from '../../../../../../docs/app/view/MainContainer.mjs';

const
    stageBody = {cls: ['stage-body'], cn: []},
    live      = {getVdomItemsRoot: () => stageBody, items: [{configs: []}]},
    linksOnly = {getVdomItemsRoot: () => stageBody, items: []};

/**
 * @summary Flattens a VDOM subtree in document order.
 * @param {Object[]} nodes
 * @returns {Object[]}
 */
function flatten(nodes) {
    return nodes.flatMap(node => [node, ...flatten(node.cn || [])])
}

/**
 * @summary Builds a lightweight Docs reader stub for pure renderer assertions.
 * @param {Object} state
 * @returns {Object}
 */
function createReader(state={}) {
    const classes = [
              {id: 'Neo.demo.Alpha'},
              {id: 'Neo.demo.Beta'},
              {id: 'Neo.demo.CustomError'}
          ],
          reader  = Object.assign(Object.create(MainContainer.prototype), {
              activeMemberKinds: new Set(),
              article          : linksOnly,
              catalog          : {classes},
              catalogClasses   : new Map(classes.map(entry => [entry.id, entry])),
              codeBlocks       : [],
              copiedCodeIndex  : null,
              currentClass     : null,
              currentMember    : null,
              error            : '',
              memberFilter     : '',
              showInherited    : true,
              showProtected    : false,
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

test.describe('Docs JSDoc metadata rendering (@example, @throws, @see, @deprecated)', () => {
    test('renders deprecated badge, notice, codeExamples, and see-also directly in class intro when !live', () => {
        const record = {
                  id          : 'Neo.demo.Alpha',
                  description : 'First paragraph.\n\nSecond paragraph.',
                  deprecated  : 'Use {@link Neo.demo.Beta} instead.',
                  codeExamples: [{
                      caption: 'Basic usage',
                      code   : 'const a = Neo.create(Alpha);',
                      lang   : 'javascript'
                  }, {
                      code: '# Heading',
                      lang: 'markdown'
                  }],
                  see: [
                      'Neo.demo.Beta',
                      '{@link Neo.demo.Beta#run run}',
                      'https://developer.mozilla.org/en-US/docs/Web/JavaScript',
                      'javascript:alert(1)',
                      'data:text/html,<script>alert(1)</script>',
                      'vbscript:msgbox(1)'
                  ],
                  members: [
                      {
                          kind      : 'method',
                          name      : 'legacy',
                          deprecated: 'Use `modern`.'
                      },
                      {
                          kind  : 'method',
                          name  : 'validate',
                          throws: [{description: 'Invalid value.', type: 'TypeError'}]
                      }
                  ]
              },
              reader = createReader({article: linksOnly, currentClass: record}),
              nodes  = flatten(reader.renderClass(record));

        expect(nodes.find(n => n.cls?.includes('class-more'))).toBeUndefined();
        expect(nodes.find(n => n.cls?.includes('class-badges'))?.cn).toContainEqual({
            tag : 'span',
            cls : ['badge', 'badge-deprecated'],
            text: 'deprecated'
        });

        const notice = nodes.find(n => n.cls?.includes('deprecation-notice'));
        expect(notice).toBeDefined();
        expect(flatten([notice]).find(n => n.tag === 'a')).toMatchObject({
            href: '#/reference/Neo.demo.Beta',
            text: 'Neo.demo.Beta'
        });

        const examplesSec = nodes.find(n => n.cls?.includes('jsdoc-examples'));
        expect(examplesSec).toBeDefined();
        expect(flatten([examplesSec]).find(n => n.cls?.includes('jsdoc-example-caption'))?.cn).toEqual([
            {tag: 'span', text: 'Basic usage'}
        ]);
        expect(reader.codeBlocks).toEqual(['const a = Neo.create(Alpha);', '# Heading']);

        const seeSec   = nodes.find(n => n.cls?.includes('see-also')),
              seeLinks = flatten([seeSec]).filter(n => n.tag === 'a');

        expect(seeLinks).toEqual([
            {tag: 'a', href: '#/reference/Neo.demo.Beta', text: 'Neo.demo.Beta'},
            {tag: 'a', href: '#/reference/Neo.demo.Beta/member/run', text: 'run'},
            {
                tag   : 'a',
                href  : 'https://developer.mozilla.org/en-US/docs/Web/JavaScript',
                rel   : 'noopener',
                target: '_blank',
                text  : 'https://developer.mozilla.org/en-US/docs/Web/JavaScript'
            }
        ]);
        expect(seeLinks.every(a => a.href.startsWith('#/') || a.href.startsWith('https://'))).toBe(true);

        const cards = nodes.filter(n => n.cls?.includes('member-card'));
        expect(flatten([cards[0]]).find(n => n.cls?.includes('badge-deprecated'))?.text).toBe('deprecated');
        expect(flatten([cards[1]]).find(n => n.cls?.includes('badge-throws'))?.text).toBe('throws TypeError')
    });

    test('tucks class codeExamples and see-also inside <details class="class-more"> when a live stage is mounted', () => {
        const record = {
                  id          : 'Neo.demo.Alpha',
                  description : 'First paragraph.\n\nSecond paragraph.',
                  examples    : [{path: 'examples/demo/alpha/index.html', title: 'Alpha'}],
                  codeExamples: [{code: 'Neo.create(Alpha);', lang: 'javascript'}],
                  see         : ['Neo.demo.Beta']
              },
              reader = createReader({article: live, currentClass: record}),
              page   = reader.renderClass(record),
              nodes  = flatten(page),
              intro  = nodes.find(n => n.cls?.includes('class-intro')),
              more   = nodes.find(n => n.cls?.includes('class-more'));

        expect(nodes.find(n => n.cls?.includes('summary'))?.cn).toHaveLength(1);
        expect(more).toBeDefined();
        expect(more.tag).toBe('details');
        expect(flatten([more]).find(n => n.cls?.includes('jsdoc-examples'))).toBeDefined();
        expect(flatten([more]).find(n => n.cls?.includes('see-also'))).toBeDefined();
        // Neither section leaks outside <details class="class-more"> in the intro
        expect(intro.cn.filter(n => n.cls?.includes('jsdoc-examples') || n.cls?.includes('see-also'))).toEqual([])
    });

    test('omits deprecation notice when @deprecated is boolean true while keeping the badge', () => {
        const record = {id: 'Neo.demo.Alpha', deprecated: true},
              reader = createReader({article: linksOnly, currentClass: record}),
              nodes  = flatten(reader.renderClass(record));

        expect(nodes.find(n => n.cls?.includes('badge-deprecated'))).toBeDefined();
        expect(nodes.find(n => n.cls?.includes('deprecation-notice'))).toBeUndefined()
    });

    test('renders deprecated, throws, codeExamples, and see-also on member detail views', () => {
        const member = {
                  kind      : 'method',
                  name      : 'parse',
                  signature : 'parse(input)',
                  deprecated: 'Use {@link #parseStrict}.',
                  throws    : [{
                      description   : 'When `input` is malformed.',
                      type          : 'Neo.demo.CustomError',
                      typeReferences: [{classId: 'Neo.demo.CustomError', end: 20, start: 0, status: 'preview'}]
                  }],
                  codeExamples: [{
                      caption: 'Parse JSON',
                      code   : 'alpha.parse(\'{}\');',
                      lang   : 'javascript'
                  }],
                  see: [
                      '#parseStrict Preferred parser.',
                      'https://neomjs.com/docs'
                  ]
              },
              record = {
                  id     : 'Neo.demo.Alpha',
                  members: [
                      member,
                      {kind: 'method', name: 'parseStrict'}
                  ]
              },
              reader = createReader({article: linksOnly, currentClass: record, currentMember: member}),
              nodes  = flatten(reader.renderMember());

        expect(nodes.find(n => n.cls?.includes('member-deprecated'))?.text).toBe('deprecated');

        const notice = nodes.find(n => n.cls?.includes('deprecation-notice'));
        expect(flatten([notice]).find(n => n.tag === 'a')).toMatchObject({
            href: '#/reference/Neo.demo.Alpha/method/parseStrict',
            text: 'parseStrict'
        });

        const throwsList = nodes.find(n => n.cls?.includes('member-throws'));
        expect(throwsList).toBeDefined();
        expect(flatten([throwsList]).find(n => n.tag === 'a')).toMatchObject({
            href: '#/reference/Neo.demo.CustomError',
            text: 'Neo.demo.CustomError'
        });
        expect(flatten([throwsList]).find(n => n.tag === 'code' && n.text === 'input')).toBeDefined();

        const examplesSec = nodes.find(n => n.cls?.includes('jsdoc-examples'));
        expect(examplesSec).toBeDefined();
        expect(examplesSec.cn[0]).toMatchObject({tag: 'h2', text: 'Example'});
        expect(reader.codeBlocks).toEqual(['alpha.parse(\'{}\');']);

        const seeSec   = nodes.find(n => n.cls?.includes('see-also')),
              seeLinks = flatten([seeSec]).filter(n => n.tag === 'a');

        expect(seeLinks).toEqual([
            {tag: 'a', href: '#/reference/Neo.demo.Alpha/method/parseStrict', text: 'parseStrict'},
            {tag: 'a', href: 'https://neomjs.com/docs', rel: 'noopener', target: '_blank', text: 'https://neomjs.com/docs'}
        ])
    })
});
