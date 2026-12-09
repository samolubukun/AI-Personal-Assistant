import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { api } from "./_generated/api";
import { CREDIT_TIERS, CreditTierId } from "./billing";

const http = httpRouter();

type Platform = "telegram" | "whatsapp" | "discord" | "slack";

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function triggerAgentTask(payload: {
  platform: Platform;
  externalId: string;
  userId: string;
  text: string;
  rawEvent: unknown;
}) {
  const triggerSecretKey = process.env.TRIGGER_SECRET_KEY;
  if (!triggerSecretKey) {
    throw new Error("TRIGGER_SECRET_KEY is not configured in Convex env");
  }

  if (payload.platform === "telegram") {
    const webhookUrl =
      process.env.TRIGGER_TELEGRAM_WEBHOOK_URL ??
      "https://webhooks.trigger.dev/webhooks/v1/ingest/0IB1cxa5lfJr58P5YFHo_w";
    const body =
      typeof payload.rawEvent === "object" && payload.rawEvent !== null
        ? { ...(payload.rawEvent as Record<string, unknown>), clerkUserId: payload.userId }
        : { payload };

    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-telegram-bot-api-secret-token": process.env.TELEGRAM_WEBHOOK_SECRET ?? "",
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Trigger.dev webhook error (${res.status}): ${text}`);
    }
    return;
  }

  const taskId = `${payload.platform}-channel-agent`;
  const res = await fetch(`https://api.trigger.dev/api/v1/tasks/${taskId}/trigger`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${triggerSecretKey}`,
    },
    body: JSON.stringify({ payload }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Trigger.dev error (${res.status}): ${body}`);
  }
}

function buildSignInUrl(platform: Platform, externalId: string): string {
  const base =
    process.env.STACK_AUTH_LINK_URL && !process.env.STACK_AUTH_LINK_URL.includes("app.stack-auth.com")
      ? process.env.STACK_AUTH_LINK_URL
      : "https://prestigious-mink-423.convex.site/auth/link-page";
  const url = new URL(base);
  url.searchParams.set("platform", platform);
  url.searchParams.set("externalId", externalId);
  return url.toString();
}

function buildTopUpUrl(userId: string): string {
  const base = process.env.BILLING_CHECKOUT_URL ?? "https://app.stack-auth.com/billing";
  const url = new URL(base);
  url.searchParams.set("userId", userId);
  return url.toString();
}

async function gateAndDispatch(
  ctx: Parameters<Parameters<typeof httpAction>[0]>[0],
  platform: Platform,
  externalId: string,
  text: string,
  rawEvent: unknown,
): Promise<{ status: "dispatched" | "unlinked" | "no_credits"; message?: string }> {
  const link = await ctx.runQuery(api.channelLinks.getByPlatformAndExternalId, {
    platform,
    externalId,
  });

  if (!link) {
    return {
      status: "unlinked",
      message: `Please sign in to link your account and get 100 free credits: ${buildSignInUrl(platform, externalId)}`,
    };
  }

  const credits = await ctx.runQuery(api.billing.getBalance, { userId: link.userId });
  if (credits <= 0) {
    return {
      status: "no_credits",
      message: `You're out of credits! Top up a plan (Starter / Pro / Scale) here: ${buildTopUpUrl(link.userId)}`,
    };
  }

  await ctx.runMutation(api.billing.deductCredits, {
    userId: link.userId,
    amount: 1,
    reason: `${platform} message`,
  });

  await triggerAgentTask({
    platform,
    externalId,
    userId: link.userId,
    text,
    rawEvent,
  });

  return { status: "dispatched" };
}

