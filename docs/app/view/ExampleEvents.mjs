import Component        from '../../../src/component/Base.mjs';
import ComponentManager from '../../../src/manager/Component.mjs';

/**
 * @summary Lists what the instances of a class fire while a visitor uses the example, the newest event first.
 *
 * It sees an event before the listeners do, so one without an entry in the reference shows too. The data becomes text at
 * once, because the records and components in it change or get destroyed later. A dialog, a menu or a lazily loaded view
 * joins when the example creates it.
 * @class Docs.view.ExampleEvents
 * @extends Neo.component.Base
 */
class ExampleEvents extends Component {
    /**
     * Many events in a row lead to a few updates, and the last one to the last update.
     * @member {Object} delayable={showEntries: {type: 'throttle', timer: 100}}
     * @protected
     * @static
     */
    static delayable = {showEntries: {type: 'throttle', timer: 100}}
    /**
     * How many events the list keeps.
     * @member {Number} maxEntries=50
     * @static
     */
    static maxEntries = 50

    static config = {
        /**
         * @member {String} className='Docs.view.ExampleEvents'
         * @protected
         */
        className: 'Docs.view.ExampleEvents',
        /**
         * @member {String[]} baseCls=['stage-events']
         */
        baseCls: ['stage-events'],
        /**
         * The class whose instances count.
         * @member {String|null} classId=null
         */
        classId: null,
        /**
         * The events with an entry on the page: `{access, href}` by name.
         * @member {Object} documented={}
         */
        documented: {},
        /**
         * True lists the protected events too.
         * @member {Boolean} showProtected_=false
         * @reactive
         */
        showProtected_: false,
        /**
         * What stands on the stage: the component of a workbench, or the whole view of another example.
         * @member {Neo.component.Base|null} view_=null
         * @reactive
         */
        view_: null,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {tag: 'section', 'aria-label': 'Events of the running component', cn: [
            {cls: ['events-title'], text: 'Events'},
            {tag: 'ol', cls: ['events-list'], tabIndex: 0, cn: []}
        ]}
    }

    /**
     * The instances whose events pass this list.
     * @member {Set<Neo.component.Base>} components=new Set()
     * @protected
     */
    components = new Set()
    /**
     * @member {Object[]} entries=[] `{count, id, name, text}`, the newest first
     * @protected
     */
    entries = []
    /**
     * @member {Number} fired=0 Counts the entries, for their ids.
     * @protected
     */
    fired = 0

    /**
     * @summary Notes an event. The same one again counts up, and shows its latest data.
     * @param {Array} event Its name, then what the listeners receive.
     * @protected
     */
    addEvent([name, ...data]) {
        let me      = this,
            [entry] = me.entries,
            text    = data.map(item => me.formatData(item)).join(', ');

        if (entry?.name === name) {
            entry.count++;
            entry.text = text
        } else {
            me.entries.unshift({count: 1, id: `${me.id}__${me.fired++}`, name, text});
            me.entries.length = Math.min(me.entries.length, me.constructor.maxEntries)
        }

        me.showEntries()
    }

    /**
     * Triggered after the showProtected config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowProtected(value, oldValue) {
        this.showEntries()
    }

    /**
     * Triggered after the view config got changed
     * @param {Neo.component.Base|null} value
     * @param {Neo.component.Base|null} oldValue
     * @protected
     */
    afterSetView(value, oldValue) {
        let me = this;

        oldValue && me.release();

        if (value) {
            me.follow([value, ...ComponentManager.getChildComponents(value)]);
            ComponentManager.on('mutate', me.onComponentsMutate, me)
        }
    }

    /**
     * @summary Tells whether a component is a part of the example. A dialog or a toast stands outside of the view and has
     * no parent, while anything else of the page has one.
     * @param {Neo.component.Base} component
     * @returns {Boolean} False for a part of an instance which is in the list already
     * @protected
     */
    belongsToView(component) {
        let {components, view} = this;

        while (component !== view && component.parent) {
            component = component.parent;

            if (components.has(component)) return false
        }

        return component === view || component.windowId === view.windowId && component !== Neo.apps[view.windowId]?.mainView
    }

    /**
     * @param {...*} args
     */
    destroy(...args) {
        this.release();
        this.showEntries.cancel();
        super.destroy(...args)
    }

    /**
     * @summary Stands between the instances of the class and their listeners from now on, see {@link #onFire}.
     * @param {Neo.component.Base[]} candidates Each one after its parent.
     * @protected
     */
    follow(candidates) {
        let me = this;

        candidates.forEach(component => {
            if (me.isInstance(component) && me.belongsToView(component)) {
                me.components.add(component);
                component.fire = me.onFire.bind(me, component)
            }
        })
    }

