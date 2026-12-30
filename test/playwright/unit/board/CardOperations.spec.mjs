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
import Catalog         from '../../../../src/localization/Catalog.mjs';
import deCatalog       from '../../../../src/localization/catalogs/de.mjs';
import esCatalog       from '../../../../src/localization/catalogs/es.mjs';
import frCatalog       from '../../../../src/localization/catalogs/fr.mjs';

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

    test('wipPolicy block refuses an add to a full column', () => {
        create({
            wipPolicy: 'block',
            columns  : [{status: 'todo', title: 'To do', wipLimit: 2}, {status: 'doing', title: 'Doing'}, {status: 'done', title: 'Done'}]
        }, [
            {id: 'a', title: 'A', status: 'todo', order: 1000},
            {id: 'b', title: 'B', status: 'todo', order: 2000}
        ]);

        let mutates = mutateCount(),
            result  = board.addCard({status: 'todo', fields: {title: 'C'}});

        expect(result.status).toBe('refused');
        expect(result.message).toContain('limited to 2');
        expect(mutates()).toBe(0);
        expect(store.getCount()).toBe(2);
        expect(added.length).toBe(0)
    });

    test('a refused add writes nothing, not even a renumber', () => {
        create({cardValidator: () => false}, [
            {id: 'a', title: 'A', status: 'todo', order: 1000},
            {id: 'b', title: 'B', status: 'todo', order: 1000}
        ]);

        let result = board.addCard({status: 'todo', index: 1, fields: {title: 'C'}});

        expect(result.status).toBe('refused');
        expect(store.get('a').order).toBe(1000);
        expect(store.get('b').order).toBe(1000)
    });

    test('addCard ranks among all cards of the column, filter-hidden ones included', () => {
        create();
        store.filters = [{property: 'title', operator: '===', value: 'A'}]; // hides b, the last card

        let record = board.addCard({status: 'todo', fields: {title: 'C'}});

        expect(record.order).toBe(3000); // above a=1000 and the hidden b=2000, not level with b

        store.filters = [];
        expect(board.getColumnRecords('todo').map(item => item.id)).toEqual(['a', 'b', record.id])
    });

    test('addCard refuses a key that exists already', () => {
        create();

        let mutates = mutateCount(),
            refused = [];

        board.on('cardRefused', data => refused.push(data));

        let result = board.addCard({status: 'doing', fields: {id: 'a', title: 'Duplicate'}});

        expect(result.status).toBe('refused');
        expect(mutates()).toBe(0);
        expect(store.getCount()).toBe(4);
        expect(added.length).toBe(0);
        expect(refused.length).toBe(1)
    });

    test('addCard called by code does not move the focused card', async () => {
        create();
        await board.selectionModel.focusRecord('a');

        board.addCard({status: 'todo', fields: {title: 'C'}});

        expect(board.selectionModel.focusedKey).toBe('a')
    });

    test('removeCard moves focus to a neighbour only when the focused card goes', async () => {
        create();
        await board.selectionModel.focusRecord('a');

        board.removeCard('b'); // b is not the focused card: focus stays
        expect(board.selectionModel.focusedKey).toBe('a');

        board.removeCard('a'); // the focused card goes and its column empties: the next open column takes focus
        await Promise.resolve();
        expect(board.selectionModel.focusedKey).toBe('c')
    });

    test('removing the only card of a column hands focus to another open column', async () => {
        create({}, [
            {id: 'a', title: 'A', status: 'todo', order: 1000},
            {id: 'b', title: 'B', status: 'todo', order: 2000},
            {id: 'c', title: 'C', status: 'doing', order: 1000} // the only card of doing
        ]);
        await board.selectionModel.focusRecord('c');

        board.removeCard('c');
        await Promise.resolve();

        expect(board.selectionModel.focusedKey).toBe('a') // first card of the next open column
    });

    test('after Save the editor holds the new card, so a second Save says nothing false', () => {
        create({cardCreation: true});

        let announced = [],
            editor    = board.openCardCreator({status: 'todo'});

        board.announce = message => announced.push(message);

        editor.setFieldValue('title', 'Saved card');
        editor.save();

        let addedRecord = added[0].record;
        expect(editor.draft).toBeFalsy();
        expect(editor.record).toBe(addedRecord); // the editor holds the new card, not the draft

        editor.save(); // a second Save edits the new card and announces nothing false
        expect(announced.some(message => /gone/i.test(message))).toBe(false)
    });

    test('Escape settles the question with false', async () => {
        create();

        let promise = board.confirmRemove([store.get('a')]),
            dialog  = [...InstanceManager.items.values()].find(item => item.id.startsWith(`${board.id}__confirm-remove`));

        dialog.onKeyDownEscape();

        let outcome = await Promise.race([promise, Promise.resolve('unsettled')]);
        expect(outcome).toBe(false)
    });

    test('the header X settles the question with false', async () => {
        create();

        let promise = board.confirmRemove([store.get('a')]),
            dialog  = [...InstanceManager.items.values()].find(item => item.id.startsWith(`${board.id}__confirm-remove`));

        dialog.executeHeaderAction({action: 'close'});

        let outcome = await Promise.race([promise, Promise.resolve('unsettled')]);
        expect(outcome).toBe(false)
    });

    test('a second question closes the open one', async () => {
        create();

        let first = board.confirmRemove([store.get('a')]);
        board.confirmRemove([store.get('b')]);

        let outcome = await Promise.race([first, Promise.resolve('unsettled')]);
        expect(outcome).toBe(false)
    });

    test('destroying the board closes an open question', async () => {
        create();

        let promise = board.confirmRemove([store.get('a')]);

        board.destroy();
        board = null; // the afterEach teardown skips the destroyed board

        let outcome = await Promise.race([promise, Promise.resolve('unsettled')]);
        expect(outcome).toBe(false)
    });

    test('the question shows only the close action, the board theme and room around the sentence', () => {
        create({theme: 'neo-theme-dark'});

        board.confirmRemove([store.get('a')]);

        let dialog = [...InstanceManager.items.values()].find(item => item.id.startsWith(`${board.id}__confirm-remove`));

        expect(dialog.headerConfig.actions).toEqual(['close']);
        expect(dialog.theme).toBe('neo-theme-dark');
        expect(dialog.down({id: `${dialog.id}__message`}).style.padding).toBeTruthy()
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

    test('the removal question uses the catalog plural forms in all four languages', () => {
        Catalog.registerEngineCatalog('de', deCatalog);
        Catalog.registerEngineCatalog('es', esCatalog);
        Catalog.registerEngineCatalog('fr', frCatalog);

        try {
            create({localeProvider: {locale: 'en'}});

            let provider  = board.getLocaleProvider(),
                messageOf = records => {
                    board.confirmRemove(records);

                    let dialog = [...InstanceManager.items.values()].find(item => item.id.startsWith(`${board.id}__confirm-remove`) && !item.isDestroyed),
                        text   = dialog.down({id: `${dialog.id}__message`}).text;

                    board.closeConfirmDialog();
                    return text
                };

            expect(messageOf([store.get('a')])).toBe('Remove 1 card?');
            expect(messageOf([store.get('a'), store.get('b')])).toBe('Remove 2 cards?');

            provider.locale = 'de';
            expect(messageOf([store.get('a')])).toBe('1 Karte entfernen?');
            expect(messageOf([store.get('a'), store.get('b')])).toBe('2 Karten entfernen?');

            provider.locale = 'es';
            expect(messageOf([store.get('a'), store.get('b')])).toBe('¿Eliminar 2 tarjetas?');

            provider.locale = 'fr';
            expect(messageOf([store.get('a'), store.get('b')])).toBe('Supprimer 2 cartes ?');

            provider.locale = 'en'
        } finally {
            Catalog.clearEngineCatalogs()
        }
    });

    test('the editor inherits the board language through its parentComponent link', () => {
        Catalog.registerEngineCatalog('de', deCatalog);

        try {
            create({localeProvider: {locale: 'de'}});

            let editor = board.getCardEditor();

            expect(editor.parentComponent).toBe(board);
            expect(editor.title).toBe('Karte bearbeiten');
            expect(editor.footerToolbar.items[0].text).toBe('Abbrechen')
        } finally {
            Catalog.clearEngineCatalogs()
        }
    });

    test('the add button label follows a language switch', () => {
        Catalog.registerEngineCatalog('de', deCatalog);

        try {
            create({cardCreation: true, localeProvider: {locale: 'en'}});

            let button = addButtonOf(columnOf('todo'));

            expect(button.text).toBe('Add card');

            board.getLocaleProvider().locale = 'de';
            expect(button.text).toBe('Karte hinzufügen');

            board.getLocaleProvider().locale = 'en';
            expect(button.text).toBe('Add card')
        } finally {
            Catalog.clearEngineCatalogs()
        }
    });

    test('a board created with an addButtonConfig applies it from the start', () => {
        create({addButtonConfig: {iconCls: 'fa fa-plus'}, cardCreation: true});

        let button = addButtonOf(columnOf('todo'));

        expect(button).toBeTruthy();
        expect(button.iconCls).toBe('fa fa-plus')
    });

    test('setting a column addButtonConfig back to null does not throw', () => {
        create({cardCreation: true});

        let column = columnOf('todo');

        column.addButtonConfig = {iconCls: 'fa fa-plus'};
        expect(addButtonOf(column).iconCls).toBe('fa fa-plus');

        expect(() => {
            column.addButtonConfig = null
        }).not.toThrow()
    });

    test('a plain false validator answer fits the message to the action', () => {
        create({cardValidator: () => false});

        let add = board.addCard({status: 'todo', fields: {title: 'New'}});
        expect(add.status).toBe('refused');
        expect(add.message).toBe('New cannot be added');

        let remove = board.removeCard('a');
        expect(remove.status).toBe('refused');
        expect(remove.message).toBe('A cannot be removed');

        let move = board.moveCard({key: 'b', status: 'done', index: 0});
        expect(move.status).toBe('refused');
        expect(move.message).toBe('B cannot move there');

        expect(store.getCount()).toBe(4) // no refusal wrote anything
    });

    test('a folded column hides its add button and unfolding shows it again', () => {
        create({
            cardCreation: true,
            columns     : [{status: 'todo', title: 'To do', collapsed: true}, {status: 'doing', title: 'Doing'}, {status: 'done', title: 'Done'}]
        });

        let column = columnOf('todo');

        // Folded: the button is either not created yet or hidden, never visible
        expect(addButtonOf(column)?.hidden ?? true).toBe(true);
        expect(addButtonOf(columnOf('doing')).hidden).toBe(false);

        column.collapsed = false;

        let button = addButtonOf(column);
        expect(button.hidden).toBe(false);

        column.collapsed = true;
        expect(button.hidden).toBe(true)
    });

    test('Save keeps the draft key and the defaults an overridden createCardData supplied at open', () => {
        create({cardCreation: true});

        let counter = 0;
        board.createCardData = ({fields={}, lane=null, status}) => {
            counter++;
            return {id: `custom-${counter}`, title: `Default ${counter}`, status, ...fields}
        };

        let editor   = board.openCardCreator({status: 'todo'}),
            draftKey = editor.record.id;

        expect(draftKey).toBe('custom-1');

        editor.save(); // no field touched: the draft's key and defaults must survive the save

        let record = store.get(draftKey);
        expect(record).toBeTruthy();
        expect(record.title).toBe('Default 1');
        expect(store.get('custom-2')).toBeNull() // the save generated no second key
    });

    test('Save regenerates the draft key when another record took it while the editor was open', () => {
        create({cardCreation: true});

        let editor   = board.openCardCreator({status: 'todo'}),
            draftKey = editor.record.id;

        // Another writer takes the draft's key before the Save — a second board on the same store, or a server push
        store.add({id: draftKey, title: 'Other', status: 'todo', order: 5000});

        editor.setFieldValue('title', 'Mine');
        editor.save();

        expect(added.length).toBe(1);

        let record = added[0].record;
        expect(record.id).not.toBe(draftKey); // a fresh key, not the taken one
        expect(record.title).toBe('Mine');
        expect(store.get(draftKey).title).toBe('Other') // the other record keeps its key
    });

    test('Save still refuses a taken key the user entered themselves', () => {
        create({cardCreation: true});

        let editor = board.openCardCreator({status: 'todo'});

        store.add({id: 'taken-key', title: 'Other', status: 'todo', order: 5000});

        // A key field the user typed into themselves: their intent must not be silently overridden
        editor.getChanges = () => ({id: 'taken-key', title: 'Mine'});

        editor.save();

        expect(added.length).toBe(0);
        expect(store.get('taken-key').title).toBe('Other')
    });

    test('a batch removal in reverse board order keeps focus on the right neighbour', async () => {
        create({}, [
            {id: 'a', title: 'A', status: 'todo',  order: 1000},
            {id: 'b', title: 'B', status: 'todo',  order: 2000},
            {id: 'c', title: 'C', status: 'todo',  order: 3000},
            {id: 'd', title: 'D', status: 'todo',  order: 4000},
            {id: 'x', title: 'X', status: 'doing', order: 1000}
        ]);
        await board.selectionModel.focusRecord('c');

        board.removeCard(['d', 'c']); // reverse board order, and the focused card is not records[0]
        await Promise.resolve();

        expect(board.selectionModel.focusedKey).toBe('b'); // the survivor before the removed block, not another column
        expect(store.getCount()).toBe(3)
    });

    test('column-level addButtonConfig wins over the board config at construction and at resync', () => {
        create({
            addButtonConfig: {iconCls: 'fa fa-board'},
            cardCreation   : true,
            columns        : [
                {status: 'todo',  title: 'To do', addButtonConfig: {iconCls: 'fa fa-column'}},
                {status: 'doing', title: 'Doing'},
                {status: 'done',  title: 'Done'}
            ]
        });

        expect(addButtonOf(columnOf('todo')).iconCls).toBe('fa fa-column'); // the column's own wins at construction
        expect(addButtonOf(columnOf('doing')).iconCls).toBe('fa fa-board'); // the board's fills the others

        board.addButtonConfig = {iconCls: 'fa fa-board-2'}; // a resync must not overwrite the column's own

        expect(addButtonOf(columnOf('todo')).iconCls).toBe('fa fa-column');
        expect(addButtonOf(columnOf('doing')).iconCls).toBe('fa fa-board-2')
    });

    test('destroying the open question directly settles the promise with false', async () => {
        create();

        let promise = board.confirmRemove([store.get('a')]),
            dialog  = [...InstanceManager.items.values()].find(item => item.id.startsWith(`${board.id}__confirm-remove`));

        dialog.destroy(true); // app code destroying the dialog fires no close

        let outcome = await Promise.race([promise, Promise.resolve('unsettled')]);
        expect(outcome).toBe(false)
    });

    test('a board-level addButtonConfig text survives a locale switch and a column-level text still wins', () => {
        Catalog.registerEngineCatalog('de', deCatalog);

        try {
            create({
                addButtonConfig: {text: 'Board add'},
                cardCreation   : true,
                localeProvider : {locale: 'en'},
                columns        : [
                    {status: 'todo',  title: 'To do', addButtonConfig: {text: 'Column add'}},
                    {status: 'doing', title: 'Doing'},
                    {status: 'done',  title: 'Done'}
                ]
            });

            let todoButton  = addButtonOf(columnOf('todo')),
                doingButton = addButtonOf(columnOf('doing'));

            expect(todoButton.text).toBe('Column add'); // the column's own wins at creation
            expect(doingButton.text).toBe('Board add'); // the board's fills the others

            board.getLocaleProvider().locale = 'de';

            expect(todoButton.text).toBe('Column add'); // own text still wins after the switch
            expect(doingButton.text).toBe('Board add'); // the inherited custom text survives the switch

            board.getLocaleProvider().locale = 'en'
        } finally {
            Catalog.clearEngineCatalogs()
        }
    });

    test('a delete handoff from a previous open session does not fire after a reopen', async () => {
        create({cardRemoval: true});

        let editor   = board.getCardEditor(),
            handoffs = [];

        board.confirmRemove  = () => Promise.resolve(true);
        board.focusAddedCard = (record, restoreFrom) => {
            handoffs.push([record?.id ?? null, restoreFrom]);
            return Promise.resolve(null)
        };

        board.openCardEditor('a');
        editor.hide = () => {}; // no hide event: simulates a reopen during the animated hide (landing switches to show)

        await editor.deleteCard(); // registers the once handoff listener, then hides without firing the event

        board.openCardEditor('b'); // reopen: a new session begins
        editor.fire('hide', {id: editor.id}); // the stale once listener fires on the next hide
        await Promise.resolve();

        expect(handoffs.length).toBe(0) // the stale handoff must not run for the new session
    });

    test('cardAdd emits the visible index, not the unfiltered position', () => {
        create();
        store.filters = [{property: 'title', operator: '!==', value: 'A'}]; // hides a, the first todo card

        board.addCard({status: 'todo', index: 0, fields: {title: 'New'}});

        expect(added[0].index).toBe(0) // visible index: before b, while the unfiltered position is 1
    });

    test('cardAdd emits -1 when the active filter hides the added card', () => {
        create();
        store.filters = [{property: 'title', operator: '===', value: 'A'}]; // only a stays visible

        board.addCard({status: 'todo', fields: {title: 'Hidden'}});

        expect(added[0].index).toBe(-1)
    });
});
