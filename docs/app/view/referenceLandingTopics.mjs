/**
 * @module Docs.view.referenceLandingTopics
 * @summary Shared topic-card definitions for the API reference landing page and search ranking.
 */

/**
 * @summary Topic cards displayed on the API reference landing page, ordered as presented to the reader.
 * @type {ReadonlyArray<ReadonlyArray<String>>}
 */
export const referenceLandingTopics = Object.freeze([
    Object.freeze(['Neo.button.Base',    'Buttons',       'circle-dot',        'Use icons, menus and click handlers.']),
    Object.freeze(['Neo.grid.Container', 'Data grids',    'table-cells',       'Build tables with columns, sorting and editing.']),
    Object.freeze(['Neo.data.Store',     'Stores',        'database',          'Load, filter and update records.']),
    Object.freeze(['Neo.component.Base', 'Components',    'cube',              'Create a view and handle its lifecycle.']),
    Object.freeze(['Neo.container.Base', 'Containers',    'layer-group',       'Arrange children and manage their layout.']),
    Object.freeze(['Neo.state.Provider', 'State',         'diagram-project',   'Bind views to shared data and formulas.']),
    Object.freeze(['Neo.core.Base',      'Class system',  'code',              'Define configs, hooks and inheritance.']),
    Object.freeze(['Neo.button.Split',   'Split buttons', 'square-caret-down', 'Pair a primary action with a menu.']),
    Object.freeze(['Neo.grid.View',      'Grid views',    'grip',              'Render and navigate rows and cells.'])
]);
