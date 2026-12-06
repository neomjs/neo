import {setup} from '../../setup.mjs';

const appName = 'VdomHelperTest';

setup({
    neoConfig: {
        useDomApiRenderer: false
    },
    appConfig: {
        name: appName
    }
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import StringFromVnode from '../../../../src/vdom/util/StringFromVnode.mjs';
import VdomHelper      from '../../../../src/vdom/Helper.mjs';
import VDomUtil        from '../../../../src/util/VDom.mjs';

test.describe('Neo.vdom.Helper', () => {
    test('Create Vnode', () => {
        let vdom = {tag: 'div', id: 'my-id'};
        let { vnode } = VdomHelper.create({vdom});

        expect(vnode).toEqual({
            attributes: {},
            childNodes: [],
            className : [],
            id        : 'my-id',
            nodeName  : 'div',
            style     : {},
            vtype     : 'vnode'
        });

        VDomUtil.syncVdomState(vnode, vdom);
        expect(vdom.id).toBe('my-id');
    });

    test('Modify vdom.cls', () => {
        let vdom = {tag: 'div', id: 'my-div'};
        let { vnode } = VdomHelper.create({vdom});
        VDomUtil.syncVdomState(vnode, vdom);
        const vnodeId = vnode.id;

        // Add first class
        vdom.cls = ['neo-component'];
        let { deltas, vnode: updatedVnode1 } = VdomHelper.update({vdom, vnode});

        expect(updatedVnode1).toEqual({
            attributes: {},
            childNodes: [],
            className : ['neo-component'],
            id        : vnodeId,
            nodeName  : 'div',
            style     : {},
            vtype     : 'vnode'
        });
        expect(deltas).toEqual([{id: vnodeId, cls: {add: ['neo-component']}}]);

        // Add more classes
        vdom.cls = ['neo-panel', 'neo-container', 'neo-component'];
        let { deltas: deltas2, vnode: updatedVnode2 } = VdomHelper.update({vdom, vnode: updatedVnode1});

        expect(updatedVnode2.className).toEqual(['neo-panel', 'neo-container', 'neo-component']);
        expect(deltas2).toEqual([{id: vnodeId, cls: {add: ['neo-panel', 'neo-container']}}]);

        // Remove classes
        vdom.cls = ['neo-container'];
        let { deltas: deltas3, vnode: updatedVnode3 } = VdomHelper.update({vdom, vnode: updatedVnode2});

        expect(updatedVnode3.className).toEqual(['neo-container']);
        expect(deltas3).toEqual([{id: vnodeId, cls: {remove: ['neo-panel', 'neo-component']}}]);
    });

    test('Modify vdom.style', () => {
        let vdom = {tag: 'div', id: 'my-div', cls: ['neo-container']};
        let { vnode } = VdomHelper.create({vdom});
        VDomUtil.syncVdomState(vnode, vdom);
        const vnodeId = vnode.id;

        // Add style
        vdom.style = {backgroundColor: 'red'};
        let { deltas, vnode: updatedVnode1 } = VdomHelper.update({vdom, vnode});

        expect(updatedVnode1.style).toEqual({backgroundColor: 'red'});
        expect(deltas).toEqual([{id: vnodeId, style: {backgroundColor: 'red'}}]);

        // Add more styles
        vdom.style = {backgroundColor: 'red', color: 'green', height: '100px'};
        let { deltas: deltas2, vnode: updatedVnode2 } = VdomHelper.update({vdom, vnode: updatedVnode1});

        expect(updatedVnode2.style).toEqual({backgroundColor: 'red', color: 'green', height: '100px'});
        expect(deltas2).toEqual([{id: vnodeId, style: {color: 'green', height: '100px'}}]);

        // Remove styles
        vdom.style = {color: 'green'};
        let { deltas: deltas3, vnode: updatedVnode3 } = VdomHelper.update({vdom, vnode: updatedVnode2});

        expect(updatedVnode3.style).toEqual({color: 'green'});
        expect(deltas3).toEqual([{id: vnodeId, style: {backgroundColor: null, height: null}}]);
    });

    test('Modify vdom attributes', () => {
        let vdom = {tag: 'div', id: 'my-div', cls: ['neo-container'], style: {color: 'green'}};
        let { vnode } = VdomHelper.create({vdom});
        VDomUtil.syncVdomState(vnode, vdom);
        const vnodeId = vnode.id;

        // Add attribute
        vdom.tabIndex = -1;
        let { deltas, vnode: updatedVnode1 } = VdomHelper.update({vdom, vnode});

        expect(updatedVnode1.attributes).toEqual({tabIndex: '-1'});
        expect(deltas).toEqual([{id: vnodeId, attributes: {tabIndex: '-1'}}]);

        // Change attribute
        vdom.tabIndex = 0;
        let { deltas: deltas2, vnode: updatedVnode2 } = VdomHelper.update({vdom, vnode: updatedVnode1});

        expect(updatedVnode2.attributes).toEqual({tabIndex: '0'});
        expect(deltas2).toEqual([{id: vnodeId, attributes: {tabIndex: '0'}}]);

        // Delete attribute
        delete vdom.tabIndex;
        let { deltas: deltas3, vnode: updatedVnode3 } = VdomHelper.update({vdom, vnode: updatedVnode2});

        expect(updatedVnode3.attributes).toEqual({});
        expect(deltas3).toEqual([{id: vnodeId, attributes: {tabIndex: null}}]);
    });

    test('Modify vdom cn (childNodes)', () => {
        let vdom = {tag: 'div', id: 'my-div', cls: ['neo-container'], style: {color: 'green'}};
        let { vnode } = VdomHelper.create({vdom});
        VDomUtil.syncVdomState(vnode, vdom);
        const vnodeId = vnode.id;

        // 1. Add childNodes
        vdom.cn = [{tag: 'div', id: 'child-1'}, {tag: 'div', id: 'neo-button-1'}, {tag: 'div', id: 'child-3'}];
        let output = VdomHelper.update({vdom, vnode});
        let deltas = output.deltas;
        vnode = output.vnode;
        VDomUtil.syncVdomState(vnode, vdom);

        const childIds = vnode.childNodes.map(node => node.id);

        expect(vnode).toEqual({
            attributes: {},
            className : ['neo-container'],
            id        : vnodeId,
            nodeName  : 'div',
            style     : {color: 'green'},
            vtype     : 'vnode',
            childNodes: [
                {attributes: {}, childNodes: [], className: [], id: childIds[0],  nodeName: 'div', style: {}, vtype: 'vnode'},
                {attributes: {}, childNodes: [], className: [], id: 'neo-button-1', nodeName: 'div', style: {}, vtype: 'vnode'},
                {attributes: {}, childNodes: [], className: [], id: childIds[2],  nodeName: 'div', style: {}, vtype: 'vnode'}
            ]
        });

        expect(deltas).toEqual([
            {action: 'insertNode', index: 0, outerHTML: `<div id="${childIds[0]}"></div>`,  parentId: vnodeId},
            {action: 'insertNode', index: 1, outerHTML: '<div id="neo-button-1"></div>', parentId: vnodeId},
            {action: 'insertNode', index: 2, outerHTML: `<div id="${childIds[2]}"></div>`,  parentId: vnodeId}
        ]);

        // 2. Reorder childNodes (swap)
        let tmp = vdom.cn[0];
        vdom.cn[0] = vdom.cn[2];
        vdom.cn[2] = tmp;

        output = VdomHelper.update({vdom, vnode});
        deltas = output.deltas;
        vnode = output.vnode;

        expect(vnode).toEqual({
            attributes: {},
            className : ['neo-container'],
            id        : vnodeId,
            nodeName  : 'div',
            style     : {color: 'green'},
            vtype     : 'vnode',
            childNodes: [
                {attributes: {}, childNodes: [], className: [], id: childIds[2],  nodeName: 'div', style: {}, vtype: 'vnode'},
                {attributes: {}, childNodes: [], className: [], id: 'neo-button-1', nodeName: 'div', style: {}, vtype: 'vnode'},
                {attributes: {}, childNodes: [], className: [], id: childIds[0],  nodeName: 'div', style: {}, vtype: 'vnode'}
            ]
        });

        expect(deltas).toEqual([
            {action: 'moveNode', id: childIds[2],  index: 0, parentId: vnodeId},
            {action: 'moveNode', id: 'neo-button-1', index: 1, parentId: vnodeId}
        ]);

        // 3. Left shift
        vdom.cn.push(vdom.cn.shift());
        output = VdomHelper.update({vdom, vnode});
        deltas = output.deltas;
        vnode = output.vnode;

        expect(vnode).toEqual({
            attributes: {},
            className : ['neo-container'],
            id        : vnodeId,
            nodeName  : 'div',
            style     : {color: 'green'},
            vtype     : 'vnode',
            childNodes: [
                {attributes: {}, childNodes: [], className: [], id: 'neo-button-1', nodeName: 'div', style: {}, vtype: 'vnode'},
                {attributes: {}, childNodes: [], className: [], id: childIds[0],  nodeName: 'div', style: {}, vtype: 'vnode'},
                {attributes: {}, childNodes: [], className: [], id: childIds[2],  nodeName: 'div', style: {}, vtype: 'vnode'}
            ]
        });

        expect(deltas).toEqual([
            {action: 'moveNode', id: 'neo-button-1', index: 0, parentId: vnodeId},
            {action: 'moveNode', id: childIds[0],  index: 1, parentId: vnodeId}
        ]);

        // 4. Right shift
        vdom.cn.unshift(vdom.cn.pop());
        output = VdomHelper.update({vdom, vnode});
        deltas = output.deltas;
        vnode = output.vnode;

        expect(vnode).toEqual({
            attributes: {},
            className : ['neo-container'],
            id        : vnodeId,
            nodeName  : 'div',
            style     : {color: 'green'},
            vtype     : 'vnode',
            childNodes: [
                {attributes: {}, childNodes: [], className: [], id: childIds[2],  nodeName: 'div', style: {}, vtype: 'vnode'},
                {attributes: {}, childNodes: [], className: [], id: 'neo-button-1', nodeName: 'div', style: {}, vtype: 'vnode'},
                {attributes: {}, childNodes: [], className: [], id: childIds[0],  nodeName: 'div', style: {}, vtype: 'vnode'}
            ]
        });

        expect(deltas).toEqual([
            {action: 'moveNode', id: childIds[2], index: 0, parentId: vnodeId}
        ]);
    });

    test('vdom filtering (list.Base)', () => {
        let vdom = {
            cls  : ['neo-list-container', 'neo-list'],
            id   : 'neo-list-1',
            style: {},
            tag  : 'ul',
            width: 100,
            cn: [
                {tag: 'li', cls: ['neo-list-item'], html: 'Bastian', id: 'neo-list-1__bhaustein',     tabIndex: -1},
                {tag: 'li', cls: ['neo-list-item'], html: 'Gerard',  id: 'neo-list-1__camtnbikerrwc', tabIndex: -1},
                {tag: 'li', cls: ['neo-list-item'], html: 'Jozef',   id: 'neo-list-1__jsakalos',      tabIndex: -1},
                {tag: 'li', cls: ['neo-list-item'], html: 'Nils',    id: 'neo-list-1__mrsunshine',    tabIndex: -1},
                {tag: 'li', cls: ['neo-list-item'], html: 'Rich',    id: 'neo-list-1__rwaters',       tabIndex: -1},
                {tag: 'li', cls: ['neo-list-item'], html: 'Tobias',  id: 'neo-list-1__tobiu',         tabIndex: -1}
            ]
        };

        let { vnode } = VdomHelper.create({vdom});
        expect(vnode.childNodes.length).toBe(6);

        // remove items at index: 2, 3, 4
        vdom.cn = [
            {tag: 'li', cls: ['neo-list-item'], html: 'Bastian', id: 'neo-list-1__bhaustein',     tabIndex: -1},
            {tag: 'li', cls: ['neo-list-item'], html: 'Gerard',  id: 'neo-list-1__camtnbikerrwc', tabIndex: -1},
            {tag: 'li', cls: ['neo-list-item'], html: 'Tobias',  id: 'neo-list-1__tobiu',         tabIndex: -1}
        ];
        let { deltas, vnode: updatedVnode1 } = VdomHelper.update({vdom, vnode});

        expect(updatedVnode1.childNodes.length).toBe(3);
        expect(deltas.length).toBe(3);
        expect(deltas).toEqual([
            {action: 'removeNode', id: 'neo-list-1__jsakalos'},
            {action: 'removeNode', id: 'neo-list-1__mrsunshine'},
            {action: 'removeNode', id: 'neo-list-1__rwaters'}
        ]);

        // recreate the 3 removed items
        vdom.cn = [
            {tag: 'li', cls: ['neo-list-item'], html: 'Bastian', id: 'neo-list-1__bhaustein',     tabIndex: -1},
            {tag: 'li', cls: ['neo-list-item'], html: 'Gerard',  id: 'neo-list-1__camtnbikerrwc', tabIndex: -1},
            {tag: 'li', cls: ['neo-list-item'], html: 'Jozef',   id: 'neo-list-1__jsakalos',      tabIndex: -1},
            {tag: 'li', cls: ['neo-list-item'], html: 'Nils',    id: 'neo-list-1__mrsunshine',    tabIndex: -1},
            {tag: 'li', cls: ['neo-list-item'], html: 'Rich',    id: 'neo-list-1__rwaters',       tabIndex: -1},
            {tag: 'li', cls: ['neo-list-item'], html: 'Tobias',  id: 'neo-list-1__tobiu',         tabIndex: -1}
        ];

        let { deltas: deltas2, vnode: updatedVnode2 } = VdomHelper.update({vdom, vnode: updatedVnode1});
        expect(updatedVnode2.childNodes.length).toBe(6);
        expect(deltas2.length).toBe(3);

        // remove items at index: 2, 4, switch nils & tobi
        vdom.cn = [
            {tag: 'li', cls: ['neo-list-item'], html: 'Bastian', id: 'neo-list-1__bhaustein',     tabIndex: -1},
            {tag: 'li', cls: ['neo-list-item'], html: 'Gerard',  id: 'neo-list-1__camtnbikerrwc', tabIndex: -1},
            {tag: 'li', cls: ['neo-list-item'], html: 'Tobias',  id: 'neo-list-1__tobiu',         tabIndex: -1},
            {tag: 'li', cls: ['neo-list-item'], html: 'Nils',    id: 'neo-list-1__mrsunshine',    tabIndex: -1}
        ];

        let { deltas: deltas3, vnode: updatedVnode3 } = VdomHelper.update({vdom, vnode: updatedVnode2});
        expect(deltas3.length).toBe(3);

        // remove first list item
        vdom.cn.splice(0, 1);
        let { deltas: deltas4, vnode: updatedVnode4 } = VdomHelper.update({vdom, vnode: updatedVnode3});
        expect(deltas4.length).toBe(1);

        // restore the initial list state
        vdom.cn = [
            {tag: 'li', cls: ['neo-list-item'], html: 'Bastian', id: 'neo-list-1__bhaustein',     tabIndex: -1},
            {tag: 'li', cls: ['neo-list-item'], html: 'Gerard',  id: 'neo-list-1__camtnbikerrwc', tabIndex: -1},
            {tag: 'li', cls: ['neo-list-item'], html: 'Jozef',   id: 'neo-list-1__jsakalos',      tabIndex: -1},
            {tag: 'li', cls: ['neo-list-item'], html: 'Nils',    id: 'neo-list-1__mrsunshine',    tabIndex: -1},
            {tag: 'li', cls: ['neo-list-item'], html: 'Rich',    id: 'neo-list-1__rwaters',       tabIndex: -1},
            {tag: 'li', cls: ['neo-list-item'], html: 'Tobias',  id: 'neo-list-1__tobiu',         tabIndex: -1}
        ];
        let { vnode: updatedVnode5 } = VdomHelper.update({vdom, vnode: updatedVnode4});
        expect(updatedVnode5.childNodes.length).toBe(6);
    });

    test('Sorting', () => {
        let vdom = {
            id: 'root', cn: [
                {id: '0', html: 'g'},
                {id: '1', html: 'g'},
                {id: '2', html: 'g'},
                {id: '3', html: 'g'},
                {id: '4', html: 'm'},
                {id: '5', html: 'm'},
                {id: '6', html: 'w'},
                {id: '7', html: 'w'},
                {id: '8', html: 'w'},
                {id: '9', html: 'w'}
            ]
        };

        let { vnode } = VdomHelper.create({vdom});

        vdom.cn = [
            {id: '9', html: 'w'},
            {id: '8', html: 'w'},
            {id: '7', html: 'w'},
            {id: '6', html: 'w'},
            {id: '4', html: 'm'},
            {id: '5', html: 'm'},
            {id: '3', html: 'g'},
            {id: '2', html: 'g'},
            {id: '1', html: 'g'},
            {id: '0', html: 'g'}
        ];

        let { vnode: updatedVnode } = VdomHelper.update({vdom, vnode});

        expect(updatedVnode.childNodes.map(c => c.id)).toEqual(['9', '8', '7', '6', '4', '5', '3', '2', '1', '0']);
    });

    test('Replacing a parent node with one child', () => {
        let vdom = {id: 'level-1', cn: [{id: 'level-2', cn: [{id: 'level-3'}]}]};
        let { vnode } = VdomHelper.create({vdom});

        // replace level 2 with level 3
        vdom.cn = vdom.cn[0].cn;
        let { deltas, vnode: updatedVnode } = VdomHelper.update({vdom, vnode});

        expect(updatedVnode.childNodes.length).toBe(1);
        expect(updatedVnode.childNodes[0].id).toBe('level-3');
        expect(deltas).toEqual([
            {action: 'moveNode',   id: 'level-3', index: 1, parentId: 'level-1'},
            {action: 'removeNode', id: 'level-2'}
        ]);
    });

    test('Replacing a parent node with multiple children', () => {
        let vdom = {id: 'level-1', cn: [{id: 'level-2', cn: [{id: 'level-3-1'}, {id: 'level-3-2'}]}]};
        let { vnode } = VdomHelper.create({vdom});

        // replace level 2 with level 3
        vdom.cn = vdom.cn[0].cn;
        let { deltas, vnode: updatedVnode } = VdomHelper.update({vdom, vnode});

        expect(updatedVnode.childNodes.length).toBe(2);
        expect(updatedVnode.childNodes[0].id).toBe('level-3-1');
        expect(updatedVnode.childNodes[1].id).toBe('level-3-2');
        expect(deltas).toEqual([
            {action: 'moveNode', id: 'level-3-1', index: 1, parentId: 'level-1'},
            {action: 'moveNode', id: 'level-3-2', index: 2, parentId: 'level-1'},
            {action: 'removeNode', id: 'level-2'}
        ]);
    });

    test('Replacing a parent node with multiple children & adding a new node', () => {
        let vdom = {id: 'level-1', cn: [{id: 'level-2', cn: [{id: 'level-3-1'}, {id: 'level-3-2'}]}]};
        let { vnode } = VdomHelper.create({vdom});

        vdom = {
            id: 'level-1', cn: [
                {id: 'level-3-1'},
                {id: 'new-node'},
                {id: 'level-3-2'}
            ]
        };

        let { deltas, vnode: updatedVnode } = VdomHelper.update({vdom, vnode});

        expect(updatedVnode.childNodes.length).toBe(3);
        expect(updatedVnode.childNodes[1].id).toBe('new-node');
        expect(deltas.length).toBe(4);
    });

    // A dock tab label that loses its stack handle: [text, handle] becomes a plain string. The
    // remove bucket applies after the textContent update, so a removeAll would erase the new label.
    test('Children collapsing to text keep the text: no removeAll follows the textContent update', () => {
        let vdom = {id: 'label', tag: 'span', cn: [
            {vtype: 'text', id: 'label-text', text: 'Metrics'},
            {tag: 'span', id: 'label-handle', text: '⠿'}
        ]};
        let { vnode } = VdomHelper.create({vdom});

        vdom = {id: 'label', tag: 'span', text: 'Metrics'};

        let { deltas } = VdomHelper.update({vdom, vnode});

        expect(deltas).toEqual([{id: 'label', textContent: 'Metrics'}]);
    });

    test('Children collapsing to markup keep the markup: no removeAll follows the innerHTML update', () => {
        let vdom = {id: 'label', tag: 'span', cn: [{id: 'label-a'}, {id: 'label-b'}]};
        let { vnode } = VdomHelper.create({vdom});

        vdom = {id: 'label', tag: 'span', html: '<b>Metrics</b>'};

        let { deltas } = VdomHelper.update({vdom, vnode});

        expect(deltas).toEqual([{id: 'label', innerHTML: '<b>Metrics</b>'}]);
    });

    test('Children collapsing to nothing still clear the node', () => {
        let vdom = {id: 'list', cn: [{id: 'item-1'}, {id: 'item-2'}]};
        let { vnode } = VdomHelper.create({vdom});

        vdom = {id: 'list', cn: []};

        let { deltas } = VdomHelper.update({vdom, vnode});

        expect(deltas).toEqual([{action: 'removeAll', parentId: 'list'}]);
    });

    // An unchanged empty value emits no update, so nothing else would clear the children
    for (const key of ['text', 'html']) {
        test(`Children collapsing under an unchanged empty ${key} still clear the node`, () => {
            let vdom = {id: 'parent', [key]: '', cn: [{id: 'a', tag: 'span', text: 'A'}, {id: 'b', tag: 'span', text: 'B'}]};
            let { vnode } = VdomHelper.create({vdom});

            vdom = {id: 'parent', [key]: '', cn: []};

            let { deltas } = VdomHelper.update({vdom, vnode});

            expect(deltas).toEqual([{action: 'removeAll', parentId: 'parent'}]);
        })
    }

    test('vdom.data flattens nested objects, decamels keys, skips null/undefined, and stringifies leaves', () => {
        let vdom = {
            tag : 'a',
            id  : 'chapter-link',
            data: {
                recordId: 42,
                active  : false,
                empty   : '',
                omitted : null,
                missing : undefined,
                ids     : [1, 2],
                book    : {
                    chapter: 'ch-1',
                    pageId : 'p-01',
                    empty  : {},
                    ignored: null,
                    meta   : {
                        sectionIndex: 0,
                        unused      : undefined
                    }
                },
                neo: {
                    workerClick: 'true'
                }
            }
        };

        let { vnode } = VdomHelper.create({vdom});

        expect(vnode.attributes).toEqual({
            'data-record-id'              : '42',
            'data-active'                 : 'false',
            'data-empty'                  : '',
            'data-ids'                    : '1,2',
            'data-book-chapter'           : 'ch-1',
            'data-book-page-id'           : 'p-01',
            'data-book-meta-section-index': '0',
            'data-neo-worker-click'       : 'true'
        });

        let html = StringFromVnode.create(vnode);
        expect(html).toContain('data-book-chapter="ch-1"');
        expect(html).toContain('data-neo-worker-click="true"');
        expect(html).toContain('data-book-meta-section-index="0"');
        expect(html).not.toContain('data-omitted');
        expect(html).not.toContain('data-missing');
        expect(html).not.toContain('data-book-ignored');
        expect(html).not.toContain('data-book-empty');
        expect(html).not.toContain('data-book-meta-unused');
    });

    test('vdom.data null/undefined diffing emits zero spurious deltas and removes previously set attributes cleanly', () => {
        let vdom = {
            tag : 'button',
            id  : 'action-btn',
            data: {
                book: {
                    action: 'open',
                    page  : null
                }
            }
        };

        let { vnode } = VdomHelper.create({vdom});
        VDomUtil.syncVdomState(vnode, vdom);

        // Adding another null/undefined data key must emit zero deltas
        vdom.data.neo = {workerClick: null, extra: undefined};
        let { deltas: noOpDeltas, vnode: vnode2 } = VdomHelper.update({vdom, vnode});
        expect(noOpDeltas).toEqual([]);
        expect(vnode2.attributes).toEqual({'data-book-action': 'open'});

        // Setting a previously set nested key to null must emit a clean removal delta
        vdom.data.book.action = null;
        vdom.data.book.page   = 'p-02';
        let { deltas: updateDeltas, vnode: vnode3 } = VdomHelper.update({vdom, vnode: vnode2});
        expect(updateDeltas).toEqual([{
            id        : 'action-btn',
            attributes: {
                'data-book-action': null,
                'data-book-page'  : 'p-02'
            }
        }]);
        expect(vnode3.attributes).toEqual({'data-book-page': 'p-02'});
    });

    test('vdom.data recognizes plain dictionaries with own constructor keys and null-prototype objects while keeping non-plain objects as leaves', () => {
        class CustomValue {
            toString() {
                return 'custom-leaf'
            }
        }

        const fixedDate  = new Date(Date.UTC(2026, 0, 1)),
              customLeaf = new CustomValue(),
              nestedDict = Object.assign(Object.create(null), {
                  constructor: 'desk',
                  pageId     : 'p1',
                  omitted    : null
              }),
              rootDict   = Object.assign(Object.create(null), {
                  constructor: 'root-val',
                  book       : nestedDict,
                  plain      : {constructor: 'chair', chapterId: 'c1'},
                  ids        : [1, 2],
                  created    : fixedDate,
                  pattern    : /ab/,
                  custom     : customLeaf
              });

        let { vnode: rootDictVnode } = VdomHelper.create({vdom: {tag: 'div', id: 'dict-root', data: rootDict}});

        expect(rootDictVnode.attributes).toEqual({
            'data-constructor'      : 'root-val',
            'data-book-constructor' : 'desk',
            'data-book-page-id'     : 'p1',
            'data-plain-constructor': 'chair',
            'data-plain-chapter-id' : 'c1',
            'data-ids'              : '1,2',
            'data-created'          : fixedDate + '',
            'data-pattern'          : '/ab/',
            'data-custom'           : 'custom-leaf'
        });

        let { vnode: ownCtorVnode } = VdomHelper.create({
            vdom: {
                tag : 'div',
                id  : 'own-ctor',
                data: {
                    constructor: 'top',
                    book       : {constructor: 'desk', pageId: 'p1'},
                    nullCtor   : {constructor: null, chapterId: 'c2'}
                }
            }
        });

        expect(ownCtorVnode.attributes).toEqual({
            'data-constructor'         : 'top',
            'data-book-constructor'    : 'desk',
            'data-book-page-id'        : 'p1',
            'data-null-ctor-chapter-id': 'c2'
        });

        // Non-plain root data objects (arrays, Dates, class instances) remain no-ops
        let { vnode: arrayRootVnode }  = VdomHelper.create({vdom: {tag: 'div', id: 'arr-root', data: ['a', 'b']}}),
            { vnode: dateRootVnode }   = VdomHelper.create({vdom: {tag: 'div', id: 'date-root', data: fixedDate}}),
            { vnode: customRootVnode } = VdomHelper.create({vdom: {tag: 'div', id: 'custom-root', data: customLeaf}});

        expect(arrayRootVnode.attributes).toEqual({});
        expect(dateRootVnode.attributes).toEqual({});
        expect(customRootVnode.attributes).toEqual({});
    });

    test('explicitly empty data-* attributes stay retained across updates, emit no repeat phantom deltas, and leave non-data/value removal unchanged', () => {
        let vdom = {
            tag  : 'input',
            id   : 'data-empty-node',
            title: 'initial-tip',
            value: 'initial-val',
            data : {
                sample : 'x',
                book   : {flag: 'on'},
                omitted: null,
                missing: undefined
            },
            'data-direct': 'y'
        };

        let { vnode } = VdomHelper.create({vdom});
        VDomUtil.syncVdomState(vnode, vdom);

        // Non-empty -> empty string on data-* keeps '' in retained vnode.attributes, while non-data/value still clear
        vdom.data.sample       = '';
        vdom.data.book.flag    = '';
        vdom['data-direct']    = '';
        vdom.title             = '';
        vdom.value             = '';

        let { deltas: toEmptyDeltas, vnode: vnode2 } = VdomHelper.update({vdom, vnode});

        expect(toEmptyDeltas).toEqual([{
            id        : 'data-empty-node',
            attributes: {
                'data-sample'   : '',
                'data-book-flag': '',
                'data-direct'   : '',
                title           : '',
                value           : ''
            }
        }]);
        expect(vnode2.attributes).toEqual({
            'data-sample'   : '',
            'data-book-flag': '',
            'data-direct'   : ''
        });

        // Repeating the unchanged empty data-* values must emit zero phantom deltas
        delete vdom.title;
        delete vdom.value;
        let { deltas: repeatDeltas, vnode: vnode3 } = VdomHelper.update({vdom, vnode: vnode2});

        expect(repeatDeltas).toEqual([]);
        expect(vnode3.attributes).toEqual({
            'data-sample'   : '',
            'data-book-flag': '',
            'data-direct'   : ''
        });

        // Setting empty data-* attributes to null / undefined removes them cleanly and settles to zero deltas
        vdom.data.sample    = null;
        vdom.data.book.flag = undefined;
        vdom['data-direct'] = null;

        let { deltas: removeDeltas, vnode: vnode4 } = VdomHelper.update({vdom, vnode: vnode3});

        expect(removeDeltas).toEqual([{
            id        : 'data-empty-node',
            attributes: {
                'data-sample'   : null,
                'data-book-flag': null,
                'data-direct'   : null
            }
        }]);
        expect(vnode4.attributes).toEqual({});

        let { deltas: postRemoveNoOp } = VdomHelper.update({vdom, vnode: vnode4});
        expect(postRemoveNoOp).toEqual([]);

        // Absent -> empty string emits '' and retains it on the VNode
        vdom.data.sample = '';

        let { deltas: addEmptyDeltas, vnode: vnode5 } = VdomHelper.update({vdom, vnode: vnode4});

        expect(addEmptyDeltas).toEqual([{
            id        : 'data-empty-node',
            attributes: {'data-sample': ''}
        }]);
        expect(vnode5.attributes).toEqual({'data-sample': ''});

        let { deltas: postAddNoOp } = VdomHelper.update({vdom, vnode: vnode5});
        expect(postAddNoOp).toEqual([]);
    });
});
