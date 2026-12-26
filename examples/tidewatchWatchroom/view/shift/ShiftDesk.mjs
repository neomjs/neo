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
         * @member {String} className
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
                    {module:Button,text:'Stormglass',route:'#/stormglass',cls:['shift-desktop-action'],bind:{ariaCurrent:data=>['stormglass','storm-wall'].includes(data.mode)?'page':null}},
                    {module:Button,text:'Dock',route:'#/dock'},
                    {module:Button,text:'Desk',route:'#/shift',bind:{ariaCurrent:data=>data.mode==='dispatch'?'page':null}},
                    {module:Button,text:'Field',route:'#/field',bind:{ariaCurrent:data=>data.mode==='field'?'page':null}},
                    {module:Button,text:'Open field window',cls:['shift-desktop-action'],handler:({component})=>Neo.Main.windowOpen({url:'#/field',windowId:component.windowId,windowName:'tidewatch-field',windowFeatures:'popup,width=410,height=850'})},
                    {module:ThemeSwitcher,cls:['shift-palette'],showText:false,useViewTransition:false}
                ]
            }]
        },{
            module:Container,
            reference:'mode-cards',
            flex:1,
            layout:{ntype:'card',activeIndex:0},
            items:[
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
                {module:Container,reference:'storm-slot',layout:{ntype:'vbox',align:'stretch'}}
            ]
        }],
        /**
         * @member {Object} layout Layout used by the child views.
         */
        layout   :{ntype:'vbox',align:'stretch'},
        /**
         * @member {Object} stateProvider
         */
        stateProvider:{
            module:Provider,
            data:{mode:'dispatch',available:false,storage:'pending'}
        }
    };

    displayMode='dispatch';

    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} value
     * @param {*} oldValue Previous config value.
     */
    afterSetMounted(value,oldValue) {
        super.afterSetMounted(value,oldValue);
        let me = this;
        if (value && !me.listening) {
            me.listening = true;
            let actions = me.getReference('actions');
            actions.snapshot=ShiftLedger.snapshot;
            me.observeConfig(ShiftLedger,'snapshot',snapshot=>{
                actions.set({snapshot});
                if(me.stormRoom)me.stormRoom.live=snapshot;
            });
            me.observeConfig(ShiftLedger,'ready',available=>{me.setState({available});if(me.stormRoom)me.stormRoom.ready=available});
            me.observeConfig(ShiftLedger,'storage',storage=>{me.setState({storage});if(me.stormRoom)me.stormRoom.storage=storage});
            me.setState({available:ShiftLedger.ready,storage:ShiftLedger.storage});
            ShiftLedger.restore().then(()=>me.setState({available:ShiftLedger.ready,storage:ShiftLedger.storage}));
            if(['stormglass','storm-wall'].includes(me.displayMode))me.ensureStorm();
        }
    }

    /**
     * @summary Import the storm pane once and mount it only while a storm route is active.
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
     * @param {String} station Station code in the exercise fixture.
     */
    focusStation(station) {
        let ids = {NJ:'j-oxy',SB:'s-dup',OE:'e-ref',MC:'m-sur',SW:'w-ins'};
        if (Object.hasOwn(ids,station)) this.getReference('actions')?.selectWork(ids[station]);
    }

    /**
     * @summary Retain the station for the lazy pane when reaching Stormglass by link.
     * @param {String} station Station code in the exercise fixture.
     */
    focusStormVisit(station) {
        let me = this;

        me.stormVisit=station;
        if(me.stormRoom)me.stormRoom.focusedStation=station;
    }

    /**
     * @summary Wire the lazy board to the existing selection rather than creating a second selection owner.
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
     * @summary Clear unknown station pins so the handset can return to active work.
     * @param {String} station Station code in the exercise fixture.
     */
    pinFieldStation(station) {
        let ids      = {NJ:'j-oxy',SB:'s-dup',OE:'e-ref',MC:'m-sur',SW:'w-ins'};
        let controls = this.getReference('actions');
        if (controls) controls.fieldVisitId=Object.hasOwn(ids,station)?ids[station]:null;
    }

    /**
     * @summary Keep the timeline and grid on the dispatch route only.
     * @param {*} mode Dispatch, field, or a Stormglass display mode.
     */
    showMode(mode) {
        let me = this;

        me.displayMode=mode;
        me.setState({mode});
        let cards   = me.getReference('mode-cards'),
              board = me.getReference('work-board');
        if (cards) cards.layout.activeIndex=['stormglass','storm-wall'].includes(mode) ? 1 : 0;
        if(me.stormRoom)me.stormRoom.set({wall:mode==='storm-wall',active:['stormglass','storm-wall'].includes(mode)});
        if(['stormglass','storm-wall'].includes(mode))me.ensureStorm();
        if (board) board.hidden=mode!=='dispatch';
        if (mode==='dispatch') me.loadDispatchBoard();
    }
}
export default Neo.setupClass(ShiftDesk);
