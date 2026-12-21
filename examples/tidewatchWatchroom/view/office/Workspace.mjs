import Component              from '../../../../src/component/Base.mjs';
import {replay}               from '../../shift/Shift.mjs';
import ShiftLedger            from '../../shift/ShiftLedger.mjs';
import {groups,officeRoutes}  from './Routes.mjs';
import {button,d,e,link,text} from './Ui.mjs';
import WorkspaceLogic         from './WorkspaceLogic.mjs';

/** @summary Owns the operations for Workspace. */

const loaders = {
    operations:()=>import('./Operations.mjs'),field:()=>import('./Field.mjs'),
    evidence:()=>import('./Evidence.mjs'),assets:()=>import('./Assets.mjs'),
    governance:()=>import('./Governance.mjs')
};

/**
 * @summary Presents the watch office and its decision workspaces.
 * @class Neo.examples.tidewatchWatchroom.view.office.Workspace
 */
class Workspace extends Component {
    static config={
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className:'Neo.examples.tidewatchWatchroom.view.office.Workspace',
        /**
         * @member {Array} cls CSS classes for this view.
         */
        cls:['tidewatch','office-workspace'],
        /**
         * @member {Array} domListeners Configures dom listeners for workspace.
         */
        domListeners:[
            {click:'onAction',delegate:'.office-action'},
            {input:'onField',delegate:'.office-field'},
            {change:'onField',delegate:'.office-field'}
        ],
        /**
         * @member {String} section Configures section for workspace.
         * @reactive
         */
        section_:'workspace'
    };

    loaded={};
    drafts={};
    formGeneration={};
    contextGeneration=0;
    recordContext=null;
    report='';
    reportError=false;
    selection={};
    lookups={};
    parameters={};
    navQuery='';

    /**
     * @summary Refreshes the visible projection when this view mounts.
     * @param {*} value The value used by this operation.
     * @param {*} oldValue The old value used by this operation.
     */
    afterSetMounted(value,oldValue) {
        super.afterSetMounted(value,oldValue);
        if (!value) return;
        this.openSection();
    }

    /**
     * @summary After set section for this workspace.
     */
    afterSetSection() {
        let me = this;

        me.report='';
        if (me.mounted) me.openSection();
    }

    /**
     * @summary Commit for this workspace.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.label The label used by this operation.
     * @param {*} options.command The command used by this operation.
     * @param {*} options.data The data used by this operation.
     */
    commit({label, command, data={}}) {
        let s = ShiftLedger.snapshot;
        return button({label,action: 'commit',attrs: {cls:['office-action','office-primary'],data:{action:'commit',command,
            revision:this.ledger?.snapshot.revision??0,watch:s.watch,shiftRevision:s.revision,exercise:s.scenario,...data}}});
    }

    /**
     * @summary Download watch for this workspace.
     * @param {*} watch The watch used by this operation.
     */
    async downloadWatch(watch) {
        let me = this;

        let ledger   = me.ledger, live=ShiftLedger.snapshot, archive=ShiftLedger.archiveEntry(watch);
        let snapshot = watch===live.watch?live:archive?replay({commands: archive.journal,limit: undefined,id: archive.scenario}):null;
        if(!snapshot?.handoff||(watch===live.watch&&ShiftLedger.storage!=='local')) {
            me.report='Only a saved, sealed handoff can be downloaded.';
            me.reportError=true;
            return;
        }
        try {
            let addon   = await me.trap(Neo.currentWorker.getAddon('FileDownload',me.windowId));
            let content = JSON.stringify({
                schema:'tidewatch.watch-report/1',simulation:true,watch,scenario:snapshot.scenario,
                handoff:snapshot.handoff,alert:snapshot.alert,revision:snapshot.revision,
                workOrders:Object.values(snapshot.tasks),decisions:snapshot.events,
                officeAudit:ledger.snapshot.audit.filter(row=>row.watch===watch&&row.exercise===snapshot.scenario)
            },null,2);
            await me.trap(addon.saveText({content,fileName:'tidewatch-watch-'+watch+'.json',mimeType:'application/json',windowId:me.windowId}));
            me.report='Handoff downloaded.';
            me.reportError=false;
        } catch(error) {
            if (error===Neo.isDestroyed||me.isDestroyed) return;
            me.report='The browser did not accept the handoff download.';
            me.reportError=true;
        }
    }

