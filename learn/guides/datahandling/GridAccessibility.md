---
seoTitle: "Grid Accessibility in Neo.mjs: WAI-ARIA Roles and Keyboard Support"
seoDescription: "What Neo.grid.Container ships for accessibility: grid and treegrid roles, ARIA counts, keyboard selection, header menus, cell editing, and known limits."
---
# Grid Accessibility

This guide states what `Neo.grid.Container` ships today for WAI-ARIA and keyboard access, and where the
boundary sits. Every role, attribute, shortcut and spec path named here was checked against the current
source in `src/grid/` and `src/selection/grid/`. Where a behaviour does not exist in that source, this guide
says so instead of promising it.

For building a grid in the first place, see [Grids](./Grids.md). Locked columns are covered there under
Locked Columns and Responsive Locking. For virtual rendering, see
[Dynamic Grids and Virtualization](./DynamicGrids.md).

## Roles and Structural Tree

The outer container carries no role. An inner wrapper owns the grid role and wraps the header and the view,
so optional chrome such as the search toolbar stays outside the ARIA grid. The role is `grid` for a flat
store and `treegrid` when the grid is a tree grid, which it infers from a `Neo.data.TreeStore`. Both live in
`src/grid/Container.mjs`.

| Part | Role | Source |
|---|---|---|
| Inner wrapper | `grid` or `treegrid` | `src/grid/Container.mjs` |
| Each body region | `rowgroup` | `src/grid/Body.mjs` |
| Header toolbar and grouped header row | `row` | `src/grid/header/Toolbar.mjs`, `src/grid/header/GroupRow.mjs` |
| Header button | `columnheader` | `src/grid/header/Button.mjs` |
| Body row | `row` | `src/grid/Row.mjs` |
| Cell | `gridcell` | `src/grid/Row.mjs` |

### Counts and indexes under virtualization

Only a window of rows is in the DOM, so the grid states the full size and each rendered position:

- The wrapper carries `aria-rowcount` and `aria-colcount`. The row count is the record count plus the
  header rows, and it follows the header row count when grouped headers appear or disappear.
- Header rows and body rows carry `aria-rowindex`. Body rows start right after the header rows, so the
  first record row is never row 1 when a header exists.
- Headers and cells carry `aria-colindex`, numbered across the whole grid. A cell in a locked end region
  continues the count from the centre region instead of restarting at 1. Grouped header cells also carry
  `aria-colspan` for the columns they cover.

### Locked regions stay one grid

Locked start, centre and end regions render as separate bodies, but they present as one grid. The lead
region row carries the row role and points at the sibling region rows with `aria-owns`. The sibling rows
leave the accessibility tree with `role="none"`, so a screen reader meets each record once. The header does
the same: one header row owns the other region toolbars. A grid with a single region keeps plain rows with
no ownership attributes. This behaviour is covered by `test/playwright/unit/grid/AriaRegions.spec.mjs`.

Hidden measurement rows that the view uses to size content carry `aria-hidden="true"` and never reach the
accessibility tree.

## Keyboard Interaction Matrix

Keyboard selection is owned by the selection model on the view. The models register their keys on the view,
which is the single key registry for the grid.

| Model | Keys | Behaviour |
|---|---|---|
| `Neo.selection.grid.RowModel` | Up, Down | Move the selected row by one record, wrapping at both ends |
| `Neo.selection.grid.RowModel` | Home, End, with or without Ctrl | Select the first or the last row |
| `Neo.selection.grid.RowModel` | PageUp, PageDown | Move the selected row by one screen of rows, stopping at both ends |
| `Neo.selection.grid.RowModel` in a tree grid | Left, Right | Collapse or expand the selected parent row. Nothing happens on a leaf, with no selection, or with more than one selected row |
| `Neo.selection.grid.CellModel` | Up, Down, Left, Right | Move the selected cell by one record or one column |
| `Neo.selection.grid.CellModel` | Home, End | Select the first or the last cell of the row |
| `Neo.selection.grid.CellModel` | Ctrl+Home, Ctrl+End | Select the first cell of the first row, or the last cell of the last row |
| `Neo.selection.grid.CellModel` | PageUp, PageDown | Move the selected cell by one screen of rows in its column, stopping at both ends |
| `Neo.selection.grid.CellRowModel` | Same as `CellModel` | Cell movement from `CellModel`, with the row following the cell |
| `Neo.selection.grid.CellColumnModel` | Same as `CellModel` | Cell movement from `CellModel`, with the column following the cell |
| `Neo.selection.grid.CellColumnRowModel` | Same as `CellModel` | Cell movement from `CellModel`, with row and column following the cell |
| `Neo.selection.grid.ColumnModel` | Left, Right | Move the selected column by one |

Navigation pauses while an editor owns the keyboard. Inputs keep their own keys, and an open edit must
commit or return to its invalid editor before selection can move. That gate lives in
`src/selection/grid/BaseModel.mjs`.

