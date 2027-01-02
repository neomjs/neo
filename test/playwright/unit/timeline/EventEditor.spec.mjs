import {setup}        from '../../setup.mjs';
import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import EventEditor    from '../../../../src/timeline/EventEditor.mjs';
import Events         from '../../../../src/timeline/store/Events.mjs';
import TimeAxis       from '../../../../src/timeline/TimeAxis.mjs';
import TimeAxisHeader from '../../../../src/timeline/TimeAxisHeader.mjs';

const appName = 'TimelineEditorTest';
setup({
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false},
    neoConfig: {unitTestMode: true, allowVdomUpdatesInTests: false, useDomApiRenderer: false}
});

test.beforeEach(() => {
    for (const name of ['selectNode', 'syncModalMask', 'trapFocus']) {
        if (!Neo.main.DomAccess[name]) Neo.main.DomAccess[name] = () => {}
    }
});

test('resource options collapse equivalent numeric and string keys without losing the label', () => {
    const editor = Neo.create(EventEditor, {
        appName, owner: {store: {items: [{id: 7, name: 'Seven'}]}}
    });
    try {
        expect(editor.getResourceOptions({resourceId: '7'})).toEqual([{id: 7, name: 'Seven'}]);
        expect(editor.getResourceOptions({resourceId: ''})).toEqual([
            {id: 7, name: 'Seven'}, {id: '', name: ''}
        ])
    } finally { editor.destroy() }
});

test('resource edit does not rewrite an equivalent string key and accepts a different key', () => {
    const
        store = Neo.create(Events, {data: [{
            id       : 'resource-edit', resourceId: '7', title: 'Item',
            startDate: '2026-11-10T12:00Z', endDate: '2026-11-10T13:00Z'
        }]}),
        record = store.get('resource-edit'),
        editor = Neo.create(EventEditor, {appName, owner: {store: {items: [{id: 7, name: 'Seven'}, {id: 8, name: 'Eight'}]}}});
    try {
        editor.openForRecord(record);
        editor.setFieldValue('resourceId', 7);
        expect(editor.getChanges()).not.toHaveProperty('resourceId');
        editor.setFieldValue('resourceId', 8);
        expect(editor.getChanges().resourceId).toBe(8)
    } finally { editor.destroy(); store.destroy() }
});

test('the resource select resolves typed keys and distinguishes absent from an empty key', () => {
    const
        record = {resourceId: '7', title: 'Item', startDate: new Date('2026-11-10T12:00Z'),
            endDate: new Date('2026-11-10T13:00Z')},
        editor = Neo.create(EventEditor, {appName, owner: {store: {items: [
            {id: 7, name: 'Seven'}, {id: '', name: 'Empty'}
        ]}}});
    try {
        editor.openForRecord(record);
        const select = editor.getField('resourceId');
        expect(select.value).toBe(7);
        expect(select.getSelectedRecord()?.name).toBe('Seven');
        expect(select.getSubmitValue()).toBe(7);
        expect(editor.getChanges()).not.toHaveProperty('resourceId');

        record.resourceId = null;
        editor.openForRecord(record);
        expect(select.value).toBeNull();
        expect(select.getSelectedRecord()).toBeNull();
        expect(editor.getChanges()).not.toHaveProperty('resourceId');
        editor.setFieldValue('resourceId', '');
        expect(select.getSelectedRecord()?.name).toBe('Empty');
        expect(editor.getChanges().resourceId).toBe('');

        record.resourceId = '';
        editor.openForRecord(record);
        expect(select.getSelectedRecord()?.name).toBe('Empty');
        editor.setFieldValue('resourceId', null);
        expect(editor.getChanges().resourceId).toBeNull();

        record.resourceId = 7;
        editor.openForRecord(record);
        expect(select.getSelectedRecord()?.name).toBe('Seven');
        expect(editor.getChanges()).not.toHaveProperty('resourceId');
        expect(record.resourceId).toBe(7)
    } finally { editor.destroy() }
});

