---
seoTitle: "Dialogs, Bottom Sheets and a Command Palette in Neo.mjs"
seoDescription: "Open draggable, modal dialogs that return focus, keep a bottom sheet at snap points, and run controller actions from a searchable command palette in Neo.mjs."
---
# Dialogs, Sheets, and the Command Palette

Some work does not fit in the view the user is looking at. They need to rename a draft without losing their place
in a list, keep a list of nearby stops open while the map stays visible, or run an action whose button lives three
screens away. Most applications solve each of these with an overlay, and most overlays get the same things wrong:
focus lands on the page body when they close, a modal lets Tab escape to the page behind it, a drag stutters
because every pointer frame waits on application code, and the phone layout is a second component that has to be
kept in sync with the desktop one.

Neo.mjs ships three building blocks for this, and each owns one of those problems:

- **`Neo.dialog.Base`** is a floating window: a panel with a header the user drags, edges they resize, a modal
  mask, and focus that returns to whatever opened it. The same instance can present as a bottom sheet.
- **`Neo.sheet.Base`** is a persistent bottom sheet: secondary content fixed to the bottom edge that the user drags
  between snap points, while the page above it stays usable.
- **`Neo.dialog.CommandPalette`** is a dialog with a search field and a list of commands, each of which runs a
  method of the component that opened it.

## Which one to open

Start from what the user has to do with the content, not from how it looks.

```mermaid
flowchart TD
    Need["Content outside the current view"] --> Answer{"Finish it before going on?"}
    Answer -->|"Yes: a form, a confirmation"| Dialog["Neo.dialog.Base with modal: true"]
    Answer -->|No| Beside{"Keep it open beside the page?"}
    Beside -->|"Yes: details, filters, a player"| Sheet["Neo.sheet.Base resting at a snap point"]
    Beside -->|"No: they want to run an action"| Palette["Neo.dialog.CommandPalette"]
    Dialog --> Narrow{"Narrow screen?"}
    Narrow -->|Yes| Present["The same dialog with presentation: 'sheet'"]
    Narrow -->|No| Window["A floating window the user moves and resizes"]
```

A dialog interrupts. A sheet shares the screen. A command palette is a dialog that closes itself as soon as the user
has picked something. The rest of this guide takes them in that order.

## A dialog keeps its place in the conversation

Run the preview and select **Rename the draft**. The dialog grows out of the button, because the button's id is
its `animateTargetId`, and focus lands in the title field, because a dialog opens on its first field. Type a new
title, drag the dialog by its header, resize it from an edge, then press Escape. The dialog shrinks back into the
button and focus returns to it. Open it again: your title is still there.

```javascript live-preview
import Button    from '../button/Base.mjs';
import CheckBox  from '../form/field/CheckBox.mjs';
import Container from '../container/Base.mjs';
import Dialog    from '../dialog/Base.mjs';
import TextField from '../form/field/Text.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.dialogsAndSheets1.MainView',
        layout   : {ntype: 'vbox', align: 'start', gap: '1em'},
        items    : [{
            module : Button,
            handler: 'up.openEditor',
            text   : 'Rename the draft'
        }, {
            module        : CheckBox,
            hideLabel     : true,
            hideValueLabel: false,
            listeners     : {change: 'up.onSheetChange'},
            reference     : 'asSheet',
            valueLabel    : 'Present as a bottom sheet'
        }]
    }

    dialog = null

    openEditor(data) {
        let me = this;

        if (me.dialog) {
            me.dialog.show();
            return
        }

        me.dialog = Neo.create(Dialog, {
            animateTargetId: data.component.id,
            appName        : me.appName,
            closeAction    : 'hide',
            containerConfig: {style: {padding: '1em'}},
            modal          : true,
            presentation   : me.getReference('asSheet').checked ? 'sheet' : 'dialog',
            theme          : me.getTheme(),
            title          : 'Rename the draft',
            trapFocus      : true,
            windowId       : me.windowId,
            wrapperStyle   : {width: 'min(22rem, calc(100vw - 2rem))'},
            items          : [{
                module       : TextField,
                flex         : 'none', // its own height, also in the taller sheet presentation
                labelPosition: 'top',
                labelText    : 'Title',
                value        : 'Quarterly notes'
            }]
        })
    }

    onSheetChange({value}) {
        if (this.dialog) {
            this.dialog.presentation = value ? 'sheet' : 'dialog'
        }
    }

    destroy(...args) {
        this.dialog?.destroy(true);
        super.destroy(...args)
    }
}

export default Neo.setupClass(MainView);
```

Creating the dialog is all it takes to show it: `autoMount` and `autoShow` default to `true`. Everything the user
saw comes from configs:

- **`animateTargetId`** names the component the dialog grows out of and shrinks back into. It is also where focus
  goes back to when nothing else held focus before the dialog opened, for example when the browser did not focus
  the clicked button.
