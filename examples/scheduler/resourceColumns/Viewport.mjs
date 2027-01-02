import Component       from '../../../src/component/Base.mjs';
import EventStore      from '../../../src/timeline/store/Events.mjs';
import JobModel        from './JobModel.mjs';
import Label           from '../../../src/component/Label.mjs';
import Scheduler       from '../../../src/scheduler/Container.mjs';
import Store           from '../../../src/data/Store.mjs';
import TechnicianModel from './TechnicianModel.mjs';
import ThemeSwitcher   from '../../../src/button/ThemeSwitcher.mjs';
import Toolbar         from '../../../src/toolbar/Base.mjs';
import Viewport        from '../../../src/container/Viewport.mjs';

const
    WEEK_DAYS = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27'],
    // Monday 08:00 on the axis calendar, when the working day starts, past the empty night
    OPEN_AT   = `${WEEK_DAYS[0]}T08:00:00Z`,
    // A day's plan letter: D a full day, A the morning, P the afternoon, B both halves as two jobs, - free
    SLOTS     = {A: [['08:00', '12:00']], B: [['08:00', '12:00'], ['12:30', '16:30']], D: [['08:00', '16:00']], P: [['12:30', '16:30']]},
    SKILLS    = {
        'Heat pumps': {barCls: 'neo-scheduler-bar-emerald', jobs: ['Install', 'Service', 'Check']},
        Electrical  : {barCls: 'neo-scheduler-bar-amber',   jobs: ['Charger', 'Panel', 'Inspect']},
        Plumbing    : {barCls: 'neo-scheduler-bar-violet',  jobs: ['Boiler', 'Leak', 'Drains']},
        Fiber       : {barCls: null,                        jobs: ['Hook-up', 'Splice', 'Cabinet']}
    };

// [name, skill, region, the week Monday to Friday]
const TEAM = [
    ['Amira Haddad',  'Heat pumps', 'Harbour',   'DDBDA'],
    ['Bruno Costa',   'Electrical', 'Old Town',  'A-P-A'],
    ['Chen Wei',      'Plumbing',   'Riverside', 'BDD-P'],
    ['Dara Nolan',    'Fiber',      'Hillside',  'P-A--'],
    ['Elif Yilmaz',   'Heat pumps', 'Old Town',  'DBDBD'],
    ['Felix Brandt',  'Electrical', 'Harbour',   'DA-PD'],
    ['Gita Rao',      'Plumbing',   'Hillside',  'A-A-A'],
    ['Hugo Martin',   'Fiber',      'Riverside', 'DDDA-'],
    ['Ines Duarte',   'Heat pumps', 'Hillside',  '-P-P-'],
    ['Jonas Weber',   'Electrical', 'Riverside', 'BBDDA'],
    ['Kofi Mensah',   'Plumbing',   'Harbour',   'P-DA-'],
    ['Lena Fischer',  'Fiber',      'Old Town',  'DDB-D'],
    ['Mateo Ruiz',    'Heat pumps', 'Riverside', 'A--P-'],
    ['Nadia Petrova', 'Electrical', 'Hillside',  'DD-DD'],
    ['Omar Farouk',   'Plumbing',   'Old Town',  'ABAPA'],
    ['Priya Nair',    'Fiber',      'Harbour',   '-A-D-'],
    ['Quinn Walsh',   'Heat pumps', 'Harbour',   'PDP-A'],
    ['Rosa Lindgren', 'Electrical', 'Riverside', '--A--'],
    ['Samir Kaya',    'Plumbing',   'Old Town',  'DBDBB'],
    ['Tara Byrne',    'Fiber',      'Hillside',  'A-PDA'],
    ['Umar Siddiqui', 'Heat pumps', 'Old Town',  'D-D-D'],
    ['Vera Novak',    'Electrical', 'Harbour',   'PA-AP'],
    ['Wim de Vries',  'Plumbing',   'Hillside',  'DDDD-'],
    ['Yara Salem',    'Fiber',      'Riverside', 'BD-A-']
];

const JOBS = TEAM.flatMap(([, skill, , week], techIndex) => [...week].flatMap((letter, day) =>
    (SLOTS[letter] || []).map(([from, to], part) => ({
        id        : `job-${techIndex + 1}-${day + 1}-${part + 1}`,
        endDate   : `${WEEK_DAYS[day]}T${to}:00Z`,
        resourceId: `tech-${techIndex + 1}`,
        skill,
        startDate : `${WEEK_DAYS[day]}T${from}:00Z`,
        title     : SKILLS[skill].jobs[(techIndex + day + part) % 3]
    }))
));

// Booked hours come from the jobs themselves, so the column cannot disagree with the bars
const HOURS = JOBS.reduce((hours, job) => {
    hours[job.resourceId] = (hours[job.resourceId] || 0) + (Date.parse(job.endDate) - Date.parse(job.startDate)) / 3.6e6;
    return hours
}, {});

