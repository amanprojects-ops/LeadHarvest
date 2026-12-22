// Maps Scraper — Popup Logic with Live Stats & Safe Multi-Keyword Batch Control

document.addEventListener("DOMContentLoaded", () => {
  const searchInput = document.getElementById("searchInput");
  const searchBtn = document.getElementById("searchBtn");
  const openDashboardBtn = document.getElementById("openDashboardBtn");

  // Mode switching
  const modeTabs = document.querySelectorAll(".mode-tab");
  const singleSection = document.getElementById("singleModeSection");
  const batchSection = document.getElementById("batchModeSection");

  modeTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      modeTabs.forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      const mode = tab.dataset.mode;
      if (mode === "batch") {
        singleSection.style.display = "none";
        batchSection.style.display = "flex";
      } else {
        singleSection.style.display = "flex";
        batchSection.style.display = "none";
      }
    });
  });

  // Single Search Google Maps
  searchBtn.addEventListener("click", () => {
    const query = searchInput.value.trim();
    if (query) {
      chrome.tabs.create({
        url: `https://www.google.com/maps/search/${encodeURIComponent(query)}`,
      });
    }
  });

  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      searchBtn.click();
    }
  });

  // Multi-Keyword Batch UI
  const batchKeywordsEl = document.getElementById("batchKeywords");
  const batchKeywordCountEl = document.getElementById("batchKeywordCount");
  const batchDelayMinEl = document.getElementById("batchDelayMin");
  const batchDelayMaxEl = document.getElementById("batchDelayMax");
  const batchMaxPerKwEl = document.getElementById("batchMaxPerKw");
  const batchClearBeforeEl = document.getElementById("batchClearBefore");
  const batchErrorEl = document.getElementById("batchError");
  const startBatchBtn = document.getElementById("startBatchBtn");
  const popupBatchPauseBtn = document.getElementById("popupBatchPauseBtn");
  const popupBatchStopBtn = document.getElementById("popupBatchStopBtn");

  function parseKeywords(raw) {
    const seen = new Set();
    const out = [];
    String(raw || "")
      .split(/\r?\n/)
      .forEach((line) => {
        const kw = line.trim();
        const key = kw.toLowerCase();
        if (kw && !seen.has(key)) {
          seen.add(key);
          out.push(kw);
        }
      });
    return out;
  }

  function updateKeywordCounter() {
    const list = parseKeywords(batchKeywordsEl.value);
    batchKeywordCountEl.textContent = `${list.length} keyword${list.length === 1 ? "" : "s"}`;
    batchKeywordCountEl.classList.toggle("warn", list.length > 20);
  }

  batchKeywordsEl.addEventListener("input", () => {
    updateKeywordCounter();
    batchErrorEl.style.display = "none";
  });

  startBatchBtn.addEventListener("click", () => {
    const keywords = parseKeywords(batchKeywordsEl.value);
    if (keywords.length === 0) {
      showBatchError("Enter at least 1 keyword (one per line).");
      return;
    }
    if (keywords.length > 50) {
      showBatchError("Safety limit: maximum 50 keywords per batch.");
      return;
    }

    const delayMinSec = Math.max(5, parseInt(batchDelayMinEl.value, 10) || 8);
    const delayMaxSec = Math.max(delayMinSec, parseInt(batchDelayMaxEl.value, 10) || 15);
    const maxPerKeyword = Math.max(0, parseInt(batchMaxPerKwEl.value, 10) || 0);
    const clearBefore = Boolean(batchClearBeforeEl.checked);

    batchDelayMinEl.value = delayMinSec;
    batchDelayMaxEl.value = delayMaxSec;

    startBatchBtn.disabled = true;
    startBatchBtn.textContent = "Starting Batch...";
    batchErrorEl.style.display = "none";

    chrome.runtime.sendMessage(
      {
        action: "startBatch",
        config: { keywords, delayMinSec, delayMaxSec, maxPerKeyword, clearBefore },
      },
      (resp) => {
        startBatchBtn.disabled = false;
        startBatchBtn.textContent = "Start Safe Batch Scrape";
        if (!resp || !resp.ok) {
          showBatchError(resp?.error || "Could not start batch.");
          return;
        }
        renderBatchStatus(resp.batchJob);
      }
    );
  });

  popupBatchPauseBtn.addEventListener("click", () => {
    chrome.storage.local.get(["batchJob"], (data) => {
      const job = data.batchJob;
      if (!job || !job.active) return;
      if (job.paused) {
        chrome.runtime.sendMessage({ action: "batchResume", reloadCurrentTab: true }, (resp) => {
          if (resp?.batchJob) renderBatchStatus(resp.batchJob);
        });
      } else {
        chrome.runtime.sendMessage({ action: "batchPause" }, (resp) => {
          if (resp?.batchJob) renderBatchStatus(resp.batchJob);
        });
      }
    });
  });

  popupBatchStopBtn.addEventListener("click", () => {
    chrome.runtime.sendMessage({ action: "batchStop" }, (resp) => {
      if (resp?.batchJob) renderBatchStatus(resp.batchJob);
    });
  });

  function showBatchError(msg) {
    batchErrorEl.textContent = msg;
    batchErrorEl.style.display = "block";
  }

  // Open Leads Dashboard directly
  if (openDashboardBtn) {
    openDashboardBtn.addEventListener("click", () => {
      chrome.tabs.create({ url: chrome.runtime.getURL("dashboard.html") });
    });
  }

  // Focus input on load
  searchInput.select();

  // Load stats & active batch state
  loadStats();
  chrome.storage.local.get(["batchJob"], (data) => {
    if (data.batchJob) renderBatchStatus(data.batchJob);
  });

  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.leads || changes.exportCount) {
        loadStats();
      }
      if (changes.batchJob) {
        renderBatchStatus(changes.batchJob.newValue);
      }
    });
  }
});