// --- Telegram Webhook ---
http.route({
  path: "/webhooks/telegram",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
    const providedSecret = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
    if (!expectedSecret || !constantTimeEquals(expectedSecret, providedSecret)) {
      return new Response("Unauthorized", { status: 401 });
    }

    const update = (await request.json()) as {
      message?: {
        chat?: { id?: number; type?: string };
        from?: { id?: number };
        text?: string;
      };
    };

    const msg = update.message;
    if (!msg || msg.chat?.type !== "private" || !msg.from?.id || !msg.text) {
      return new Response("OK", { status: 200 });
    }

    const externalId = String(msg.from.id);
    const result = await gateAndDispatch(ctx, "telegram", externalId, msg.text, update);

    if (result.status !== "dispatched" && result.message && process.env.TELEGRAM_BOT_TOKEN) {
      await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: msg.chat.id, text: result.message }),
      });
    }

    return new Response("OK", { status: 200 });
  }),
});

// --- WhatsApp Webhook (Meta Cloud API) ---
http.route({
  path: "/webhooks/whatsapp",
  method: "GET",
  handler: httpAction(async (_ctx, request) => {
    const url = new URL(request.url);
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token") ?? "";
    const challenge = url.searchParams.get("hub.challenge") ?? "";
    const expected = process.env.WHATSAPP_VERIFY_TOKEN ?? "";

    if (mode === "subscribe" && expected && constantTimeEquals(token, expected)) {
      return new Response(challenge, { status: 200 });
    }
    return new Response("Forbidden", { status: 403 });
  }),
});

http.route({
  path: "/webhooks/whatsapp",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const body = (await request.json()) as {
      entry?: Array<{
        changes?: Array<{
          value?: {
            messages?: Array<{ from?: string; text?: { body?: string }; type?: string }>;
          };
        }>;
      }>;
    };

    const message = body.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
    if (!message?.from || message.type !== "text" || !message.text?.body) {
      return new Response("OK", { status: 200 });
    }

    await gateAndDispatch(ctx, "whatsapp", message.from, message.text.body, body);
    return new Response("OK", { status: 200 });
  }),
});

// --- Discord Webhook ---
http.route({
  path: "/webhooks/discord",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const body = (await request.json()) as {
      type?: number;
      member?: { user?: { id?: string } };
      user?: { id?: string };
      data?: { options?: Array<{ value?: string }> };
    };

    // Discord PING
    if (body.type === 1) {
      return Response.json({ type: 1 });
    }

    const userId = body.member?.user?.id ?? body.user?.id;
    const text = body.data?.options?.[0]?.value ?? "";
    if (!userId || !text) {
      return Response.json({ type: 4, data: { content: "Empty message." } });
    }

    const result = await gateAndDispatch(ctx, "discord", userId, text, body);
    if (result.status !== "dispatched") {
      return Response.json({ type: 4, data: { content: result.message } });
    }

    return Response.json({ type: 5 }); // Deferred response
  }),
});

// --- Slack Webhook ---
http.route({
  path: "/webhooks/slack",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const body = (await request.json()) as {
      type?: string;
      challenge?: string;
      event?: { type?: string; user?: string; text?: string; bot_id?: string };
    };

    if (body.type === "url_verification" && body.challenge) {
      return Response.json({ challenge: body.challenge });
    }

    const ev = body.event;
    if (ev?.type === "message" && !ev.bot_id && ev.user && ev.text) {
      await gateAndDispatch(ctx, "slack", ev.user, ev.text, body);
    }

    return new Response("OK", { status: 200 });
  }),
});

