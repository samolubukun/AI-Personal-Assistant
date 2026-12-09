<div align="center">

<img src="public/banner.jpg" alt="Milo AI banner" width="100%" />

<img src="public/logo.svg" alt="Milo AI logo" width="128" height="128" />

# Milo AI

### The open-source personal AI assistant you can text

Message it on **Telegram** (and ready for **WhatsApp**, **Discord**, and **Slack**) and it searches the web, works inside a persistent Linux computer of its own, and sends files back to you.

</div>

---

## Key Highlights

- **Multi-Channel Ingress (Convex HTTP Actions)**: Receives webhooks for **Telegram**, **WhatsApp**, **Discord**, and **Slack** directly in `convex/http.ts`, verifies signatures, and gates access.
- **OpenRouter & OpenAI-Compatible LLM Gateway**: Uses `@ai-sdk/openai-compatible` in `src/trigger/model.ts`, defaulting to **OpenRouter** (`openrouter/free`) while supporting OpenAI, Anthropic, Gemini, Kimi, or any OpenAI-compatible endpoint via env vars.
- **Durable Async Execution (Trigger.dev)**: Long-running agent turns (up to 30 minutes, 40 steps) run as durable background jobs with automatic retries.
- **Per-User Linux Sandbox (Daytona)**: Every user gets a persistent cloud Linux sandbox (`src/trigger/computer-tools.ts`) with a shell and file storage.
- **Live Web Search & Scraping (Firecrawl)**: Real-time web search, page reading, and structured data extraction (`src/trigger/web-tools.ts`).
- **Authentication (Stack Auth / Hexclave)**: First-time users receive a sign-in & account-linking page (`GET /auth/link-page`) hosted directly on Convex.
- **Credit-Based Billing Economy**: New users receive **100 free credits** on signup, with 3 purchasable tiers (**Starter**, **Pro**, **Scale**) and idempotent webhook handlers for **Stripe** and **Paystack**.

---

## Architecture Overview

```mermaid
flowchart LR
    User([User]) --> Channels[Telegram / WhatsApp / Discord / Slack]
    Channels --> Convex[Convex HTTP Actions<br/>Verify & Gate]
    Convex <--> ConvexDB[(Convex DB<br/>Links & Credits)]
    Convex -->|Unlinked| Link[Stack Auth / Hexclave<br/>Link Page & 100 Free Credits]
    Convex -->|No Credits| TopUp[Payment Gateway<br/>Stripe / Paystack]
    Convex -->|Has Credits| Agent[Trigger.dev: Channel Agent<br/>AI SDK 7]
    Agent --> LLM[OpenRouter / OpenAI-Compatible]
    Agent --> Web[Firecrawl]
    Agent --> Sandbox[Daytona Linux Sandbox]
    Agent -->|Reply / Files| Channels
```

---

## Credit-Based Billing & Payment Gateway

- **Starting Balance**: **100 free credits** granted automatically upon linking an account.
- **Credit Tiers** (`convex/billing.ts`):
  - **Starter**: 500 credits (\$5)
  - **Pro**: 2,000 credits (\$15)
  - **Scale**: 10,000 credits (\$50)
- **Payment Webhooks**: Idempotent handlers in `convex/http.ts` for `/webhooks/billing/stripe` and `/webhooks/billing/paystack`.

---

## Project Structure

```text
ai-personal-assistant/
├── convex/
│   ├── schema.ts          # channelIdentifiers, creditBalances, creditTransactions
│   ├── channelLinks.ts    # Account linking + 100 free signup credits
│   ├── billing.ts         # Credit balance, deductions, and payment tiers
│   └── http.ts            # Webhooks (Telegram, WhatsApp, Discord, Slack, Stripe, Paystack) & /auth/link-page
├── src/
│   ├── hexclave/          # Stack Auth / Hexclave server & middleware
│   └── trigger/
│       ├── channel-agent.ts
│       ├── model.ts       # OpenRouter / OpenAI-compatible provider
│       ├── telegram.ts    # Telegram channel & webhook subscriber
│       ├── computer-tools.ts
│       └── web-tools.ts
├── public/
│   └── logo.svg
├── hexclave.config.ts
├── trigger.config.ts
└── .env.example
```

---

## Getting Started

### 1. Prerequisites

- **Node.js** v20+
- Accounts for **Convex**, **Trigger.dev**, **OpenRouter** (or any OpenAI-compatible provider), **Daytona**, and **Firecrawl**

### 2. Environment Variables

Copy `.env.example` to `.env` and fill in your keys:

```bash
cp .env.example .env
```

### 3. Install Dependencies

```bash
npm install
```

### 4. Deploy Convex & Trigger.dev

```bash
# Push Convex schema, functions, and HTTP actions
npx convex dev --once

# Deploy Trigger.dev background agent tasks
npx trigger.dev@latest deploy
```

---

## Development Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Starts local development with Hexclave |
| `npm run build` | Compiles TypeScript (`tsc`) |
| `npx convex dev` | Runs Convex dev sync for schema & HTTP actions |
| `npx trigger.dev@latest deploy` | Deploys Trigger.dev tasks to production |

---

## License

MIT
