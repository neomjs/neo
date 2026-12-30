import {setup}        from '../../setup.mjs';
import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import Catalog     from '../../../../src/localization/Catalog.mjs';
import deCatalog   from '../../../../src/localization/catalogs/de.mjs';
import esCatalog   from '../../../../src/localization/catalogs/es.mjs';
import frCatalog   from '../../../../src/localization/catalogs/fr.mjs';
import EventEditor from '../../../../src/timeline/EventEditor.mjs';
import Scheduler   from '../../../../src/scheduler/Container.mjs';
import BarEditMenu from '../../../../src/timeline/BarEditMenu.mjs';
import TimeAxis    from '../../../../src/timeline/TimeAxis.mjs';
import '../../../../src/board/CardEditor.mjs';
import '../../../../src/button/ThemeSwitcher.mjs';
import '../../../../src/calendar/view/MainContainer.mjs';
import '../../../../src/chat/MessageView.mjs';
import '../../../../src/chat/part/File.mjs';
import '../../../../src/chat/part/Reasoning.mjs';
import '../../../../src/chat/part/ToolCall.mjs';
import '../../../../src/chat/part/Unknown.mjs';
import '../../../../src/date/RangeSelector.mjs';
import '../../../../src/gantt/HeaderMenu.mjs';
import '../../../../src/grid/SearchToolbar.mjs';
import '../../../../src/menu/ThemePicker.mjs';
import '../../../../src/menu/ThemeSwitcher.mjs';
import '../../../../src/toolbar/Paging.mjs';

const appName = 'TimelineEditorLocalizationTest';
setup({
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false},
    neoConfig: {unitTestMode: true, allowVdomUpdatesInTests: false, useDomApiRenderer: false}
});

test.beforeEach(() => {
    for (const name of ['selectNode', 'syncModalMask', 'trapFocus']) {
        if (!Neo.main.DomAccess[name]) Neo.main.DomAccess[name] = () => {}
    }
    Catalog.registerEngineCatalog('de', deCatalog);
    Catalog.registerEngineCatalog('es', esCatalog)
});

test.afterEach(() => {
    Catalog.clearEngineCatalogs()
});

function labels(editor) {
    return {
        title     : editor.title,
        titleField: editor.getField('title').labelText,
        start     : editor.getField('startDate').labelText,
        startTime : editor.getField('startDate__time').labelText,
        end       : editor.getField('endDate').labelText,
        endTime   : editor.getField('endDate__time').labelText,
        progress  : editor.getField('percentDone').labelText,
        resource  : editor.getField('resourceId').labelText,
        resources : editor.getField('assignments').labelText,
        cancel    : editor.footerToolbar.items[0].text,
        save      : editor.footerToolbar.items[1].text
    }
}

test('bundled German, Spanish and French catalogs cover every registered Engine key with its placeholders', () => {
    const
        manifest     = Catalog.getManifest(),
        placeholders = value => [...new Set(Object.values(typeof value === 'string' ? {value} : value)
            .flatMap(text => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1])))].sort();

    for (const catalog of [deCatalog, esCatalog, frCatalog]) {
        expect(Object.keys(catalog).sort()).toEqual(manifest.map(entry => entry.id).sort());

        for (const entry of manifest) {
            expect([entry.id, placeholders(catalog[entry.id])]).toEqual([entry.id, placeholders(entry.default)])
        }
    }

    for (const [locale, catalog] of [['de', deCatalog], ['es', esCatalog], ['fr', frCatalog]]) {
        expect(Catalog.validateCatalog(locale, catalog).issues).toEqual([])
    }
});

test('scheduler entry and its logically owned menu use the same local locale', () => {
    const scheduler = Neo.create(Scheduler, {appName, localeProvider: {locale: 'de'}}),
          menu      = Neo.create(BarEditMenu, {appName, owner: scheduler, parentComponent: scheduler});

    try {
        expect(scheduler.view.getVdomRoot()['aria-description']).toBe(deCatalog['neo.scheduler.keyboard.entry']);
        expect(menu.t('neo.scheduler.keyboard.earlier')).toBe('Vorverlegen');
        scheduler.localeProvider.locale = 'es';
        expect(scheduler.view.getVdomRoot()['aria-description']).toBe(esCatalog['neo.scheduler.keyboard.entry']);
        expect(menu.t('neo.scheduler.keyboard.earlier')).toBe('Mover a una hora anterior')
    } finally {
        menu.destroy();
        scheduler.destroy()
    }
});

