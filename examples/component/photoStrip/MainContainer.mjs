import Button        from '../../../src/button/Base.mjs';
import ThemeSwitcher from '../../../src/button/ThemeSwitcher.mjs';
import Carousel      from '../../../src/component/Carousel.mjs';
import Component     from '../../../src/component/Base.mjs';
import Progress      from '../../../src/component/Progress.mjs';
import Viewport      from '../../../src/container/Viewport.mjs';
import StateProvider from '../../../src/state/Provider.mjs';
import Toolbar       from '../../../src/toolbar/Base.mjs';
import '../../../src/component/Toast.mjs';

const INITIAL_PHOTOS = [
    {id: 1, image: 'onAir/night-service.jpg', title: 'Night service'},
    {id: 2, image: 'meridian/observatory.jpg', title: 'Observatory'}
];
const SAMPLE_PHOTO = {id: 3, image: 'onAir/night-edition.jpg', title: 'Night edition'};

/**
 * @summary A phone-sized photo carousel with visible paging buttons, a swipe path and a simulated sample upload.
 * @class Neo.examples.component.photoStrip.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.component.photoStrip.MainContainer'
         * @protected
         */
        className: 'Neo.examples.component.photoStrip.MainContainer',
        /**
         * @member {String[]} cls=['neo-phone-photo-strip']
         */
        cls: ['neo-phone-photo-strip'],
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Toolbar,
            cls   : ['neo-photo-strip-header'],
            flex  : 'none',
            items : [{
                module: Component,
                flex  : 1,
                tag   : 'h1',
                text  : 'Photo strip'
            }, {
                module: ThemeSwitcher,
                ui    : 'secondary'
            }]
        }, {
            module   : Carousel,
            cls      : ['neo-photo-strip-stage'],
            flex     : 'none',
            height   : 280,
            reference: 'photos',

            itemTpl: photo => [{
                tag: 'img',
                alt: photo.title,
                src: Neo.config.resourcesPath + 'examples/' + photo.image
            }, {
                cls : 'neo-photo-strip-caption',
                text: photo.title
            }],

            store: {
                data : INITIAL_PHOTOS,
                model: {fields: [
                    {name: 'id', type: 'Integer'},
                    {name: 'image', type: 'String'},
                    {name: 'title', type: 'String'}
                ]}
            }
        }, {
            module: Toolbar,
            cls   : ['neo-photo-strip-controls'],
            flex  : 'none',
            items : [{
                module : Button,
                handler: 'up.onPreviousPhoto',
                text   : 'Previous'
            }, {
                module   : Button,
                handler  : 'up.onNextPhoto',
                reference: 'next-photo',
                text     : 'Next'
            }, '->', {
                bind     : {
                    disabled: data => data.uploading || data.added,
                    text    : data => data.added ? 'Sample added' : 'Add sample photo'
                },
                module   : Button,
                handler  : 'up.onAddPhoto',
                ui       : 'primary'
            }]
        }, {
            module: Progress,
            cls   : ['neo-photo-strip-progress'],
            flex  : 'none',
            bind  : {
                hidden: data => !data.uploading && data.progress === 0,
                value : 'progress'
            },
            labelText: 'Adding sample photo'
        }],
        /**
         * @member {Object} layout={ntype:'vbox',align:'center'}
         */
        layout: {ntype: 'vbox', align: 'center'},
        /**
         * The upload state shared by the Add button and progress indicator.
         * @member {Object} stateProvider
         */
        stateProvider: {
            module: StateProvider,
            data  : {
                added    : false,
                progress : 0,
                uploading: false
            }
        }
    }

    /** @summary Adds the native swipe listener only to the carousel surface. */
    onConstructed() {
        super.onConstructed();

        this.getItem('photos').addDomListeners({
            swipe: {bubble: false, fn: this.onPhotoSwipe, local: true, scope: this}
        })
    }

    /**
     * @summary Routes a horizontal swipe through the Carousel paging method.
     * @param {Object} data
     */
    onPhotoSwipe({direction}) {
        if (direction === 'left') {
            this.onNextPhoto()
        } else if (direction === 'right') {
            this.onPreviousPhoto()
        }
    }

    /** @summary Shows the previous photo. */
    onPreviousPhoto() {
        this.getItem('photos').onCarouselBtnClick('back')
    }

    /** @summary Shows the next photo. */
    onNextPhoto() {
        this.getItem('photos').onCarouselBtnClick('forward')
    }

    /** @summary Simulates adding a bundled sample and announces completion through a dismissible Toast. */
    async onAddPhoto() {
        const me     = this,
            carousel = me.getItem('photos'),
            provider = me.getStateProvider();

        if (provider.getData('uploading') || provider.getData('added')) return;

        provider.setData('uploading', true);

        try {
            for (const value of [25, 50, 75, 100]) {
                await me.timeout(250);
                provider.setData('progress', value)
            }
        } catch (error) {
            if (error !== Neo.isDestroyed) throw error;
            return
        }

        // Carousel presents the second store row when it rebuilds its track.
        carousel.store.insert(1, SAMPLE_PHOTO);
        carousel.createBaseItems();
        provider.setData({added: true, uploading: false});
        Neo.toast({
            action     : {text: 'Done', handler: me.onFinishUpload.bind(me)},
            appName    : me.appName,
            cls        : ['neo-photo-upload-toast'],
            msg        : 'Photo added',
            removeDelay: null,
            theme      : me.getTheme(),
            windowId   : me.windowId
        })
    }

    /** @summary Clears the completed progress display and returns focus to the paging controls. */
    onFinishUpload() {
        const me = this;

        me.getStateProvider().setData('progress', 0);
        me.getItem('next-photo').focus()
    }
}

export default Neo.setupClass(MainContainer);
