# Particle Sphere

Find it in **Create → Pattern → Particle Sphere**, or **Patch → Add effect → Particle Sphere**. Load a video or use the camera first. Move the pointer over the preview, or touch/drag on the preview, to push particles apart; they spring back when you move away.

An original implementation inspired by the visual motion of noel's [Don't touch me.](https://openprocessing.org/@noel/2812705). No sketch source code was copied.

- **Particles:** 1,000–14,000 surface points; lower for slower devices.
- **Point size:** changes dot weight.
- **Rotation:** signed speed, with zero to stop automatic rotation.
- **Disturbance / Pointer reach:** strength and area of repulsion; zero disturbance disables it.
- **Video relief:** pushes bright/dark areas outward/inward.
- **White / Video / Mint:** neutral point cloud, source colours, or mint tint.

The filter samples the current image chain, including upstream effects, and paints a black stage within the video bounds. Audio and hand sync use the existing numeric parameter controls. Saved Patch files include the new settings. Animation follows the app's rendering loop; it can keep moving while a source video is paused, like the other procedural effects.

Tests: `node --test tests/*.test.cjs`. Browser checked with sample video and Patch controls. Dense settings trade frame rate for detail; GPU instancing is a possible future optimization.

## Subject shape

**Shape → Subject** places particles at the features' original image coordinates, forming a live point portrait or silhouette. **Sphere** retains the original orb. New effects default to Subject; older seven-parameter patch files reopen as Sphere.

**Background separation** suppresses colours similar to the background. Auto estimates background colour from frame borders; Dark and Light choose fixed black/white backgrounds. Set separation to zero to retain the entire image. Use a plain contrasting background for a clean silhouette. This is a contrast-based 2.5D point cloud; cluttered backgrounds or clothing matching the background can require adjustment. It does not infer a semantic person mask or full 3D body geometry.

Image brightness drives **Video relief**, while **Rotation** introduces a subtle depth sway in Subject mode. Existing audio wires can modulate relief, rotation, point size, and separation. Pointer/touch repulsion and spring recovery work in both shapes.

## Person silhouette correction (2026-11-19)
Subject detection now defaults to PERSON (AI) using MediaPipe Tasks Vision 0.10.18 SelfieSegmenter. The existing `auto` background value selects person mode, retaining the ten-parameter save format. CONTRAST, DARK BG, and LIGHT BG remain available for non-person footage. Model inference uses a 256px sample of the current composition (matching orientation/crop and preserving upstream effects), at most once per 120ms; heavy upstream distortion can reduce recognition. Confidence masks are copied inside the result callback, resampled to particle UV space, and thresholded with Background separation. Subject white/mint opacity has a higher minimum so dark clothes remain legible.

Loading/error states show contrast preview, explicitly labeled. No-person results give an empty mask and a visible diagnostic, rather than presenting background as the person. Initial use downloads model/WASM from official CDN hosts; frames remain local. The task closes after five seconds without use or on page exit. Model-load errors require reload to retry. This is person segmentation, not arbitrary-object segmentation or 3D reconstruction.

Verified actual model initialization and detected synthetic figure in desktop browser; live camera not accessed. 22 tests pass, including mask orientation/threshold, inference throttle, transient result copying, empty scene, failed loads, and late-load disposal. Nicole's camera silhouette still needs visual verification.
