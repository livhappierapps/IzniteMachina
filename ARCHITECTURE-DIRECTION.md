# Iznite Machina — proposed architecture direction

This is a target direction, not a description of completed work.

## Product boundary

**Iznite Machina** should be the durable memory and continuity layer. AI providers and user-facing apps connect to it; they should not own the canonical memory format.

A useful separation:

1. **Core** — users, profiles, identity records, memory records, provenance, permissions.
2. **Ingestion** — imports, connectors, user corrections, app events.
3. **Retrieval** — filters, ranking, semantic search, context assembly.
4. **Interfaces** — REST/API, MCP, app SDKs, native clients.
5. **Security** — authentication, authorization, encryption, audit, retention, recovery.

## Canonical memory record (proposal)

Each memory should have, at minimum:
- stable ID;
- owner/user ID;
- profile/identity scope;
- content or structured payload;
- memory type (fact, preference, event, relationship, instruction, summary, etc.);
- source/provenance (conversation, import, user-entered, connector);
- created/observed timestamps;
- confidence and optional importance;
- visibility/consent scope;
- lifecycle state (active, archived, deletion-pending, deleted);
- encryption/key version metadata where applicable;
- correction/supersession links.

Do not put every item into one undifferentiated transcript bucket. Preserve original source data separately from extracted/derived memories so the user can inspect how a memory was formed.

## Identity versus memory

Keep an AI identity/persona profile distinct from user memories:
- identity/persona: stable role, self-description, preferences, interaction commitments;
- user memory: information about the user and their world;
- session context: temporary working context;
- system policy: platform-level constraints, not user-editable memory.

The product should make these categories inspectable and correctable. Avoid silently treating generated inferences as confirmed facts.

## Provider adapters

Define provider-neutral interfaces:
- chat completion / streaming;
- embeddings;
- optional reranking;
- model metadata and context limits;
- tool/MCP capabilities.

Provider-specific prompt formatting belongs in adapters, not in the canonical memory store. API keys must remain server-side and be scoped to the relevant account/profile.

## MCP and connectors

MCP is an interface, not an authorization system by itself. Each tool should:
- identify the authenticated principal;
- derive owner scope from auth, not caller-supplied IDs;
- have the narrowest practical permissions;
- validate all arguments;
- support token revocation;
- log sensitive actions without logging memory contents;
- distinguish read, write, delete, export, and admin permissions.

For connected apps, prefer scoped grants and explicit consent over a universal token with unrestricted access.

## Public mode versus trusted developer mode

Treat these as separate security domains:
- Public mode: user-scoped data, narrow tool permissions, no arbitrary device/code write access.
- Trusted developer mode: separately enrolled, explicitly granted capabilities, short-lived tokens, visible audit trail, emergency revoke, and write access off by default.

A private relationship or trusted status must not replace technical authorization. Build the permission boundary so a compromised connector cannot inherit every capability.

## Database direction

The existing source uses PostgreSQL and pgvector. That can remain a viable starting point while the data model is cleaned up. The user's proposed Freshsip direction still needs a concrete decision:
- Is Freshsip a database product, a project/service name, or a storage abstraction?
- What guarantees does it provide for transactions, backups, vector search, encryption, and portability?
- Can PostgreSQL remain the first adapter while a storage interface keeps future options open?

Do not migrate databases until there is a tested schema export, data export, restore path, and comparison of operational cost.

## Design language

- Base: charcoal / near-black.
- Palette pairings: pink + turquoise; purple + gold.
- Red: errors only.
- Prioritize legibility, contrast, keyboard access, and clear privacy/permission states over visual effects.
