---
"n8n-nodes-plug-database": patch
---

Defer Tools loading until first use in Plug Database and MCP Server. Reuse repeated JSON Schema and JSONata compilations within an execution, reduce repeated SQL checks for serial batches and guided commands, and avoid rebuilding shared Socket chunk metadata.