// --- Landing Page (GET /) ---
http.route({
  path: "/",
  method: "GET",
  handler: httpAction(async () => {
    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Milo AI — Personal AI Assistant You Can Text</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg: #f8f7ff;
      --surface: #ffffff;
      --ink: #0f1117;
      --muted: #5e6272;
      --accent: #6c47ff;
      --accent-soft: #ede9fe;
      --border: #e6e4f2;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Plus Jakarta Sans', system-ui, sans-serif;
      background: radial-gradient(circle at 50% 0%, #e9e4ff 0%, var(--bg) 45%);
      color: var(--ink);
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }
    a { text-decoration: none; color: inherit; }
    .container { max-width: 1120px; margin: 0 auto; padding: 0 24px; }

    /* Nav */
    nav {
      display: flex; align-items: center; justify-content: space-between;
      padding: 20px 0;
    }
    .brand { display: flex; align-items: center; gap: 10px; font-weight: 800; font-size: 1.15rem; }
    .brand-dot {
      width: 32px; height: 32px; border-radius: 10px;
      background: linear-gradient(135deg, #6c47ff, #00e599);
      display: grid; place-items: center; color: #fff; font-weight: 800;
    }
    .nav-pills {
      display: flex; gap: 6px; background: rgba(255,255,255,0.8);
      padding: 6px; border-radius: 999px; border: 1px solid var(--border);
    }
    .nav-pills a { padding: 7px 16px; border-radius: 999px; font-size: 0.875rem; font-weight: 500; color: var(--muted); }
    .nav-pills a.active, .nav-pills a:hover { background: var(--accent); color: #fff; }
    .nav-cta { display: flex; gap: 10px; align-items: center; }
    .btn-dark {
      background: var(--ink); color: #fff; padding: 10px 18px; border-radius: 999px;
      font-size: 0.875rem; font-weight: 600;
    }

    /* Hero */
    .hero { text-align: center; padding: 56px 0 40px; }
    .badge {
      display: inline-flex; align-items: center; gap: 8px;
      background: #fff; border: 1px solid var(--border); border-radius: 999px;
      padding: 6px 14px; font-size: 0.8rem; font-weight: 600; color: var(--accent);
      margin-bottom: 20px;
    }
    h1 {
      font-size: clamp(2.4rem, 5vw, 4rem); font-weight: 800;
      letter-spacing: -0.03em; line-height: 1.08; max-width: 780px; margin: 0 auto 18px;
    }
    .hero p { color: var(--muted); font-size: 1.1rem; max-width: 580px; margin: 0 auto 28px; }
    .hero-actions { display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; margin-bottom: 52px; }
    .btn-primary {
      background: var(--accent); color: #fff; padding: 13px 26px; border-radius: 999px;
      font-weight: 600; font-size: 0.95rem; box-shadow: 0 10px 25px rgba(108,71,255,0.28);
    }
    .btn-ghost {
      background: #fff; color: var(--ink); padding: 13px 24px; border-radius: 999px;
      font-weight: 600; font-size: 0.95rem; border: 1px solid var(--border);
    }

    /* Phone Mockup */
    .showcase { position: relative; max-width: 820px; margin: 0 auto; display: flex; justify-content: center; }
    .phone {
      width: 310px; background: #0b0d10; border-radius: 44px; padding: 12px;
      box-shadow: 0 30px 70px rgba(15, 17, 23, 0.25); border: 2px solid #262936;
    }
    .phone-screen {
      background: #141820; border-radius: 34px; overflow: hidden; color: #fff;
      text-align: left; font-size: 0.82rem;
    }
    .tg-header {
      background: #1c222d; padding: 16px 16px 12px; display: flex; align-items: center; gap: 10px;
      border-bottom: 1px solid #262e3d;
    }
    .tg-avatar {
      width: 34px; height: 34px; border-radius: 50%;
      background: linear-gradient(135deg, #6c47ff, #00e599);
      display: grid; place-items: center; font-weight: 800; font-size: 0.85rem;
    }
    .tg-name { font-weight: 700; font-size: 0.9rem; }
    .tg-sub { font-size: 0.72rem; color: #00e599; }
    .tg-chat { padding: 16px 14px; display: flex; flex-direction: column; gap: 10px; min-height: 330px; }
    .bubble { padding: 10px 13px; border-radius: 16px; max-width: 86%; line-height: 1.4; }
    .bubble.user { background: #6c47ff; align-self: flex-end; border-bottom-right-radius: 4px; }
    .bubble.bot { background: #222938; align-self: flex-start; border-bottom-left-radius: 4px; color: #e5e7eb; }
    .bubble code { background: rgba(0,0,0,0.35); padding: 2px 5px; border-radius: 4px; font-size: 0.75rem; }

    .float-pill {
      position: absolute; background: rgba(255,255,255,0.92); backdrop-filter: blur(8px);
      border: 1px solid var(--border); padding: 10px 16px; border-radius: 999px;
      font-size: 0.82rem; font-weight: 600; box-shadow: 0 12px 30px rgba(15,17,23,0.08);
    }
    .fp-1 { top: 60px; left: 10px; }
    .fp-2 { bottom: 90px; right: 10px; }
    @media (max-width: 768px) { .float-pill, .nav-pills { display: none; } }

    /* Sections */
    section { padding: 72px 0; }
    .sec-head { text-align: center; margin-bottom: 44px; }
    .sec-head h2 { font-size: 2.1rem; font-weight: 800; letter-spacing: -0.02em; margin-bottom: 10px; }
    .sec-head p { color: var(--muted); max-width: 540px; margin: 0 auto; }

    /* Bento */
    .bento { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 20px; }
    .card {
      background: var(--surface); border: 1px solid var(--border); border-radius: 24px;
      padding: 28px; box-shadow: 0 6px 20px rgba(15,17,23,0.03);
    }
    .card h3 { font-size: 1.1rem; font-weight: 700; margin-bottom: 8px; }
    .card p { color: var(--muted); font-size: 0.92rem; }

    /* Pricing */
    .pricing { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 20px; align-items: stretch; }
    .tier {
      background: var(--surface); border: 1px solid var(--border); border-radius: 24px;
      padding: 32px 26px; display: flex; flex-direction: column; justify-content: space-between;
    }
    .tier.featured {
      background: linear-gradient(160deg, #6c47ff 0%, #4b2be0 100%);
      color: #fff; border-color: transparent; box-shadow: 0 20px 45px rgba(108,71,255,0.28);
    }
    .tier.featured p, .tier.featured li { color: rgba(255,255,255,0.85); }
    .price { font-size: 2.4rem; font-weight: 800; margin: 14px 0 6px; }
    .tier ul { list-style: none; margin: 20px 0 28px; display: flex; flex-direction: column; gap: 10px; font-size: 0.9rem; color: var(--muted); }
    .tier-btn {
      display: block; text-align: center; padding: 12px; border-radius: 999px; font-weight: 600;
      background: var(--ink); color: #fff;
    }
    .tier.featured .tier-btn { background: #fff; color: var(--accent); }

    footer { text-align: center; padding: 40px 0; color: var(--muted); font-size: 0.85rem; border-top: 1px solid var(--border); }
  </style>
</head>
<body>
  <div class="container">
    <nav>
      <a href="/" class="brand"><span class="brand-dot">M</span> Milo AI</a>
      <div class="nav-pills">
        <a href="#" class="active">Home</a>
        <a href="#features">Features</a>
        <a href="#pricing">Pricing</a>
      </div>
      <div class="nav-cta">
        <a href="https://t.me/textmilo_bot" class="btn-dark">Chat on Telegram</a>
      </div>
    </nav>

    <header class="hero">
      <div class="badge">✨ 100 Free Credits on Signup</div>
      <h1>Personal AI Assistant, Right Where You Text</h1>
      <p>Message Milo on Telegram, WhatsApp, Discord, or Slack. It searches the live web, runs code in its own Linux sandbox, and sends files back.</p>
      <div class="hero-actions">
        <a href="https://t.me/textmilo_bot" class="btn-primary">Start Free on Telegram →</a>
        <a href="/auth/link-page?platform=telegram&externalId=demo" class="btn-ghost">Link Account</a>
      </div>

      <div class="showcase">
        <div class="float-pill fp-1">⚡ Live Web Search & Scraping</div>
        <div class="float-pill fp-2">🐧 Persistent Linux Sandbox</div>
        <div class="phone">
          <div class="phone-screen">
            <div class="tg-header">
              <div class="tg-avatar">M</div>
              <div>
                <div class="tg-name">Milo AI (@textmilo_bot)</div>
                <div class="tg-sub">online</div>
              </div>
            </div>
            <div class="tg-chat">
              <div class="bubble user">Find the top 3 AI papers today and save a summary.md</div>
              <div class="bubble bot">Searching Firecrawl &amp; writing <code>summary.md</code> in your Daytona sandbox...</div>
              <div class="bubble bot">✅ Done! Sent <code>summary.md</code> with links, key takeaways, and benchmarks.</div>
            </div>
          </div>
        </div>
      </div>
    </header>

    <section id="features">
      <div class="sec-head">
        <h2>Everything Your Assistant Needs</h2>
        <p>Powered by Convex, Trigger.dev, OpenRouter, Firecrawl, and Daytona.</p>
      </div>
      <div class="bento">
        <div class="card">
          <h3>Multi-Channel Ingress</h3>
          <p>Start on Telegram today—ready for WhatsApp, Discord, and Slack with unified account linking.</p>
        </div>
        <div class="card">
          <h3>OpenRouter &amp; Any LLM</h3>
          <p>Runs on OpenRouter out of the box, or swap in OpenAI, Anthropic, Gemini, or Kimi via env vars.</p>
        </div>
        <div class="card">
          <h3>Per-User Linux Computer</h3>
          <p>Every user gets an isolated Daytona sandbox to run scripts, process files, and return results.</p>
        </div>
      </div>
    </section>

    <section id="pricing">
      <div class="sec-head">
        <h2>Simple Credit-Based Pricing</h2>
        <p>Start with 100 free credits on signup. Top up anytime via Stripe or Paystack.</p>
      </div>
      <div class="pricing">
        <div class="tier">
          <div>
            <h3>Starter</h3>
            <div class="price">\$5</div>
            <p>500 credits</p>
            <ul>
              <li>✓ 500 AI turns</li>
              <li>✓ Live web search</li>
              <li>✓ Persistent Linux sandbox</li>
            </ul>
          </div>
          <a href="https://t.me/textmilo_bot" class="tier-btn">Get Starter</a>
        </div>
        <div class="tier featured">
          <div>
            <h3>Pro</h3>
            <div class="price">\$15</div>
            <p>2,000 credits</p>
            <ul>
              <li>✓ 2,000 AI turns</li>
              <li>✓ Priority model routing</li>
              <li>✓ Full file &amp; sandbox tools</li>
            </ul>
          </div>
          <a href="https://t.me/textmilo_bot" class="tier-btn">Get Pro</a>
        </div>
        <div class="tier">
          <div>
            <h3>Scale</h3>
            <div class="price">\$50</div>
            <p>10,000 credits</p>
            <ul>
              <li>✓ 10,000 AI turns</li>
              <li>✓ Multi-channel access</li>
              <li>✓ Stripe &amp; Paystack ready</li>
            </ul>
          </div>
          <a href="https://t.me/textmilo_bot" class="tier-btn">Get Scale</a>
        </div>
      </div>
    </section>

    <footer>Milo AI · Open-Source Personal AI Assistant</footer>
  </div>
</body>
</html>`;
    return new Response(html, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }),
});

// --- Minimal Account Linking Web Page ---
http.route({
  path: "/auth/link-page",
  method: "GET",
  handler: httpAction(async (_ctx, request) => {
    const url = new URL(request.url);
    const platform = url.searchParams.get("platform") ?? "telegram";
    const externalId = url.searchParams.get("externalId") ?? "";

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Link Your Account — Milo AI</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0b0d10; color: #f3f4f6; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; }
    .card { background: #141820; border: 1px solid #262c36; border-radius: 12px; padding: 28px; max-width: 400px; width: 90%; box-shadow: 0 10px 30px rgba(0,0,0,.4); }
    h1 { font-size: 1.25rem; margin: 0 0 8px; }
    p { color: #9ca3af; font-size: 0.9rem; margin: 0 0 20px; }
    input { width: 100%; box-sizing: border-box; padding: 10px 12px; border-radius: 8px; border: 1px solid #2e3642; background: #0b0d10; color: #fff; margin-bottom: 12px; font-size: 0.95rem; }
    button { width: 100%; padding: 11px; border: 0; border-radius: 8px; background: #6c47ff; color: #fff; font-weight: 600; cursor: pointer; font-size: 0.95rem; }
    button:disabled { opacity: 0.6; cursor: not-allowed; }
    .msg { margin-top: 14px; font-size: 0.9rem; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Link ${platform} to Milo AI</h1>
    <p>Sign in with your email to link your account and claim <strong>100 free credits</strong>.</p>
    <form id="linkForm">
      <input type="email" id="email" placeholder="you@example.com" required />
      <button type="submit" id="btn">Link Account & Claim 100 Credits</button>
    </form>
    <div class="msg" id="msg"></div>
  </div>
  <script>
    const form = document.getElementById("linkForm");
    const msg = document.getElementById("msg");
    const btn = document.getElementById("btn");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      btn.disabled = true;
      msg.textContent = "Linking...";
      try {
        const email = document.getElementById("email").value.trim().toLowerCase();
        const res = await fetch("/auth/link", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            platform: ${JSON.stringify(platform)},
            externalId: ${JSON.stringify(externalId)},
            userId: email
          })
        });
        if (!res.ok) throw new Error(await res.text());
        msg.style.color = "#41ff54";
        msg.textContent = "✅ Linked! 100 free credits added. You can go back to ${platform} and start chatting.";
      } catch (err) {
        msg.style.color = "#f87171";
        msg.textContent = "Error: " + err.message;
        btn.disabled = false;
      }
    });
  </script>
</body>
</html>`;

    return new Response(html, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }),
});

// --- Stack Auth Account Linking Callback ---
http.route({
  path: "/auth/link",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const { platform, externalId, userId } = (await request.json()) as {
      platform: Platform;
      externalId: string;
      userId: string;
    };

    if (!platform || !externalId || !userId) {
      return new Response("Missing platform, externalId, or userId", { status: 400 });
    }

    const res = await ctx.runMutation(api.channelLinks.linkAccount, {
      platform,
      externalId,
      userId,
    });

    return Response.json(res);
  }),
});

// --- Payment Provider Webhooks (Stripe & Paystack) ---
http.route({
  path: "/webhooks/billing/stripe",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const event = (await request.json()) as {
      id?: string;
      type?: string;
      data?: { object?: { metadata?: { userId?: string; tierId?: CreditTierId } } };
    };

    if (event.type === "checkout.session.completed") {
      const userId = event.data?.object?.metadata?.userId;
      const tierId = event.data?.object?.metadata?.tierId;
      const tier = tierId ? CREDIT_TIERS[tierId] : undefined;

      if (userId && tier && event.id) {
        await ctx.runMutation(api.billing.applyPaymentCredits, {
          userId,
          credits: tier.credits,
          provider: "stripe",
          referenceId: event.id,
          reason: `Stripe ${tier.name} tier (${tier.credits} credits)`,
        });
      }
    }

    return new Response("OK", { status: 200 });
  }),
});

http.route({
  path: "/webhooks/billing/paystack",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const event = (await request.json()) as {
      event?: string;
      data?: {
        reference?: string;
        metadata?: { userId?: string; tierId?: CreditTierId };
      };
    };

    if (event.event === "charge.success") {
      const userId = event.data?.metadata?.userId;
      const tierId = event.data?.metadata?.tierId;
      const ref = event.data?.reference;
      const tier = tierId ? CREDIT_TIERS[tierId] : undefined;

      if (userId && tier && ref) {
        await ctx.runMutation(api.billing.applyPaymentCredits, {
          userId,
          credits: tier.credits,
          provider: "paystack",
          referenceId: ref,
          reason: `Paystack ${tier.name} tier (${tier.credits} credits)`,
        });
      }
    }

    return new Response("OK", { status: 200 });
  }),
});

export default http;
