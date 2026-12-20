## Linked issue

Closes #<!-- issue number. Use `Refs #n` instead if the ticket needs user validation to close. -->

## What changed and why

<!-- Describe the diff as it now stands, not the route taken to it. -->

## Tests added first

<!-- The tests (or, for infrastructure, the proof) written before the code, and how each was seen to fail first. -->

- [ ] Tests were written before the code and failed first

## Test evidence

<!-- Paste the `npm run check` result with counts, or other measured evidence. Say what was not manually tested and how a human can check it. -->

## Deliberately left out

<!-- Anything scoped but not done. "None" if nothing. -->

## Security checklist

- [ ] Authorisation matrix: every new or changed endpoint has a row in the authorisation matrix test (or this PR adds no endpoint)
- [ ] Input limits: every request body is validated with the shared Zod schemas, with length and character caps (or this PR takes no input)
- [ ] No secrets in the repo, URLs or cookies; no new third-party scripts; any new dependency is justified above
- [ ] Any new GitHub Actions are pinned to commit SHAs and workflows declare least-privilege `permissions:`