    /**
     * @summary Filter for this workspace.
     * @param {*} items The items used by this operation.
     * @param {*} current The current used by this operation.
     */
    filter(items,current) {
        return d('office-picks',...items.map(([value,label])=>button({label,action: 'filter',attrs: {data:{action:'filter',value},'aria-pressed':String(value===current)}})));
    }

    /**
     * @summary Form for this workspace.
     *
     * @param {Object} options Inputs for this operation.
     * @param {*} options.key The key used by this operation.
     * @param {*} options.command The command used by this operation.
     * @param {*} options.label The label used by this operation.
     * @param {*} options.fields The fields used by this operation.
     * @param {*} options.defaults The defaults used by this operation.
     */
    form({key, command, label, fields, defaults={}}) {
        let me = this;

        let draft = me.getDraft(key);
        for(let [name,value] of Object.entries(defaults)) if(!Object.hasOwn(draft,name)) draft[name]=value;
        return d('office-form',...fields.map(({key:name,label,type,options,attrs})=>{
            let id = me.id+'-'+key+'-'+name+'-'+me.contextGeneration+'-'+(me.formGeneration[key]??0);
            if (type==='select'&&!Object.hasOwn(draft,name)) draft[name]=options[0]?.[0]??'';
            return d('office-form-field',e({tag: 'label',cls: '',content: label,attrs: {for:id}}), type==='select'?
                e({tag: 'select',cls: 'office-field',content: options.map(([value,copy])=>e({tag: 'option',cls: '',content: copy,attrs: {value,selected:value===draft[name]}})),
                    attrs: {id,data:{field:name,form:key}}}):
                type==='textarea'?e({tag: 'textarea',cls: 'office-field',content: draft[name]??'',attrs: {id,rows:3,maxlength:240,data:{field:name,form:key}}}):
                    e({tag: 'input',cls: 'office-field',content: '',attrs: {id,type,value:draft[name]??'',maxlength:240,data:{field:name,form:key},...attrs}}));
        }),me.commit({label,command,data: {form:key}}));
    }

    /**
     * @summary Get draft for this workspace.
     * @param {*} id The id used by this operation.
     */
    getDraft(id) {
        return this.drafts[id]??(this.drafts[id]={});
    }

    /**
     * @summary On action for this workspace.
     * @param {Object} options Inputs for this operation.
     */
    async onAction({target,path}) {
        let me = this;

        let data = target?.data?.action?target.data:path?.find(row=>row.data?.action)?.data;
        if(!data) return;
        let {action,id,value,form} = data;
        if (action==='palette') {
            await me.switchPalette();
        } else if (action==='download-watch') {
            await me.downloadWatch(Number(id));
        } else if (action==='pick') {
            me.selection[me.section]=id;
            me.drafts={};
            me.report='';
        } else if (action==='filter') {
            me.lookups[me.section]=value;
        } else if(action==='parameter'&&WorkspaceLogic.allowed(me.section)) {
            let state = me.parameters[me.section]??(me.parameters[me.section]={});
            if(id!=='page') state.page='1';
            state[id]=value;
        } else if (action==='commit'&&me.ledger) {
            let draft  = form?me.getDraft(form):{};
            let result = me.ledger.commit({command: {
                type:data.command,id:draft.id??id,value:draft.value??value,
                detail:draft.detail??data.detail,actor:draft.actor??data.actor,
                expectedRevision:Number(data.revision)
            },watch: Number(data.watch),shiftRevision: Number(data.shiftRevision),exercise: data.exercise});
            me.report=result.detail;
            me.reportError=!result.ok;
            if (result.ok&&form) {me.drafts[form]={};me.formGeneration[form]=(me.formGeneration[form]??0)+1;}
        }
        if(!me.isDestroyed) me.paint();
    }

