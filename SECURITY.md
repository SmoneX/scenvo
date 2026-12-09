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

Scenvo is a client-side application. It has no application server, no accounts
and no telemetry. That shapes what is and is not a vulnerability here.

**In scope**

- Cross-site scripting through project files (`.scv`), file names, or media
  metadata
- Prototype pollution through imported JSON
- Denial of service through a crafted project, e.g. a document that hangs the
  canvas or exhausts memory on import
- Path or filename handling that could write outside the intended directory
- Dependency vulnerabilities that are actually reachable from the app

**Out of scope**

- The absence of authentication or access control. Scenvo has no account system;
  protecting a deployment, including the LAN exposure described below, is the
  operator's job, not the app's.
- Anyone with local access reading the IndexedDB contents of their own browser
- Self-XSS, or pasting hostile content into your own console
- Reports produced solely by an automated scanner without a working exploit
- Model providers' own security. If you connect a provider, its security posture
  is between you and them.

## Design notes relevant to security

These are deliberate trade-offs, not oversights:

- **Imported documents are treated as untrusted.** Everything from a `.scv` is
  validated with zod before it reaches application state. Unknown keys are
  stripped, schema violations are rejected, and edges referencing missing nodes
  are dropped.
- **No HTML is ever injected.** Node content is rendered as text through React,
  never as raw markup, so a prompt containing script tags stays a string.
- **Media stays local.** Media bytes live in IndexedDB. `previewUrl` and
  `maskPreviewUrl` are page-scoped object URLs: they are dropped on save and on
  import, then rebuilt from the local asset store. A shared project file cannot
  make the app fetch a remote URL.
- **No external network calls by default.** Scenvo polls the ComfyUI backend you
  configure — `127.0.0.1:8188` unless changed — for reachability and queue
  status, and sends media and prompts only there during generation. It contacts
  no other host and collects no telemetry.
- **The dev server is reachable on the LAN.** `pnpm dev` binds all interfaces
  and proxies `/comfy` to your ComfyUI. Run it only on a trusted network and do
  not expose port 5600 to the internet; ComfyUI has no authentication of its own.

## Supported versions

The project is pre-1.0. Security fixes land on `main` and in the latest release;
older snapshots are not patched.
