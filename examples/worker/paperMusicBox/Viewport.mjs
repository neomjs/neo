import Component                                                                   from '../../../src/component/Base.mjs';
import Container                                                                   from '../../../src/container/Base.mjs';
import BaseViewport                                                                from '../../../src/container/Viewport.mjs';
import ThemeSwitcher                                                               from '../../../src/button/ThemeSwitcher.mjs';
import Mechanism                                                                   from './Mechanism.mjs';
import PunchStrip                                                                  from './PunchStrip.mjs';
import Transport                                                                   from './Transport.mjs';
import {bpm, columnAt, columns, encodeRoll, midiFile, openingRoll, strikesBetween} from './roll.mjs';

/**
 * @class Neo.examples.worker.paperMusicBox.Viewport
 * @extends Neo.container.Viewport
 * @summary The instrument's App Worker owns the edition and the unwrapped crank position. Both kinds of
 * playback and a visitor's hand travel across exactly the same tooth boundaries.
 */
class Viewport extends BaseViewport {
    static config = {
        /** @member {String} className='Neo.examples.worker.paperMusicBox.Viewport' */
        className: 'Neo.examples.worker.paperMusicBox.Viewport',
        /**
         * @member {String[]} cls=['paper-music-box']
         */
        cls: ['paper-music-box'],
        /** @member {Object[]} domListeners */
        domListeners: [{click:'onAction'}],
        /** @member {Object[]} items Instrument, transport and paper editor. */
        items: [
            {
                module: Container,
                cls   : ['pm-head'],
                tag   : 'header',
                layout: 'base',
                items : [
                    {module: Component, tag: 'h1', text: 'Paper Music Box'},
                    {module: ThemeSwitcher, showText: false}
                ]
            },
            {
                module: Component,
                tag   : 'p',
                cls   : ['pm-intro'],
                text  : 'Turn the brass crank or pull the paper. Each hole plays a note as it crosses the comb.'
            },
            {
                module: Container,
                cls   : ['pm-bench'],
                tag   : 'section',
                layout: 'base',
                items : [
                    {
                        module   : Mechanism,
                        reference: 'mechanism',
                        ariaLabel: 'Hand-cranked music box. Turn the brass wheel or drag the paper.'
                    },
                    {module: Transport, reference: 'transport'}
                ]
            },
            {module: PunchStrip, reference: 'score'}
        ],
        /** @member {String} layout='base' */
        layout: 'base',
        /** @member {Number[]} openingRoll Initial edition decoded from the URL. */
        openingRoll: null,
        /**
         * Unwrapped tooth position. Stepping from -½ to +½ crosses column one.
         * @member {Number} position_=-0.5
         * @reactive
         */
        position_: -0.5,
        /**
         * Low bit is the lowest tine in each of the 24 columns.
         * @member {Number[]|null} roll_=null
         * @reactive
         */
        roll_: null,
        /** @member {String} shareBase='' Actual URL of the current deployment. */
        shareBase: ''
    };

    direction = 0;
    muted = false;
    serial = 0;
    strikes = [];
    history = [];

    /** @summary Wires the native controls and threads the opening paper into the reader. */
    onConstructed() {
        let me = this,
            mechanism;
        super.onConstructed();
        mechanism = me.getReference('mechanism');
        mechanism.on('turnPaper', ({delta}) => (me.position += delta), me);
        mechanism.on('stopTransport', me.stop, me);
        me.ready = true;
        me.roll = me.openingRoll || openingRoll();
        me.showTransport();
    }

    /** @param {Number[]} roll Proposed edition.
     * @param {Number[]} previous Last valid edition. */
    beforeSetRoll(roll, previous) {
        if (
            !Array.isArray(roll) ||
            roll.length !== columns ||
            !Array.from(roll).every(n => Number.isInteger(n) && n >= 0 && n <= 255)
        ) {
            return previous ?? null;
        }
        return previous && previous.every((value, i) => value === roll[i]) ? previous : roll.slice();
    }

    /**
     * @summary Publishes every edit to the mechanism and both portable artifacts. An edit arriving through
     * the live config path takes one undo slot, just like punching a square by hand.
     * @param {Number[]} value New strip.
     * @param {Number[]|null} previous Strip replaced by this edit.
     */
    afterSetRoll(value, previous) {
        let me = this,
            url,
            bytes;
        if (!me.ready || !value) return;
        if (previous && !me.restoring) {
            me.history.push(previous);
            if (me.history.length > 32) me.history.shift();
        }
        url = new URL(me.shareBase);
        url.searchParams.set('roll', encodeRoll(me.roll));
        bytes = midiFile(me.roll);
        me.getReference('score').display({
            roll     : me.roll,
            canUndo  : !!me.history.length,
            shareHref: url.href,
            midiHref : 'data:audio/midi;base64,' + btoa(String.fromCharCode(...bytes))
        });
        me.showFrame(0);
    }