    /**
     * @summary Writes the data of an event in one line: what a visitor can read comes before objects and components, and
     * a new value before the old one.
     * @param {*} data
     * @returns {String}
     * @protected
     */
    formatData(data) {
        if (Neo.typeOf(data) !== 'Object') return this.formatValue(data);

        let rank = ([key, value]) => value && typeof value === 'object' && !value.isRecord ? 2 : key.startsWith('old') ? 1 : 0;

        return `{${Object.entries(data)
            .filter(([key, value]) => key !== 'source' && value !== undefined)
            .sort((a, b) => rank(a) - rank(b))
            .map(([key, value]) => `${key}: ${this.formatValue(value)}`).join(', ')}}`
    }

    /**
     * @summary Writes a value short enough for a line which it shares with others.
     * @param {*} value
     * @returns {String}
     * @protected
     */
    formatValue(value) {
        let me   = this,
            type = Neo.typeOf(value);

        if (type === 'String') {
            return `'${value.length > 60 ? value.slice(0, 60) + '…' : value}'`
        }

        if (value === null || typeof value !== 'function' && typeof value !== 'object') {
            return String(value)
        }

        if (type === 'Array') {
            return value.length > 3 ? `Array(${value.length})` : `[${value.map(item => me.formatValue(item)).join(', ')}]`
        }

        if (value.isRecord) {
            let fields = [];

            // They belong to the class of the record
            for (const key in value) {
                value[key] !== undefined && fields.push(key)
            }

            return `{${fields.slice(0, 3).map(key => `${key}: ${value[key]?.isRecord ? '{…}' : me.formatValue(value[key])}`).join(', ')}${fields.length > 3 ? ', …' : ''}}`
        }

        if (type === 'Object') return Object.keys(value).length ? '{…}' : '{}';
        if (type === 'Date')   return Number.isNaN(value.getTime()) ? String(value) : value.toISOString();

        return value.className || value.prototype?.className || type || 'Object'
    }

    /**
     * @summary Tells whether a component is an instance of the class. An example can load the class later.
     * @param {Neo.component.Base} component
     * @returns {Boolean}
     * @protected
     */
    isInstance(component) {
        let Class = Neo.ns(this.classId);

        return !!Class && component instanceof Class
    }

    /**
     * @summary Follows what the example creates later.
     * @param {Object}                     data
     * @param {Neo.component.Base[]|null} [data.addedItems]
     * @protected
     */
    async onComponentsMutate({addedItems}) {
        let me        = this,
            instances = addedItems?.filter(item => me.isInstance(item));

        if (instances?.length) {
            // Their creation has just begun, and nobody knows their parent yet
            await Promise.resolve();
            me.isDestroyed || me.follow(instances.filter(item => !item.isDestroyed))
        }
    }

    /**
     * @summary Notes an event of an instance and hands it on, also when its data cannot be written down.
     * @param {Neo.component.Base} component
     * @param {...*}               event     Its name, then what the listeners receive.
     * @protected
     */
    onFire(component, ...event) {
        try {
            component.suspendEvents || this.addEvent(event)
        } finally {
            Object.getPrototypeOf(component).fire.apply(component, event)
        }
    }

    /**
     * @summary Leaves the instances to their listeners again.
     * @protected
     */
    release() {
        let me = this;

        ComponentManager.un('mutate', me.onComponentsMutate, me);

        // A destroyed instance has an empty method of its own
        me.components.forEach(component => component.isDestroyed || delete component.fire);
        me.components.clear()
    }

    /**
     * @summary Shows the events which the page may show.
     * @protected
     */
    showEntries() {
        let me      = this,
            visible = me.entries.filter(({name}) => me.showProtected || me.documented[name]?.access !== 'protected');

        me.vdom.cn[1].cn = visible.map(({count, id, name, text}) => {
            let entry = me.documented[name];

            return {tag: 'li', id, cn: [
                entry
                    ? {tag: 'a', cls: ['event-name'], href: entry.href, text: name}
                    : {tag: 'span', cls: ['event-name', 'is-undocumented'], title: 'The reference has no entry for this event', text: name},
                ...(count > 1 ? [{tag: 'span', cls: ['event-count'], text: `${count}×`}] : []),
                {tag: 'span', cls: ['event-data'], text}
            ]}
        });

        if (!visible.length) {
            me.vdom.cn[1].cn = [{tag: 'li', cls: ['no-event'], text: 'Use the component to see what it fires'}]
        }

        me.update()
    }
}

export default Neo.setupClass(ExampleEvents);
