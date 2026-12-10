import Component          from '../../../src/component/Base.mjs';
import {columns, pitches} from './roll.mjs';

/**
 * @summary The transport and its native reed outlet share one mounted lifetime. Only stamped chords cross
 * into the window; the App Worker keeps the score and transport.
 * @class Neo.examples.worker.paperMusicBox.Transport
 * @extends Neo.component.Base
 */
class Transport extends Component {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.paperMusicBox.Transport'
         * @protected
         */
        className: 'Neo.examples.worker.paperMusicBox.Transport',
        /**
         * @member {String[]} cls=['pm-transport']
         * @reactive
         */
        cls: ['pm-transport'],
        /**
         * @member {String} tag='paper-reeds'
         */
        tag: 'paper-reeds'
    }

    /**
     * @summary Updates the transport buttons, read-head indicator, and stamped audio strike data attributes.
     * @param {Object} state Current column, playback direction, mute setting and pending note receipts.
     */
    display({column, direction, muted, strikes}) {
        let me     = this,
            {id}   = me,
            root   = me.getVdomRoot(),
            button = ({action, attrs={}, label, text}) => ({
                tag         : 'button',
                'aria-label': label,
                cls         : ['pm-control', 'pm-' + action],
                data        : {boxAction: action},
                id          : id + '-' + action,
                text,
                type        : 'button',
                ...attrs
            });

        root['data-pitches'] = pitches.join(',');
        root['data-muted']   = String(muted);
        root['data-strikes'] = JSON.stringify(strikes);
        root.cn              = [{
            cls: ['pm-transport-buttons'],
            id : id + '-buttons',
            cn : [
                button({
                    action: 'play',
                    label : direction === 1 ? 'Pause playback' : 'Play forward',
                    text  : direction === 1 ? 'Ⅱ  Pause' : '▶  Play'
                }),
                button({
                    action: 'reverse',
                    label : direction === -1 ? 'Pause reverse playback' : 'Play in reverse',
                    text  : direction === -1 ? 'Ⅱ  Pause' : '◀  Reverse'
                }),
                button({
                    action: 'back',
                    label : 'Step back one column',
                    text  : '−1'
                }),
                button({
                    action: 'forward',
                    label : 'Step forward one column',
                    text  : '+1'
                })
            ]
        }, {
            cls: ['pm-reading'],
            id : id + '-reading',
            cn : [{
                tag : 'span',
                id  : id + '-reading-label',
                text: 'Read head'
            }, {
                tag : 'strong',
                id  : id + '-reading-value',
                text: String(column + 1).padStart(2, '0') + ' / ' + columns
            }]
        }, button({
            action: 'mute',
            attrs : {'aria-pressed': String(muted)},
            label : 'Mute instrument',
            text  : muted ? 'Sound off' : 'Sound on'
        }), {
            tag : 'span',
            cls : ['pm-audio-failure'],
            id  : id + '-audio-failure',
            role: 'status',
            text: 'Audio unavailable. The roll can still be exported.'
        }];
        me.update()
    }
}

export default Neo.setupClass(Transport);
