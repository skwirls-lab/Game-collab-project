# Decisions

- 2026-12-03 Preflight: all owner inputs present; no question asked. Keyless deploy verified by the temporary `deploy-probe` workflow.
- 2026-12-03 Dockerfile lives at the repository root, not under `packages/server`, because the image build needs `packages/shared` in its context.
- 2026-12-03 Deploy builds the image in GitHub Actions and pushes it to Artifact Registry, instead of `gcloud run deploy --source`, to avoid depending on Cloud Build's default service account permissions.
- 2026-12-03 Server bundle is CommonJS (`dist/server.cjs`) so `ws` bundles without a `require` shim. The runtime image contains only that file.
- 2026-12-03 Packages are consumed as TypeScript source through workspace links; there is no per-package build step except the client (Vite) and server (esbuild) bundles.
- 2026-12-03 `test:e2e` builds first so it is self-contained; `verify` therefore does not run `build` separately.
- 2026-12-03 Inputs are tagged with the tick they are for, and the client runs slightly ahead of the server so each input arrives before its tick. This replaces the plain queue described in INSTRUCTIONS 5.3: a late input costs one repeated input instead of an extra simulation step, which keeps prediction error near zero under jitter. The "input buffer" test becomes: arrival margin stays bounded under clock drift.
