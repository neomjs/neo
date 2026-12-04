/**
 * @module Neo.grid.SearchToolbarMessages
 * @summary English catalog and translator manifest for the grid search toolbar. The keys are stable message IDs.
 * Entries with named placeholders list their parameters.
 */
export default {
    'neo.grid.searchToolbar.case.label': {
        context: 'Short visible glyph or abbreviation on the case-sensitive search toggle button (overridable for non-Latin scripts)',
        default: 'Aa'
    },
    'neo.grid.searchToolbar.case.tooltip': {
        context: 'Tooltip and accessible name for the case-sensitive search toggle button',
        default: 'Match case'
    },
    'neo.grid.searchToolbar.chip.label': {
        context: 'Visible text on an active column filter chip in the toolbar summary',
        default: '{column}: {value}',
        params : ['column', 'value']
    },
    'neo.grid.searchToolbar.chip.remove': {
        context: 'Accessible name for a filter chip button that removes the column filter when activated',
        default: 'Remove {column} filter',
        params : ['column']
    },
    'neo.grid.searchToolbar.clear': {
        context: 'Button label that clears all grid-owned search and column header filters',
        default: 'Clear filters'
    },
    'neo.grid.searchToolbar.query.label': {
        context: 'Field label and accessible input name for the grid record search field',
        default: 'Search records'
    },
    'neo.grid.searchToolbar.query.placeholder': {
        context: 'Placeholder text inside the grid record search input',
        default: 'Search records'
    },
    'neo.grid.searchToolbar.refusal.remoteProjection': {
        context: 'Refusal notice shown when client-side search is attempted on a remotely projected Store',
        default: 'Search needs all records loaded locally'
    },
    'neo.grid.searchToolbar.refusal.treePopulation': {
        context: 'Refusal notice shown when search is unavailable for tree-structured Store data',
        default: 'Search is unavailable for tree data'
    },
    'neo.grid.searchToolbar.refusal.unavailable': {
        context: 'Generic fallback refusal notice when search cannot run on the current Store records',
        default: 'Search is unavailable for these records'
    },
    'neo.grid.searchToolbar.refusal.unknownField': {
        context: 'Refusal notice shown when a selected search field no longer exists on the Store model',
        default: 'The selected search field is no longer available'
    },
    'neo.grid.searchToolbar.refusal.unsupportedField': {
        context: 'Refusal notice shown when a selected column field cannot be searched without a text converter',
        default: 'The selected column cannot be searched'
    },
    'neo.grid.searchToolbar.restriction': {
        context: 'Notice indicating an application-owned callback filter that cannot be cleared by the toolbar',
        default: 'Application restriction'
    },
    'neo.grid.searchToolbar.restrictionField': {
        context: 'Notice indicating an application-owned property filter on a specific column or field',
        default: 'Application restriction: {column}',
        params : ['column']
    },
    'neo.grid.searchToolbar.scope.all': {
        context: 'Scope option expanding search across every searchable Store model field',
        default: 'All record fields'
    },
    'neo.grid.searchToolbar.scope.allHint': {
        context: 'Disabled explanatory helper item in the scope menu beneath All record fields',
        default: 'All record fields includes values outside this grid'
    },
    'neo.grid.searchToolbar.scope.columns': {
        context: 'Scope option limiting search to the grid\'s declared columns, regardless of viewport visibility',
        default: 'Grid columns'
    },
    'neo.grid.searchToolbar.scope.fieldSeparator': {
        context: 'List separator placed between active field labels in the scope menu searching summary',
        default: ', '
    },
    'neo.grid.searchToolbar.scope.none': {
        context: 'Scope button caption when no model fields are searchable',
        default: 'No search fields'
    },
    'neo.grid.searchToolbar.scope.notSearchable': {
        context: 'Disabled scope menu item for a column whose field cannot be searched',
        default: '{column} (not searchable)',
        params : ['column']
    },
    'neo.grid.searchToolbar.scope.recordField': {
        context: 'Fallback caption for a searchable Store model field that has no matching grid column',
        default: 'Record field: {field}',
        params : ['field']
    },
    'neo.grid.searchToolbar.scope.searching': {
        context: 'Disabled footer row in the scope menu summarizing the currently searched fields',
        default: 'Searching: {fields}',
        params : ['fields']
    },
    'neo.grid.searchToolbar.scope.searchingNone': {
        context: 'Placeholder substituted into {fields} in the scope menu footer when no fields are active',
        default: 'none'
    },
    'neo.grid.searchToolbar.scope.selected': {
        context: 'Scope button caption when multiple custom fields are active',
        default: 'Selected fields ({count})',
        params : ['count']
    },
    'neo.grid.searchToolbar.scope.unnamedColumn': {
        context: 'Fallback caption for a grid column with an empty header text',
        default: 'Unnamed column'
    },
    'neo.grid.searchToolbar.status.disabled': {
        context: 'Status notice shown when the application disables the grid-search filter',
        default: 'Search is disabled by the application'
    },
    'neo.grid.searchToolbar.status.enterTerm': {
        context: 'Status notice shown when the search input contains only whitespace',
        default: 'Enter a search term'
    },
    'neo.grid.searchToolbar.status.noSearchableField': {
        context: 'Status notice shown when the active search scope has zero searchable fields',
        default: 'No field is searchable'
    }
};
