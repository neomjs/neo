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
        });

        test('unwrapping children from a removed fragment shrinks deferred width for moves and following inserts', () => {
            const {vnode} = VdomHelper.create({
                vdom: {
                    tag: 'div',
                    id : 'unwrap-host',
                    cn : [
                        {tag: 'fragment', id: 'unwrap-f', cn: [{tag: 'b', id: 'unwrap-b', text: 'B'}]},
                        {tag: 'b', id: 'unwrap-k', text: 'K'}
                    ]
                }
            });

            // Before move: [start(0), B(1), end(2), K(3)].
            // Moving B shrinks deferred width 3 -> 2 (DeltaUpdates bumps 2 -> 3 before K);
            // inserting N uses physicalIndex(1) + remaining deferred width(2) = 3 (before K).
            const {deltas} = VdomHelper.update({
                vnode,
                vdom: {
                    tag: 'div',
                    id : 'unwrap-host',
                    cn : [
                        {tag: 'b', id: 'unwrap-b', text: 'B'},
                        {tag: 'b', id: 'unwrap-n', text: 'N'},
                        {tag: 'b', id: 'unwrap-k', text: 'K'}
                    ]
                }
            });

            expect(deltas).toHaveLength(3);
            expect(deltas[0]).toEqual({action: 'moveNode', id: 'unwrap-b', index: 2, parentId: 'unwrap-host'});
            expect(deltas[1]).toMatchObject({action: 'insertNode', parentId: 'unwrap-host', index: 3});
            expect(deltas[2]).toEqual({action: 'removeNode', id: 'unwrap-f', parentId: 'unwrap-host'})
        });

        test('unwrapping multiple children from a removed fragment keeps every move ahead of surviving siblings', () => {
            const {vnode} = VdomHelper.create({
                vdom: {
                    tag: 'div',
                    id : 'unwrap-multi-host',
                    cn : [
                        {
                            tag: 'fragment',
                            id : 'unwrap-multi-f',
                            cn : [
                                {tag: 'b', id: 'um-b', text: 'B'},
                                {tag: 'b', id: 'um-c', text: 'C'}
                            ]
                        },
                        {tag: 'b', id: 'um-k', text: 'K'}
                    ]
                }
            });

            // Before moves: [start(0), B(1), C(2), end(3), K(4)].
            // B shrinks 4 -> 3 (DeltaUpdates bumps 3 -> 4 before K);
            // C shrinks 3 -> 2 (physicalIndex 1 + 2 = 3, DeltaUpdates bumps 3 -> 4 before K).
            const {deltas} = VdomHelper.update({
                vnode,
                vdom: {
                    tag: 'div',
                    id : 'unwrap-multi-host',
                    cn : [
                        {tag: 'b', id: 'um-b', text: 'B'},
                        {tag: 'b', id: 'um-c', text: 'C'},
                        {tag: 'b', id: 'um-k', text: 'K'}
                    ]
                }
            });

            expect(deltas).toEqual([
                {action: 'moveNode',   id: 'um-b',           index: 3, parentId: 'unwrap-multi-host'},
                {action: 'moveNode',   id: 'um-c',           index: 3, parentId: 'unwrap-multi-host'},
                {action: 'removeNode', id: 'unwrap-multi-f', parentId: 'unwrap-multi-host'}
            ])
        });

        test('moving a child out of a removed fragment into a newly inserted wrapper shrinks deferred width for subsequent inserts', () => {
            const {vnode} = VdomHelper.create({
                vdom: {
                    tag: 'div',
                    id : 'wrap-host',
                    cn : [
                        {tag: 'fragment', id: 'wrap-f', cn: [{tag: 'b', id: 'wrap-b', text: 'B'}]},
                        {tag: 'b', id: 'wrap-k', text: 'K'}
                    ]
                }
            });

            // W inserts at index 3 (before K), moves B out of wrap-f into W (shrinking wrap-f 3 -> 2),
            // so N inserts at physicalIndex(1) + 2 = 3 (before K).
            const {deltas} = VdomHelper.update({
                vnode,
                vdom: {
                    tag: 'div',
                    id : 'wrap-host',
                    cn : [
                        {tag: 'span', id: 'wrap-w', cn: [{tag: 'b', id: 'wrap-b', text: 'B'}]},
                        {tag: 'b', id: 'wrap-n', text: 'N'},
                        {tag: 'b', id: 'wrap-k', text: 'K'}
                    ]
                }
            });

            expect(deltas).toHaveLength(4);
            expect(deltas[0]).toMatchObject({action: 'insertNode', parentId: 'wrap-host', index: 3});
            expect(deltas[1]).toEqual({action: 'moveNode', id: 'wrap-b', index: 0, parentId: 'wrap-w'});
            expect(deltas[2]).toMatchObject({action: 'insertNode', parentId: 'wrap-host', index: 3});
            expect(deltas[3]).toEqual({action: 'removeNode', id: 'wrap-f', parentId: 'wrap-host'})
        });

        test('moving an inner fragment out of a removed outer fragment uses pre-shrink index then shrinks for following inserts', () => {
            const {vnode} = VdomHelper.create({
                vdom: {
                    tag: 'div',
                    id : 'nested-frag-host',
                    cn : [
                        {
                            tag: 'fragment',
                            id : 'nf-outer',
                            cn : [{
                                tag: 'fragment',
                                id : 'nf-inner',
                                cn : [
                                    {tag: 'b', id: 'nf-b', text: 'B'},
                                    {tag: 'b', id: 'nf-c', text: 'C'}
                                ]
                            }]
                        },
                        {tag: 'b', id: 'nf-k', text: 'K'}
                    ]
                }
            });

            // nf-outer width = 6; moving fragment nf-inner (width 4) does NOT trigger element index++ in DeltaUpdates,
            // so moveNode uses index 6 (before K), then deferred width shrinks 6 -> 2, and N inserts at 4 + 2 = 6 (before K).
            const {deltas} = VdomHelper.update({
                vnode,
                vdom: {
                    tag: 'div',
                    id : 'nested-frag-host',
                    cn : [
                        {
                            tag: 'fragment',
                            id : 'nf-inner',
                            cn : [
                                {tag: 'b', id: 'nf-b', text: 'B'},
                                {tag: 'b', id: 'nf-c', text: 'C'}
                            ]
                        },
                        {tag: 'b', id: 'nf-n', text: 'N'},
                        {tag: 'b', id: 'nf-k', text: 'K'}
                    ]
                }
            });

            expect(deltas).toHaveLength(3);
            expect(deltas[0]).toEqual({action: 'moveNode', id: 'nf-inner', index: 6, parentId: 'nested-frag-host'});
            expect(deltas[1]).toMatchObject({action: 'insertNode', parentId: 'nested-frag-host', index: 6});
            expect(deltas[2]).toEqual({action: 'removeNode', id: 'nf-outer', parentId: 'nested-frag-host'})
        })
    })
}