    /**
     * @summary On field for this workspace.
     * @param {Object} options Inputs for this operation.
     */
    onField({target,value}) {
        let me = this;

        let {field,form} = target.data??{};
        if (field==='office-route'&&WorkspaceLogic.allowed(value)) {
            Neo.Main.setRoute({value:'#/office/'+value,windowId:me.windowId});
        } else if (field==='office-nav-query') {
            me.navQuery=value;
            me.paint();
        } else if (field==='workspace-query') {
            me.lookups[me.section]=value;
            me.paint();
        } else if (field&&form) {
            me.getDraft(form)[field]=value;
        }
    }

    /**
     * @summary Open record for this workspace.
     * @param {*} section The section used by this operation.
     * @param {*} record The record used by this operation.
     */
    openRecord(section,record) {
        let me = this;

        if(!WorkspaceLogic.allowed(section)) section='workspace';
        let context = section+'/'+(record??'');
        if (context!==me.recordContext) {
            me.recordContext=context;
            me.contextGeneration++;
            me.drafts={};
            if (record) {
                me.selection[section]=record;
                if (section==='audit-log') me.lookups[section]=record;
            } else {
                delete me.selection[section];
                if (section==='audit-log') delete me.lookups[section];
            }
        }
        me.section=section;
        if (me.mounted) me.paint();
    }

    /**
     * @summary Open section for this workspace.
     */
    async openSection() {
        let me = this;

        let route = officeRoutes[me.section]??officeRoutes.workspace;
        me.paint();
        try {
            if (!me.ledger) {
                me.ledgerPromise??=import('../../office/OfficeLedger.mjs');
                let {default:ledger} = await me.trap(me.ledgerPromise);
                if (!me.ledger) {
                    me.ledger=ledger;
                    me.observeConfig(ledger,'snapshot',()=>me.paint());
                    me.observeConfig(ledger,'storage',()=>me.paint());
                    me.observeConfig(ShiftLedger,'snapshot',()=>me.paint());
                    me.observeConfig(ShiftLedger,'ready',()=>me.paint());
                    await me.trap(Promise.all([ledger.restore(),ShiftLedger.restore(me.windowId)]));
                }
            }
            if (!me.loaded[route.group]) {
                let loaded = await me.trap(loaders[route.group]());
                me.loaded[route.group]=loaded.views;
            }
            me.paint();
        } catch(error) {
            if (error===Neo.isDestroyed||me.isDestroyed) return;
            me.set({
                ledgerPromise: null,
                report       : 'This office view could not load. Use another section and return to try again.',
                reportError  : true
            });
            me.paint();
        }
    }

