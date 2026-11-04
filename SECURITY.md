# Security policy

Vision holds finished customer videos and the records of who watched them. Treat any weakness as sensitive.

## Report a vulnerability

Do **not** open a public issue, pull request or discussion, and do not post details in a shared channel.

Contact the repository owner, Tony Walteur ([@mysticalsin](https://github.com/mysticalsin)), privately: send a message through the email address on the GitHub profile, or a direct message at Mantu. Include:

- what you found and where (URL, endpoint or file),
- the steps to reproduce it,
- what an attacker could do with it,
- your name, so the fix can be credited.

Please do not test against other people's screenings, and do not use real customer data. Test on a local server (`npm run e2e` or `npm run security:attack` start a throwaway one).

## What to expect

The owner confirms receipt, reproduces the problem, fixes it on a private branch, and tells you when it is deployed. Production deploys are done by admins only.

## What has been tested

Vision was penetration tested and hardened before its first deployment. Findings, fixes, retests and the risks that were accepted on purpose are in [docs/security/pentest-report.md](docs/security/pentest-report.md). The ASVS level 2 walk-through is in [docs/security/asvs-checklist.md](docs/security/asvs-checklist.md). The attack tests can be re-run with `npm run security:attack`.

## Secrets

Secrets live in Cloudflare Worker secrets and in git-ignored `.dev.vars*` files. If you find one in the repository or its history, report it the same way and do not reuse it. The owner will rotate it (see [docs/runbook.md](docs/runbook.md)).
