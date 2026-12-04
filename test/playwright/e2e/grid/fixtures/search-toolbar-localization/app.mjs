import Button        from '../../../../../../src/button/Base.mjs';
import Catalog       from '../../../../../../src/localization/Catalog.mjs';
import Container     from '../../../../../../src/container/Base.mjs';
import GridContainer from '../../../../../../src/grid/Container.mjs';
import Model         from '../../../../../../src/data/Model.mjs';
import Store         from '../../../../../../src/data/Store.mjs';
import Viewport      from '../../../../../../src/container/Viewport.mjs';

const APP_NAME = 'SearchToolbarLocalizationFixture';

const ENGINE_DE_CATALOG = {
    'neo.grid.searchToolbar.case.label'              : 'Gg',
    'neo.grid.searchToolbar.case.tooltip'            : 'Groß-/Kleinschreibung beachten',
    'neo.grid.searchToolbar.chip.label'              : '{column}: {value}',
    'neo.grid.searchToolbar.chip.remove'             : 'Filter {column} entfernen',
    'neo.grid.searchToolbar.clear'                   : 'Filter zurücksetzen',
    'neo.grid.searchToolbar.query.label'             : 'Datensätze durchsuchen',
    'neo.grid.searchToolbar.query.placeholder'       : 'Datensätze suchen',
    'neo.grid.searchToolbar.refusal.remoteProjection': 'Suche benötigt lokal geladene Datensätze',
    'neo.grid.searchToolbar.refusal.treePopulation'  : 'Suche für Baumdaten nicht verfügbar',
    'neo.grid.searchToolbar.refusal.unavailable'     : 'Suche für diese Datensätze nicht verfügbar',
    'neo.grid.searchToolbar.refusal.unknownField'    : 'Das ausgewählte Suchfeld ist nicht mehr verfügbar',
    'neo.grid.searchToolbar.refusal.unsupportedField': 'Die ausgewählte Spalte kann nicht durchsucht werden',
    'neo.grid.searchToolbar.restriction'             : 'Anwendungsbeschränkung',
    'neo.grid.searchToolbar.restrictionField'        : 'Anwendungsbeschränkung: {column}',
    'neo.grid.searchToolbar.scope.all'               : 'Alle Datensatzfelder',
    'neo.grid.searchToolbar.scope.allHint'           : 'Alle Datensatzfelder umfasst Werte außerhalb dieser Tabelle',
    'neo.grid.searchToolbar.scope.columns'           : 'Tabellenspalten',
    'neo.grid.searchToolbar.scope.none'              : 'Keine Suchfelder',
    'neo.grid.searchToolbar.scope.notSearchable'     : '{column} (nicht durchsuchbar)',
    'neo.grid.searchToolbar.scope.recordField'       : 'Datensatzfeld: {field}',
    'neo.grid.searchToolbar.scope.searching'         : 'Suche in: {fields}',
    'neo.grid.searchToolbar.scope.searchingNone'     : 'keine',
    'neo.grid.searchToolbar.scope.selected'          : 'Ausgewählte Felder ({count})',
    'neo.grid.searchToolbar.scope.unnamedColumn'     : 'Unbenannte Spalte',
    'neo.grid.searchToolbar.status.disabled'         : 'Suche wurde von der Anwendung deaktiviert',
    'neo.grid.searchToolbar.status.enterTerm'        : 'Suchbegriff eingeben',
    'neo.grid.searchToolbar.status.noSearchableField': 'Kein Feld ist durchsuchbar'
};

const APP_FR_CATALOG = {
    'neo.grid.searchToolbar.case.label'         : 'Cc',
    'neo.grid.searchToolbar.case.tooltip'       : 'Respecter la casse',
    'neo.grid.searchToolbar.chip.label'         : '{column} : {value}',
    'neo.grid.searchToolbar.chip.remove'        : 'Supprimer le filtre {column}',
    'neo.grid.searchToolbar.clear'              : 'Effacer les filtres',
    'neo.grid.searchToolbar.query.label'        : 'Rechercher dans les enregistrements',
    'neo.grid.searchToolbar.query.placeholder'  : 'Rechercher des enregistrements',
    'neo.grid.searchToolbar.restriction'        : 'Restriction de l\'application',
    'neo.grid.searchToolbar.restrictionField'   : 'Restriction de l\'application : {column}',
    'neo.grid.searchToolbar.scope.all'          : 'Tous les champs',
    'neo.grid.searchToolbar.scope.allHint'      : 'Tous les champs inclut des valeurs hors de cette grille',
    'neo.grid.searchToolbar.scope.columns'      : 'Colonnes de la grille',
    'neo.grid.searchToolbar.scope.none'         : 'Aucun champ de recherche',
    'neo.grid.searchToolbar.scope.notSearchable': '{column} (non recherchable)',
    'neo.grid.searchToolbar.scope.recordField'  : 'Champ : {field}',
    'neo.grid.searchToolbar.scope.searching'    : 'Recherche dans : {fields}',
    'neo.grid.searchToolbar.scope.searchingNone': 'aucun',
    'neo.grid.searchToolbar.scope.selected'     : 'Champs sélectionnés ({count})',
    'neo.grid.searchToolbar.scope.unnamedColumn': 'Colonne sans nom'
};

Catalog.registerEngineCatalog('de', ENGINE_DE_CATALOG);

class FixtureRecordModel extends Model {
    static config = {
        className: 'SearchToolbarLocalizationFixture.RecordModel',
        fields   : [
            {name: 'id',      type: 'Int'},
            {name: 'state',   type: 'String'},
            {name: 'title',   type: 'String'},
            {name: 'summary', type: 'String'},
            {name: 'opened',  type: 'Date'}
        ]
    }
}
FixtureRecordModel = Neo.setupClass(FixtureRecordModel);