function renderBatchStatus(job) {
  const card = document.getElementById("batchStatusCard");
  const titleEl = document.getElementById("batchStatusTitle");
  const progressEl = document.getElementById("batchStatusProgress");
  const barFill = document.getElementById("batchStatusBarFill");
  const textEl = document.getElementById("batchStatusText");
  const pauseBtn = document.getElementById("popupBatchPauseBtn");
  const stopBtn = document.getElementById("popupBatchStopBtn");
  if (!card) return;

  if (!job || (!job.active && !job.completed && !job.statusText)) {
    card.style.display = "none";
    return;
  }

  card.style.display = "flex";
  const total = Array.isArray(job.keywords) ? job.keywords.length : 0;
  const doneCount = job.completed
    ? total
    : Math.min(total, (job.currentIndex || 0) + (job.active ? 0 : 1));
  const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;

  if (job.completed) {
    titleEl.textContent = "Batch Complete";
    card.className = "batch-status-card done";
  } else if (job.captchaPaused) {
    titleEl.textContent = "Verification Paused";
    card.className = "batch-status-card paused";
  } else if (job.paused) {
    titleEl.textContent = "Batch Paused";
    card.className = "batch-status-card paused";
  } else if (job.active) {
    titleEl.textContent = "Batch Running";
    card.className = "batch-status-card running";
  } else {
    titleEl.textContent = "Batch Stopped";
    card.className = "batch-status-card";
  }

  progressEl.textContent = `${Math.min(doneCount + (job.active ? 1 : 0), total)} / ${total}`;
  barFill.style.width = `${job.completed ? 100 : pct}%`;
  textEl.textContent = job.statusText || "";

  if (pauseBtn && stopBtn) {
    pauseBtn.style.display = job.active ? "inline-flex" : "none";
    stopBtn.style.display = job.active ? "inline-flex" : "none";
    pauseBtn.textContent = job.paused ? "Resume" : "Pause";
  }
}

function loadStats() {
  chrome.storage.local.get(["leads", "exportCount"], (data) => {
    const leads = Array.isArray(data.leads) ? data.leads : [];
    const exportsCount = data.exportCount || 0;

    let mobileCount = 0;
    let noWebCount = 0;
    if (window.GMSFilters) {
      for (const lead of leads) {
        if (window.GMSFilters.validateIndianPhone(lead.phone).isValidIndianMobile) {
          mobileCount++;
        }
        if (!window.GMSFilters.validateWebsite(lead.website).hasOwnWebsite) {
          noWebCount++;
        }
      }
    }

    animateNumber("totalLeads", leads.length);
    animateNumber("totalExports", exportsCount);
    animateNumber("totalMobile", mobileCount);
    animateNumber("totalNoWeb", noWebCount);
  });
}

function animateNumber(elementId, target) {
  const el = document.getElementById(elementId);
  if (!el) return;

  if (target === 0) {
    el.textContent = "0";
    return;
  }

  const duration = 450;
  const start = performance.now();

  function update(now) {
    const elapsed = now - start;
    const progress = Math.min(elapsed / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    const current = Math.round(target * eased);
    el.textContent = current.toLocaleString();

    if (progress < 1) {
      requestAnimationFrame(update);
    }
  }

  requestAnimationFrame(update);
}