    /**
     * @summary Updates the rendered projection from the current inputs.
     */
    paint() {
        let me = this;

        if (!me.mounted||me.isDestroyed) return;
        let route  = officeRoutes[me.section]??officeRoutes.workspace, ledger=me.ledger, shift=ShiftLedger.snapshot,
              view = me.loaded[route.group]?.[route.id];
        let needle  = me.navQuery.trim().toLowerCase();
        let outline = groups.map(([group,title,views])=>[group,title,views.filter(([,label,description])=>
                !needle||[title,label,description].join(' ').toLowerCase().includes(needle))])
            .filter(([, ,views])=>views.length).map(([group,title,views])=>e({tag: 'section',cls: 'office-nav-group',content: [
            e({tag: 'h2',cls: 'eyebrow',content: title}),...views.map(([id,label])=>e({tag: 'a',cls: 'office-nav-link',content: label,attrs: {
                href:'#/office/'+id,'aria-current':id===route.id?'page':null
            }}))],attrs: {'data-group':group}}));
        let openContext = ledger&&ShiftLedger.ready&&ledger.storage!=='pending';
        let content     = openContext&&view?view({
            office:ledger.snapshot,shift,archives:ShiftLedger.archives,archive:watch=>ShiftLedger.archiveEntry(watch),route,
            picked:me.selection[route.id],query:me.lookups[route.id],params:me.parameters[route.id]??{},
            form:me.form.bind(me),commit:me.commit.bind(me),
            pick:(...args)=>me.pick(...args),filter:(...args)=>me.filter(...args),
            setParam:(id,value,label,attrs={})=>button({label,action: 'parameter',attrs: {data:{action:'parameter',id,value},...attrs}}),
            queryBox:(label='Search this view')=>d('office-query',e({tag: 'label',cls: '',content: label,attrs: {for:me.id+'-query'}}),
                e({tag: 'input',cls: 'office-field',content: '',attrs: {id:me.id+'-query',type:'search',value:me.lookups[route.id]??'',data:{field:'workspace-query'}}}))
        }):[text('Preparing this view…')];
        me.vdom.cn=[
            e({tag: 'header',cls: 'office-header',content: [d('office-identity',e({tag: 'strong',cls: '',content: 'TIDEWATCH'}),e({tag: 'span',cls: '',content: 'District operations'})),
                d('office-header-links',link({route: 'briefing',label: 'Briefing'}),link({route: 'shift',label: 'Dispatch'}),link({route: 'field',label: 'Field handset'}),link({route: 'signals',label: 'Signals'}),link({route: 'replay',label: 'Replay'})),
                button({label: 'Palette',action: 'palette',attrs: {cls:['office-action','office-palette'],'aria-label':'Switch light or dark palette'}})]}),
            d('office-layout',
                e({tag: 'nav',cls: 'office-navigation',content: [
                    d('office-nav-search',e({tag: 'label',cls: 'office-sr',content: 'Find a workspace view',attrs: {for:me.id+'-nav-search'}}),
                        e({tag: 'input',cls: 'office-field',content: '',attrs: {id:me.id+'-nav-search',type:'search',placeholder:'Find a view…',
                            value:me.navQuery,data:{field:'office-nav-query'}}})),
                    ...outline,!outline.length?text('No view matches.'):null
                ],attrs: {'aria-label':'Operations workspace'}}),
                e({tag: 'main',cls: 'office-content',content: [
                    d('office-mobile-route',e({tag: 'label',cls: '',content: 'Open a workspace view',attrs: {for:me.id+'-route'}}),
                        e({tag: 'select',cls: 'office-field',content: groups.map(([,title,views])=>
                            e({tag: 'optgroup',cls: '',content: views.map(([id,label])=>e({tag: 'option',cls: '',content: label,attrs: {value:id,selected:id===route.id}})),attrs: {label:title}})),
                            attrs: {id:me.id+'-route',data:{field:'office-route'}}})),

                    d('office-hero',d('',e({tag: 'span',cls: 'eyebrow',content: route.groupTitle}),e({tag: 'h1',cls: '',content: route.label}),text(route.description)),
                        d('office-ledger-meta',e({tag: 'strong',cls: '',content: 'WATCH '+shift.watch+' · OFFICE R'+(ledger?.snapshot?.revision??0)}),
                            text(ledger?.storage==='local'?'Saved locally':ledger?.storage==='saving'?'Saving…':
                                ledger?.storage==='session'?'Session only':ledger?.storage==='conflict'?'Save conflict':'Opening…'))),
                    ledger?.storage==='conflict'?text('A newer save already exists. Reopen to see the saved record; this session’s changes will not be recovered.','office-empty'):null,
                    e({tag: 'p',cls: 'office-result'+(me.reportError?' warning':'')+(me.report?'':' empty'),content: me.report,attrs: {role:'status','aria-atomic':'true'}}),
                    ...content
                ]})
            )
        ];
        me.update();
    }

    /**
     * @summary Pick for this workspace.
     * @param {*} items The items used by this operation.
     * @param {*} current The current used by this operation.
     */
    pick(items,current) {
        return d('office-picks',...items.map(([id,label])=>button({label,action: 'pick',attrs: {data:{action:'pick',id},'aria-pressed':String(id===current)}})));
    }

    /**
     * @summary Switch palette for this workspace.
     */
    async switchPalette() {
        let me = this;

        let host = me.parent;
        if(!host||me.changingPalette) return;
        me.changingPalette=true;
        let theme = host.getTheme().endsWith('-dark')?'neo-theme-neo-light':'neo-theme-neo-dark';
        try {
            if(await me.trap(host.loadTheme(theme))) host.theme=theme;
        } catch(error) {
            if (error!==Neo.isDestroyed&&!me.isDestroyed) {
                me.report='Could not load the alternate palette.';
                me.reportError=true;
            }
        } finally {me.changingPalette=false}
    }
}
export default Neo.setupClass(Workspace);
