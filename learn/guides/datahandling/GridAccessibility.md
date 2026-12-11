---
seoTitle: "Grid Accessibility in Neo.mjs: WAI-ARIA Roles and Keyboard Support"
seoDescription: "What Neo.grid.Container ships for accessibility: grid and treegrid roles, ARIA counts and indexes, keyboard selection, header menus, cell editing, and the limits an application must still cover."
---
# Grid Accessibility

This guide states what `Neo.grid.Container` ships today for WAI-ARIA and keyboard access, and where the
boundary sits. Every role, attribute, shortcut and spec path named here was checked against the current
source in `src/grid/` and `src/selection/grid/`. Where a behaviour does not exist in that source, this guide
says so instead of promising it.

For building a grid in the first place, see [Grids](./Grids.md). For locked columns and virtual rendering,
see [Dynamic Grids and Virtualization](./DynamicGrids.md).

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
| `Neo.selection.grid.RowModel` in a tree grid | Left, Right | Collapse or expand the selected parent row. Nothing happens on a leaf, with no selection, or with more than one selected row |
| `Neo.selection.grid.CellModel` | Up, Down, Left, Right | Move the selected cell by one record or one column |
| `Neo.selection.grid.CellRowModel` | Arrow keys | Cell movement from `CellModel`, with the row following the cell |
| `Neo.selection.grid.CellColumnModel` | Arrow keys | Cell movement from `CellModel`, with the column following the cell |
| `Neo.selection.grid.CellColumnRowModel` | Arrow keys | Cell movement from `CellModel`, with row and column following the cell |
| `Neo.selection.grid.ColumnModel` | Left, Right | Move the selected column by one |

Arrow navigation pauses while an editor owns the keyboard. Inputs keep their own arrow keys, and an open
edit must commit or return to its invalid editor before selection can move. That gate lives in
`src/selection/grid/BaseModel.mjs`.

The grid selection models do not register Home, End, PageUp, PageDown or Space. If your application needs
those keys, it must add them itself.

### Header menus

When the header command menu is enabled for a column, the header advertises `Shift+F10` and the context
menu key through `aria-keyshortcuts`, and the control reports `aria-expanded` and `aria-haspopup="menu"`.
The menu itself carries an `aria-label` from the column text. Escape dismisses the menu and returns focus
to the header, as described in [Grids](./Grids.md). The wiring lives in `src/grid/header/Button.mjs` and
`src/grid/header/Menu.mjs`, and `test/playwright/unit/grid/HeaderMenu.spec.mjs` covers the menu composition
and focus identity.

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
| Escape | Cancel the edit and leave the edited cell selected |
| Tab or Shift+Tab in the editor | Commit and edit the next or previous editable cell |

While a grid edits, cells of columns that cannot be edited carry `aria-readonly="true"` and editable cells
carry nothing. A column turned non editable at runtime becomes read only in every rendered row, and a
disabled or destroyed plugin leaves no cell read only. See `src/grid/plugin/CellEditing.mjs` and
`src/grid/Row.mjs`.

## Focus Management and Row Pooling

The view is the single logical focus anchor for the whole grid. Its outer element is programmatically
focusable with `tabIndex: '-1'`, so it is not reachable by Tab. A row activation in any body focuses the
view, not that physical body, so locked regions share one focus state instead of competing focus rings.
Pointer activation suppresses the focus ring, because a click is not keyboard focus.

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
- Tree state: a parent row in a tree grid carries `aria-expanded`, plus `aria-level`, `aria-posinset` and
  `aria-setsize`. A leaf row carries none of these. See `src/grid/Row.mjs` and
  `test/playwright/unit/grid/TreeRowAria.spec.mjs`.
- Announcements: the grid ships no polite live region of its own. Sorting, filtering and selection changes
  are exposed through the attributes above, but nothing announces them. If your application must announce
  result counts or sort changes, it owns that live region.
- Motion: the global stylesheet answers `prefers-reduced-motion` by setting the shared duration tokens to
  zero, so token driven animation stops. Grid specific animation plugins are opt in and remain your choice
  to enable.
- Contrast: colours come from theme tokens, as covered in
  [Design Tokens and CSS Variables](../uibuildingblocks/DesignTokensAndVariables.md). The grid source
  defines no forced colors rules of its own, so a custom theme must be checked for contrast by the
  application that ships it.

## Application Responsibilities

- Accessible name: `Neo.grid.Container` defines no accessible name config of its own in the current source.
  Naming the grid for assistive technology, through a surrounding heading or labelling strategy your
  application controls, is application work. Verify the result with a screen reader.
- Custom cell components: a component column renders your component inside the cell. Its focus order,
  labels and keyboard behaviour are yours. The grid manages selection around it, not inside it.
- Keyboard entry: decide how a keyboard user reaches arrow key selection, since the view itself is not Tab
  reachable.
- Extra keys: Home, End, PageUp, PageDown and Space selection are not registered by the grid models. Add
  them in the application if your users expect them.
- Announcements: provide a live region if sort, filter or result changes must be announced.
- Theme contrast: check your theme tokens against WCAG contrast ratios, including selected and hover
  states.

## Known Boundaries

Automated specs verify the DOM contract: roles, attributes, indexes, ownership across locked regions,
selection state and focus placement. They do not verify how any screen reader speaks the grid. No spec in
this repository runs NVDA, JAWS or VoiceOver, and this guide makes no claim about their output. Before
stating WCAG or WAI-ARIA conformance for a product built on this grid, run a manual pass with the assistive
technology your users use, on your own data, columns and theme.

The attributes also describe the rendered window plus counts and indexes for the full dataset. Rows outside
the window are not in the DOM, so browse mode reading of the whole dataset depends on scrolling behaviour
in the browser and screen reader pair, which automated checks cannot settle.

## Verification Matrix

| Guarantee | Source | Spec |
|---|---|---|
| One ARIA grid across locked regions, grid wide column numbering, row ownership | `src/grid/Container.mjs`, `src/grid/View.mjs`, `src/grid/Row.mjs` | `test/playwright/unit/grid/AriaRegions.spec.mjs` |
| `aria-multiselectable` follows the selection model, including on a treegrid root | `src/selection/grid/BaseModel.mjs` | `test/playwright/unit/grid/AriaMultiselectable.spec.mjs` |
| Tree parent rows expose `aria-expanded`, leaves expose nothing | `src/grid/Row.mjs` | `test/playwright/unit/grid/TreeRowAria.spec.mjs` |
| Header menu composition keeps native focus identity | `src/grid/header/Button.mjs`, `src/grid/header/Menu.mjs` | `test/playwright/unit/grid/HeaderMenu.spec.mjs` |
| Search toolbar scope, labels and inactive query explanation | `src/grid/SearchToolbar.mjs` | `test/playwright/unit/grid/SearchToolbar.spec.mjs` |
| View owned focus across bodies, pointer modality ring behaviour | `src/grid/View.mjs`, `src/grid/Body.mjs` | `test/playwright/e2e/grid/GridViewFocus.spec.mjs` |
| Arrow navigation scrolls the selected cell into sight | `src/selection/grid/CellModel.mjs` | `test/playwright/e2e/grid/KeyboardNavigationScroll.spec.mjs` |
| Pooled rows do not keep stale selection state | `src/selection/grid/BaseModel.mjs` | `test/playwright/unit/grid/ClearedPoolRowSelection.spec.mjs` |
| Sort state on the columnheader | `src/grid/header/Button.mjs` | `test/playwright/unit/grid/HeaderButtonSortable.spec.mjs` |
