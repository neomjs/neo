import {setup} from '../../setup.mjs';

const appName = 'BoardCardOperationsTest';

setup({
    neoConfig: {allowVdomUpdatesInTests: false, unitTestMode: true, useDomApiRenderer: false},
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}
});

Neo.main                         ??= {};
Neo.main.DomAccess               ??= {};
Neo.main.DomAccess.focus         ??= () => Promise.resolve(true);
Neo.main.DomAccess.getAttributes ??= () => Promise.resolve({scrollTop: 0});
Neo.main.DomAccess.scrollIntoView ??= () => Promise.resolve();
Neo.main.DomAccess.selectNode    ??= () => {};
Neo.main.DomAccess.syncModalMask ??= () => {};
Neo.main.DomAccess.trapFocus     ??= () => {};

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import Store           from '../../../../src/data/Store.mjs';
import Board           from '../../../../src/board/Container.mjs';
import CardModel       from '../../../../src/board/CardModel.mjs';

/**
 * @summary Unit suite for `Neo.board.CardOperations`: `addCard` ranks the row before one `store.add` and fires
 * `cardAdd` once, `removeCard` removes one or several records in one `store.remove` and lands focus on a neighbour,
 * both ask `refuseCardEdit` with their own action, `cardCreation_` puts an add button below each column body which
 * opens the shared editor on a draft that never enters the store, and `cardRemoval_` adds the editor's Delete button
 * and the Delete/Backspace keys, both gated by `confirmRemove`.
 */
const
    rows = () => [
        {id: 'a', title: 'A', status: 'todo',  order: 1000},
        {id: 'b', title: 'B', status: 'todo',  order: 2000},
        {id: 'c', title: 'C', status: 'doing', order: 1000},
        {id: 'd', title: 'D', status: 'doing', order: 2000}
    ],
    columns = [{status: 'todo', title: 'To do'}, {status: 'doing', title: 'Doing'}, {status: 'done', title: 'Done'}];

