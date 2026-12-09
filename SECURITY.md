# Security Policy

## Reporting a vulnerability

Please **do not** open a public issue for a security problem.

Report it privately through GitHub's private vulnerability reporting on the
repository page (Security → Report a vulnerability). If that is unavailable,
open an issue without exploit details and ask the maintainer to arrange a
private channel. Include:

- What the issue allows an attacker to do
- Steps to reproduce, with a minimal project file if one is needed
- Affected version or commit
- Any suggested fix

You can expect an acknowledgement within a few days. Once a fix is ready, the
advisory is published alongside the release and you are credited unless you ask
otherwise.

## Scope

Scenvo is a client-side application. It has no server component, no accounts and
no telemetry. That shapes what is and is not a vulnerability here.

**In scope**

- Cross-site scripting through project files (`.scv`), file names, or media
  metadata
- Prototype pollution through imported JSON
- Denial of service through a crafted project, e.g. a document that hangs the
  canvas or exhausts memory on import
- Path or filename handling that could write outside the intended directory
- Dependency vulnerabilities that are actually reachable from the app

**Out of scope**

- The absence of authentication or access control. Scenvo is a local tool with
  no users; protecting a deployment is the operator's job, not the app's.
- Anyone with local access reading the IndexedDB contents of their own browser
- Self-XSS, or pasting hostile content into your own console
- Reports produced solely by an automated scanner without a working exploit
- Model providers' own security. If you connect a provider, its security posture
  is between you and them.

## Design notes relevant to security

These are deliberate trade-offs, not oversights:

- **Imported documents are treated as untrusted.** Everything from a `.scv` is
  validated with zod before it reaches application state. Unknown keys are
  stripped, array lengths are bounded by what the schema allows, and edges
  referencing missing nodes are dropped.
- **No HTML is ever injected.** Node content is rendered as text through React,
  never as raw markup, so a prompt containing script tags stays a string.
- **Media stays local.** Object URLs are page-scoped and are stripped before a
  document is serialised, so a saved file cannot reference another session's
  blobs.
- **No network calls by default.** The canvas release makes none. When the
  execution engine lands, providers are opt-in and explicitly configured.

## Supported versions

The project is pre-1.0. Security fixes land on `main` and in the latest release;
older snapshots are not patched.
