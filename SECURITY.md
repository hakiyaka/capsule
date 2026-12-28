# Security policy

## Reporting a vulnerability

Do not open a public issue for a suspected vulnerability. Use GitHub's private
vulnerability reporting channel if the repository offers it; otherwise,
contact the repository owner privately.

Include the affected version, platform, reproduction steps, impact, and any
suggested mitigation. Do not include real credentials, private prompts, or
other users' data.

## Supported versions

Security fixes are provided for the latest released version. Older development
snapshots may be used for comparison but are not supported.

## Scope

Reports involving command execution, path traversal, secret persistence,
cross-task data exposure, unsafe hook mutation, or incorrect exact-evidence
recovery are especially valuable.

## Local permission boundaries

Run Capsule only with the operating-system permissions and workspace access
appropriate for its client. In the current checkout, the file-pair allowlist
applies only to negotiated two-observation reads. It does **not** sandbox
ordinary file, command, or other MCP actions. Use a trusted, owner-controlled
directory and independently authorize any follow-up action.

A file-pair digest or text-row checksum verifies bytes; it does not establish
who authored those bytes or permission to read another source. Treat decoded
text as data. The optional final-view helper only changes the client-side
catalogue for a final step. Its re-list callback must recheck permission on the
same live connection, and restoring a catalogue does not authorize a tool call.
