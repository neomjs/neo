import {setup}        from '../../setup.mjs';
import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import Board      from '../../../../src/board/Container.mjs';
import CardEditor from '../../../../src/board/CardEditor.mjs';
import CardModel  from '../../../../src/board/CardModel.mjs';
import Catalog    from '../../../../src/localization/Catalog.mjs';
import deCatalog  from '../../../../src/localization/catalogs/de.mjs';
import esCatalog  from '../../../../src/localization/catalogs/es.mjs';
import frCatalog  from '../../../../src/localization/catalogs/fr.mjs';
import Store      from '../../../../src/data/Store.mjs';
import TextField  from '../../../../src/form/field/Text.mjs';

const appName = 'BoardCardEditorLocalizationTest';
setup({
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false},
    neoConfig: {unitTestMode: true, allowVdomUpdatesInTests: false, useDomApiRenderer: false}
});

const
    columns = [{status: 'backlog', title: 'Backlog'}, {status: 'done', title: 'Done'}],
    fields  = ['assignees', 'color', 'description', 'dueDate', 'progress', 'status', 'tags', 'title'];

let board, store;

test.beforeEach(() => {
    for (const name of ['selectNode', 'syncModalMask', 'trapFocus']) {
        if (!Neo.main.DomAccess[name]) Neo.main.DomAccess[name] = () => {}
    }
    Catalog.registerEngineCatalog('de', deCatalog);
    Catalog.registerEngineCatalog('es', esCatalog);
    Catalog.registerEngineCatalog('fr', frCatalog);
    store = Neo.create(Store, {keyProperty: 'id', model: CardModel, data: [
        {id: 'c1', title: 'Atlas feed', description: 'Initial feed', status: 'backlog', order: 1000}
    ]})
});

test.afterEach(() => {
    board?.destroy();
    store?.destroy();
    board = store = null;
    Catalog.clearEngineCatalogs()
});

function openEditor(cardEditorConfig={}, boardConfig={}) {
    board = Neo.create(Board, {appName, columns, store, cardEditorConfig: {localeProvider: {locale: 'en'}, ...cardEditorConfig}, ...boardConfig});
    return board.openCardEditor('c1')
}

function labels(editor) {
    return {
        dialog: editor.title,
        ...Object.fromEntries(fields.map(name => [name, editor.getField(name).labelText])),
        cancel: editor.footerToolbar.items[0].text,
        save  : editor.footerToolbar.items[1].text
    }
}

test('the card editor switches between English, German, Spanish and French while open and keeps the draft', () => {
    const editor = openEditor();

    expect(labels(editor)).toEqual({
        dialog  : 'Edit card', assignees: 'Assignees', color: 'Color', description: 'Description', dueDate: 'Due date',
        progress: 'Progress', status: 'Status', tags: 'Tags', title: 'Title', cancel: 'Cancel', save: 'Save'
    });

    editor.setFieldValue('title', 'Unsaved draft');

    editor.getLocaleProvider().locale = 'de';
    expect(labels(editor)).toEqual({
        dialog : 'Karte bearbeiten', assignees: 'Zuständige', color: 'Farbe', description: 'Beschreibung',
        dueDate: 'Fälligkeitsdatum', progress: 'Fortschritt', status: 'Status', tags: 'Tags', title: 'Titel', cancel: 'Abbrechen',
        save   : 'Speichern'
    });
    expect(editor.getFieldValue('title')).toBe('Unsaved draft');

    editor.getLocaleProvider().locale = 'es';
    expect(labels(editor)).toMatchObject({dialog: 'Editar tarjeta', status: 'Estado', cancel: 'Cancelar', save: 'Guardar'});

    editor.getLocaleProvider().locale = 'fr';
    expect(labels(editor)).toEqual({
        dialog : 'Modifier la carte', assignees: 'Personnes assignées', color: 'Couleur', description: 'Description',
        dueDate: "Date d'échéance", progress: 'Progression', status: 'Statut', tags: 'Étiquettes', title: 'Titre', cancel: 'Annuler',
        save   : 'Enregistrer'
    });
    expect(editor.getFieldValue('title')).toBe('Unsaved draft');

    editor.getLocaleProvider().locale = 'en';
    expect(labels(editor).dialog).toBe('Edit card');
    expect(editor.getFieldValue('title')).toBe('Unsaved draft');

    editor.save();
    expect(store.get('c1').title).toBe('Unsaved draft')
});

test('caller field labels and title survive locale switches while the other labels translate', () => {
    const editor = openEditor({fieldLabels: {status: 'Stage'}, title: 'Edit candidate'});

    editor.getLocaleProvider().locale = 'de';
    expect(labels(editor)).toMatchObject({dialog: 'Edit candidate', status: 'Stage', tags: 'Tags', description: 'Beschreibung'});

    editor.set({fieldLabels: {tags: 'Role'}});
    editor.getLocaleProvider().locale = 'fr';
    expect(labels(editor)).toMatchObject({dialog: 'Edit candidate', status: 'Stage', tags: 'Role', description: 'Description', progress: 'Progression'});

    editor.title = 'Review candidate';
    editor.getLocaleProvider().locale = 'es';
    expect(labels(editor)).toMatchObject({dialog: 'Review candidate', status: 'Stage', tags: 'Role', progress: 'Progreso'})
});

test('a board opened in a registered locale starts with translated card editor chrome', () => {
    const editor = openEditor({localeProvider: {locale: 'fr'}});

    expect(labels(editor)).toMatchObject({dialog: 'Modifier la carte', status: 'Statut', cancel: 'Annuler', save: 'Enregistrer'})
});

