---
seoTitle: "Building Calendars with Day Week Month and Year Views | Neo.mjs"
seoDescription: "Learn how to build a calendar with Neo.calendar.view.MainContainer: calendar and event stores, day week month and year views, drag editing, settings, and responsive layout."
---
# Building Calendars

A calendar answers a different question from a grid or a scheduler. It does not ask which resource owns a booking. It asks what happens on a given day, week, month, or year, and it lets the reader change that scale without losing the events underneath.

`Neo.calendar.view.MainContainer` is the ready made answer to that question. It ships with a header for navigation and view switching, a side panel with a date selector and the list of calendars, four switchable views, drag and resize editing, an inline event editor, and a settings panel. You supply calendars and events as records. The container coordinates the rest.

## 1. How the Pieces Fit Together

One state provider owns the shared state, and every view reads from it. That is why switching views never needs a data reload: the day, week, month, and year views are four projections of the same two stores.

```mermaid
flowchart TD
    App["Your app<br/>calendarStoreConfig and eventStoreConfig"]
    Main["Neo.calendar.view.MainContainer<br/>header, side panel, card layout"]
    Provider["MainContainerStateProvider<br/>currentDate, activeView, locale, settings"]
    Calendars["stores.calendars<br/>Neo.calendar.store.Calendars"]
    Events["stores.events<br/>Neo.calendar.store.Events"]
    Colors["stores.colors<br/>Neo.calendar.store.Colors"]
    Day["Day view"]
    Week["Week view"]
    Month["Month view"]
    Year["Year view"]
    Editor["EditEventContainer<br/>inline event editor"]
    Settings["SettingsContainer<br/>General, Week, Month, Year tabs"]

    App --> Main
    Main --> Provider
    Provider --> Calendars
    Provider --> Events
    Provider --> Colors
    Calendars --> Day
    Calendars --> Week
    Calendars --> Month
    Calendars --> Year
    Events --> Day
    Events --> Week
    Events --> Month
    Events --> Year
    Provider --> Day
    Provider --> Week
    Provider --> Month
    Provider --> Year
    Main --> Editor
    Main --> Settings
    Editor --> Events
    Settings --> Provider
```

The important consequence is that an edit is a record change. Dragging an event in the week view, resizing it, or saving it in the inline editor writes to the same event record the month view reads. No view keeps a private copy of your data.

## 2. A Minimal Calendar

A working calendar needs two data sets: the calendars themselves and their events. Pass them through `calendarStoreConfig` and `eventStoreConfig`. The state provider turns each config into its store, so anything a store accepts, such as inline `data` or a remote `url` with `autoLoad`, works here.

Open Preview to run this calendar here. Switch between Day, Week, Month, and Year, drag an event to a new time, and double click an event to edit it:

```javascript live-preview
import Calendar from '../calendar/view/MainContainer.mjs';
import Viewport from '../container/Viewport.mjs';

const calendars = [
    {active: true, color: 'red',   id: 1, name: 'Team'},
    {active: true, color: 'green', id: 2, name: 'Personal'},
    {active: true, color: 'blue',  id: 3, name: 'Releases'}
];

// Events relative to today, so the preview always opens on a populated week
const at = (dayOffset, hour, minute = 0) => {
    const date = new Date();
    date.setDate(date.getDate() + dayOffset);
    date.setHours(hour, minute, 0, 0);
    return date;
};

const events = [
    {allDay: false, calendarId: 1, endDate: at(0, 10),     id: 1, startDate: at(0, 9, 30),  title: 'Stand-up'},
    {allDay: false, calendarId: 1, endDate: at(0, 12),     id: 2, startDate: at(0, 11),     title: 'Design review'},
    {allDay: false, calendarId: 2, endDate: at(1, 14),     id: 3, startDate: at(1, 13),     title: 'Dentist'},
    {allDay: false, calendarId: 3, endDate: at(2, 16, 30), id: 4, startDate: at(2, 15),     title: 'Release checklist'},
    {allDay: true,  calendarId: 3, endDate: at(3, 23, 59), id: 5, startDate: at(3, 0),      title: 'Release freeze'}
];

class MainViewport extends Viewport {
    static config = {
        className: 'Guides.calendar.MinimalViewport',
        layout   : {ntype: 'fit'},
        items    : [{
            module             : Calendar,
            reference          : 'calendar',
            calendarStoreConfig: {data: calendars},
            eventStoreConfig   : {data: events},
            modelData          : {endTime: '19:00', startTime: '08:00'}
        }]
    }
}

export default Neo.setupClass(MainViewport);
```

