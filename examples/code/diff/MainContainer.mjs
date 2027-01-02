import Button                from '../../../src/button/Base.mjs';
import CodeDiff              from '../../../src/code/Diff.mjs';
import ConfigurationViewport from '../../ConfigurationViewport.mjs';
import Label                 from '../../../src/component/Label.mjs';
import NumberField           from '../../../src/form/field/Number.mjs';
import Radio                 from '../../../src/form/field/Radio.mjs';

const oldSource = [
    '/**',
    ' * Builds a greeting banner for a workspace session.',
    ' */',
    'export function formatGreeting(userName, role = \'guest\') {',
    '\tconst title = `Welcome back,',
    '\t\t${userName} (${role})`;',
    '\tconst stamp = new Date().toISOString(); // ISO-8601 UTC timestamp attached to every workspace greeting banner payload',
    '',
    '\treturn {',
    '\t\tmessage: title,',
    '\t\ttimestamp: stamp',
    '\t};',
    '}',
    '',
    '// Unchanged utility helpers kept collapsed between hunks',
    'export function clamp(value, min, max) {',
    '\treturn Math.min(Math.max(value, min), max);',
    '}',
    '',
    'export function isFiniteNumber(value) {',
    '\treturn typeof value === \'number\' && Number.isFinite(value);',
    '}',
    '',
    'export function padNumber(value, width = 2) {',
    '\treturn String(value).padStart(width, \'0\');',
    '}',
    '',
    'export function slugify(input) {',
    '\treturn String(input).trim().toLowerCase().replace(/\\s+/g, \'-\');',
    '}',
    '',
    'export function truncate(text, limit = 80) {',
    '\treturn text.length > limit ? `${text.slice(0, limit - 1)}…` : text;',
    '}',
    '',
    'export function unique(items) {',
    '\treturn [...new Set(items)];',
    '}',
    '',
    'export function summarizeDiff(lines) {',
    '\tlet added = 0;',
    '\tlet removed = 0;',
    '',
    '\tfor (const line of lines) {',
    '\t\tif (line.type === \'add\') added++;',
    '\t\tif (line.type === \'remove\') removed++;',
    '\t}',
    '',
    '\tconst summary = `Diff summary across all hunks: ${added} added lines, ${removed} removed lines, ${added + removed} total changed lines`;',
    '\treturn summary;',
    '}'
].join('\n') + '\r\nexport const VERSION = \'1.0.0\';\n';

const newSource = [
    '/**',
    ' * Builds a greeting banner for a workspace session.',
    ' */',
    'export function formatGreeting(displayName, role = \'maintainer\') {',
    '\tconst title = `Welcome back,',
    '\t\t${displayName} [${role}]`;',
    '\tconst createdAt = new Date().toISOString(); // ISO-8601 UTC timestamp attached to every workspace greeting banner payload',
    '',
    '\treturn {',
    '\t\tcreatedAt,',
    '\t\tmessage: title,',
    '\t\trole',
    '\t};',
    '}',
    '',
    '// Unchanged utility helpers kept collapsed between hunks',
    'export function clamp(value, min, max) {',
    '\treturn Math.min(Math.max(value, min), max);',
    '}',
    '',
    'export function isFiniteNumber(value) {',
    '\treturn typeof value === \'number\' && Number.isFinite(value);',
    '}',
    '',
    'export function padNumber(value, width = 2) {',
    '\treturn String(value).padStart(width, \'0\');',
    '}',
    '',
    'export function slugify(input) {',
    '\treturn String(input).trim().toLowerCase().replace(/\\s+/g, \'-\');',
    '}',
    '',
    'export function truncate(text, limit = 80) {',
    '\treturn text.length > limit ? `${text.slice(0, limit - 1)}…` : text;',
    '}',
    '',
    'export function unique(items) {',
    '\treturn [...new Set(items)];',
    '}',
    '',
    'export function summarizeDiff(lines) {',
    '\tlet added = 0;',
    '\tlet removed = 0;',
    '',
    '\tfor (const line of lines) {',
    '\t\tif (line.type === \'add\') added++;',
    '\t\telse if (line.type === \'remove\') removed++;',
    '\t}',
    '',
    '\tconst summary = `Diff summary across all hunks: ${added} insertions(+), ${removed} deletions(-), ${added + removed} changed lines total`;',
    '\treturn {added, removed, summary, total: added + removed};',
    '}'
].join('\n') + '\nexport const VERSION = \'1.0.0\';';

/**
 * @summary Interactive workbench for {@link Neo.code.Diff} demonstrating unified and split layouts,
 * syntax highlighting across multi-line strings, word-level diff ranges, collapsible context gaps,
 * tab preservation, CRLF/EOF markers, and hunk actions.
 *
 * @class Neo.examples.code.diff.MainContainer
 * @extends Neo.examples.ConfigurationViewport
 */