- **`draggable`** and **`resizable`** default to `true`. A drag stays inside `boundaryContainerId`, which is
  `'document.body'` unless you name another node; `keepInBoundary: true` also moves the dialog back inside when that
  node shrinks.
- The dialog exposes a `dialog` role and uses its title as the accessible name unless the caller supplies
  an explicit ARIA name. **`modal: true`** puts a mask below the dialog, traps Tab, and makes the background
  unavailable to keyboard, pointer, and accessibility navigation. Only the top modal is announced as modal.
  Floating controls owned by that dialog (such as a resource picker) remain part of its accessibility scope.
  **`trapFocus: true`** enables Tab wrapping independently for a non-modal tool window; it does not claim modality.
  The main-thread `Neo.main.ModalScope` owns the document's physical mask and inert boundaries; `DomAccess.modalScopeConfig`
  is a construction-time extension seam for a compatible registered owner, not a way to bypass a live modal.
  This also works when `useDomIds: false`: owned floating roots receive a temporary native ID if needed for
  `aria-owns`, without changing their Neo identity or replacing an existing caller-supplied ID.
- **`closeAction`** decides what the close button and Escape do. The default, `'close'`, destroys the dialog and fires
  `close`. `'hide'` keeps the instance, so `show()` brings back the same component with the same field values. That
  is why the title you typed survived.

```mermaid
flowchart TD
    Create["Neo.create(Dialog, config)"] --> Shown["Shown: grows out of animateTargetId, focus on the first field"]
    Shown --> Dismiss["Close button or Escape"]
    Dismiss --> Action{"closeAction"}
    Action -->|"'close'"| Gone["Destroyed: the close event fires, focus returns"]
    Action -->|"'hide'"| Hidden["Hidden: same instance, same field values, focus returns"]
    Hidden -->|"show()"| Shown
```

### One dialog, two presentations

Now check **Present as a bottom sheet** and open the dialog again. It is the same instance with the same title field,
anchored to the bottom of the window with a grip above its header. The grip moves it between a lower and an upper
resting height, by pointer or with the arrow keys once it has focus. Both modal presentations trap focus and isolate
the background, even when the sheet covers only part of the screen.

This is the `presentation` config: `'dialog'` or `'sheet'`. The items are mounted once and keep their state when it
changes, so a phone layout does not need a second editor that has to be kept in step with the desktop one. You
decide when to switch it, for example from the width your application already responds to.

## A sheet shares the screen

A bottom sheet is for content the user keeps next to their work: the stops near a point on a map, the filters of a
list, the queue of a player. It is not modal. The page above it keeps working, and the user decides how much of the
screen the sheet takes.

Drag the grip in the preview, or focus it and press Arrow Up and Arrow Down. The buttons set
`snapIndex` directly. The status line listens to `snapIndexChange`, which fires however the sheet got there. Scroll
the stops: the body scrolls inside the sheet at every height, and only the grip starts a drag.

```javascript live-preview
import Button    from '../button/Base.mjs';
import Component from '../component/Base.mjs';
import Container from '../container/Base.mjs';
import Sheet     from '../sheet/Base.mjs';

const stops = ['Harbour Gate', 'Fish Market', 'Old Customs House', 'Lighthouse Steps', 'Ferry Terminal',
               'Rope Walk', 'Dry Dock', 'Lantern Quay'];

class MainView extends Container {
    static config = {
        className: 'Guides.dialogsAndSheets2.MainView',
        layout   : {ntype: 'vbox', align: 'start', gap: '0.75em'},
        // A transform makes this frame the containing block of the sheet, which is fixed to the bottom edge
        style    : {height: '360px', overflow: 'hidden', padding: '0.5em', transform: 'translateZ(0)'},
        items    : [{
            module   : Component,
            reference: 'status',
            text     : 'Resting at 160px (point 2 of 3)'
        }, {
            module: Container,
            layout: {ntype: 'hbox', gap: '0.5em'},
            items : [
                {module: Button, handler: 'up.onSnap', snapIndex: 0, text: 'Peek'},
                {module: Button, handler: 'up.onSnap', snapIndex: 1, text: 'Half'},
                {module: Button, handler: 'up.onSnap', snapIndex: 2, text: 'Full'}
            ]
        }, {
            module    : Sheet,
            ariaLabel : 'Stops nearby',
            listeners : {snapIndexChange: 'up.onSnapIndexChange'},
            reference : 'sheet',
            snapIndex : 1,
            snapPoints: [72, 160, 300],
            items     : stops.map(text => ({module: Component, style: {padding: '0.75em 1em'}, text}))
        }]
    }

    onSnap({component}) {
        this.getReference('sheet').snapIndex = component.snapIndex
    }

    onSnapIndexChange({component, value}) {
        let {snapPoints} = component;

        this.getReference('status').text =
            `Resting at ${snapPoints[value]}px (point ${value + 1} of ${snapPoints.length})`
    }
}

export default Neo.setupClass(MainView);
```

