import Base      from './Base.mjs';
import DomEvents from '../DomEvents.mjs';

/**
 * @summary Reports DOM visibility and article reading positions to the app worker.
 * See: https://developer.mozilla.org/en-US/docs/Web/API/Intersection_Observer_API
 * @class Neo.main.addon.IntersectionObserver
 * @extends Neo.main.addon.Base
 */
class NeoIntersectionObserver extends Base {
    static config = {
        /**
         * @member {String} className='Neo.main.addon.IntersectionObserver'
         * @protected
         */
        className: 'Neo.main.addon.IntersectionObserver',
        /**
         * Remote method access for other workers
         * @member {Object} remote
         * @protected
         */
        remote: {
            app: [
                'disconnect',
                'observe',
                'register'
            ]
        }
    }

    /**
     * Storing component ids and their IntersectionObservers
     * @member {Object} map={}
     * @protected
     */
    map = {}
    /**
     * Storing data from observe() calls which arrived prior to register()
     * @member {Object} observeCache={}
     * @protected
     */
    observeCache = {}

    /**
     * @param {Object} data
     * @param {String} data.id
     */
    disconnect(data) {
        let observer = this.map[data.id];

        observer?.disconnect();

        if (observer?.onScrollEnd) {
            observer.root.removeEventListener('scrollend', observer.onScrollEnd);
            delete this.map[data.id]
        }
    }

    /**
     * @summary Reads the active section at an article's scroll edge in document order.
     * @param {IntersectionObserverEntry[]} entries The changes that signal a new reading position.
     * @param {IntersectionObserver} observer
     */
    findActiveContentSection(entries, observer) {
        let {root, rootId, selector} = observer,
            article                  = document.getElementById(rootId);

        if (!selector || !article || !root?.contains(article)) return;

        let edge = root.getBoundingClientRect().top + 1,
            target;

        for (let section of article.querySelectorAll(selector)) {
            let {height, top} = section.getBoundingClientRect();

            if (height > 0) {
                if (target && top > edge) break;

                target = section
            }
        }

        if (target) {
            this.sendMessage({
                data          : {...target.dataset},
                id            : rootId,
                isIntersecting: true,
                path          : DomEvents.getPathFromElement(target).map(element => DomEvents.getTargetData(element)),
                targetId      : target.id
            })
        }
    }

    /**
     * @summary Reports targets that cover most of themselves or most of the observer root's height.
     * @param {IntersectionObserverEntry[]} entries
     * @param {IntersectionObserver} observer
     */
    isMostInView(entries, observer) {
        let me = this,
            data, path, target;

        entries.forEach(entry => {
            if (!entry.isIntersecting) return;

            let rootHeight = entry.rootBounds?.height || 0,
                fillsRoot  = rootHeight > 0 && entry.intersectionRect.height >= rootHeight * 0.6;

            if (entry.intersectionRatio >= 0.6 || fillsRoot) {
                target = entry.target;
                data   = target.dataset && {...target.dataset} || null;
                path   = DomEvents.getPathFromElement(target).map(e => DomEvents.getTargetData(e));

                me.sendMessage({data, id: observer.rootId, isIntersecting: true, path, targetId: target.id})
            }
        })
    }

    /**
     * @param {IntersectionObserverEntry[]} entries
     * @param {IntersectionObserver} observer
     */
    isVisible(entries, observer) {
        let me = this,
            data, path, target;

        entries.forEach(entry => {
            target = entry.target;
            data   = target.dataset && {...target.dataset} || null;
            path   = DomEvents.getPathFromElement(entry.target).map(e => DomEvents.getTargetData(e));

            if (entry.isIntersecting) {
                me.sendMessage({data, id: observer.rootId, isIntersecting: true, path, targetId: target.id})
            }
        })
    }

    /**
     * Add more or new items into an existing observer instance
     * @param {Object} data
     * @param {Boolean} [data.disconnect=false] true removes all currently observed targets
     * @param {String} data.id
     * @param {String|String[]} data.observe The querySelector to match elements
     * @returns {Object} opts
     *     {Boolean} opts.cached      : true in case the observer is not registered yet
     *     {Number}  opts.countTargets: amount of found target nodes inside the DOM
     */
    observe(data) {
        let me             = this,
            cached         = false,
            {id, observe}  = data,
            {observeCache} = me,
            observer       = me.map[data.id],
            targets        = [];

        // An empty selector makes querySelectorAll() throw.
        observe = [observe].flat().filter(Boolean);

        observe.forEach(item => {
            targets.push(...document.querySelectorAll(item))
        })

        if (observer) {
            data.disconnect && observer.disconnect();

            if (observer.onScrollEnd) {
                observer.selector = observe.join(',');

                if (observer.selector) {
                    observer.root.addEventListener('scrollend', observer.onScrollEnd)
                } else {
                    observer.root.removeEventListener('scrollend', observer.onScrollEnd)
                }
            }

            targets.forEach(target => {
                observer.observe(target)
            })
        } else {
            cached = true;

            if (!observeCache[id]) {
                observeCache[id] = []
            }

            observeCache[id].push(data);
        }

        return {
            cached,
            countTargets: targets.length
        }
    }

    /**
     * @param {Object} data
     * @param {String} data.callback
     * @param {String} data.id
     * @param {String|String[]} [data.observe] The querySelector to match elements
     * @param {String} [data.root] The querySelector for the scrolling ancestor. Omit it to observe the window
     * @param {String} data.rootMargin='0px'
     * @param {Number|Number[]} data.threshold=0.0
     * @returns {Boolean}
     *     if data.observe is passed: true in case there is at least one found target node inside the DOM
     *     if data.observe is not passed: true
     */
    register(data) {
        let me             = this,
            {observeCache} = me,
            {id, observe}  = data,
            returnValue    = true,
            observer;

        me.disconnect(data);
        me.map[id] = observer = new IntersectionObserver(me[data.callback].bind(me), {
            root      : data.root ? document.querySelector(data.root) : null,
            rootMargin: data.rootMargin || '0px',
            threshold : data.threshold  || 0.0
        });

        observer.rootId = data.id; // storing the component id

        // A section can cross the reading edge while remaining partially visible.
        if (data.callback === 'findActiveContentSection' && observer.root) {
            observer.onScrollEnd = me.findActiveContentSection.bind(me, [], observer)
        }

        if (observe) {
            returnValue = me.observe({id, observe})
        }

        if (observeCache[id]) {
            observeCache[id].forEach(item => me.observe(item));
            delete observeCache[id]
        }

        return returnValue
    }

    /**
     * @param {Object} data
     */
    sendMessage(data) {
        Neo.worker.Manager.sendMessage('app', {
            action   : 'domEvent',
            eventName: 'intersect',
            data
        })
    }
}

export default Neo.setupClass(NeoIntersectionObserver);
