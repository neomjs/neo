---
seoTitle: "Building Gantt Charts with Linked Tasks | Neo.mjs"
seoDescription: "Learn how to build interactive Gantt charts with Neo.gantt.Container: hierarchical task trees, dependency records, cascade propagation, and working calendars."
---
# Building Gantt Charts with Linked Tasks

The `Neo.gantt.Container` is a specialized application component for scheduling, visualizing, and maintaining hierarchical work breakdowns across a continuous time axis. It extends `Neo.scheduler.Container` and unifies an interactive tree grid with a high-performance timeline that projects task durations, progress fills, milestones, and directed dependency linkages.

## 1. What a Gantt Chart Is in Neo.mjs

In the Neo.mjs architecture, a Gantt chart is not an ad-hoc visual overlay or an assortment of loosely tracked DOM elements. Instead, the chart is driven by two coordinated, observable data stores:

- **The Task Tree (`store`):** An instance of `Neo.gantt.TaskStore` (which extends `Neo.data.TreeStore`) holding hierarchical `Neo.gantt.TaskModel` records. Tasks form a tree structure representing project milestones, parent summary phases, and leaf work items.
- **The Dependency Graph (`dependencyStore`):** An instance of `Neo.gantt.DependencyStore` (extending `Neo.data.Store`) holding directed `Neo.gantt.DependencyModel` records. Each dependency links a predecessor task to a successor task.

Because `Neo.gantt.Container` inherits from `Neo.scheduler.Container` and `Neo.grid.Container`, the component splits its viewport into two synchronized views:
1. A locked tree column area defined by `taskColumns` (anchored to the start edge) that displays hierarchical task titles and attributes.
2. A timeline body governed by `timeAxis` that renders interactive task bars, milestones, and dependency vectors.

Every modification to either store—whether performed through mouse or touch gestures, inline cell editors, or direct record mutation—triggers reactive updates across both views.

## 2. A Minimal Chart

A functional Gantt chart can be mounted directly with inline configurations for tasks and dependencies. The minimal example below defines a parent summary phase with three sequential child tasks and Finish-to-Start dependencies:

```javascript
import DependencyStore from '../../../src/gantt/DependencyStore.mjs';
import Gantt           from '../../../src/gantt/Container.mjs';
import TaskStore       from '../../../src/gantt/TaskStore.mjs';
import Viewport        from '../../../src/container/Viewport.mjs';

const tasks = [
    {id: 'phase1', parentId: null,     isLeaf: false, collapsed: false, title: 'Phase 1: Foundation', startDate: '2026-11-09T00:00:00Z', endDate: '2026-11-14T00:00:00Z'},
    {id: 'task1',  parentId: 'phase1', isLeaf: true,  title: 'Site Survey',          startDate: '2026-11-09T00:00:00Z', endDate: '2026-11-10T00:00:00Z'},
    {id: 'task2',  parentId: 'phase1', isLeaf: true,  title: 'Architectural Blueprint', startDate: '2026-11-10T00:00:00Z', endDate: '2026-11-12T00:00:00Z'},
    {id: 'task3',  parentId: 'phase1', isLeaf: true,  title: 'Material Procurement',   startDate: '2026-11-12T00:00:00Z', endDate: '2026-11-14T00:00:00Z'}
];

const dependencies = [
    {id: 'dep-1-2', fromId: 'task1', toId: 'task2', type: 'FS', lag: 0, lagUnit: 'hour'},
    {id: 'dep-2-3', fromId: 'task2', toId: 'task3', type: 'FS', lag: 0, lagUnit: 'hour'}
];

class MainViewport extends Viewport {
    static config = {
        className: 'MyApp.view.MainViewport',
        layout   : {ntype: 'fit'},
        items    : [{
            module             : Gantt,
            reference          : 'gantt',
            editable           : true,
            rowHeight          : 56,
            store              : {module: TaskStore, data: tasks},
            dependencyStore    : {module: DependencyStore, data: dependencies},
            cascadeDependencies: true,
            taskColumns        : [{type: 'tree', dataField: 'title', text: 'Task Name', width: 220, locked: 'start'}],
            timeAxis           : {
                start      : '2026-11-09',
                end        : '2026-11-20',
                timeZone   : 'UTC',
                tickUnit   : 'day',
                pxPerMinute: 0.12,
                snapMinutes: 60
            },
            listeners: {
                taskChange: 'up.onTaskChange'
            }
        }]
    }

    onTaskChange(data) {
        // Handle persisted updates when tasks move or resize
    }
}

export default Neo.setupClass(MainViewport);
```

