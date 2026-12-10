import {setup} from '../../../setup.mjs';

const
    appName  = 'PickerDismissalTest',
    added    = [],
    removed  = [],
    mainView = {
        id          : 'picker-test-main-view',
        domListeners: [],

        addDomListeners(value) {
            const listeners = Array.isArray(value) ? value : [value];

            this.domListeners.push(...listeners);
            added.push(...listeners)
        },

        removeDomListeners(value) {
            const listeners = Array.isArray(value) ? value : [value];

            listeners.forEach(listener => {
                const index = this.domListeners.indexOf(listener);

                if (index > -1) {
                    this.domListeners.splice(index, 1)
                }

                removed.push(listener)
            })
        }
    };

setup({
    appConfig: {
        name: appName,
        mainView
    }
});

import {test, expect}   from '@playwright/test';
import Neo              from '../../../../../src/Neo.mjs';
import * as core        from '../../../../../src/core/_export.mjs';
import Component        from '../../../../../src/component/Base.mjs';
import ComponentManager from '../../../../../src/manager/Component.mjs';
import Container        from '../../../../../src/container/Base.mjs';
import DateField        from '../../../../../src/form/field/Date.mjs';
import FocusManager     from '../../../../../src/manager/Focus.mjs';
import GridRow          from '../../../../../src/grid/Row.mjs';
import Markdown         from '../../../../../src/component/Markdown.mjs';
import Picker           from '../../../../../src/form/field/Picker.mjs';
import TableBody        from '../../../../../src/table/Body.mjs';
import TimeField        from '../../../../../src/form/field/Time.mjs';

class TestPicker extends Picker {
    static config = {
        className: 'Test.Unit.Form.Field.DismissalPicker'
    }
}

TestPicker = Neo.setupClass(TestPicker);

/**
 * @summary Creates the abstract Picker contract with physical DOM work neutralized.
 * @returns {TestPicker}
 */
function createField() {
    const
        field  = Neo.create(TestPicker, {appName, id: Neo.getId('dismissal-picker')}),
        picker = field.getPicker();

    picker.initVnode = async () => {
        picker._mounted = true;
        return picker
    };
    picker.unmount = () => {
        picker._mounted = false
    };

    return field
}