Three configs do the work in this example:

- **`calendarStoreConfig`** configures `Neo.calendar.store.Calendars`. Inline `data` is the simplest start.
- **`eventStoreConfig`** configures `Neo.calendar.store.Events` the same way.
- **`modelData`** seeds state provider values. Here `startTime` and `endTime` limit the visible hours of the day and week views to a working day instead of the full 24 hours. The same object can seed `currentDate` when the calendar should open on a specific date instead of today.

In a real app the stores usually load from a server. The shape does not change, only the store config does:

```javascript
calendarStoreConfig: {autoLoad: true, url: 'data/calendars.json'},
eventStoreConfig   : {autoLoad: true, url: 'data/events.json'}
```

## 3. Calendar and Event Models and Stores

### Calendars

`Neo.calendar.model.Calendar` declares four fields:

| Field | Type | Description |
|---|---|---|
| `id` | `Integer` | Primary key of the calendar record. Events point at it through `calendarId`. |
| `name` | `String` | Label shown in the side panel list and in the event editor. |
| `color` | `String` | Color name used to paint the calendar and its events. |
| `active` | `Boolean` | Whether the calendar and its events are currently shown. |

The side panel list toggles `active` when a reader clicks a calendar, and every view follows because they all read the same store. The built in color names come from `Neo.calendar.store.Colors`: `red`, `pink`, `orange`, `yellow`, `green`, and `blue`. A third config, `colorStoreConfig`, can replace that palette with your own color records of `id` and `name`.

`Neo.calendar.store.Calendars` sorts by `name`, so the side panel stays alphabetical without extra work.

### Events

`Neo.calendar.model.Event` declares the fields the views and the editor read:

| Field | Type | Description |
|---|---|---|
| `id` | `Integer` | Primary key of the event record. |
| `calendarId` | `Integer` | The calendar this event belongs to. It decides the event color and visibility. |
| `title` | `String` | Text shown on the event. |
| `description` | `String` | Optional longer text for the event. |
| `startDate` | `Date` | When the event starts. Date strings from JSON are converted by the model. |
| `endDate` | `Date` | When the event ends. |
| `allDay` | `Boolean` | True for events that span whole days instead of hours. |
| `attendees` | `Array` | Optional list of attendee names. |

`Neo.calendar.store.Events` keeps records sorted by `startDate` and reapplies that order when a record changes, which the view layout algorithms rely on. It also answers the two lookups the views need most: `getDayRecords(date)` for the events of one day, where a timed event across midnight belongs to both of its days, and `getAllDayRecords(startDate, endDate)` for the events drawn as bars over a range: all day events, and timed events of a day or more.

Because events are ordinary records, creating one from code is a store operation. The views update on their own:

```javascript
const eventsStore = calendar.getStateProvider().getStore('events');

eventsStore.add({
    allDay    : false,
    calendarId: 1,
    endDate   : new Date(2026, 10, 9, 11, 0),
    id        : 42,
    startDate : new Date(2026, 10, 9, 10, 0),
    title     : 'Planning'
});
```

## 4. View Modes: Day, Week, Month, and Year

The `views` config lists the views the calendar offers, in header button order. It defaults to all four:

```javascript
views: ['day', 'week', 'month', 'year']
```

Pass a shorter list to offer fewer scales, for example `views: ['day', 'week']` for a team schedule that never needs a year overview. The `activeView` config selects the starting view and defaults to `'week'`. Setting it from code switches the visible card, updates the header buttons, and mirrors the value into the state provider so bound components follow:

```javascript
calendar.activeView = 'month';
```

