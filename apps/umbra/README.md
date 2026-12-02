# Umbra

Umbra is a shadow-sculpting studio. A single solid casts a cat when lit along one axis and a teapot when lit along the other. Each commission asks for a real cut in the solid while keeping the perpendicular shadow intact.

Open `/apps/umbra/index.html` on a running Neo development server. The **Commission book** offers two briefs. In the **Studio**, turn the sculpture, click the working plate to place the blade, and adjust its depth. The target comparison marks excess stock in rust and missing stock in blue. A preview is admissible when it improves the working plate and preserves every pinned cell.

**Open projection** brings up an instrument on the workbench. Drag its title bar more than halfway past the workspace edge and release to move it to a browser window. There you can keep the protected plate in view or choose **Follow turntable** and rotate the original desk from the second display. **Back to desktop** restores the same live instrument. The inline screens and sliders remain usable on a phone or with a single display.

Apply and undo affect the current desk's in-session draft. Saving a completed commission replaces that commission's signed proof on this device. The **Proof archive** validates and replays its cuts before offering to reopen it. Each commission has its own storage key.

Open **Try this tool** on a saved proof to run three different trial cuts. The calibrated cutter starts at the most frequently accepted depth in the demonstration. It and the reference cutter get the same marked bands, targets and four previews per trial. Each trial starts from the original blank. The results show where that particular rule helps or takes longer.

The app's geometry and print assets are generated locally from the measured cross sections in `model/stock.mjs`. Its native desktop transport uses a SharedWorker. No model service, sign-in or remote dataset is needed.