test.describe('Neo.form.field.Picker outside-pointer dismissal', () => {
    const focusWindowId = 'picker-dismissal-focus';
    let field, outsideFocusTarget;

    test.beforeEach(() => {
        added.length = 0;
        removed.length = 0;
        mainView.domListeners.length = 0;
        field = createField()
    });

    test.afterEach(() => {
        FocusManager.removeWindow(focusWindowId);
        outsideFocusTarget?.destroy();
        outsideFocusTarget = null;
        !field?.isDestroyed && field.destroy()
    });

    test('attaches once while shown and removes the exact listener while hidden', async () => {
        field.showPicker();
        field.showPicker();

        expect(added).toHaveLength(1);
        expect(mainView.domListeners).toEqual(added);

        await field.hidePicker();

        expect(removed).toHaveLength(1);
        expect(removed[0]).toBe(added[0]);
        expect(mainView.domListeners).toEqual([])
    });

    test('keeps field and picker pointers inside but dismisses non-focusable app chrome', () => {
        const picker     = field.picker;
        let   dismissals = 0;

        field.showPicker();
        field.hidePicker = () => dismissals++;

        field.onAppMouseDown({path: [{id: field.id}]});
        field.onAppMouseDown({path: [{id: picker.id}]});

        expect(dismissals).toBe(0);

        field.onAppMouseDown({path: [{id: 'non-focusable-workspace'}]});

        expect(dismissals).toBe(1)
    });

    test('the field owns its picker: focus moving between them never leaves the field, leaving both dismisses once', () => {
        const picker = field.picker,
              leaves = [],
              escape = {};
        let dismissals = 0;

        outsideFocusTarget = Neo.create(Component, {appName, id: Neo.getId('picker-focus-outside')});

        /**
         * One DOM focus move as the main thread reports it: a focusout, and the focusin inside the manager's gap.
         * The component path is the one `manager.DomEvent` hands over — read from the component tree.
         */
        const moveFocusTo = id => {
            const [last] = FocusManager.history[focusWindowId] || [];

            // The first focus enters; every later one is a move
            last && FocusManager.onFocusout({windowId: focusWindowId, componentPath: last.componentPath, data: {path: []}});
            FocusManager.onFocusin({windowId: focusWindowId, componentPath: ComponentManager.getParentPath([id]), data: {path: [{id}]}})
        };

        field.hidePicker = () => dismissals++;
        field.on('focusLeave', () => leaves.push('field'));

        expect(ComponentManager.getParentPath([picker.id]), 'the picker sits under its field in the tree focus reads')
            .toEqual([picker.id, field.id]);

        moveFocusTo(field.id);
        moveFocusTo(picker.id);

        expect(field.containsFocus, 'the field keeps focus while its picker holds it').toBe(true);
        expect(picker.containsFocus).toBe(true);

        moveFocusTo(field.id);

        expect(leaves, 'neither direction is a leave for the field').toEqual([]);
        expect(dismissals).toBe(0);

        moveFocusTo(picker.id);
        moveFocusTo(outsideFocusTarget.id);

        expect(leaves, 'leaving field and picker is one leave').toEqual(['field']);
        expect(field.containsFocus).toBe(false);
        expect(dismissals).toBe(1);

        field.pickerIsMounted = true;
        expect(field.onKeyDownEscape(escape)).toBe(false);
        expect(escape.cancelBubble).toBe(true);
        expect(dismissals).toBe(2)
    });

    test('removes the exact app-root listener during destroy', () => {
        field.showPicker();
        field.destroy();

        expect(added).toHaveLength(1);
        expect(removed).toHaveLength(1);
        expect(removed[0]).toBe(added[0]);
        expect(mainView.domListeners).toEqual([])
    })
});

/**
 * A field can unmount with its picker open: a grid editor whose cell leaves the row pool does. The picker closes through
 * `hidden`, whose `hiddenChange` is what `pickerIsMounted` follows, so no later close is a no-op and Escape is free.
 */
test.describe('Neo.form.field.Picker unmount', () => {
    test('a field unmounted with its picker open closes it through hidden, and Escape passes on', async () => {
        const field  = createField(),
              escape = {};

        field.mounted = true;
        field.showPicker();
        await field.picker.mountFlight;

        expect(field.pickerIsMounted).toBe(true);

        field.mounted = false;

        expect(field.picker.hidden).toBe(true);
        expect(field.pickerIsMounted, 'the field heard its picker close').toBe(false);
        expect(field.onKeyDownEscape(escape), 'Escape passes on to the field host').toBeUndefined();
        expect(escape.cancelBubble).toBeUndefined();

        field.destroy()
    })
});

/**
 * Enter opens a closed picker unless `showPickerOnEnter` is off, which is how a grid editor leaves Enter to the grid's
 * commit. Date and Time override `onKeyDownEnter` and reach the switch through `super`.
 */
test.describe('Neo.form.field.Picker Enter', () => {
    [TestPicker, DateField, TimeField].forEach(FieldClass => {
        test(`${FieldClass.prototype.className}: Enter shows the closed picker, and with showPickerOnEnter off builds none`, () => {
            const opens = Neo.create(FieldClass, {appName, id: Neo.getId('enter-opens')}),
                  keeps = Neo.create(FieldClass, {appName, id: Neo.getId('enter-keeps'), showPickerOnEnter: false});
            let   shown = 0;

            // The default only has to ask for its picker: showing one needs a DOM
            opens.showPicker = () => shown++;
            opens.onKeyDownEnter({});

            expect(shown, 'the default opens the picker on Enter').toBe(1);

            keeps.onKeyDownEnter({});

            expect(keeps.picker, 'no picker was built').toBeNull();

            opens.destroy();
            keeps.destroy()
        })
    })
});

