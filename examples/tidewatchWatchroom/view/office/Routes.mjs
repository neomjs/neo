export const groups=[
    ['operations','Operations',[
        ['workspace','Operations overview','Review live capacity, evidence and unresolved work.'],
        ['exceptions','Exception board','Acknowledge scheduling, evidence and equipment exceptions.'],
        ['crew-board','Crew capacity','Track qualifications, availability and committed minutes.'],
        ['access','Access register','Record station access holds and reopenings.'],
        ['forecast','Tide forecast','Compare scheduled visits with simulated access windows.']
    ]],
    ['field','Field',[
        ['field-inbox','Field inbox','See which visits are active on the handset.'],
        ['work-packets','Work packets','Review a station and check its departure brief.'],
        ['check-ins','Crew check-ins','Record actual crew progress against a dispatched visit.'],
        ['routes','Station routes','Compare launch and shore access across the district.'],
        ['debrief','Field debrief','Capture and close corrective actions.']
    ]],
    ['evidence','Evidence',[
        ['network','Station network','See telemetry coverage and last observations.'],
        ['signal-records','Paged signal register','Read every modeled and field record in a keyboard-friendly table.'],
        ['sample-register','Sample register','Trace a field reading to its station, crew and watch.'],
        ['paired-review','Paired evidence','Check the two-sample Fogline decision without guessing.'],
        ['calibration','Calibration','Record instrument offsets and local qualification decisions.'],
        ['data-gaps','Data gaps','Identify withheld readings excluded from usable evidence.']
    ]],
    ['assets','Assets and service',[
        ['inventory','Asset inventory','Inspect serials, stations, custody and holds.'],
        ['maintenance','Maintenance','Prioritize service work and confirm repair closure.'],
        ['parts','Parts inventory','Receive and issue counted spares with a reference.'],
        ['custody','Equipment custody','Record checkout and return; never lend held equipment.'],
        ['inspections','Inspections','File passing or failing condition reports for assets.']
    ]],
    ['governance','Governance',[
        ['review-inbox','Supervisor review','Accept a sealed watch or escalate a live concern.'],
        ['handoff-library','Handoff library','Find the active and archived handoff notes.'],
        ['run-comparison','Watch comparison','Compare cases by outcomes rather than route clicks.'],
        ['audit-log','Audit log','Search the joined decision trail for this exercise.'],
        ['controls','Control catalogue','Inspect guard requirements and which are met now.']
    ]]
];

export const officeRoutes=Object.fromEntries(groups.flatMap(([group,title,views])=>views.map(([id,label,description])=>
    [id,{id,label,description,group,groupTitle:title}])));