Browsers scroll with Home, End, PageUp and PageDown themselves. A model that handles them names them in its
`workerKeys` config, and the view passes the names to the main thread, which then keeps the browser from
scrolling as well. `ColumnModel` names none, so there and in a grid without a selection model these keys scroll
the grid and select nothing.

The grid selection models do not register Space. If your application needs that key, it must add it itself.

### Header menus

Two different menus live in the header, and they report different attributes.

The grid level Columns button opens the command menu. That control reports `aria-expanded` and
`aria-haspopup="menu"`, and the menu carries an `aria-label` from the column text or the Columns label.
The wiring lives in `src/grid/header/Menu.mjs`.

The per column value menu is separate. Its trigger reports `aria-haspopup="dialog"`, and it opens a
`role="dialog"` surface labelled Filter plus the column text. That wiring lives in
`src/grid/header/plugin/Menu.mjs`.

When the header command menu is enabled for a column, the header also advertises `Shift+F10` and the
context menu key through `aria-keyshortcuts` in `src/grid/header/Button.mjs`. Escape dismisses the menu
and returns focus to the header, as described in [Grids](./Grids.md).
`test/playwright/unit/grid/HeaderMenu.spec.mjs` covers the menu composition and focus identity.

### Search toolbar

The search toolbar sits outside the ARIA grid. Its scope control is a listbox popup with
`aria-haspopup="listbox"`, options carry the `option` role, and the query field receives an `aria-label`.
The scope menu is labelled by its button through `aria-labelledby`. See `src/grid/SearchToolbar.mjs` and
`test/playwright/unit/grid/SearchToolbar.spec.mjs`.

### Cell editing

With the cell editing plugin on, keys route through the view:

| Key | Behaviour |
|---|---|
| Enter or F2 on the grid | Edit the selected cell, or the selected row record when no cell is selected |
| Enter in the editor | Commit the edit |
| Escape | Cancel the edit. A cell selecting model keeps the edited cell selected, while the default row model keeps the row selected |
| Tab or Shift+Tab in the editor | Commit and edit the next or previous editable cell |

While a grid edits, cells of columns that cannot be edited carry `aria-readonly="true"` and editable cells
carry nothing. A column turned non editable at runtime becomes read only in every rendered row, and a
disabled or destroyed plugin leaves no cell read only. See `src/grid/plugin/CellEditing.mjs` and
`src/grid/Row.mjs`.

## Focus Management and Row Pooling

The view is the single logical focus anchor for the whole grid. Its outer element is programmatically
focusable with `tabIndex: '-1'`, so it is not reachable by Tab. A row activation in any body focuses the
view, not that physical body, so locked regions share one focus state instead of competing focus rings.
By default the view paints no focus ring for keyboard focus either, and it also suppresses the user agent
ring. The selection is the visible indicator. An application that wants a keyboard frame can opt in by
setting `--neo-grid-view-outline-focus`. That choice matters for WCAG 2.4.7, so check that the selection
stays clearly visible in your theme or set the frame. See `resources/css/src/grid/View.css`.

Selection identity is held by record and column, not by DOM node. Rows come from a pool and are recycled
while scrolling, and the selection model reapplies the selected class and `aria-selected` to whichever
pooled row now shows the record. A cleared pool row does not keep reporting itself as selected. The focus
behaviour is covered by `test/playwright/e2e/grid/GridViewFocus.spec.mjs`, keyboard scrolling by
`test/playwright/e2e/grid/KeyboardNavigationScroll.spec.mjs`, and pooled selection by
`test/playwright/unit/grid/ClearedPoolRowSelection.spec.mjs`.

One honest consequence: because the view is not Tab reachable, keyboard entry into the grid depends on
your application. A user who tabs through the page reaches header buttons and toolbar controls, which are
real buttons and fields, but arrow key selection starts once focus is inside the grid. Plan that entry
point when you place a grid in a page.

## State and Visual Accessibility

- Sorting: the sorted header carries `aria-sort` with `ascending` or `descending`, on the `columnheader`
  only. The attribute is removed when the sort clears. A filtered header carries
  `aria-description="Filtered"`. See `src/grid/header/Button.mjs`.
- Selection: selected rows and cells carry `aria-selected="true"`. When the selection model allows more
  than one selected item, the grid root states `aria-multiselectable`, and swapping the model at runtime
  writes or withdraws it. See `src/selection/grid/BaseModel.mjs` and
  `test/playwright/unit/grid/AriaMultiselectable.spec.mjs`.
- Tree state: every row in a tree grid carries `aria-level`, `aria-posinset` and `aria-setsize`, leaf
  rows included. Only a parent row also carries `aria-expanded`. A leaf row drops `aria-expanded` alone.
  See `src/grid/Row.mjs` and `test/playwright/unit/grid/TreeRowAria.spec.mjs`.
- Announcements: nothing announces sort, filter, selection or count changes. Those changes are exposed
  through the attributes above only. One narrow exception exists inside the column value menu, which holds
  a `role="status"` region in `src/grid/header/plugin/Menu.mjs`. It does not announce grid level changes.
  If your application must announce result counts or sort changes, it owns that live region.
