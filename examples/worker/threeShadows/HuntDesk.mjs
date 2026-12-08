import Component                                  from '../../../src/component/Base.mjs';
import {castAt, overlap, proofImage, targetPlate} from './projection.mjs';

const radians = Math.PI / 180;

/**
 * @summary A three-exposure alignment game. The score comes from the silhouette of the live mesh at the chosen
 * orientation. Preset camera names, absolute angles and elapsed time never unlock a plate.
 * @class Neo.examples.worker.threeShadows.HuntDesk
 * @extends Neo.component.Base
 */
class HuntDesk extends Component {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.threeShadows.HuntDesk'
         * @protected
         */
        className: 'Neo.examples.worker.threeShadows.HuntDesk',
        /**
         * @member {String[]} cls=['ts-desk','ts-hunt']
         * @reactive
         */
        cls: ['ts-desk', 'ts-hunt'],
        /**
         * Resolved receiver colors for this window.
         * @member {Object|null} palette_=null
         * @reactive
         */
        palette_: null,
        /**
         * @member {String} tag='section'
         */
        tag: 'section'
    }

    /**
     * @summary Repaints a visible proof after the theme changes.
     */
    afterSetPalette() {
        let me = this;

        if (me.targets && !me.hidden) {
            me.paintProof()
        }
    }

    /**
     * @summary An exposure succeeds at 96% occupied-area agreement, regardless of how the player got there.
     */
    expose() {
        let me = this;

        if (me.round === 3) {
            return
        }
        if (me.fit < 0.96) {
            me.message = 'The cast misses the target. Turn a little further.'
        } else {
            let nextRound = me.round + 1;

            me.set({
                message: nextRound === 3 ? 'All three exposures locked.' : 'Exposure locked. Find the next shadow.',
                round  : nextRound,
                strikes: me.strikes + 1
            })
        }
        me.paintProof()
    }

    /**
     * @summary Redraws the registered shadow and camera from the same orientation. The sound element interprets
     * only the published alignment and lock count; it has no authority over the outcome.
     */
    paintProof() {
        let me       = this,
            complete = me.round === 3,
            yaw      = me.yaw * radians,
            pitch    = me.pitch * radians,
            target   = me.targets[Math.min(2, me.round)],
            actual   = castAt(me.faces, yaw, pitch);

        me.fit = overlap(actual, target);

        let percent = Math.floor(me.fit * 100),
            control = ({action, attrs={}, text}) => ({
                id  : me.id + '-action-' + action,
                tag : 'button',
                type: 'button',
                text,
                data: {shadowAction: action},
                ...attrs
            });

        me.getVdomRoot().cn = [{
            tag : 'h2',
            text: 'Shadow hunt'
        }, {
            tag : 'p',
            cls : ['ts-help'],
            text: complete
                ? 'Three different shadows from the same sculpture.'
                : 'Turn the bronze until its cast fills the target. Copper marks what spills outside.'
        }, {
            cls: ['ts-target-head'],
            cn : [{
                tag : 'strong',
                text: complete ? 'Study complete' : 'Exposure ' + (me.round + 1) + ' of 3'
            }, {
                tag : 'span',
                text: percent + '% fit'
            }]
        }, {
            tag: 'img',
            cls: ['ts-target'],
            src: me.palette ? proofImage(actual, target, me.palette) : null,
            alt: 'Live shadow over the target, ' + percent + ' percent aligned'
        }, {
            id          : me.id + '-turns',
            cls         : ['ts-hunt-turns'],
            role        : 'group',
            'aria-label': 'Turn the sculpture',
            cn          : [
                control({action: 'left', attrs: {'aria-label': 'Turn left', disabled: complete}, text: '←'}),
                control({action: 'right', attrs: {'aria-label': 'Turn right', disabled: complete}, text: '→'}),
                control({action: 'up', attrs: {'aria-label': 'Tilt up', disabled: complete}, text: '↑'}),
                control({action: 'down', attrs: {'aria-label': 'Tilt down', disabled: complete}, text: '↓'})
            ]
        }, {
            id : me.id + '-actions',
            cls: ['ts-actions'],
            cn : [
                control({action: complete ? 'restart' : 'lock', text: complete ? 'Play again' : 'Lock shadow'}),
                control({action: 'studio', text: 'Return to studio'})
            ]
        }, {
            tag : 'p',
            cls : ['ts-result'],
            role: 'status',
            text: me.message || (me.fit >= 0.96 ? 'Matched! Lock this shadow.' : 'Drag or use the four turn controls.')
        }, {
            tag                : 'button',
            id                 : me.id + '-resonator',
            type               : 'button',
            cls                : ['ts-sound'],
            text               : 'Sound',
            title              : 'Two bronze tones converge as the shadows align.',
            'data-shadow-audio': 'true',
            'data-fit'         : String(percent),
            'data-round'       : String(me.strikes)
        }, {
            cls: ['ts-files'],
            cn : [{
                tag   : 'a',
                href  : me.shareHref,
                target: '_blank',
                rel   : 'noopener',
                text  : 'Share this challenge ↗'
            }]
        }];
        me.update();
        me.fire('sightChange', {yaw, pitch})
    }

    /**
     * @summary Removing the audio control releases its AudioContext when the visitor leaves the game.
     */
    silence() {
        this.getVdomRoot().cn = [];
        this.update()
    }

    /**
     * @summary Starts with an oblique sight line. Targets are attainable casts even if the original stencils conflict.
     * @param {Object} data
     * @param {Object[]} data.faces       Exposed faces of the current sculpture.
     * @param {Array}    data.projections Attainable casts for the three target plates.
     * @param {String}   data.shareHref   Portable link to this edition as a challenge.
     */
    start({faces, projections, shareHref}) {
        let me = this;

        me.set({
            faces,
            message: '',
            pitch  : 30,
            round  : 0,
            shareHref,
            strikes: 0,
            targets: projections.map(targetPlate),
            yaw    : 30
        });
        me.paintProof()
    }

    /**
     * @summary Turns freely or in keyboard-sized detents; a detent can recover an exact sight line after a drag.
     * @param {Object} data
     * @param {Boolean} [data.detent=false] Snap to a fifteen-degree step before turning.
     * @param {Number}  data.dx             Horizontal turn in degrees.
     * @param {Number}  data.dy             Vertical turn in degrees.
     */
    turn({detent=false, dx, dy}) {
        let me = this;

        if (me.round === 3) {
            return
        }
        let yaw   = detent ? Math.round(me.yaw / 15) * 15 : me.yaw,
            pitch = detent ? Math.round(me.pitch / 15) * 15 : me.pitch;

        me.set({
            message: '',
            pitch  : Math.max(0, Math.min(90, pitch + dy)),
            yaw    : (((yaw + dx) % 360) + 360) % 360
        });
        me.paintProof()
    }
}

export default Neo.setupClass(HuntDesk);
