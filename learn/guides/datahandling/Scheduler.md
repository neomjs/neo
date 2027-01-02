---
seoTitle: "Building Resource Schedulers | Neo.mjs"
seoDescription: "Learn how to build interactive resource schedulers with Neo.scheduler.Container: resource stores, event stores, time axes, and booking edits."
---
# Building Resource Schedulers

The `Neo.scheduler.Container` is an application component designed for allocating, visualizing, and adjusting event bookings against the records of a resource store across a continuous temporal axis. It extends `Neo.grid.Container` and combines locked resource columns with an interactive timeline column.

## 1. What a Scheduler Is in Neo.mjs

In Neo.mjs, a scheduler is not an unstructured drawing surface or a collection of disconnected DOM elements. It is an architectural fusion of a multi-body grid and a timeline:

- **Rows are records:** Each row represents a resource (such as a room, vehicle, or staff member) provided by the grid's primary `store` (`Neo.data.Store`).
- **Bars are records:** Each rendered bar represents a scheduled booking or event backed by an `eventStore` (`Neo.timeline.store.Events`), containing `Neo.timeline.model.Event` records.
- **An edit is a record change:** Modifying a booking—whether through mouse dragging, edge handle resizing, keyboard gestures, or modal dialog editing—commits directly through the model and store layer. Every commit validates date boundaries, updates reactive record fields via `record.set()`, and triggers an `eventChange` event.

Because `Neo.scheduler.Container` extends `Neo.grid.Container`, it partitions the display into two synchronized regions:
1. A locked start column region (`resourceColumns`) displaying tabular metadata for each resource.
2. A center timeline column (`Neo.timeline.Column`) driven by `timeAxis` (`Neo.timeline.TimeAxis`) that renders booking bars positioned precisely by start and end timestamps.

## 2. A Minimal Scheduler

A complete, runnable scheduler requires only a resource store, an event store, and a time axis configuration. Open
Preview to run it here, and drag a booking to another studio or time:

```javascript live-preview
import Scheduler from '../scheduler/Container.mjs';
import Viewport  from '../container/Viewport.mjs';

const rooms = [
    {id: 'r-1', name: 'Recording Studio'},
    {id: 'r-2', name: 'Mixing Suite'},
    {id: 'r-3', name: 'Rehearsal Room'}
];

const bookings = [
    {id: 'ev-1', resourceId: 'r-1', title: 'Quartet Recording', startDate: '2026-11-09T00:00:00Z', endDate: '2026-11-09T04:00:00Z'},
    {id: 'ev-2', resourceId: 'r-2', title: 'Score Mix',         startDate: '2026-11-09T05:00:00Z', endDate: '2026-11-09T08:00:00Z'},
    {id: 'ev-3', resourceId: 'r-3', title: 'String Rehearsal',  startDate: '2026-11-09T02:00:00Z', endDate: '2026-11-09T05:00:00Z'}
];

class MainViewport extends Viewport {
    static config = {
        className: 'MyApp.view.MainViewport',
        layout   : {ntype: 'fit'},
        items    : [{
            module         : Scheduler,
            reference      : 'scheduler',
            rowHeight      : 64,
            resourceColumns: [{dataField: 'name', text: 'Studio', width: 200, locked: 'start'}],
            store          : {model: {fields: [{name: 'id'}, {name: 'name'}]}, data: rooms},
            eventStore     : {data: bookings},
            timeAxis       : {
                start      : '2026-11-09',
                end        : '2026-11-11',
                timeZone   : 'UTC',
                tickUnit   : 'hour',
                tickStep   : 2,
                pxPerMinute: 0.5,
                snapMinutes: 30
            }
        }]
    }
}

export default Neo.setupClass(MainViewport);
```

## 3. The Two Stores and the Link Between Them

The scheduler balances two distinct data stores:

