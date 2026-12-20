# Security

The controls as built. The threat model and requirements are in `requirements.md`.

## Supply chain and secrets

- **Dependabot** (`.github/dependabot.yml`) checks npm (the root lockfile covers every workspace) and
  GitHub Actions every Monday. A release must be 7 days old before it is proposed, matching the
  `min-release-age=7` cooldown used for local installs. Minor and patch updates arrive as one grouped PR
  per ecosystem; each major update is its own PR.
- **Dependabot security updates** are on, so a known-vulnerable dependency gets a PR outside the weekly
  schedule.
- **Secret scanning and push protection** are on for the repository (a repository setting, not a file).
  A push containing a recognised secret is rejected.
- GitHub Actions are pinned to commit SHAs and every workflow declares least-privilege `permissions:`.
