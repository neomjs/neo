import WatchroomBase from '../../../src/core/Base.mjs';
/** Tidewatch shift exercise. All measurements, timings and operating rules are synthetic. */
/** @summary Owns the operations for Scenario. */
class Scenario extends WatchroomBase {
    static config = {
        /**
         * @member {String} className Fully qualified class name used by Neo and the stylesheet loader.
         */
        className: 'Neo.examples.tidewatchWatchroom.shift.Scenario'
    };

    /**
     * @summary fmt Time for this Watchroom module.
     * @param {*} n The n used by this operation.
     */
    static fmtTime(n) {return (String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0'))}

    /**
     * @summary definition for this Watchroom module.
     * @param {*} id The id used by this operation.
     */
    static definition(id=scenario) {
        if (!Object.hasOwn(definitions,id)) throw new RangeError('Unknown Tidewatch exercise.');
        return definitions[id];
    }
}
Neo.setupClass(Scenario);

export const {fmtTime, definition} = Scenario;

export const scenario = 'king-tide-1';
export const fogline = 'fogline-1';
export const breakwater = 'breakwater-1';
export const stormglass = 'stormglass-1';

export const crews = [
    {id:'tern', name:'Tern', role:'Cross-trained', skills:['probe','boat'], color:'mint'},
    {id:'heron', name:'Heron', role:'Shore team', skills:['probe','shore'], color:'amber'},
    {id:'murre', name:'Murre', role:'Survey launch', skills:['boat','survey'], color:'blue'}
];

export const missions = [
    {id:'j-oxy', station:'NJ', title:'Confirm oxygen recovery', skill:'probe', start:475, end:505, duration:12, reading:true},
    {id:'s-dup', station:'SB', title:'Collect duplicate marsh sample', skill:'shore', start:490, end:557, duration:16, reading:true},
    {id:'e-ref', station:'OE', title:'Validate reference buoy', skill:'boat', start:502, end:560, duration:18, reading:false},
    {id:'m-sur', station:'MC', title:'Survey creek outlet', skill:'survey', start:522, end:570, duration:16, reading:false},
    {id:'w-ins', station:'SW', title:'Inspect weir approach', skill:'shore', start:536, end:582, duration:14, reading:false}
];

export const disruptions = [
    {at:480, id:'tern-out', unavailable:'tern', title:'Tern’s launch is unavailable', detail:'Tern cannot accept new work. Its unstarted bookings need reassignment.'},
    {at:500, id:'sedge-close', access:{'s-dup':540}, title:'Sedge access closes early', detail:'The west transect closes at 09:00. Any unstarted visit that finishes later needs a new slot.'},
    {at:525, id:'jetty-watch', title:'North Jetty requires a handoff decision', detail:'Resolve on qualifying field evidence or explicitly carry the alert into the next watch.'}
];

const fogMissions = [
    {id:'j-oxy', station:'NJ', title:'Measure the disputed North Jetty reading', skill:'probe', start:480, end:523, duration:14, reading:true, instrument:'O2-17'},
    {id:'e-ref', station:'OE', title:'Take the independent Outer reference', skill:'boat', start:470, end:511, duration:12, reading:true, instrument:'O2-26'},
    {id:'s-dup', station:'SB', title:'Collect marsh control sample', skill:'shore', start:511, end:557, duration:16, reading:true},
    {id:'m-sur', station:'MC', title:'Recover the creek range marker', skill:'survey', start:514, end:576, duration:18, reading:false},
    {id:'w-ins', station:'SW', title:'Inspect weir access lights', skill:'shore', start:529, end:588, duration:14, reading:false}
];

const fogDisruptions = [
    {at:470,id:'murre-out',unavailable:'murre',title:'Murre cannot navigate the outer channel',
        detail:'The survey launch is held in fog. Only Tern can take the Outer reference now.'},
    {at:496,id:'sedge-fog',access:{'s-dup':538},title:'Sedge visibility closes the marsh route',
        detail:'Any marsh visit now has to return before 08:58.'},
    {at:525,id:'fog-report',title:'The next watch needs the paired-evidence decision',
        detail:'Clear only on two qualifying returned samples from different crews. If they disagree, carry the alert, not an average.'}
];

const waterMissions = [
    {id:'j-oxy',station:'NJ',title:'Confirm North Jetty oxygen',skill:'probe',start:475,end:520,duration:12,reading:true},
    {id:'s-dup',station:'SB',title:'Capture marsh control sample',skill:'shore',start:500,end:569,duration:16,reading:true,tideLimit:1.75},
    {id:'e-ref',station:'OE',title:'Validate reference buoy',skill:'boat',start:500,end:572,duration:18,reading:false},
    {id:'m-sur',station:'MC',title:'Survey creek outlet',skill:'survey',start:524,end:600,duration:16,reading:false},
    {id:'w-ins',station:'SW',title:'Inspect weir gates',skill:'shore',start:507,end:534,duration:20,reading:false}
];

const stormMissions = [
    {id:'j-oxy',station:'NJ',title:'Confirm North Jetty oxygen',skill:'probe',start:475,end:524,duration:12,reading:true},
    {id:'s-dup',station:'SB',title:'Take the Sedge control sample',skill:'shore',start:500,end:580,duration:20,reading:true},
    {id:'e-ref',station:'OE',title:'Read the Outer reference',skill:'boat',start:500,end:593,duration:20,reading:false},
    {id:'m-sur',station:'MC',title:'Recover the creek range marker',skill:'survey',start:520,end:596,duration:20,reading:false},
    {id:'w-ins',station:'SW',title:'Inspect the weir gates',skill:'shore',start:500,end:580,duration:25,reading:false}
];
const definitions = {
    [stormglass]:{
        id:stormglass,title:'Stormglass',number:'04',mission:stormMissions,crew:crews,
        start:475,end:620,handoffAt:580,evidence:'single',
        intro:'The estuary is about to split into seven possible mornings. Keep the Jetty pinned, compare weather and crew constraints, then find out which parts of your plan survive.',
        bookings:{
            'j-oxy':{crew:'tern',start:485,pinned:true},
            's-dup':{crew:'heron',start:540},
            'e-ref':{crew:'tern',start:530},
            'm-sur':{crew:'murre',start:540},
            'w-ins':{crew:'heron',start:510}
        },
        disruptions:[],
        stages:[
            ['Read the front','Compare seven named tide and wind paths. These are test cases, not probabilities.'],
            ['Make tradeoffs','Browse plans that keep bookings or reduce their risk. Adjust the assignment you actually want.'],
            ['Watch it break','Release a plan, then log the observed weather. Forecasts and facts are separate.'],
            ['Repair in motion','Preserve pinned and completed work. Pass the reason for every remaining change to the next watch.']
        ],
        proofTitle:'Decisions must survive contact',proofText:'Watch a simulated arrival turn a ready visit into one that needs replanning.'
    },
    [breakwater]:{
        id:breakwater,title:'Breakwater',number:'03',mission:waterMissions,crew:crews,
        start:475,end:610,handoffAt:560,evidence:'single',
        intro:'An early surge can cut off Sedge Marsh before a booked crew returns. Rehearse two responses against the same live watch before releasing one to dispatch.',
        bookings:{
            'j-oxy':{crew:'tern',start:485,pinned:true},
            's-dup':{crew:'heron',start:540},
            'e-ref':{crew:'murre',start:502},
            'w-ins':{crew:'heron',start:507}
        },
        disruptions:[],
        stages:[
            ['Hear the warning','Open Breakwater and advance the forecast crest without advancing the watch.'],
            ['See the collision','Compare the original plan with both responses on one shared time scale.'],
            ['Make a choice','Protect the marsh sample or keep the weir inspection. The Jetty pin stays put.'],
            ['Trace the decision','Release one plan. Check Desk, Field and Replay for the shared revision.']
        ],
        proofTitle:'Causality, not choreography',proofText:'The chart computes access from forecast height. A visit must finish inside access and the same crew cannot be in two places.'
    },
    [scenario]: {
        id:scenario,title:'King Tide',number:'01',mission:missions,disruptions,crew:crews,
        start:455,end:600,handoffAt:525,evidence:'single',
        intro:'The tide is rising. The North Jetty reading is suspect, two visits fight for the same crew, and the next watch needs a reason for every decision.',
        stages:[
            ['Dispatch','Start with North Jetty. Book the cross-trained crew, protect the visit, and advance to 08:00.'],
            ['Recover','A crew goes offline. Reassign without moving a pinned visit or double-booking a crew.'],
            ['Verify','Log a low reading and then a qualifying one. Return the crew before clearing the alert.'],
            ['Handoff','Complete or carry the remaining work with a reason. Seal the watch and replay the decision trail.']
        ],
        proofTitle:'Verify before clearing', proofText:'The latest handheld oxygen reading must reach 5.0 mg/L after a crew returns.'
    },
    [fogline]: {
        id:fogline,title:'Fogline',number:'02',mission:fogMissions,disruptions:fogDisruptions,crew:crews,
        start:455,end:610,handoffAt:525,evidence:'pair',pairTolerance:0.6,
        intro:'A fog bank has stranded the survey launch. North Jetty and the Outer reference tell different stories. Send two independent crews and decide whether the evidence is strong enough to clear the alert.',
        stages:[
            ['Separate','Use different crews for North Jetty and the Outer reference. Tern can do either job, but cannot provide both sides of the comparison.'],
            ['Recover','Murre is held at 07:50. Reassign the Outer visit and keep its remaining access window in view.'],
            ['Compare','Calibrate and check out the designated meter to each assigned crew. Return both crews; their last samples must each reach 5.0 mg/L and differ by no more than 0.6 mg/L.'],
            ['Decide','If the pair fails, explain why the alert stays open. Do not average away disagreement.']
        ],
        proofTitle:'Independent checks',proofText:'Two different crews, two returned visits, and a consistent pair of readings.'
    }
};

export const scenarioIds=[scenario,fogline,breakwater,stormglass];