class MainContainer extends ConfigurationViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.code.diff.MainContainer'
         * @protected
         */
        className: 'Neo.examples.code.diff.MainContainer',
        /**
         * @member {Boolean} autoMount=true
         */
        autoMount: true,
        /**
         * @member {Number} configItemLabelWidth=110
         */
        configItemLabelWidth: 110,
        /**
         * @member {Number} configItemWidth=220
         */
        configItemWidth: 220,
        /**
         * @member {Number} configPanelMaxWidth=276
         */
        configPanelMaxWidth: 276,
        /**
         * @member {Number} configPanelMinWidth=260
         */
        configPanelMinWidth: 260,
        /**
         * @member {String} description='Compare two versions of a JavaScript module with virtualized rows, syntax tokens, word-level changes, collapsible context gaps, and hunk actions.'
         */
        description: 'Compare two versions of a JavaScript module with virtualized rows, syntax tokens, word-level changes, collapsible context gaps, and hunk actions.',
        /**
         * @member {Object} layout={ntype:'hbox',align:'stretch'}
         * @reactive
         */
        layout: {ntype: 'hbox', align: 'stretch'}
    }

    /**
     * Builds the inspector controls wired to the live diff component.
     * @returns {Object[]}
     */
    createConfigurationComponents() {
        let me = this;

        me.exampleComponent?.on('hunkAction', me.onHunkAction, me);

        return [{
            module        : Radio,
            checked       : me.exampleComponent.mode === 'split',
            hideValueLabel: false,
            labelText     : 'mode',
            listeners     : {change: me.onRadioChange.bind(me, 'mode', 'split')},
            name          : 'mode',
            valueLabel    : 'split'
        }, {
            module        : Radio,
            checked       : me.exampleComponent.mode === 'unified',
            hideValueLabel: false,
            labelText     : '',
            listeners     : {change: me.onRadioChange.bind(me, 'mode', 'unified')},
            name          : 'mode',
            valueLabel    : 'unified'
        }, {
            module   : NumberField,
            clearable: false,
            labelText: 'context',
            listeners: {change: me.onConfigChange.bind(me, 'context')},
            maxValue : 20,
            minValue : 0,
            stepSize : 1,
            style    : {marginTop: '10px'},
            value    : me.exampleComponent.context
        }, {
            module        : Radio,
            checked       : me.exampleComponent.language === 'javascript',
            hideValueLabel: false,
            labelText     : 'language',
            listeners     : {change: me.onRadioChange.bind(me, 'language', 'javascript')},
            name          : 'language',
            style         : {marginTop: '10px'},
            valueLabel    : 'javascript'
        }, {
            module        : Radio,
            checked       : !me.exampleComponent.language,
            hideValueLabel: false,
            labelText     : '',
            listeners     : {change: me.onRadioChange.bind(me, 'language', null)},
            name          : 'language',
            valueLabel    : 'plain'
        }, {
            module : Button,
            handler: me.onNextHunkClick.bind(me),
            style  : {marginTop: '14px'},
            text   : 'Next hunk (F7)'
        }, {
            module : Button,
            handler: me.onPreviousHunkClick.bind(me),
            style  : {marginTop: '8px'},
            text   : 'Previous hunk (Shift+F7)'
        }, {
            module   : Label,
            reference: 'hunk-action-status',
            style    : {marginTop: '14px'},
            text     : 'Click Accept or Reject on a hunk.'
        }]
    }

    /**
     * Returns the declarative {@link Neo.code.Diff} blueprint for the stage.
     * @returns {Object}
     */
    createExampleComponent() {
        return {
            module     : CodeDiff,
            context    : 3,
            height     : 480,
            hunkActions: [
                {action: 'accept', text: 'Accept'},
                {action: 'reject', text: 'Reject'}
            ],
            language: 'javascript',
            mode    : 'split',
            newText : newSource,
            oldText : oldSource,
            style   : {width: '100%'}
        }
    }

    /**
     * Requests the full-width workbench stage so split diffs display long lines without artificial compaction.
     * @returns {Boolean}
     */
    isWideComponent() {
        return true
    }

    /**
     * Reports hunk action button clicks in the configuration panel status label.
     * @param {Object} data Event payload `{action, component, hunk, hunkIndex}`
     */
    onHunkAction(data) {
        let label = this.getReference('hunk-action-status');

        if (label) {
            label.text = `Action "${data.action.text}" on hunk ${data.hunkIndex + 1} (${data.hunk.header})`
        }
    }

    /**
     * Jumps focus to the next change hunk in the diff view.
     */
    onNextHunkClick() {
        this.exampleComponent?.nextHunk()
    }

    /**
     * Jumps focus to the previous change hunk in the diff view.
     */
    onPreviousHunkClick() {
        this.exampleComponent?.previousHunk()
    }
}

export default Neo.setupClass(MainContainer);
