(() => {
  "use strict";

  if (window.__gmsContentScriptLoaded) return;
  window.__gmsContentScriptLoaded = true;

  let autoExtractFlag = false;
  let collectEmail = true;
  let leads = [];
  let hydrated = false;
  const pendingApiPayloads = [];
  const leadIndexByKey = new Map();
  const emailQueue = [];
  const queuedEmailKeys = new Set();
  let activeEmailWorkers = 0;
  let emailsChecked = 0;
  let emailsFoundCount = 0;
  let saveTimer = null;
  let statusMessage = "Ready";

  // Batch mode state (only active on the dedicated batch tab)
  let batchState = {
    isBatchTab: false,
    job: null,
    currentKeyword: "",
    keywordAddedCount: 0,
    cooldownTimer: null,
    cooldownRemaining: 0,
    aborted: false,
    paused: false,
  };

  const EMAIL_CONCURRENCY = 3;
  const SCROLL_STALL_LIMIT = 14;

  let ui = {
    root: null,
    leadsInfo: null,
    subStats: null,
    statusEl: null,
    batchBox: null,
    batchLabel: null,
    batchBarFill: null,
    batchPauseBtn: null,
    batchSkipBtn: null,
    batchStopBtn: null,
    startBtn: null,
    exportBtn: null,
    clearBtn: null,
    emailToggle: null,
  };

  function getCurrentSearchKeyword() {
    if (batchState.isBatchTab && batchState.currentKeyword) {
      return batchState.currentKeyword;
    }
    try {
      const m = location.pathname.match(/\/maps\/search\/([^/]+)/i);
      if (m && m[1]) {
        return decodeURIComponent(m[1].replace(/\+/g, " ")).trim();
      }
      const q = new URLSearchParams(location.search).get("q");
      if (q) return q.trim();
    } catch (_) {}
    const input = document.querySelector('#searchboxinput, input[name="q"]');
    if (input && input.value) return input.value.trim();
    return "";
  }

  function isVerificationPage() {
    try {
      if (/\/sorry\//i.test(location.pathname) || /\/sorry/i.test(location.href)) {
        return true;
      }
      if (document.querySelector('form[action*="sorry"], #captcha-form, iframe[src*="recaptcha"]')) {
        return true;
      }
      const bodyText = (document.body?.innerText || "").slice(0, 1500).toLowerCase();
      if (
        bodyText.includes("unusual traffic from your computer") ||
        bodyText.includes("verify you are human") ||
        bodyText.includes("our systems have detected unusual traffic")
      ) {
        return true;
      }
    } catch (_) {}
    return false;
  }

  function getLeadKey(lead) {
    if (lead.placeID && lead.placeID.length > 5) return "pid:" + lead.placeID;
    const name = (lead.name || "").trim().toLowerCase();
    const addr = (lead.address || "").trim().toLowerCase().slice(0, 35);
    if (lead.latitude && lead.longitude) {
      return `geo:${name}|${Number(lead.latitude).toFixed(4)},${Number(lead.longitude).toFixed(4)}`;
    }
    return `na:${name}|${addr}`;
  }

  function rebuildIndexes() {
    leadIndexByKey.clear();
    leads.forEach((lead, idx) => {
      if (!lead || !lead.name) return;
      leadIndexByKey.set(getLeadKey(lead), idx);
      const nameOnlyKey = "nm:" + lead.name.toLowerCase();
      if (!leadIndexByKey.has(nameOnlyKey)) {
        leadIndexByKey.set(nameOnlyKey, idx);
      }
    });
  }

  function saveLeadsNow() {
    if (!hydrated) return Promise.resolve();
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    return new Promise((resolve) => {
      try {
        chrome.storage.local.set({ leads, lastUpdated: Date.now() }, () => resolve());
      } catch (e) {
        try {
          chrome.runtime.sendMessage({ action: "saveLeads", data: leads }, () => resolve());
        } catch (_) {
          resolve();
        }
      }
    });
  }

  function scheduleSaveLeads() {
    if (!hydrated || saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveLeadsNow();
    }, 600);
  }

  function hydrateExistingLeads() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(["leads"], (data) => {
          const existing = Array.isArray(data?.leads) ? data.leads : [];
          leads = existing.slice();
          rebuildIndexes();
          hydrated = true;
          // Flush any API payloads captured before storage finished loading
          while (pendingApiPayloads.length > 0) {
            const payload = pendingApiPayloads.shift();
            processApiPayload(payload);
          }
          updateUI();
          resolve();
        });
      } catch (_) {
        hydrated = true;
        resolve();
      }
    });
  }

  function updateUI() {
    const total = leads.length;
    if (ui.leadsInfo) {
      ui.leadsInfo.textContent = `Leads: ${total}`;
    }
    if (ui.exportBtn) {
      ui.exportBtn.textContent = `Export Leads (${total})`;
    }
    if (ui.subStats && window.GMSFilters) {
      let mobileCount = 0;
      let noWebCount = 0;
      let emailCount = 0;
      for (const l of leads) {
        const p = window.GMSFilters.validateIndianPhone(l.phone);
        const w = window.GMSFilters.validateWebsite(l.website);
        const em = window.GMSFilters.validateEmail(l.email);
        if (p.isValidIndianMobile) mobileCount++;
        if (!w.hasOwnWebsite) noWebCount++;
        if (em.hasValidEmail) emailCount++;
      }
      ui.subStats.innerHTML =
        `<span>📱 ${mobileCount}</span>` +
        `<span>📧 ${emailCount}</span>` +
        `<span>🌐✗ ${noWebCount}</span>`;
    }
    if (ui.statusEl) {
      ui.statusEl.textContent = statusMessage;
    }

    if (ui.batchBox) {
      if (batchState.isBatchTab && batchState.job) {
        const job = batchState.job;
        const totalKw = job.keywords.length;
        const idx = Math.min(job.currentIndex + 1, totalKw);
        const kw = job.keywords[job.currentIndex] || "";
        ui.batchBox.style.display = "flex";
        if (ui.batchLabel) {
          ui.batchLabel.textContent = `Batch ${idx}/${totalKw}: "${kw}"`;
        }
        if (ui.batchBarFill) {
          const pct = Math.round(((job.currentIndex) / Math.max(1, totalKw)) * 100);
          ui.batchBarFill.style.width = `${pct}%`;
        }
        if (ui.batchPauseBtn) {
          ui.batchPauseBtn.textContent = batchState.paused || job.paused ? "Resume" : "Pause";
        }
      } else {
        ui.batchBox.style.display = "none";
      }
    }
  }

  function upsertLeads(incoming) {
    if (!Array.isArray(incoming) || incoming.length === 0) return 0;
    let added = 0;
    let updated = 0;
    const kw = getCurrentSearchKeyword();

    for (const raw of incoming) {
      if (!raw || !raw.name || !String(raw.name).trim()) continue;
      raw.name = String(raw.name).trim();

      const primaryKey = getLeadKey(raw);
      const nameOnlyKey = "nm:" + raw.name.toLowerCase();
      let existingIdx = leadIndexByKey.has(primaryKey)
        ? leadIndexByKey.get(primaryKey)
        : undefined;

      if (existingIdx === undefined && raw.placeID && leadIndexByKey.has(nameOnlyKey)) {
        const candidateIdx = leadIndexByKey.get(nameOnlyKey);
        const candidate = leads[candidateIdx];
        if (candidate && !candidate.placeID) {
          existingIdx = candidateIdx;
        }
      }

      if (existingIdx !== undefined && leads[existingIdx]) {
        const target = leads[existingIdx];
        let changed = false;
        const fields = [
          "phone",
          "website",
          "address",
          "placeID",
          "cID",
          "category",
          "reviewCount",
          "averageRating",
          "latitude",
          "longitude",
          "mapsUrl",
          "searchKeyword",
        ];
        for (const f of fields) {
          const val = f === "searchKeyword" ? raw.searchKeyword || kw : raw[f];
          if (!target[f] && val) {
            target[f] = val;
            changed = true;
          }
        }
        for (const k in raw) {
          if (/^\d_/.test(k) && !target[k] && raw[k]) {
            target[k] = raw[k];
            changed = true;
          }
        }
        if (raw.placeID) leadIndexByKey.set("pid:" + raw.placeID, existingIdx);
        if (changed) {
          updated++;
          enqueueEmailCrawl(target, existingIdx);
        }
      } else {
        const cleanLead = {
          name: raw.name || "",
          phone: raw.phone || "",
          website: raw.website || "",
          address: raw.address || "",
          email: raw.email || "",
          instagram: raw.instagram || "",
          facebook: raw.facebook || "",
          linkedin: raw.linkedin || "",
          twitter: raw.twitter || "",
          youtube: raw.youtube || "",
          placeID: raw.placeID || "",
          cID: raw.cID || "",
          category: raw.category || "",
          reviewCount: raw.reviewCount !== undefined ? raw.reviewCount : "",
          averageRating: raw.averageRating !== undefined ? raw.averageRating : "",
          latitude: raw.latitude || "",
          longitude: raw.longitude || "",
          mapsUrl: raw.mapsUrl || "",
          searchKeyword: raw.searchKeyword || kw || "",
          source: raw.source || "api",
        };
        for (const k in raw) {
          if (/^\d_/.test(k)) cleanLead[k] = raw[k];
        }
        const idx = leads.length;
        leads.push(cleanLead);
        leadIndexByKey.set(primaryKey, idx);
        if (!leadIndexByKey.has(nameOnlyKey)) {
          leadIndexByKey.set(nameOnlyKey, idx);
        }
        added++;
        if (batchState.isBatchTab) {
          batchState.keywordAddedCount++;
        }
        enqueueEmailCrawl(cleanLead, idx);
      }
    }

    if (added > 0 || updated > 0) {
      if (!autoExtractFlag && activeEmailWorkers === 0 && !batchState.isBatchTab) {
        statusMessage = `Captured ${leads.length} leads`;
      }
      updateUI();
      scheduleSaveLeads();
    }
    return added;
  }

  function enqueueEmailCrawl(lead, idx) {
    if (!collectEmail || !lead.website) return;
    const key = getLeadKey(lead) + "|" + lead.website;
    if (queuedEmailKeys.has(key)) return;

    if (window.GMSFilters) {
      const webCheck = window.GMSFilters.validateWebsite(lead.website);
      if (!webCheck.hasOwnWebsite) return;
    }

    queuedEmailKeys.add(key);
    emailQueue.push({ idx, website: lead.website, name: lead.name });
    pumpEmailQueue();
  }

  function pumpEmailQueue() {
    while (activeEmailWorkers < EMAIL_CONCURRENCY && emailQueue.length > 0) {
      const job = emailQueue.shift();
      activeEmailWorkers++;
      if (!autoExtractFlag && !batchState.isBatchTab) {
        statusMessage = `Finding emails (${emailsChecked}/${emailsChecked + emailQueue.length + activeEmailWorkers})...`;
        updateUI();
      }
      chrome.runtime
        .sendMessage({
          action: "email",
          data: { website: job.website, name: job.name, deep_search: true },
        })
        .then((res) => {
          const target = leads[job.idx];
          if (target && res && typeof res === "object") {
            for (const key in res) {
              if (Array.isArray(res[key]) && res[key].length > 0) {
                target[key] = res[key].join(", ");
              }
            }
            if (target.email) emailsFoundCount++;
            scheduleSaveLeads();
          }
        })
        .catch(() => {})
        .finally(() => {
          activeEmailWorkers--;
          emailsChecked++;
          if (emailQueue.length === 0 && activeEmailWorkers === 0 && !autoExtractFlag && !batchState.isBatchTab) {
            statusMessage = `Done · ${emailsFoundCount} email(s) found`;
          }
          updateUI();
          pumpEmailQueue();
        });
    }
  }

  // =========================================================
  // 1) Resilient Google Maps API JSON Parser
  // =========================================================
  function stripJsonPrefix(raw) {
    if (typeof raw !== "string") return "";
    let s = raw.trim();
    s = s.replace(/^\/\*""\*\/\s*/, "");
    if (s.startsWith(")]}'")) {
      const nl = s.indexOf("\n");
      s = nl !== -1 ? s.slice(nl + 1) : s.slice(4);
    }
    return s.trim();
  }

  function parseJsonSafely(raw) {
    const cleaned = stripJsonPrefix(raw);
    if (!cleaned) return null;
    try {
      const parsed = JSON.parse(cleaned);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && typeof parsed.d === "string") {
        const inner = stripJsonPrefix(parsed.d);
        return JSON.parse(inner);
      }
      return parsed;
    } catch (e) {
      return null;
    }
  }

  function extractPlaceFromArray(e) {
    if (!Array.isArray(e)) return null;
    const name = typeof e[11] === "string" ? e[11].trim() : "";
    if (!name || name.length > 200) return null;

    const hasCoords =
      Array.isArray(e[9]) &&
      typeof e[9][2] === "number" &&
      typeof e[9][3] === "number";
    const hasPlaceId = typeof e[78] === "string" && e[78].length > 5;
    const hasAddress = Array.isArray(e[2]) && e[2].length > 0;
    const hasWebsite = Array.isArray(e[7]) && typeof e[7][0] === "string";
    if (!hasCoords && !hasPlaceId && !hasAddress && !hasWebsite) return null;

    let website = "";
    try {
      if (typeof e[7]?.[0] === "string") website = e[7][0];
    } catch (_) {}

    let phone = "";
    try {
      phone = e[178]?.[0]?.[0] || e[178]?.[0]?.[1]?.[0]?.[0] || "";
    } catch (_) {}

    let reviewCount = "";
    let averageRating = "";
    try {
      if (e[4]?.[8] !== undefined && e[4]?.[8] !== null) reviewCount = e[4][8];
      if (e[4]?.[7] !== undefined && e[4]?.[7] !== null) averageRating = e[4][7];
    } catch (_) {}

    let category = "";
    try {
      if (Array.isArray(e[13])) category = e[13].join("; ");
    } catch (_) {}

    let placeID = "";
    try {
      if (typeof e[78] === "string") placeID = e[78];
    } catch (_) {}

    let cID = "";
    try {
      cID = e[37]?.[0]?.[0]?.[29]?.[1] || "";
    } catch (_) {}

    let address = "";
    try {
      if (Array.isArray(e[2])) address = e[2].filter(Boolean).join(", ");
    } catch (_) {}

    let latitude = "";
    let longitude = "";
    try {
      if (hasCoords) {
        latitude = e[9][2];
        longitude = e[9][3];
      }
    } catch (_) {}

    const hours = {};
    try {
      const daysArr = e[203]?.[0];
      if (Array.isArray(daysArr)) {
        const list = [];
        for (const dayRow of daysArr) {
          if (!Array.isArray(dayRow)) continue;
          const dayName = dayRow[0];
          const timeStr = (Array.isArray(dayRow[3]) ? dayRow[3] : [])
            .map((t) => (Array.isArray(t) ? t[0] : ""))
            .filter(Boolean)
            .join(", ");
          list.push({ day: dayName, hours: timeStr, weekDay: dayRow[1] });
        }
        list.sort((a, b) => (a.weekDay || 0) - (b.weekDay || 0));
        for (const item of list) {
          if (item.day) hours[`${item.weekDay}_${item.day}`] = item.hours;
        }
      }
    } catch (_) {}

    return {
      name,
      phone,
      website,
      address,
      placeID,
      cID,
      category,
      reviewCount,
      averageRating,
      latitude,
      longitude,
      source: "api",
      ...hours,
    };
  }

  function extractPlacesFromResponse(root) {
    const found = [];
    if (!root) return found;

    const tryFeedList = (feedArr) => {
      if (!Array.isArray(feedArr)) return false;
      let hit = 0;
      for (const item of feedArr) {
        if (!Array.isArray(item)) continue;
        const candidate = item[item.length - 1];
        const parsed = extractPlaceFromArray(candidate) || extractPlaceFromArray(item);
        if (parsed) {
          found.push(parsed);
          hit++;
        }
      }
      return hit > 0;
    };

    if (Array.isArray(root)) {
      if (tryFeedList(root[64])) return found;
      if (Array.isArray(root[0]) && tryFeedList(root[0][1])) return found;
      const single = extractPlaceFromArray(root[6]);
      if (single) return [single];
    }

    const seen = new WeakSet();
    function walk(node, depth) {
      if (!Array.isArray(node) || depth > 7 || seen.has(node)) return;
      seen.add(node);

      const direct = extractPlaceFromArray(node);
      if (direct) {
        found.push(direct);
        return;
      }
      for (let i = 0; i < node.length; i++) {
        if (Array.isArray(node[i])) {
          walk(node[i], depth + 1);
        }
      }
    }
    walk(root, 0);
    return found;
  }

  function processApiPayload(rawData) {
    try {
      const root = parseJsonSafely(rawData);
      if (!root) return;
      const extracted = extractPlacesFromResponse(root);
      if (extracted.length > 0) {
        upsertLeads(extracted);
      }
    } catch (err) {
      console.warn("[GMS] Parse error:", err);
    }
  }

  window.addEventListener("message", function (event) {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.type !== "search" || !msg.data) return;

    if (!hydrated) {
      pendingApiPayloads.push(msg.data);
      return;
    }
    processApiPayload(msg.data);
  });

  // =========================================================
  // 2) Automatic DOM Scraper Fallback
  // =========================================================
  const PHONE_TEXT_RE =
    /(?:\+91[\s\-./]?\d{2,5}[\s\-./]?\d{3,5}[\s\-./]?\d{3,5}|\b0\d{2,4}[\s\-./]\d{3,4}[\s\-./]\d{3,4}\b|\b0?[6-9]\d{4}[\s\-]?\d{5}\b|\b1[8][06]0[\s\-]?\d{3}[\s\-]?\d{3,4}\b|\+\d{1,3}[\s\-]?\(?\d{2,4}\)?[\s\-]?\d{3,5}[\s\-]?\d{3,5})/g;

  function parseCoordsFromUrl(url) {
    if (!url) return { lat: "", lng: "", cid: "", placeID: "" };
    let lat = "";
    let lng = "";
    let cid = "";
    let placeID = "";

    const m3d = url.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
    if (m3d) {
      lat = parseFloat(m3d[1]);
      lng = parseFloat(m3d[2]);
    } else {
      const mAt = url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
      if (mAt) {
        lat = parseFloat(mAt[1]);
        lng = parseFloat(mAt[2]);
      }
    }

    const mPid = url.match(/!19s(ChIJ[A-Za-z0-9_-]+)/);
    if (mPid) placeID = mPid[1];

    const mCid = url.match(/!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i);
    if (mCid) cid = mCid[1];

    return { lat, lng, cid, placeID };
  }

  function isExternalBusinessUrl(href) {
    if (!href || !/^https?:\/\//i.test(href)) return false;
    try {
      const host = new URL(href).hostname.toLowerCase();
      if (host.includes("google.") || host === "goo.gl" || host === "g.co" || host === "g.page") {
        return false;
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function scrapeVisibleDOM() {
    const feed = document.querySelector('[role="feed"]');
    const container = feed || document;
    let cards = Array.from(container.querySelectorAll('[role="article"]'));

    if (cards.length === 0) {
      const links = Array.from(container.querySelectorAll('a[href*="/maps/place/"]'));
      cards = links
        .map((a) => a.closest("div.Nv2PK") || a.parentElement?.parentElement || a.parentElement)
        .filter(Boolean);
    }

    const parsed = [];
    const seenCards = new Set();

    for (const card of cards) {
      if (!card || seenCards.has(card)) continue;
      seenCards.add(card);

      try {
        const placeLink = card.querySelector('a[href*="/maps/place/"]');
        const mapsUrl = placeLink ? placeLink.href : "";
        const headingEl = card.querySelector('.qBF1Pd, .fontHeadlineSmall, [role="heading"]');
        const name = (
          headingEl?.textContent ||
          placeLink?.getAttribute("aria-label") ||
          ""
        ).trim();
        if (!name || name.length < 2) continue;

        const { lat, lng, cid, placeID } = parseCoordsFromUrl(mapsUrl);

        let averageRating = "";
        let reviewCount = "";
        const ratingEl = card.querySelector('span[role="img"][aria-label*="star" i], span[aria-label*="stars" i]');
        if (ratingEl) {
          const aria = ratingEl.getAttribute("aria-label") || "";
          const mRate = aria.match(/(\d+(?:\.\d+)?)\s*star/i);
          if (mRate) averageRating = parseFloat(mRate[1]);
          const mRev = aria.match(/([\d,]+)\s*review/i);
          if (mRev) reviewCount = parseInt(mRev[1].replace(/,/g, ""), 10);
        }
        if (!averageRating) {
          const rTxt = card.querySelector(".MW4etd")?.textContent?.trim();
          if (rTxt && /^\d(\.\d)?$/.test(rTxt)) averageRating = parseFloat(rTxt);
        }
        if (!reviewCount) {
          const revTxt = card.querySelector(".UY7F9")?.textContent?.trim();
          if (revTxt) {
            const num = revTxt.replace(/[^\d]/g, "");
            if (num) reviewCount = parseInt(num, 10);
          }
        }

        let website = "";
        const webEl = card.querySelector('a[data-value="Website"], a[aria-label*="website" i]');
        if (webEl && webEl.href && isExternalBusinessUrl(webEl.href)) {
          website = webEl.href;
        } else {
          for (const a of card.querySelectorAll("a[href^='http']")) {
            if (isExternalBusinessUrl(a.href)) {
              website = a.href;
              break;
            }
          }
        }

        const rawText = (card.innerText || "").trim();
        const phoneMatches = rawText.match(PHONE_TEXT_RE);
        const phone = phoneMatches ? phoneMatches[0].trim() : "";

        const lines = rawText
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean);

        let category = "";
        let address = "";
        for (const line of lines) {
          if (line === name) continue;
          if (/^(\d\.\d|no reviews|sponsored|ad\b|open|closed|opens|closes|website|directions)/i.test(line)) {
            continue;
          }
          if (line.includes("·")) {
            const parts = line
              .split("·")
              .map((p) => p.trim())
              .filter(Boolean);
            for (const p of parts) {
              if (!category && /^[A-Za-z][A-Za-z\s&/'()-]{2,40}$/.test(p) && !/\d/.test(p)) {
                category = p;
              } else if (!address && p.length > 5 && !/^(open|closed|opens|closes|dine-in|takeaway|delivery)/i.test(p)) {
                address = p;
              }
            }
          }
        }

        parsed.push({
          name,
          phone,
          website,
          address,
          placeID,
          cID: cid,
          category,
          reviewCount,
          averageRating,
          latitude: lat,
          longitude: lng,
          mapsUrl,
          source: "dom",
        });
      } catch (_) {}
    }

    return upsertLeads(parsed);
  }

  function isEndOfResults(feedEl) {
    if (document.querySelector(".HlvSq")) return true;
    if (!feedEl) return false;
    const tailText = (feedEl.innerText || "").slice(-300).toLowerCase();
    return (
      tailText.includes("you've reached the end of the list") ||
      tailText.includes("reached the end of the list") ||
      tailText.includes("no more results")
    );
  }

  // =========================================================
  // 3) Auto-Extract Loop (supports single & safe batch cap)
  // =========================================================
  async function waitForFeed(timeoutMs = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (isVerificationPage()) return null;
      const feed = document.querySelector('[role="feed"]');
      if (feed) return feed;
      await sleep(500);
    }
    return document.querySelector('[role="feed"]');
  }

  async function runAutoExtract(opts = {}) {
    const maxNew = Number(opts.maxNewForKeyword) || 0;
    const isBatch = Boolean(opts.isBatch);

    autoExtractFlag = true;
    if (ui.startBtn) {
      ui.startBtn.textContent = "Stop Auto Extract";
      ui.startBtn.dataset.state = "running";
    }
    statusMessage = "Scanning results...";
    updateUI();

    let feed = document.querySelector('[role="feed"]');
    if (!feed && isBatch) {
      statusMessage = "Waiting for results to load...";
      updateUI();
      feed = await waitForFeed(15000);
    }

    if (isVerificationPage()) {
      handleVerificationPause();
      return { reason: "captcha" };
    }

    if (!feed && !isBatch) {
      const searchBtn = document.querySelector('[role="search"] button#searchbox-searchbutton, [role="search"] button');
      if (searchBtn) {
        statusMessage = "Triggering search...";
        updateUI();
        searchBtn.click();
        await sleep(3000);
        feed = document.querySelector('[role="feed"]');
      }
    }

    if (!feed) {
      const fallbackAdded = scrapeVisibleDOM();
      await saveLeadsNow();
      statusMessage =
        fallbackAdded > 0
          ? `Scraped ${fallbackAdded} lead(s) (no feed scroll)`
          : "No feed list found for this search";
      stopAutoExtract();
      return { reason: "no_feed" };
    }

    scrapeVisibleDOM();

    let stallCount = 0;
    let lastHeight = -1;

    while (autoExtractFlag) {
      if (isVerificationPage()) {
        handleVerificationPause();
        return { reason: "captcha" };
      }
      if (isBatch && (batchState.paused || batchState.aborted)) {
        stopAutoExtract();
        return { reason: batchState.aborted ? "aborted" : "paused" };
      }
      if (isBatch && maxNew > 0 && batchState.keywordAddedCount >= maxNew) {
        statusMessage = `Reached limit (${maxNew}) for "${batchState.currentKeyword}"`;
        break;
      }

      statusMessage = isBatch
        ? `Scrolling "${batchState.currentKeyword}"... (+${batchState.keywordAddedCount})`
        : `Scrolling & scraping... (${leads.length})`;
      updateUI();

      feed.scrollTop = feed.scrollHeight;
      // Slightly gentler random human-like jitter during multi-keyword batch mode
      const waitMs = isBatch
        ? 1800 + Math.floor(Math.random() * 1700)
        : 1500 + Math.floor(Math.random() * 1500);
      await sleep(waitMs);

      scrapeVisibleDOM();

      if (isEndOfResults(feed)) {
        statusMessage = `Done! ${leads.length} total leads`;
        break;
      }

      if (lastHeight === feed.scrollHeight) {
        stallCount++;
        if (stallCount >= SCROLL_STALL_LIMIT) {
          statusMessage = `Done! ${leads.length} total leads`;
          break;
        }
      } else {
        stallCount = 0;
        lastHeight = feed.scrollHeight;
      }
    }

    scrapeVisibleDOM();
    await saveLeadsNow();
    stopAutoExtract();
    return { reason: "done" };
  }

  function stopAutoExtract() {
    autoExtractFlag = false;
    if (ui.startBtn) {
      ui.startBtn.textContent = "Start Auto Extract";
      ui.startBtn.dataset.state = "idle";
    }
    if (activeEmailWorkers > 0 || emailQueue.length > 0) {
      if (!batchState.isBatchTab) {
        statusMessage = `Finding emails (${emailsFoundCount} found)...`;
      }
    } else if (leads.length > 0 && /Scrolling|Scanning|Triggering/i.test(statusMessage)) {
      statusMessage = `Stopped · ${leads.length} leads`;
    }
    updateUI();
  }

  function handleVerificationPause() {
    autoExtractFlag = false;
    batchState.paused = true;
    statusMessage = "⚠️ Verification detected! Solve it manually, then click Resume.";
    if (ui.startBtn) {
      ui.startBtn.textContent = "Start Auto Extract";
      ui.startBtn.dataset.state = "idle";
    }
    saveLeadsNow();
    if (batchState.isBatchTab) {
      chrome.runtime.sendMessage({ action: "batchCaptchaPaused" });
    }
    updateUI();
  }

  function clearCooldownTimer() {
    if (batchState.cooldownTimer) {
      clearInterval(batchState.cooldownTimer);
      batchState.cooldownTimer = null;
    }
  }

  function startCooldownAndAdvance(waitSec, nextKeyword, nextIndex, totalKeywords) {
    clearCooldownTimer();
    batchState.cooldownRemaining = waitSec;
    statusMessage = `Safe cooldown ${waitSec}s → "${nextKeyword}" (${nextIndex + 1}/${totalKeywords})`;
    updateUI();

    batchState.cooldownTimer = setInterval(async () => {
      if (batchState.aborted || batchState.paused) {
        clearCooldownTimer();
        return;
      }
      batchState.cooldownRemaining--;
      if (batchState.cooldownRemaining <= 0) {
        clearCooldownTimer();
        statusMessage = `Loading "${nextKeyword}"...`;
        updateUI();
        await saveLeadsNow();
        chrome.runtime.sendMessage({ action: "batchAdvanceNext", nextIndex });
      } else {
        statusMessage = `Safe cooldown ${batchState.cooldownRemaining}s → "${nextKeyword}" (${nextIndex + 1}/${totalKeywords})`;
        updateUI();
      }
    }, 1000);
  }

  async function initBatchIfAssigned() {
    try {
      const resp = await chrome.runtime.sendMessage({ action: "getBatchForSender" });
      if (!resp || !resp.isBatchTab || !resp.batchJob) return;

      batchState.isBatchTab = true;
      batchState.job = resp.batchJob;
      batchState.currentKeyword = resp.batchJob.keywords[resp.batchJob.currentIndex] || "";
      batchState.keywordAddedCount = 0;
      batchState.paused = Boolean(resp.batchJob.paused);
      batchState.aborted = false;
      updateUI();

      if (isVerificationPage()) {
        handleVerificationPause();
        return;
      }

      if (batchState.paused) {
        statusMessage = `Batch paused at "${batchState.currentKeyword}". Click Resume.`;
        updateUI();
        return;
      }

      // Let page settle safely before auto-extracting this keyword
      statusMessage = `Starting "${batchState.currentKeyword}"...`;
      updateUI();
      await sleep(2500);

      if (batchState.paused || batchState.aborted) return;

      const outcome = await runAutoExtract({
        isBatch: true,
        maxNewForKeyword: Number(resp.batchJob.maxPerKeyword) || 0,
      });

      if (outcome.reason === "captcha" || outcome.reason === "paused" || outcome.reason === "aborted") {
        return;
      }

      // Brief grace wait (max 4s) for in-flight email workers before navigating away
      const graceEnd = Date.now() + 4000;
      while (activeEmailWorkers > 0 && Date.now() < graceEnd && !batchState.aborted) {
        statusMessage = `Saving emails (${batchState.keywordAddedCount} new leads)...`;
        updateUI();
        await sleep(300);
      }
      await saveLeadsNow();

      const nextResp = await chrome.runtime.sendMessage({
        action: "batchKeywordDone",
        keyword: batchState.currentKeyword,
        addedCount: batchState.keywordAddedCount,
        totalLeads: leads.length,
      });

      if (!nextResp || !nextResp.ok) return;

      if (nextResp.done) {
        batchState.job = nextResp.batchJob || batchState.job;
        batchState.isBatchTab = false;
        statusMessage = `✅ Batch complete! ${leads.length} total leads saved.`;
        if (ui.batchBarFill) ui.batchBarFill.style.width = "100%";
        updateUI();
      } else {
        batchState.job = nextResp.batchJob || batchState.job;
        startCooldownAndAdvance(
          nextResp.waitSec,
          nextResp.nextKeyword,
          nextResp.nextIndex,
          nextResp.totalKeywords
        );
      }
    } catch (_) {}
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // Listen to storage changes so Pause/Stop from Popup syncs immediately
  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.batchJob && batchState.isBatchTab) {
        const job = changes.batchJob.newValue;
        if (!job || !job.active) {
          batchState.aborted = true;
          clearCooldownTimer();
          stopAutoExtract();
          batchState.isBatchTab = false;
          batchState.job = job || null;
          statusMessage = job?.statusText || "Batch stopped";
          updateUI();
        } else {
          batchState.job = job;
          batchState.paused = Boolean(job.paused);
          if (batchState.paused) {
            clearCooldownTimer();
            autoExtractFlag = false;
          }
          updateUI();
        }
      }
    });
  }

  // =========================================================
  // 4) Resilient Floating Control Panel
  // =========================================================
  function buildPanel() {
    const panel = document.createElement("div");
    panel.className = "extension_gms_page";
    panel.id = "extension_gms_panel";

    const title = document.createElement("div");
    title.className = "extension_gms_title";
    title.textContent = "Maps Lead Scraper";

    const leadsInfo = document.createElement("h1");
    leadsInfo.id = "extension_gms_leads_info";
    leadsInfo.textContent = "Leads: 0";

    const subStats = document.createElement("div");
    subStats.id = "extension_gms_substats";
    subStats.innerHTML = "<span>📱 0</span><span>📧 0</span><span>🌐✗ 0</span>";

    // Batch progress section (shown only on batch tab)
    const batchBox = document.createElement("div");
    batchBox.className = "extension_gms_batch_box";
    batchBox.style.display = "none";

    const batchLabel = document.createElement("div");
    batchLabel.className = "extension_gms_batch_label";
    batchLabel.textContent = "Batch running...";

    const batchBar = document.createElement("div");
    batchBar.className = "extension_gms_batch_bar";
    const batchBarFill = document.createElement("div");
    batchBarFill.className = "extension_gms_batch_bar_fill";
    batchBar.appendChild(batchBarFill);

    const batchActions = document.createElement("div");
    batchActions.className = "extension_gms_batch_actions";

    const batchPauseBtn = document.createElement("button");
    batchPauseBtn.textContent = "Pause";
    batchPauseBtn.addEventListener("click", () => {
      if (batchState.paused) {
        batchState.paused = false;
        chrome.runtime.sendMessage({ action: "batchResume", reloadCurrentTab: true });
      } else {
        batchState.paused = true;
        clearCooldownTimer();
        autoExtractFlag = false;
        chrome.runtime.sendMessage({ action: "batchPause" });
        statusMessage = "Paused — click Resume to continue";
        updateUI();
      }
    });

    const batchSkipBtn = document.createElement("button");
    batchSkipBtn.textContent = "Skip →";
    batchSkipBtn.addEventListener("click", async () => {
      clearCooldownTimer();
      autoExtractFlag = false;
      batchState.paused = false;
      await saveLeadsNow();
      const nextIdx = (batchState.job?.currentIndex ?? 0) + 1;
      chrome.runtime.sendMessage({ action: "batchAdvanceNext", nextIndex: nextIdx });
    });

    const batchStopBtn = document.createElement("button");
    batchStopBtn.className = "danger";
    batchStopBtn.textContent = "Stop";
    batchStopBtn.addEventListener("click", async () => {
      batchState.aborted = true;
      clearCooldownTimer();
      autoExtractFlag = false;
      await saveLeadsNow();
      chrome.runtime.sendMessage({ action: "batchStop" });
    });

    batchActions.appendChild(batchPauseBtn);
    batchActions.appendChild(batchSkipBtn);
    batchActions.appendChild(batchStopBtn);
    batchBox.appendChild(batchLabel);
    batchBox.appendChild(batchBar);
    batchBox.appendChild(batchActions);

    const statusEl = document.createElement("div");
    statusEl.id = "extension_gms_status";
    statusEl.textContent = statusMessage;

    const emailLabel = document.createElement("label");
    emailLabel.className = "extension_gms_toggle";
    const emailToggle = document.createElement("input");
    emailToggle.type = "checkbox";
    emailToggle.checked = collectEmail;
    emailToggle.addEventListener("change", () => {
      collectEmail = emailToggle.checked;
      if (collectEmail) {
        leads.forEach((l, i) => {
          if (!l.email && l.website) enqueueEmailCrawl(l, i);
        });
      }
    });
    const toggleText = document.createElement("span");
    toggleText.textContent = "Find Emails & Socials";
    emailLabel.appendChild(emailToggle);
    emailLabel.appendChild(toggleText);

    const startBtn = document.createElement("button");
    startBtn.className = "extension_gms_button";
    startBtn.id = "extension_gms_start_btn";
    startBtn.dataset.state = "idle";
    startBtn.textContent = "Start Auto Extract";
    startBtn.addEventListener("click", () => {
      if (autoExtractFlag) {
        stopAutoExtract();
      } else {
        runAutoExtract();
      }
    });

    const scanBtn = document.createElement("button");
    scanBtn.className = "extension_gms_button extension_gms_btn_scan";
    scanBtn.id = "extension_gms_scan_btn";
    scanBtn.textContent = "Scan Visible Cards";
    scanBtn.addEventListener("click", () => {
      const added = scrapeVisibleDOM();
      statusMessage = added > 0 ? `+${added} new leads scanned` : `Total: ${leads.length} (no new cards)`;
      updateUI();
    });

    const exportBtn = document.createElement("button");
    exportBtn.className = "extension_gms_button extension_gms_btn_export";
    exportBtn.id = "extension_gms_download_btn";
    exportBtn.textContent = "Export Leads (0)";
    exportBtn.addEventListener("click", async () => {
      await saveLeadsNow();
      chrome.runtime.sendMessage({ action: "openPage", data: leads });
    });

    const clearBtn = document.createElement("button");
    clearBtn.className = "extension_gms_button extension_gms_btn_clear";
    clearBtn.id = "extension_gms_clear_btn";
    clearBtn.textContent = "Clear";
    clearBtn.addEventListener("click", () => {
      leads = [];
      leadIndexByKey.clear();
      emailQueue.length = 0;
      queuedEmailKeys.clear();
      emailsChecked = 0;
      emailsFoundCount = 0;
      statusMessage = "Cleared";
      try {
        chrome.storage.local.set({ leads: [], lastUpdated: Date.now() });
      } catch (_) {}
      updateUI();
    });

    panel.appendChild(title);
    panel.appendChild(leadsInfo);
    panel.appendChild(subStats);
    panel.appendChild(batchBox);
    panel.appendChild(statusEl);
    panel.appendChild(emailLabel);
    panel.appendChild(startBtn);
    panel.appendChild(scanBtn);
    panel.appendChild(exportBtn);
    panel.appendChild(clearBtn);

    ui = {
      root: panel,
      leadsInfo,
      subStats,
      statusEl,
      batchBox,
      batchLabel,
      batchBarFill,
      batchPauseBtn,
      batchSkipBtn,
      batchStopBtn,
      startBtn,
      exportBtn,
      clearBtn,
      emailToggle,
    };

    return panel;
  }

  function mountPanel() {
    if (!document.body) return;
    if (!ui.root) buildPanel();
    if (!document.body.contains(ui.root)) {
      ui.root.classList.add("extension_gms_fixed");
      document.body.appendChild(ui.root);
      updateUI();
    }
  }

  // Boot sequence: hydrate storage FIRST (without blocking early message buffering),
  // mount panel, then check if this tab belongs to an active multi-keyword batch job.
  hydrateExistingLeads().then(() => {
    initBatchIfAssigned();
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountPanel);
  } else {
    mountPanel();
  }
  setInterval(mountPanel, 2500);
})();