/**
 * @summary A field-service week: four locked resource columns (name, skill, region, booked hours), each sortable,
 * beside the team's jobs.
 * @description Below 720px only the name column stays locked; the other three scroll with the timeline, through the
 * grid's `responsiveLockPolicy`. The plan opens at Monday 08:00 through the scheduler's creation-time
 * `viewStartDate` config, and re-opens there whenever the column layout changes.
 * @class Neo.examples.scheduler.resourceColumns.Viewport
 * @extends Neo.container.Viewport
 */
class FieldServiceViewport extends Viewport {
    static config = {
        className: 'Neo.examples.scheduler.resourceColumns.Viewport',
        cls      : ['fs-viewport'],
        layout   : {ntype: 'vbox', align: 'stretch'},
        items    : [{
            module: Toolbar,
            cls   : ['fs-toolbar'],
            flex  : 'none',
            items : [{
                module: Label,
                cls   : ['fs-title'],
                text  : 'Field service · week of 23 Nov'
            }, {
                module: Component,
                cls   : ['fs-legend'],
                vdom  : {
                    cn : Object.keys(SKILLS).map(skill => ({
                        tag : 'span',
                        cls : ['fs-legend-item', `fs-legend-${skill.toLowerCase().replace(/\s+/g, '-')}`],
                        text: skill
                    }))
                }
            }, '->', {
                module: Component,
                cls   : ['fs-hint'],
                vdom  : {
                    cn : [
                        {tag: 'span', cls: ['fs-hint-wide'],   text: 'Sort by Booked to see who has room'},
                        {tag: 'span', cls: ['fs-hint-narrow'], text: 'Swipe right for skill, region and booked hours'}
                    ]
                }
            }, {
                module: ThemeSwitcher
            }]
        }, {
            module      : Scheduler,
            barDraggable: false,
            barRenderer : (barDescriptor, {vdom}) => {
                const cls = SKILLS[barDescriptor.bar.skill]?.barCls;

                cls && vdom.cls.push(cls);
                return vdom
            },
            editable  : false,
            eventStore: {
                module: EventStore,
                model : JobModel,
                data  : JOBS
            },
            flex           : 1,
            majorTickStep  : 1,
            majorTickUnit  : 'day',
            reference      : 'scheduler',
            resizableBars  : false,
            resourceColumns: [
                {dataField: 'name',   text: 'Technician', width: 150, locked: 'start'},
                {dataField: 'skill',  text: 'Skill',      width: 110, locked: 'start'},
                {dataField: 'region', text: 'Region',     width: 100, locked: 'start'},
                {dataField: 'hours',  text: 'Booked',     width: 92,  locked: 'start', cellAlign: 'right', renderer: ({value}) => `${value} h`}
            ],
            responsiveLockPolicy: {
                breakpoints: [
                    {maxWidth: 720,    columns: {hours: null,    region: null,    skill: null}},
                    {maxWidth: 100000, columns: {hours: 'start', region: 'start', skill: 'start'}}
                ]
            },
            rowHeight: 44,
            store    : {
                module : Store,
                model  : TechnicianModel,
                sorters: [{property: 'name', direction: 'ASC'}],
                data   : TEAM.map(([name, skill, region], index) => ({
                    id   : `tech-${index + 1}`,
                    hours: HOURS[`tech-${index + 1}`] || 0,
                    name,
                    region,
                    skill
                }))
            },
            timeAxis: {
                end        : '2026-11-28',
                now        : '2026-10-01T00:00:00Z',
                pxPerMinute: 0.3,
                start      : WEEK_DAYS[0],
                tickStep   : 4,
                tickUnit   : 'hour',
                timeZone   : 'UTC'
            },
            // Opens the plan at Monday 08:00 once the body is measured; no app code waits for it
            viewStartDate: OPEN_AT
        }]
    }

    /**
     * @summary Re-opens the plan at Monday 08:00 whenever the column layout changes, including the narrow
     * breakpoint.
     * @description A layout change moves the timeline column within the scrolled content, so the date at the
     * left edge shifts while the scrollbar stands still. Re-writing `viewStartDate` cannot express that
     * re-open — writing the value the config already holds is a no-op — so the re-open commands the same
     * scroll the config delegates to, through `scrollToDate`. The initial open comes from the creation-time
     * `viewStartDate` config alone, with no app code waiting for a measurement.
     */
    onConstructed() {
        super.onConstructed();

        let scheduler = this.getReference('scheduler');

        if (scheduler) {
            this.observeConfig(scheduler.body, 'availableWidth', () => {
                scheduler.scrollToDate(OPEN_AT)
            })
        }
    }
}

export default Neo.setupClass(FieldServiceViewport);
