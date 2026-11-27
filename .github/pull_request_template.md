## Summary

<!-- What changes, and why. One or two sentences. Link the issue if there is one. -->

## Screenshots

<!-- UI changes only: before and after, light and dark if the change touches colour. Use fictional data. Delete this section otherwise. -->

## How I checked it

<!-- Commands you ran, and what you saw. -->

## Checklist

- [ ] The branch is named `feat/`, `fix/`, `docs/`, `security/` or `test/` and the PR targets `main`
- [ ] `npm run typecheck`, `npm run lint` and `npm test` pass
- [ ] `npm run format:check` passes
- [ ] UI change: `npm run e2e` passes (Chromium and WebKit)
- [ ] Media service change: `uv run pytest` passes in `services/media`
- [ ] No secrets, real customer names or real personal data in the diff, screenshots or test data
- [ ] Docs updated if behaviour, commands or configuration changed
- [ ] Not deployed: only an admin deploys (see CONTRIBUTING.md)
