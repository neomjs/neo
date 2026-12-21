import Briefing      from './Briefing.mjs';
import Button        from '../../../../src/button/Base.mjs';
import Component     from '../../../../src/component/Base.mjs';
import Container     from '../../../../src/container/Base.mjs';
import Provider      from '../../../../src/state/Provider.mjs';
import ShiftControls from './ShiftControls.mjs';
import ShiftLedger   from '../../shift/ShiftLedger.mjs';
import ThemeSwitcher from '../../../../src/button/ThemeSwitcher.mjs';

/**
 * @summary Provides the dispatch, field, briefing, and exercise routes.
 * @class Neo.examples.tidewatchWatchroom.view.shift.ShiftDesk
 */
class ShiftDesk extends Container {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.shift.ShiftDesk',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls      :['tidewatch','shift-desk'],
        /**
         * @member {Array} items Child components or their declarative configs.
         */
        items:[{
            module:Container,
            cls   :['shift-bar'],
            flex  :'none',
            layout:{ntype:'hbox',align:'center'},
            items:[{
                module:Component,
                flex:'none',
                text:'TIDEWATCH · WATER DISTRICT 06',
                cls:['shift-brand']
            },{
                module:Container,
                cls   :['shift-modes'],
                flex  :'none',
                layout:{ntype:'hbox'},
                items:[
                    {module:Button,text:'Briefing',route:'#/briefing',bind:{ariaCurrent:data=>data.mode==='briefing'?'page':null}},
                    {module:Button,text:'Chart',route:'#/chart',cls:['shift-desktop-action'],bind:{ariaCurrent:data=>data.mode==='chart'?'page':null}},
                    {module:Button,text:'Breakwater',route:'#/breakwater',cls:['shift-desktop-action'],bind:{ariaCurrent:data=>['breakwater','breakwater-proof'].includes(data.mode)?'page':null}},
                    {module:Button,text:'Stormglass',route:'#/stormglass',cls:['shift-desktop-action'],bind:{ariaCurrent:data=>['stormglass','storm-wall'].includes(data.mode)?'page':null}},
                    {module:Button,text:'Desk',route:'#/shift',bind:{ariaCurrent:data=>data.mode==='dispatch'?'page':null}},
                    {module:Button,text:'Field',route:'#/field',bind:{ariaCurrent:data=>data.mode==='field'?'page':null}},
                    {module:Button,text:'Open field window',cls:['shift-desktop-action'],handler:({component})=>Neo.Main.windowOpen({url:'#/field',windowId:component.windowId,windowName:'tidewatch-field',windowFeatures:'popup,width=410,height=850'})},
                    {module:Button,text:'Replay',route:'#/replay',bind:{ariaCurrent:data=>data.mode==='replay'?'page':null}},
                    {module:Button,text:'Signals',route:'#/signals',bind:{ariaCurrent:data=>data.mode==='signals'?'page':null}},
                    {module:Button,text:'Workspace',route:'#/workspace',cls:['shift-desktop-action']},
                    {module:Button,text:'Reference',route:'#/overview',cls:['shift-desktop-action']},
                    {module:ThemeSwitcher,cls:['shift-palette'],showText:false,useViewTransition:false}
                ]
            }]
        },{
            module:Container,
            reference:'mode-cards',
            flex:1,
            layout:{ntype:'card',activeIndex:0},
            items:[
                {module:Container,cls:['brief-composition'],layout:{ntype:'hbox'},items:[
                    {module:Briefing,reference:'briefing',flex:1},
                    {module:Container,reference:'brief-estuary-slot',cls:['estuary-shell'],flex:1.75,layout:{ntype:'vbox',align:'stretch'}}
                ]},
                {
                    module:Container,
                    cls:['shift-body'],
                    reference:'shift-body',
                    layout:{ntype:'hbox',align:'stretch'},
                    items:[
                        {
                            module:Container,
                            reference:'work-board',
                            cls:['shift-work-board'],
                            flex:1.35,
                            minWidth:260,
                            hidden:true,
                            layout:{ntype:'vbox',align:'stretch'}
                        },{
                            module:ShiftControls,
                            reference:'actions',
                            flex:1,
                            bind:{
                                mode:data=>data.mode,
                                available:data=>data.available,
                                storage:data=>data.storage
                            }
                        }
                    ]
                },
                {module:()=>import('./SignalsDesk.mjs')},
                {module:Container,reference:'full-estuary-slot',cls:['estuary-shell','full-estuary-shell'],layout:{ntype:'vbox',align:'stretch'}},
                {module:Container,reference:'breakwater-slot',layout:{ntype:'vbox',align:'stretch'}},
                {module:()=>import('./DecisionProof.mjs'),reference:'decision-proof'},
                {module:Container,reference:'storm-slot',layout:{ntype:'vbox',align:'stretch'}}
            ]
        }],
        /**
         * @member {Object} layout Layout used by the child views.
         */
        layout   :{ntype:'vbox',align:'stretch'},
        /**
         * @member {Object} stateProvider Configures state provider for shift desk.
         */
        stateProvider:{
            module:Provider,
            data:{mode:'dispatch',available:false,storage:'pending'}
        }
    };

    estuaries={};
    estuaryLoads={};
    displayMode='dispatch';

    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} value The value used by this operation.
     * @param {*} oldValue The old value used by this operation.
     */
    afterSetMounted(value,oldValue) {
        super.afterSetMounted(value,oldValue);
        let me = this;
        if (value && !me.listening) {
            me.listening = true;
            let actions    = me.getReference('actions'),
                  briefing = me.getReference('briefing');
            actions.snapshot=ShiftLedger.snapshot;
            briefing.snapshot=ShiftLedger.snapshot;
            me.observeConfig(ShiftLedger,'snapshot',snapshot=>{
                actions.set({snapshot});
                briefing.set({snapshot});
                if(me.breakwaterRoom)me.breakwaterRoom.live=snapshot;
                if(me.stormRoom)me.stormRoom.live=snapshot;
                Object.values(me.estuaries).forEach(chart=>chart.snapshot=snapshot);
            });
            me.observeConfig(ShiftLedger,'ready',available=>{me.setState({available});if(me.breakwaterRoom)me.breakwaterRoom.ready=available;if(me.stormRoom)me.stormRoom.ready=available});
            me.observeConfig(ShiftLedger,'storage',storage=>{me.setState({storage});if(me.breakwaterRoom)me.breakwaterRoom.storage=storage;if(me.stormRoom)me.stormRoom.storage=storage});
            me.setState({available:ShiftLedger.ready,storage:ShiftLedger.storage});
            ShiftLedger.restore(me.windowId).then(()=>me.setState({available:ShiftLedger.ready,storage:ShiftLedger.storage}));
            if(me.displayMode==='breakwater')me.ensureBreakwater();
            if(['stormglass','storm-wall'].includes(me.displayMode))me.ensureStorm();
            if(me.displayMode==='briefing'||me.displayMode==='chart')me.ensureEstuary(me.displayMode);
        }
    }

    /**
     * @summary Ensure breakwater for this shift desk.
     */
    async ensureBreakwater() {
        let me = this;

        let slot = me.getReference('breakwater-slot');
        if(!slot||me.breakwaterRoom||me.loadingBreakwater)return;
        me.loadingBreakwater=true;
        try {
            let {default:Room} = await me.trap(import('./BreakwaterRoom.mjs'));
            if(me.displayMode!=='breakwater')return;
            if(slot.items.length)slot.remove(slot.items[0],true);
            me.breakwaterRoom=slot.add({module:Room,active:true,live:ShiftLedger.snapshot,
                ready:ShiftLedger.ready,storage:ShiftLedger.storage,flex:1});
        } catch(error) {
            if(error!==Neo.isDestroyed&&!me.isDestroyed&&!slot.items.length)
                slot.add({module:Component,text:'The Breakwater room could not open. Dispatch and Field still work.'});
        } finally {if(!me.isDestroyed)me.loadingBreakwater=false}
    }

    /**
     * @summary Ensure estuary for this shift desk.
     * @param {*} mode The mode used by this operation.
     */
    async ensureEstuary(mode) {
        let me = this;

        let slot = me.getReference(mode==='briefing'?'brief-estuary-slot':'full-estuary-slot');
        if(!slot||me.estuaries[mode]||me.estuaryLoads[mode])return;
        me.estuaryLoads[mode]=true;
        try {
            let {default:Scene} = await me.trap(import('./EstuaryStage.mjs'));
            if(me.displayMode!==mode)return;
            if(slot.items.length)slot.remove(slot.items[0],true);
            me.estuaries[mode]=slot.add({module:Scene,cls:['estuary-stage',...(mode==='chart'?['full-estuary']:[])],
                compact:mode==='briefing',live:true,snapshot:ShiftLedger.snapshot,flex:1});
        } catch(error) {
            if(error!==Neo.isDestroyed&&!me.isDestroyed&&!slot.items.length)
                slot.add({module:Component,text:'The estuary chart could not open. Dispatch and Field still work.'});
        } finally {
            if(!me.isDestroyed)me.estuaryLoads[mode]=false;
        }
    }

    /**
     * @summary Ensure storm for this shift desk.
     */
    async ensureStorm() {
        let me = this;

        let slot = me.getReference('storm-slot');
        if(!slot||me.stormRoom||me.loadingStorm)return;
        me.loadingStorm=true;
        try {
            let {default:Room} = await me.trap(import('./StormRoom.mjs'));
            if(!['stormglass','storm-wall'].includes(me.displayMode))return;
            if(slot.items.length)slot.remove(slot.items[0],true);
            me.stormRoom=slot.add({module:Room,active:true,wall:me.displayMode==='storm-wall',live:ShiftLedger.snapshot,
                focusedStation:me.stormVisit??null,
                ready:ShiftLedger.ready,storage:ShiftLedger.storage,flex:1});
        } catch(error) {
            if(error!==Neo.isDestroyed&&!me.isDestroyed&&!slot.items.length)
                slot.add({module:Component,text:'The storm room could not open. Dispatch and Field still work.'});
        } finally {if(!me.isDestroyed)me.loadingStorm=false}
    }

    /**
     * @summary Focus station for this shift desk.
     * @param {*} station The station used by this operation.
     */
    focusStation(station) {
        let ids = {NJ:'j-oxy',SB:'s-dup',OE:'e-ref',MC:'m-sur',SW:'w-ins'};
        if (Object.hasOwn(ids,station)) this.getReference('actions')?.selectWork(ids[station]);
    }

    /**
     * @summary Focus storm visit for this shift desk.
     * @param {*} station The station used by this operation.
     */
    focusStormVisit(station) {
        let me = this;

        me.stormVisit=station;
        if(me.stormRoom)me.stormRoom.focusedStation=station;
    }

    /**
     * @summary Load dispatch board for this shift desk.
     */
    async loadDispatchBoard() {
        let me = this;

        let board = me.getReference('work-board');
        if (!board || me.loadingBoard || me.dispatchBoard) return;
        me.loadingBoard=true;
        if (board.items.length) board.remove(board.items[0],true);
        let status = board.add({module:Component,role:'status',cls:['shift-load'],text:'Opening the work-order board…'});
        try {
            let {default:Board} = await me.trap(import('./DispatchBoard.mjs'));
            let actions         = me.getReference('actions');
            me.dispatchBoard=board.add({module:Board,flex:1,selected:actions.selected});
            me.dispatchBoard.on('workSelected',({id})=>actions.selectWork(id),me);
            actions.on('workSelected',({id})=>{me.dispatchBoard.selected=id},me);
            board.remove(status,true);
        } catch(error) {
            if (error===Neo.isDestroyed || me.isDestroyed) return;
            status.text='The chart and grid did not load. The dispatch controls still work. Leave and reopen Desk to retry.';
        } finally {
            if (!me.isDestroyed) me.loadingBoard=false;
        }
    }

    /**
     * @summary Open archive for this shift desk.
     * @param {*} watch The watch used by this operation.
     */
    openArchive(watch) {
        let controls = this.getReference('actions');
        if (controls&&Number.isInteger(watch)&&watch>=1&&watch<=12) {
            controls.archiveNumber=watch;
            controls.position=null;
            if(controls.mounted) controls.renderControls();
        }
    }

    /**
     * @summary Pin field station for this shift desk.
     * @param {*} station The station used by this operation.
     */
    pinFieldStation(station) {
        let ids      = {NJ:'j-oxy',SB:'s-dup',OE:'e-ref',MC:'m-sur',SW:'w-ins'};
        let controls = this.getReference('actions');
        if (controls) controls.fieldVisitId=Object.hasOwn(ids,station)?ids[station]:null;
    }

    /**
     * @summary Show mode for this shift desk.
     * @param {*} mode The mode used by this operation.
     */
    showMode(mode) {
        let me = this;

        if(mode==='replay') {
            let controls = me.getReference('actions');
            if(controls) {controls.archiveNumber=null;controls.position=null}
        }
        me.displayMode=mode;
        me.setState({mode});
        let cards   = me.getReference('mode-cards'),
              board = me.getReference('work-board');
        if (cards) cards.layout.activeIndex=mode==='briefing'?0:mode==='signals'?2:mode==='chart'?3:mode==='breakwater'?4:mode==='breakwater-proof'?5:['stormglass','storm-wall'].includes(mode)?6:1;
        for(let [surface,chart] of Object.entries(me.estuaries))chart.live=surface===mode;
        if(mode==='briefing'||mode==='chart')me.ensureEstuary(mode);
        if(me.breakwaterRoom)me.breakwaterRoom.active=mode==='breakwater';
        if(mode==='breakwater')me.ensureBreakwater();
        if(me.stormRoom)me.stormRoom.set({wall:mode==='storm-wall',active:['stormglass','storm-wall'].includes(mode)});
        if(['stormglass','storm-wall'].includes(mode))me.ensureStorm();
        if (board) board.hidden=mode!=='dispatch';
        if (mode==='dispatch') me.loadDispatchBoard();
    }
}
export default Neo.setupClass(ShiftDesk);
