---
"n8n-nodes-plug-database": patch
---

Remove the runtime dependency on jose for JWT inspection and share native image processing between barcode and image tools. Preserve decoding errors and barcode rotation and threshold retries.