- Motion: the global stylesheet answers `prefers-reduced-motion` by setting the shared duration tokens to
  zero, so token driven animation stops. The grid animation opt ins ignore that setting. `AnimateRows`
  writes its own inline duration in `src/grid/plugin/AnimateRows.mjs`, and `AnimatedChange` uses fixed
  0.4 second keyframes in `resources/css/src/grid/column/AnimatedChange.css`. Both are opt in, so an
  application that honours reduced motion must gate them itself.
- Contrast: colours come from theme tokens, as covered in
  [Design Tokens and CSS Variables](../uibuildingblocks/DesignTokensAndVariables.md). The grid source
  defines no forced colors rules of its own, so a custom theme must be checked for contrast by the
  application that ships it.

## Application Responsibilities

- Accessible name: `Neo.grid.Container` defines no accessible name config of its own in the current source.
  A surrounding heading cannot name the `role="grid"` node. The handle for that node is `getAriaRoot()` in
  `src/grid/Container.mjs`, so naming the grid for assistive technology is application work through that
  root. Verify the result with a screen reader.
- Custom cell components: a component column renders your component inside the cell. Its focus order,
  labels and keyboard behaviour are yours. One boundary is easy to miss. Arrow keys pressed inside your
  component still reach the view key registry, because only descendants of the grid editor are exempt in
  `src/selection/grid/BaseModel.mjs`. Home, End and the page keys do as well, except from an input, select or
  textarea. If your controls need these keys, stop those events or expect selection to move.
- Keyboard entry: decide how a keyboard user reaches arrow key selection, since the view itself is not Tab
  reachable.
- Extra keys: Space selection is not registered by the grid models. Add it in the application if your users
  expect it.
- Announcements: provide a live region if sort, filter or result changes must be announced.
- Theme contrast: check your theme tokens against WCAG contrast ratios, including selected and hover
  states.

## Known Boundaries

Automated specs verify the DOM contract: roles, attributes, indexes, ownership across locked regions,
selection state and focus placement. They do not verify how any screen reader speaks the grid. No spec in
this repository runs NVDA, JAWS or VoiceOver, and this guide makes no claim about their output. Before
stating WCAG or WAI-ARIA conformance for a product built on this grid, run a manual pass with the assistive
technology your users use, on your own data, columns and theme.

The grid uses neither `aria-activedescendant` nor a roving tabindex. DOM focus stays on the view, whose
outer element is programmatically focusable in `src/grid/View.mjs`, and selection is exposed through
`aria-selected` on rows and cells instead of through focus moving from cell to cell.

The attributes also describe the rendered window plus counts and indexes for the full dataset. Rows outside
the window are not in the DOM, so browse mode reading of the whole dataset depends on scrolling behaviour
in the browser and screen reader pair, which automated checks cannot settle.

## Verification Matrix

| Guarantee | Source | Spec |
|---|---|---|
| One ARIA grid across locked regions, grid wide column numbering, row ownership | `src/grid/Container.mjs`, `src/grid/View.mjs`, `src/grid/Row.mjs` | `test/playwright/unit/grid/AriaRegions.spec.mjs` |
| `aria-multiselectable` follows the selection model, including on a treegrid root | `src/selection/grid/BaseModel.mjs` | `test/playwright/unit/grid/AriaMultiselectable.spec.mjs` |
| Tree rows expose level and sibling position, parents alone expose `aria-expanded` | `src/grid/Row.mjs` | `test/playwright/unit/grid/TreeRowAria.spec.mjs` pins `aria-expanded`. `test/playwright/e2e/grid/TreeBigData.spec.mjs` pins `aria-level`. No spec pins sibling position yet |
| Header menu composition keeps native focus identity | `src/grid/header/Button.mjs`, `src/grid/header/Menu.mjs` | `test/playwright/unit/grid/HeaderMenu.spec.mjs` |
| Search toolbar scope, labels and inactive query explanation | `src/grid/SearchToolbar.mjs` | `test/playwright/unit/grid/SearchToolbar.spec.mjs` |
| View owned focus across bodies, pointer modality ring behaviour | `src/grid/View.mjs`, `src/grid/Body.mjs` | `test/playwright/e2e/grid/GridViewFocus.spec.mjs` |
| Arrow navigation scrolls the selected cell into sight | `src/selection/grid/CellModel.mjs` | `test/playwright/e2e/grid/KeyboardNavigationScroll.spec.mjs` |
| Home, End and the page keys reach their row or cell and keep it in sight | `src/selection/grid/RowModel.mjs`, `src/selection/grid/CellModel.mjs` | `test/playwright/e2e/grid/KeyboardJumps.spec.mjs` |
| Pooled rows do not keep stale selection state | `src/selection/grid/BaseModel.mjs` | `test/playwright/unit/grid/ClearedPoolRowSelection.spec.mjs` |
| Sort state on the columnheader | `src/grid/header/Button.mjs` | `test/playwright/unit/grid/HeaderButtonSortable.spec.mjs` |
