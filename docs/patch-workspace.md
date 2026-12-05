# Patch workspace

Open **Patch** in the top toolbar. Opening it adopts the current active effects in their original render order. Closing the editor keeps the composition running; regular effect controls edit the same values.

- Add an effect with **+ Add effect**. New effects insert before Composition.
- Connect an image output, then an image input. Each image port accepts one wire. Replacing a connection detaches its previous wire. Loops and mismatched signal types are rejected.
- Only the image path from Video input to Composition renders. Disconnected effects stay available as nodes. Click a wire to remove it; keyboard users can focus it and press Enter or Delete.
- Select a node to edit its parameters, bypass it, remove it, or move it earlier/later in the chain. Removing a node reconnects its neighbours. Drag headers to position nodes; scroll to pan and use the zoom buttons.
- Connect one of the violet frequency outputs to an effect's audio port. Choose the numeric target, sensitivity, threshold, and release in the inspector. Each effect supports one audio mapping, using the existing audio engine. Upload an audio file directly on the Frequency bands node, then use its Play/Pause audio button to audition it. The Audio tab shares the same file and also offers microphone/video sources. Removing a modulation wire restores its parameter's baseline.
- Undo/redo cover Patch edits. Edits made independently through the regular controls do not create Patch history entries.
- Save/Open file round-trip image connections, positions, effect parameter values, bypass states, and audio mappings. Browser storage also retains the latest saved edit, available through **Restore saved** after a reload. Media files must be loaded separately.

This first version is one ordered image chain, with one instance of each effect. Parallel image branches, mixers, independent duplicate effects, and timeline/hand/mask nodes are not implemented. Existing timeline, hand tracking, and scene layer controls remain separate. GPU effects require WebGL2; the ordinary CPU fallbacks remain available where the engine provides them. Alternating CPU and GPU nodes costs more than grouping consecutive GPU nodes.

Validation: `node --test tests/hod-patch.test.cjs` checks graph transactions, render order across CPU/GPU passes, baseline restoration, and invalid imports. Browser checks cover sample-video playback, audio source selection, port connections, ordering/undo, saved-patch restoration, and responsive layouts.

## Focused workspace (2026-11-19)
Opening Patch now hides both auxiliary panels and the timeline. Source and Effects buttons reopen existing panels as temporary drawers; closing Patch returns to the normal editor. The preview divider supports pointer dragging or Arrow Up/Down and Home/End when focused. Expand graph hides the preview. Timeline toggles the existing timeline below the graph, with a smaller preview to preserve editing space. Layout code is isolated in hod-patch-layout.js; it does not change graph execution or recording dimensions. Effect settings remain in the selected-node inspector; source/tracking settings still use the optional Source drawer.

Verified on desktop with synthetic video: drawer open/close, video upload, effect insertion, keyboard resize, graph expansion, timeline toggle, and return to regular editor. Existing 18 tests pass. Responsive CSS is included; phone interaction has not been manually verified for this layout pass.

## Preview framing correction (2026-11-19)
The Patch preview previously scaled the whole viewport canvas, including unused margins, making portrait subjects tiny. New hod-patch-preview.js displays a live copy cropped to the current video rectangle, clamped to actual composition pixels. Fit preserves that frame; Fill uses a centered crop; Focus preview expands the viewer until Back to Patch or Escape. Recording/source dimensions remain unchanged. Pointer events map through the display framing into the original particle canvas. Desktop/narrow 795px browser verified Fit, Fill, Focus, Escape with synthetic figure. Geometry tests cover portrait fit and Fill pointer-coordinate inversion; total24 tests pass. Display preview excludes effects outside the video rectangle; exported full canvas is unchanged.
