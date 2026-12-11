# AI Playground

A production-deployed, full-stack AI chat workspace built with **Next.js 16**, **React 19**, **MongoDB**, **Groq-hosted LLMs** via the **OpenAI Agents SDK**, and **chat-scoped Retrieval-Augmented Generation (RAG)** for PDF documents.

Designed for technical conversations and document Q&A, AI Playground combines real-time Server-Sent Events (SSE) streaming, live agent execution timelines, grounded page-level citations, token-efficient context compaction, and rich rendering for Markdown, LaTeX math, code blocks, and Mermaid diagrams.

---

## Table of Contents

- [Key Features](#key-features)
- [Architecture](#architecture)
- [External RAG Service](#external-rag-service)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Environment Variables](#environment-variables)
- [API Reference](#api-reference)
- [Production Notes](#production-notes)
- [Available Scripts](#available-scripts)

---

## Key Features

### Document RAG & Grounded Citations
- **Chat-Scoped PDF Ingestion**: Upload PDF documents directly in the chat composer (`/api/upload/pdf`), proxied to the dedicated RAG service (`RAG_SERVER_URL`) and scoped by `chatId`.
- **Upload Lifecycle UI**: Interactive attachment cards display real-time upload/processing status, file size, error states, and attachment history on user messages.
- **Contextual Semantic Retrieval**: Automatically detects conversations containing documents, queries the RAG vector service (`POST /retrieve`, top-`K` excerpts bounded to 4,500 characters), and injects structured source metadata into the system context.
- **Interactive Page & Line Citations**: Assistant messages persist and render collapsible **Document References** showing file names, page numbers (`Page X of Y`), line ranges, and excerpt snippets.

### Streaming Agent Pipeline & Work Steps
- **Real-Time SSE Streaming**: Low-latency streaming over `text/event-stream` (`/api/AIResponse`) with client-side abort support to stop generation mid-stream while preserving partial output.
- **Live Execution Timeline**: Expandable `WorkStepsTimeline` streams and records step-by-step progress (`Searching documents`, `Reading context`, `Thinking`, `Structuring response`, `Formatting response`) along with per-step and total execution durations.
- **Reasoning Tag Filtering**: Stream-safe `<think>...</think>` parser (`createThinkTagFilter`) strips internal model reasoning tags across arbitrary chunk boundaries before tokens reach the UI.
- **Multi-Agent Design**: Dedicated agents via `@openai/agents` for primary chat responses (`chatAgent`), background thread summarization (`summarizerAgent`), and concise title generation (`titleAgent`).

### Token-Efficient Memory & Seamless Continuation
- **Sliding-Window Context Compaction**: Keeps the 4 most recent turns in full while incrementally summarizing older overflow turns into a persistent `contextSummary` field in MongoDB, preventing prompt bloat and respecting strict output-token budgets.
- **Automatic Truncation Recovery**: Detects length-truncated responses or unclosed Markdown code fences (`isIncomplete`), strips continuation prompts, and stitches `"continue"` follow-ups seamlessly without repeating headings or code.

### Rich Technical Rendering & UX
- **Markdown & Syntax Highlighting**: GitHub-Flavored Markdown (`remark-gfm`), tables, blockquotes, and dark-themed code blocks with one-click copy (`react-syntax-highlighter`).
- **LaTeX Math**: Inline and block equation rendering via `remark-math` + `rehype-katex` with automatic normalization for `\(...\)` and `\[...\]` delimiters.
- **Interactive Mermaid Diagrams**: Client-side Mermaid rendering with LLM syntax sanitization, source/preview toggle, zoom controls, fullscreen view, and SVG export.
- **Workspace & Theme Controls**: Google OAuth via NextAuth v5 + MongoDB adapter, route protection via `proxy.js`, AI-generated chat titles with keyword fallback, inline chat renaming, chat deletion, collapsible responsive sidebar, and Light / Auto / Dark theme persistence.

---

## Architecture

```mermaid
flowchart LR
    U["Browser Client (React 19 / Next.js UI)"] -->|Google OAuth| Auth["NextAuth v5 + Proxy"]
    U -->|PDF Upload| UploadAPI["/api/upload/pdf"]
    U -->|SSE Stream| ChatAPI["/api/AIResponse"]
    U -->|CRUD| ChatCRUD["/api/chat/*"]

    Auth --> DB[("MongoDB + Mongoose")]
    ChatCRUD --> DB
    ChatAPI --> DB

    UploadAPI -->|POST /upload/pdf| RagAPI["RAG Express API (RAG_SERVER_URL)"]
    ChatAPI -->|POST /retrieve| RagAPI
    ChatAPI -->|OpenAI Agents SDK| Groq["Groq API (qwen/qwen3.8-27b)"]

    RagAPI -->|Store PDF| Blob["Vercel Blob Storage"]
    RagAPI -->|Enqueue Job| Redis[("Redis / BullMQ")]
    Redis -->|Consume Job| Worker["BullMQ PDF Worker"]
    Worker -->|Download & Embed| OpenRouter["OpenRouter (text-embedding-3-small)"]
    Worker -->|Upsert Chunks| Pinecone[("Pinecone Vector DB")]
    RagAPI -->|Dense Vector Search| Pinecone
```

---

## External RAG Service

The RAG pipeline is decoupled into an independent Node.js microservice (`RAG api server`) built with **Express 5**, **BullMQ + Redis**, **Vercel Blob**, **LangChain**, and **Pinecone**. Decoupling ingestion from the Next.js web tier keeps heavy PDF parsing and embedding workloads non-blocking and horizontally scalable.

### 1. Asynchronous PDF Ingestion Pipeline
1. **Upload & Object Storage (`POST /upload/pdf`)**:
   - Receives the multipart PDF (`multer.memoryStorage()`) and `chatId` proxied from Next.js (`/api/upload/pdf`).
   - Sanitizes the filename and uploads the raw PDF buffer to **Vercel Blob** (`@vercel/blob`) under `uploads/<chatId>/<timestamp>-<filename>` (supporting both `private` and `public` store access modes).
   - Enqueues a background job onto the Redis-backed **BullMQ** `file-upload-queue` containing the blob URL, access mode, filename, and `chatId`, returning immediately so the UI stays responsive.
2. **Background Worker Processing (`worker.js`)**:
   - Consumes jobs from `file-upload-queue` (`ioredis`, concurrency `100`) and downloads the PDF buffer from Vercel Blob.
   - Extracts page-by-page text using **`unpdf`** (`extractText(..., { mergePages: false })`), preserving `pageNumber` and `totalPages` metadata for downstream citations.
   - Splits extracted pages with LangChain's **`RecursiveCharacterTextSplitter`** (`chunkSize: 1000`, `chunkOverlap: 20`).
   - Generates dense vector embeddings using **`text-embedding-3-small`** (`@langchain/openai` routed through OpenRouter).
   - Upserts chunk records in batches of `50` into **Pinecone** (`pdf-collection` index by default) with metadata (`text`, `sourse`, `chatId`, `pageNumber`, `totalPages`).
   - Handles `SIGTERM` / `SIGINT` gracefully by closing the BullMQ worker and Redis connection before exit, preventing active jobs from being cut off during container scale-down (e.g., Azure Container Apps scaling to zero).

### 2. Chat-Scoped Semantic Retrieval (`POST /retrieve`)
- When a user sends a prompt in a chat containing uploaded PDFs, Next.js (`lib/ragClient.js`) calls `POST /retrieve` with `{ query, chatId, topK }`.
- The RAG server embeds the query with `text-embedding-3-small` and executes a dense vector similarity search in Pinecone filtered strictly by `chatId: { $eq: chatId }`.
- Returns `{ hasContext, chunks }` (with similarity `score`, `pageContent`, and page/file metadata). Next.js formats up to 4,500 characters of context for the LLM and deduplicates page-level citations persisted with the assistant message in MongoDB.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Framework** | Next.js `16.4.6` (App Router), React `19.3.1` |
| **Styling** | Tailwind CSS v4, `react-icons` |
| **AI Orchestration** | `@openai/agents`, OpenAI Node SDK pointed at Groq (`https://api.groq.com/openai/v1`) |
| **RAG Microservice** | Express 5, BullMQ, Redis (`ioredis`), Vercel Blob (`@vercel/blob`), `unpdf`, `@langchain/textsplitters`, OpenRouter Embeddings (`text-embedding-3-small`), Pinecone (`@pinecone-database/pinecone`) |
| **Database & ODM** | MongoDB, Mongoose `9.x`, `@auth/mongodb-adapter` |
| **Authentication** | NextAuth.js v5 (`next-auth@5.0.0-beta.30`, Google Provider) |
| **Validation** | Zod `4.x` |
| **Rich Rendering** | `react-markdown`, `remark-gfm`, `remark-math`, `remark-breaks`, `rehype-katex`, `katex`, `react-syntax-highlighter`, `mermaid` |

---

## Project Structure

```text
├── actions/
│   ├── getProfileData.js              # Server actions for user profile & sign-out
│   └── redirect.js                    # Server redirect helper
├── app/
│   ├── api/
│   │   ├── AIResponse/route.js        # SSE streaming chat, RAG retrieval, context compaction
│   │   ├── auth/[...nextauth]/route.js
│   │   ├── chat/
│   │   │   ├── createNewChat/route.js # Create a new chat session
│   │   │   ├── deleteChat/route.js    # Delete a chat session
│   │   │   ├── generatedTitle/route.js# AI title generation with keyword fallback
│   │   │   ├── messages/route.js      # Fetch persisted messages, attachments, citations
│   │   │   ├── new/route.js           # Post-login new chat redirect
│   │   │   ├── renameChat/route.js    # Authenticated chat rename (Zod-validated)
│   │   │   └── resent/route.js        # Recent chat list for sidebar
│   │   └── upload/pdf/route.js        # Multipart PDF upload proxy to RAG service
│   ├── chat/[chatId]/page.js          # Main chat interface (composer, SSE consumer, PDF upload)
│   ├── login/page.js                  # Google OAuth sign-in page
│   ├── globals.css
│   ├── layout.js                      # Root layout with zero-flash theme initialization
│   └── page.js                        # Landing page
├── components/
│   ├── DocumentAttachmentCard.js      # PDF upload & message attachment status card
│   ├── DocumentCitations.js           # Collapsible page/line citation pills & snippets
│   ├── MarkdownMessage.js             # Markdown, KaTeX, code highlight, and Mermaid renderer
│   ├── MermaidDiagram.js              # Interactive Mermaid diagram viewer
│   ├── Sidebar.js                     # Collapsible chat history, rename/delete, theme switcher
│   ├── ThemeProvider.js               # Light / Auto / Dark theme context
│   └── WorkStepsTimeline.js           # Real-time streaming work-steps & duration timeline
├── lib/
│   ├── aiClient.js                    # Groq client, agents, retry policy, think-tag & continuation helpers
│   ├── chatContext.js                 # Token-bounded history builder & overflow summarizer
│   ├── connectdb.js                   # Cached Mongoose connection helper
│   ├── mongobd.js                     # MongoDB client for NextAuth adapter
│   └── ragClient.js                   # RAG retrieval client, context formatting & citation extraction
├── models/
│   ├── chat.schema.js                 # Chat, Message, WorkStep, Attachment, Citation schemas
│   └── user.schema.js                 # User schema
├── auth.js                            # NextAuth v5 configuration
└── proxy.js                           # Route protection & root authenticated chat redirect
```

---

## Getting Started

### Prerequisites

- **Node.js** 18+ (20+ recommended for Next.js 16)
- **MongoDB** database (e.g., MongoDB Atlas)
- **Groq API Key**
- **Google OAuth 2.0 Credentials** (Client ID & Client Secret)
- **RAG Service** running and reachable at `RAG_SERVER_URL`, exposing:
  - `POST /upload/pdf` — accepts `multipart/form-data` (`file`, `chatId`)
  - `POST /retrieve` — accepts JSON (`{ query, chatId, topK }`) and returns `{ hasContext, chunks }`

### Installation

1. **Clone the repository and install dependencies**
   ```bash
   git clone https://github.com/MD-Danish01/AI-Playground.git
   cd "AI-Playground"
   npm install
   ```

2. **Configure environment variables**
   Create a `.env.local` file in the project root (see [Environment Variables](#environment-variables)).

3. **Run the development server**
   ```bash
   npm run dev
   ```

4. Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## Environment Variables

| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `MONGODB_URI` | Yes | — | MongoDB connection string used by Mongoose and NextAuth |
| `AUTH_SECRET` | Yes | — | Secret key for NextAuth v5 session encryption |
| `AUTH_GOOGLE_ID` | Yes | — | Google OAuth Client ID |
| `AUTH_GOOGLE_SECRET` | Yes | — | Google OAuth Client Secret |
| `GROQ_API_KEY` | Yes | — | Groq API key for LLM inference |
| `RAG_SERVER_URL` | Yes* | — | Base URL of the external RAG microservice (*required for PDF upload & retrieval) |
| `GROQ_MODEL` | No | `qwen/qwen3.8-27b` | Primary Groq model ID for chat & summarization |
| `GROQ_TITLE_MODEL` | No | `GROQ_MODEL` | Optional dedicated model ID for chat title generation |
| `GROQ_MAX_OUTPUT_TOKENS` | No | `880` | Max output tokens per chat completion |
| `GROQ_REASONING_EFFORT` | No | — | Optional reasoning effort setting passed to Groq model settings |

Example `.env.local`:

```env
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/<db>
AUTH_SECRET=your_nextauth_v5_secret
AUTH_GOOGLE_ID=your_google_client_id
AUTH_GOOGLE_SECRET=your_google_client_secret

GROQ_API_KEY=your_groq_api_key
GROQ_MODEL=qwen/qwen3.8-27b

RAG_SERVER_URL=https://your-rag-service.example.com
```

---

## API Reference

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/api/AIResponse` | `POST` | Streams AI responses via SSE, retrieves RAG excerpts when documents exist, persists messages/citations/work steps, and compacts context |
| `/api/upload/pdf` | `POST` | Validates PDF multipart uploads and forwards `file` + `chatId` to `${RAG_SERVER_URL}/upload/pdf` |
| `/api/chat/messages` | `GET` | Loads chat history (`messages`, `attachments`, `citations`, `workSteps`) and `chatName` |
| `/api/chat/createNewChat` | `GET` | Creates a new chat document for the authenticated user |
| `/api/chat/new` | `GET` | Post-auth helper that creates/redirects into a fresh chat |
| `/api/chat/resent` | `GET` | Returns recent chats for the sidebar |
| `/api/chat/generatedTitle` | `POST` | Generates and persists a 2–5 word chat title |
| `/api/chat/renameChat` | `PATCH` | Renames an existing chat owned by the authenticated user |
| `/api/chat/deleteChat` | `DELETE` | Deletes a chat session by `chatID` |
| `/api/auth/[...nextauth]` | `GET`, `POST` | NextAuth v5 Google OAuth handlers |

---

## Production Notes

- **Streaming & Long-Running Routes**: Both `/api/AIResponse` and `/api/upload/pdf` export `dynamic = "force-dynamic"` and `maxDuration = 300`, and `/api/AIResponse` sets `X-Accel-Buffering: no` with `Cache-Control: no-cache, no-transform` to prevent reverse-proxy buffering during SSE streaming.
- **OAuth Redirects**: In production, ensure your Google Cloud Console OAuth authorized redirect URI includes `https://<your-domain>/api/auth/callback/google` and configure `AUTH_URL` / `AUTH_TRUST_HOST=true` if required by your hosting platform.
- **External RAG Service**: Deploy the Express API + BullMQ worker (containerized on `node:22-alpine` with `pnpm`) alongside managed **Redis**, **Vercel Blob**, **OpenRouter**, and **Pinecone**, and set `RAG_SERVER_URL` to its production HTTPS origin.

  Required environment variables on the **RAG server**:
  - `PORT` — HTTP listen port (defaults to `3000`)
  - `REDIS_URL` — Redis connection string for BullMQ job queue & worker
  - `PINECONE_API_KEY` — Pinecone API key (and optional `PINECONE_INDEX_NAME`, defaults to `pdf-collection`)
  - `OPENROUTER_API_KEY` — OpenRouter API key for `text-embedding-3-small`
  - `BLOB_READ_WRITE_TOKEN` — Vercel Blob token for PDF storage (plus optional `BLOB_ACCESS`: `private` or `public`)

---

## Available Scripts

- `npm run dev` — Start the Next.js development server
- `npm run build` — Build the production bundle
- `npm run start` — Start the production server
- `npm run lint` — Run ESLint
