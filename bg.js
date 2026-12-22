const CCTLDS = new Set(
  "ac ad ae af ag ai al am an ao aq ar as at au aw ax az ba bb bd be bf bg bh bi bj bm bn bo br bs bt bv bw by bz ca cc cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec ee eg eh er es et eu fi fj fk fm fo fr ga gb gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im in io iq ir is it je jm jo jp ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc md me mf mg mh mk ml mm mn mo mp mq mr ms mt mu mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz om pa pe pf pg ph pk pl pm pn pr ps pt pw py qa re ro rs ru rw sa sb sc sd se sg sh si sj sk sl sm sn so sr ss st su sv sx sy sz tc td tf tg th tj tk tl tm tn to tr tt tv tw tz ua ug uk us uy uz va vc ve vg vi vn vu wf ws xk ye yt za zm zw".split(
    " "
  )
);

const BLACKLISTED_PATHS = new Set(
  "/reel /about /tr /privacy /download /pg /settings /vp /profiles /sharer /share /intent".split(
    " "
  )
);

const SOCIAL_MEDIA_PLATFORMS = {
  instagram:
    /((?:https?:\/\/)?(?:www\.)?(?:instagram\.com|instagr\.am)\/([A-Za-z0-9_.]{2,30}))/gi,
  facebook:
    /(?:https?:)?\/\/(?:www\.)?(?:facebook|fb)\.com\/((?![A-Za-z]+\.php)(?!marketplace|gaming|watch|me|messages|help|search|groups|sharer|share)[A-Za-z0-9_\-.]+)\/?/gi,
  youtube:
    /(?:https?:)?\/\/(?:[A-Za-z]+\.)?youtube\.com\/(channel\/[A-Za-z0-9_-]+|user\/[A-Za-z0-9_-]+|@[A-Za-z0-9_.-]+)\/?/gi,
  linkedin:
    /(?:https?:)?\/\/(?:[\w]+\.)?linkedin\.com\/((company|school)\/[A-Za-z0-9\u00c0-\u00ff._-]+|in\/[\w\-_\u00c0-\u00ff%]+)\/?/gi,
  twitter:
    /(?:https?:\/\/)?(?:www\.)?(?:twitter\.com|x\.com)\/(?!(oauth|account|tos|privacy|signup|home|hashtag|search|login|widgets|i|settings|start|share|intent|oct)(?:['"?./\\]|$))([A-Za-z0-9_]{1,15})/gim,
  email: /\b[A-Z0-9._%+-]{1,64}@(?!-)(?:[A-Z0-9-]+\.)+[A-Z]{2,24}\b/gi,
};

const CONTACT_PAGE_PATHS = [
  "/contact-us",
  "/contact",
  "/contact-me",
  "/about-us",
  "/about",
  "/team",
  "/our-team",
  "/support",
  "/sales",
  "/location",
  "/reach-us",
  "/enquiry",
  "/inquiry",
];

const EMAIL_BLACKLIST = [
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".css",
  ".js",
  ".woff",
  ".woff2",
  ".ttf",
  ".ico",
  "wixpress.com",
  "sentry.io",
  "sentry-next",
  "noreply",
  "no-reply",
  "donotreply",
  "do-not-reply",
  "abuse@",
  "postmaster@",
  "mailer-daemon",
  "domain.com",
  "example.com",
  "email.com",
  "test.com",
  "yourname",
  "yourdomain",
  "username@",
  "wix.com",
  "godaddy.com",
  "wordpress.com",
  "googleusercontent.com",
  "cloudflare.com",
  "schema.org",
  "w3.org",
];

const SOCIAL_MEDIA_DOMAINS = new Set([
  "instagram",
  "facebook",
  "youtube",
  "linkedin",
  "twitter",
]);

const SKIP_CRAWL_HOSTS = [
  "facebook.com",
  "fb.com",
  "instagram.com",
  "linkedin.com",
  "twitter.com",
  "x.com",
  "youtube.com",
  "wa.me",
  "whatsapp.com",
  "justdial.com",
  "indiamart.com",
  "sulekha.com",
  "zomato.com",
  "swiggy.com",
  "practo.com",
  "google.com",
  "google.co.in",
  "goo.gl",
  "bit.ly",
  "linktr.ee",
  "play.google.com",
];

const MAX_SUBPAGES = 5;
const FETCH_TIMEOUT_MS = 7000;
const MAX_HTML_LENGTH = 1500000;

function getTimestamp() {
  return `[${new Date().toISOString()}]`;
}

function decode_cf_email(hex) {
  try {
    let email = "";
    const key = parseInt(hex.slice(0, 2), 16);
    for (let i = 2; i < hex.length; i += 2) {
      email += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
    }
    return email;
  } catch (e) {
    return "";
  }
}

function get_domain(urlStr) {
  const parts = new URL(urlStr).host.toLowerCase().split(".");
  if (parts.length >= 3 && CCTLDS.has(parts[parts.length - 1])) {
    return parts[parts.length - 3];
  }
  return parts.length >= 2 ? parts[parts.length - 2] : parts[0];
}

function normalizeUrl(raw) {
  if (!raw || typeof raw !== "string") return "";
  let url = raw.trim();
  if (url.startsWith("//")) url = "https:" + url;
  else if (!/^https?:\/\//i.test(url)) url = "https://" + url;
  return url;
}

function shouldSkipCrawlHost(urlStr) {
  try {
    const host = new URL(urlStr).hostname.toLowerCase().replace(/^www\./, "");
    return SKIP_CRAWL_HOSTS.some((d) => host === d || host.endsWith("." + d));
  } catch (e) {
    return true;
  }
}

function normalize_social_link(raw) {
  try {
    const urlStr = normalizeUrl(raw);
    const u = new URL(urlStr);
    if (u.protocol === "http:" || !u.protocol) u.protocol = "https:";
    if (u.host === "instagram.com") u.host = "www.instagram.com";
    if (u.host === "facebook.com") u.host = "www.facebook.com";
    if (u.host === "yelp.com") u.host = "www.yelp.com";
    if (u.host === "www.twitter.com") u.host = "twitter.com";
    if (u.host === "www.x.com") u.host = "x.com";
    if (u.pathname.length > 1 && u.pathname.endsWith("/")) {
      u.pathname = u.pathname.slice(0, -1);
    }
    if (BLACKLISTED_PATHS.has(u.pathname.toLowerCase())) return "";
    return u.toString();
  } catch (e) {
    return "";
  }
}

function cleanEmailCandidate(raw) {
  if (!raw || typeof raw !== "string") return "";
  let e = raw
    .replace(/\\?u003e/gi, "")
    .replace(/^mailto:/i, "")
    .split("?")[0]
    .trim()
    .toLowerCase();
  e = e.replace(/^[<("'\s]+|[>)"'.,;\s]+$/g, "");
  if (!e || e.length > 120) return "";
  if (EMAIL_BLACKLIST.some((bad) => e.includes(bad))) return "";
  if (!/^[a-z0-9._%+-]+@(?!-)(?:[a-z0-9-]+\.)+[a-z]{2,24}$/i.test(e)) return "";
  return e;
}

function emptyResult() {
  return {
    instagram: new Set(),
    facebook: new Set(),
    youtube: new Set(),
    linkedin: new Set(),
    twitter: new Set(),
    email: new Set(),
  };
}

async function fetchUrlContent(url, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
    });
    if (!resp.ok) return "";
    const contentType = (resp.headers.get("content-type") || "").toLowerCase();
    if (
      contentType &&
      !contentType.includes("text/html") &&
      !contentType.includes("text/plain") &&
      !contentType.includes("application/xhtml")
    ) {
      return "";
    }
    const text = await resp.text();
    return text.length > MAX_HTML_LENGTH ? text.slice(0, MAX_HTML_LENGTH) : text;
  } catch (err) {
    console.warn(
      getTimestamp(),
      "fetch error:",
      url,
      err.name === "AbortError" ? "timeout" : err.message
    );
    return "";
  } finally {
    clearTimeout(timer);
  }
}

async function extractemail(rawUrl, _name, deepSearch, visited = new Set()) {
  try {
    const url = normalizeUrl(rawUrl);
    if (!url || shouldSkipCrawlHost(url)) return emptyResult();

    const canonical = url.replace(/#.*$/, "");
    if (visited.has(canonical)) return emptyResult();
    visited.add(canonical);

    const html = await fetchUrlContent(canonical);
    if (!html || typeof html !== "string" || html.length < 10) {
      return emptyResult();
    }

    const text = html.normalize("NFKC");
    const result = emptyResult();
    let parsedBase;
    try {
      parsedBase = new URL(canonical);
    } catch (e) {
      return result;
    }

    // Regex scan on page text
    for (const key in SOCIAL_MEDIA_PLATFORMS) {
      const matches = text.match(SOCIAL_MEDIA_PLATFORMS[key]);
      if (!matches) continue;
      for (const m of matches) {
        if (!m) continue;
        if (key === "email") {
          const cleaned = cleanEmailCandidate(m);
          if (cleaned) result.email.add(cleaned);
        } else {
          const norm = normalize_social_link(m);
          if (norm) result[key].add(norm);
        }
      }
    }

    // Decode ALL Cloudflare obfuscated emails
    const cfRegex = /data-cfemail=["']([a-f0-9]+)["']/gi;
    let cfMatch;
    while ((cfMatch = cfRegex.exec(text)) !== null) {
      const decoded = cleanEmailCandidate(decode_cf_email(cfMatch[1]));
      if (decoded) result.email.add(decoded);
    }

    // Extract href links (mailto:, same-host contact pages, social links)
    const hrefRegex = /<a[^>]+href=["']([^"'#]+)["']/gi;
    const links = [];
    let match;
    while ((match = hrefRegex.exec(text)) !== null) {
      const href = match[1].trim();
      if (!href) continue;
      if (/^mailto:/i.test(href)) {
        const cleaned = cleanEmailCandidate(href);
        if (cleaned) result.email.add(cleaned);
        continue;
      }
      if (/^(tel|javascript|data):/i.test(href)) continue;
      try {
        links.push(new URL(href, parsedBase).toString());
      } catch (e) {}
    }

    const contactPages = [];
    const contactSeen = new Set();
    const baseHost = parsedBase.hostname.toLowerCase().replace(/^www\./, "");

    for (const link of links) {
      try {
        const u = new URL(link);
        const host = u.hostname.toLowerCase().replace(/^www\./, "");
        const path = u.pathname.toLowerCase();

        // Social links
        for (const domain of SOCIAL_MEDIA_DOMAINS) {
          const isMatch =
            domain === "twitter"
              ? host === "twitter.com" || host === "x.com"
              : host === `${domain}.com` || host.endsWith(`.${domain}.com`);
          if (isMatch) {
            const norm = normalize_social_link(link);
            if (norm) result[domain].add(norm);
            break;
          }
        }

        // Same-domain contact/about pages only (capped at MAX_SUBPAGES)
        if (
          deepSearch &&
          host === baseHost &&
          contactPages.length < MAX_SUBPAGES &&
          !contactSeen.has(u.origin + u.pathname) &&
          !visited.has(link) &&
          !/\.(pdf|jpg|jpeg|png|gif|webp|svg|zip|doc|docx)$/i.test(path) &&
          CONTACT_PAGE_PATHS.some((p) => path.includes(p))
        ) {
          contactSeen.add(u.origin + u.pathname);
          contactPages.push(link);
        }
      } catch (e) {}
    }

    // Crawl contact pages only if we haven't already found a domain email or socials
    if (deepSearch && contactPages.length > 0 && result.email.size === 0) {
      const subResults = await Promise.all(
        contactPages.map((pageUrl) => extractemail(pageUrl, "", false, visited))
      );
      for (const sub of subResults) {
        if (!sub) continue;
        for (const key in sub) {
          sub[key].forEach((val) => result[key].add(val));
        }
      }
    }

    // Prefer emails matching website domain when available
    let siteDomain = null;
    try {
      siteDomain = get_domain(canonical);
    } catch (e) {}

    const allEmails = new Set();
    const domainEmails = new Set();
    result.email.forEach((raw) => {
      const cleaned = cleanEmailCandidate(raw);
      if (!cleaned) return;
      allEmails.add(cleaned);
      if (siteDomain && cleaned.includes(siteDomain)) {
        domainEmails.add(cleaned);
      }
    });
    result.email = domainEmails.size > 0 ? domainEmails : allEmails;

    return result;
  } catch (err) {
    console.warn(getTimestamp(), "extractemail error:", rawUrl, err);
    return emptyResult();
  }
}

chrome.runtime.onMessage.addListener(function (msg, _sender, sendResponse) {
  if (!msg || !msg.action) return false;

  if (msg.action === "openPage") {
    const payload = { leads: Array.isArray(msg.data) ? msg.data : [] };
    chrome.storage.local.set(payload, function () {
      chrome.tabs.create({ url: "dashboard.html" }, function () {
        sendResponse({ ok: true });
      });
    });
    return true;
  }

  if (msg.action === "saveLeads") {
    chrome.storage.local.set(
      {
        leads: Array.isArray(msg.data) ? msg.data : [],
        lastUpdated: Date.now(),
      },
      function () {
        sendResponse({ ok: true });
      }
    );
    return true;
  }

  if (msg.action === "clearLeads") {
    chrome.storage.local.set({ leads: [], lastUpdated: Date.now() }, function () {
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg.action === "access") {
    (async () => {
      const content = await fetchUrlContent(msg.data && msg.data.url);
      sendResponse(content);
    })();
    return true;
  }

  if (msg.action === "email") {
    (async () => {
      const data = msg.data || {};
      const extracted = await extractemail(
        data.website,
        data.name,
        Boolean(data.deep_search)
      );
      const output = {};
      for (const key in extracted) {
        output[key] = Array.from(extracted[key]);
      }
      sendResponse(output);
    })();
    return true;
  }

  // =========================================================
  // Safe Sequential Multi-Keyword Batch Controller
  // =========================================================
  if (msg.action === "startBatch") {
    (async () => {
      const cfg = msg.config || {};
      const rawList = Array.isArray(cfg.keywords) ? cfg.keywords : [];
      const seenKw = new Set();
      const keywords = [];
      for (const item of rawList) {
        const kw = String(item || "").trim();
        const key = kw.toLowerCase();
        if (!kw || seenKw.has(key)) continue;
        seenKw.add(key);
        keywords.push(kw);
      }

      if (keywords.length === 0) {
        sendResponse({ ok: false, error: "Please enter at least 1 valid keyword." });
        return;
      }

      const MAX_BATCH_KEYWORDS = 50;
      const MIN_SAFE_DELAY_SEC = 5;
      if (keywords.length > MAX_BATCH_KEYWORDS) {
        sendResponse({
          ok: false,
          error: `Safety limit: max ${MAX_BATCH_KEYWORDS} keywords per batch.`,
        });
        return;
      }

      let delayMinSec = Math.max(MIN_SAFE_DELAY_SEC, Number(cfg.delayMinSec) || 8);
      let delayMaxSec = Math.max(delayMinSec, Number(cfg.delayMaxSec) || 15);
      const maxPerKeyword = Math.max(0, parseInt(cfg.maxPerKeyword, 10) || 0);
      const clearBefore = Boolean(cfg.clearBefore);

      if (clearBefore) {
        await chrome.storage.local.set({ leads: [], lastUpdated: Date.now() });
      }

      const firstUrl = `https://www.google.com/maps/search/${encodeURIComponent(keywords[0])}`;
      const tab = await chrome.tabs.create({ url: firstUrl, active: true });

      const batchJob = {
        active: true,
        paused: false,
        captchaPaused: false,
        completed: false,
        tabId: tab.id,
        keywords,
        currentIndex: 0,
        delayMinSec,
        delayMaxSec,
        maxPerKeyword,
        perKeywordCounts: {},
        statusText: `Starting 1/${keywords.length}: "${keywords[0]}"`,
        startedAt: Date.now(),
        updatedAt: Date.now(),
      };

      await chrome.storage.local.set({ batchJob });
      sendResponse({ ok: true, batchJob });
    })();
    return true;
  }

  if (msg.action === "getBatchForSender") {
    chrome.storage.local.get(["batchJob"], (data) => {
      const job = data.batchJob || null;
      const senderTabId = _sender && _sender.tab ? _sender.tab.id : null;
      const isBatchTab = Boolean(job && job.active && senderTabId !== null && job.tabId === senderTabId);
      sendResponse({ isBatchTab, batchJob: job });
    });
    return true;
  }

  if (msg.action === "batchUpdateProgress") {
    chrome.storage.local.get(["batchJob"], (data) => {
      const job = data.batchJob;
      if (!job) {
        sendResponse({ ok: false });
        return;
      }
      if (typeof msg.statusText === "string") job.statusText = msg.statusText;
      if (msg.keyword && typeof msg.addedCount === "number") {
        job.perKeywordCounts = job.perKeywordCounts || {};
        job.perKeywordCounts[msg.keyword] = msg.addedCount;
      }
      job.updatedAt = Date.now();
      chrome.storage.local.set({ batchJob: job }, () => sendResponse({ ok: true, batchJob: job }));
    });
    return true;
  }

  if (msg.action === "batchKeywordDone") {
    (async () => {
      const data = await chrome.storage.local.get(["batchJob"]);
      const job = data.batchJob;
      if (!job || !job.active) {
        sendResponse({ ok: false, done: true });
        return;
      }

      const senderTabId = _sender && _sender.tab ? _sender.tab.id : null;
      if (senderTabId !== null && job.tabId !== senderTabId) {
        sendResponse({ ok: false, ignored: true });
        return;
      }

      job.perKeywordCounts = job.perKeywordCounts || {};
      const kw = msg.keyword || job.keywords[job.currentIndex] || "";
      if (kw) {
        job.perKeywordCounts[kw] = Number(msg.addedCount) || 0;
      }

      const nextIndex = job.currentIndex + 1;
      if (nextIndex >= job.keywords.length) {
        job.active = false;
        job.paused = false;
        job.completed = true;
        job.statusText = `Batch complete! ${job.keywords.length} keywords done.`;
        job.updatedAt = Date.now();
        await chrome.storage.local.set({ batchJob: job });
        sendResponse({ ok: true, done: true, batchJob: job });
        return;
      }

      const min = Math.max(5, Number(job.delayMinSec) || 8);
      const max = Math.max(min, Number(job.delayMaxSec) || 15);
      const waitSec = Math.floor(Math.random() * (max - min + 1)) + min;

      job.nextIndex = nextIndex;
      job.statusText = `Cooldown ${waitSec}s before "${job.keywords[nextIndex]}" (${nextIndex + 1}/${job.keywords.length})`;
      job.updatedAt = Date.now();
      await chrome.storage.local.set({ batchJob: job });

      sendResponse({
        ok: true,
        done: false,
        waitSec,
        nextKeyword: job.keywords[nextIndex],
        nextIndex,
        totalKeywords: job.keywords.length,
        batchJob: job,
      });
    })();
    return true;
  }

  if (msg.action === "batchAdvanceNext") {
    (async () => {
      const data = await chrome.storage.local.get(["batchJob"]);
      const job = data.batchJob;
      if (!job || !job.active || job.paused) {
        sendResponse({ ok: false });
        return;
      }

      const targetIndex =
        typeof msg.nextIndex === "number" ? msg.nextIndex : job.currentIndex + 1;

      if (targetIndex >= job.keywords.length) {
        job.active = false;
        job.paused = false;
        job.completed = true;
        job.statusText = `Batch complete! ${job.keywords.length} keywords done.`;
        job.updatedAt = Date.now();
        await chrome.storage.local.set({ batchJob: job });
        sendResponse({ ok: true, done: true });
        return;
      }

      job.currentIndex = targetIndex;
      delete job.nextIndex;
      job.captchaPaused = false;
      const kw = job.keywords[targetIndex];
      job.statusText = `Running ${targetIndex + 1}/${job.keywords.length}: "${kw}"`;
      job.updatedAt = Date.now();
      await chrome.storage.local.set({ batchJob: job });

      const nextUrl = `https://www.google.com/maps/search/${encodeURIComponent(kw)}`;
      try {
        await chrome.tabs.update(job.tabId, { url: nextUrl });
        sendResponse({ ok: true, url: nextUrl });
      } catch (err) {
        const newTab = await chrome.tabs.create({ url: nextUrl, active: true });
        job.tabId = newTab.id;
        await chrome.storage.local.set({ batchJob: job });
        sendResponse({ ok: true, url: nextUrl, newTabId: newTab.id });
      }
    })();
    return true;
  }

  if (msg.action === "batchCaptchaPaused") {
    chrome.storage.local.get(["batchJob"], (data) => {
      const job = data.batchJob;
      if (!job) {
        sendResponse({ ok: false });
        return;
      }
      job.paused = true;
      job.captchaPaused = true;
      job.statusText = "Paused: verification check detected. Complete it, then click Resume.";
      job.updatedAt = Date.now();
      chrome.storage.local.set({ batchJob: job }, () => sendResponse({ ok: true, batchJob: job }));
    });
    return true;
  }

  if (msg.action === "batchPause") {
    chrome.storage.local.get(["batchJob"], (data) => {
      const job = data.batchJob;
      if (!job || !job.active) {
        sendResponse({ ok: false });
        return;
      }
      job.paused = true;
      job.statusText = `Paused at ${job.currentIndex + 1}/${job.keywords.length}: "${job.keywords[job.currentIndex]}"`;
      job.updatedAt = Date.now();
      chrome.storage.local.set({ batchJob: job }, () => sendResponse({ ok: true, batchJob: job }));
    });
    return true;
  }

  if (msg.action === "batchResume") {
    (async () => {
      const data = await chrome.storage.local.get(["batchJob"]);
      const job = data.batchJob;
      if (!job || !job.active) {
        sendResponse({ ok: false });
        return;
      }
      job.paused = false;
      job.captchaPaused = false;
      const kw = job.keywords[job.currentIndex];
      job.statusText = `Resuming ${job.currentIndex + 1}/${job.keywords.length}: "${kw}"`;
      job.updatedAt = Date.now();
      await chrome.storage.local.set({ batchJob: job });

      // Reload current keyword safely if user wants to continue
      if (msg.reloadCurrentTab && job.tabId) {
        try {
          await chrome.tabs.reload(job.tabId);
        } catch (_) {
          const url = `https://www.google.com/maps/search/${encodeURIComponent(kw)}`;
          const newTab = await chrome.tabs.create({ url, active: true });
          job.tabId = newTab.id;
          await chrome.storage.local.set({ batchJob: job });
        }
      }
      sendResponse({ ok: true, batchJob: job });
    })();
    return true;
  }

  if (msg.action === "batchStop") {
    chrome.storage.local.get(["batchJob"], (data) => {
      const job = data.batchJob;
      if (!job) {
        sendResponse({ ok: false });
        return;
      }
      job.active = false;
      job.paused = false;
      job.captchaPaused = false;
      job.completed = false;
      job.statusText = `Stopped at ${job.currentIndex + 1}/${job.keywords.length}. Data saved.`;
      job.updatedAt = Date.now();
      chrome.storage.local.set({ batchJob: job }, () => sendResponse({ ok: true, batchJob: job }));
    });
    return true;
  }

  return false;
});

// Cleanly pause batch if the user closes the batch scraping tab
chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.local.get(["batchJob"], (data) => {
    const job = data.batchJob;
    if (job && job.active && job.tabId === tabId) {
      job.paused = true;
      job.tabId = null;
      job.statusText = `Tab closed — paused at ${job.currentIndex + 1}/${job.keywords.length}. Click Resume to continue.`;
      job.updatedAt = Date.now();
      chrome.storage.local.set({ batchJob: job });
    }
  });
});
