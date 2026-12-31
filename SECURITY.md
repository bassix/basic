# Reporting a vulnerability

Please report security problems privately. Do not put exploit details, credentials, personal data or production dumps in a public issue or pull request.

Use the private form on GitHub: [Report a vulnerability](https://github.com/bassix/basic/security/advisories/new), also found under **Security** in the repository. Only you and the maintainers see the report. You need an account on GitHub. If the form is not available, open an issue with the form “Idea or question” that says only “Please provide a private security reporting channel”. Wait for a private route before you share details. If you found the problem on a website built with basic, also tell the operator of that site privately.

Include the affected release or commit, the component, a small reproduction using synthetic data, the expected and actual behaviour, and the likely impact. Tell us whether the issue is already public. Remove secrets from attachments; if you exposed a credential, revoke or rotate it immediately rather than only deleting the message.

Maintainers will confirm receipt, investigate and agree on disclosure timing with the reporter. Please allow time to protect affected installations before public disclosure. There is no bug bounty.

## What happens with a report

We confirm receipt, look at critical reports first and publish a fix as soon as it is tested.

Fixes are published as a `vX.Y.Z` release; build-outs receive the notice through [UPGRADING.md](UPGRADING.md).

## Supported versions and updates

Report against the latest stable release where possible. Older releases and build-outs may need to update; there is no promise to backport every fix. Operators are responsible for applying security updates to the starter, dependencies and their deployment images. For a build-out, check `/.well-known/security.txt` for the operator's reporting contact if available. Keep dependency audits and the security CI jobs enabled. The detailed implementation rules are in [docs/security.md](docs/security.md).

## Before a repository becomes public

This part is for maintainers of basic and of projects built on it. basic itself publishes only the files of a release, checked by `bin/public-export.sh` ([release procedure](docs/release.md#publish-on-github)), and never the history of its development. Anyone who publishes a complete repository must check its history first. The project lead runs `bin/check/secret-scan.sh --all-history` from a complete clone containing every branch and tag, with the pinned gitleaks version from [docs/versions.md](docs/versions.md). The wrapper keeps findings redacted, includes all refs plus the checked-out commit and fails if history is shallow or the scanner is missing. Install it with `brew install gitleaks`, or use the upstream release installation instructions for your platform. The normal CI range check complements this publication scan.

Inspect historical filenames for private `.env`, `.accounts.json` and AI conversation logs as well as scanning content. The wrapper's account-file check is not a complete filename audit. A clean current tree does not prove a clean history. The lead owns the full-history scan, any credential rotation and any coordinated history rewrite; no rewrite is performed automatically. Publication remains the owner's decision.
