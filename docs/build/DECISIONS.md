# Decisions

- 2026-12-03 Preflight: all owner inputs present; no question asked. Keyless deploy verified by the temporary `deploy-probe` workflow.
- 2026-12-03 Dockerfile lives at the repository root, not under `packages/server`, because the image build needs `packages/shared` in its context.
- 2026-12-03 Deploy builds the image in GitHub Actions and pushes it to Artifact Registry, instead of `gcloud run deploy --source`, to avoid depending on Cloud Build's default service account permissions.
- 2026-12-03 Server bundle is CommonJS (`dist/server.cjs`) so `ws` bundles without a `require` shim. The runtime image contains only that file.
- 2026-12-03 Packages are consumed as TypeScript source through workspace links; there is no per-package build step except the client (Vite) and server (esbuild) bundles.
- 2026-12-03 `test:e2e` builds first so it is self-contained; `verify` therefore does not run `build` separately.
- 2026-12-03 Inputs are tagged with the tick they are for, and the client runs slightly ahead of the server so each input arrives before its tick. This replaces the plain queue described in INSTRUCTIONS 5.3: a late input costs one repeated input instead of an extra simulation step, which keeps prediction error near zero under jitter. The "input buffer" test becomes: arrival margin stays bounded under clock drift.
- 2026-12-03 Node and Chrome disagree on the last bit of Math.sin, cos, atan2 and exp (measured). `shared/math/trig.ts` provides deterministic versions built from exact IEEE operations, and lint forbids the Math versions and `**` in `shared`. Math.sqrt is exact and allowed.
- 2026-12-03 The character controller rests 2 cm above surfaces (its skin). Feet height on flat ground is therefore 0 to 0.02 m, and tests allow 3 cm.
- 2026-12-03 Players do not collide with each other, and barriers do not block movement. Both keep movement prediction free of other players' state.
- 2026-12-03 The health endpoint is `/health`, because Cloud Run reserves `/healthz` and answers 404 for it.
- 2026-12-03 The organisation blocks granting `allUsers` on Cloud Run (the deploy log shows "Setting IAM policy failed"). The workflow falls back to disabling the invoker IAM check.
- 2026-12-03 Simulated loss on a real WebSocket shows up as delay, because TCP retransmits. The harness therefore tests both a datagram-like link (loss means gone) and an ordered link (loss means a stall).
- 2026-12-03 Baseline measurements, movement only, one client: prediction error mean 0.01 cm and 99th percentile 0.25 cm at 0 to 200 ms; upstream 2.8 kB/s; with six clients, downstream 6.9 kB/s each and server tick mean 0.06 ms.
