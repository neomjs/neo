import {setup} from '../../setup.mjs';

const appName = 'BoardRefusalsTest';

setup({
    neoConfig: {allowVdomUpdatesInTests: false, unitTestMode: true, useDomApiRenderer: false},
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}
});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import Store           from '../../../../src/data/Store.mjs';
import Container       from '../../../../src/container/Base.mjs';
import Rectangle       from '../../../../src/util/Rectangle.mjs';
import Board           from '../../../../src/board/Container.mjs';
import BoardSortZone   from '../../../../src/board/SortZone.mjs';
import CardModel       from '../../../../src/board/CardModel.mjs';

/**
 * @summary A board that refuses: `cardValidator`, `acceptsFrom` and `wipPolicy: 'block'` stop every path that moves a
 * card before anything is written, a drop of several cards moves all or none, a limit counts the whole status, and
 * `editable: false` takes the user's writes away while code still moves cards.
 */
const
    rows = () => [
        {id: 'a', title: 'A', status: 'todo',  order: 1000, lane: 'x', progress: 0},
        {id: 'b', title: 'B', status: 'todo',  order: 2000, lane: 'y', progress: 0},
        {id: 'c', title: 'C', status: 'doing', order: 1000, lane: 'x', progress: 0},
        {id: 'd', title: 'D', status: 'doing', order: 2000, lane: 'x', progress: 100},
        {id: 'e', title: 'E', status: 'doing', order: 3000, lane: 'y', progress: 100}
    ],
    columns = (limit=null) => [{status: 'todo', title: 'To do'}, {status: 'doing', title: 'Doing', wipLimit: limit}, {status: 'done', title: 'Done'}],
    armed   = card => (card.wrapperCls || []).includes('neo-draggable'),
    marked  = column => column.cls.includes('neo-board-column-refused');

