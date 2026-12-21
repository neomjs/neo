import Component                                                        from '../../../src/component/Base.mjs';
import WatchController                                                  from './WatchController.mjs';
import {advance, byStation, copy, initial, recordSample, toggleBooking} from '../model/Mission.mjs';
import {btn, d, e, routes, views}                                       from './Views.mjs';
import WatchDeskLogic                                                   from './WatchDeskLogic.mjs';

/** @summary Owns the operations for WatchDesk. */

const key = 'tidewatch.watch.v1';

/**
 * @summary Worker-owned watch desk. The main thread receives VDom updates, not application state.
 * @class Neo.examples.tidewatchWatchroom.view.WatchDesk
 */
class WatchDesk extends Component {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.WatchDesk',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tidewatch'],
        /**
         * @member {*} controller Configures controller for watch desk.
         */
        controller:WatchController,
        /**
         * @member {Array} domListeners Configures dom listeners for watch desk.
         */
        domListeners:[
            {click:'onAction',delegate:'.tw-action'},
            {input:'onField',delegate:'.tw-field'},
            {change:'onField',delegate:'.tw-field'}
        ]
    };
    state = copy(initial);
    route = 'overview';
    station = byStation('NJ');
    incidentId = 'TW-014';
    filter = 'Open';
    message = '';
    sampleInput = '';
    noteInput = '';
    ready = false;
    saveQueue = Promise.resolve();

    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} value The value used by this operation.
     * @param {*} oldValue The old value used by this operation.
     */
    afterSetMounted(value, oldValue) {
        let me = this;

        super.afterSetMounted(value, oldValue);
        if (value && !me.ready) {
            me.ready = true;
            me.renderDesk();
            me.restore();
        }
    }

    /**
     * @summary Navigate for this watch desk.
     * @param {*} route The route used by this operation.
     */
    navigate(route) {
        if (Object.hasOwn(views,route)) {
            this.route=route;
            Neo.Main.setRoute({value:'#/'+route,windowId:this.windowId});
        }
    }

    /**
     * @summary On action for this watch desk.
     * @param {Object} options Inputs for this operation.
     */
    onAction({target,path}) {
        let me = this;

        let action = target?.data?.action ?? path?.find(node=>node.data?.action)?.data.action;
        if (!action) return;
        let [type,payload]              = action.split(':');
        let {state,route:previousRoute} = me;
        me.message = '';
        switch(type) {
            case 'go':
                me.navigate(payload);
                break;
            case 'shift':
                Neo.Main.setRoute({value:'#/shift',windowId:me.windowId});
                return;
            case 'palette':
                me.switchPalette();
                return;
            case 'station':
                me.station=byStation(payload) ?? me.station;
                break;
            case 'incident':
                me.incidentId=payload;
                me.navigate('incidents');
                break;
            case 'filter':
                me.filter=payload;
                if (payload!=='All') {
                    let row = state.incidents.find(i=>payload==='Resolved' ? i.state==='Resolved' : i.state!=='Resolved');
                    if (row) me.incidentId=row.id;
                }
                break;
            case 'sampleFor':
                me.station=byStation(payload) ?? me.station;
                me.navigate('samples');
                break;
            case 'claim':
            case 'resolve': {
                let previous = copy(state.incidents);
                let err      = advance({state,id: me.incidentId,action: type,time: WatchDeskLogic.clock()});
                if (err) me.message=err;
                else {
                    state.undo = {previous};
                    me.persist();
                    me.message=type==='claim'?'Assigned to the field desk.':'Incident resolved.';
                }
                break;
            }
            case 'undo':
                if (state.undo) {
                    state.incidents=state.undo.previous;
                    state.undo=null;
                    state.history.unshift({time:WatchDeskLogic.clock(),title:'Incident change undone',detail:'Previous queue state restored',tone:'Watch'});
                    me.persist();
                    me.message='Last incident change undone.';
                }
                break;
            case 'saveSample':
                if (me.sampleInput === '' || !recordSample({state,station: me.station.id,value: Number(me.sampleInput),time: WatchDeskLogic.clock()})) {
                    me.message='Enter a number from 0 to 20 mg/L.';
                } else {
                    me.sampleInput='';
                    me.persist();
                    me.message='Observation saved for '+me.station.name+'.';
                }
                break;
            case 'booking': {
                let err = toggleBooking({state,id: payload,time: WatchDeskLogic.clock()});
                if (err) me.message=err;
                else {
                    me.persist();
                    me.message=state.bookings.includes(payload)?'Field visit booked.':'Field visit released.';
                }
                break;
            }
            case 'saveNote':
                state.note=me.noteInput.trim().slice(0,600);
                state.history.unshift({time:WatchDeskLogic.clock(),title:'Shift note updated',detail:'Saved to this browser',tone:'Clear'});
                me.persist();
                me.message='Handoff note saved.';
                break;
        }
        me.renderDesk();
        if (previousRoute!==me.route) me.scrollToTop();
    }

    /**
     * @summary On field for this watch desk.
     * @param {Object} options Inputs for this operation.
     */
    onField({target,value}) {
        let me = this;

        if (target.id==='tw-sample-station') me.station = byStation(value) ?? me.station;
        if (target.id==='tw-sample-value') me.sampleInput = value;
        if (target.id==='tw-note') me.noteInput = value;
    }

    /**
     * @summary Persist for this watch desk.
     */
    persist() {
        let me = this;

        me.dirty = true;
        let value = JSON.stringify({...me.state,undo:null});
        me.saveQueue = me.saveQueue.then(async () => {
            try {await Neo.main.addon.LocalStorage.updateLocalStorageItem({key,value})}
            catch {me.storageWarning = true; me.renderDesk()}
        });
    }

    /**
     * @summary Render desk for this watch desk.
     */
    renderDesk() {
        let me = this;

        let {route,state} = me;
        let open          = state.incidents.filter(x=>x.state!=='Resolved').length;
        let active        = name => name===route?' active':'';
        me.vdom.cn=[
            e({tag: 'header',cls: 'mast',content: [
                d('brand',d('brand-mark',e({tag: 'span',cls: '',content: '≋'})),d('',e({tag: 'strong',cls: '',content: 'TIDEWATCH'}),e({tag: 'span',cls: 'eyebrow',content: 'FIELD OPERATIONS'}))),
                d('mast-status',e({tag: 'span',cls: 'status-pip',content: ''}),e({tag: 'span',cls: 'watch-time',content: 'MORNING WATCH'}),e({tag: 'span',cls: 'mast-divider',content: '/'}),e({tag: 'span',cls: 'simulation',content: 'SIMULATION'}),btn({label: 'King Tide',action: 'shift',cls: 'palette'}),btn({label: 'Palette',action: 'palette',cls: 'palette',attrs: {'aria-label':'Switch light or dark palette'}}))
            ]}),
            d('desk',e({tag: 'nav',cls: 'nav',content: [
                e({tag: 'span',cls: 'eyebrow nav-label',content: 'WORKSPACE'}),
                ...routes.map(([id,icon,label])=>btn({label: [e({tag: 'span',cls: 'nav-icon',content: icon,attrs: {'aria-hidden':'true'}}),e({tag: 'span',cls: 'nav-text',content: label})],action: 'go:'+id,cls: 'nav-item'+active(id),attrs: {'aria-current':id===route?'page':null}})),
                d('nav-foot',e({tag: 'span',cls: 'eyebrow',content: 'SECTOR / WREN'}),e({tag: 'small',cls: 'muted',content: 'Local training workspace'}))
            ],attrs: {'aria-label':'Workspace'}}),
            e({tag: 'main',cls: 'content',content: [
                ...(me.storageWarning ? [e({tag: 'p',cls: 'message',content: 'Browser storage is unavailable. Changes last for this session only.',attrs: {role:'status'}})]:[]),
                ...views[route]({state,station:me.station,filter:me.filter,
                    incident:state.incidents.find(i=>i.id===me.incidentId)??state.incidents[0],
                    message:me.message,sampleInput:me.sampleInput}),
                e({tag: 'footer',cls: 'footer',content: [
                    e({tag: 'span',cls: '',content: 'TIDEWATCH · WREN ESTUARY FIELD DESK'}),
                    e({tag: 'span',cls: '',content: open+' ACTIVE · SYNTHETIC SCENARIO'})
                ]})
            ],attrs: {id:me.id+'-content','aria-label':'Tidewatch '+route}}))
        ];
        me.update();
    }

    /**
     * @summary Restore for this watch desk.
     */
    async restore() {
        let me = this;

        try {
            let {value} = await Neo.main.addon.LocalStorage.readLocalStorageItem({key});
            if (value && !me.dirty) {
                me.state = {...copy(initial),...JSON.parse(value),undo:null};
                me.noteInput = me.state.note;
                me.renderDesk();
            }
        } catch {
            me.storageWarning = true;
            me.renderDesk();
        }
    }

    /**
     * @summary Scroll to top for this watch desk.
     */
    scrollToTop() {
        Neo.main.DomAccess.scrollTo({id:this.id+'-content',value:0,windowId:this.windowId});
    }

    /**
     * @summary Show route for this watch desk.
     * @param {*} route The route used by this operation.
     */
    showRoute(route) {
        let me = this;

        if (me.route !== route) {
            me.route=route;
            me.message='';
            if (me.mounted) {
                me.renderDesk();
                me.scrollToTop();
            }
        }
    }

    /**
     * @summary Switch palette for this watch desk.
     */
    async switchPalette() {
        let me = this;

        let host = me.parent;
        if (me.pendingTheme) return;
        me.pendingTheme=true;
        let theme = host.getTheme().endsWith('-dark')?'neo-theme-neo-light':'neo-theme-neo-dark';
        try {
            if (await host.loadTheme(theme)) host.theme=theme;
        } catch {
            me.message='Could not load the alternate palette.';
        } finally {
            me.pendingTheme=false;
            if (me.mounted) me.renderDesk();
        }
    }
}

export default Neo.setupClass(WatchDesk);
