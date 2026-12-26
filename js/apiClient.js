// Maps Scraper — Safe Laravel API v1 Sync Client (Sanctum Bearer + Idempotent Chunks)

(function (global) {
  "use strict";

  const STORAGE_KEY = "apiConfig";
  const BLOCKED_KEY = "blockedLeadFingerprints";
  const DEFAULT_BASE_URL = "http://localhost/AmanProjects";
  const CHUNK_SIZE = 50; // API allows max 250; 50 is safer for slow connections & progress updates

  function buildLocalFingerprints(item) {
    const keys = [];
    if (item?.google_place_id) keys.push("pid:" + String(item.google_place_id).trim());
    const n = String(item?.business_name || "").toLowerCase().replace(/\s+/g, " ").trim();
    const a = String(item?.address || "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 80);
    if (n) keys.push("na:" + n + "|" + a);
    return keys;
  }

  function getBlockedSet() {
    return new Promise((resolve) => {
      chrome.storage.local.get([BLOCKED_KEY], (data) => {
        const arr = Array.isArray(data?.[BLOCKED_KEY]) ? data[BLOCKED_KEY] : [];
        resolve(new Set(arr));
      });
    });
  }

  async function addBlockedFingerprints(keys) {
    if (!Array.isArray(keys) || keys.length === 0) return;
    const set = await getBlockedSet();
    let changed = false;
    for (const k of keys) {
      if (k && !set.has(k)) {
        set.add(k);
        changed = true;
      }
    }
    if (changed) {
      // Keep last 5000 fingerprints to stay well inside chrome.storage quota
      const trimmed = Array.from(set).slice(-5000);
      await new Promise((resolve) => chrome.storage.local.set({ [BLOCKED_KEY]: trimmed }, resolve));
    }
  }

  function normalizeBaseUrl(raw) {
    let url = String(raw || DEFAULT_BASE_URL).trim();
    url = url.replace(/\/+$/, "");
    // Strip trailing /api/v1 if user pasted the full API prefix
    url = url.replace(/\/api\/v1$/i, "");
    return url;
  }

  function validateBaseUrl(raw) {
    const clean = normalizeBaseUrl(raw);
    try {
      const u = new URL(clean);
      if (u.protocol !== "http:" && u.protocol !== "https:") {
        return { ok: false, error: "URL must start with http:// or https://" };
      }
      return { ok: true, url: clean };
    } catch (_) {
      return { ok: false, error: "Invalid API Base URL format." };
    }
  }

  function getConfig() {
    return new Promise((resolve) => {
      chrome.storage.local.get([STORAGE_KEY], (data) => {
        const cfg = data?.[STORAGE_KEY] || {};
        resolve({
          baseUrl: normalizeBaseUrl(cfg.baseUrl || DEFAULT_BASE_URL),
          token: cfg.token || "",
          userEmail: cfg.userEmail || "",
          userName: cfg.userName || "",
          lastSyncAt: cfg.lastSyncAt || null,
          lastSyncSummary: cfg.lastSyncSummary || null,
        });
      });
    });
  }

  async function saveConfig(partial) {
    const current = await getConfig();
    const next = {
      ...current,
      ...partial,
      baseUrl: normalizeBaseUrl(partial.baseUrl ?? current.baseUrl),
    };
    return new Promise((resolve) => {
      chrome.storage.local.set({ [STORAGE_KEY]: next }, () => resolve(next));
    });
  }

  async function clearAuth() {
    return saveConfig({ token: "", userEmail: "", userName: "" });
  }

  function generateIdempotencyKey() {
    if (global.crypto && typeof global.crypto.randomUUID === "function") {
      return global.crypto.randomUUID();
    }
    return "gms-" + Date.now() + "-" + Math.random().toString(36).slice(2, 10);
  }

  function truncate(val, maxLen) {
    if (val === null || val === undefined) return "";
    const s = String(val).trim();
    return s.length > maxLen ? s.slice(0, maxLen) : s;
  }

  function extractFirstEmail(raw) {
    if (!raw) return "";
    const first = String(raw).split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean)[0] || "";
    return truncate(first, 150);
  }

  function extractUrls(raw) {
    if (!raw) return [];
    return String(raw)
      .split(/[,;\s]+/)
      .map((s) => s.trim())
      .filter((s) => /^https?:\/\//i.test(s));
  }

  /**
   * Map an extension lead (raw or enriched by GMSFilters) into exact SyncLeadRequest schema.
   */
  function mapLeadToPayload(rawLead) {
    const enriched =
      global.GMSFilters && !rawLead.phoneType
        ? global.GMSFilters.enrichLead(rawLead)
        : rawLead;

    const businessName = truncate(enriched.name || enriched.business_name, 255);
    if (!businessName) return null;

    const rawPhone = enriched.cleanPhone || enriched.phone || "";
    const primaryPhone =
      enriched.phoneType === "mobile" || enriched.phoneType === "landline" || enriched.phoneType === "toll_free" || enriched.phoneType === "international"
        ? truncate(rawPhone, 50)
        : truncate(enriched.phone || "", 50);

    const primaryEmail = extractFirstEmail(enriched.cleanEmail || enriched.email || "");
    const rawWebsite = enriched.cleanWebsite || enriched.website || "";
    const website = truncate(rawWebsite, 255);

    const ratingNum = parseFloat(enriched.averageRating ?? enriched.rating);
    const rating = !isNaN(ratingNum) && ratingNum >= 0 && ratingNum <= 5 ? Number(ratingNum.toFixed(2)) : 0;

    const reviewNum = parseInt(enriched.reviewCount ?? enriched.review_count, 10);
    const reviewCount = !isNaN(reviewNum) && reviewNum >= 0 ? reviewNum : 0;

    const latNum = parseFloat(enriched.latitude);
    const lngNum = parseFloat(enriched.longitude);
    const latitude = !isNaN(latNum) && latNum >= -90 && latNum <= 90 ? Number(latNum.toFixed(7)) : null;
    const longitude = !isNaN(lngNum) && lngNum >= -180 && lngNum <= 180 ? Number(lngNum.toFixed(7)) : null;

    // Contacts array (deduplicated by type + normalized value)
    const contacts = [];
    const seenContacts = new Set();
    const pushContact = (type, value, isPrimary) => {
      const val = truncate(value, 255);
      if (!val) return;
      const norm = type === "email" ? val.toLowerCase() : val.replace(/[^\d+]/g, "");
      const key = `${type}:${norm}`;
      if (!norm || seenContacts.has(key)) return;
      seenContacts.add(key);
      contacts.push({ type, value: val, is_primary: Boolean(isPrimary) });
    };

    if (enriched.isValidIndianMobile && enriched.nationalMobile) {
      const e164 = `+91${enriched.nationalMobile}`;
      pushContact("mobile", e164, true);
      pushContact("whatsapp", e164, false);
    } else if (primaryPhone) {
      pushContact("phone", primaryPhone, true);
    }

    const emailList = String(enriched.cleanEmail || enriched.email || "")
      .split(/[,;\s]+/)
      .map((s) => s.trim())
      .filter((s) => s.includes("@"));
    emailList.slice(0, 5).forEach((em, idx) => {
      pushContact("email", em, idx === 0);
    });

    // Social profiles array
    const socialProfiles = [];
    const platforms = ["instagram", "facebook", "linkedin", "twitter", "youtube", "yelp"];
    for (const p of platforms) {
      const urls = extractUrls(enriched[p]);
      if (urls[0]) {
        socialProfiles.push({ platform: p, profile_url: truncate(urls[0], 500) });
      }
    }

    return {
      business_name: businessName,
      category: truncate(enriched.category, 100) || null,
      website: website || null,
      primary_phone: primaryPhone || null,
      primary_email: primaryEmail || null,
      address: truncate(enriched.address, 500) || null,
      latitude,
      longitude,
      google_place_id: truncate(enriched.placeID, 255) || null,
      google_cid: truncate(enriched.cID, 100) || null,
      rating,
      review_count: reviewCount,
      provenance_source: "extension_assisted",
      provenance_url: truncate(enriched.mapsUrl || "", 500) || null,
      contacts,
      social_profiles: socialProfiles,
    };
  }

  async function apiFetch(url, options = {}) {
    const controller = new AbortController();
    const timeoutMs = options.timeoutMs || 25000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        ...options,
        credentials: "omit", // Safe for Bearer auth across chrome-extension:// origins
        signal: controller.signal,
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          ...(options.headers || {}),
        },
      });
      const text = await resp.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch (_) {}
      return { ok: resp.ok, status: resp.status, json, rawText: text };
    } finally {
      clearTimeout(timer);
    }
  }

  function extractErrorMessage(res) {
    if (!res) return "Network error. Check API URL and server status.";
    if (res.status === 401) return "Unauthorized (401): Token invalid or expired. Please reconnect.";
    if (res.status === 403) return "Forbidden (403): Account does not have permission.";
    if (res.status === 429) return "Rate limit hit (429): Please wait a few seconds and retry.";
    if (res.json && res.json.errors) {
      const firstKey = Object.keys(res.json.errors)[0];
      const firstMsg = firstKey ? res.json.errors[firstKey][0] : "";
      if (firstMsg) return `Validation error (${res.status}): ${firstMsg}`;
    }
    if (res.json && res.json.message) return res.json.message;
    if (res.status === 404) return "API endpoint not found (404). Check your Base URL.";
    return `Request failed (${res.status}).`;
  }

  async function verifyToken(baseUrl, token) {
    const check = validateBaseUrl(baseUrl);
    if (!check.ok) return { ok: false, error: check.error };
    if (!token || !token.trim()) return { ok: false, error: "Bearer token is required." };

    try {
      const res = await apiFetch(`${check.url}/api/v1/auth/me`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token.trim()}` },
      });
      if (!res.ok || !res.json?.data) {
        return { ok: false, error: extractErrorMessage(res) };
      }
      const user = res.json.data;
      const saved = await saveConfig({
        baseUrl: check.url,
        token: token.trim(),
        userEmail: user.email || "",
        userName: user.name || "",
      });
      return { ok: true, user, config: saved };
    } catch (err) {
      return {
        ok: false,
        error: err.name === "AbortError" ? "Connection timed out." : `Cannot reach server: ${err.message}`,
      };
    }
  }

  async function loginWithPassword(baseUrl, email, password) {
    const check = validateBaseUrl(baseUrl);
    if (!check.ok) return { ok: false, error: check.error };
    if (!email || !password) return { ok: false, error: "Email and password are required." };

    try {
      const res = await apiFetch(`${check.url}/api/v1/auth/token`, {
        method: "POST",
        body: JSON.stringify({
          email: email.trim(),
          password,
          device_name: "LeadHarvest_Chrome_Extension",
        }),
      });
      if (!res.ok || !res.json?.data?.token) {
        return { ok: false, error: extractErrorMessage(res) };
      }
      const { token, user } = res.json.data;
      const saved = await saveConfig({
        baseUrl: check.url,
        token,
        userEmail: user?.email || email.trim(),
        userName: user?.name || "",
      });
      return { ok: true, user, config: saved };
    } catch (err) {
      return {
        ok: false,
        error: err.name === "AbortError" ? "Login request timed out." : `Cannot reach server: ${err.message}`,
      };
    }
  }

  async function revokeAndDisconnect() {
    const cfg = await getConfig();
    if (cfg.token && cfg.baseUrl) {
      try {
        await apiFetch(`${cfg.baseUrl}/api/v1/auth/revoke`, {
          method: "POST",
          headers: { Authorization: `Bearer ${cfg.token}` },
          timeoutMs: 8000,
        });
      } catch (_) {}
    }
    return clearAuth();
  }

  async function syncLeadsChunked(rawLeads, opts = {}) {
    const cfg = await getConfig();
    if (!cfg.token) {
      return { ok: false, error: "Not connected. Please add an API Token or sign in first." };
    }

    const skipGovt = opts.skipGovt !== false;
    const skipNoContact = opts.skipNoContact !== false;
    const blockedSet = await getBlockedSet();

    // Deduplicate + skip Govt schools/offices, no-contact junk, and previously blocked/deleted leads
    const seenPlaceIds = new Set();
    const mapped = [];
    let skippedGovt = 0;
    let skippedNoContact = 0;
    let skippedLocalBlocked = 0;

    for (const raw of Array.isArray(rawLeads) ? rawLeads : []) {
      const enriched =
        global.GMSFilters && typeof raw.isGovt === "undefined"
          ? global.GMSFilters.enrichLead(raw)
          : raw;

      if (skipGovt && enriched.isGovt) {
        skippedGovt++;
        continue;
      }
      if (skipNoContact && enriched.isNoContactJunk) {
        skippedNoContact++;
        continue;
      }

      const item = mapLeadToPayload(enriched);
      if (!item) continue;

      const fps = buildLocalFingerprints(item);
      if (fps.some((k) => blockedSet.has(k))) {
        skippedLocalBlocked++;
        continue;
      }

      if (item.google_place_id) {
        if (seenPlaceIds.has(item.google_place_id)) continue;
        seenPlaceIds.add(item.google_place_id);
      }
      mapped.push(item);
    }

    if (mapped.length === 0) {
      return {
        ok: true,
        summary: {
          total: 0,
          inserted: 0,
          updated: 0,
          skipped: skippedLocalBlocked,
          skippedGovt,
          skippedNoContact,
          skippedLocalBlocked,
          failed: 0,
          batchIds: [],
        },
      };
    }

    const keyword = opts.keyword || "";
    const onProgress = typeof opts.onProgress === "function" ? opts.onProgress : () => {};

    const chunks = [];
    for (let i = 0; i < mapped.length; i += CHUNK_SIZE) {
      chunks.push(mapped.slice(i, i + CHUNK_SIZE));
    }

    const summary = {
      total: mapped.length,
      inserted: 0,
      updated: 0,
      skipped: skippedLocalBlocked,
      skippedGovt,
      skippedNoContact,
      skippedLocalBlocked,
      failed: 0,
      batchIds: [],
    };

    for (let c = 0; c < chunks.length; c++) {
      const chunk = chunks[c];
      const idempotencyKey = generateIdempotencyKey();
      const bodyPayload = JSON.stringify({
        batch_metadata: {
          client_name: "LeadHarvest",
          client_version: "1.9.1",
          keyword: keyword || null,
          captured_at: new Date().toISOString(),
        },
        leads: chunk,
      });

      let res = null;
      let attempt = 0;
      while (attempt < 2) {
        attempt++;
        try {
          res = await apiFetch(`${cfg.baseUrl}/api/v1/leads/sync`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${cfg.token}`,
              "X-Idempotency-Key": idempotencyKey,
              "X-Client-Name": "LeadHarvest",
              "X-Client-Version": "1.9.1",
            },
            body: bodyPayload,
          });
          // Retry once ONLY on transient gateway errors (502/503/504) using the same idempotency key.
          // Never auto-retry HTTP 500 — that hides the real server error behind a duplicate batch key!
          if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < 2) {
            await new Promise((r) => setTimeout(r, 1200));
            continue;
          }
          break;
        } catch (err) {
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 1200));
            continue;
          }
          return {
            ok: false,
            error: `Network error on chunk ${c + 1}/${chunks.length}: ${err.message}`,
            partialSummary: summary,
          };
        }
      }

      if (!res || !res.ok || res.json?.status !== "success") {
        return {
          ok: false,
          status: res?.status,
          error: extractErrorMessage(res),
          partialSummary: summary,
        };
      }

      const d = res.json.data || {};
      const s = d.summary || {};
      summary.inserted += Number(s.inserted) || 0;
      summary.updated += Number(s.updated) || 0;
      summary.skipped += Number(s.skipped) || 0;
      summary.failed += Number(s.failed) || 0;
      if (d.sync_batch_id) summary.batchIds.push(d.sync_batch_id);

      // Remember blocked/archived/closed leads returned by server so future syncs skip them instantly
      const serverResults = Array.isArray(d.results) ? d.results : [];
      const newBlocked = [];
      for (const r of serverResults) {
        if (
          r.action === "skipped_blocked" ||
          r.action === "skipped_opted_out" ||
          r.action === "skipped_archived" ||
          r.action === "skipped_closed"
        ) {
          newBlocked.push(...buildLocalFingerprints(r));
        }
      }
      if (newBlocked.length > 0) {
        await addBlockedFingerprints(newBlocked);
      }

      onProgress({
        currentChunk: c + 1,
        totalChunks: chunks.length,
        done: Math.min((c + 1) * CHUNK_SIZE, mapped.length),
        total: mapped.length,
        summary,
      });
    }

    await saveConfig({
      lastSyncAt: new Date().toISOString(),
      lastSyncSummary: summary,
    });

    return { ok: true, summary };
  }

  global.GMSApiClient = {
    DEFAULT_BASE_URL,
    CHUNK_SIZE,
    normalizeBaseUrl,
    validateBaseUrl,
    getConfig,
    saveConfig,
    clearAuth,
    getBlockedSet,
    verifyToken,
    loginWithPassword,
    revokeAndDisconnect,
    mapLeadToPayload,
    syncLeadsChunked,
  };
})(typeof window !== "undefined" ? window : globalThis);