test.describe('Neo.board.Container refusals', () => {
    let board, originalDomAccess, realApplyDeltas, realGetDomRect, refused, store, writes;

    const
        create = (config={}, data=rows()) => {
            store   = Neo.create(Store, {keyProperty: 'id', model: CardModel, data});
            board   = Neo.create(Board, {appName, columns: columns(), store, ...config});
            refused = [];
            writes  = [];
            store.on('recordChange', ({record}) => writes.push(record.id));
            board.on('cardRefused', data => refused.push(data));
            return board
        },
        // Columns side by side, 300px wide; cards 80px high in a column's body
        rectFor = id => {
            let card = [...board.cardMap.values()].find(item => item.id === id),
                body = card?.parent,
                i;

            if (card) {
                return new Rectangle(board.items.indexOf(body.parent) * 300, 60 + body.items.indexOf(card) * 100, 280, 80)
            }

            i = board.items.findIndex(column => id === column.id || id.startsWith(`${column.body.id}`));
            return i < 0 ? new Rectangle(0, 0, 1200, 600) : new Rectangle(i * 300, id === board.items[i].id ? 0 : 50, 280, 500)
        },
        startZone = async config => {
            create({sortZoneConfig: {module: BoardSortZone, timeout: () => Promise.resolve()}, ...config});

            for (let i = 0; i < 10 && !board.sortZone; i++) {
                await Promise.resolve()
            }

            board.items.forEach(column => column.body.getVdomItemsRoot().id ??= `${column.body.id}__cards`);

            Object.assign(board.sortZone, {
                dragEnd  : () => {},
                dragStart: async () => {
                    Object.assign(board.sortZone, {boundaryContainerRect: new Rectangle(0, 0, 1200, 600), offsetX: 0, offsetY: 0})
                }
            });

            return board.sortZone
        },
        drag = (zone, key) => zone.onDragStart({clientX: 100, clientY: 70, path: [{id: board.getCard(key).id}]});

    test.beforeEach(() => {
        const domAccess = Neo.ns('Neo.main.DomAccess', true);

        realApplyDeltas   = Neo.applyDeltas;
        realGetDomRect    = Container.prototype.getDomRect;
        originalDomAccess = {
            getAttributes: Object.getOwnPropertyDescriptor(domAccess, 'getAttributes'),
            syncModalMask: Object.getOwnPropertyDescriptor(domAccess, 'syncModalMask'),
            trapFocus    : Object.getOwnPropertyDescriptor(domAccess, 'trapFocus')
        };

        Neo.applyDeltas                 = () => Promise.resolve();
        domAccess.getAttributes         = () => Promise.resolve({scrollTop: 0});
        domAccess.syncModalMask       ??= () => {};
        domAccess.trapFocus           ??= () => {};
        Container.prototype.getDomRect  = ids => Promise.resolve(Array.isArray(ids) ? ids.map(rectFor) : rectFor(ids))
    });

    test.afterEach(() => {
        const domAccess = Neo.main.DomAccess;

        try {
            board?.destroy();
            store?.destroy()
        } finally {
            board                          = store = null;
            Neo.applyDeltas                = realApplyDeltas;
            Container.prototype.getDomRect = realGetDomRect;

            for (const [key, descriptor] of Object.entries(originalDomAccess)) {
                if (descriptor) {
                    Object.defineProperty(domAccess, key, descriptor)
                } else {
                    delete domAccess[key]
                }
            }
        }
    });

    test('a refusing cardValidator stops moveCard: no write, the refusal returned, announced and fired once', () => {
        let asked = [];
        create({cardValidator: edit => {asked.push(edit); return edit.to.status === 'done' ? 'Needs a review' : undefined}});

        const record = store.get('a');

        expect(board.moveCard({key: 'a', status: 'done'})).toEqual({status: 'refused', message: 'Needs a review'});
        expect(writes).toEqual([]);
        expect(record.status).toBe('todo');
        expect(board.liveRegionNode.text).toBe('Needs a review');
        expect(refused).toEqual([{
            action : 'move',
            from   : {index: 0, lane: null, status: 'todo'},
            id     : board.id,
            message: 'Needs a review',
            record,
            to     : {index: 0, lane: null, status: 'done'}
        }].map(({id, ...data}) => expect.objectContaining(data)));
        expect(asked).toHaveLength(1);
        expect(asked[0].records).toEqual([record]);

        expect(board.moveCard({key: 'a', status: 'doing', index: 1})).toBe(record);
        expect(asked[1].to).toEqual({index: 1, lane: null, status: 'doing'});
        expect(writes).toEqual(['a'])
    });

    test('true and undefined allow, false refuses with a default message, and a write that changes nothing never asks', () => {
        let answer = true, count = 0;
        create({cardValidator: () => {count++; return answer}});

        expect(board.moveCard({key: 'c', status: 'doing', index: 0, fields: {title: 'C'}})).toBe(store.get('c'));
        count = 0;
        store.get('c').order = 1000;
        expect(board.moveCard({key: 'a', status: 'done'})).toBe(store.get('a'));
        expect(count).toBe(1);

        // Alone in its column at order 1000: the same place, so nothing to refuse
        answer = false;
        expect(store.get('a').order).toBe(1000);
        expect(board.moveCard({key: 'a'})).toBe(store.get('a'));
        expect(count).toBe(1);

        expect(board.moveCard({key: 'b', status: 'done'})).toEqual({status: 'refused', message: 'B cannot move there'})
    });

    test('cardValidator takes a method name', () => {
        class NamedRuleBoard extends Board {
            static config = {className: 'Test.board.NamedRuleBoard', cardValidator: 'checkCard'}

            checkCard({record, to}) {
                return this.locked === to.status ? `${record.title} stays` : true
            }

            locked = 'done'
        }
        NamedRuleBoard = Neo.setupClass(NamedRuleBoard);

        store = Neo.create(Store, {keyProperty: 'id', model: CardModel, data: rows()});
        board = Neo.create(NamedRuleBoard, {appName, columns: columns(), store});

        expect(board.moveCard({key: 'a', status: 'done'}).message).toBe('A stays');
        expect(board.moveCard({key: 'a', status: 'doing'})).toBe(store.get('a'))
    });

    test('a record whose own status is "refused" is a moved record, not a refusal', () => {
        create({columns: [{status: 'todo'}, {status: 'refused'}]});

        const record = store.get('a'), moved = board.moveCard({key: 'a', status: 'refused'});

        expect(moved).toBe(record);
        expect(board.isRefusal(moved, record)).toBe(false)
    });

    test('acceptsFrom names the source statuses and leaves moves inside the column alone', () => {
        create();
        board.getColumn('done').acceptsFrom  = ['doing'];
        board.getColumn('doing').acceptsFrom = [];

        expect(board.moveCard({key: 'a', status: 'done'})).toEqual({status: 'refused', message: 'Done does not take cards from To do'});
        expect(board.moveCard({key: 'c', status: 'done'})).toBe(store.get('c'));
        expect(board.moveCard({key: 'e', index: 0})).toBe(store.get('e'));
        expect(board.moveCard({key: 'a', status: 'doing'}).status).toBe('refused')
    });

    test('wipPolicy block refuses the card above the limit; reorder, move out and a mark-only board still work', () => {
        create({columns: columns(3), wipPolicy: 'block'});

        expect(board.moveCard({key: 'a', status: 'doing'})).toEqual({status: 'refused', message: 'Doing is limited to 3 cards'});
        expect(board.moveCard({key: 'e', index: 0})).toBe(store.get('e'));
        expect(board.moveCard({key: 'c', status: 'done'})).toBe(store.get('c'));
        expect(board.moveCard({key: 'a', status: 'doing'})).toBe(store.get('a'));

        board.wipPolicy = 'mark';
        expect(board.moveCard({key: 'b', status: 'doing'})).toBe(store.get('b'));
        expect(board.getColumn('doing').isWipExceeded).toBe(true)
    });

    test('a limit counts the status in every lane and under any filter', () => {
        create({columns: columns(3), laneField: 'lane', wipPolicy: 'block'});

        for (const lane of ['x', 'y']) {
            expect(board.getColumn('doing', lane).statusTotal).toBe(3);
            expect(board.moveCard({key: 'b', status: 'doing', lane}).status, lane).toBe('refused')
        }

        // A lane change keeps the total
        expect(board.moveCard({key: 'c', lane: 'y'})).toBe(store.get('c'));

        store.filters = [{property: 'progress', operator: '>=', value: 50}];
        expect(board.getColumn('doing', 'y').count).toBe(1);
        expect(board.getColumn('doing', 'y').statusTotal).toBe(3);
        expect(board.moveCard({key: 'a', status: 'doing', lane: 'y'}).status).toBe('refused')
    });

    test('the WIP mark follows the status total in every lane, through moves, filters, adds and removes', () => {
        create({columns: columns(3), laneField: 'lane'});

        const exceeded = () => ['x', 'y'].map(lane => board.getColumn('doing', lane).cls.includes('neo-board-column-wip-exceeded'));

        expect(exceeded()).toEqual([false, false]);
        board.moveCard({key: 'a', status: 'doing'});
        expect(exceeded()).toEqual([true, true]);
        store.filters = [{property: 'progress', operator: '>=', value: 50}];
        expect(exceeded()).toEqual([true, true]);
        store.allItems.get('a').status = 'todo';
        expect(exceeded()).toEqual([false, false]);
        store.clearFilters();
        store.add({id: 'f', title: 'F', status: 'doing', order: 9000, lane: 'x'});
        expect(exceeded()).toEqual([true, true]);
        store.remove('f');
        expect(exceeded()).toEqual([false, false])
    });

    test('the header shows the total against the limit, and the own count beside it only while they differ', () => {
        create({columns: columns(3), laneField: 'lane'});

        const badges = (lane, status='doing') => board.getColumn(status, lane).header.vdom.cn
            .filter(node => /__(count|shown)$/.test(node.id)).map(node => node.text);

        expect(badges('x')).toEqual(['3/3', '2']);
        expect(badges('y')).toEqual(['3/3', '1']);
        expect(badges('x', 'todo')).toEqual(['1']);

        board.laneField = null;
        expect(badges(null)).toEqual(['3/3']);
        store.filters = [{property: 'progress', operator: '>=', value: 50}];
        expect(badges(null)).toEqual(['3/3', '2'])
    });

    test('an unknown wipPolicy keeps the current one', () => {
        create();
        const error = console.error;
        console.error = () => {};
        try {board.wipPolicy = 'explode'} finally {console.error = error}
        expect(board.wipPolicy).toBe('mark')
    });

    test('a refused Ctrl+Arrow writes nothing and keeps the refusal as the last announcement', async () => {
        create({cardValidator: () => 'Not today'});
        board.selectionModel.focusedKey = 'a';

        expect(await board.selectionModel.onKeyDownCtrlRight()).toBeNull();
        expect(await board.selectionModel.onKeyDownCtrlDown()).toBeNull();
        expect(writes).toEqual([]);
        expect(refused).toHaveLength(2);
        expect(board.selectionModel.focusedKey).toBe('a');
        expect(board.liveRegionNode.text).toBe('Not today')
    });

    test('a refused editor Save keeps the dialog open with its values', () => {
        let answer = 'Not today';
        create({cardValidator: () => answer});

        const editor = board.openCardEditor('a');

        editor.setFieldValue('title', 'A2');
        editor.setFieldValue('status', 'done');

        expect(editor.save()).toBeNull();
        expect(writes).toEqual([]);
        expect(editor.hidden).toBe(false);
        expect(editor.getFieldValue('title')).toBe('A2');
        expect(editor.getFieldValue('status')).toBe('done');
        const refusal = editor.footerToolbar.items.find(item => item.id.endsWith('__refusal'));
        expect([refusal.hidden, refusal.text]).toEqual([false, 'Not today']);

        answer = true;
        expect(editor.save()).toEqual({status: 'done', title: 'A2'});
        expect(editor.hidden).toBe(true);
        board.openCardEditor('b');
        expect(refusal.hidden).toBe(true);
        editor.cancel();
        expect(writes).toEqual(['a'])
    });

    test('a refused drag marks the column while the card is over it, and the drop writes nothing', async () => {
        const zone = await startZone({cardValidator: ({to}) => to.status !== 'done' || 'Needs a review'}),
              card = board.getCard('a');

        await drag(zone, 'a');
        await zone.onDragMove({clientX: 700, clientY: 160});
        expect(marked(board.getColumn('done'))).toBe(true);
        expect(refused).toEqual([]);

        await zone.onDragMove({clientX: 400, clientY: 160});
        expect(marked(board.getColumn('done'))).toBe(false);
        expect(marked(board.getColumn('doing'))).toBe(false);

        await zone.onDragMove({clientX: 700, clientY: 160});
        await zone.onDragEnd({});

        expect(board.items.some(marked)).toBe(false);
        expect(writes).toEqual([]);
        expect(refused.map(({message, record}) => [record.id, message])).toEqual([['a', 'Needs a review']]);
        expect(board.getColumn('todo').body.items[0]).toBe(card)
    });

    test('a drop of several cards with one refused card moves none, and an admitted one never stops halfway', async () => {
        let   rule = ({record}) => record.id !== 'b' || 'B stays';
        const zone = await startZone({cardValidator: edit => rule(edit)}),
              drop = async () => {
                  board.selectionModel.setSelection(['a', 'b']);
                  await drag(zone, 'a');
                  await zone.onDragMove({clientX: 700, clientY: 160});
                  await zone.onDragEnd({})
              };

        await drop();
        expect(writes).toEqual([]);
        expect(refused.map(({record}) => record.id)).toEqual(['b']);

        // Refuses once a card has landed: judged before the first write, so both land
        rule = () => board.getColumnRecords('done').length ? 'Full' : true;
        await drop();
        expect(board.getColumnRecords('done').map(record => record.id)).toEqual(['a', 'b']);
        expect(refused).toHaveLength(1);
        expect(board.admittedRecords).toBeNull()
    });

    test('a block limit judges a drop of several cards by all of them', async () => {
        const zone = await startZone({columns: columns(4), wipPolicy: 'block'});

        board.selectionModel.setSelection(['a', 'b']);
        await drag(zone, 'a');
        await zone.onDragMove({clientX: 400, clientY: 160});
        expect(marked(board.getColumn('doing'))).toBe(true);
        await zone.onDragEnd({});
        expect(writes).toEqual([]);

        board.selectionModel.setSelection(['a']);
        await drag(zone, 'a');
        await zone.onDragMove({clientX: 400, clientY: 160});
        await zone.onDragEnd({});
        expect(writes).toEqual(['a']);
        expect(board.getColumn('doing').statusTotal).toBe(4)
    });

    test('editable blocks and unblocks drag, move keys, rename and Save at runtime, later cards included; code still moves', async () => {
        const zone = await startZone();
        let   editor;

        board.getCard('a').startTitleEdit();
        board.editable = false;

        expect(board.cls).toContain('neo-board-readonly');
        expect(board.getCard('a').isEditingTitle).toBe(false);
        store.add({id: 'f', title: 'F', status: 'todo', order: 9000});
        expect([...board.cardMap.values()].some(armed)).toBe(false);

        await drag(zone, 'a');
        expect(zone.dragComponent).toBeFalsy();

        board.selectionModel.focusedKey = 'a';
        expect(await board.selectionModel.onKeyDownCtrlRight()).toBeNull();
        expect(await board.selectionModel.onKeyDownCtrlDown()).toBeNull();
        expect(board.getCard('f').startTitleEdit()).toBeNull();

        editor = board.openCardEditor('a');
        const saveButton = editor.footerToolbar.items.find(item => item.id.endsWith('__save'));
        expect(saveButton.hidden).toBe(true);
        editor.setFieldValue('title', 'A2');
        expect(editor.save()).toBeNull();
        expect(writes).toEqual([]);

        expect(board.moveCard({key: 'b', status: 'done'})).toBe(store.get('b'));

        board.editable = true;
        expect(board.cls).not.toContain('neo-board-readonly');
        expect(saveButton.hidden).toBe(false);
        expect(editor.save()).toEqual({title: 'A2'});
        expect([...board.cardMap.values()].every(armed)).toBe(true);
        expect(board.getCard('f').startTitleEdit()).toBeTruthy();
        board.getCard('f').cancelTitleEdit();
        await board.selectionModel.onKeyDownCtrlRight();
        expect(store.get('a').status).toBe('doing')
    });

    test('a board that turns read-only during a drag drops nothing', async () => {
        const zone = await startZone();

        await drag(zone, 'a');
        await zone.onDragMove({clientX: 700, clientY: 160});
        board.editable = false;
        await zone.onDragEnd({});

        expect(writes).toEqual([]);
        expect(refused).toEqual([])
    })
});
