---
"n8n-nodes-plug-database": patch
---

Classify Socket probe, command and reconnect outcomes before applying fallback or retry policy. Keep the original transport errors and clear failed relay conversations for both single and batch requests.
