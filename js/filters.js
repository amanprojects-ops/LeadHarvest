// Maps Scraper — Indian Lead Validation, Classification & Grouping Engine
// Shared by contentScript.js and dashboard.js

(function (global) {
  "use strict";

  // Major Indian STD codes that start with digits 6, 7, or 8 (so formatted
  // landlines like "080 4123 4567" or "079 2658 1234" are NOT falsely tagged as mobile)
  const STD_CODES_678 = new Set([
    // 2-digit
    "79", "80",
    // 3-digit
    "612", "621", "631", "641", "651", "661", "674", "680",
    "712", "721", "724", "731", "734", "744", "751", "755", "761", "771", "788",
    "816", "821", "824", "831", "832", "836", "851", "861", "863", "866", "870", "877", "883", "891",
    // 4-digit common
    "6115", "6122", "6572", "6632", "6712", "7104", "7292", "7324", "7412", "7472", "7622",
    "8112", "8202", "8232", "8252", "8262", "8272", "8352", "8382", "8413", "8554", "8812", "8842",
  ]);

  // Known Indian 2-digit & 3-digit landline STD prefixes starting with 1-5
  const LANDLINE_FIRST_DIGITS = new Set(["1", "2", "3", "4", "5"]);

  const DUMMY_PHONES = new Set([
    "0000000000", "1111111111", "2222222222", "3333333333", "4444444444",
    "5555555555", "6666666666", "7777777777", "8888888888", "9999999999",
    "1234567890", "0123456789", "9876543210", "0987654321",
  ]);

  const EMAIL_BLACKLIST = [
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".css", ".js",
    ".woff", ".woff2", ".ttf", ".ico",
    "wixpress.com", "sentry.io", "sentry-next",
    "noreply", "no-reply", "donotreply", "do-not-reply",
    "abuse@", "postmaster@", "mailer-daemon",
    "domain.com", "example.com", "email.com", "test.com",
    "yourname", "yourdomain", "username@",
    "wix.com", "godaddy.com", "wordpress.com",
    "googleusercontent.com", "cloudflare.com", "schema.org", "w3.org",
  ];

  const FREE_EMAIL_DOMAINS = new Set([
    "gmail.com", "googlemail.com",
    "yahoo.com", "yahoo.co.in", "yahoo.in", "ymail.com",
    "outlook.com", "hotmail.com", "live.com", "msn.com",
    "rediffmail.com", "rediff.com",
    "icloud.com", "me.com", "mac.com",
    "protonmail.com", "proton.me",
    "aol.com", "mail.com", "gmx.com", "zohomail.in",
  ]);

  // Social media, business directories & free listing pages (NOT an independent business website)
  const SOCIAL_DIRECTORY_DOMAINS = [
    "facebook.com", "fb.com", "m.facebook.com", "fb.me",
    "instagram.com", "instagr.am",
    "linkedin.com", "twitter.com", "x.com",
    "youtube.com", "youtu.be",
    "pinterest.com", "pinterest.in",
    "wa.me", "whatsapp.com", "api.whatsapp.com", "chat.whatsapp.com",
    "t.me", "telegram.me", "telegram.org",
    "linktr.ee", "linkin.bio", "bio.link",
    "justdial.com", "indiamart.com", "sulekha.com", "tradeindia.com", "exportersindia.com",
    "zomato.com", "swiggy.com", "magicpin.in", "dineout.co.in", "eazydiner.com",
    "practo.com", "lybrate.com", "1mg.com", "netmeds.com",
    "magicbricks.com", "99acres.com", "housing.com", "nobroker.in",
    "urbancompany.com", "shiksha.com", "collegedunia.com", "careers360.com",
    "yelp.com", "tripadvisor.com", "tripadvisor.in",
    "booking.com", "makemytrip.com", "goibibo.com", "agoda.com", "airbnb.com", "airbnb.co.in", "oyo.com", "oyorooms.com",
    "amazon.in", "amazon.com", "flipkart.com", "meesho.com", "myntra.com",
    "google.com", "google.co.in", "goo.gl", "g.co", "g.page",
    "bit.ly", "tinyurl.com", "shorturl.at", "cutt.ly",
    "business.site", "sites.google.com", "blogspot.com", "blogspot.in",
    "wixsite.com", "weebly.com", "wordpress.com", "myshopify.com", "dukaan.app", "mydukaan.io",
  ];

  // Indian Government institutions, schools, colleges & public offices (low conversion / non-target)
  const GOVT_NAME_PATTERN = /\b(govt\.?|government|sarkari|rajkiya|kendriya\s+vidyalaya|jawahar\s+navodaya|navodaya\s+vidyalaya|jnv|zilla\s+parishad|zila\s+parishad|panchayat|collectorate|block\s+office|tehsil|tahsil|taluka|thana|police\s+station|post\s+office|railway\s+station|district\s+court|high\s+court|nagar\s+nigam|nagar\s+parishad|municipality|municipal\s+corp|anganwadi|primary\s+health\s+cent(?:er|re)|phc\b|chc\b|sub[\s-]?cent(?:er|re)|sadar\s+hospital|civil\s+hospital|district\s+hospital|s\.?d\.?o\.?\s+office|d\.?m\.?\s+office|b\.?d\.?o\.?\s+office|c\.?o\.?\s+office|electricity\s+board|bsnl|lic\s+of\s+india|govt\s+girls|govt\s+boys|utkramit\s+madhya\s+vidyalaya|prathmik\s+vidyalaya|madhya\s+vidyalaya|uchch\s+vidyalaya|mahavidyalaya|rajkiya\s+inter\s+college)\b/i;

  function detectGovtOrNonTarget(lead) {
    const text = [lead?.name, lead?.category].filter(Boolean).join(" ").trim();
    if (!text) return { isGovt: false, reason: "" };
    const m = text.match(GOVT_NAME_PATTERN);
    if (m) {
      return { isGovt: true, reason: `Govt/Public (${m[0].trim()})` };
    }
    const email = String(lead?.email || "").toLowerCase();
    if (email.includes(".gov.in") || email.includes(".nic.in")) {
      return { isGovt: true, reason: "Govt Domain (.gov.in/.nic.in)" };
    }
    const web = String(lead?.website || "").toLowerCase();
    if (web.includes(".gov.in") || web.includes(".nic.in")) {
      return { isGovt: true, reason: "Govt Website (.gov.in/.nic.in)" };
    }
    return { isGovt: false, reason: "" };
  }

  function isRepeatingDigits(digits) {
    return /^(\d)\1{6,}$/.test(digits);
  }

  function formatIndianMobile(tenDigits) {
    return `+91 ${tenDigits.slice(0, 5)} ${tenDigits.slice(5)}`;
  }

  /**
   * Detect whether a raw formatted Indian phone string looks like a spaced STD landline
   * even when the STD code begins with 6/7/8 (e.g., "080 4123 4567", "+91 79 2658 1234", "0612 222 3333").
   */
  function looksLikeSpacedStdLandline(rawTrimmed) {
    // Strip leading +91 / 0091 / 0 followed by separators
    const withoutCountry = rawTrimmed
      .replace(/^(?:\+|00)?91[\s\-./()]+/, "")
      .replace(/^[0(]+/, "")
      .trim();

    // Split on spaces/hyphens/parentheses
    const groups = withoutCountry.split(/[\s\-./()]+/).filter(Boolean);
    if (groups.length < 2) return false;

    const firstGroup = groups[0];
    // Genuine Indian mobiles on Google Maps are typically 5+5 ("98765 43210") or 4+3+3 or 3+3+4
    // STD landlines with 6/7/8 start with 2-digit ("80 4123 4567", "79 2658 1234") or
    // 3-digit ("612 222 3333", "731 400 1234") or 4-digit ("8202 ...") STD code
    if ((firstGroup.length === 2 || firstGroup.length === 3 || firstGroup.length === 4) && STD_CODES_678.has(firstGroup)) {
      const restLen = groups.slice(1).join("").length;
      if (firstGroup.length + restLen === 10) {
        return true;
      }
    }
    return false;
  }

  function validateIndianPhone(raw) {
    const str = raw == null ? "" : String(raw).trim();
    if (!str || str === "-" || str.toLowerCase() === "n/a") {
      return {
        type: "missing",
        label: "Missing",
        clean: "",
        national: "",
        whatsappLink: "",
        isValidIndianMobile: false,
        reason: "No phone number",
      };
    }

    // Remove extensions (ext 123, x123)
    const baseStr = str.replace(/\b(?:ext|ex|x)\.?\s*\d+.*$/i, "").trim();
    const startsWithPlus = /^\+/.test(baseStr);
    const digitsOnly = baseStr.replace(/\D/g, "");

    if (!digitsOnly || digitsOnly.length < 6) {
      return {
        type: "invalid",
        label: "Invalid",
        clean: str,
        national: "",
        whatsappLink: "",
        isValidIndianMobile: false,
        reason: "Too few digits",
      };
    }

    // Check explicit non-India international numbers (e.g., +1, +44, +971)
    if (startsWithPlus && !digitsOnly.startsWith("91")) {
      if (digitsOnly.length >= 8 && digitsOnly.length <= 15) {
        return {
          type: "international",
          label: "International",
          clean: `+${digitsOnly}`,
          national: "",
          whatsappLink: "",
          isValidIndianMobile: false,
          reason: "Non-Indian country code",
        };
      }
      return {
        type: "invalid",
        label: "Invalid",
        clean: str,
        national: "",
        whatsappLink: "",
        isValidIndianMobile: false,
        reason: "Invalid international length",
      };
    }

    // Normalize Indian prefix (+91 / 0091 / 91 / leading 0)
    let national = digitsOnly;
    if (national.startsWith("0091") && national.length >= 14) {
      national = national.slice(4);
    } else if (national.startsWith("91") && national.length >= 12 && national.length <= 13) {
      national = national.slice(2);
    }
    if (national.startsWith("0") && national.length >= 11 && national.length <= 12) {
      national = national.slice(1);
    }

    // Toll-free / Shared-cost / Helpline: 1800 / 1860 (10 or 11 digits in India)
    if (/^(1800|1860)\d{6,7}$/.test(national)) {
      return {
        type: "toll_free",
        label: "Toll-Free / Helpline",
        clean: national,
        national: national,
        whatsappLink: "",
        isValidIndianMobile: false,
        reason: "1800/1860 helpline number",
      };
    }

    // 140 telemarketing / promotional series
    if (/^140\d{7}$/.test(national)) {
      return {
        type: "invalid",
        label: "Invalid (140 Telemarketer)",
        clean: str,
        national: national,
        whatsappLink: "",
        isValidIndianMobile: false,
        reason: "Promotional 140 series",
      };
    }

    // Must be 10 digits for standard Indian mobile or STD landline
    if (national.length === 10) {
      if (DUMMY_PHONES.has(national) || isRepeatingDigits(national)) {
        return {
          type: "invalid",
          label: "Invalid (Dummy)",
          clean: str,
          national: "",
          whatsappLink: "",
          isValidIndianMobile: false,
          reason: "Dummy / repeating number",
        };
      }

      // Check spaced STD landline even if it starts with 6/7/8 (e.g., 080 4123 4567, 079 2658 1234)
      if (looksLikeSpacedStdLandline(baseStr)) {
        return {
          type: "landline",
          label: "Landline (STD)",
          clean: `0${national}`,
          national: national,
          whatsappLink: "",
          isValidIndianMobile: false,
          reason: "Indian STD landline",
        };
      }

      // TRAI valid Indian mobile: 10 digits starting with 6, 7, 8, or 9
      if (/^[6-9]\d{9}$/.test(national)) {
        return {
          type: "mobile",
          label: "IN Mobile",
          clean: formatIndianMobile(national),
          national: national,
          whatsappLink: `https://wa.me/91${national}`,
          isValidIndianMobile: true,
          reason: "Valid TRAI Indian mobile",
        };
      }

      // Indian landline starting with STD 1-5
      if (LANDLINE_FIRST_DIGITS.has(national[0])) {
        return {
          type: "landline",
          label: "Landline (STD)",
          clean: `0${national}`,
          national: national,
          whatsappLink: "",
          isValidIndianMobile: false,
          reason: "Indian STD landline",
        };
      }
    }

    return {
      type: "invalid",
      label: "Invalid",
      clean: str,
      national: "",
      whatsappLink: "",
      isValidIndianMobile: false,
      reason: `Unrecognized format (${digitsOnly.length} digits)`,
    };
  }

  function validateEmail(raw) {
    const str = raw == null ? "" : String(raw).trim();
    if (!str || str === "-" || str.toLowerCase() === "n/a") {
      return {
        status: "missing",
        label: "Missing",
        clean: "",
        allValid: [],
        invalidFound: [],
        hasValidEmail: false,
      };
    }

    const parts = str.split(/[,;\s]+/).filter(Boolean);
    const validSet = new Set();
    const invalidSet = new Set();
    const emailRe = /^[a-z0-9._%+-]+@(?!-)(?:[a-z0-9-]+\.)+[a-z]{2,24}$/i;

    for (const part of parts) {
      let candidate = part
        .replace(/\\?u003e/gi, "")
        .replace(/^mailto:/i, "")
        .split("?")[0]
        .replace(/^[<("']+|[>)"'.,;]+$/g, "")
        .trim()
        .toLowerCase();

      if (!candidate) continue;

      const isBlacklisted = EMAIL_BLACKLIST.some((bad) => candidate.includes(bad));
      const hasBadDots = candidate.includes("..") || candidate.startsWith(".") || candidate.includes(".@");
      if (!isBlacklisted && !hasBadDots && emailRe.test(candidate)) {
        validSet.add(candidate);
      } else {
        invalidSet.add(part);
      }
    }

    const allValid = Array.from(validSet);
    const invalidFound = Array.from(invalidSet);

    if (allValid.length === 0) {
      return {
        status: "invalid",
        label: "Invalid",
        clean: "",
        allValid: [],
        invalidFound: invalidFound,
        hasValidEmail: false,
      };
    }

    const hasBusiness = allValid.some((e) => {
      const domain = e.split("@")[1] || "";
      return !FREE_EMAIL_DOMAINS.has(domain);
    });

    return {
      status: hasBusiness ? "business" : "free",
      label: hasBusiness ? "Business Email" : "Free Email",
      clean: allValid.join(", "),
      allValid: allValid,
      invalidFound: invalidFound,
      hasValidEmail: true,
    };
  }

  function validateWebsite(raw) {
    const str = raw == null ? "" : String(raw).trim();
    if (!str || str === "-" || str.toLowerCase() === "n/a") {
      return {
        status: "missing",
        label: "Missing",
        clean: "",
        domain: "",
        hasOwnWebsite: false,
      };
    }

    if (/\s/.test(str)) {
      return {
        status: "invalid",
        label: "Invalid URL",
        clean: str,
        domain: "",
        hasOwnWebsite: false,
      };
    }

    let normalized = str;
    if (normalized.startsWith("//")) {
      normalized = "https:" + normalized;
    } else if (!/^https?:\/\//i.test(normalized)) {
      normalized = "https://" + normalized;
    }

    let u;
    try {
      u = new URL(normalized);
    } catch (e) {
      return {
        status: "invalid",
        label: "Invalid URL",
        clean: str,
        domain: "",
        hasOwnWebsite: false,
      };
    }

    if (u.protocol !== "http:" && u.protocol !== "https:") {
      return {
        status: "invalid",
        label: "Invalid URL",
        clean: str,
        domain: "",
        hasOwnWebsite: false,
      };
    }

    const hostname = u.hostname.toLowerCase().replace(/^www\./, "");
    // Must contain a dot and valid TLD (at least 2 letters), reject localhost / raw IPs
    if (
      !hostname ||
      hostname === "localhost" ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) ||
      !/\.[a-z]{2,24}$/i.test(hostname)
    ) {
      return {
        status: "invalid",
        label: "Invalid URL",
        clean: str,
        domain: "",
        hasOwnWebsite: false,
      };
    }

    // Strip common tracking query params
    ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "fbclid", "gclid"].forEach(
      (param) => u.searchParams.delete(param)
    );
    const cleanUrl = u.toString().replace(/\/$/, "");

    // Check social / directory / free listing pages
    const isSocialOrDir = SOCIAL_DIRECTORY_DOMAINS.some(
      (d) => hostname === d || hostname.endsWith("." + d)
    );
    if (isSocialOrDir) {
      return {
        status: "social_or_directory",
        label: "Social / Directory",
        clean: cleanUrl,
        domain: hostname,
        hasOwnWebsite: false,
      };
    }

    return {
      status: "own_website",
      label: "Own Website",
      clean: cleanUrl,
      domain: hostname,
      hasOwnWebsite: true,
    };
  }

  function computeLeadGroup(phoneInfo, emailInfo, webInfo) {
    if (phoneInfo.isValidIndianMobile && emailInfo.hasValidEmail && webInfo.hasOwnWebsite) {
      return "Complete Hot Lead";
    }
    if (phoneInfo.isValidIndianMobile && !webInfo.hasOwnWebsite) {
      return "Mobile Only (No Website)";
    }
    if (phoneInfo.isValidIndianMobile && !emailInfo.hasValidEmail) {
      return "Mobile + Website (No Email)";
    }
    if (!phoneInfo.isValidIndianMobile && webInfo.hasOwnWebsite && emailInfo.hasValidEmail) {
      return "No IN Mobile (Has Web + Email)";
    }
    if (!phoneInfo.isValidIndianMobile && phoneInfo.type === "landline") {
      return "Landline Only";
    }
    if (!phoneInfo.isValidIndianMobile && phoneInfo.type === "toll_free") {
      return "Toll-Free Only";
    }
    if (phoneInfo.type === "missing" || phoneInfo.type === "invalid") {
      return webInfo.hasOwnWebsite ? "No Phone (Has Website)" : "Incomplete (No Phone/Web)";
    }
    return "Other Leads";
  }

  function computeQualityScore(lead, phoneInfo, emailInfo, webInfo) {
    let score = 0;
    if (phoneInfo.isValidIndianMobile) score += 35;
    else if (phoneInfo.type === "landline" || phoneInfo.type === "toll_free") score += 15;
    if (emailInfo.status === "business") score += 25;
    else if (emailInfo.status === "free") score += 18;
    if (webInfo.hasOwnWebsite) score += 20;
    else if (webInfo.status === "social_or_directory") score += 8;

    const rating = parseFloat(lead.averageRating);
    if (!isNaN(rating) && rating >= 4.0) score += 10;
    else if (!isNaN(rating) && rating >= 3.0) score += 5;

    const reviews = parseInt(lead.reviewCount, 10);
    if (!isNaN(reviews) && reviews >= 50) score += 10;
    else if (!isNaN(reviews) && reviews >= 10) score += 5;

    return Math.min(100, score);
  }

  function enrichLead(lead) {
    const phoneInfo = validateIndianPhone(lead.phone);
    const emailInfo = validateEmail(lead.email);
    const webInfo = validateWebsite(lead.website);
    const govtInfo = detectGovtOrNonTarget(lead);
    const hasAnyContact = phoneInfo.type !== "missing" && phoneInfo.type !== "invalid"
      ? true
      : emailInfo.hasValidEmail;
    const isNoContactJunk = !hasAnyContact;
    const isSkipRecommended = govtInfo.isGovt || isNoContactJunk;
    const skipReason = govtInfo.isGovt
      ? govtInfo.reason
      : isNoContactJunk
        ? "No Phone & No Email"
        : "";

    return {
      ...lead,
      phoneType: phoneInfo.type,
      phoneLabel: phoneInfo.label,
      cleanPhone: phoneInfo.clean,
      nationalMobile: phoneInfo.isValidIndianMobile ? phoneInfo.national : "",
      whatsappLink: phoneInfo.whatsappLink,
      isValidIndianMobile: phoneInfo.isValidIndianMobile,

      emailStatus: emailInfo.status,
      emailLabel: emailInfo.label,
      cleanEmail: emailInfo.clean,
      invalidEmails: emailInfo.invalidFound.join(", "),
      hasValidEmail: emailInfo.hasValidEmail,

      websiteStatus: webInfo.status,
      websiteLabel: webInfo.label,
      cleanWebsite: webInfo.clean,
      websiteDomain: webInfo.domain,
      hasOwnWebsite: webInfo.hasOwnWebsite,

      isGovt: govtInfo.isGovt,
      isNoContactJunk,
      isSkipRecommended,
      skipReason,

      leadGroup: govtInfo.isGovt
        ? "Govt / Public (Skip)"
        : isNoContactJunk
          ? "No Contact Junk (Skip)"
          : computeLeadGroup(phoneInfo, emailInfo, webInfo),
      qualityScore: isSkipRecommended ? 0 : computeQualityScore(lead, phoneInfo, emailInfo, webInfo),
    };
  }

  const GROUP_DEFINITIONS = [
    { id: "all", label: "All Leads", sheetName: "All Leads", match: () => true },
    {
      id: "hot_complete",
      label: "Hot (Complete)",
      sheetName: "Hot Complete",
      match: (l) => l.isValidIndianMobile && l.hasValidEmail && l.hasOwnWebsite,
    },
    {
      id: "high_opportunity",
      label: "Opportunity (Mobile + Gap)",
      sheetName: "High Opportunity",
      match: (l) => l.isValidIndianMobile && (!l.hasOwnWebsite || !l.hasValidEmail),
    },
    {
      id: "valid_mobile",
      label: "Valid IN Mobile",
      sheetName: "Valid IN Mobile",
      match: (l) => l.isValidIndianMobile,
    },
    {
      id: "no_mobile",
      label: "No IN Mobile",
      sheetName: "No IN Mobile",
      match: (l) => !l.isValidIndianMobile,
    },
    {
      id: "landline_tollfree",
      label: "Landline / Toll-Free",
      sheetName: "Landline_TollFree",
      match: (l) => l.phoneType === "landline" || l.phoneType === "toll_free",
    },
    {
      id: "no_phone",
      label: "No / Invalid Phone",
      sheetName: "No_Invalid Phone",
      match: (l) => l.phoneType === "missing" || l.phoneType === "invalid",
    },
    {
      id: "valid_email",
      label: "Valid Email",
      sheetName: "Valid Email",
      match: (l) => l.hasValidEmail,
    },
    {
      id: "no_email",
      label: "No / Invalid Email",
      sheetName: "No Email",
      match: (l) => !l.hasValidEmail,
    },
    {
      id: "own_website",
      label: "Own Website",
      sheetName: "Own Website",
      match: (l) => l.hasOwnWebsite,
    },
    {
      id: "no_website",
      label: "No Website",
      sheetName: "No Website",
      match: (l) => !l.hasOwnWebsite,
    },
    {
      id: "social_dir",
      label: "Social / Dir Only",
      sheetName: "Social_Dir Only",
      match: (l) => l.websiteStatus === "social_or_directory",
    },
    {
      id: "invalid_website",
      label: "Invalid Website",
      sheetName: "Invalid Website",
      match: (l) => l.websiteStatus === "invalid",
    },
    {
      id: "govt_junk",
      label: "Govt / No-Contact (Skip)",
      sheetName: "Govt_NoContact_Skip",
      match: (l) => Boolean(l.isSkipRecommended),
    },
  ];

  function getGroupCounts(enrichedLeads) {
    const counts = {};
    for (const def of GROUP_DEFINITIONS) {
      counts[def.id] = enrichedLeads.filter(def.match).length;
    }
    return counts;
  }

  function deduplicateLeads(leads) {
    const seen = new Set();
    const out = [];
    for (const lead of leads) {
      const keys = [];
      if (lead.placeID) keys.push("pid:" + lead.placeID);
      if (lead.nationalMobile) keys.push("mob:" + lead.nationalMobile);
      const nameKey = (lead.name || "").trim().toLowerCase();
      const addrKey = (lead.address || "").trim().toLowerCase().slice(0, 40);
      if (nameKey) keys.push("na:" + nameKey + "|" + addrKey);

      if (keys.some((k) => seen.has(k))) continue;
      keys.forEach((k) => seen.add(k));
      out.push(lead);
    }
    return out;
  }

  function filterLeads(enrichedLeads, opts) {
    const {
      groupId = "all",
      search = "",
      phoneType = "all",
      emailStatus = "all",
      websiteStatus = "all",
      keyword = "all",
      minRating = 0,
      minReviews = 0,
      dedupe = false,
    } = opts || {};

    const groupDef = GROUP_DEFINITIONS.find((g) => g.id === groupId) || GROUP_DEFINITIONS[0];
    const query = (search || "").trim().toLowerCase();

    let list = enrichedLeads.filter((lead) => {
      if (!groupDef.match(lead)) return false;

      if (phoneType !== "all") {
        if (phoneType === "no_mobile" && lead.isValidIndianMobile) return false;
        if (phoneType !== "no_mobile" && lead.phoneType !== phoneType) return false;
      }

      if (emailStatus !== "all") {
        if (emailStatus === "has_valid" && !lead.hasValidEmail) return false;
        if (emailStatus === "no_email" && lead.hasValidEmail) return false;
        if (emailStatus !== "has_valid" && emailStatus !== "no_email" && lead.emailStatus !== emailStatus) {
          return false;
        }
      }

      if (websiteStatus !== "all") {
        if (websiteStatus === "no_website" && lead.hasOwnWebsite) return false;
        if (websiteStatus !== "no_website" && lead.websiteStatus !== websiteStatus) return false;
      }

      if (keyword !== "all") {
        if ((lead.searchKeyword || "") !== keyword) return false;
      }

      if (minRating > 0) {
        const rating = parseFloat(lead.averageRating);
        if (isNaN(rating) || rating < minRating) return false;
      }

      if (minReviews > 0) {
        const reviews = parseInt(lead.reviewCount, 10);
        if (isNaN(reviews) || reviews < minReviews) return false;
      }

      if (query) {
        const haystack = [
          lead.name,
          lead.phone,
          lead.cleanPhone,
          lead.email,
          lead.cleanEmail,
          lead.website,
          lead.address,
          lead.category,
          lead.searchKeyword,
          lead.leadGroup,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(query)) return false;
      }

      return true;
    });

    if (dedupe) {
      list = deduplicateLeads(list);
    }

    return list;
  }

  global.GMSFilters = {
    validateIndianPhone,
    validateEmail,
    validateWebsite,
    detectGovtOrNonTarget,
    enrichLead,
    deduplicateLeads,
    filterLeads,
    getGroupCounts,
    GROUP_DEFINITIONS,
  };
})(typeof window !== "undefined" ? window : globalThis);