A sheet is fixed to the bottom edge of its window. In an application that is what you want; inside this guide it
would cover the page, so the preview gives its frame a `transform`, which makes the frame the box the sheet is fixed
to, and uses px snap points that fit the frame.

What the sheet does for you:

- **`snapPoints`** are the resting heights, ascending: px Numbers or CSS lengths such as `'50dvh'` or `'20rem'`. A
  percentage is refused, because a fixed sheet's percentage has no px value to compare a release with. The default
  is `[96, '50dvh', '90dvh']`.
- **`snapIndex`** is where it rests now, rounded and clamped to the points. The first paint already has that height,
  and the first and last points become its `min-height` and `max-height`, so the sheet never jumps into place.
- **The drag runs on the main thread.** `Neo.sheet.Handle` has `Neo.main.draggable.Resize` write the height on every
  pointer frame, and the application only hears where the drag ended and how fast. A slow release settles on the
  nearest point; a fling (`flingVelocity`, 0.5 px/ms by default) moves on to the next point in its direction.
- **The grip is a `separator`** that follows the WAI-ARIA window splitter pattern: Arrow Up and Arrow Down step,
  Home and End go to the first and last point, and `aria-valuenow` says where the sheet rests. The button next to it
  expands one point at a time and collapses from the top, so every height is reachable without a pointer.
- **`ariaLabel`** names the sheet and makes it a `region` landmark, which screen-reader users can jump to.

A dialog presented as a sheet and a `Neo.sheet.Base` share the grip and its release rule. The difference is intent:
the dialog sheet is still a dialog that the user finishes and closes, while `Neo.sheet.Base` stays open as part of
the page.

## A command palette runs what already exists

As an application grows, its actions spread over toolbars, menus and context menus, and the user has to remember
where each one lives. A command palette lets them type what they want instead. `Neo.dialog.CommandPalette` is a
modal dialog with `trapFocus: true`, a search field and a list. Each command names a method of the component that
opened it, so the palette adds a way to reach an action without a second copy of it.

Select **Commands**, type **draft**, then press Arrow Down and Enter. The palette closes before it runs the command,
and focus returns to **Commands**. **Publish draft** stays in the list but cannot be chosen, because it has
`available: false`.

```javascript live-preview
import Button         from '../button/Base.mjs';
import CommandPalette from '../dialog/CommandPalette.mjs';
import Component      from '../component/Base.mjs';
import Container      from '../container/Base.mjs';

class MainView extends Container {
    static config = {
        className: 'Guides.dialogsAndSheets3.MainView',
        layout   : {ntype: 'vbox', align: 'start', gap: '1em'},
        items    : [{
            module : Button,
            handler: 'up.openCommands',
            text   : 'Commands'
        }, {
            module   : Component,
            reference: 'status',
            text     : 'Draft open'
        }]
    }

    openCommands() {
        let me = this;

        Neo.create(CommandPalette, {
            appName : me.appName,
            commands: [
                {id: 'ready',   name: 'Mark draft ready', handler: 'markReady'},
                {id: 'archive', name: 'Archive draft',    handler: 'archive'},
                {id: 'publish', name: 'Publish draft',    handler: 'publish', available: false}
            ],
            parentComponent  : me,
            searchFieldConfig: {placeholderText: 'Find an action'},
            theme            : me.getTheme(),
            windowId         : me.windowId
        })
    }

    archive() {
        this.getReference('status').text = 'Draft archived'
    }

    markReady() {
        this.getReference('status').text = 'Draft ready'
    }
}

export default Neo.setupClass(MainView);
```

- **`commands`** are `{id, name, handler}` objects. `handler` is the name of a method, looked up on
  `parentComponent` or, when that component has a view controller, on the controller that handles it. Moving an action
  into a controller later changes nothing in the palette.
- **The search field drives the list.** Typing filters the commands by `name`; Arrow Up and Arrow Down move through
  the results without leaving the field, and a status line announces how many commands match.
- **`available: false`** keeps a command visible as `(unavailable)` but disabled, so the user learns the action
  exists even when it cannot run now.
- **`searchFieldConfig`** is merged into the search field, for a placeholder in your application's words.

For a palette wired to a view controller in a generated application, with a keyboard shortcut, see
[Open a command palette](ComponentsAndContainers.md#open-a-command-palette).

## Where to go next

- The dialog example (`examples/dialog/`) edits a list of contacts with nested dialogs, a boundary switch and live
  `modal` and animation toggles.
- The sheet example (`examples/sheet/base/`) is a phone-sized map with a sheet of places that rests at
  `[120, '50dvh', '90dvh']`.
- [Component and Container Basics](ComponentsAndContainers.md) covers the panel and container model a dialog is
  built on.