test('header labels and editor input use the same custom axis clock', () => {
    const
        axis    = Neo.create(TimeAxis, {timeZone: null}),
        header  = Neo.create(TimeAxisHeader, {appName, timeAxis: axis, locale: 'en-US'}),
        editor  = Neo.create(EventEditor, {appName, owner: {timeAxis: axis}}),
        instant = new Date('2026-11-09T02:00Z'),
        wall    = new Date('2031-04-05T16:17Z'),
        tick    = {date: instant, unit: 'hour'};

    // Supply a civil clock that cannot be mistaken for the host's timezone.
    axis.wallTime = value => +value === +instant ? wall : value;
    axis.fromWallTime = value => +value === +wall ? instant : value;
    try {
        expect(header.formatMajorTick(tick)).toBe('Sat, Apr 5, 16:17');
        expect(header.formatMinorTick(tick)).toBe('16:17');
        const displayed = editor.formatLocalDateTime(instant);
        expect(displayed).toBe('2031-04-05T16:17');
        expect(+editor.parseDateValue(displayed)).toBe(+instant)
    } finally {
        editor.destroy();
        header.destroy();
        axis.destroy()
    }
});

test('one record edit is committed after validation, while cancel and invalid dates keep the record', () => {
    const
        axis  = Neo.create(TimeAxis, {timeZone: 'UTC'}),
        store = Neo.create(Events, {data: [{
            id: 'launch', title: 'Launch', startDate: '2026-11-10T12:00Z', endDate: '2026-11-10T16:00Z'
        }]}),
        record = store.get('launch'),
        editor = Neo.create(EventEditor, {appName, owner: {timeAxis: axis}}),
        writes = [];
    store.on('recordChange', ({record}) => writes.push(record.id));

    try {
        editor.openForRecord(record);
        editor.setFieldValue('title', 'Discard this edit');
        editor.onKeyDownEscape();
        expect(record.title).toBe('Launch');

        editor.openForRecord(record);
        expect(editor.getFieldValue('startDate')).toBe('2026-11-10T12:00');
        // A person edits a bound in a date field and a time field, never a timestamp
        expect([editor.getField('startDate'), editor.getField('startDate__time')].map(field => field.ntype)).toEqual(['datefield', 'timefield']);
        expect([editor.getField('startDate').value, editor.getField('startDate__time').value]).toEqual(['2026-11-10', '12:00']);
        editor.getField('endDate__time').value = '17:30';
        expect(editor.getChanges()).toEqual({endDate: new Date('2026-11-10T17:30:00Z')});
        editor.setFieldValue('endDate', '2026-11-10T09:00');
        expect(editor.save()).toBe(false);
        expect(editor.hidden).toBe(false);
        expect(writes).toEqual([]);

        editor.setFieldValues({endDate: '2026-11-10T17:00', title: 'Launch review'});
        editor.save();
        expect(store.get('launch')).toBe(record);
        expect(record.title).toBe('Launch review');
        expect(record.endDate.toISOString()).toBe('2026-11-10T17:00:00.000Z');
        expect(writes).toEqual(['launch']);
    } finally {
        editor.destroy();
        store.destroy();
        axis.destroy()
    }
});

test('a bound whose time is unreadable or cleared refuses to save and marks its time field, never midnight', () => {
    const
        axis  = Neo.create(TimeAxis, {timeZone: 'UTC'}),
        store = Neo.create(Events, {data: [{
            id: 'launch', title: 'Launch', startDate: '2026-11-10T12:00Z', endDate: '2026-11-10T16:00Z'
        }]}),
        record = store.get('launch'),
        editor = Neo.create(EventEditor, {appName, owner: {timeAxis: axis}});

    try {
        editor.openForRecord(record);
        editor.getField('startDate__time').value = 'not a time';
        expect(editor.save()).toBe(false);
        expect(editor.getField('startDate__time').error).toBe('Invalid start time');
        expect(editor.getField('startDate').error).toBeFalsy();

        editor.getField('startDate__time').value = '12:00';
        editor.getField('endDate__time').value   = '';
        expect(editor.save()).toBe(false);
        expect(editor.getField('endDate__time').error).toBe('Invalid end time');

        // Without a date, the date field is the one to fix
        editor.getField('endDate__time').value = '16:00';
        editor.getField('endDate').value       = null;
        expect(editor.save()).toBe(false);
        expect(editor.getField('endDate').error).toBe('Invalid end date');
        expect([record.startDate.toISOString(), record.endDate.toISOString()]).toEqual(['2026-11-10T12:00:00.000Z', '2026-11-10T16:00:00.000Z'])
    } finally {
        editor.destroy();
        store.destroy();
        axis.destroy()
    }
});