test.describe('Neo.board.CardOperations', () => {
    let board, added, removed, store;

    const
        create = (config={}, data=rows()) => {
            store   = Neo.create(Store, {keyProperty: 'id', model: CardModel, data});
            board   = Neo.create(Board, {appName, columns, store, ...config});
            added   = [];
            removed = [];
            board.on('cardAdd',    data => added.push(data));
            board.on('cardRemove', data => removed.push(data));
            return board
        },
        destroy = () => {
            board?.destroy();
            store?.destroy();
            board = store = null
        },
        columnOf = status => board.getColumn(status),
        addButtonOf = column => column.items?.[2] ?? null,
        mutateCount = () => {
            let count = 0;
            store.on('mutate', () => count++);
            return () => count
        };

    test.afterEach(destroy);

    test('addCard appends at the end of its column with one store change and fires cardAdd once', () => {
        create();
        let mutates = mutateCount(),
            record  = board.addCard({status: 'todo', fields: {title: 'New'}});

        expect(record).toBeTruthy();
        expect(record.title).toBe('New');
        expect(record.status).toBe('todo');
        expect(record.order).toBe(3000); // 2000 + 1000 above the last
        expect(mutates()).toBe(1);
        expect(store.getCount()).toBe(5);
        expect(board.getColumnRecords('todo').map(item => item.id)).toEqual(['a', 'b', record.id]);
        expect(added.length).toBe(1);
        expect(added[0].record).toBe(record);
        expect(added[0].status).toBe('todo')
    });

    test('addCard at index ranks the row before the add, so the store changes once', () => {
        create();
        let mutates = mutateCount(),
            record  = board.addCard({status: 'todo', index: 1, fields: {title: 'Middle'}});

        expect(record.order).toBe(1500); // midpoint of 1000 and 2000, inside the added row
        expect(mutates()).toBe(1);
        expect(board.getColumnRecords('todo').map(item => item.id)).toEqual(['a', record.id, 'b']);
        expect(added.length).toBe(1)
    });

    test('generated keys stay unique across adds', () => {
        create();

        let first  = board.addCard({status: 'todo', fields: {title: 'One'}}),
            second = board.addCard({status: 'todo', fields: {title: 'Two'}});

        expect(first.id).toBeTruthy();
        expect(first.id).not.toBe(second.id);
        expect(first.id).not.toContain('NaN');
        expect(store.getCount()).toBe(6)
    });

    test('addCard returns null for an unknown column and writes nothing', () => {
        create();
        let mutates = mutateCount();

        expect(board.addCard({status: 'nope', fields: {title: 'X'}})).toBeNull();
        expect(mutates()).toBe(0);
        expect(store.getCount()).toBe(4);
        expect(added.length).toBe(0)
    });

    test('createCardData makes the key and stays overridable', () => {
        create();
        let row = board.createCardData({status: 'todo', fields: {title: 'Keyed'}});

        expect(row.id).toBeTruthy();
        expect(row.status).toBe('todo');
        expect(store.get(row.id)).toBeNull(); // a draft never enters the store

        board.createCardData = ({status, fields}) => ({...fields, id: 'fixed-key', status});

        let record = board.addCard({status: 'doing', fields: {title: 'Fixed'}});
        expect(record.id).toBe('fixed-key')
    });

    test('addCard asks refuseCardEdit with action add and writes nothing on refusal', () => {
        create({cardValidator: ({action}) => action === 'add' ? 'Adding is disabled' : undefined});
        let mutates = mutateCount(),
            refused = [];

        board.on('cardRefused', data => refused.push(data));

        let result = board.addCard({status: 'todo', fields: {title: 'Nope'}});

        expect(result.status).toBe('refused');
        expect(result.message).toBe('Adding is disabled');
        expect(mutates()).toBe(0);
        expect(store.getCount()).toBe(4);
        expect(refused.length).toBe(1);
        expect(refused[0].action).toBe('add');
        expect(added.length).toBe(0)
    });

    test('removeCard removes one record in one store change, fires cardRemove and focuses a neighbour', async () => {
        create();
        board.selectionModel?.focusRecord('a');

        let mutates = mutateCount(),
            result  = board.removeCard('a');

        expect(Array.isArray(result)).toBe(true);
        expect(result.length).toBe(1);
        expect(result[0].id).toBe('a');
        expect(mutates()).toBe(1);
        expect(store.getCount()).toBe(3);
        expect(store.get('a')).toBeNull();
        expect(removed.length).toBe(1);
        expect(removed[0].records.length).toBe(1);

        // focus lands on the next card of the same column
        await Promise.resolve();
        expect(board.selectionModel?.focusedKey).toBe('b')
    });

    test('removeCard removes several records in one store change and ignores unknown keys', () => {
        create();
        let mutates = mutateCount(),
            result  = board.removeCard(['a', 'missing-key', 'c']);

        expect(result.length).toBe(2);
        expect(mutates()).toBe(1);
        expect(store.getCount()).toBe(2);
        expect(removed.length).toBe(1);
        expect(removed[0].records.length).toBe(2)
    });

    test('removeCard asks refuseCardEdit with action remove and writes nothing on refusal', () => {
        create({cardValidator: ({action}) => action === 'remove' ? 'Removing is disabled' : undefined});
        let mutates = mutateCount(),
            result  = board.removeCard('a');

        expect(result.status).toBe('refused');
        expect(result.message).toBe('Removing is disabled');
        expect(mutates()).toBe(0);
        expect(store.getCount()).toBe(4);
        expect(removed.length).toBe(0)
    });

    test('cardCreation and cardRemoval default to false and existing boards keep no controls', () => {
        create();

        expect(board.cardCreation).toBe(false);
        expect(board.cardRemoval).toBe(false);
        expect(addButtonOf(columnOf('todo'))).toBeNull();

        let editor = board.getCardEditor();
        expect(editor.footerToolbar.items.find(item => item.id === `${editor.id}__delete`)?.hidden ?? true).toBe(true)
    });

    test('cardCreation puts an add button below each column body, also at runtime, and editable false hides it', () => {
        create({cardCreation: true});

        let column = columnOf('todo'),
            button = addButtonOf(column);

        expect(button).toBeTruthy();
        expect(button.hidden).toBe(false);
        expect(column.items[0].reference).toBe('header'); // header and body keep their indices
        expect(column.items[1].reference).toBe('body');

        board.editable = false;
        expect(button.hidden).toBe(true);

        board.editable = true;
        expect(button.hidden).toBe(false);

        board.cardCreation = false;
        expect(button.hidden).toBe(true);

        board.cardCreation = true;
        expect(button.hidden).toBe(false)
    });

    test('the add button opens the editor on a draft with status and lane set; Cancel and Escape add nothing', () => {
        create({cardCreation: true});

        let column = columnOf('todo'),
            button = addButtonOf(column),
            editor = board.openCardCreator({status: 'todo'});

        expect(editor).toBeTruthy();
        expect(editor.draft).toBeTruthy();
        expect(store.getCount()).toBe(4); // the draft never enters the store
        expect(editor.record.status).toBe('todo');

        editor.setFieldValue('title', 'Draft card');
        editor.cancel();
        expect(store.getCount()).toBe(4);
        expect(added.length).toBe(0);

        editor = board.openCardCreator({status: 'doing'});
        editor.setFieldValue('title', 'Escaped card');
        editor.onKeyDownEscape();
        expect(store.getCount()).toBe(4);
        expect(added.length).toBe(0);

        expect(button.handler).toBeTruthy()
    });

    test('saving the draft editor adds exactly one card through addCard', () => {
        create({cardCreation: true});

        let mutates = mutateCount(),
            editor  = board.openCardCreator({status: 'todo'});

        editor.setFieldValue('title', 'Saved card');
        editor.save();

        expect(store.getCount()).toBe(5);
        expect(mutates()).toBe(1);
        expect(added.length).toBe(1);
        expect(added[0].record.title).toBe('Saved card');
        expect(added[0].record.status).toBe('todo');
        expect(editor.draft).toBeFalsy()
    });

    test('cardRemoval adds a Delete button to the editor footer which asks confirmRemove once', async () => {
        create({cardRemoval: true});

        let editor = board.getCardEditor(),
            asked  = [];

        board.confirmRemove = records => {
            asked.push(records);
            return Promise.resolve(true)
        };

        editor.openForCard(null, store.get('a'));

        let deleteButton = editor.footerToolbar.items.find(item => item.id === `${editor.id}__delete`);
        expect(deleteButton).toBeTruthy();
        expect(deleteButton.hidden).toBe(false);

        editor.onDeleteButtonClick();
        await Promise.resolve();

        expect(asked.length).toBe(1);
        expect(store.get('a')).toBeNull();
        expect(removed.length).toBe(1)
    });

    test('the Delete key removes the focused card after confirmRemove, and does nothing when cardRemoval is false', async () => {
        create();
        board.selectionModel?.focusRecord('a');

        let selectionModel = board.selectionModel;
        expect(selectionModel).toBeTruthy();

        selectionModel.onKeyDownDelete({});
        await Promise.resolve();
        expect(store.getCount()).toBe(4); // cardRemoval false: no-op

        board.cardRemoval = true;
        board.confirmRemove = () => Promise.resolve(true);

        selectionModel.onKeyDownDelete({});
        await Promise.resolve();
        await Promise.resolve();

        expect(store.get('a')).toBeNull();
        expect(removed.length).toBe(1)
    });

    test('the Delete key removes the selection when one exists', async () => {
        create({cardRemoval: true});
        board.confirmRemove = () => Promise.resolve(true);

        let selectionModel = board.selectionModel;
        selectionModel.select(['a', 'b']);
        selectionModel.onKeyDownDelete({});
        await Promise.resolve();
        await Promise.resolve();

        expect(store.getCount()).toBe(2);
        expect(removed.length).toBe(1);
        expect(removed[0].records.length).toBe(2)
    });

    test('editable false hides the controls but code can still add and remove cards', () => {
        create({cardCreation: true, cardRemoval: true});

        let button = addButtonOf(columnOf('todo'));
        expect(button.hidden).toBe(false);

        board.editable = false;
        expect(button.hidden).toBe(true);

        let record = board.addCard({status: 'todo', fields: {title: 'Code write'}});
        expect(record).toBeTruthy();
        expect(store.getCount()).toBe(5);

        let removed = board.removeCard(record);
        expect(Array.isArray(removed)).toBe(true);
        expect(store.getCount()).toBe(4)
    });

    test('a board that starts read-only never instantiates an add button', () => {
        create({cardCreation: true, editable: false});

        expect(addButtonOf(columnOf('todo'))).toBeNull()
    });

    test('the default confirmRemove builds the board dialog and resolves from its buttons', async () => {
        create();

        let record  = store.get('a'),
            promise = board.confirmRemove([record]),
            dialog  = [...InstanceManager.items.values()].find(item => item.id.startsWith(`${board.id}__confirm-remove`));

        expect(dialog).toBeTruthy();
        expect(dialog.modal).toBe(true);
        expect(dialog.down({id: `${dialog.id}__message`}).text).toContain('1');

        dialog.down({id: `${dialog.id}__cancel`}).onClick({});
        expect(await promise).toBe(false);

        let promise2 = board.confirmRemove([record]),
            dialog2  = [...InstanceManager.items.values()].find(item => item.id.startsWith(`${board.id}__confirm-remove`) && !item.isDestroyed);

        expect(dialog2.id).not.toBe(dialog.id); // every question gets its own dialog id

        dialog2.down({id: `${dialog2.id}__accept`}).onClick({});
        expect(await promise2).toBe(true);
        expect(store.getCount()).toBe(4); // answering the question alone removes nothing
    });

    test('a filter that hides the new card is announced', () => {
        create();
        store.filters = [{property: 'title', operator: '===', value: 'A'}];

        let announced = [];
        board.announce = message => announced.push(message);

        let record = board.addCard({status: 'todo', fields: {title: 'Hidden by filter'}});

        expect(record).toBeTruthy();
        expect(store.get(record.id)).toBeNull(); // the visible store hides it
        expect(announced.some(message => /filter/i.test(message))).toBe(true)
    });
});