Each view is a card in a card layout. With `removeInactiveCards` at its default `true`, only the active view stays in the DOM, which keeps a four view calendar light. Views load lazily on first use, so opening on the week view does not pay for the year view up front. Per view configs such as `dayComponentConfig`, `weekComponentConfig`, `monthComponentConfig`, and `yearComponentConfig` pass extra settings into the matching view component.

Navigation is built into the header. The previous and next buttons move `currentDate` by one interval of the active view: a day in day view, seven days in week view, a month in month view, a year in year view. The Today button returns to the current date. The mini date selector in the side panel jumps straight to a picked date, and the header label always names the visible period in the active locale.

Shared display state lives on the state provider and can be seeded through `modelData` or changed at runtime:

| State value | Default | Effect |
|---|---|---|
| `currentDate` | today | The date every view centers on. |
| `locale` | `Neo.config.locale` | Locale for date and time formatting. |
| `weekStartDay` | `0` (Sunday) | First day of the week, `0` to `6` for Sunday to Saturday. |
| `showWeekends` | `true` | Whether Saturday and Sunday columns render. |
| `startTime` / `endTime` | `'00:00'` / `'24:00'` | Visible hour range of the day and week views, full hours in `hh:mm` form. |
| `timeFormat` | `{hour: '2-digit', minute: '2-digit'}` | `Intl.DateTimeFormat` options for event times. |
| `scrollNewYearFromTop` | `false` | Scroll direction when the year view crosses into a new year. |

## 5. Creating, Editing, and Settings

Editing is on by default and needs no wiring:

- **Drag to move.** In the week and month views an event can be dragged to a new time or day. The record dates update when the drag commits. A timed event across midnight is drawn as one part per day in the week and day views. Its parts take no drag and no resize, so its times change in the editor.
- **Drag the edge to resize.** The event edge handles change the start or end time. `minimumEventDuration` on the state provider, default `30` minutes, stops a resize from collapsing an event to nothing.
- **Double click to edit.** Double clicking an event opens `Neo.calendar.view.EditEventContainer`, a small floating editor for the title, the owning calendar, the all day flag, and the start and end times. Field changes write straight to the record, so the views repaint as you type.
- **Open by keyboard.** In the day, week and month views, Tab reaches the appointments as one group and the next Tab leaves it. Enter opens the same editor as a double click. The key map is below.
- **Edit calendars.** The side panel can open the calendar editor to rename a calendar or change its color, backed by the same calendars store.

Three state values under `events` tune this behavior, and each can be seeded through `modelData`:

```javascript
modelData: {
    events: {
        border    : 'left', // 'all-sides', 'left', or 'right'
        enableDrag: true,   // moving and resizing by drag and drop
        enableEdit: true    // double click or Enter opens the event editor
    },
    minimumEventDuration: 15
}
```

Setting `enableDrag: false` and `enableEdit: false` only changes the interaction defaults. Dragging and resizing stop, and neither a double click nor a key opens the event editor. The arrow keys still move between the appointments. The flags are not an app permission. Readers can switch them back on in the settings panel and the sidebar can still add a calendar record. Hide or gate those controls in your app when a view must stay unchanged. A related value, `events.enableResizingAcrossOppositeEdge`, controls whether dragging one edge past the other flips the event instead of stopping at the minimum duration.

### Keyboard

These keys work while an appointment of the day, week or month view has the focus:

| Key | Action |
| --- | --- |
| Left, Up | Previous appointment on the screen |
| Right, Down | Next appointment on the screen |
| Enter, Space | Open the appointment |
| Escape, in the editor | Close the editor and return to the appointment |
| Tab | Leave the appointments |

The order is the start time, then the record key. At the first and the last appointment the focus stays where it is. Screen readers get the title, the dates, the times or "All day", and the name of the calendar.

A double click and the keys both call `openEvent()` of the view, unless `enableEdit` is off. Override it to open a dialog of your own:

```javascript readonly
import WeekComponent from '../node_modules/neo.mjs/src/calendar/view/week/Component.mjs';

class MyWeekComponent extends WeekComponent {
    static config = {
        className: 'MyApp.view.MyWeekComponent'
    }

    /**
     * @param {Object}        data
     * @param {Number|String} data.eventKey The key of the record
     * @param {Object[]}      data.path     The DOM path, starting at the appointment
     */
    openEvent({eventKey, path}) {
        this.fire('openVisit', {record: this.eventStore.get(eventKey)})
    }
}

export default Neo.setupClass(MyWeekComponent);
```

Hand the class to the calendar with `weekComponentConfig: {module: MyWeekComponent}`.

The gear button in the header opens `Neo.calendar.view.SettingsContainer`, a tabbed panel with General, Day, Week, Month, and Year tabs. Readers can switch the locale, the week start day, weekend visibility, the visible hour range, event borders, and drag and edit toggles there. Every control writes to the same state provider values described above, so the settings panel and your `modelData` seed are two doors into one state. Control the panel itself with three configs on the main container:

- `useSettingsContainer: false` removes the settings panel and its gear button entirely.
- `settingsExpanded: true` starts with the panel open.
- `settingsContainerWidth` sets its width, default `310`.

## 6. Responsive and Mobile Considerations

The calendar is a wide component: a `220` pixel side panel plus the active view. On narrow screens, fold the panel and prefer the day view. Both are plain configs, so a resize listener on your viewport can drive them. This is the pattern the basic calendar example uses at phone width:

```javascript
onResize(data) {
    const phone = data.borderBoxSize.inlineSize <= 640;

    if (phone !== this.phone) {
        this.phone = phone;
        this.getReference('calendar').set({
            activeView     : phone ? 'day' : 'week',
            sideBarExpanded: !phone
        });
    }
}
```

The pieces behind that snippet:

- **`sideBarExpanded`** folds or expands the side panel with an animation. The header menu button toggles the same config, so readers can always bring the panel back. `sideBarWidth` changes its width.
- **`activeView`** switching to `'day'` keeps one column readable instead of squeezing seven.
- **`views`** can drop the year view on small screens if your app rebuilds the calendar per breakpoint, though folding the panel and switching to day view is usually enough.
- **`baseFontSize`** scales the whole calendar by setting its root font size in pixels. A slightly smaller value fits more hours on a short screen. A larger value helps touch targets.
- **Header period label** renders a full and a short form of the visible period, so CSS can show the short form when space runs out.

Start folded on a known small screen with `sideBarExpanded: false`. The calendar then mounts with the panel already out of the DOM, and expanding it later still animates in.

## 7. Calendar, Scheduler, Timeline, or Gantt

These components all place dated records on screen, but they answer different questions:

| Component | Question it answers | Reach for it when |
|---|---|---|
| Calendar | What happens on this day, week, month, or year? | Readers think in calendar scales, toggle whole calendars on and off, and edit events in place. |
| [Scheduler](Scheduler.md) | Which resource is booked when? | Rows are rooms, people, or machines, and events must move between rows as well as across time. |
| [Timeline](Timeline.md) | When does each grid row happen? | You already have a grid and want time bars as one column beside your existing columns. |
| [Gantt](Gantt.md) | How do dependent tasks cascade? | Work is a hierarchy of tasks with dependencies, progress, and milestones. |
| [Board](Board.md) | What state is each card in? | Records move through workflow columns and dates are secondary. |

A useful test: if removing the resource rows still leaves a meaningful view, you want a Calendar. If the rows are the point, you want a Scheduler, a Timeline column, or a Gantt chart.

## 8. Where to Go Next

- The [basic calendar example](https://github.com/neomjs/neo/tree/dev/examples/calendar/basic) shows the responsive phone pattern and a team week around today.
- The [birthdays example](https://github.com/neomjs/neo/tree/dev/examples/calendar/birthdays) and the [year example](https://github.com/neomjs/neo/tree/dev/examples/calendar/year) show all day heavy data and a year first layout.
- The [State Providers guide](StateProviders.md) explains the shared state and store binding the calendar is built on.
- The [Using data.Store guide](UsingStores.md) covers loading, filtering, and syncing the stores behind `calendarStoreConfig` and `eventStoreConfig`.