Ordinary arrows in timeline bar focus navigate without changing task dates. Use the grid View's Enter to enter its task bars, Escape to return, and Enter/Space on a bar to open the cancelable editor, or the named snap-command menu if the editor is disabled but keyboard editing is explicitly enabled. The Scheduler's explicit keyboard move and resize actions also apply to Gantt tasks, subject to milestone, derived task and scheduling-service validation.

The `taskChange` listener receives `changeSource` for the edit origin (`keyboard`, `drag`, `resize`, `editor`, or the caller's `meta.source`, defaulting to `api`). Its `source` remains the Gantt's component id.

Besides the grid's column types, `taskColumns` accepts the Gantt's own:

- **`startdate` & `enddate`:** The task's dates on the time axis clock, as the bar's label shows them. A task that ends at midnight shows its last day, since `endDate` is exclusive.
- **`milestone`:** A check mark in each milestone's row.
- **`note`:** The task's `description`.
- **`wbs`:** The outline code from the task's place in the tree (`1`, `1.2`, `1.2.3`).
- **`sequence`:** The task's position in the whole tree, counted depth first.

WBS codes and sequence numbers count every task the store holds, so collapsing a phase keeps them, and indenting, outdenting, adding or deleting a task renumbers the tasks after it.

```javascript
taskColumns: [
    {type: 'wbs',       text: 'WBS',    width: 60,  locked: 'start'},
    {type: 'tree',      text: 'Task',   width: 220, locked: 'start', dataField: 'title'},
    {type: 'startdate', text: 'Start',  width: 90,  locked: 'start'},
    {type: 'enddate',   text: 'Finish', width: 90,  locked: 'start'}
]
```

## 3. The Task Record

The data model for tasks is `Neo.gantt.TaskModel`. It extends `Neo.data.TreeModel` and incorporates timeline fields:

- **`id` (String | Number):** Unique record identifier.
- **`parentId` (String | Number | null):** References the parent task's `id`. Summary tasks at the root level specify `parentId: null`.
- **`isLeaf` (Boolean):** Set to `false` for parent phases and `true` for individual work packages.
- **`collapsed` (Boolean):** Controls the expansion state of child nodes in the tree column (defaults to `false`).
- **`startDate` & `endDate` (Date | String):** ISO date strings or Date objects specifying the start and completion instants.
- **`duration` (Number) & `durationUnit` (String):** Explicit span length (defaults to `'hour'`).
- **`milestone` (Boolean):** When `true`, indicates a point-in-time milestone rendered as a round marker rather than an extended bar.
- **`percentDone` (Number):** Completion percentage from `0` to `100`, visually rendered as an interior progress fill on the task bar.

Tasks are moved and updated through the chart so that dependencies cascade and change events fire. For example, moving a task by one day:

```javascript
gantt.moveTask('task1', {
    startDate  : '2026-11-10T00:00:00Z',
    endDate    : '2026-11-11T00:00:00Z',
    percentDone: 45
});
```

A direct write on a record (`task.set(...)`) updates that record's data directly, but bypasses the cascade engine and fires no `taskChange` event.

Because `TaskStore` is a hierarchical tree store, a parent folds through `gantt.store.collapse('phase1')` and opens through `gantt.store.expand('phase1')`, automatically toggling child row visibility in both the grid and timeline areas.

To let the tasks determine when a phase starts and finishes, set `rollupParents: true` on the task store.
Every chart sharing the store then sees the same phase dates. The earliest leaf starts the phase and the
latest leaf finishes it, including tasks inside collapsed or filtered branches. Each leaf contributes to
the phase's progress in proportion to its elapsed duration. A two-day task at 100% and a one-day task at
10% give the phase 70% completion, even if the tasks are separated by a week.

Move or resize a leaf to change the phase. An outgoing finish-to-start link uses the resulting phase finish
in the same chart edit. A derived phase supplies its own dates, so use a leaf as the destination of a new
dependency. Keep the store policy at its default of `false` for plans with independently scheduled parent
dates or an application-owned schedule service.

### Sharing tasks with a Scheduler and a Task Board

Folding a phase should hide its bars in the Gantt while its crew still sees their bookings. Give the
Gantt the full task tree and borrow its flat view of leaf records for the other two components:

```javascript
const bookings = gantt.store.getBookingStore();
scheduler.eventStore = bookings;
board.store = bookings;
```

The booking view has its own filters. Its records keep their identity when a phase is collapsed,
a task changes person, or a pane moves into another window. Add and remove tasks through the
owning task store. For date edits that must also reschedule a successor, use the same
`gantt.moveTask()` operation from either timeline. [One plan, three windows](https://github.com/neomjs/neo/blob/dev/examples/dashboard/planning/Workspace.mjs)
shows the wiring and the Scheduler's edit handler.

## 4. The Dependency Record

Precedence constraints between tasks are defined by `Neo.gantt.DependencyModel` records in `dependencyStore`. Each dependency specifies:

- **`id`:** Unique record identifier for the dependency link.
- **`fromId`:** Identifier of the predecessor task.
- **`toId`:** Identifier of the successor task.
- **`type`:** Precedence constraint type (`'FS'`, `'SS'`, `'FF'`, `'SF'`). Defaults to `'FS'`.
- **`lag`:** Signed numeric offset (defaults to `0`).
- **`lagUnit`:** Measurement unit for lag (`'minute'`, `'hour'`, `'day'`). Defaults to `'minute'`.

The cascade engine (`Neo.gantt.Cascade`) handles four relationship types:

| Link Type | Name | Successor Constraint | Real-World Use Case |
| :--- | :--- | :--- | :--- |
| **`FS`** | Finish-to-Start | Successor starts at or after predecessor completion (+ lag). | Standard sequential tasks: building walls begins after pouring foundation. |
| **`SS`** | Start-to-Start | Successor starts at or after predecessor start (+ lag). | Parallel workflows: structural inspection begins when excavation begins. |
| **`FF`** | Finish-to-Finish | Successor finishes at or after predecessor finish (+ lag). | Coordinated delivery: documentation writing finishes when QA testing finishes. |
| **`SF`** | Start-to-Finish | Successor finishes at or after predecessor start (+ lag). | Shift handovers: the legacy operations team departs when the new shift arrives. |

Dependencies can also be added or removed programmatically:

```javascript
gantt.dependencyStore.add({
    id     : 'dep-survey-arch',
    fromId : 'task1',
    toId   : 'task2',
    type   : 'FS',
    lag    : 4,
    lagUnit: 'hour'
});
```

A positive `lag` creates mandatory downtime between tasks, while a negative lag represents lead time where the successor starts prior to predecessor completion.

## 5. The Cascade

The cascade subsystem (`Neo.gantt.Cascade`) maintains schedule integrity whenever task dates change:

- **Automated Propagation:** When `cascadeDependencies: true` (the default setting), an edit through the chart (dragging a bar, the editor, a start or end cell edited with `cellEditing: true`, explicit snap menu commands or optional keyboard Control+Left/Right or Control+Shift+Left/Right, or `gantt.moveTask()`) triggers downstream topological recomputation. Successors shift forward to respect incoming constraints or shift backward if preceding tasks conclude ahead of schedule. A direct write on a record (`task.set(...)`) changes that record only without triggering a cascade.
- **Manual Scheduling:** Setting `cascadeDependencies: false` disables automated propagation chart-wide. Predecessor adjustments leave successor dates unchanged, allowing manual timeline adjustments. Individual tasks can also opt out via `manuallyScheduled: true` on `Neo.gantt.TaskModel`: the cascade and `useWorkingTime` rescheduling leave that task at its existing dates while its dates still constrain successors, and direct edits to the manual task still cascade onward.
- **Cycle Detection:** When computing required dates, `Cascade` inspects incoming edges. If a circular loop is encountered, cycles are detected and broken in discovery order.
- **Transitions:** With `animateCascade: true`, the bars a cascade changed travel from their previous to their final dates instead of jumping, and their links travel with them: bars and links read one in-flight span per task, stepped on one clock in the App Worker (`Neo.gantt.CascadeMotion`). A dragged or resized task stays where its preview dropped it while its successors travel. The move takes the theme's `--neo-duration-panel` duration with `--neo-ease-out`, read from the chart's node when the transition is switched on, when the chart mounts and after each move. Reduced motion collapses that tier to `0ms`, so the cascade lands in one update, as it does while no read has answered. A scroll, a zoom, a store load, filter or sort, and the next edit land a running move at once; binding another store drops it. The records hold their final dates from the start, so `taskChange` listeners and `moveTask()` callers read the outcome immediately.

When a cascade completes, it returns an array of mutation descriptors:

```javascript
// Structure of cascaded adjustments emitted by Cascade
[
    {
        record      : taskRecord,
        dependencyId: 'dep-1-2',
        startDate   : nextStartDate,
        endDate     : nextEndDate,
        changes     : {startDate: nextStartDate, endDate: nextEndDate},
        previous    : {startDate: prevStartDate, endDate: prevEndDate}
    }
]
```

In the chart above, advancing `Site Survey` by 24 hours automatically causes `Architectural Blueprint` and `Material Procurement` to shift forward by 24 hours in sequence. Disabling `cascadeDependencies` retains downstream tasks at their existing dates.

## 6. Working Time & Calendars

Real-world schedules frequently observe non-working days such as weekends and holidays:

- **`useWorkingTime: true`:** When enabled (defaults to `false`), durations and lags calculate against the calendar of `Neo.timeline.TimeAxis`.
- **`nonWorkingDays`:** An array of day indices on `timeAxis` (defaults to `[0, 6]` for Saturday and Sunday).
- **Calendar Adjustments:** When active, tasks and lags that cross non-working intervals automatically stretch across the calendar without shortening the allocated working hours.
- **Snapping:** Using `snapMinutes` ensures tasks align cleanly to shifts or hour boundaries.

## 7. Task Operations & Context Menu

Structural edits — adding, indenting, deleting, or converting tasks — go through the chart's task operations
(`Neo.gantt.TaskOperations`, mixed into `Neo.gantt.Container`) rather than through direct store writes. The same
operations power the floating task context menu, so a reader clicking through the chart and an application calling
the API exercise one code path. Open Preview to try it here: right-click a task bar or a task row, or focus a bar
and press `Shift+F10`, then add, indent, outdent, convert, or delete a task:

```javascript live-preview
import DependencyStore from '../gantt/DependencyStore.mjs';
import Gantt           from '../gantt/Container.mjs';
import TaskStore       from '../gantt/TaskStore.mjs';
import Viewport        from '../container/Viewport.mjs';

const tasks = [
    {id: 'phase1', parentId: null,     isLeaf: false, collapsed: false, title: 'Phase 1: Foundation', startDate: '2026-11-09T00:00:00Z', endDate: '2026-11-14T00:00:00Z'},
    {id: 'task1',  parentId: 'phase1', isLeaf: true,  title: 'Site Survey',          startDate: '2026-11-09T00:00:00Z', endDate: '2026-11-10T00:00:00Z'},
    {id: 'task2',  parentId: 'phase1', isLeaf: true,  title: 'Architectural Blueprint', startDate: '2026-11-10T00:00:00Z', endDate: '2026-11-12T00:00:00Z'},
    {id: 'task3',  parentId: 'phase1', isLeaf: true,  title: 'Material Procurement',   startDate: '2026-11-12T00:00:00Z', endDate: '2026-11-14T00:00:00Z'}
];

const dependencies = [
    {id: 'dep-1-2', fromId: 'task1', toId: 'task2', type: 'FS', lag: 0, lagUnit: 'hour'},
    {id: 'dep-2-3', fromId: 'task2', toId: 'task3', type: 'FS', lag: 0, lagUnit: 'hour'}
];

class MainViewport extends Viewport {
    static config = {
        className: 'MyApp.view.MainViewport',
        layout   : {ntype: 'fit'},
        items    : [{
            module             : Gantt,
            reference          : 'gantt',
            editable           : true,
            rowHeight          : 56,
            store              : {module: TaskStore, data: tasks},
            dependencyStore    : {module: DependencyStore, data: dependencies},
            cascadeDependencies: true,
            taskColumns        : [{type: 'tree', dataField: 'title', text: 'Task Name', width: 220, locked: 'start'}],
            timeAxis           : {
                start      : '2026-11-09',
                end        : '2026-11-20',
                timeZone   : 'UTC',
                tickUnit   : 'day',
                pxPerMinute: 0.12,
                snapMinutes: 60
            }
        }]
    }
}

export default Neo.setupClass(MainViewport);
```

### The task context menu

The menu (`Neo.gantt.TaskContextMenu`) is enabled by default through the chart's reactive `taskContextMenu`
config. It opens on a right-click on a task bar or task row, or from the keyboard with the `ContextMenu` key or
`Shift+F10` on a focused bar or row, and returns focus to the invoking task when it closes. Commands that do not
apply to the current task (indenting a first child, for example) are shown disabled. The built-in commands are
the menu's static `defaultActions`:

| Key               | Command              |
| ----------------- | -------------------- |
| `addTask`         | Add task             |
| `addSubtask`      | Add subtask          |
| `indent`          | Indent               |
| `outdent`         | Outdent              |
| `toggleMilestone` | Convert to milestone |
| `dependencies`    | Dependencies: lists the task's incoming and outgoing links with both task names, type and lag; each link's submenu selects or removes it |
| `deleteTask`      | Delete task          |

Pass `false` to switch the menu off entirely:

```javascript
taskContextMenu: false
```

Customize it through the same config. An `actions` entry set to `null` removes a built-in command; a custom
entry accepts `text` (or `labelKey`), `weight`, `iconCls`, `disabled`, and `separatorBefore`, and its `handler`
is invoked with `{gantt, menu, record, task}`:

```javascript
taskContextMenu: {
    actions: {
        indent: null, // remove the built-in Indent command
        publish: {
            text   : 'Publish task',
            weight : 55,
            handler({gantt, record}) {
                // Run an application command for the invoking task
            }
        }
    }
}
```

The config also accepts a `module` override and further menu configs, which are forwarded to the menu instance.

### The programmatic operations

Each operation is a single-writer method on the chart. All five return a receipt object,
`{status: 'committed' | 'refused', ...}` — a refused receipt carries a `reason` (such as `'duplicate-task'` or
`'unknown-parent'`) and leaves the chart unchanged:

| Method                                 | Effect                                                                 |
| -------------------------------------- | ---------------------------------------------------------------------- |
| `addTask(input, meta)`                 | Adds a task; `input` places it via `afterId`, `beforeId`, `index`, or `parentId`, and an id is generated when none is given |
| `deleteTask(id, meta)`                 | Removes the task, its full subtree, and every dependency edge touching a removed task |
| `indentTask(id, meta)`                 | Moves the task under its preceding sibling                             |
| `outdentTask(id, meta)`                | Moves the task to its grandparent level, immediately after its former parent |
| `convertTaskToMilestone({taskIdOrRecord, milestone, meta})` | Converts a leaf task to a milestone (`true`, collapsing its dates to one point) or back to a timed task (`false`) |

```javascript
const receipt = gantt.addTask({title: 'Safety Inspection', afterId: 'task3'});

if (receipt.status === 'committed') {
    gantt.indentTask(receipt.record.id);
}
```

Prefer these methods over writing `record.parentId` yourself or calling `store.remove()` directly. An operation
re-derives the affected parent phases, propagates dependency cascades, cleans up dependency edges, invalidates
schedule analysis, and publishes a `taskChange` event — a direct record or store write skips most of that, the
same way `task.set(...)` bypasses the cascade in section 3. The optional `meta` argument carries the edit origin
(`meta.source`, defaulting to `api`), which surfaces as the `taskChange` listener's `changeSource`.

## 8. Interactive Links & Next Steps

`Neo.gantt.Container` provides direct gesture interaction for creating and adjusting links:

- **`dependencyCreation: true`:** Enables interactive link drag handles on task bars. Users can click and drag from the edge of a predecessor task to connect to a successor task. This configuration can also be supplied as a filter function `(from, to) => Boolean` where both arguments are task records (with `to` being `null` while only the start of a prospective link is tested) to enforce domain-specific link rules.
- **`eventValidator`:** Your app's own rule for a change, inherited from the scheduler and explained under *Saying No to a Change* in the [Scheduler guide](Scheduler.md). The chart asks it after its own rules and before a `schedule` service, for bars, cells, the editor and `moveTask()`. It is not asked about the people on a task, or about the successors a cascade moves along: `taskChange` names those in `cascaded`.
- **`schedule` Service:** An application can lend the chart a schedule service via the `schedule` config. The service decides and writes task edits and links itself, and can accept, defer, or refuse changes.

To inspect a complete application with local persistence, zoom presets, and interactive toolbar controls, see the [Gantt Basic Example source](https://github.com/neomjs/neo/blob/dev/examples/gantt/basic/Viewport.mjs). For related data patterns, explore the guides for [Grids](Grids.md) and [TreeStore](TreeStore.md).
