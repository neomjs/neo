import Component          from '../../../src/component/Base.mjs';
import {columns, pitches} from './roll.mjs';

/**
 * @class Neo.examples.worker.paperMusicBox.Transport
 * @extends Neo.component.Base
 * @summary The transport and its native reed outlet share one mounted lifetime. Only stamped chords cross
 * into the window; the App Worker keeps the score and transport.
 */
class Transport extends Component {
    static config = {
        /** @member {String} className='Neo.examples.worker.paperMusicBox.Transport' */
        className: 'Neo.examples.worker.paperMusicBox.Transport',
        /**
         * @member {String[]} cls=['pm-transport']
         */
        cls: ['pm-transport'],
        /** @member {String} tag='paper-reeds' */
        tag: 'paper-reeds'
    };

    /** @param {Object} state Current column, playback direction, mute setting and pending note receipts. */
    display({column, direction, muted, strikes}) {
        let me     = this,
            root   = me.getVdomRoot(),
            button = (action, text, label, attrs = {}) => ({
                id          : me.id + '-' + action,
                tag         : 'button',
                type        : 'button',
                text,
                cls         : ['pm-control', 'pm-' + action],
                data        : {boxAction: action},
                'aria-label': label,
                ...attrs
            });

        root['data-pitches'] = pitches.join(',');
        root['data-muted'] = String(muted);
        root['data-strikes'] = JSON.stringify(strikes);
        root.cn = [
            {
                cls: ['pm-transport-buttons'],
                cn : [
                    button(
                        'play',
                        direction === 1 ? 'Ⅱ  Pause' : '▶  Play',
                        direction === 1 ? 'Pause playback' : 'Play forward'
                    ),
                    button(
                        'reverse',
                        direction === -1 ? 'Ⅱ  Pause' : '◀  Reverse',
                        direction === -1 ? 'Pause reverse playback' : 'Play in reverse'
                    ),
                    button('back', '−1', 'Step back one column'),
                    button('forward', '+1', 'Step forward one column')
                ]
            },
            {
                cls: ['pm-reading'],
                cn : [
                    {tag: 'span', text: 'Read head'},
                    {tag: 'strong', text: String(column + 1).padStart(2, '0') + ' / ' + columns}
                ]
            },
            button('mute', muted ? 'Sound off' : 'Sound on', 'Mute instrument', {'aria-pressed': String(muted)}),
            {
                tag : 'span',
                cls : ['pm-audio-failure'],
                role: 'status',
                text: 'Audio unavailable. The roll can still be exported.'
            }
        ];
        me.update();
    }
}
export default Neo.setupClass(Transport);