- **Resource Store (`store`):** Holds resource records. The scheduler inspects the field identified by `resourceIdField` (which defaults to `'id'`) on each record to establish the row identity. The resource store needs a model that names `id` and every field a resource column shows, ensuring the grid binds and maps records to rows.
- **Event Store (`eventStore`):** An instance of `Neo.timeline.store.Events` managing `Neo.timeline.model.Event` records.

Each event record defines canonical scheduling fields:

| Field | Type | Description |
|---|---|---|
| `id` | `String\|Number` | Unique primary key of the booking record. |
| `resourceId` | `String\|Number` | Identifier linking the booking to its owning resource row. |
| `title` | `String` | Text label displayed on the timeline bar. |
| `description` | `String` | Optional supplemental detail text. |
| `startDate` | `Date\|String` | Starting timestamp of the scheduled booking. |
| `endDate` | `Date\|String` | Concluding timestamp of the scheduled booking. |
| `allDay` | `Boolean` | Flag indicating whether the event spans full calendar days (default: `false`). |
| `cls` | `String\|null` | Optional CSS class applied to the rendered bar node. |
| `percentDone` | `Number` | Completion percentage (`0..100`) rendered as a progress bar fill. |

The scheduler matches events to rows using `resourceIdField`. For example, if your resource rows identify rooms via `roomId`, configure `resourceIdField: 'roomId'`. When rendering each row cell, `Neo.timeline.store.Events` resolves visible records for that row via its interval query methods:

```javascript
// Internal store resolution matching row resource keys to event resourceId values
store.getRangeRecords(axisStart, axisEnd, rowRecord[resourceIdField]);
```

### Follow one booking in a details panel

A resource can have two shifts on the same day. To show the one the planner chose, give the parent
state provider a `shiftId` field (initially `null`) and add this binding to the Scheduler:

```javascript
{
    selectableEvents: true,
    bind: {selectedEventId: {key: 'shiftId', twoWay: true}}
}
```

Clicking a bar writes its event-store key to `shiftId`, including numeric `0`. Your panel can read the
same field. Set it to another booking's key to move the indication, or to `null` to clear it. Filtering
a booking out of view keeps the choice. Removing it or replacing the event store clears it.

