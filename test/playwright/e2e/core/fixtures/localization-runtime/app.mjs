import Catalog       from '../../../../../../src/localization/Catalog.mjs';
import Component     from '../../../../../../src/component/Base.mjs';
import Container     from '../../../../../../src/container/Base.mjs';
import GridContainer from '../../../../../../src/grid/Container.mjs';
import Model         from '../../../../../../src/data/Model.mjs';
import Store         from '../../../../../../src/data/Store.mjs';
import Viewport      from '../../../../../../src/container/Viewport.mjs';

const PRIMARY_APP_NAME   = 'LocalizationRuntimeFixture',
      COMPANION_APP_NAME = 'LocalizationRuntimeFixture.companion',
      FIXTURE_DEFAULTS   = {
          'fixture.bookings.count': {
              context: 'Booking count displayed in the fixture header',
              default: {
                  one  : '{count} booking',
                  other: '{count} bookings'
              }
          },
          'fixture.heading': {
              context: 'Primary workspace heading identifying app tag',
              default: 'Workspace {tag}'
          },
          'fixture.heading.aria': {
              context: 'Accessible label for primary workspace heading',
              default: 'Workspace region {tag}'
          },
          'fixture.movable': {
              context: 'Visible label on the cross-window movable card',
              default: 'Movable panel'
          },
          'fixture.movable.aria': {
              context: 'Accessible name for the cross-window movable card',
              default: 'Movable panel region'
          },
          'fixture.static.label': {
              context: 'Static-ancestor diagnostic test leaf',
              default: 'Static leaf'
          },
          'fixture.status.active': {
              context: 'Active booking row status badge',
              default: 'Active: {name}'
          },
          'fixture.status.aria': {
              context: 'Accessible label for booking row status badge',
              default: 'Status for {name}'
          },
          'fixture.status.pending': {
              context: 'Pending booking row status badge',
              default: 'Pending: {name}'
          }
      },
      FIXTURE_CATALOGS   = {
          de: {
              'fixture.bookings.count': {
                  one  : '{count} Buchung',
                  other: '{count} Buchungen'
              },
              'fixture.heading'       : 'Arbeitsbereich {tag}',
              'fixture.heading.aria'  : 'Arbeitsbereichsregion {tag}',
              'fixture.movable'       : 'Bewegliches Panel',
              'fixture.movable.aria'  : 'Bewegliche Panelregion',
              'fixture.status.active' : 'Aktiv: {name}',
              'fixture.status.aria'   : 'Status für {name}',
              'fixture.status.pending': 'Ausstehend: {name}'
          },
          'de-AT': {
              'fixture.heading': 'Werkstatt {tag}'
          },
          'fr-CA': {
              'fixture.bookings.count': {
                  many : '{count} de réservations',
                  one  : '{count} réservation',
                  other: '{count} réservations'
              },
              'fixture.heading'     : 'Espace {tag}',
              'fixture.heading.aria': 'Région espace {tag}',
              'fixture.movable'     : 'Panneau mobile',
              'fixture.movable.aria': 'Région panneau mobile'
          }
      };

Catalog.registerDefaults(FIXTURE_DEFAULTS, 'LocalizationRuntimeFixture');

function hasAnyI18nKey(value) {
    if (!value || typeof value !== 'object') {
        return false
    }

    if (Array.isArray(value)) {
        return value.some(item => hasAnyI18nKey(item))
    }

    if (Object.hasOwn(value, 'i18n')) {
        return true
    }

    return Object.values(value).some(child => hasAnyI18nKey(child))
}