test('the editor switches between English, German and Spanish while open and keeps the draft', () => {
    const
        record = {
            title      : 'Launch',
            startDate  : new Date('2026-11-10T12:00Z'),
            endDate    : new Date('2026-11-10T16:00Z'),
            percentDone: 10
        },
        editor = Neo.create(EventEditor, {appName, localeProvider: {locale: 'en'}, owner: {}});

    try {
        editor.openForRecord(record);
        expect(labels(editor)).toEqual({
            title     : 'Edit event',
            titleField: 'Title',
            start     : 'Start',
            startTime : 'Start time',
            end       : 'End',
            endTime   : 'End time',
            progress  : 'Progress (%)',
            resource  : 'Resource',
            resources : 'Resources',
            cancel    : 'Cancel',
            save      : 'Save'
        });

        editor.setFieldValue('title', 'Unsaved draft');
        editor.getLocaleProvider().locale = 'de';
        expect(labels(editor)).toEqual({
            title     : 'Termin bearbeiten',
            titleField: 'Titel',
            start     : 'Start',
            startTime : 'Startzeit',
            end       : 'Ende',
            endTime   : 'Endzeit',
            progress  : 'Fortschritt (%)',
            resource  : 'Ressource',
            resources : 'Ressourcen',
            cancel    : 'Abbrechen',
            save      : 'Speichern'
        });
        expect(editor.getFieldValue('title')).toBe('Unsaved draft');

        editor.getLocaleProvider().locale = 'es';
        expect(labels(editor)).toEqual({
            title     : 'Editar evento',
            titleField: 'Título',
            start     : 'Inicio',
            startTime : 'Hora de inicio',
            end       : 'Fin',
            endTime   : 'Hora de fin',
            progress  : 'Progreso (%)',
            resource  : 'Recurso',
            resources : 'Recursos',
            cancel    : 'Cancelar',
            save      : 'Guardar'
        });
        expect(editor.getFieldValue('title')).toBe('Unsaved draft');

        editor.getLocaleProvider().locale = 'en';
        expect(editor.title).toBe('Edit event');
        expect(editor.getFieldValue('title')).toBe('Unsaved draft')
    } finally { editor.destroy() }
});

test('validation and refusal fallbacks follow the locale and a custom title survives', () => {
    const
        record = {
            title    : 'Launch',
            startDate: new Date('2026-11-10T12:00Z'),
            endDate  : new Date('2026-11-10T16:00Z')
        },
        axis   = Neo.create(TimeAxis, {timeZone: 'UTC'}),
        editor = Neo.create(EventEditor, {
            appName,
            localeProvider: {locale: 'es'},
            owner         : {commitTimelineEdit: () => false, timeAxis: axis},
            title         : 'My own title'
        });

    try {
        editor.openForRecord(record);
        expect(editor.title).toBe('My own title');
        expect(editor.getField('title').labelText).toBe('Título');

        editor.getField('endDate__time').value = '';
        expect(editor.save()).toBe(false);
        expect(editor.getField('endDate__time').error).toBe('Hora de fin no válida');

        editor.getField('endDate__time').value = '16:00';
        editor.getField('endDate').value       = null;
        expect(editor.save()).toBe(false);
        expect(editor.getField('endDate').error).toBe('Fecha de fin no válida');

        editor.setFieldValue('endDate', '2026-11-10T09:00');
        expect(editor.save()).toBe(false);
        expect(editor.getField('endDate__time').error)
            .toBe('La fecha de fin no puede ser anterior a la fecha de inicio');

        editor.setFieldValues({endDate: '2026-11-10T17:00', title: 'Changed'});
        expect(editor.save()).toBe(false);
        expect(editor.getField('title').error).toBe('No se pudo guardar la edición.');

        editor.getLocaleProvider().locale = 'de';
        expect(editor.title).toBe('My own title')
    } finally { editor.destroy(); axis.destroy() }
});
