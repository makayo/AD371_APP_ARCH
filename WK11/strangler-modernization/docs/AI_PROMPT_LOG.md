# AI prompt and modernization audit

Tool: ChatGPT. User's exact typed request: `build this:` with the attached assignment **Legacy Modernization: Strangler Fig Prototype & Migration Strategy**. The attachment supplied the detailed deliverables and sample prompt; the sample was not separately submitted as a user prompt. An exact copy is included as `ASSIGNMENT.txt` for traceability.

## AI output and design review

The generated design uses a stable ingress, separate services, a read-only orders extraction and manual rollback. The following are risks reviewed during design, not fabricated defects from a separate initial AI response.

| Risk / audit question | Design decision and remaining work |
|---|---|
| Big bang rewrite | Keep legacy users active; switch orders only. |
| Changing client URLs | Use relative paths through one gateway. |
| Shared database trap | Independent read-only snapshots in this prototype; production requires backfill + CDC, reconciliation and single write ownership. |
| Routing failures | Return clean 502 on upstream failure; rollback orders explicitly when legacy is healthy. |
| Session sharing | No sessions in this prototype; plan federated identity and compatible authorization in production. |
| Tool hallucinations | Docker provides packaging and networking; AWS DMS supports replication for compatible engines, not business logic extraction. |

Official references: https://docs.docker.com/compose/how-tos/networking/ and https://docs.aws.amazon.com/dms/latest/userguide/CHAP_Task.CDC.html and https://docs.aws.amazon.com/dms/latest/userguide/CHAP_BestPractices.html .

## Student audit evidence to complete

Review the initial generated code and identify a concrete gap; document the original behavior, the correction you made, and retest evidence. Do not claim a hypothetical issue was present or manually corrected if it was not. A useful starting point is the limitation of sequential cutover testing: extend it to concurrent requests and document the results, or evaluate startup readiness and implement a readiness check. Production authentication and durable data migration remain explicitly outside this read-only demo.
