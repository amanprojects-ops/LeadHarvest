(function () {
  if (window.__gmsInterceptorLoaded) return;
  window.__gmsInterceptorLoaded = true;

  const SEARCH_URL_PATTERNS = [
    /\/search\?/i,
    /\/search$/i,
    /[?&]tbm=map\b/i,
    /\/maps\/rpc\//i,
    /\/maps\/preview\/place/i,
    /\/maps\/vt\?/i,
  ];

  function toUrlString(input) {
    try {
      if (typeof input === "string") return input;
      if (input instanceof URL) return input.href;
      if (input && typeof input.url === "string") return input.url;
    } catch (e) {}
    return "";
  }

  function isMapsSearchUrl(rawUrl) {
    if (!rawUrl) return false;
    // Skip map tile requests
    if (/\/maps\/vt\?/i.test(rawUrl)) return false;

    if (/[?&]tbm=map\b/i.test(rawUrl)) return true;
    if (/\/search(\?|$)/i.test(rawUrl)) return true;
    if (/\/maps\/preview\/place/i.test(rawUrl)) return true;
    if (/\/maps\/rpc\/(?!listentityphotos|photo)/i.test(rawUrl)) return true;

    try {
      const parsed = new URL(rawUrl, location.origin);
      if (parsed.pathname === "/search" || parsed.pathname.startsWith("/search/")) {
        return true;
      }
      if (parsed.searchParams.get("tbm") === "map") return true;
    } catch (e) {}

    return SEARCH_URL_PATTERNS.some((re) => re.test(rawUrl) && !/\/maps\/vt\?/i.test(rawUrl));
  }

  function emitPayload(url, data) {
    if (!data || typeof data !== "string" || data.length < 50) return;
    try {
      window.postMessage(
        {
          source: "gms-interceptor",
          type: "search",
          url: url,
          data: data,
        },
        window.location.origin
      );
    } catch (err) {
      try {
        window.postMessage(
          {
            source: "gms-interceptor",
            type: "search",
            url: url,
            data: data,
          },
          "*"
        );
      } catch (e) {
        console.error("[GMS] Error posting intercepted response:", e);
      }
    }
  }

  // Patch XMLHttpRequest (listen only to "load" to avoid duplicate messages)
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url) {
    this.__gmsMethod = method;
    this.__gmsUrl = toUrlString(url);
    return originalOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function () {
    const xhr = this;
    const url = xhr.__gmsUrl || "";
    if (isMapsSearchUrl(url)) {
      xhr.addEventListener("load", function () {
        try {
          if (xhr.status >= 200 && xhr.status < 300) {
            if (!xhr.responseType || xhr.responseType === "text") {
              emitPayload(url, xhr.responseText);
            } else if (xhr.responseType === "json" && xhr.response) {
              emitPayload(url, JSON.stringify(xhr.response));
            }
          }
        } catch (err) {
          console.warn("[GMS] XHR read error:", err);
        }
      });
    }
    return originalSend.apply(this, arguments);
  };

  // Patch fetch() as well for modern Google Maps requests
  if (typeof window.fetch === "function") {
    const originalFetch = window.fetch;
    window.fetch = function () {
      const reqUrl = toUrlString(arguments[0]);
      const fetchPromise = originalFetch.apply(this, arguments);
      if (isMapsSearchUrl(reqUrl)) {
        fetchPromise
          .then((response) => {
            if (!response || !response.ok) return;
            const cloned = response.clone();
            cloned
              .text()
              .then((text) => emitPayload(reqUrl, text))
              .catch(() => {});
          })
          .catch(() => {});
      }
      return fetchPromise;
    };
  }
})();