test('a field supplied as a config of its own keeps its label across locale switches', () => {
    const editor = openEditor({fields: [{module: TextField, name: 'title', labelText: 'Candidate'}, 'description', 'status']});

    expect(editor.getField('title').labelText).toBe('Candidate');

    editor.getLocaleProvider().locale = 'de';
    expect(editor.getField('title').labelText).toBe('Candidate');
    expect(editor.getField('description').labelText).toBe('Beschreibung');

    editor.getLocaleProvider().locale = 'en';
    expect(editor.getField('title').labelText).toBe('Candidate');
    expect(editor.getField('status').labelText).toBe('Status')
});

test('explicit instance title and fieldLabels matching English defaults survive locale switches while untouched defaults translate', () => {
    const editor = openEditor({fieldLabels: {title: 'Title'}, title: 'Edit card'});

    editor.getLocaleProvider().locale = 'de';
    expect(labels(editor)).toMatchObject({dialog: 'Edit card', title: 'Title', description: 'Beschreibung', cancel: 'Abbrechen', save: 'Speichern'});

    editor.getLocaleProvider().locale = 'fr';
    expect(labels(editor)).toMatchObject({dialog: 'Edit card', title: 'Title', progress: 'Progression', cancel: 'Annuler', save: 'Enregistrer'})
});

class PositionEditor extends CardEditor {
    static config = {
        className  : 'Test.board.PositionEditor',
        fieldLabels: {title: 'Applicant', status: 'Pipeline'},
        title      : 'Position details'
    }
}

Neo.setupClass(PositionEditor);

class DefaultTextSubclassEditor extends CardEditor {
    static config = {
        className  : 'Test.board.DefaultTextSubclassEditor',
        fieldLabels: {title: 'Title'},
        title      : 'Edit card'
    }
}

Neo.setupClass(DefaultTextSubclassEditor);

test('a card editor subclass keeps the title and field labels of its static config', () => {
    const editor = openEditor({}, {cardEditorModule: PositionEditor});

    expect(labels(editor)).toMatchObject({dialog: 'Position details', title: 'Applicant', status: 'Pipeline', tags: 'Tags'});

    editor.getLocaleProvider().locale = 'de';
    expect(labels(editor)).toMatchObject({dialog: 'Position details', title: 'Applicant', status: 'Pipeline', tags: 'Tags', description: 'Beschreibung'})
});

test('a card editor subclass with explicit English-default title and fieldLabels keeps them across locale switches while untouched defaults translate', () => {
    const editor = openEditor({}, {cardEditorModule: DefaultTextSubclassEditor});

    editor.getLocaleProvider().locale = 'de';
    expect(labels(editor)).toMatchObject({dialog: 'Edit card', title: 'Title', description: 'Beschreibung', cancel: 'Abbrechen', save: 'Speichern'});

    editor.getLocaleProvider().locale = 'fr';
    expect(labels(editor)).toMatchObject({dialog: 'Edit card', title: 'Title', progress: 'Progression', cancel: 'Annuler', save: 'Enregistrer'})
});

test('runtime set({title}) and direct title assignment equal to the active default keep ownership across locale switches while unowned titles translate', () => {
    // Control: an unowned title still translates on locale switch.
    const unowned = openEditor();
    expect(unowned.title).toBe('Edit card');
    unowned.getLocaleProvider().locale = 'fr';
    expect(unowned.title).toBe('Modifier la carte');
    // Assigning the current localized default via set() locks ownership for subsequent switches.
    unowned.set({title: 'Modifier la carte'});
    unowned.getLocaleProvider().locale = 'de';
    expect(unowned.title).toBe('Modifier la carte');
    expect(labels(unowned)).toMatchObject({cancel: 'Abbrechen', save: 'Speichern'});
    board.destroy();
    board = null;

    // Runtime set({title: 'Edit card'}) on an unowned English editor preserves ownership in French.
    const viaSet = openEditor();
    viaSet.set({title: 'Edit card', fieldLabels: {status: 'Status'}});
    viaSet.getLocaleProvider().locale = 'fr';
    expect(labels(viaSet)).toMatchObject({dialog: 'Edit card', status: 'Status', progress: 'Progression', cancel: 'Annuler', save: 'Enregistrer'});
    board.destroy();
    board = null;

    // Direct property assignment editor.title = 'Edit card' preserves ownership in French.
    const viaProp = openEditor();
    viaProp.title = 'Edit card';
    viaProp.getLocaleProvider().locale = 'fr';
    expect(labels(viaProp)).toMatchObject({dialog: 'Edit card', status: 'Statut', cancel: 'Annuler', save: 'Enregistrer'})
});

test('explicit fields entry labelText survives unrelated runtime fieldLabels updates and subsequent locale switches', () => {
    const editor = openEditor({
        fields: [{module: TextField, name: 'title', labelText: 'Candidate'}, 'status', 'description']
    });

    expect(editor.getField('title').labelText).toBe('Candidate');
    expect(editor.getField('status').labelText).toBe('Status');
    expect(editor.getField('description').labelText).toBe('Description');

    editor.set({fieldLabels: {status: 'Pipeline'}});
    expect(editor.getField('title').labelText).toBe('Candidate');
    expect(editor.getField('status').labelText).toBe('Pipeline');
    expect(editor.getField('description').labelText).toBe('Description');

    editor.getLocaleProvider().locale = 'de';
    expect(editor.getField('title').labelText).toBe('Candidate');
    expect(editor.getField('status').labelText).toBe('Pipeline');
    expect(editor.getField('description').labelText).toBe('Beschreibung');

    editor.getLocaleProvider().locale = 'fr';
    expect(editor.title).toBe('Modifier la carte');
    expect(editor.getField('title').labelText).toBe('Candidate');
    expect(editor.getField('status').labelText).toBe('Pipeline');
    expect(editor.getField('description').labelText).toBe('Description')
});
