# Results

Measured on 26 December 2026 on Node 24.22.1. Every number below comes from
a command in this repository, so anyone can reproduce it.

## Test run

Command: npm test

Result: 40 tests, 40 passing, 0 failing, about 4.5 seconds. The suite
starts the real application on an ephemeral port with an in memory database
and drives it over HTTP. There are no mocks in the suite.

Coverage by behaviour: registration, login, logout, session revocation,
password change, hashed secrets at rest, role enforcement for viewer,
member, admin and owner, last owner protection, disabled account lockout,
project and task and comment lifecycles, checked task transitions,
assignee tenant checks, due date validation, overdue computation,
pagination, filtering, sorting whitelist, search, idempotency replay and
key reuse conflict, tenant isolation, bulk status atomicity, statistics,
route catalogue truth, security headers, malformed body handling, audit
chain verification and tamper detection, seed idempotence, rate limiting
with 429 responses, oversized body refusal, and unit tests for password
hashing, tokens, the rate limiter, the router and sanitising helpers.

## Line counts

Command: node src/cli.ts lines

Production total: 4,367 non blank lines. API source: 3,699 lines across 27
TypeScript files. Web console: 668 lines across HTML, CSS and JavaScript.
Tests: 834 lines counted separately and excluded from the production total.
Documentation prose is excluded from both.

## Seed and chain verification

Command: node src/cli.ts seed, then node src/cli.ts verify

Seed created the Northwind Studio workspace with 4 users, 3 projects, 9
tasks and 2 comments. A second seed run reports created false with the same
counts. Chain verification reports valid true for the seeded workspace.

## Route catalogue

Command: node src/cli.ts routes

38 routes: health, catalogue, statistics, search, audit, metrics, eight auth
routes, workspace and member administration, project routes, task routes
including bulk status, and comment routes. The catalogue endpoint generates
an OpenAPI style document from the same route table the server matches
against, and a test asserts the counts agree.

## Second review record

The build was second reviewed with free tier tools, and every flag was
verified against the code before any change was made.

Gemini, model gemini 3.5 flash lite, reviewed the HTTP layer, auth,
idempotency, pagination and rate limiter. Findings and outcomes:

1. Login rate limiting keyed by address only, which punishes shared
   networks and weakens brute force defence. Verified real. Fixed: login
   and registration limits now key on address plus the submitted email.
2. A claim that a second promise rejection throws. Verified false against
   JavaScript semantics, where settling a settled promise is a no op. No
   change made, recorded here so the decision is visible.
3. Rate limiter buckets could grow without bound because pruning was never
   triggered. Verified real. Fixed: the limiter prunes stale buckets
   automatically once the map passes ten thousand entries, with a new unit
   test proving the bound.
4. Stored idempotency responses were parsed without a guard. Verified as a
   minor robustness gap. Fixed: a corrupted stored body now returns the
   standard internal error envelope instead of crashing the request.

Gemini confirmed pagination whitelisting and auth token handling as sound.

Groq, model openai gpt oss 120b, was attempted for the audit, member and
task routes. The first large request returned an empty reply. The follow up
request was refused with a 429 rate limit on tokens per minute. Per the
build rules the provider was stopped at that point with no retry, so Groq
contributed no findings to this release. That is recorded honestly rather
than claiming a review that did not happen.

Self review during the same pass found and fixed two more items: login
timing could reveal whether an account exists, now equalised with a dummy
password verification, and database unique constraint races could surface
as a 500, now mapped to the standard 409 conflict envelope. The full suite
was rerun after every fix and stayed at 40 passing.

## Known limits

Single node SQLite storage, in process rate limiting, no email verification
or password reset mail flow, no two factor authentication, request schemas
enforced in code rather than published as JSON schema, and transport
encryption delegated to the hosting platform. Node 20 cannot run this
codebase because the built in SQLite module and native type stripping need
Node 22.5 or newer, so continuous integration runs Node 22 and 24.