test.describe('Neo.form.field.Picker floating theme inheritance', () => {
    test('a container theme change preserves an explicit picker theme before and after creation', () => {
        const popupTheme   = 'neo-theme-dark',
              pickerConfig = {theme: popupTheme},
              host         = Neo.create(Container, {
                  appName,
                  theme: 'neo-theme-neo-light',
                  items: [
                      {module: TestPicker, pickerConfig},
                      {module: TestPicker, pickerConfig},
                      {module: TestPicker},
                      {module: TestPicker, pickerConfig, theme: 'neo-theme-material-light'}
                  ]
              }),
              [lazy, opened, following, release] = host.items,
              openedPicker = opened.getPicker(),
              followingPicker = following.getPicker();

        try {
            expect(lazy.picker).toBeNull();
            expect(openedPicker.theme).toBe(popupTheme);
            expect(followingPicker.theme).toBe('neo-theme-neo-light');

            host.theme = 'neo-theme-neo-dark';

            expect(lazy.theme).toBe('neo-theme-neo-dark');
            expect(lazy.getPicker().theme).toBe(popupTheme);
            expect(openedPicker.theme).toBe(popupTheme);
            expect(followingPicker.theme).toBe('neo-theme-neo-dark');

            opened.theme = 'neo-theme-cyberpunk';
            expect(openedPicker.theme).toBe('neo-theme-cyberpunk');

            release.theme = null;
            expect(release.getPicker().theme).toBe('neo-theme-neo-dark');
            expect(pickerConfig.theme).toBe(popupTheme);
        } finally {
            host.destroy()
        }
    });

    for (const [name, Owner, attach] of [
        ['a pooled grid cell', GridRow, (owner, field) => {owner.components = {cell: field}}],
        ['a table cell', TableBody, (owner, field) => {owner.createdCellComponents = new Map([['cell', field]])}],
        ['an embedded Markdown component', Markdown, (owner, field) => {owner.activeComponents = [field]}]
    ]) {
        test(`an inherited theme preserves the explicit picker theme in ${name}`, () => {
            const theme = 'neo-theme-neo-light',
                  host  = Neo.create(Container, {appName, theme, items: [{module: Owner, autoInitVnode: false}]}),
                  owner = host.items[0],
                  field = Neo.create(TestPicker, {appName, theme, pickerConfig: {theme: 'neo-theme-dark'}});

            attach(owner, field);

            try {
                const picker = field.getPicker();

                owner.theme = 'neo-theme-neo-dark';

                expect(field.theme).toBe('neo-theme-neo-dark');
                expect(picker.theme).toBe('neo-theme-dark');
                expect(field.pickerConfig.theme).toBe('neo-theme-dark')
            } finally {
                host.destroy();
                if (!field.isDestroyed) field.destroy()
            }
        })
    }

    test('propagates ancestor themes, declarative nested cls scopes, and runtime field theme changes to the document.body picker', () => {
        const sharedPickerCfg = {theme: 'neo-theme-pinned'},
              outer           = Neo.create(Component, {appName, id: Neo.getId('picker-theme-outer'), theme: 'neo-theme-neo-light'}),
              inner           = Neo.create(Component, {appName, cls: ['neo-theme-custom-dark'], id: Neo.getId('picker-theme-inner'), parentId: outer.id}),
              plain           = Neo.create(TestPicker, {appName, id: Neo.getId('picker-theme-plain')}),
              scoped          = Neo.create(TestPicker, {appName, id: Neo.getId('picker-theme-scoped'), parentId: inner.id}),
              pinned          = Neo.create(TestPicker, {
                  appName,
                  id          : Neo.getId('picker-theme-pinned'),
                  parentId    : inner.id,
                  pickerConfig: sharedPickerCfg
              }),
              lazyPinned      = Neo.create(TestPicker, {
                  appName,
                  id          : Neo.getId('picker-theme-lazy-pinned'),
                  pickerConfig: sharedPickerCfg,
                  theme       : 'neo-theme-neo-light'
              }),
              declarativeTree = Neo.create(Container, {
                  appName,
                  id   : Neo.getId('picker-theme-decl-outer'),
                  theme: 'neo-theme-neo-light',
                  items: [{
                      module: Container,
                      cls   : ['neo-theme-custom-dark'],
                      items : [{
                          module: TestPicker
                      }]
                  }]
              }),
              declField = declarativeTree.items[0].items[0];

        for (const f of [plain, scoped, pinned, declField]) {
            const p = f.getPicker();
            p.initVnode = async () => { p._mounted = true; return p };
            p.unmount   = () => { p._mounted = false }
        }

        expect(plain.picker.theme, 'no component theme in chain resolves to the window/app default theme').toBe(Neo.config.themes?.[0] ?? null);
        expect(scoped.picker.theme, 'inner container neo-theme-* class stamps onto floating picker').toBe('neo-theme-custom-dark');
        expect(scoped.picker.cls).toContain('neo-theme-custom-dark');
        expect(declField.ownsTheme, 'declarative module child inherits outer theme with ownsTheme: false').toBe(false);
        expect(declField.picker.theme, 'declarative nested cls scope beats inherited outer container theme').toBe('neo-theme-custom-dark');
        expect(pinned.picker.theme, 'initial pickerConfig.theme applies on creation').toBe('neo-theme-pinned');

        // Initial pickerConfig.theme stays intact on showPicker until the field's theme changes at runtime
        pinned.showPicker();
        expect(pinned.picker.theme).toBe('neo-theme-pinned');

        // Changing a PickerField's theme at runtime updates its picker even when pickerConfig.theme was supplied initially
        pinned.theme = 'neo-theme-cyberpunk';
        expect(pinned.picker.theme, 'runtime field.theme updates an already-created picker despite initial pickerConfig.theme').toBe('neo-theme-cyberpunk');
        expect(pinned.picker.cls).toContain('neo-theme-cyberpunk');
        expect(pinned.picker.cls).not.toContain('neo-theme-pinned');
        expect(sharedPickerCfg.theme, 'caller pickerConfig object is not mutated in place').toBe('neo-theme-pinned');

        // Runtime field.theme change BEFORE lazy picker creation also wins over initial pickerConfig.theme
        lazyPinned.theme = 'neo-theme-neo-dark';
        const lazyPicker = lazyPinned.getPicker();
        lazyPicker.initVnode = async () => { lazyPicker._mounted = true; return lazyPicker };
        lazyPicker.unmount   = () => { lazyPicker._mounted = false };
        expect(lazyPicker.theme, 'runtime field.theme before first getPicker supersedes initial pickerConfig.theme').toBe('neo-theme-neo-dark');

        // Mutate inner container scope to fall back to outer container's theme config before opening
        inner.cls = [];
        scoped.showPicker();
        expect(scoped.picker.theme, 'showPicker syncs updated ancestor theme').toBe('neo-theme-neo-light');
        expect(scoped.picker.cls).toContain('neo-theme-neo-light');
        expect(scoped.picker.cls).not.toContain('neo-theme-custom-dark');

        // Direct field theme override propagates via afterSetTheme and reverts to ancestor when cleared
        scoped.theme = 'neo-theme-neo-dark';
        expect(scoped.picker.theme).toBe('neo-theme-neo-dark');
        scoped.theme = null;
        expect(scoped.picker.theme).toBe('neo-theme-neo-light');

        // Outer container runtime theme propagation updates declarative descendant pickers when inner cls is cleared
        declarativeTree.items[0].cls = [];
        declarativeTree.theme = 'neo-theme-neo-dark';
        expect(declField.picker.theme).toBe('neo-theme-neo-dark');

        plain.destroy();
        scoped.destroy();
        pinned.destroy();
        lazyPinned.destroy();
        declarativeTree.destroy();
        inner.destroy();
        outer.destroy()
    })
});
