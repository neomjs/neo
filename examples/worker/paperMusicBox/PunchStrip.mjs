import Component             from '../../../src/component/Base.mjs';
import {columns, pitchNames} from './roll.mjs';

/**
 * @summary A keyboard-and-touch punch bed: one tab stop enters the paper, arrows choose a square and
 * the native button punches it. Cell identities and focus survive an edit.
 * @class Neo.examples.worker.paperMusicBox.PunchStrip
 * @extends Neo.component.Base
 */
class PunchStrip extends Component {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.paperMusicBox.PunchStrip'
         * @protected
         */
        className: 'Neo.examples.worker.paperMusicBox.PunchStrip',
        /**
         * @member {String[]} cls=['pm-score']
         * @reactive
         */
        cls: ['pm-score'],
        /**
         * @member {String} tag='section'
         */
        tag: 'section'
    }

    /**
     * @member {Number} bar=0
     */
    bar = 0
    /**
     * @member {Number} cursor=0
     */
    cursor = 0
    /**
     * @member {Number} focusColumn=0
     */
    focusColumn = 0
    /**
     * @member {Number} focusRow=4
     */
    focusRow = 4

    /**
     * @summary Registers delegated keyboard and bar-selection tap listeners.
     * @param {Object} config Initial component configuration.
     */
    construct(config) {
        let me = this;

        super.construct(config);
        me.addDomListeners([{
            keydown: {fn: me.onScoreKey, bubble: true},
            scope  : me
        }, ...Array.from({length: 4}, (_, bar) => ({
            // A completed finger tap selects its bar even when the browser omits the
            // compatibility click after a crank gesture. Keyboard activation still clicks the button.
            tap  : {vnodeId: me.id + '-bar-' + bar, local: true, bubble: false, fn: () => me.setBar(bar)},
            scope: me
        }))])
    }

    /**
     * @summary Returns the stable DOM id for a given tine row and column.
     * @param {Number} row Tine number, starting at bass.
     * @param {Number} column Tooth number, starting at zero.
     * @returns {String}
     */
    cellId(row, column) {
        return this.id + '-hole-' + row + '-' + column
    }

    /**
     * @summary Renders the 8×24 punch matrix, bar selector, and undo/share/MIDI controls.
     * @param {Object} edition Paper masks and artifact links derived from this revision.
     */
    display(edition) {
        let me                                   = this,
            {roll, shareHref, midiHref, canUndo} = edition,
            count                                = roll.reduce((n, mask) => n + pitchNames.filter((_, r) => mask & (1 << r)).length, 0),
            lines                                = [],
            heading                              = [{cls: ['pm-corner'], text: 'Tine'}];

        me.edition                   = edition;
        me.getVdomRoot()['data-bar'] = String(me.bar);

        for (let col = 0; col < columns; col++) {
            heading.push({
                'data-bar': String(Math.floor(col / 6)),
                cls       : ['pm-count', col % 6 === 0 ? 'pm-downbeat' : 'pm-subbeat'],
                text      : col % 6 === 0 ? 'Bar ' + (col / 6 + 1) : ''
            })
        }

        lines.push({cls: ['pm-grid-row', 'pm-measures'], cn: heading});

        for (let r = 7; r >= 0; r--) {
            let cells = [{cls: ['pm-pitch'], text: pitchNames[r]}];

            for (let col = 0; col < columns; col++) {
                let on = !!(roll[col] & (1 << r));

                cells.push({
                    id            : me.cellId(r, col),
                    tag           : 'button',
                    type          : 'button',
                    cls           : ['pm-hole', on ? 'pm-punched' : 'pm-solid', col % 6 === 0 ? 'pm-downbeat' : 'pm-subbeat'],
                    'data-bar'    : String(Math.floor(col / 6)),
                    tabIndex      : r === me.focusRow && col === me.focusColumn ? 0 : -1,
                    'aria-pressed': String(on),
                    'aria-label'  : pitchNames[r] + ', column ' + (col + 1),
                    data          : {boxAction: 'punch', row: r, column: col}
                })
            }
            lines.push({cls: ['pm-grid-row'], cn: cells})
        }

        me.getVdomRoot().cn = [{
            cls: ['pm-score-head'],
            cn : [{
                tag : 'h2',
                text: 'Punch strip'
            }, {
                cls : ['pm-counts'],
                text: count + ' holes · 4 bars · ¾ time'
            }]
        }, {
            tag : 'p',
            cls : ['pm-score-instruction'],
            text: 'Choose a square to punch or close a hole. Arrow keys move along the paper.'
        }, {
            cls         : ['pm-bar-nav'],
            role        : 'group',
            'aria-label': 'Choose a bar',
            cn          : Array.from({length: 4}, (_, bar) => ({
                id            : me.id + '-bar-' + bar,
                tag           : 'button',
                type          : 'button',
                text          : 'Bar ' + (bar + 1),
                'aria-pressed': String(bar === me.bar),
                data          : {boxAction: 'bar', bar}
            }))
        }, {
            cls: ['pm-paper-scroll'],
            cn : [{
                cls         : ['pm-paper-grid'],
                role        : 'group',
                'aria-label': 'Editable eight-tine paper roll',
                cn          : [...lines, {cls: ['pm-scan-line'], 'aria-hidden': 'true'}]
            }]
        }, {
            cls: ['pm-score-foot'],
            cn : [{
                cls: ['pm-edits'],
                cn : [{
                    id      : me.id + '-undo',
                    tag     : 'button',
                    type    : 'button',
                    data    : {boxAction: 'undo'},
                    text    : 'Undo',
                    disabled: !canUndo
                }, {
                    id  : me.id + '-reset',
                    tag : 'button',
                    type: 'button',
                    data: {boxAction: 'reset'},
                    text: 'Restore original'
                }]
            }, {
                cls: ['pm-files'],
                cn : [{
                    tag   : 'a',
                    href  : shareHref,
                    target: '_blank',
                    rel   : 'noopener',
                    text  : 'Share this roll ↗'
                }, {
                    tag     : 'a',
                    href    : midiHref,
                    download: 'paper-music-box.mid',
                    text    : 'Download MIDI ↓'
                }]
            }]
        }];
        me.update()
    }

    /**
     * @summary Moves roving keyboard focus across the punch matrix using arrow keys.
     * @param {Object} event Delegated key name and path of the focused hole.
     */
    onScoreKey({key, path}) {
        let me     = this,
            target = path?.find(node => node.data?.boxAction === 'punch')?.data,
            moves  = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1]},
            move   = moves[key];

        if (!target || !move) {
            return
        }

        let focusRow    = Math.max(0, Math.min(7, Number(target.row) + move[1])),
            focusColumn = Math.max(0, Math.min(columns - 1, Number(target.column) + move[0]));

        me.set({
            bar: Math.floor(focusColumn / 6),
            focusColumn,
            focusRow
        });
        me.display(me.edition);
        Neo.main.DomAccess.focus({id: me.cellId(focusRow, focusColumn), windowId: me.windowId})
    }

    /**
     * @summary Switches the visible bar in the narrow-viewport bar editor.
     * @param {Number} bar Zero-based bar visible in the phone editor.
     */
    setBar(bar) {
        let me = this;

        if (me.bar === bar) {
            return
        }
        me.set({
            bar,
            focusColumn: bar * 6 + (me.focusColumn % 6)
        });
        me.display(me.edition)
    }

    /**
     * @summary Updates the CSS cursor column and active bar indicator on the punch strip root.
     * @param {Number} column Tooth currently nearest the comb.
     */
    showCursor(column) {
        let me   = this,
            root = me.getVdomRoot();

        if (me.cursor === column && root.style?.['--pm-column'] !== undefined) {
            return
        }
        me.cursor               = column;
        root.style              = {...root.style, '--pm-column': String(column), '--pm-local-column': String(column % 6)};
        root['data-cursor-bar'] = String(Math.floor(column / 6));
        me.update()
    }
}

export default Neo.setupClass(PunchStrip);
