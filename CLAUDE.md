# CLAUDE.md — AI Assistant Rules & Project Setup

## Project Overview
Multi-tenant, verifiable RAG Document Assistant ("Chat With Your Documents") built in 100% TypeScript (`apps/web`, `apps/api`, `packages/shared`, `eval`).

## Engineering Invariants
1. **Multi-tenant isolation**: Every tenant DB operation must run inside `withTenantDb(userId, fn)` (`SET LOCAL app.current_user_id`) AND include explicit `WHERE user_id = $1`. Never bypass RLS with a superuser role in runtime code.
2. **Zero external SaaS AI/parsing APIs**: All PDF parsing (`docling-serve`), embeddings/reranking/NLI (in-process ONNX `worker_threads` pool), and synthesis (`vLLM` `Qwen/Qwen3-8B` on Cloud Run L4) stay inside our GCP project.
3. **3-phase SSE streaming**: Never hold a Postgres pool connection open during LLM streaming or ONNX reranking/NLI.
4. **Commit discipline**: Small, focused Conventional Commits; commit tests with or before the feature they cover; never commit `.env` or secrets.

## Key Prompts Used
<!-- Document the primary prompts / system instructions used across milestones here. -->

## AI Mistake Log (Required by Brief)
<!-- Document one concrete place the AI was wrong, how it was caught (e.g., failing test / review), and link the fix commit. -->