function installPayloadAudit() {
    if (globalThis.__locPayloadAuditInstalled) {
        return
    }

    globalThis.__locPayloadAuditInstalled = true;
    globalThis.__locDiagnostics           = [];
    globalThis.__locPayloadAudit          = {
        createCalls     : 0,
        leakedInCreate  : 0,
        leakedInUpdate  : 0,
        updateBatchCalls: 0
    };

    const helper          = Neo.vdom.Helper,
          origCreate      = helper.create.bind(helper),
          origUpdateBatch = helper.updateBatch.bind(helper);

    helper.create = opts => {
        globalThis.__locPayloadAudit.createCalls++;
        if (hasAnyI18nKey(opts?.vdom)) {
            globalThis.__locPayloadAudit.leakedInCreate++
        }
        return origCreate(opts)
    };

    helper.updateBatch = batchData => {
        globalThis.__locPayloadAudit.updateBatchCalls++;
        if (hasAnyI18nKey(batchData)) {
            globalThis.__locPayloadAudit.leakedInUpdate++
        }
        return origUpdateBatch(batchData)
    };

    globalThis.__locTestApi = {
        destroyGrid(tag) {
            const grid = Neo.getComponent(`loc-grid-${tag}`);
            grid && !grid.isDestroyed && grid.destroy(true);
            return true
        },
        getState(tag) {
            const root     = Neo.getComponent(`loc-root-${tag}`),
                  provider = root?.getLocaleProvider?.();

            return {
                componentCount : provider?.getComponentCount?.() ?? -1,
                componentIds   : provider?.getComponents?.().map(c => c.id) ?? [],
                componentNtypes: provider?.getComponents?.().map(c => c.ntype) ?? [],
                diagnostics    : globalThis.__locDiagnostics.slice(),
                globalLocale   : Neo.config.locale,
                hasVdomWorker  : Boolean(Neo.config.useVdomWorker),
                lang           : root?.lang ?? null,
                locale         : provider?.getLocale?.() ?? null,
                payloadAudit   : {...globalThis.__locPayloadAudit},
                windowId       : root?.windowId ?? null
            }
        },
        moveCardToPrimary(tag) {
            const card = Neo.getComponent('loc-movable-card'),
                  dock = Neo.getComponent(`loc-dock-${tag}`);

            if (!card || !dock) {
                return false
            }

            dock.add(card);
            return true
        },
        rerenderMovedCard() {
            const card = Neo.getComponent('loc-movable-card');

            if (!card || card.isDestroyed) {
                return false
            }

            card.cls = ['loc-movable-card', 'loc-rerendered'];
            return true
        },
        setLocale(tag, locale) {
            const root     = Neo.getComponent(`loc-root-${tag}`),
                  provider = root?.getLocaleProvider?.();

            if (!provider) {
                return false
            }

            provider.locale = locale;
            return true
        }
    }
}

class BookingRowModel extends Model {
    static config = {
        className: 'LocalizationRuntimeFixture.BookingRowModel',
        fields   : [{
            name: 'id',
            type: 'Integer'
        }, {
            name: 'name',
            type: 'String'
        }, {
            name: 'status',
            type: 'String'
        }]
    }
}
BookingRowModel = Neo.setupClass(BookingRowModel);

function createGridConfig(tag) {
    const data = [];

    for (let i = 1; i <= 80; i++) {
        data.push({
            id    : i,
            name  : `Guest ${i}`,
            status: i % 2 === 0 ? 'pending' : 'active'
        })
    }

    return {
        module    : GridContainer,
        bodyConfig: {bufferRowRange: 2},
        height    : 260,
        id        : `loc-grid-${tag}`,
        rowHeight : 36,
        width     : 640,
        store     : {
            module: Store,
            data,
            model : BookingRowModel
        },
        columns: [{
            dataField: 'name',
            text     : 'Guest',
            width    : 200
        }, {
            dataField: 'status',
            text     : 'Status',
            width    : 320,
            renderer({record}) {
                return {
                    tag : 'span',
                    cls : ['loc-status-badge'],
                    data: {recordName: record.name},
                    i18n: {
                        text        : `fixture.status.${record.status}`,
                        'aria-label': 'fixture.status.aria',
                        params      : {name: record.name}
                    }
                }
            }
        }]
    }
}

