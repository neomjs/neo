# Tidewatch Dispatch Bridge

Open `/examples/tidewatch/` on the Engine development server. This example uses a synthetic watch in one browser profile, not a backend or cross-device synchronization.

1. Open **Route timeline** in a second window using the Dock header’s **pop out** action.
2. Drag **South Weir** five minutes to the right in **Crew schedule**, or choose any legal time in **Proposed South Weir slot UTC**. The filed 08:30 slot stays put.
3. Pop out **Crew schedule** with the draft open. Choose **File this move**. The opener’s **Visit board** and the detached Gantt both show the new filed slot at R1.
4. Stage another move and choose **Simulate external update** in the opener. The stale draft cannot file; discard it and try again from the current revision.

At phone width the same panes are tabs. Visit the Board with a draft open and return to the Scheduler before filing. The App Worker owns the only write boundary; the Scheduler, timeline and Board each read a projection.