test('an end before the start marks the part of the end that changed: its time on the same day, else its date', () => {
    const
        axis  = Neo.create(TimeAxis, {timeZone: 'UTC'}),
        store = Neo.create(Events, {data: [{
            id: 'launch', title: 'Launch', startDate: '2026-11-10T12:00Z', endDate: '2026-11-10T16:00Z'
        }]}),
        record  = store.get('launch'),
        editor  = Neo.create(EventEditor, {appName, owner: {timeAxis: axis}}),
        message = 'End date must not precede start date';

    try {
        editor.openForRecord(record);
        editor.getField('endDate__time').value = '09:00';
        expect(editor.save()).toBe(false);
        expect(editor.getField('endDate__time').error).toBe(message);
        expect(editor.getField('endDate').error).toBeFalsy();

        // Same draft, date moved too: the refusal moves to the date, and the time's earlier one does not stay
        editor.getField('endDate').value = '2026-11-09';
        expect(editor.save()).toBe(false);
        expect(editor.getField('endDate').error).toBe(message);
        expect(editor.getField('endDate__time').error).toBeFalsy();
        expect(record.endDate.toISOString()).toBe('2026-11-10T16:00:00.000Z')
    } finally {
        editor.destroy();
        store.destroy();
        axis.destroy()
    }
});

test('a progress the browser can not read keeps the editor open and the saved number; a readable one saves', () => {
    const
        // An event without a progress shows 0, so only a saved number can show the loss
        store    = Neo.create(Events, {data: [{
            id: 'first', title: 'Original', startDate: new Date(2026, 10, 10, 12), endDate: new Date(2026, 10, 10, 16), percentDone: 50
        }]}),
        record   = store.get('first'),
        editor   = Neo.create(EventEditor, {appName}),
        progress = () => editor.getField('percentDone');

    try {
        editor.openForRecord(record);
        // What the browser reports for "50-"
        progress().onInputValueChange({badInput: true, valid: false, value: ''});
        expect(editor.save()).toBe(false);
        expect(editor.hidden).toBe(false);
        expect(progress().error).toBe(progress().errorTextInvalidNumber);
        expect(record.percentDone).toBe(50);

        progress().onInputValueChange({badInput: false, valid: true, value: '60'});
        expect(editor.save()).toEqual({percentDone: 60});
        expect(editor.hidden).toBe(true);
        expect(record.percentDone).toBe(60)
    } finally {
        editor.destroy();
        store.destroy()
    }
});

test('an owner can refuse an edit and accept the same draft on retry', () => {
    const
        store = Neo.create(Events, {data: [{
            id: 'first', title: 'Original', startDate: new Date(2026, 10, 10, 12), endDate: new Date(2026, 10, 10, 16)
        }]}),
        record = store.get('first'),
        calls = [],
        owner = {
            commitTimelineEdit(item, changes, meta) {
                calls.push({item, changes, source: meta.source});
                if (calls.length === 1) return {status: 'refused', message: 'This event is locked.'};
                item.set(changes)
            }
        },
        editor = Neo.create(EventEditor, {appName, owner});

    try {
        editor.openForRecord(record);
        editor.setFieldValue('title', 'Accepted');
        expect(editor.save()).toBe(false);
        expect(record.title).toBe('Original');
        expect(editor.hidden).toBe(false);
        expect(editor.getField('title').error).toBe('This event is locked.');
        expect(editor.save()).toEqual({title: 'Accepted'});
        expect(record.title).toBe('Accepted');
        expect(calls).toHaveLength(2);
        expect(calls[1]).toEqual({item: record, changes: {title: 'Accepted'}, source: 'editor'});
    } finally {
        editor.destroy();
        store.destroy()
    }
});