    /** @param {Number} next New continuous tooth position.
     * @param {Number} previous Last position. */
    beforeSetPosition(next, previous) {
        return Number.isFinite(next) && Math.abs(next) < Number.MAX_SAFE_INTEGER - columns
            ? next
            : (previous ?? -0.5);
    }

    /** @param {Number} next New position in teeth.
     * @param {Number} previous Last position before turning. */
    afterSetPosition(next, previous) {
        let me  = this,
            now = Date.now(),
            events,
            mask = 0;
        if (!me.ready || !me.roll) return;
        // A live client can seek arbitrarily far. Play one revolution of the strip at most on a single seek.
        previous = next - Math.sign(next - previous) * Math.min(columns, Math.abs(next - previous));
        events = strikesBetween(me.roll, previous, next);
        for (let event of events) {
            me.addStrike(event.mask, now + Math.round(event.fraction * 12));
            mask |= event.mask;
        }
        me.showFrame(mask);
        if (events.length || columnAt(Math.floor(previous + 0.5)) !== columnAt(Math.floor(next + 0.5)))
            me.showTransport();
    }

    /** @param {Number} mask Tines plucked together.
     * @param {Number} when Millisecond score-clock time. */
    addStrike(mask, when) {
        let me = this;
        me.strikes.push([++me.serial, mask, when]);
        if (me.strikes.length > 32) me.strikes.shift();
    }

    /** @param {Number} mask Newly struck tines, or zero for simple motion. */
    showFrame(mask) {
        let me = this;
        me.getReference('mechanism').frame = {position: me.position, roll: me.roll, serial: me.serial, mask};
    }

    /** @summary Refreshes the tooth counter, direction buttons and bounded chord receipts. */
    showTransport() {
        let me = this;
        if (me.ready) {
            let column = columnAt(Math.floor(me.position + 0.5));
            me.getReference('transport').display({
                column,
                direction: me.direction,
                muted    : me.muted,
                strikes  : me.strikes
            });
            me.getReference('score').showCursor(column);
        }
    }

    /** @summary Stops the motor at its current tooth, leaving the handle free to turn by hand. */
    stop() {
        let me = this;
        clearInterval(me.timer);
        me.timer = null;
        me.direction = 0;
        me.showTransport();
    }

    /** @param {Number} direction Forward (+1) or backward (-1). */
    play(direction) {
        let me       = this,
            last     = performance.now(),
            previous = me.direction;
        me.stop();
        if (previous === direction) return;
        me.direction = direction;
        me.showTransport();
        me.timer = setInterval(() => {
            let now     = performance.now(),
                elapsed = Math.min(now - last, 160);
            last = now;
            me.position += (direction * elapsed * bpm) / 30000;
        }, 32);
    }

    /** @param {Object} event Native button action delegated from the transport or punch bed. */
    onAction({path}) {
        let me     = this,
            data   = path?.find(node => node.data?.boxAction)?.data,
            action = data?.boxAction,
            next,
            mask,
            row,
            column;
        if (!action) return;
        if (action === 'play' || action === 'reverse') return me.play(action === 'play' ? 1 : -1);
        if (action === 'mute') {
            me.muted = !me.muted;
            me.showTransport();
            return;
        }
        if (action === 'forward' || action === 'back') {
            me.stop();
            me.position = action === 'forward' ? Math.floor(me.position) + 1 : Math.ceil(me.position) - 1;
            return;
        }
        if (action === 'bar') {
            me.getReference('score').setBar(Number(data.bar));
            return;
        }
        if (action === 'undo') {
            if (me.history.length) {
                me.restoring = true;
                try {
                    me.roll = me.history.pop();
                } finally {
                    me.restoring = false;
                }
            }
            return;
        }
        next = me.roll.slice();
        if (action === 'punch') {
            row = Number(data.row);
            column = Number(data.column);
            mask = 1 << row;
            next[column] ^= mask;
            me.getReference('score').focusRow = row;
            me.getReference('score').focusColumn = column;
        } else if (action === 'reset') next = openingRoll();
        else return;
        if (next.every((v, i) => v === me.roll[i])) return;
        me.roll = next;
        if (action === 'punch' && next[column] & mask) {
            me.addStrike(mask, Date.now());
            me.showFrame(mask);
            me.showTransport();
        }
    }

    /** @param {...*} args Component teardown options. */
    destroy(...args) {
        clearInterval(this.timer);
        super.destroy(...args);
    }
}
export default Neo.setupClass(Viewport);