const FIXTURE_ROWS = [
    {id: 101, state: 'open',   title: 'Falcon',       summary: 'retry waits',  opened: new Date('2026-08-13T00:00:00Z')},
    {id: 102, state: 'closed', title: 'Falcon',       summary: 'retry needs',  opened: new Date('2026-09-01T00:00:00Z')},
    {id: 103, state: 'open',   title: 'falcon retry', summary: 'stale note',   opened: new Date('2026-09-14T00:00:00Z')},
    {id: 104, state: 'open',   title: 'Worker',       summary: 'Falcon retry', opened: new Date('2026-10-02T00:00:00Z')},
    {id: 105, state: 'open',   title: 'Queue',        summary: 'ordinary',     opened: new Date('2026-10-16T00:00:00Z')}
];

function ensureTestApi() {
    if (globalThis.__stlTestApi) {
        return
    }

    globalThis.__stlTestApi = {
        getState(tag) {
            const primaryRoot = Neo.getComponent(`stl-primary-${tag}`),
                  peerRoot    = Neo.getComponent(`stl-peer-${tag}`);

            if (!primaryRoot) {
                return null
            }

            const primaryProvider = primaryRoot.getLocaleProvider(),
                  peerProvider    = peerRoot?.getLocaleProvider() || null,
                  apps            = [...new Set(Object.values(Neo.apps || {}))].filter(a => a.name === APP_NAME);

            return {
                appCount             : apps.length,
                peerComponentCount   : peerProvider?.getComponentCount() ?? null,
                peerLocale           : peerProvider?.getLocale() ?? null,
                primaryComponentCount: primaryProvider?.getComponentCount() ?? 0,
                primaryLocale        : primaryProvider?.getLocale() ?? null,
                windowId             : primaryRoot.windowId
            }
        },
        setLocale(tag, locale) {
            const primaryRoot = Neo.getComponent(`stl-primary-${tag}`);

            if (!primaryRoot) {
                return false
            }

            primaryRoot.getLocaleProvider().locale = locale;
            return true
        },
        setOwnerState(tag, target, values) {
            const root = Neo.getComponent(`stl-${target}-${tag}`);

            if (!root) {
                return false
            }

            root.getLocaleProvider().set(values);
            return true
        },
        setPeerLocale(tag, locale) {
            const peerRoot = Neo.getComponent(`stl-peer-${tag}`);

            if (!peerRoot) {
                return false
            }

            peerRoot.getLocaleProvider().locale = locale;
            return true
        }
    }
}

export function onStart() {
    ensureTestApi();

    const windowId  = Neo.bootingWindowId,
          winConfig = Neo.windowConfigs?.[windowId] || Neo.config,
          params    = new URLSearchParams(winConfig.url?.search),
          tag       = params.get('tag') || 'A',
          override  = params.get('override') === '1',
          multiApp  = params.get('multiApp') === '1';

    const viewportItems = [{
        module        : Container,
        flex          : 1,
        id            : `stl-primary-${tag}`,
        layout        : {ntype: 'vbox', align: 'stretch', gap: '8px'},
        localeProvider: {
            catalogs: {
                'de-AT': {'neo.grid.searchToolbar.clear': 'Filter leeren (AT)'},
                fr     : APP_FR_CATALOG
            },
            locale: 'en'
        },
        items: [{
            module: GridContainer,
            flex  : 1,
            id    : `stl-grid-${tag}`,
            store : {
                module : Store,
                data   : FIXTURE_ROWS.map(row => ({...row})),
                filters: [
                    {ownerRole: 'application', property: 'state', value: 'open'},
                    {ownerRole: 'header-inline', property: 'title', operator: 'like', value: 'Falcon'}
                ],
                model  : FixtureRecordModel
            },
            columns: [
                {dataField: 'title',  text: 'Title',  width: 180},
                {dataField: 'state',  text: 'State',  width: 100},
                {dataField: 'opened', text: 'Opened', width: 140}
            ],
            searchToolbar: {
                id           : `stl-toolbar-${tag}`,
                i18nOverrides: override
                    ? {'neo.grid.searchToolbar.query.placeholder': 'Find bookings'}
                    : null
            }
        }]
    }];

    if (multiApp) {
        viewportItems.push({
            module        : Container,
            flex          : 1,
            id            : `stl-peer-${tag}`,
            layout        : {ntype: 'vbox', align: 'stretch', gap: '8px'},
            localeProvider: {
                catalogs: {
                    fr: APP_FR_CATALOG
                },
                locale: 'fr'
            },
            items: [{
                module: GridContainer,
                flex  : 1,
                id    : `stl-peer-grid-${tag}`,
                store : {
                    module: Store,
                    data  : FIXTURE_ROWS.map(row => ({...row})),
                    model : FixtureRecordModel
                },
                columns: [
                    {dataField: 'title', text: 'Title', width: 180},
                    {dataField: 'state', text: 'State', width: 100}
                ],
                searchToolbar: {
                    id: `stl-peer-toolbar-${tag}`
                }
            }]
        }, {
            module : Button,
            flex   : 'none',
            id     : `stl-unowned-${tag}`,
            text   : 'Unowned target',
            tooltip: 'Unowned tooltip'
        })
    }

    return Neo.app({
        name    : APP_NAME,
        windowId,
        mainView: {
            module : Viewport,
            id     : `stl-viewport-${tag}`,
            layout : {ntype: 'vbox', align: 'stretch', gap: '12px'},
            padding: 12,
            items  : viewportItems
        }
    })
}
