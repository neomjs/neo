# Tidewatch Watchroom

Operate a fictional estuary forecast from a shared Neo Dock. The full Watchroom is a separate example from the smaller [Dispatch Bridge](../tidewatch/); the bridge and its tutorial remain available.

- **Development:** `/examples/tidewatchWatchroom/`
- **Production after building examples:** `/dist/production/examples/tidewatchWatchroom/`

## Exercise the watch

1. Open `#/dock`, then choose **Start Stormglass exercise**. Drag the **South Weir** booking five minutes later. The proposed time changes, but the filed booking does not.
2. Enter a reason and detach **Crew schedule** into its own window. Check that the time and reason are still there. File the move from the detached pane; both windows should show R1. A separate desk can publish a newer plan while a draft is open; the older draft cannot then be filed.
3. For the field exercise, start with a clean browser profile. Open `#/stormglass`. Under **Start the Stormglass watch**, choose **Start Stormglass exercise**. Fill and publish the board, log the **Compound hit** observation, then **Shield the plan** and publish the repair. From the Dock select **Sedge Basin**. On `#/shift/SB` advance the clock to 08:20, dispatch the crew, and open the handset window. Record a sample on the field route, advance the desk clock to 08:40, and mark the crew returned on the handset. In the original window, the same Sedge Basin card moves to **Closed**.

The forecast and map are local fixtures. Simulated watch state lives in IndexedDB and is shared by same-origin windows in the same browser profile. The handset window demonstrates the mobile layout, not cross-device sync.
