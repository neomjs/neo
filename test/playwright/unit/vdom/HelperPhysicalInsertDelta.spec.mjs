import {setup} from '../../setup.mjs';

setup({
    neoConfig: {useDomApiRenderer: true},
    appConfig: {name: 'HelperPhysicalInsertDeltaTest'}
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import StringFromVnode    from '../../../../src/vdom/util/StringFromVnode.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';

for (const useDomApiRenderer of [true, false]) {
    const modeLabel = useDomApiRenderer ? 'DomApiRenderer' : 'StringBasedRenderer';

    test.describe(`VdomHelper physical insertDelta (${modeLabel})`, () => {
        test.beforeEach(() => {
            Neo.config.useDomApiRenderer = useDomApiRenderer
        });

        test('replacing a standalone vtype:text child inserts behind its closing comment (index 3)', () => {
            const {vnode} = VdomHelper.create({
                vdom: {
                    tag: 'p',
                    id : 'p-standalone',
                    cn : [{vtype: 'text', id: 'p-t0', text: '![Harbour](http://example.test/harbour'}]
                }
            });

            const {deltas} = VdomHelper.update({
                vnode,
                vdom: {
                    tag: 'p',
                    id : 'p-standalone',
                    cn : [{tag: 'span', id: 'p-img-ph0', cn: [{tag: 'button', id: 'p-img-load', text: 'Load image'}]}]
                }
            });

            expect(deltas).toHaveLength(2);
            expect(deltas[0]).toMatchObject({action: 'insertNode', parentId: 'p-standalone', index: 3});
            expect(deltas[1]).toEqual({action: 'removeNode', id: 'p-t0', parentId: 'p-standalone'})
        });

        test('replacing a vtype:text child before a surviving sibling emits index 3 and no spurious moveNode', () => {
            const {vnode} = VdomHelper.create({
                vdom: {
                    tag: 'p',
                    id : 'p-sibling',
                    cn : [
                        {vtype: 'text', id: 'p-t0', text: 'draft'},
                        {tag: 'b', id: 'p-keep', text: 'Keep'}
                    ]
                }
            });

            const {deltas} = VdomHelper.update({
                vnode,
                vdom: {
                    tag: 'p',
                    id : 'p-sibling',
                    cn : [
                        {tag: 'span', id: 'p-new', text: 'Fresh'},
                        {tag: 'b', id: 'p-keep', text: 'Keep'}
                    ]
                }
            });

            expect(deltas).toHaveLength(2);
            expect(deltas[0]).toMatchObject({action: 'insertNode', parentId: 'p-sibling', index: 3});
            expect(deltas[1]).toEqual({action: 'removeNode', id: 'p-t0', parentId: 'p-sibling'})
        });

        test('replacing a fragment containing nested fragment and text inserts behind its end anchor', () => {
            const {vnode} = VdomHelper.create({
                vdom: {
                    tag: 'div',
                    id : 'frag-host',
                    cn : [{
                        tag: 'fragment',
                        id : 'frag-outer',
                        cn : [
                            {tag: 'i', id: 'frag-i'},
                            {
                                tag: 'fragment',
                                id : 'frag-inner',
                                cn : [{vtype: 'text', id: 'frag-t', text: 'inner'}]
                            }
                        ]
                    }]
                }
            });

            // frag-inner = 2 anchors + 3 (text) = 5; frag-outer = 2 anchors + 1 (i) + 5 (inner) = 8
            const {deltas} = VdomHelper.update({
                vnode,
                vdom: {
                    tag: 'div',
                    id : 'frag-host',
                    cn : [{tag: 'span', id: 'frag-replacement', text: 'Done'}]
                }
            });

            expect(deltas).toHaveLength(2);
            expect(deltas[0]).toMatchObject({action: 'insertNode', parentId: 'frag-host', index: 8});
            expect(deltas[1]).toEqual({action: 'removeNode', id: 'frag-outer', parentId: 'frag-host'})
        });

        test('replacing an element with vtype:text before a surviving sibling emits index 1 and no spurious moveNode', () => {
            const {vnode} = VdomHelper.create({
                vdom: {
                    tag: 'p',
                    id : 'p-elem-to-text',
                    cn : [
                        {tag: 'span', id: 'p-old', text: 'Old'},
                        {tag: 'b', id: 'p-keep', text: 'Keep'}
                    ]
                }
            });

            const {deltas} = VdomHelper.update({
                vnode,
                vdom: {
                    tag: 'p',
                    id : 'p-elem-to-text',
                    cn : [
                        {vtype: 'text', id: 'p-new-t', text: 'New'},
                        {tag: 'b', id: 'p-keep', text: 'Keep'}
                    ]
                }
            });

            expect(deltas).toHaveLength(2);
            expect(deltas[0]).toMatchObject({action: 'insertNode', parentId: 'p-elem-to-text', index: 1});
            expect(deltas[1]).toEqual({action: 'removeNode', id: 'p-old'})
        });

        test('moving a surviving sibling past a removed vtype:text or fragment uses full physical width', () => {
            const {vnode} = VdomHelper.create({
                vdom: {
                    tag: 'div',
                    id : 'move-host',
                    cn : [
                        {vtype: 'text', id: 'mv-t0', text: 'drop'},
                        {tag: 'fragment', id: 'mv-f0', cn: [{tag: 'span', id: 'mv-fc'}]},
                        {tag: 'em', id: 'mv-a', text: 'A'},
                        {tag: 'strong', id: 'mv-b', text: 'B'}
                    ]
                }
            });

            // Removed before mv-b: mv-t0 (3) + mv-f0 (2 + 1 = 3) = 6 physical DOM nodes
            const {deltas} = VdomHelper.update({
                vnode,
                vdom: {
                    tag: 'div',
                    id : 'move-host',
                    cn : [
                        {tag: 'strong', id: 'mv-b', text: 'B'},
                        {tag: 'em', id: 'mv-a', text: 'A'}
                    ]
                }
            });

            expect(deltas).toEqual([
                {action: 'moveNode',   id: 'mv-b',  index: 6, parentId: 'move-host'},
                {action: 'removeNode', id: 'mv-t0', parentId: 'move-host'},
                {action: 'removeNode', id: 'mv-f0', parentId: 'move-host'}
            ])
        })
    })
}
