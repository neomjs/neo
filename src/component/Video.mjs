import BaseComponent from '../component/Base.mjs';
import VDomUtil      from '../util/VDom.mjs';

/**
 * @summary Shows a play button first and then a `<video>` element with the browser's controls.
 *
 * Set `url` to the file, sent as `video/mp4` unless `type` says otherwise. `autoPlay` starts it muted. `pause()` brings
 * back the play button, and the next `play()` starts from the beginning.
 * @class Neo.component.Video
 * @extends Neo.component.Base
 *
 * @example
 *     // Big Buck Bunny Trailer — (c) 2008 Blender Foundation / www.bigbuckbunny.org (CC BY 3.0)
 *     ntype   : 'video',
 *     url     : 'https://cdn.jsdelivr.net/gh/neomjs/pages@main/resources_pub/video/big-buck-bunny-trailer.mp4',
 *     autoPlay: true
 *
 * @methods
 *      play
 *      pause
 */
class Video extends BaseComponent {
    static config = {
        /*
         * @member {String} className='Neo.component.Video'
         * @protected
         */
        className: 'Neo.component.Video',
        /*
         * @member {String} ntype='video'
         * @protected
         */
        ntype: 'video',
        /*
         * @member {String[]} baseCls=['neo-video']
         */
        baseCls: ['neo-video'],
        /**
         * Automatically start the video
         * Initial setting, which does not make sense to change later
         * !!Most browsers only support muted autostart
         * @member {Boolean} autoPlay=false
         */
        autoPlay: false,
        /**
         * Accessible label applied to the play overlay button.
         * @member {String} playButtonAriaLabel_
         * @default 'Play video'
         * @reactive
         */
        playButtonAriaLabel_: 'Play video',
        /**
         * Current state of the video
         * @member {Boolean} playing_=false
         * @reactive
         */
        playing_: false,
        /**
         * Type of the video
         * @member {String} type='video/mp4'
         */
        type: 'video/mp4',
        /**
         * @member {String|null} url_=null
         * @reactive
         */
        url_: null,
        /**
         * @member {Object} _vdom
         */
        _vdom: {
            cn: [{
                flag    : 'ghost',
                cls     : ['neo-video-ghost'],
                role    : 'button',
                tabIndex: 0,
                cn      : [{
                    tag          : 'i',
                    cls          : ['fa-solid', 'fa-circle-play'],
                    'aria-hidden': 'true'
                }]
            }, {
                // Neo specific configs
                tag      : 'video',
                flag     : 'media',
                cls      : ['neo-video-media'],
                removeDom: true,
                // dom attributes
                autoplay: true,
                controls: true
            }]
        }
    }

    /**
     * Counts url changes after the first value. Each change gives the media node a fresh id.
     * A fresh id makes the browser build a new video element. The new element reads the new source.
     * @member {Number} mediaGeneration=0
     * @protected
     */
    mediaGeneration = 0

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.handleAutoplay();
        me.addDomListeners([
            {click  : me.play,           delegate: '.neo-video-ghost'},
            {keydown: me.onGhostKeyDown, delegate: '.neo-video-ghost'}
        ]);
    }

    /**
     * Registers or unregisters Space preventDefault for the play overlay when mounted.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        let me        = this,
            domEvents = Neo.main?.DomEvents,
            ghostId   = me.getGhostId();

        if (!domEvents || !me.windowId) {
            return
        }

        if (value && !me.isDestroyed) {
            domEvents.registerPreventDefaultKeys({id: ghostId, keys: [' '], windowId: me.windowId})
        } else if (oldValue) {
            domEvents.unregisterPreventDefaultKeys({id: ghostId, windowId: me.windowId})
        }
    }

    /**
     * Updates the accessible label on the play overlay node.
     * @param {String} value
     * @param {String|undefined} oldValue
     * @protected
     */
    afterSetPlayButtonAriaLabel(value, oldValue) {
        let ghost = VDomUtil.getFlags(this.vdom, 'ghost')[0];

        if (ghost) {
            ghost['aria-label'] = value;

            if (oldValue !== undefined) {
                this.update()
            }
        }
    }

    /**
     * afterSetPlaying - run the event listeners
     * @param {Boolean} value
     * @param {Boolean} oldValue
     */
    afterSetPlaying(value, oldValue) {
        let {vdom} = this,
            media  = VDomUtil.getFlags(vdom, 'media')[0],
            ghost  = VDomUtil.getFlags(vdom, 'ghost')[0];

        ghost.removeDom = value;
        media.removeDom = !value;

        this.update()
    }

    /**
     * Add or clear a source element inside the video element when url changes.
     * @param {String|null} value
     * @param {String|null|undefined} oldValue
     */
    afterSetUrl(value, oldValue) {
        let me     = this,
            {vdom} = me,
            media  = VDomUtil.getFlags(vdom, 'media')[0];

        if (oldValue !== undefined) {
            me.mediaGeneration++;
            media.id = me.getMediaId()
        }

        if (!value) {
            if (oldValue) {
                media.cn = [];
                me.update()
            }
            return
        }

        media.cn = [{
            tag : 'source',
            src : value,
            type: me.type
        }];

        me.update()
    }

    /**
     * Releases the Space preventDefault registration when destroying a mounted video.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.mounted && me.windowId && Neo.main?.DomEvents?.unregisterPreventDefaultKeys({id: me.getGhostId(), windowId: me.windowId});

        super.destroy(...args)
    }

    /**
     * Assigns a stable id to the play overlay node before VDOM updates.
     * @protected
     */
    ensureStableIds() {
        super.ensureStableIds();

        let me    = this,
            ghost = VDomUtil.getFlags(me.vdom, 'ghost')[0],
            media = VDomUtil.getFlags(me.vdom, 'media')[0];

        if (ghost) {
            ghost.id = me.getGhostId()
        }

        if (media) {
            media.id = me.getMediaId()
        }
    }

    /**
     * Returns the stable DOM id of the play overlay node.
     * @returns {String}
     */
    getGhostId() {
        return `${this.id}__ghost`
    }

    /**
     * Returns the current DOM id of the media node.
     * The id changes with every url change after the first value.
     * @returns {String}
     */
    getMediaId() {
        return `${this.id}__media_${this.mediaGeneration}`
    }

    /**
     * autoplay - run the event listeners
     * Only called in constructor and sets playing => calls update already
     *
     * Rationale: update() sends the vdom & vnode on a workers roundtrip to get the deltas.
     * While this is happening,  the component locks itself for future updates until the new vnode got back (async).
     * After the delay the Engine would trigger a 2nd roundtrip to get the deltas for the visible node.
     *
     * @protected
     */
    handleAutoplay() {
        if (!this.autoPlay) return;

        let {vdom} = this,
            media  = VDomUtil.getFlags(vdom, 'media')[0];

        // Most browsers require videos to be muted for autoplay to work.
        media.muted = true;
        // Allows inline playback on iOS devices
        media.playsInline = true;

        this.playing = true
    }

    /**
     * Activates playback when Enter or Space is pressed on the play overlay.
     * @param {Object} data
     * @protected
     */
    onGhostKeyDown({key}) {
        if (key === 'Enter' || key === ' ') {
            this.play()
        }
    }

    /**
     * Simulates `Clicked media` programmatically
     */
    pause() {
        this.playing = false
    }

    /**
     * Clicked ghost
     */
    play() {
        this.playing = true
    }
}

export default Neo.setupClass(Video);
