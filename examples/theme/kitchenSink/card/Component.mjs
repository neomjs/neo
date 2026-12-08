import Button      from '../../../../src/button/Base.mjs';
import Chip        from '../../../../src/component/Chip.mjs';
import EmptyState  from '../../../../src/component/EmptyState.mjs';
import Markdown    from '../../../../src/component/Markdown.mjs';
import Sparkline   from '../../../../src/component/Sparkline.mjs';
import Splitter    from '../../../../src/component/Splitter.mjs';
import StatusBadge from '../../../../src/component/StatusBadge.mjs';
import Container   from '../../../../src/container/Base.mjs';
import Card        from './Base.mjs';
import Row         from './Row.mjs';

/**
 * @summary Builds a Kitchen Sink display-category card blueprint.
 * @param {String}      title
 * @param {String}      purpose
 * @param {String}      docsClass
 * @param {String|null} workbenchUrl
 * @param {Object[]}    items
 * @returns {Object}
 */
function makeCard(title, purpose, docsClass, workbenchUrl, items) {
    return {
        module  : Card,
        category: 'Display',
        docsClass,
        items   : {heading: {text: title}, purpose: {text: purpose}, body: {items}},
        span    : '1x1',
        workbenchUrl
    }
}

export const ChipCard = makeCard('Chip', 'Labels content with compact, removable or disabled chips.', 'Neo.component.Chip', '../../component/chip/index.html', [{module: Row, items: [
    {module: Chip, iconCls: 'fa fa-tag', text: 'Design'}, {module: Chip, closable: false, text: 'Fixed'}, {module: Chip, disabled: true, text: 'Disabled'}
]}]);
export const StatusBadgeCard = makeCard('StatusBadge', 'Communicates five semantic states with a compact glyph and label.', 'Neo.component.StatusBadge', '../../component/statusBadge/index.html', [{module: Row, items: [
    {module: StatusBadge, state: 'info'}, {module: StatusBadge, state: 'success'}, {module: StatusBadge, state: 'alert'}, {module: StatusBadge, state: 'error'}, {module: StatusBadge, state: 'neutral'}
]}]);
export const EmptyStateCard = makeCard('EmptyState', 'Explains an empty result and gives a search hint.', 'Neo.component.EmptyState', null, [{module: EmptyState, description: 'Try another word in the filter.', iconCls: 'fa fa-magnifying-glass', text: 'No matches'}]);
export const MarkdownCard = makeCard('Markdown', 'Renders formatted text from a Markdown value.', 'Neo.component.Markdown', '../../component/markdown/index.html', [{module: Markdown, value: '### Release notes\n\nA **clear** update with *details*.'}]);
export const SparklineCard = makeCard('Sparkline', 'Shows a compact trend line for recent values.', 'Neo.component.Sparkline', '../../component/sparkline/index.html', [{module: Sparkline, height: 70, usePulse: false, values: [4, 8, 6, 12, 9, 15, 11, 18]}]);
export const SplitterCard = makeCard('Splitter', 'Resizes two neighboring panels with a draggable divider.', 'Neo.component.Splitter', '../../component/splitter/index.html', [{module: Container, layout: {ntype: 'hbox', align: 'stretch'}, height: 110, items: [
    {module: Container, flex: 1, cls: ['neo-kitchen-sink-split-pane'], items: [{tag: 'span', text: 'Details'}]},
    {module: Splitter, direction: 'vertical', resizeTarget: 'next'},
    {module: Container, flex: 1, cls: ['neo-kitchen-sink-split-pane'], items: [{tag: 'span', text: 'Preview'}]}
]}]);
export const ToastCard = makeCard('Toast', 'Triggers example info, success, warning and error notifications.', 'Neo.component.Toast', '../../component/toast/index.html', [{module: Row, items: [
    {module: Button, handler: 'onShowInfoToast', text: 'Info'},
    {module: Button, handler: 'onShowSuccessToast', text: 'Success'},
    {module: Button, handler: 'onShowWarningToast', text: 'Warning'},
    {module: Button, handler: 'onShowErrorToast', text: 'Error'}
]}]);
