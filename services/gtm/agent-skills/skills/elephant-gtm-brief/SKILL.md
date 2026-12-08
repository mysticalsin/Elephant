---
name: elephant-gtm-brief
description: Brief Elephant's long-horizon GTM agent from any coding or chat harness via Elephant's propose-only /mcp/v1 endpoint. Never sends messages or bypasses human approval.
provenance: elephant-agent-skills-v1
---
# Elephant GTM Brief (Propose-Only)

Use this skill when the user wants to launch a new outbound campaign brief, inspect CRM pipeline metrics, or draft outreach sequences through Elephant's self-hosted `/mcp/v1` server.

## Rules
1. Connect ONLY to the user's configured `ELEPHANT_MCP_URL` using the `ELEPHANT_MCP_API_KEY` environment variable (never print or log the key).
2. Elephant's `/mcp/v1` server is strictly **propose-only**: you can query pipeline, inspect companies/contacts, recall approved tenant memory, create a campaign brief, and generate cited drafts. You CANNOT approve drafts, send emails, send LinkedIn messages, or alter suppressions over MCP.
3. Before creating a brief, call `memory.recall` to check up to 5 human-approved tenant memories (citing their IDs if used; explicit user instructions always override memory).
4. After `agent.create_brief` returns a `run_id` and draft queue link, present the Glass-Box summary (skills selected, researched source URLs, draft count, and dry-run/live posture) and direct the user to Elephant's Approval Queue.
