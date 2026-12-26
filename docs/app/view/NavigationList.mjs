import TreeList        from '../../../src/tree/List.mjs';
import {isListedClass} from './referenceSearch.mjs';

/**
 * @summary The namespace browser for the reference. The host owns routes and the catalog.
 * @class Docs.view.NavigationList
 * @extends Neo.tree.List
 */
class NavigationList extends TreeList {
    static config = {
        /**
         * @member {String} className='Docs.view.NavigationList'
         * @protected
         */
        className: 'Docs.view.NavigationList',
        /**
         * @member {String[]} cls=['docs-tree']
         * @reactive
         */
        cls: ['docs-tree'],
        /**
         * @member {String} displayField='name'
         */
        displayField: 'name',
        /**
         * @member {Boolean} showCollapseExpandAllIcons=false
         */
        showCollapseExpandAllIcons: false,
        /**
         * @member {Object} store
         * @reactive
         */
        store: {
            model: {
                fields: [
                    {name: 'id', type: 'String'},
                    {name: 'parentId', type: 'String', defaultValue: null},
                    {name: 'name', type: 'String'},
                    {name: 'isLeaf', type: 'Boolean', defaultValue: true},
                    {name: 'collapsed', type: 'Boolean', defaultValue: true},
                    {name: 'count', type: 'Integer'},
                    {name: 'route', type: 'String'}
                ]
            }
        }
    }

    /**
     * @summary Keep tree semantics and put catalog text through the text-only VDOM path.
     * @param {Object} record Namespace or leaf
     * @returns {Object}
     */
    createItem(record) {
        let node = super.createItem(record),
            span = node.cn[0];

        node['aria-label'] = record.name;
        delete node.style.padding;
        delete span.html;
        span.text = record.name;

        if (!record.isLeaf) {
            node.cn.push({tag: 'small', cls: ['ns-count'], text: String(record.count)})
        }

        return node
    }

    /**
     * @summary Each namespace has a stable key distinct from an equally named class.
     * @param {Object} reader The catalog owner
     */
    loadCatalog(reader) {
        let groups      = new Map(),
            leaves      = [],
            firstLeaves = [];

        for (let entry of (reader.catalog.classes || []).filter(isListedClass)) {
            let path      = '',
                parentId  = null,
                namespace = entry.namespace || entry.name || entry.id || 'Core';

            for (let segment of namespace.split('.')) {
                path = path ? path + '.' + segment : segment;

                let id = 'ns-' + path;

                if (!groups.has(path)) {
                    groups.set(path, {id, parentId, name: segment, collapsed: path !== 'Neo', count: 0, isLeaf: false})
                }
                groups.get(path).count++;
                parentId = id
            }

            let leaf = {id: entry.id, name: entry.name || entry.id, parentId, route: reader.classHref(entry.id)};

            (entry.namespace ? leaves : firstLeaves).push(leaf)
        }

        let folders = [...groups.values()].sort((a, b) =>
            Number(b.id === 'ns-Neo') - Number(a.id === 'ns-Neo') || a.name.localeCompare(b.name));

        this.store.data = [...firstLeaves, ...folders, ...leaves]
    }

    /**
     * @summary Use the active URL convention in either embedding.
     * @param {Object} record Selected class
     */
    onLeafItemClick(record) {
        Neo.Main.setRoute({value: record.route.replace(/^#/, ''), windowId: this.windowId})
    }

    /**
     * @summary Keep the selection clear of the sticky parent rows when opening a deep link.
     * @param {String} itemId Class identifier
     */
    scrollToItem(itemId) {
        Neo.main.DomAccess.scrollIntoView({
            behavior: 'instant',
            block   : 'center',
            id      : this.getItemId(itemId),
            inline  : 'nearest',
            windowId: this.windowId
        })
    }
}

export default Neo.setupClass(NavigationList);