Selection is off by default. In [Time Zones](https://github.com/neomjs/neo/blob/dev/examples/scheduler/timeZones/Viewport.mjs), Enter or Space
chooses the focused shift. When an editor or keyboard command menu is available it keeps those keys.

## 4. The Time Axis: Range, Ticks, Snapping, and Non-Working Days

The `timeAxis` configuration instantiates `Neo.timeline.TimeAxis` (`src/timeline/TimeAxis.mjs`), which handles coordinate projection, viewport tick generation, and calendar constraints without reading the DOM:

- **`start` and `end`:** Boundary timestamps (`Date` objects, ISO strings, or timestamps) establishing the temporal range.
- **`timeZone`:** The calendar timezone (such as `'UTC'` or `'America/New_York'`) used for civil date calculations.
- **`tickUnit` and `tickStep`:** Defines header tick frequency. `tickUnit` accepts `'minute'`, `'hour'`, `'day'`, `'week'`, or `'month'`. `tickStep` specifies the unit multiplier (e.g. `tickUnit: 'hour', tickStep: 2` places a tick every two hours).
- **`pxPerMinute`:** Scale factor determining horizontal width per minute.
- **`snapMinutes`:** Snapping resolution (in minutes). When dragging or resizing a bar, dates automatically snap to multiples of this value (e.g. `15` or `30`).
- **`nonWorkingDays`:** Array of day-of-week indices (`0..6`, where `0` is Sunday and `6` is Saturday) designated as non-working. Defaults to `[0, 6]`. Pass `[]` to treat all seven days as working days.
- **`nonWorkingDates`:** Specific calendar dates (`['YYYY-MM-DD']`) treated as blackout dates or holidays.
- **`showNonWorkingTime`:** Setting `showNonWorkingTime: true` on the scheduler renders visual shading bands across both the timeline header and row bodies.

```javascript
timeAxis: {
    start          : '2026-11-09',
    end            : '2026-11-16',
    timeZone       : 'UTC',
    tickUnit       : 'day',
    tickStep       : 1,
    pxPerMinute    : 0.25,
    snapMinutes    : 30,
    nonWorkingDays : [0, 6]
}
```

## 5. Moving, Resizing, and Editing a Booking

User interactions with timeline bars are managed declaratively on `Neo.scheduler.Container`:

- **Pointer Drag (`barDraggable`):** Enabled by default (`barDraggable: true`). A user can click and drag any bar to move it across time or between different resource rows. Pressing `Escape` during a drag gesture safely aborts the operation without committing changes.
- **Edge Resizing (`resizableBars`):** Enabled by default (`resizableBars: true`). Renders `.neo-resizable-start` and `.neo-resizable-end` handles on either end of the bar.
- **`minimumDuration`:** Defines the smallest duration in minutes (default: `15`) allowed during interactive resize gestures, preventing invalid zero or negative duration records.
- **`enableResizingAcrossOppositeEdge`:** When `true` (the default), dragging a start handle past the end handle automatically flips the endpoints while preserving `minimumDuration`.
- **Built-in Dialog Editor (`editable`):** Enabled by default (`editable: true`). Double-clicking a bar or pressing Enter or Space on a focused bar opens `Neo.timeline.EventEditor`, allowing modal edits to title, start date, end date, and resource assignment.
- **Keyboard navigation:** Tab to the grid View; use its row navigation, then Enter to focus a bar. Plain arrows move between bookings in time or to a nearby booking in the adjacent resource row; Escape returns to grid navigation. None writes a booking. Control+Left/Right explicitly commits one snap move; Control+Shift+Left/Right explicitly commits one end resize (where supported). In RTL the horizontal direction mirrors. Some operating systems reserve these combinations. With the built-in editor disabled and `keyboardEditable: true`, Enter or Space on a draggable bar opens a named menu of chronological snap commands (Move earlier, Move later, and Shorten/Lengthen when supported); Escape closes it without changes. This menu and the optional shortcuts use the same validated scheduling writer. `keyboardEditable` defaults to following `editable`; set it explicitly to permit or disable these immediate edits. `barDraggable: false` and derived/non-draggable bars refuse both snap commands, without disabling a separately enabled dialog. The explicit commands commit on selection; the dialog never commits until Save. Use `keyboardNavigationConfig` and `barEditMenuConfig` to configure or supply compatible registered replacement modules.
- **Listening to Changes:** Attach an `eventChange` listener to respond to committed changes. Its `changeSource` identifies the edit origin (`keyboard`, `drag`, `resize`, `editor`, or the caller's `meta.source`, defaulting to `api`); `source` remains the scheduler's component id:

```javascript
listeners: {
    eventChange({record}) {
        const {id, resourceId, title, startDate, endDate} = record;
        console.log(`Booking ${id} rescheduled for ${resourceId}:`, startDate, 'to', endDate);
    }
}
```
- **Programmatic Editing (`moveEvent`):** Applications can also reschedule bookings directly through `Neo.scheduler.Container#moveEvent`:

```javascript
const scheduler = this.getReference('scheduler');

const updates = scheduler.moveEvent('ev-1', {
    startDate : '2026-11-10T00:00:00Z',
    endDate   : '2026-11-10T04:00:00Z',
    resourceId: 'r-2'
});
```

The method returns the applied updates, `{status: 'refused', message}` if your app's rule refuses the edit, or `null` if the edit is invalid or produces no changes. The optional third argument accepts metadata; its `source` value sets `eventChange.changeSource` (default: `'api'`). The event's `source` remains the scheduler component ID.

### Saying No to a Change

A room can't hold two bookings at once. Which changes are allowed is your app's rule, and the scheduler asks for it
before it writes. Give it an `eventValidator`: a function, or the name of a method on the scheduler's controller or the
scheduler.

```javascript
{
    module        : Scheduler,
    eventValidator: 'refuseDoubleBooking',
    listeners     : {eventRefused: 'onRefused'},
    reference     : 'scheduler'
}

// In the controller
refuseDoubleBooking({endDate, record, resourceId, startDate}) {
    let scheduler = this.getReference('scheduler'),
        taken     = scheduler.getResourceEvents(resourceId, startDate, endDate).find(other => other !== record);

    return !taken || `${taken.title} already holds that room`
}

onRefused({message}) {
    this.getReference('status').text = message
}
```

It gets what `eventChange` would deliver afterwards: the `record`, the new `startDate`, `endDate` and `resourceId`, the
changed fields as `updates` with their `previous` values, and the `changeSource`. It answers like a form field's
`validator`: `true` or nothing allows the change, `false` refuses it, and a String refuses it and is the reason.

The scheduler asks on every path: drag, resize, keyboard, editor and `moveEvent()`. A refused change writes nothing. A
dragged bar goes back to its place, the editor stays open and shows the reason, a screen reader hears it, and
`moveEvent()` returns `{status: 'refused', message}`. After a drag nobody sees the reason unless you show it, which is
what the `eventRefused` listener above is for. In the
[delivery example](https://neomjs.com/examples/scheduler/dragAndResize/) a van takes one stop at a time. Drag Stop 14
onto Van 3 at 08:30, and the line above the vans says who is there already.

The validator answers at once and never writes. A change that has to wait for a person or a server is held as a draft,
as the next section shows. To add a rule in a subclass, override `refuseEventEdit()`.

### Holding a Drag Until Someone Confirms It

By default a drop is final: the booking moves the moment the pointer is released. That suits a personal planner. On
a shared booking desk, a drag is often only a suggestion. Someone has to check it against the house rules first, and
the booking keeps its old slot until they do.

`eventChange` cannot hold a drag back. It fires after `record.set()`, so by the time a listener runs, the record
already holds the new slot. Undoing that from a listener means a second write, and views bound to the event store may
show a booking nobody agreed to in the meantime.

The place to hold a gesture is the writer. A pointer move or resize reaches `moveEvent` with `meta.source` set to
`'drag'` or `'resize'`. A subclass can keep those as a draft and return `null`. The drag zone reads `null` as "not
applied", so it clears its preview and leaves the bar where the record files it. A separate Confirm action later sends
the draft through `super.moveEvent`, the same writer the drop would have used. Clamping, `eventChange` and everything
listening to it behave exactly as for a direct edit. Keyboard, dialog and API edits are not drafted, so they still
write at once, including the direct `moveEvent` call above.

```mermaid
flowchart TD
    Edit[Drop, resize, keyboard, dialog or API edit] --> Writer["moveEvent (subclass)"]
    Writer -->|"source: drag or resize"| Draft[Draft, record untouched]
    Writer -->|"source: keyboard, editor or api"| Write["super.moveEvent: record.set, eventChange"]
    Draft -->|Confirm and the app's rules pass| Write
    Draft -->|Cancel or refused| Discard[Draft dropped, record untouched]
```

```javascript live-preview
import Button    from '../button/Base.mjs';
import Label     from '../component/Label.mjs';
import Scheduler from '../scheduler/Container.mjs';
import Toolbar   from '../toolbar/Base.mjs';
import Viewport  from '../container/Viewport.mjs';

const rooms = [
    {id: 'r-1', name: 'Recording Studio'},
    {id: 'r-2', name: 'Mixing Suite'},
    {id: 'r-3', name: 'Rehearsal Room'}
];

const bookings = [
    {id: 'ev-1', resourceId: 'r-1', title: 'Quartet Recording', startDate: '2026-11-09T00:00:00Z', endDate: '2026-11-09T04:00:00Z'},
    {id: 'ev-2', resourceId: 'r-2', title: 'Score Mix',         startDate: '2026-11-09T05:00:00Z', endDate: '2026-11-09T08:00:00Z'},
    {id: 'ev-3', resourceId: 'r-3', title: 'String Rehearsal',  startDate: '2026-11-09T02:00:00Z', endDate: '2026-11-09T05:00:00Z'}
];

const
    hint = 'Drag or resize a booking to propose a change',
    time = new Intl.DateTimeFormat('en-GB', {timeZone: 'UTC', weekday: 'short', hour: '2-digit', minute: '2-digit'});

class DraftScheduler extends Scheduler {
    static config = {
        className: 'Guides.scheduler.DraftScheduler',
        /**
         * The pointer edit waiting for confirmation: {eventId, startDate, endDate, resourceId, meta}, or null.
         * @member {Object|null} draft_=null
         */
        draft_: null
    }

    afterSetDraft(value, oldValue) {
        this.fire('draftChange', {draft: value})
    }

    // Pointer moves and resizes become a draft. Keyboard, editor and API edits still write at once.
    moveEvent(eventIdOrRecord, changes={}, meta={}) {
        ({eventIdOrRecord, changes, meta} = this.normalizeMoveEventArgs(eventIdOrRecord, changes, meta, arguments.length));

        if (meta.source !== 'drag' && meta.source !== 'resize') {
            return super.moveEvent(eventIdOrRecord, changes, meta)
        }

        let record = this.resolveEventRecord(eventIdOrRecord),
            {startDate, endDate, resourceId = record.resourceId} = changes,
            moved  = +startDate !== +record.startDate || +endDate !== +record.endDate || resourceId !== record.resourceId;

        this.draft = moved ? {eventId: record.id, startDate, endDate, resourceId, meta} : null;

        return null // Nothing was written, so the bar stays in its filed slot
    }

    // Writes the waiting draft through the same writer a drop uses, once.
    applyDraft() {
        let {draft} = this;

        if (!draft) return null;

        this.draft = null;

        let {eventId, meta, ...changes} = draft;

        return super.moveEvent(eventId, changes, meta)
    }
}

DraftScheduler = Neo.setupClass(DraftScheduler);

class MainViewport extends Viewport {
    static config = {
        className: 'Guides.scheduler.DraftViewport',
        layout   : {ntype: 'vbox', align: 'stretch'},
        items    : [{
            module: Toolbar,
            flex  : 'none',
            items : [
                {module: Label, reference: 'status', text: hint},
                '->',
                {module: Button, disabled: true, handler: 'up.onConfirm', reference: 'confirm', text: 'Confirm'},
                {module: Button, disabled: true, handler: 'up.onCancel',  reference: 'cancel',  text: 'Cancel'}
            ]
        }, {
            module         : DraftScheduler,
            flex           : 1,
            listeners      : {draftChange: 'up.onDraftChange'},
            reference      : 'scheduler',
            rowHeight      : 64,
            resourceColumns: [{dataField: 'name', text: 'Studio', width: 200, locked: 'start'}],
            store          : {model: {fields: [{name: 'id'}, {name: 'name'}]}, data: rooms},
            eventStore     : {data: bookings},
            timeAxis       : {
                start      : '2026-11-09',
                end        : '2026-11-11',
                timeZone   : 'UTC',
                tickUnit   : 'hour',
                tickStep   : 2,
                pxPerMinute: 0.5,
                snapMinutes: 30
            }
        }]
    }

    onDraftChange({draft}) {
        let me        = this,
            scheduler = me.getReference('scheduler');

        me.getReference('confirm').disabled = !draft;
        me.getReference('cancel').disabled  = !draft;

        me.getReference('status').text = draft
            ? `Proposed: ${scheduler.resolveEventRecord(draft.eventId).title} → ${scheduler.store.get(draft.resourceId).name}, ` +
              `${time.format(draft.startDate)} to ${time.format(draft.endDate)}`
            : hint
    }

    onCancel() {
        this.getReference('scheduler').draft = null
    }

    // The application owns the rules. Here, a room holds one booking at a time.
    onConfirm() {
        let scheduler = this.getReference('scheduler'),
            {eventId, resourceId, startDate, endDate} = scheduler.draft,
            clash     = scheduler.getResourceEvents(resourceId, startDate, endDate).find(record => record.id !== eventId);

        if (clash) {
            scheduler.draft = null;
            this.getReference('status').text = `Refused: ${clash.title} already holds that room`;
            return
        }

        scheduler.applyDraft()
    }
}

export default Neo.setupClass(MainViewport);
```

Open Preview and drag *Score Mix* onto the Rehearsal Room after 06:00. The bar stays in the Mixing Suite while the
toolbar describes the proposal, and Confirm moves it once. Drop it onto the Rehearsal Room around 03:00 instead, and
Confirm refuses: *String Rehearsal* already holds that room, so the booking is left as it was. Cancel discards a
proposal. For a pending drag or resize, only a successful Confirm fires `eventChange`. Keyboard, editor and API changes
still notify listeners immediately. Listen to `eventChange` for what has happened, not for what someone is proposing.

The overlap rule belongs to the application. The scheduler does not know your business rules, and this pattern keeps
them in your code. The same seam carries larger designs: the
[planning dashboard's scheduler](https://github.com/neomjs/neo/blob/dev/examples/dashboard/planning/Scheduler.mjs)
overrides `moveEvent` to send every edit through a shared task writer, which may refuse it.

## 6. A Bar's Content with `barRenderer`

While `Neo.timeline.Column` supplies default DOM structures for bars, `barRenderer` offers a hook to customize bar content and styling:

```javascript
barRenderer: (bar, {vdom}) => {
    // Style bar based on resource id
    const colors = ['violet', 'emerald', 'amber'];
    const index  = (Number(String(bar.resourceId).split('-').pop()) - 1) % colors.length;
    vdom.cls.push(`neo-scheduler-bar-${colors[index]}`);

    // Optionally inject custom icons or secondary metadata into vdom.cn
    return vdom;
}
```

The hook receives `bar` (describing the event and its coordinates) and context `{vdom}` representing the virtual DOM node of the bar. You can append CSS classes, adjust inline styles, or insert nested child elements (e.g. status badges or icons).

### Reading a short booking without opening the editor

Add `barTooltip: {}` to the Scheduler config to show details on hover or keyboard focus. In the
[studio example](https://neomjs.com/examples/scheduler/basic/), focus the rows, press Enter and then
ArrowRight. The tooltip follows you from Quartet recording to Piano overdubs. It shows the full title,
the room and the same dates the bar announces, using the time axis's locale and time zone.

Press Escape to return to the rows. Space opens the editor and hides the tooltip. Escape in the editor
takes you back to the same booking.

The Scheduler defaults to `barTooltip: false`. Set it back to `false` at runtime to remove the shared
tooltip. To change the delay, use `barTooltip: {showDelay: 500}`. A `renderer(record)` inside that
config replaces all three lines. It returns HTML, so escape any record text you include with
`Neo.util.String.escapeHtml`, as the default renderer does.

## 7. Where to Go Next

To inspect a production-style implementation featuring local storage persistence, dynamic zoom presets, and interactive toolbar controls, explore the [Scheduler Basic Example source](https://github.com/neomjs/neo/blob/dev/examples/scheduler/basic/Viewport.mjs).

For related component families:
- Explore the [Grids guide](Grids.md) to learn about locked columns, row models, and cell rendering.
- Explore the [Gantt Charts & Linked Tasks guide](Gantt.md) for hierarchical project management: `Neo.gantt.Container` extends `Neo.scheduler.Container` with parent-child task trees (`Neo.gantt.TaskStore`), dependency links (`Neo.gantt.DependencyStore`), and automatic cascade updates.
