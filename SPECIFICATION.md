# MVP specification

## Scope

Growica prepares and tracks batches of suspicious-activity reports. Archived batches are retained for reference and excluded from processing.

## Acceptance criteria

| Area | Expected behavior |
| --- | --- |
| Runtime | Node.js 24, node:http, node:sqlite, HTML, CSS and JavaScript. No runtime npm installation. |
| Network | Bind 127.0.0.1 on 4176 by default. PORT overrides it. The initial bind checks and reserves the port atomically. An occupied port fails visibly. Port 4175 is rejected before binding. |
| Form | English UI, container at most 700 px, desktop side-by-side type menus and mobile stacking. Show the number of nonblank target lines, reason, optional attachment and required consent. |
| Validation | Domain up to 253 characters, IPv4 or IPv6 up to 64 characters, absolute HTTP(S) URL up to 2,000 characters, one approved threat value and a nonblank reason up to 2,000 characters. Ignore blank lines and report invalid targets individually. |
| Attachment | One optional JPG, JPEG, PNG or PDF up to 2,000,000 bytes. Validate size, extension and signature. Store as a BLOB under its batch and never serve the bytes to the browser. |
| Processing | Process each valid target separately and sequentially. Expose Pending, Processing, Sent, Failed, Verification required, Unknown and Invalid. Only Failed can be retried manually. |
| Persistence | Keep batches, outcomes, errors, attempts and timestamps in SQLite. Recover interrupted Processing as Unknown and resume Pending jobs. |
| Results | Display one row per target, aggregate status counts and actionable Retry only for confirmed failures. Persist and show batch history. |
| Tests | node:test covers validation, queue, retry, persistence and port behavior. Playwright checks desktop and mobile on temporary databases with OS-assigned ports. |

The validation rules are local MVP rules. Server-side rules of the external stand remain unverified. Additional local bounds are 500 nonblank targets per batch and 4,000,000 bytes per JSON upload request. Domain inputs are dotted hostnames. Unicode labels are normalized through the URL library for validation. Attachment checks validate file signatures without parsing complete documents or scanning for malware.

## Uncertain outcomes

Unknown and timed-out results require reconciliation before further action.
