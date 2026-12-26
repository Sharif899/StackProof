# Security

StackProof is built so its security claims can be checked in code and tests,
not taken on trust.

## What is implemented

Passwords are hashed with scrypt and a per user salt. Session tokens are
random, shown once at login, and stored only as SHA 256 hashes. Sessions
expire and can be revoked one by one or all at once. Changing a password
revokes every other session. Disabled accounts lose access immediately.
Login spends the same hashing time whether or not the account exists, so
timing does not reveal registered emails.

Every database query that touches workspace data carries the tenant id, so a
valid id from another workspace returns not found instead of leaking data.
Role checks are explicit: viewers read, members write, admins manage members
and delete, owners grant admin and owner roles. A workspace cannot lose its
last active owner.

All SQL is parameterised. Sort columns, filter columns and search columns
come from fixed whitelists, never from raw client input. Request bodies are
size limited, must be JSON, reject unknown fields, and validate every field
with field level messages.

Every write appends an audit entry whose hash covers the previous entry hash
plus its own fields. Editing or deleting history breaks verification, and a
test proves the tamper is detected. Create calls accept idempotency keys so
retries never double write, and key reuse with a different body conflicts.

Responses carry security headers, request ids and one error envelope. Rate
limits protect the API generally and login attempts per address and email.
Logs carry ids and timings only, never tokens, passwords or bodies.

## Honest limits

Rate limit buckets live in one process. A deployment with several instances
needs a shared limiter. SQLite suits a single node service; a multi node
deployment needs a client server database. There is no email verification,
password reset mail flow or two factor authentication in this release, and
the README says so plainly. Transport encryption is the job of the reverse
proxy or platform in front of the service.

## Reporting

Open a GitHub issue with the word security in the title, without posting any
secret, token or personal data. A reproduction against the seeded demo data
is the fastest route to a fix.
