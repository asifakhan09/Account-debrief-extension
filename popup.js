// popup.js — scrape the active tab into a brief, copy it, or ask Claude.
const $ = (id) => document.getElementById(id);
let currentBrief = "";

// restore saved API key
chrome.storage.local.get("anthropicKey").then(({ anthropicKey }) => {
  if (anthropicKey) $("key").value = anthropicKey;
});
$("key").addEventListener("change", () => {
  chrome.storage.local.set({ anthropicKey: $("key").value.trim() });
});

$("scrape").addEventListener("click", async () => {
  const btn = $("scrape");
  btn.disabled = true;
  btn.textContent = "Reading…";
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: scrapePage,
    });
    currentBrief = formatBrief(result);
    const el = $("brief");
    el.classList.remove("muted");
    el.textContent = currentBrief;
  } catch (e) {
    $("brief").textContent = "Can't read this page. Open a normal company website (https://…), not chrome:// pages.";
  } finally {
    btn.disabled = false;
    btn.textContent = "Rebuild brief";
  }
});

$("copy").addEventListener("click", async () => {
  if (!currentBrief) return;
  await navigator.clipboard.writeText(currentBrief);
  const t = $("toast");
  t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 1100);
});

$("askBtn").addEventListener("click", async () => {
  const key = $("key").value.trim();
  const q = $("q").value.trim();
  const out = $("answer");
  if (!key) return (out.textContent = "Add your Anthropic API key first.");
  if (!currentBrief) return (out.textContent = "Build a brief first.");
  if (!q) return (out.textContent = "Type a question.");

  $("askBtn").disabled = true;
  $("askBtn").textContent = "Asking Claude…";
  out.textContent = "";
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        // required for direct browser-origin calls:
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-6",
        max_tokens: 1024,
        messages: [
          {
            role: "user",
            content: `You are a B2B sales research assistant. Here is an account brief scraped from a company website:\n\n${currentBrief}\n\nQuestion: ${q}`,
          },
        ],
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      out.textContent = `Error ${res.status}: ${data?.error?.message || "request failed"}`;
    } else {
      out.textContent = (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n").trim() || "(empty response)";
    }
  } catch (e) {
    out.textContent = "Network error calling Anthropic. Check your key and connection.";
  } finally {
    $("askBtn").disabled = false;
    $("askBtn").textContent = "Ask Claude";
  }
});

function formatBrief(d) {
  if (!d) return "";
  const L = [];
  L.push(`COMPANY BRIEF — ${d.title || d.host}`);
  L.push(`URL: ${d.url}`);
  if (d.description) L.push(`\nDescription:\n${d.description}`);
  if (d.headings.length) L.push(`\nKey pages / headings:\n- ${d.headings.slice(0, 12).join("\n- ")}`);
  if (d.tech.length) L.push(`\nDetected tech / tools:\n- ${d.tech.join("\n- ")}`);
  if (d.emails.length) L.push(`\nEmails on page:\n- ${d.emails.join("\n- ")}`);
  if (d.phones.length) L.push(`\nPhones on page:\n- ${d.phones.join("\n- ")}`);
  if (d.socials.length) L.push(`\nSocial links:\n- ${d.socials.join("\n- ")}`);
  if (d.signals.length) L.push(`\nBuying / growth signals:\n- ${d.signals.join("\n- ")}`);
  return L.join("\n");
}

// ---- runs inside the page ----
function scrapePage() {
  const txt = document.body.innerText || "";
  const html = document.documentElement.outerHTML;

  const meta = (n) =>
    document.querySelector(`meta[name="${n}"]`)?.content ||
    document.querySelector(`meta[property="og:${n}"]`)?.content || "";

  const uniq = (arr) => [...new Set(arr)];

  const emails = uniq((txt.match(/[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}/gi) || []))
    .filter((e) => !/\.(png|jpg|jpeg|gif|svg|webp)$/i.test(e)).slice(0, 8);

  const phones = uniq((txt.match(/(\+?\d[\d\-\s().]{7,}\d)/g) || []).map((p) => p.trim()))
    .filter((p) => p.replace(/\D/g, "").length >= 9 && p.replace(/\D/g, "").length <= 15).slice(0, 6);

  const socials = uniq(
    Array.from(document.querySelectorAll("a[href]"))
      .map((a) => a.href)
      .filter((h) => /linkedin\.com|twitter\.com|x\.com|facebook\.com|instagram\.com|youtube\.com|github\.com\/[^\/]+$/i.test(h))
  ).slice(0, 8);

  const headings = uniq(
    Array.from(document.querySelectorAll("h1, h2"))
      .map((h) => h.innerText.trim())
      .filter((t) => t && t.length < 90)
  );

  // tech / tool fingerprints from scripts + html
  const fp = [
    ["Google Analytics", /google-analytics\.com|gtag\(|googletagmanager/i],
    ["Segment", /cdn\.segment\.com|analytics\.js/i],
    ["HubSpot", /js\.hs-scripts\.com|hubspot/i],
    ["Marketo", /marketo|mktoForms/i],
    ["Salesforce / Pardot", /pardot|salesforce|force\.com/i],
    ["Intercom", /widget\.intercom\.io|intercom/i],
    ["Drift", /js\.driftt\.com|drift\.com/i],
    ["Zendesk", /zendesk|zdassets/i],
    ["Stripe", /js\.stripe\.com/i],
    ["Shopify", /cdn\.shopify\.com|shopify/i],
    ["Webflow", /webflow/i],
    ["WordPress", /wp-content|wp-json/i],
    ["React", /__REACT|react(\.production)?\.min\.js|data-reactroot/i],
    ["Next.js", /__NEXT_DATA__|\/_next\//i],
    ["Cloudflare", /cloudflare|cdnjs\.cloudflare/i],
    ["Calendly", /calendly\.com/i],
    ["Gong", /gong\.io/i],
    ["Apollo", /apollo\.io/i],
  ];
  const tech = fp.filter(([, re]) => re.test(html)).map(([n]) => n);

  // buying / growth signals
  const signals = [];
  if (/\bcareers?\b|we'?re hiring|join (our|the) team|open (roles|positions)/i.test(txt)) signals.push("Hiring (careers page / hiring language found)");
  if (/series [a-d]|raised|funding|venture|seed round/i.test(txt)) signals.push("Funding language present");
  if (/request a demo|book a demo|free trial|get started/i.test(txt)) signals.push("Self-serve / demo CTA (active GTM motion)");
  if (/enterprise|sso|soc ?2|gdpr|hipaa/i.test(txt)) signals.push("Enterprise/compliance signals (SOC2/SSO/GDPR/HIPAA)");
  if (/pricing/i.test(txt)) signals.push("Public pricing page");

  return {
    url: location.href,
    host: location.host,
    title: document.title || meta("title"),
    description: meta("description"),
    headings,
    tech,
    emails,
    phones,
    socials,
    signals,
  };
}
