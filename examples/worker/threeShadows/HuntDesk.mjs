import Component                                  from '../../../src/component/Base.mjs'
import {castAt, overlap, proofImage, targetPlate} from './projection.mjs'

const radians = Math.PI / 180

/**
 * @class Neo.examples.worker.threeShadows.HuntDesk
 * @extends Neo.component.Base
 * @summary A three-exposure alignment game. The score comes from the silhouette of the live mesh at the chosen
 * orientation. Preset camera names, absolute angles and elapsed time never unlock a plate.
 */
class HuntDesk extends Component {
    static config = {
        /** @member {String} className='Neo.examples.worker.threeShadows.HuntDesk' */
        className: 'Neo.examples.worker.threeShadows.HuntDesk',
        /**
         * @member {String[]} cls=['ts-desk','ts-hunt']
         */
        cls: ['ts-desk', 'ts-hunt'],
        /** @member {String} tag='section' */
        tag: 'section'
    }

    /** @summary Starts with an oblique sight line. Targets are attainable casts even if the original stencils conflict. */
    start(faces, projections, shareHref) {
        this.faces = faces
        this.targets = projections.map(targetPlate)
        this.shareHref = shareHref
        this.round = 0
        this.strikes = 0
        this.yaw = 30
        this.pitch = 30
        this.message = ''
        this.paintProof()
    }

    /** @summary Removing the audio control releases its AudioContext when the visitor leaves the game. */
    silence() {
        this.getVdomRoot().cn = []
        this.update()
    }

    /** @summary Turns freely or in keyboard-sized detents; a detent can recover an exact sight line after a drag. */
    turn(dx, dy, detent = false) {
        if (this.round === 3) return
        const yaw = detent ? Math.round(this.yaw / 15) * 15 : this.yaw,
            pitch = detent ? Math.round(this.pitch / 15) * 15 : this.pitch
        this.yaw = (((yaw + dx) % 360) + 360) % 360
        this.pitch = Math.max(0, Math.min(90, pitch + dy))
        this.message = ''
        this.paintProof()
    }

    /** @summary An exposure succeeds at 96% occupied-area agreement, regardless of how the player got there. */
    expose() {
        if (this.round === 3) return
        if (this.fit < 0.96) {
            this.message = 'The cast misses the target. Turn a little further.'
        } else {
            this.round++
            this.strikes++
            this.message = this.round === 3 ? 'All three exposures locked.' : 'Exposure locked. Find the next shadow.'
        }
        this.paintProof()
    }

    /** @summary Redraws the registered shadow and camera from the same orientation. The sound element interprets
     * only the published alignment and lock count; it has no authority over the outcome. */
    paintProof() {
        const me     = this,
            complete = me.round === 3,
            yaw      = me.yaw * radians,
            pitch    = me.pitch * radians,
            target   = me.targets[Math.min(2, me.round)],
            actual   = castAt(me.faces, yaw, pitch)
        me.fit = overlap(actual, target)
        const percent = Math.floor(me.fit * 100),
            control   = (text, action, attrs = {}) => ({
                id  : me.id + '-action-' + action,
                tag : 'button',
                type: 'button',
                text,
                data: {shadowAction: action},
                ...attrs
            })
        me.getVdomRoot().cn = [
            {tag: 'h2', text: 'Shadow hunt'},
            {
                tag : 'p',
                cls : ['ts-help'],
                text: complete
                    ? 'Three different shadows from the same sculpture.'
                    : 'Turn the bronze until its dark cast fills the pale target. Copper spills outside it.'
            },
            {
                cls: ['ts-target-head'],
                cn : [
                    {tag: 'strong', text: complete ? 'Study complete' : 'Exposure ' + (me.round + 1) + ' of 3'},
                    {tag: 'span', text: percent + '% fit'}
                ]
            },
            {
                tag: 'img',
                cls: ['ts-target'],
                src: proofImage(actual, target),
                alt: 'Live shadow over the target, ' + percent + ' percent aligned'
            },
            {
                id          : me.id + '-turns',
                cls         : ['ts-hunt-turns'],
                role        : 'group',
                'aria-label': 'Turn the sculpture',
                cn          : [
                    control('←', 'left', {'aria-label': 'Turn left', disabled: complete}),
                    control('→', 'right', {'aria-label': 'Turn right', disabled: complete}),
                    control('↑', 'up', {'aria-label': 'Tilt up', disabled: complete}),
                    control('↓', 'down', {'aria-label': 'Tilt down', disabled: complete})
                ]
            },
            {
                id : me.id + '-actions',
                cls: ['ts-actions'],
                cn : [
                    control(complete ? 'Play again' : 'Lock shadow', complete ? 'restart' : 'lock'),
                    control('Return to studio', 'studio')
                ]
            },
            {
                tag : 'p',
                cls : ['ts-result'],
                role: 'status',
                text:
                    me.message ||
                    (me.fit >= 0.96 ? 'Matched! Lock this shadow.' : 'Drag or use the four turn controls.')
            },
            {
                tag                : 'button',
                id                 : me.id + '-resonator',
                type               : 'button',
                cls                : ['ts-sound'],
                text               : 'Sound',
                title              : 'Two bronze tones converge as the shadows align.',
                'aria-label'       : 'Sound off',
                'aria-pressed'     : 'false',
                'data-shadow-audio': 'true',
                'data-fit'         : String(percent),
                'data-round'       : String(me.strikes)
            },
            {
                cls: ['ts-files'],
                cn : [{tag: 'a', href: me.shareHref, target: '_blank', rel: 'noopener', text: 'Share this challenge ↗'}]
            }
        ]
        me.update()
        me.fire('sightChange', {yaw, pitch})
    }
}
export default Neo.setupClass(HuntDesk)
