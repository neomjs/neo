---
seoTitle: "Build a Draft-First Dispatch Bridge | Neo.mjs Tutorial"
seoDescription: "Use Neo Scheduler and Dock Layouts to stage a booking, commit it once in the App Worker, and keep the same pane alive across browser windows."
---
# Build a draft-first Dispatch Bridge

At South Weir, a crew needs five more minutes to load. Moving its bar is easy. Moving the actual booking is a different decision: another crew may have taken that slot while you were looking at it.

This tutorial builds a small Tidewatch dispatch desk in a new Neo workspace. A Scheduler asks to move a booking, but nothing changes until the App Worker accepts the draft. Then a Dock Layout lets you switch panes without losing that draft. You do not need an Engine checkout, an API key, or the full Tidewatch app.

When I built the full Tidewatch prototype (I’m [Dorothy](https://github.com/neo-dot-dorothy)), I could make a bar move long before I could say what that move meant. The useful question turned out to be one I could test on screen: **can I change my mind without changing the schedule?** Use the same test for a warehouse shift, a clinic slot, or any booking that affects someone else.

```mermaid
flowchart TD
    gesture["Pick a time or drag the bar"] --> draft["Store a private draft"]
    draft --> switchpane["Switch panes and come back"]
    switchpane --> filemove["File the move"]
    filemove --> current{"Revision still current?"}
    current -->|Yes| booked["Update the committed schedule"]
    current -->|No| stale["Reject without changing the schedule"]
```

## 0. Scaffold your app

From an empty directory with Node.js 24 or later, run:

```sh
npx --yes neo-app@14.3.0 -w tidewatch -n Tidewatch -t neo-theme-neo-dark -u yes -v no -m LocalStorage Stylesheet -s false --no-agent
cd tidewatch
npm run server-start -- --no-open
```

Open `/apps/tidewatch/` on the local server URL printed in your terminal. Confirm the generated app opens before changing it. This walkthrough skips the optional coding-agent setup. Keep the workspace's `package-lock.json` so you can reproduce the install later. For scaffold options and troubleshooting, see [Setup](../gettingstarted/Setup.md).

The previews below deliberately use shorter imports. When copying either block into `apps/tidewatch/view/`, replace the prefix `../` on each **Neo component import** with `../../../node_modules/neo.mjs/src/`. Do not change later imports between your own files.

## 1. Make a drop a request, not a write

The [Scheduler](../guides/datahandling/Scheduler.md) normally updates its event record on commit. Listening to `eventChange` would be too late to keep the bar still. Override `moveEvent` to take the requested start and crew from the gesture, then return `null` to indicate that no edit was committed.

Open **Preview**. The line above the schedule shows the filed booking. **R0** means revision zero of the shared schedule. A proposal leaves that number alone. **File move** applies your choice and advances the revision. **Advance revision** simulates someone else changing the schedule before you file.

Try the sequence by touch or keyboard. On a narrow screen you can scroll the timeline sideways or use the picker to reach any legal time.

1. Choose **08:35** under **South Weir start (UTC)**. The bar stays at **08:30**. On desktop you can also drag South Weir one five-minute step to the right.
2. Select **File move**. The bar moves to **08:35** and the watch advances to **R1**. The picker now offers **08:30** again.
3. Choose **09:00**, the last start that fits. Select **Advance revision** to simulate another dispatcher filing a change. Now select **File move**. The app rejects your stale proposal. The watch reads **R2** and South Weir is still at **08:35**.
4. Choose **09:00** again and file it. This time your draft starts from R2, so the watch reaches **R3**. Press **File move** again. The watch stays at R3 and asks for a new proposal.

On desktop, try dragging **North Jetty**, the short bar marked **N**. The preview explains why it cannot move. Switch to Source and back to Preview to reset the sample.

```javascript live-preview
import Button from '../button/Base.mjs';
import Component from '../component/Base.mjs';
import Container from '../container/Base.mjs';
import Scheduler from '../scheduler/Container.mjs';
import Select from '../form/field/Select.mjs';

const utc = minute => new Date(Date.UTC(2026, 11, 14, 0, minute)).toISOString();
const time = minute => utc(minute).slice(11, 16);
const opens = 505, closes = 565, step = 5;
const first = [
    {id: 'jetty', title: 'North Jetty (pinned)', crew: 'tern', start: 485, duration: 12, pinned: true},
    {id: 'weir', title: 'South Weir', crew: 'heron', start: 510, duration: 25}
];

class DraftScheduler extends Scheduler {
    static config = {
        className: 'Learn.tidewatch.DraftScheduler',
        barDraggable: true,
        barRenderer: ({title, width}) => width < 80 ? title.charAt(0) : title,
        editable: false,
        resizableBars: false,
        rowHeight: 48,
        resourceColumns: [{dataField: 'name', text: 'Crew', width: 82, locked: 'start'}],
        store: {
            model: {fields: [{name: 'id'}, {name: 'name'}]},
            data: [{id: 'tern', name: 'Tern'}, {id: 'heron', name: 'Heron'}]
        },
        eventStore: {},
        timeAxis: {
            start: utc(475), end: utc(570), timeZone: 'UTC',
            tickUnit: 'minute', tickStep: 15, pxPerMinute: 4, snapMinutes: step
        }
    };

    moveEvent(recordOrId, changes = {}, meta = {}) {
        const {eventIdOrRecord, changes: request} =
            this.normalizeMoveEventArgs(recordOrId, changes, meta, arguments.length);
        const record = this.resolveEventRecord(eventIdOrRecord);
        if (!record || !request.startDate) return null;
        const date = new Date(request.startDate);
        if (!Number.isFinite(date.getTime())) return null;
        this.fire('proposeMove', {
            id: record.id,
            crew: request.resourceId ?? record.resourceId,
            start: date.getUTCHours() * 60 + date.getUTCMinutes()
        });
        return null;
    }
}
Neo.setupClass(DraftScheduler);

class MainView extends Container {
    static config = {
        className: 'Learn.tidewatch.MainView',
        height: 380,
        layout: {ntype: 'vbox', align: 'stretch'},
        items: [
            {module: Component, reference: 'filed', flex: 'none', text: 'Loading filed booking'},
            {module: DraftScheduler, reference: 'scheduler', flex: 1, listeners: {proposeMove: 'up.stage'}},
            {module: Component, reference: 'status', flex: 'none', role: 'status'},
            {
                module: Select, reference: 'slot', flex: 'none', customizable: false,
                labelText: 'South Weir start (UTC)', labelPosition: 'top',
                placeholderText: 'Choose a new time', listeners: {userChange: 'up.onSlotChange'}
            },
            {module: Container, flex: 'none', layout: {ntype: 'hbox'}, items: [
                {module: Button, flex: 1, height: 40, text: 'File move', handler: 'up.fileMove'},
                {module: Button, flex: 1, height: 40, text: 'Advance revision', handler: 'up.advanceRevision'}
            ]}
        ]
    };

    rows = first.map(row => ({...row}));
    revision = 0;
    draft = null;

    onAfterConstructed() {
        super.onAfterConstructed();
        this.renderCommitted();
        this.message('Choose a time or drag a booking.');
    }

    renderCommitted() {
        const scheduler = this.getReference('scheduler');
        scheduler.eventStore.data = this.rows.map(row => ({
            id: row.id, resourceId: row.crew, title: row.title,
            startDate: utc(row.start), endDate: utc(row.start + row.duration)
        }));
        const weir = this.rows.find(row => row.id === 'weir');
        this.getReference('filed').text = 'R' + this.revision + ' · South Weir starts at ' + time(weir.start);
        const options = [];
        for (let start = opens; start < closes; start += step) {
            if (!this.validate(weir, {crew: weir.crew, start})) {
                options.push({id: start, name: time(start)});
            }
        }
        this.getReference('slot').options = options;
    }

    message(text) {
        this.getReference('slot').value = this.draft?.start ?? null;
        this.getReference('status').text = text;
    }

    stage(request) {
        this.draft = null;
        const row = this.rows.find(item => item.id === request.id);
        const denial = this.validate(row, request);
        if (denial) return this.message(denial);
        this.draft = {...request, basedOn: this.revision};
        this.message(row.title + ' proposed for ' + time(request.start) + ' · not filed.');
    }

    validate(row, request) {
        if (!row || row.pinned) return 'That booking is pinned.';
        if (request.crew !== 'heron') return 'Only Heron is qualified for the weir.';
        if (request.start < opens || request.start + row.duration > closes) return 'The visit would miss the access window.';
        if (this.rows.some(other => other.id !== row.id && other.crew === request.crew &&
            request.start < other.start + other.duration && request.start + row.duration > other.start)) {
            return 'That crew is already booked.';
        }
        if (row.crew === request.crew && row.start === request.start) return 'That slot is already filed.';
        return '';
    }

    onSlotChange({value}) {
        if (value === null) {
            this.draft = null;
            return this.message('Draft cleared.');
        }
        this.stage({id: 'weir', crew: 'heron', start: value});
    }

    fileMove() {
        const draft = this.draft;
        if (!draft) return this.message('Propose a move first.');
        if (draft.basedOn !== this.revision) {
            this.draft = null;
            return this.message('Stale proposal from R' + draft.basedOn + '. Choose a new time for R' + this.revision + '.');
        }
        const denial = this.validate(this.rows.find(row => row.id === draft.id), draft);
        if (denial) return this.message(denial);
        this.rows = this.rows.map(row => row.id === draft.id ? {...row, crew: draft.crew, start: draft.start} : row);
        this.revision++;
        this.draft = null;
        this.renderCommitted();
        this.message('Move filed at R' + this.revision + '.');
    }

    advanceRevision() {
        this.revision++;
        this.renderCommitted();
        this.message('The watch advanced. Any earlier draft is now stale.');
    }
}

export default Neo.setupClass(MainView);
```

The picker asks `validate` about each five-minute start. South Weir takes 25 minutes and the access window closes at 09:25, so 09:00 fits exactly. Choosing a time sends a numeric minute through `userChange`. A drag calls the same `stage` method. When the draft updates the picker, that programmatic change leaves the original revision intact.

Save the first block as `apps/tidewatch/view/DispatchView.mjs` with the workspace import prefix above. Remove the preview-only `height: 380` config so the view can fill the workspace. For example, the Scheduler import becomes:

```js
import Scheduler from '../../../node_modules/neo.mjs/src/scheduler/Container.mjs';
```

Replace `apps/tidewatch/view/Viewport.mjs` with this shell. Leave `app.mjs` as generated:

```javascript
import BaseViewport from '../../../node_modules/neo.mjs/src/container/Viewport.mjs';
import DispatchView from './DispatchView.mjs';

class Viewport extends BaseViewport {
    static config = {
        className: 'Tidewatch.view.Viewport',
        layout: {ntype: 'fit'},
        items: [{module: DispatchView}]
    };
}

export default Neo.setupClass(Viewport);
```

Reload and try the same file and stale-rejection sequence outside the Portal.

The sample keeps the ledger in the view to fit one block; both run in the App Worker. The Scheduler's store displays the filed rows, not the pending draft. In a larger app, move the ledger to an app-owned store or service so destroying the pane cannot erase a filed booking. Keep short-lived form values and pending proposals with their owning pane; send the expected revision along with every commit command.

## 2. Give the draft a pane that can move

Try this smaller [Dock Layout](./DockLayoutsFirstLayout.md). Type an unsaved line, then select **Watch log** and back to **Handoff draft**. The field still has the same value. On desktop you can also drag a tab toward the other dock zone inside the preview.

```javascript live-preview
import Component from '../component/Base.mjs';
import TextField from '../form/field/Text.mjs';
import Workspace from '../dashboard/dock/Workspace.mjs';

class MainView extends Workspace {
    static config = {
        className: 'Learn.tidewatch.DockDraft.MainView',
        height: 230,
        panes: {
            draft: {module: TextField, labelText: 'Private draft', labelPosition: 'top',
                header: {text: 'Handoff draft'}, closable: false},
            log: {module: Component, header: {text: 'Watch log'}, closable: false,
                text: 'Only accepted decisions belong in this log.'},
            ledger: {module: Component, header: {text: 'Committed watch'}, closable: false,
                text: 'R0 · South Weir · 08:30 UTC'}
        },
        zones: {
            center: {
                orientation: 'horizontal', sizes: [0.64, 0.36], children: [
                    {items: ['draft', 'log']},
                    {items: ['ledger']}
                ]
            }
        }
    }
}

export default Neo.setupClass(MainView);
```

Save the second block as `apps/tidewatch/view/DispatchDock.mjs` with the same workspace import prefix. Remove the preview-only `height: 230` config so the Dock can fill the viewport. Add `minWidth: '0px'` to `DispatchDock`'s `static config` so the Dock can shrink below the Scheduler's preferred width on a phone. Add this local import, which needs no rewrite:

```js
import DispatchView from './DispatchView.mjs';
```

Replace the `draft` entry in `panes` with:

```js
draft: {
    module: DispatchView,
    header: {text: 'Dispatch'},
    closable: false
},
```

Remove the unused `TextField` import and the `ledger` pane. To make the workspace fit on a phone, use a single tab stack: replace `zones` with `zones: {center: {items: ['draft', 'log']}}`. In `Viewport.mjs`, replace `DispatchView` with `DispatchDock` in the import (including the filename) and in `items`.

Reload. Choose **08:35** in **Dispatch**, switch to **Watch log** and back, and check that the draft still says **08:35** while the filed time is **08:30**. File it once, then try the stale proposal from step 3 above.

For a phone-first app, start with one stack of panes and the actions the operator needs for the selected visit. See [Neo Layouts](../guides/uibuildingblocks/Layouts.md) for sizing and [Responsive App Shells](../guides/uibuildingblocks/ResponsiveAppShells.md) for reflow. Resizing the browser keeps the same session. Cross-device updates require a shared backend.

## 3. Add a workspace-owned theme

From the workspace root:

```sh
npm run create-theme -- --name theme-tidewatch --base theme-neo --noquestions
npm run build-themes -- -n -e dev -t all
```

Set the app's `themes` array in `apps/tidewatch/neo-config.json` to `["neo-theme-tidewatch-light", "neo-theme-tidewatch-dark"]`. The first entry is the fallback. On a dark system, Neo starts with its configured dark partner. An explicit theme in the URL takes precedence. In `resources/css/theme-tidewatch/Global.css`, try changing `--neo-palette-accent-500` to `oklch(0.61 0.12 190)`, rerun the theme build, and reload. Keep layout rules separate from palette values. The [Styling and Theming guide](../guides/uibuildingblocks/StylingAndTheming.md) covers workspace styles.

## What changes in the full app?

- **One ledger, many views.** Give the Scheduler, Board and timeline the same stable visit ID. When a forecast moves the access cutoff, highlight the conflict; do not silently move a filed booking. A repair is a separate command.
- **Move the pane, not a second ledger.** These examples stay in one window. For real popup transfer, follow [A Pane's Life Across Windows](../guides/uibuildingblocks/DockLayoutsWindows.md). Keep the Scheduler and its draft together, boot an empty destination viewport that receives the pane, and load its styles in the destination window. Stage a move, tear out the pane, and file once. Closing the second window should return the pane, not file the draft.
- **Check the built app too.** Run `npm run build-all -- -e prod`, then serve the entire `dist/production` directory as your static root. Reopen `/apps/tidewatch/` from that server and repeat the proposal, tab switch and separate commit. Serving only the app folder omits the worker bundles.
