---
name: Flappy Cat frozen systems
description: Which Flappy Cat subsystems are locked and must not be changed without explicit user instruction.
---

## Frozen systems (do not modify)

- **Cat sprite rendering** — flood-fill background removal, rectangle-crop wing split (`wingCvsRef` / `bodyCvsRef`), all `drawCat()` logic.
- **Physics** — `GRAVITY = 19*FPS`, `FLAP_VELOCITY = -7.0*FPS`, terminal velocity 850 px/s, ceiling clamp at y < 10, first-tap 0.82× damping.
- **Collision box** — `CAT_RADIUS = 22`.
- **Rotation** — angle derived from velocity, clamped range, dead-state tilt.
- **Wing animation** — rectangle crop (`WN_X=0, WN_Y=0.22, WN_W=0.41, WN_H=0.55`), pivot (`WN_PX=0.41, WN_PY=0.495`), idle sine (1.25 Hz, ±0.16 rad), flap phase (0→1 over 0.27 s, `−sin(phase×π)×0.46` rad).

**Why:** User explicitly locked these after confirming they are finalized (2026-07-05).

**How to apply:** Any task touching `FlappyCat.tsx` must leave the above constants and logic untouched unless the user's message specifically calls out one of these systems by name.
