# Events on every class page

Chromium, 1440×900, the development server, 22 December 2026. Each of the 188 class pages with an example was opened by a link, one after the other in one window. After the example had loaded: the list was read, then the middle of the stage and the first button or field inside it were clicked, an "a" was typed, and the list was read again.

| Pages | Number |
|---|---|
| with an example | 188 |
| where it runs | 160 |
| with a list of events | 152 |
| where the class is not a component, so there is no list | 8 |
| that scroll sideways | 0 |

- No list: `Neo.core.Config`, `Neo.gantt.Cascade`, `Neo.layout.Card`, `Neo.layout.Cube`, `Neo.layout.Form`, `Neo.list.plugin.PullToRefresh`, `Neo.list.plugin.SwipeActions`, `Neo.state.Provider`
- The example does not run there, as before: `Neo.component.GalleryBook`, `Neo.component.mwc.Button`, `Neo.component.mwc.TextField`, `Neo.component.wrapper.CesiumJS`, `Neo.component.wrapper.GoogleMaps`, `Neo.component.wrapper.OpenStreetMaps`, `Neo.dashboard.dock.Workspace`, `Neo.dashboard.dock.interaction.DockSplitter`, `Neo.dashboard.dock.interaction.DropIndicators`, `Neo.dashboard.dock.interaction.Preview`, `Neo.dashboard.dock.interaction.Rail`, `Neo.dashboard.dock.interaction.RevealOverlay`, `Neo.dashboard.dock.interaction.TabContainer`, `Neo.dashboard.dock.interaction.TabEnterButton`, `Neo.data.Pipeline`, `Neo.desktop.AppWindow`, `Neo.desktop.Container`, `Neo.desktop.Launcher`, `Neo.desktop.PopupViewport`, `Neo.desktop.TaskList`, `Neo.desktop.Taskbar`, `Neo.plugin.Popover`, `Neo.remotes.Api`, `Neo.toolbar.Breadcrumb`, `Neo.toolbar.Navigation`, `Neo.toolbar.Paging`, `Neo.worker.Canvas`, `Neo.worker.Task`

Events while the examples start, summed over all pages:

| Event | Lines |
|---|---|
| `vnodeInitialized` | 185 |
| `mounted` | 184 |
| `ready` | 112 |
| `createItems` | 14 |
| `insert` | 5 |
| `resize` | 2 |
| `cardLoaded` | 1 |
| `itemsMounted` | 1 |
| `select` | 1 |

Events without an entry in the reference, at the start and after use: **none**. The first walk, before this change described them, found six: `sort` of the header buttons of the grid and of the table, `select` of the table body, `overflowProjectionStart` and `overflowProjectionIdle` of the tab header, and `focusEnter` and `focusChange` of a functional button.
