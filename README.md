# StackProof

![StackProof cover](assets/cover.webp)

StackProof is a TypeScript full stack reference platform by Sherif Olabode.
It is a real working product, not a demo shell: a tenant isolated project
and task service with authentication, role based access, idempotency keys,
rate limiting, a tamper evident audit chain, a light web console and a test
suite that drives the real server over HTTP. Everything runs on Node
builtins only, so there are no dependencies to install and no paid services
anywhere in the stack.

## Proof table

| Claim | Measured result |
| --- | --- |
| Production lines, tests and prose excluded | 4,367 |
| API source lines inside that total | 3,699 |
| Web console lines inside that total | 668 |
| Test lines, counted separately | 834 |
| Automated tests | 40 passing, 0 failing |
| API routes in the live catalogue | 38 |
| Runtime dependencies | 0 |
| Roles enforced | owner, admin, member, viewer |
| Demo seed | 4 users, 3 projects, 9 tasks, 2 comments |
| Audit chain after seed | valid, verified by command |

Line counts come from the built in counter, which counts non blank lines in
the source tree and the web console only. Run it yourself with the lines
command below. Full measurements and the second review record live in
RESULTS.md.

## What it does

Workspaces register with an owner account. Owners and admins add members
with roles. Members run projects, tasks and comments. Viewers read only.
Tasks move through checked status transitions, carry priority, assignee,
due date and estimate, and report overdue state. Lists support pagination,
search, filtering and whitelisted sorting. Statistics and global search are
computed from live rows at request time.

Writes are safe to retry with idempotency keys. Every write appends a hash
linked audit entry that can be verified by API or command line. The route
catalogue is generated from the live route table in OpenAPI style, so the
documentation cannot drift from the code.

## Run it

Node 22.5 or newer is required, because the platform uses the built in
SQLite module and native TypeScript type stripping. There is no build step
and nothing to install.

```bash
node src/cli.ts seed
node src/cli.ts serve
```

Then sign in with the seeded owner account
owner@northwind.example and the demo password StackProof2026, or register
your own workspace through the API. The seeded password is public demo data
for a local database only. Never reuse it anywhere real.

```bash
curl http://127.0.0.1:4173/api/health
curl http://127.0.0.1:4173/api/catalogue
npm test
node src/cli.ts verify
node src/cli.ts lines
node src/cli.ts routes
```

## Web console

The docs folder holds a light only web console. On GitHub Pages it runs in
demo mode with a working dataset in the browser: load the demo workspace,
create projects and tasks, move tasks across statuses, comment, search and
watch the audit chain grow. The Connect API button points the same console
at a live StackProof server with a bearer token you paste yourself.

## Architecture

| Layer | Choice | Why |
| --- | --- | --- |
| Language | TypeScript with erasable syntax only | Types checked by editors, run directly by Node |
| HTTP | Node built in server, hand written router | Every behaviour visible, nothing hidden in a framework |
| Storage | SQLite through the Node built in module | Real transactions, zero services to run |
| Auth | scrypt passwords, hashed random session tokens | Secrets never stored in plain text |
| Validation | Hand written field validators | Exact rules, field level error messages |
| Tests | Node test runner against the real server | No mocks, real HTTP on an ephemeral port |
| Console | Plain HTML, CSS and JavaScript | Light, fast, works on GitHub Pages |

Source layout: the store owns every query, routes own validation and role
checks, the HTTP layer owns headers, limits and the error envelope, and the
composition root wires it together for both the command line and the tests.

## Role relevance

This project demonstrates the daily work of a JavaScript and TypeScript full
stack developer: API design, authentication, authorisation, data modelling,
validation, pagination, error contracts, testing and a usable front end,
shipped as one coherent product. The same engineering habits carry to
senior Python work: explicit contracts, measured claims, honest limits and
tests that prove behaviour instead of asserting it. StackProof is an
independent portfolio project. It is not affiliated with, endorsed by or
built from any employer or assessment material.

## Honest limits

SQLite and in process rate limiting suit a single node deployment. Several
instances would need a shared database and a shared limiter. There is no
email verification, password reset mail flow or two factor authentication
yet. The catalogue describes routes and responses; request schemas are
enforced by validators in code rather than published as JSON schema.
Transport encryption belongs to the platform or reverse proxy in front of
the service. These limits are stated plainly so the claims above can be
trusted completely.

## Licence

MIT, copyright 2026 Sherif Olabode. See LICENSE and SECURITY.md.
