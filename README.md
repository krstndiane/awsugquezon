# AWS User Group Quezon website

Website and member registration for AWS User Group Quezon, a volunteer community in Quezon Province, Philippines.

[docs/BUILD_BRIEF.md](docs/BUILD_BRIEF.md) is the source of truth for scope, architecture and rules.

## Setup

You need Node.js 26 (26.3 or newer) and pnpm 10.

```bash
pnpm install --frozen-lockfile
pnpm test:e2e:install   # once, and after Playwright upgrades: downloads its Chromium
cp .env.example .env    # optional: nothing reads it yet
```

If a command reports `Cannot find package` after dependencies were added, delete every `node_modules` folder and install again. pnpm 10 sometimes misses a nested package when it updates an existing install.

## Commands

Run these from the repository root.

| Command             | What it does                                              |
| ------------------- | --------------------------------------------------------- |
| `pnpm dev`          | Starts the local servers; stop with Ctrl+C                |
| `pnpm build`        | Builds every package that has a build step                |
| `pnpm lint`         | ESLint                                                    |
| `pnpm format:check` | Checks formatting; `pnpm format` fixes it                 |
| `pnpm typecheck`    | TypeScript and Astro checks                               |
| `pnpm test`         | Vitest, files named `*.test.ts`                           |
| `pnpm test:e2e`     | Playwright, files named `*.spec.ts`, on a fresh web build |

`pnpm --filter @cloud-quezon/infra run synth` builds the AWS templates without an AWS account. [infra/README.md](infra/README.md) covers deployment, rollback, what to do if data is lost or damaged, and cost.

The web scripts turn off Astro telemetry and its automatic background mode, which would otherwise leave servers running when an AI agent starts them.

Browser tests use port 4399. Set `E2E_PORT` to run them in two worktrees at once.

## Folders

| Path                 | Contents                                     |
| -------------------- | -------------------------------------------- |
| `apps/web/`          | Astro site and organizer page                |
| `services/api/`      | Lambda handlers and domain logic             |
| `packages/contract/` | Shared schemas, types and `openapi.yaml`     |
| `content/`           | Page copy, email text and privacy notice     |
| `infra/`             | AWS CDK app                                  |
| `tests/`             | Integration, browser and accessibility tests |
| `docs/`              | Brief, status and runbook                    |

## Versions

- **Node.js 26**, in `.nvmrc`. It is the newest LTS line ([Node.js releases](https://nodejs.org/en/about/previous-releases)) and Lambda supports it as `nodejs26.x` ([Lambda runtimes](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html)). Checked December 31, 2026.
- **TypeScript 6.0**, not 7, because `typescript-eslint` and `@astrojs/check` do not support 7 yet.

Never commit secrets, real member data or a `.env` file.
