// Maps Scraper — Dashboard Logic with Indian Lead Validation, Filters & Grouping

(function () {
  "use strict";

  let allEnrichedLeads = [];
  let filteredLeads = [];
  let activeGroupId = "all";

  function escapeHtml(val) {
    return String(val == null ? "" : val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function capitalizeFirstLetter(str) {
    return str.charAt(0).toUpperCase() + str.slice(1);
  }

  function flattenObject(obj, prefix = "") {
    const result = {};
    for (const [key, value] of Object.entries(obj)) {
      const newKey = prefix ? `${prefix}_${key}` : key;
      if (typeof value === "object" && value !== null && !Array.isArray(value)) {
        Object.assign(result, flattenObject(value, newKey));
      } else {
        result[newKey] = value;
      }
    }
    return result;
  }

  function badgeFormatter(typeMap) {
    return function (cell) {
      const val = cell.getValue() || "";
      const cls = typeMap[val] || "badge-neutral";
      return `<span class="status-badge ${cls}">${escapeHtml(val)}</span>`;
    };
  }

  const table = newTabulator("#example-table", {
    layout: "fitData",
    height: "620px",
    placeholder: "No matching leads found...",
    selectable: true,
    pagination: "local",
    paginationSize: 50,
    paginationSizeSelector: [25, 50, 100, 250],
    groupStartOpen: true,
    groupHeader: function (value, count) {
      const label = value || "Uncategorized";
      return `${escapeHtml(label)} <span class="group-count-pill">${count} lead${count === 1 ? "" : "s"}</span>`;
    },
  });

  function buildColumns(rows) {
    const allKeys = new Set();
    rows.forEach((r) => Object.keys(r).forEach((k) => allKeys.add(k)));

    const fixedColumns = [
      { title: "Name", field: "name", width: 220, frozen: true, resizable: true },
      {
        title: "Score",
        field: "qualityScore",
        width: 82,
        hozAlign: "center",
        sorter: "number",
        formatter: function (cell) {
          const s = Number(cell.getValue()) || 0;
          const cls = s >= 75 ? "score-high" : s >= 45 ? "score-mid" : "score-low";
          return `<span class="score-pill ${cls}">${s}</span>`;
        },
      },
      { title: "Lead Group", field: "leadGroup", width: 210, resizable: true },
      { title: "Skip Reason", field: "skipReason", width: 175, resizable: true },
      { title: "Keyword", field: "searchKeyword", width: 170, resizable: true },
      {
        title: "Phone Type",
        field: "phoneLabel",
        width: 155,
        formatter: badgeFormatter({
          "IN Mobile": "badge-good",
          "Landline (STD)": "badge-info",
          "Toll-Free / Helpline": "badge-info",
          International: "badge-warn",
          "Invalid (Dummy)": "badge-danger",
          "Invalid (140 Telemarketer)": "badge-danger",
          Invalid: "badge-danger",
          Missing: "badge-muted",
        }),
      },
      { title: "Clean Phone", field: "cleanPhone", width: 155, resizable: true },
      { title: "Raw Phone", field: "phone", width: 145, resizable: true },
      {
        title: "WhatsApp",
        field: "whatsappLink",
        width: 110,
        hozAlign: "center",
        formatter: function (cell) {
          const link = cell.getValue();
          if (!link) return `<span class="muted-dash">—</span>`;
          return `<a class="wa-link" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">Chat ↗</a>`;
        },
      },
      {
        title: "Email Status",
        field: "emailLabel",
        width: 135,
        formatter: badgeFormatter({
          "Business Email": "badge-good",
          "Free Email": "badge-info",
          Invalid: "badge-danger",
          Missing: "badge-muted",
        }),
      },
      { title: "Valid Email", field: "cleanEmail", width: 230, resizable: true },
      {
        title: "Website Status",
        field: "websiteLabel",
        width: 145,
        formatter: badgeFormatter({
          "Own Website": "badge-good",
          "Social / Directory": "badge-warn",
          "Invalid URL": "badge-danger",
          Missing: "badge-muted",
        }),
      },
      {
        title: "Website",
        field: "cleanWebsite",
        width: 240,
        resizable: true,
        formatter: function (cell) {
          const url = cell.getValue();
          if (!url) return `<span class="muted-dash">—</span>`;
          if (/^https?:\/\//i.test(url)) {
            return `<a class="table-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>`;
          }
          return escapeHtml(url);
        },
      },
      { title: "Rating", field: "averageRating", width: 85, hozAlign: "center", sorter: "number" },
      { title: "Reviews", field: "reviewCount", width: 90, hozAlign: "center", sorter: "number" },
      { title: "Category", field: "category", width: 170, resizable: true },
      { title: "Address", field: "address", width: 260, resizable: true },
      { title: "Instagram", field: "instagram", width: 180, resizable: true },
      { title: "Facebook", field: "facebook", width: 180, resizable: true },
      { title: "LinkedIn", field: "linkedin", width: 180, resizable: true },
      { title: "Twitter/X", field: "twitter", width: 170, resizable: true },
      { title: "YouTube", field: "youtube", width: 170, resizable: true },
      { title: "Invalid Emails", field: "invalidEmails", width: 180, resizable: true },
      { title: "Place ID", field: "placeID", width: 180, resizable: true },
      { title: "CID", field: "cID", width: 150, resizable: true },
      { title: "Latitude", field: "latitude", width: 110 },
      { title: "Longitude", field: "longitude", width: 110 },
      { title: "Source", field: "source", width: 80, hozAlign: "center" },
    ];

    const hiddenInternal = new Set([
      "phoneType",
      "nationalMobile",
      "isValidIndianMobile",
      "emailStatus",
      "hasValidEmail",
      "websiteStatus",
      "websiteDomain",
      "hasOwnWebsite",
      "website",
      "email",
    ]);
    const usedFields = new Set(fixedColumns.map((c) => c.field));

    const extraColumns = [];
    Array.from(allKeys)
      .sort()
      .forEach((key) => {
        if (!usedFields.has(key) && !hiddenInternal.has(key)) {
          extraColumns.push({
            title: capitalizeFirstLetter(key),
            field: key,
            width: 170,
            resizable: true,
          });
        }
      });

    table.setColumns([...fixedColumns, ...extraColumns]);
  }

  function renderKPIs(counts) {
    const map = {
      "kpi-total": counts.all || 0,
      "kpi-mobile": counts.valid_mobile || 0,
      "kpi-no-mobile": counts.no_mobile || 0,
      "kpi-email": counts.valid_email || 0,
      "kpi-no-email": counts.no_email || 0,
      "kpi-web": counts.own_website || 0,
      "kpi-no-web": counts.no_website || 0,
    };
    for (const [id, val] of Object.entries(map)) {
      const el = document.getElementById(id);
      if (el) el.textContent = val.toLocaleString();
    }

    document.querySelectorAll(".kpi-card").forEach((card) => {
      card.classList.toggle("active", card.dataset.group === activeGroupId);
    });
  }

  function renderGroupPills(counts) {
    const container = document.getElementById("group-pills");
    if (!container) return;
    container.innerHTML = "";

    for (const def of GMSFilters.GROUP_DEFINITIONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "group-pill" + (def.id === activeGroupId ? " active" : "");
      btn.dataset.groupId = def.id;

      const labelSpan = document.createElement("span");
      labelSpan.textContent = def.label;

      const countSpan = document.createElement("span");
      countSpan.className = "pill-count";
      countSpan.textContent = counts[def.id] || 0;

      btn.appendChild(labelSpan);
      btn.appendChild(countSpan);

      btn.addEventListener("click", () => {
        activeGroupId = def.id;
        applyFilters();
      });

      container.appendChild(btn);
    }
  }

  function getFilterState() {
    return {
      groupId: activeGroupId,
      search: document.getElementById("filter-search")?.value || "",
      phoneType: document.getElementById("filter-phone")?.value || "all",
      emailStatus: document.getElementById("filter-email")?.value || "all",
      websiteStatus: document.getElementById("filter-website")?.value || "all",
      keyword: document.getElementById("filter-keyword")?.value || "all",
      minRating: parseFloat(document.getElementById("filter-rating")?.value || "0") || 0,
      minReviews: parseInt(document.getElementById("filter-reviews")?.value || "0", 10) || 0,
      dedupe: Boolean(document.getElementById("filter-dedupe")?.checked),
      groupBy: document.getElementById("filter-groupby")?.value || "",
    };
  }

  function renderKeywordOptions(leads) {
    const sel = document.getElementById("filter-keyword");
    if (!sel) return;
    const prev = sel.value || "all";
    const kwCounts = new Map();
    for (const l of leads) {
      const kw = (l.searchKeyword || "").trim();
      if (!kw) continue;
      kwCounts.set(kw, (kwCounts.get(kw) || 0) + 1);
    }
    sel.innerHTML = `<option value="all">All Keywords (${kwCounts.size})</option>`;
    Array.from(kwCounts.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .forEach(([kw, count]) => {
        const opt = document.createElement("option");
        opt.value = kw;
        opt.textContent = `${kw} (${count})`;
        sel.appendChild(opt);
      });
    sel.value = kwCounts.has(prev) ? prev : "all";
  }

  function applyFilters() {
    const state = getFilterState();
    const basePool = state.dedupe
      ? GMSFilters.deduplicateLeads(allEnrichedLeads)
      : allEnrichedLeads;

    renderKeywordOptions(basePool);
    const counts = GMSFilters.getGroupCounts(basePool);
    renderKPIs(counts);
    renderGroupPills(counts);

    filteredLeads = GMSFilters.filterLeads(basePool, {
      ...state,
      dedupe: false, // already deduped above
    });

    table.setData(filteredLeads);
    if (state.groupBy) {
      table.setGroupBy(state.groupBy);
    } else {
      table.setGroupBy(false);
    }

    const activeDef =
      GMSFilters.GROUP_DEFINITIONS.find((g) => g.id === activeGroupId) ||
      GMSFilters.GROUP_DEFINITIONS[0];

    const countEl = document.getElementById("lead-count");
    if (countEl) {
      countEl.textContent = `${filteredLeads.length} of ${basePool.length} leads · Group: ${activeDef.label}`;
    }
  }

  function prepareExportRows(list) {
    return list.map((l) => ({
      Name: l.name || "",
      Keyword: l.searchKeyword || "",
      QualityScore: l.qualityScore || 0,
      LeadGroup: l.leadGroup || "",
      PhoneType: l.phoneLabel || "",
      CleanPhone: l.cleanPhone || "",
      RawPhone: l.phone || "",
      WhatsApp: l.whatsappLink || "",
      EmailStatus: l.emailLabel || "",
      ValidEmail: l.cleanEmail || "",
      InvalidEmails: l.invalidEmails || "",
      WebsiteStatus: l.websiteLabel || "",
      Website: l.cleanWebsite || "",
      Rating: l.averageRating || "",
      Reviews: l.reviewCount || "",
      Category: l.category || "",
      Address: l.address || "",
      Instagram: l.instagram || "",
      Facebook: l.facebook || "",
      LinkedIn: l.linkedin || "",
      Twitter: l.twitter || "",
      YouTube: l.youtube || "",
      PlaceID: l.placeID || "",
      CID: l.cID || "",
      Latitude: l.latitude || "",
      Longitude: l.longitude || "",
      MapsURL: l.mapsUrl || "",
    }));
  }

  function trackExport(msg) {
    chrome.storage.local.get(["exportCount"], (data) => {
      const count = (data.exportCount || 0) + 1;
      chrome.storage.local.set({ exportCount: count });
      const el = document.getElementById("export-info");
      if (el) {
        el.textContent = msg || `✓ Export #${count} complete`;
        el.style.color = "#10b981";
      }
    });
  }

  function getActiveFilenameBase() {
    const slug = (activeGroupId || "all").replace(/[^a-z0-9_-]/gi, "_");
    return `leads_${slug}`;
  }

  function downloadFilteredCSV() {
    const rows = prepareExportRows(filteredLeads);
    if (rows.length === 0) {
      alert("No leads in the current filter to export.");
      return;
    }
    const ws = XLSX.utils.json_to_sheet(rows);
    const csv = XLSX.utils.sheet_to_csv(ws);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${getActiveFilenameBase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    trackExport(`✓ Exported ${rows.length} rows to CSV`);
  }

  function downloadFilteredXLSX() {
    const rows = prepareExportRows(filteredLeads);
    if (rows.length === 0) {
      alert("No leads in the current filter to export.");
      return;
    }
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);
    const activeDef =
      GMSFilters.GROUP_DEFINITIONS.find((g) => g.id === activeGroupId) ||
      GMSFilters.GROUP_DEFINITIONS[0];
    XLSX.utils.book_append_sheet(wb, ws, activeDef.sheetName.slice(0, 31));
    XLSX.writeFile(wb, `${getActiveFilenameBase()}.xlsx`);
    trackExport(`✓ Exported ${rows.length} rows to XLSX`);
  }

  function downloadGroupedMultiSheetXLSX() {
    const state = getFilterState();
    const basePool = state.dedupe
      ? GMSFilters.deduplicateLeads(allEnrichedLeads)
      : allEnrichedLeads;

    if (basePool.length === 0) {
      alert("No leads available to export.");
      return;
    }

    const wb = XLSX.utils.book_new();
    let sheetCount = 0;

    for (const def of GMSFilters.GROUP_DEFINITIONS) {
      const groupList = basePool.filter(def.match);
      if (groupList.length === 0 && def.id !== "all") continue;
      const ws = XLSX.utils.json_to_sheet(prepareExportRows(groupList));
      XLSX.utils.book_append_sheet(wb, ws, def.sheetName.slice(0, 31));
      sheetCount++;
    }

    XLSX.writeFile(wb, "leads_grouped_report.xlsx");
    trackExport(`✓ Exported ${sheetCount} group sheets to XLSX`);
  }

  function showData() {
    chrome.storage.local.get(["leads"], function (data) {
      const rawLeads = Array.isArray(data.leads) ? data.leads : [];
      allEnrichedLeads = rawLeads.map((l) => GMSFilters.enrichLead(flattenObject(l)));
      buildColumns(allEnrichedLeads);
      applyFilters();

      const statusEl = document.getElementById("datastatus");
      if (statusEl) {
        statusEl.textContent =
          rawLeads.length === 0
            ? "No scraped leads yet. Search Google Maps and click 'Start Auto Extract' or 'Scan Visible Cards'."
            : "";
      }
    });
  }

  function bindEvents() {
    document.getElementById("download-csv")?.addEventListener("click", downloadFilteredCSV);
    document.getElementById("download-xlsx")?.addEventListener("click", downloadFilteredXLSX);
    document
      .getElementById("download-grouped-xlsx")
      ?.addEventListener("click", downloadGroupedMultiSheetXLSX);

    const filterIds = [
      "filter-phone",
      "filter-email",
      "filter-website",
      "filter-keyword",
      "filter-rating",
      "filter-reviews",
      "filter-groupby",
      "filter-dedupe",
    ];
    filterIds.forEach((id) => {
      document.getElementById(id)?.addEventListener("change", applyFilters);
    });

    document.getElementById("filter-search")?.addEventListener("input", applyFilters);

    document.querySelectorAll(".kpi-card").forEach((card) => {
      card.addEventListener("click", () => {
        activeGroupId = card.dataset.group || "all";
        applyFilters();
      });
    });

    document.getElementById("reset-filters")?.addEventListener("click", () => {
      activeGroupId = "all";
      const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.value = val;
      };
      setVal("filter-search", "");
      setVal("filter-phone", "all");
      setVal("filter-email", "all");
      setVal("filter-website", "all");
      setVal("filter-keyword", "all");
      setVal("filter-rating", "0");
      setVal("filter-reviews", "0");
      setVal("filter-groupby", "");
      const dedupeEl = document.getElementById("filter-dedupe");
      if (dedupeEl) dedupeEl.checked = true;
      applyFilters();
    });

    // Safe API Sync Modal bindings
    bindSyncModal();

    // Live refresh when scraping adds more leads in another tab
    if (chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes.leads) {
          const updated = Array.isArray(changes.leads.newValue)
            ? changes.leads.newValue
            : [];
          allEnrichedLeads = updated.map((l) => GMSFilters.enrichLead(flattenObject(l)));
          applyFilters();
        }
      });
    }
  }

  function bindSyncModal() {
    if (!window.GMSApiClient) return;

    const modal = document.getElementById("sync-modal");
    const openBtn = document.getElementById("open-sync-modal");
    const closeBtn = document.getElementById("close-sync-modal");
    const statusDot = document.getElementById("sync-status-dot");
    const openLabel = document.getElementById("open-sync-label");
    const baseUrlInput = document.getElementById("sync-base-url");
    const connectedBox = document.getElementById("sync-connected-box");
    const connectedUser = document.getElementById("sync-connected-user");
    const connectedMeta = document.getElementById("sync-connected-meta");
    const authSection = document.getElementById("sync-auth-section");
    const disconnectBtn = document.getElementById("sync-disconnect-btn");
    const tokenInput = document.getElementById("sync-token-input");
    const verifyTokenBtn = document.getElementById("sync-verify-token-btn");
    const emailInput = document.getElementById("sync-email-input");
    const passwordInput = document.getElementById("sync-password-input");
    const loginBtn = document.getElementById("sync-login-btn");
    const scopeSelect = document.getElementById("sync-scope");
    const startSyncBtn = document.getElementById("start-sync-btn");
    const progressWrap = document.getElementById("sync-progress-wrap");
    const progressFill = document.getElementById("sync-progress-fill");
    const progressText = document.getElementById("sync-progress-text");
    const feedback = document.getElementById("sync-feedback");

    function showFeedback(type, msg) {
      if (!feedback) return;
      feedback.className = `sync-feedback ${type}`;
      feedback.textContent = msg;
      feedback.style.display = "block";
    }

    function updateScopeCounts() {
      if (!scopeSelect) return;
      const dedupedCount = GMSFilters.deduplicateLeads(allEnrichedLeads).length;
      scopeSelect.options[0].textContent = `Currently Filtered Leads (${filteredLeads.length})`;
      scopeSelect.options[1].textContent = `All Deduplicated Leads (${dedupedCount})`;
    }

    async function refreshConnectionUI() {
      const cfg = await GMSApiClient.getConfig();
      if (baseUrlInput && !baseUrlInput.value) {
        baseUrlInput.value = cfg.baseUrl;
      }
      const isConnected = Boolean(cfg.token);
      if (statusDot) statusDot.classList.toggle("connected", isConnected);
      if (openLabel) openLabel.textContent = isConnected ? "Sync to Admin API ✓" : "Sync to Admin API";
      if (connectedBox) connectedBox.style.display = isConnected ? "flex" : "none";
      if (authSection) authSection.style.display = isConnected ? "none" : "block";
      if (startSyncBtn) startSyncBtn.disabled = !isConnected;
      if (isConnected) {
        if (connectedUser) connectedUser.textContent = `Connected: ${cfg.userName || cfg.userEmail || "API Operator"}`;
        if (connectedMeta) {
          const last = cfg.lastSyncAt
            ? `Last sync: ${new Date(cfg.lastSyncAt).toLocaleString()}`
            : cfg.baseUrl;
          connectedMeta.textContent = `${cfg.userEmail ? cfg.userEmail + " · " : ""}${last}`;
        }
      }
      updateScopeCounts();
    }

    function openModal() {
      if (!modal) return;
      if (feedback) feedback.style.display = "none";
      if (progressWrap) progressWrap.style.display = "none";
      updateScopeCounts();
      refreshConnectionUI();
      modal.style.display = "flex";
      modal.setAttribute("aria-hidden", "false");
    }

    function closeModal() {
      if (!modal) return;
      modal.style.display = "none";
      modal.setAttribute("aria-hidden", "true");
    }

    openBtn?.addEventListener("click", openModal);
    closeBtn?.addEventListener("click", closeModal);
    modal?.addEventListener("click", (e) => {
      if (e.target === modal) closeModal();
    });

    // Auth tabs
    document.querySelectorAll(".sync-auth-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        document.querySelectorAll(".sync-auth-tab").forEach((t) => t.classList.remove("active"));
        tab.classList.add("active");
        const which = tab.dataset.authTab;
        document.getElementById("sync-tab-token").style.display = which === "token" ? "block" : "none";
        document.getElementById("sync-tab-login").style.display = which === "login" ? "block" : "none";
      });
    });

    verifyTokenBtn?.addEventListener("click", async () => {
      verifyTokenBtn.disabled = true;
      verifyTokenBtn.textContent = "Verifying...";
      const res = await GMSApiClient.verifyToken(baseUrlInput.value, tokenInput.value);
      verifyTokenBtn.disabled = false;
      verifyTokenBtn.textContent = "Verify & Save Token";
      if (!res.ok) {
        showFeedback("error", res.error);
        return;
      }
      tokenInput.value = "";
      showFeedback("success", `Connected as ${res.user?.name || res.user?.email || "Admin"}!`);
      await refreshConnectionUI();
    });

    loginBtn?.addEventListener("click", async () => {
      loginBtn.disabled = true;
      loginBtn.textContent = "Signing in...";
      const res = await GMSApiClient.loginWithPassword(
        baseUrlInput.value,
        emailInput.value,
        passwordInput.value
      );
      loginBtn.disabled = false;
      loginBtn.textContent = "Sign In & Connect";
      if (!res.ok) {
        showFeedback("error", res.error);
        return;
      }
      passwordInput.value = "";
      showFeedback("success", `Signed in as ${res.user?.name || res.user?.email || "Admin"}!`);
      await refreshConnectionUI();
    });

    disconnectBtn?.addEventListener("click", async () => {
      await GMSApiClient.revokeAndDisconnect();
      showFeedback("info", "Disconnected and token revoked.");
      await refreshConnectionUI();
    });

    startSyncBtn?.addEventListener("click", async () => {
      const scope = scopeSelect?.value || "filtered";
      const targetLeads =
        scope === "all_deduped"
          ? GMSFilters.deduplicateLeads(allEnrichedLeads)
          : filteredLeads.slice();

      if (targetLeads.length === 0) {
        showFeedback("error", "No leads available in the selected scope.");
        return;
      }

      // Persist latest Base URL if edited
      await GMSApiClient.saveConfig({ baseUrl: baseUrlInput.value });

      startSyncBtn.disabled = true;
      startSyncBtn.textContent = "Syncing...";
      if (progressWrap) progressWrap.style.display = "block";
      if (progressFill) progressFill.style.width = "5%";
      if (progressText) progressText.textContent = `Sending ${targetLeads.length} leads in safe chunks...`;
      if (feedback) feedback.style.display = "none";

      const res = await GMSApiClient.syncLeadsChunked(targetLeads, {
        skipGovt: Boolean(document.getElementById("sync-skip-govt")?.checked),
        skipNoContact: Boolean(document.getElementById("sync-skip-nocontact")?.checked),
        keyword: document.getElementById("filter-keyword")?.value !== "all"
          ? document.getElementById("filter-keyword")?.value
          : "",
        onProgress: ({ currentChunk, totalChunks, done, total }) => {
          const pct = Math.round((done / Math.max(1, total)) * 100);
          if (progressFill) progressFill.style.width = `${pct}%`;
          if (progressText) {
            progressText.textContent = `Chunk ${currentChunk}/${totalChunks} · ${done}/${total} leads synced`;
          }
        },
      });

      startSyncBtn.disabled = false;
      startSyncBtn.textContent = "Sync Leads Now";

      if (!res.ok) {
        showFeedback("error", res.error || "Sync failed.");
        if (res.status === 401) {
          await GMSApiClient.clearAuth();
          await refreshConnectionUI();
        }
        return;
      }

      const s = res.summary;
      if (progressFill) progressFill.style.width = "100%";
      const extraSkipped = [];
      if (s.skippedGovt) extraSkipped.push(`Govt: ${s.skippedGovt}`);
      if (s.skippedNoContact) extraSkipped.push(`No-Contact: ${s.skippedNoContact}`);
      if (s.skippedLocalBlocked) extraSkipped.push(`Previously Deleted/Blocked: ${s.skippedLocalBlocked}`);
      const skipDetail = extraSkipped.length ? ` (${extraSkipped.join(", ")})` : "";
      showFeedback(
        "success",
        `✓ Sync complete! Inserted: ${s.inserted} · Updated: ${s.updated} · Skipped: ${s.skipped + (s.skippedGovt || 0) + (s.skippedNoContact || 0)}${skipDetail} · Failed: ${s.failed}`
      );
      const exportInfo = document.getElementById("export-info");
      if (exportInfo) {
        exportInfo.textContent = `✓ Synced ${s.total} leads to Admin API (${s.inserted} new, ${s.updated} updated)`;
        exportInfo.style.color = "#10b981";
      }
      await refreshConnectionUI();
    });

    // Boot indicator check
    refreshConnectionUI();
  }

  document.addEventListener("DOMContentLoaded", function () {
    bindEvents();
    showData();
  });
})();