export function onStart() {
    installPayloadAudit();

    const windowId   = Neo.bootingWindowId,
          winConfig  = Neo.windowConfigs?.[windowId] || Neo.config,
          params     = new URLSearchParams(winConfig.url?.search),
          mode       = params.get('mode') || 'primary',
          tag        = params.get('tag') || 'A',
          dirParam   = params.get('dir'),
          withGrid   = params.get('grid') === '1',
          withStatic = params.get('staticProbe') === '1';

    if (mode === 'companion') {
        const ownerWindowId = params.get('ownerWindowId'),
              ownerApp      = Neo.apps?.[ownerWindowId],
              parentProv    = ownerApp?.mainView?.getLocaleProvider?.() || null;

        return Neo.app({
            name    : COMPANION_APP_NAME,
            windowId,
            mainView: {
                module        : Viewport,
                cls           : ['loc-companion-viewport'],
                id            : 'loc-root-companion',
                layout        : {ntype: 'vbox', align: 'stretch'},
                localeProvider: {
                    diagnosticHandler: d => globalThis.__locDiagnostics.push(d),
                    parent           : parentProv
                },
                items: [{
                    module: Component,
                    cls   : ['loc-heading'],
                    id    : 'loc-heading-companion',
                    vdom  : {
                        tag : 'h1',
                        i18n: {
                            text        : 'fixture.heading',
                            'aria-label': 'fixture.heading.aria',
                            params      : {tag: 'Companion'}
                        }
                    }
                }, {
                    module: Component,
                    cls   : ['loc-movable-card'],
                    id    : 'loc-movable-card',
                    vdom  : {
                        tag: 'article',
                        cn : [{
                            tag : 'span',
                            cls : ['loc-movable-text'],
                            i18n: {
                                text        : 'fixture.movable',
                                'aria-label': 'fixture.movable.aria'
                            }
                        }]
                    }
                }]
            }
        })
    }

    const items = [{
        module: Component,
        cls   : ['loc-heading'],
        id    : `loc-heading-${tag}`,
        vdom  : {
            tag : 'h1',
            i18n: {
                text        : 'fixture.heading',
                'aria-label': 'fixture.heading.aria',
                params      : {tag}
            }
        }
    }, {
        module: Component,
        cls   : ['loc-count'],
        id    : `loc-count-${tag}`,
        vdom  : {
            tag : 'p',
            i18n: {
                text  : 'fixture.bookings.count',
                params: {count: 2}
            }
        }
    }, {
        module       : Component,
        cls          : ['loc-override'],
        i18nOverrides: {'fixture.heading': `Pinned ${tag}`},
        id           : `loc-override-${tag}`,
        vdom         : {
            tag : 'span',
            i18n: {
                text  : 'fixture.heading',
                params: {tag}
            }
        }
    }, {
        module: Component,
        cls   : ['loc-plain-sibling'],
        id    : `loc-plain-${tag}`,
        text  : `Untranslated ${tag}`
    }, {
        module: Container,
        cls   : ['loc-dock'],
        id    : `loc-dock-${tag}`,
        layout: {ntype: 'vbox', align: 'stretch'}
    }];

    if (withStatic) {
        items.push({
            module: Component,
            id    : `loc-static-probe-${tag}`,
            vdom  : {
                tag   : 'div',
                static: true,
                cn    : [{
                    tag : 'span',
                    id  : `loc-static-leaf-${tag}`,
                    i18n: {text: 'fixture.static.label'}
                }]
            }
        })
    }

    if (withGrid) {
        items.push(createGridConfig(tag))
    }

    return Neo.app({
        name    : PRIMARY_APP_NAME,
        windowId,
        mainView: {
            module        : Viewport,
            cls           : [`loc-primary-viewport-${tag}`],
            dir           : dirParam || null,
            id            : `loc-root-${tag}`,
            layout        : {ntype: 'vbox', align: 'stretch'},
            localeProvider: {
                catalogs         : FIXTURE_CATALOGS,
                diagnosticHandler: d => globalThis.__locDiagnostics.push(d),
                locale           : 'en'
            },
            items
        }
    })
}
