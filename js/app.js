/* ==========================================================================
   財經皓角 × 每日股市快報 — Application Logic (Vanilla JS, file:// safe)
   Implements modern-web-guidance:
   - dark-mode-toggle: 2-state system-aware <meta name="color-scheme"> toggle
     with localStorage persistence & cross-tab storage sync
   - tabs: focusgroup + keyboard roving fallback, aria-selected sync,
     hidden="until-found" + beforematch find-in-page auto-activation,
     horizontal scrollIntoView
   - content-first-noise-reduction: JS scroll-direction fallback when CSS
     container-type: scroll-state is unsupported
   ========================================================================== */

(function () {
  "use strict";

  /* ------------------------------------------------------------------------
     Utility Helpers
     ------------------------------------------------------------------------ */
  function esc(value) {
    if (value === null || value === undefined) return "";
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeUrl(url) {
    if (typeof url !== "string") return "#";
    var trimmed = url.trim();
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return "#";
  }

  function formatNumber(num, decimals) {
    if (typeof num !== "number" || Number.isNaN(num)) return "—";
    var d = typeof decimals === "number" ? decimals : 2;
    return num.toLocaleString("en-US", {
      minimumFractionDigits: d,
      maximumFractionDigits: d
    });
  }

  function formatPrice(num, currency) {
    if (typeof num !== "number" || Number.isNaN(num)) return "—";
    var prefix = currency === "USD" ? "$" : "";
    var isInt = Math.abs(num - Math.round(num)) < 1e-6;
    var decimals = currency === "TWD" && isInt ? 0 : 2;
    return prefix + formatNumber(num, decimals);
  }

  function formatSigned(num, decimals) {
    if (typeof num !== "number" || Number.isNaN(num)) return "—";
    if (num === 0) return "0.00";
    var sign = num > 0 ? "+" : "-";
    return sign + formatNumber(Math.abs(num), typeof decimals === "number" ? decimals : 2);
  }

  function formatPct(pct) {
    if (typeof pct !== "number" || Number.isNaN(pct)) return "—";
    if (pct === 0) return "0.00%";
    var sign = pct > 0 ? "+" : "-";
    return sign + formatNumber(Math.abs(pct), 2) + "%";
  }

  function deltaState(val) {
    if (typeof val !== "number" || Number.isNaN(val) || val === 0) {
      return { cls: "is-flat", arrow: "—" };
    }
    return val > 0
      ? { cls: "is-up", arrow: "▲" }
      : { cls: "is-down", arrow: "▼" };
  }

  function shortDate(dateStr) {
    if (!dateStr) return "";
    var parts = String(dateStr).split("-");
    if (parts.length === 3) {
      return parts[1] + "/" + parts[2];
    }
    return dateStr;
  }

  function formatIsoDisplay(isoStr) {
    if (!isoStr) return "—";
    var m = String(isoStr).match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
    if (m) return m[1] + " " + m[2] + " (UTC+8)";
    return isoStr;
  }

  function sentimentBadgeHtml(sentiment) {
    var s = sentiment || "中性";
    if (s.indexOf("偏多") !== -1) {
      return '<span class="sentiment-badge sentiment-badge--bull">▲ ' + esc(s) + "</span>";
    }
    if (s.indexOf("偏空") !== -1) {
      return '<span class="sentiment-badge sentiment-badge--bear">▼ ' + esc(s) + "</span>";
    }
    return '<span class="sentiment-badge sentiment-badge--neutral">● ' + esc(s) + "</span>";
  }

  /* ------------------------------------------------------------------------
     1. Dark Mode Toggle (modern-web-guidance: dark-mode-toggle)
     Two-state system-aware toggle:
     - target = opposite of currently rendered scheme
     - if target === system preference -> remove stored override (reverts to "light dark")
     - if target !== system preference -> store literal "light" or "dark"
     ------------------------------------------------------------------------ */
  function initThemeToggle() {
    var meta = document.querySelector('meta[name="color-scheme"]');
    var btn = document.getElementById("btn-theme-toggle");
    if (!meta || !btn) return;

    var mq = window.matchMedia("(prefers-color-scheme: dark)");

    function getSystemScheme() {
      return mq.matches ? "dark" : "light";
    }

    function getStoredScheme() {
      try {
        var val = localStorage.getItem("color-scheme");
        return val === "light" || val === "dark" ? val : null;
      } catch (e) {
        return null;
      }
    }

    function applyScheme(stored) {
      meta.content = stored || "light dark";
      var rendered = stored || getSystemScheme();
      btn.setAttribute(
        "aria-label",
        rendered === "dark" ? "切換至淺色日報主題" : "切換至深色看盤主題"
      );
    }

    applyScheme(getStoredScheme());

    btn.addEventListener("click", function () {
      var stored = getStoredScheme();
      var system = getSystemScheme();
      var rendered = stored || system;
      var target = rendered === "dark" ? "light" : "dark";

      try {
        if (target === system) {
          localStorage.removeItem("color-scheme");
          applyScheme(null);
        } else {
          localStorage.setItem("color-scheme", target);
          applyScheme(target);
        }
      } catch (e) {
        applyScheme(target === system ? null : target);
      }
    });

    // Cross-tab sync
    window.addEventListener("storage", function (e) {
      if (e.key === "color-scheme") {
        applyScheme(getStoredScheme());
      }
    });

    // Update aria-label if system preference changes while following system
    mq.addEventListener("change", function () {
      if (!getStoredScheme()) {
        applyScheme(null);
      }
    });
  }

  /* ------------------------------------------------------------------------
     2. Taiwan / International Market Color Convention Toggle
     ------------------------------------------------------------------------ */
  function initColorConventionToggle() {
    var root = document.documentElement;
    var btn = document.getElementById("btn-color-convention");
    var label = document.getElementById("label-color-convention");
    var note = document.getElementById("color-convention-note");
    if (!btn || !label) return;

    function syncUI(conv) {
      var isUs = conv === "us";
      root.dataset.colorConvention = isUs ? "us" : "tw";
      btn.setAttribute("aria-pressed", String(isUs));
      label.textContent = isUs ? "綠漲紅跌" : "紅漲綠跌";
      if (note) {
        note.textContent = isUs
          ? "目前配色：國際慣例（綠漲紅跌）"
          : "目前配色：台股慣例（紅漲綠跌）";
      }
    }

    syncUI(root.dataset.colorConvention === "us" ? "us" : "tw");

    btn.addEventListener("click", function () {
      var next = root.dataset.colorConvention === "us" ? "tw" : "us";
      syncUI(next);
      try {
        localStorage.setItem("market-color-convention", next);
      } catch (e) {}
    });

    window.addEventListener("storage", function (e) {
      if (e.key === "market-color-convention" && (e.newValue === "tw" || e.newValue === "us")) {
        syncUI(e.newValue);
      }
    });
  }

  /* ------------------------------------------------------------------------
     3. Sticky Bar Hide-on-Scroll Fallback (content-first-noise-reduction)
     Only runs where CSS container-type: scroll-state is unsupported
     ------------------------------------------------------------------------ */
  function initStickyBarFallback() {
    if (window.CSS && CSS.supports("container-type", "scroll-state")) return;
    var bar = document.querySelector(".top-bar");
    if (!bar) return;

    var lastY = window.scrollY;
    window.addEventListener(
      "scroll",
      function () {
        var maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        var y = Math.max(0, Math.min(window.scrollY, maxY));
        if (y === lastY) return;
        bar.classList.toggle("is-hidden", y > lastY && y > bar.offsetHeight + 12);
        lastY = y;
      },
      { passive: true }
    );
  }

  /* ------------------------------------------------------------------------
     4. Accessible Tabs Controller (modern-web-guidance: tabs)
     - Selection follows focus & click
     - Moves focusgroupstart + updates aria-selected + hidden="until-found"
     - Supports beforematch so browser Find-in-Page opens hidden tab panels
     - Keyboard ArrowLeft / ArrowRight / Home / End fallback where focusgroup
       isn't natively supported
     ------------------------------------------------------------------------ */
  function initTabs() {
    var container = document.getElementById("market-tabs");
    if (!container) return;

    var tablist = container.querySelector('[role="tablist"]');
    var tabs = Array.prototype.slice.call(tablist.querySelectorAll('[role="tab"]'));
    var panels = tabs.map(function (tab) {
      return document.getElementById(tab.dataset.panel);
    });

    function selectTab(targetTab, shouldFocus) {
      tabs.forEach(function (tab, idx) {
        var isSelected = tab === targetTab;
        tab.setAttribute("aria-selected", String(isSelected));
        tab.toggleAttribute("focusgroupstart", isSelected);
        tab.tabIndex = isSelected ? 0 : -1;

        var panel = panels[idx];
        if (!panel) return;
        if (isSelected) {
          panel.removeAttribute("hidden");
          panel.tabIndex = 0;
        } else {
          panel.hidden = "until-found";
          panel.removeAttribute("tabindex");
        }
      });

      if (typeof targetTab.scrollIntoView === "function") {
        try {
          targetTab.scrollIntoView({
            block: "nearest",
            inline: "nearest",
            container: "nearest"
          });
        } catch (e) {
          targetTab.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
      }

      if (shouldFocus) {
        targetTab.focus();
      }
    }

    tabs.forEach(function (tab, index) {
      tab.tabIndex = tab.getAttribute("aria-selected") === "true" ? 0 : -1;

      tab.addEventListener("click", function () {
        selectTab(tab, false);
      });

      tab.addEventListener("keydown", function (e) {
        var nextIndex = null;
        if (e.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
        else if (e.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
        else if (e.key === "Home") nextIndex = 0;
        else if (e.key === "End") nextIndex = tabs.length - 1;

        if (nextIndex !== null) {
          e.preventDefault();
          selectTab(tabs[nextIndex], true);
        }
      });
    });

    // Find-in-page auto-reveal via beforematch
    panels.forEach(function (panel, idx) {
      if (!panel) return;
      panel.addEventListener("beforematch", function () {
        selectTab(tabs[idx], false);
      });
    });
  }

  /* ------------------------------------------------------------------------
     5. Renderers
     ------------------------------------------------------------------------ */
  function renderMastheadAndPopover(data) {
    var marketMeta = (data.market && data.market.meta) || {};
    var ytMeta = (data.youtube && data.youtube.check_metadata) || {};

    var asOfEl = document.getElementById("as-of-date");
    var updatedEl = document.getElementById("last-updated");
    var pulseDateEl = document.getElementById("pulse-date-tag");
    var popoverBody = document.getElementById("popover-body");

    var dateLabel =
      (marketMeta.as_of_date || ytMeta.reference_date || "—") +
      (marketMeta.as_of_weekday ? " " + marketMeta.as_of_weekday : "");

    if (asOfEl) asOfEl.textContent = "基準日：" + dateLabel;
    if (updatedEl) {
      updatedEl.textContent = "最後更新：" + formatIsoDisplay(marketMeta.generated_at || ytMeta.checked_at);
    }
    if (pulseDateEl) {
      pulseDateEl.textContent = dateLabel + " · " + (marketMeta.timezone || "UTC+8");
    }

    if (popoverBody) {
      var html = "";
      if (marketMeta.date_verification_note) {
        html += "<p><strong>行情時間基準：</strong>" + esc(marketMeta.date_verification_note) + "</p>";
      }
      if (ytMeta.date_verification_note) {
        html += "<p><strong>影音查核基準：</strong>" + esc(ytMeta.date_verification_note) + "</p>";
      }
      if (ytMeta.window_start && ytMeta.window_end) {
        html +=
          "<p><strong>24 小時影音查核區間：</strong><span class=\"num\">" +
          esc(formatIsoDisplay(ytMeta.window_start)) +
          "</span> ～ <span class=\"num\">" +
          esc(formatIsoDisplay(ytMeta.window_end)) +
          "</span></p>";
      }
      html +=
        "<p><strong>配色說明：</strong>預設採用台灣股市「紅漲綠跌」慣例，可隨時於右上角切換為國際「綠漲紅跌」，並搭配「淺色日報 / 深色看盤」雙主題模式。</p>";
      popoverBody.innerHTML = html;
    }
  }

  function renderTicker(market) {
    var el = document.getElementById("ticker-strip");
    if (!el || !market) return;

    var items = [];
    var twIndices = (market.taiwan_market && market.taiwan_market.indices) || [];
    var usIndices = (market.us_market && market.us_market.indices) || [];
    var macroList = market.macro_fx_commodities || [];

    var shortNameMap = {
      TAIEX: "台灣加權",
      OTC: "櫃買指數",
      DJI: "道瓊工業",
      SPX: "S&P 500",
      IXIC: "那斯達克",
      SOX: "費城半導體"
    };

    twIndices.concat(usIndices).forEach(function (idx) {
      var st = deltaState(idx.change_pct);
      items.push({
        name: shortNameMap[idx.symbol] || idx.name,
        session: shortDate(idx.data_date) + " " + (idx.session_status || ""),
        value: formatNumber(idx.close, 2),
        deltaText: st.arrow + " " + formatSigned(idx.change, 2) + " (" + formatPct(idx.change_pct) + ")",
        cls: st.cls
      });
    });

    var usdTwd = macroList.find(function (m) {
      return m.id === "usd_twd";
    });
    if (usdTwd) {
      var fxState = deltaState(usdTwd.change_pct);
      items.push({
        name: "美元/台幣",
        session: shortDate(usdTwd.data_date) + " " + (usdTwd.session_status || ""),
        value: usdTwd.display_value || formatNumber(usdTwd.value, 3),
        deltaText: (usdTwd.change_display || formatPct(usdTwd.change_pct)) +
          (typeof usdTwd.change_pct === "number" ? " (" + formatPct(usdTwd.change_pct) + ")" : ""),
        cls: fxState.cls
      });
    }

    el.innerHTML = items
      .map(function (item) {
        return (
          '<div class="ticker-item">' +
          '<div class="ticker-item__top">' +
          '<span class="ticker-item__name">' + esc(item.name) + "</span>" +
          '<span class="ticker-item__session">' + esc(item.session) + "</span>" +
          "</div>" +
          '<div class="ticker-item__val num">' + esc(item.value) + "</div>" +
          '<div class="ticker-item__delta num ' + item.cls + '">' + esc(item.deltaText) + "</div>" +
          "</div>"
        );
      })
      .join("");
  }

  function renderYouTube(yt) {
    var root = document.getElementById("youtube-root");
    var windowBadge = document.getElementById("youtube-window-badge");
    if (!root) return;

    if (!yt) {
      root.innerHTML = '<div class="empty-state"><p>尚未取得財經皓角頻道資料。</p></div>';
      return;
    }

    var meta = yt.check_metadata || {};
    var ch = yt.channel || {};
    if (windowBadge && meta.checked_at) {
      windowBadge.innerHTML =
        '<span class="meta-chip meta-chip--muted">頻道查核：' +
        esc(formatIsoDisplay(meta.checked_at)) +
        "</span>";
    }

    var html = "";

    if (yt.has_new_video_last_24h && yt.latest_video) {
      var v = yt.latest_video;
      html += '<article class="yt-feature">';

      // Header row
      html += '<div class="yt-header">';
      html += '<div class="yt-header__main">';
      html += '<div class="yt-badges">';
      html += '<span class="badge badge--live">● 過去 24 小時最新更新</span>';
      if (v.type) html += '<span class="badge badge--neutral">' + esc(v.type) + "</span>";
      if (ch.program) html += '<span class="badge badge--neutral">' + esc(ch.program) + "</span>";
      html += "</div>";
      html += '<h3 class="yt-title">' + esc(v.title) + "</h3>";
      html += '<div class="yt-meta">';
      if (v.published_display) html += "<span>發布時間：" + esc(v.published_display) + "</span>";
      if (v.duration) html += "<span>片長：" + esc(v.duration) + "</span>";
      if (v.views_approx) html += "<span>觀看：" + esc(v.views_approx) + "</span>";
      html += "</div>";
      html += "</div>";

      // Action links
      html += '<div class="yt-actions" style="display:flex;flex-wrap:wrap;gap:0.5rem;">';
      html +=
        '<a class="btn-primary" href="' +
        esc(safeUrl(v.youtube_url || ch.streams_url)) +
        '" target="_blank" rel="noopener noreferrer">前往頻道直播頁觀看 ↗</a>';
      if (v.youtube_search_url) {
        html +=
          '<a class="btn-secondary" href="' +
          esc(safeUrl(v.youtube_search_url)) +
          '" target="_blank" rel="noopener noreferrer">搜尋本集原片 ↗</a>';
      }
      if (v.podcast_url) {
        html +=
          '<a class="btn-secondary" href="' +
          esc(safeUrl(v.podcast_url)) +
          '" target="_blank" rel="noopener noreferrer">Apple Podcasts ↗</a>';
      }
      html += "</div>";
      html += "</div>"; // end yt-header

      // Core Thesis
      if (v.core_thesis) {
        html += '<div class="yt-thesis">';
        html += '<span class="yt-thesis__label">CORE THESIS · 本集核心主軸</span>';
        html += '<p class="yt-thesis__text">' + esc(v.core_thesis) + "</p>";
        html += "</div>";
      }

      // Structured Analysis Points
      if (Array.isArray(v.analysis_points) && v.analysis_points.length > 0) {
        html += '<div class="analysis-grid">';
        v.analysis_points.forEach(function (pt, idx) {
          var numLabel = String(pt.id || idx + 1).padStart(2, "0");
          html += '<article class="analysis-card">';
          html += '<div class="analysis-card__head">';
          html += '<span class="analysis-card__num">' + esc(numLabel) + "</span>";
          html += "<div>";
          html += '<h4 class="analysis-card__title">' + esc(pt.title) + "</h4>";
          html += '<div style="display:flex;flex-wrap:wrap;gap:0.35rem;align-items:center;margin-block-start:0.3rem;">';
          if (pt.category) {
            html += '<span class="analysis-card__tag">' + esc(pt.category) + "</span>";
          }
          if (pt.sentiment) {
            html += sentimentBadgeHtml(pt.sentiment);
          }
          html += "</div>";
          html += "</div>";
          html += "</div>";

          html += '<div class="analysis-card__body">';
          html += "<p>" + esc(pt.summary) + "</p>";
          if (Array.isArray(pt.key_metrics) && pt.key_metrics.length > 0) {
            html += '<ul style="margin-block-start:0.55rem;font-size:0.83rem;color:var(--ink-muted);display:grid;gap:0.2rem;">';
            pt.key_metrics.forEach(function (m) {
              html += "<li>" + esc(m) + "</li>";
            });
            html += "</ul>";
          }
          html += "</div>";
          html += "</article>";
        });
        html += "</div>";
      }

      // Key Data / Perspectives + Investment Watchpoints
      var hasPerspectives = Array.isArray(v.key_data_and_perspectives) && v.key_data_and_perspectives.length > 0;
      var hasWatchpoints = Array.isArray(v.investment_watchpoints) && v.investment_watchpoints.length > 0;

      if (hasPerspectives || hasWatchpoints) {
        html += '<div class="yt-insights-grid">';
        if (hasPerspectives) {
          html += '<div class="insight-box">';
          html += '<h4 class="insight-box__title">◆ 關鍵數據與焦點觀點</h4>';
          html += '<ul class="insight-list">';
          v.key_data_and_perspectives.forEach(function (item) {
            html +=
              "<li><strong>" +
              esc(item.label) +
              "：</strong><span class=\"num\" style=\"font-weight:600;color:var(--ink);\">" +
              esc(item.value) +
              "</span> — " +
              esc(item.context) +
              "</li>";
          });
          html += "</ul>";
          html += "</div>";
        }
        if (hasWatchpoints) {
          html += '<div class="insight-box">';
          html += '<h4 class="insight-box__title">◆ 投資觀察重點</h4>';
          html += '<ol class="insight-list">';
          v.investment_watchpoints.forEach(function (wp) {
            html += "<li>" + esc(wp) + "</li>";
          });
          html += "</ol>";
          html += "</div>";
        }
        html += "</div>";
      }

      // Honest Source Scope & URL Note
      if (v.source_transparency || v.url_note) {
        var st = v.source_transparency || {};
        html += '<div class="yt-scope-note">';
        if (st.scope_label) {
          html += "<div><strong>資料來源範圍標註：</strong>" + esc(st.scope_label) + "</div>";
        }
        if (st.explanation) {
          html += "<div>" + esc(st.explanation) + "</div>";
        }
        if (v.url_note) {
          html += "<div><strong>連結說明：</strong>" + esc(v.url_note) + "</div>";
        }
        html += "</div>";
      }

      html += "</article>";
    } else {
      // Case B: No new video in past 24h
      html += '<article class="yt-feature yt-feature--quiet">';
      html += '<div class="yt-header">';
      html += "<div>";
      html += '<div class="yt-badges">';
      html += '<span class="badge badge--status-none">過去 24 小時內無新影片更新</span>';
      if (ch.handle) html += '<span class="badge badge--neutral">' + esc(ch.handle) + "</span>";
      html += "</div>";
      html += '<h3 class="yt-title">游庭皓的財經皓角今日暫無新節目上架</h3>';
      html += '<p style="margin-block-start:0.5rem;color:var(--ink-secondary);">' + esc(yt.status_summary || "過去 24 小時內未偵測到新的直播或影片更新，請參考下方最近一期節目回顧。") + "</p>";
      html += "</div>";
      html +=
        '<a class="btn-secondary" href="' +
        esc(safeUrl(ch.streams_url || ch.channel_url)) +
        '" target="_blank" rel="noopener noreferrer">前往頻道查看最新動態 ↗</a>';
      html += "</div>";
      html += "</article>";
    }

    // Recent Episodes Reference inside Native Collapsible Disclosure (accordion guide)
    var recent = yt.recent_episodes_reference || [];
    if (recent.length > 0) {
      var summaryTitle = yt.has_new_video_last_24h
        ? "近期前導節目回顧（非過去 24 小時更新，共 " + recent.length + " 集）"
        : "最近一期已發布影片回顧（非過去 24 小時更新）";
      var openAttr = yt.has_new_video_last_24h ? "" : " open";

      html += '<details class="disclosure-box"' + openAttr + ">";
      html += "<summary>" + esc(summaryTitle) + "</summary>";
      html += '<div class="disclosure-box__body">';
      recent.forEach(function (ep) {
        html += '<article style="display:grid;gap:0.35rem;padding-block-end:0.85rem;border-block-end:1px solid var(--border);">';
        html += '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:0.45rem;">';
        html += '<span class="badge badge--archive">非當日更新 · ' + esc(ep.date) + (ep.weekday ? " " + esc(ep.weekday) : "") + "</span>";
        if (ep.type) html += '<span class="badge badge--neutral">' + esc(ep.type) + "</span>";
        if (ep.views_approx) html += '<span style="font-size:0.8rem;color:var(--ink-muted);">' + esc(ep.views_approx) + "</span>";
        html += "</div>";
        html += '<div style="font-weight:700;color:var(--ink);">' + esc(ep.title) + "</div>";
        if (ep.brief_recap) {
          html += '<p style="font-size:0.88rem;color:var(--ink-secondary);">' + esc(ep.brief_recap) + "</p>";
        }
        if (ep.youtube_url) {
          html +=
            '<div><a href="' +
            esc(safeUrl(ep.youtube_url)) +
            '" target="_blank" rel="noopener noreferrer" style="font-size:0.84rem;font-weight:600;">於頻道直播頁查看 ↗</a></div>';
        }
        html += "</article>";
      });
      html += "</div>";
      html += "</details>";
    }

    root.innerHTML = html;
  }

  function renderTaiwanTab(tw) {
    var body = document.getElementById("panel-tw-body");
    var badge = document.getElementById("tab-badge-tw");
    if (!body || !tw) return;

    if (badge) badge.textContent = shortDate(tw.data_date) + " " + (tw.session_status || "");

    var html = "";

    // 1. TW Indices KPI cards
    if (Array.isArray(tw.indices) && tw.indices.length > 0) {
      html += '<div class="kpi-grid">';
      tw.indices.forEach(function (idx) {
        var st = deltaState(idx.change_pct);
        html += '<article class="kpi-card">';
        html += '<div class="kpi-card__head">';
        html += '<span class="kpi-card__name">' + esc(idx.name) + "</span>";
        html += '<span class="kpi-card__symbol">' + esc(idx.symbol) + " · " + esc(shortDate(idx.data_date)) + " " + esc(idx.session_status) + "</span>";
        html += "</div>";
        html += '<div class="kpi-card__value-row">';
        html += '<span class="kpi-card__value num">' + esc(formatNumber(idx.close, 2)) + "</span>";
        html +=
          '<span class="delta-pill num ' + st.cls + '">' +
          st.arrow + " " + esc(formatSigned(idx.change, 2)) + " (" + esc(formatPct(idx.change_pct)) + ")" +
          "</span>";
        html += "</div>";
        html += '<div class="kpi-card__sub">';
        if (idx.turnover_display) {
          html += "<span>成交值：<strong class=\"num\">" + esc(idx.turnover_display) + "</strong></span>";
        }
        if (typeof idx.intraday_high === "number") {
          html += "<span>盤中最高：<strong class=\"num\">" + esc(formatNumber(idx.intraday_high, 2)) + "</strong></span>";
        }
        html += "</div>";
        if (idx.note) {
          html += '<p class="kpi-card__note">' + esc(idx.note) + "</p>";
        }
        html += "</article>";
      });
      html += "</div>";
    }

    // 2. Institutional Investors (三大法人)
    if (tw.institutional_investors) {
      var inst = tw.institutional_investors;
      var entries = [
        { label: "外資及陸資", val: inst.foreign, total: false },
        { label: "投信", val: inst.investment_trust, total: false },
        { label: "自營商", val: inst.dealers, total: false },
        { label: "三大法人合計", val: inst.total, total: true }
      ];
      html += '<section class="inst-card" aria-label="三大法人買賣超">';
      html += '<div class="inst-card__header">';
      html += '<h4 class="inst-card__title">三大法人買賣超籌碼</h4>';
      html += '<span class="inst-card__meta">' + esc(inst.market || "") + " · 單位：" + esc(inst.unit || "億元") + " · " + esc(inst.data_date || "") + "</span>";
      html += "</div>";
      html += '<div class="inst-grid">';
      entries.forEach(function (item) {
        var st = deltaState(item.val);
        html += '<div class="inst-stat' + (item.total ? " inst-stat--total" : "") + '">';
        html += '<span class="inst-stat__label">' + esc(item.label) + "</span>";
        html += '<span class="inst-stat__value num ' + st.cls + '">' + st.arrow + " " + esc(formatSigned(item.val, 2)) + " 億</span>";
        html += "</div>";
      });
      html += "</div>";
      if (inst.note) {
        html += '<p class="inst-card__note">' + esc(inst.note) + "</p>";
      }
      html += "</section>";
    }

    // 3. Key Stocks Responsive Table
    if (Array.isArray(tw.key_stocks) && tw.key_stocks.length > 0) {
      html += '<div class="table-card">';
      html += '<div class="table-wrapper" tabindex="0" role="region" aria-labelledby="tw-stocks-caption">';
      html += '<table class="data-table" style="--label-2:\'收盤價\';--label-3:\'漲跌\';--label-4:\'漲跌幅\';--label-5:\'盤面備註\';">';
      html += '<caption id="tw-stocks-caption">台股權值股與焦點指標股（' + esc(tw.data_date) + " " + esc(tw.session_status) + "）</caption>";
      html += "<thead><tr>";
      html += '<th scope="col">代號 / 個股</th>';
      html += '<th scope="col" class="col-num">收盤價 (TWD)</th>';
      html += '<th scope="col" class="col-num">漲跌點</th>';
      html += '<th scope="col" class="col-num">漲跌幅</th>';
      html += '<th scope="col">盤面焦點備註</th>';
      html += "</tr></thead><tbody>";

      tw.key_stocks.forEach(function (s) {
        var isLimitUpNote = s.change_pct === null && s.note && s.note.indexOf("漲停") !== -1;
        var st = isLimitUpNote ? { cls: "is-up", arrow: "▲" } : deltaState(s.change_pct);
        var changeCell = s.change === null ? "—" : esc(formatSigned(s.change, s.change % 1 === 0 ? 0 : 2));
        var pctCell =
          s.change_pct === null
            ? isLimitUpNote
              ? '<span class="delta-pill is-up">▲ 漲停（未揭露）</span>'
              : '<span class="delta-pill is-flat">— 未揭露</span>'
            : '<span class="delta-pill num ' + st.cls + '">' + st.arrow + " " + esc(formatPct(s.change_pct)) + "</span>";

        html += "<tr>";
        html += '<th scope="row"><span class="stock-ticker">' + esc(s.ticker) + "</span>" + esc(s.name) + "</th>";
        html += '<td class="col-num num">' + esc(formatPrice(s.close, s.currency)) + "</td>";
        html += '<td class="col-num num ' + st.cls + '">' + changeCell + "</td>";
        html += '<td class="col-num">' + pctCell + "</td>";
        html += '<td class="col-note">' + esc(s.note || "—") + "</td>";
        html += "</tr>";
      });

      html += "</tbody></table></div></div>";
    }

    // 4. Strong & Weak Sectors
    if (tw.sectors) {
      html += '<div class="sectors-grid">';
      if (Array.isArray(tw.sectors.strong) && tw.sectors.strong.length > 0) {
        html += '<section class="sector-panel" aria-label="強勢主流族群">';
        html += '<h4 class="sector-panel__title"><span class="is-up" aria-hidden="true">▲</span> 盤面強勢族群亮點</h4>';
        html += '<ul class="sector-list">';
        tw.sectors.strong.forEach(function (sec) {
          html += '<li class="sector-item">';
          html += '<span class="sector-item__name">' + esc(sec.name) + "</span>";
          html += '<span class="sector-item__desc">' + esc(sec.summary) + "</span>";
          html += "</li>";
        });
        html += "</ul></section>";
      }
      if (Array.isArray(tw.sectors.weak) && tw.sectors.weak.length > 0) {
        html += '<section class="sector-panel" aria-label="弱勢整理族群">';
        html += '<h4 class="sector-panel__title"><span class="is-down" aria-hidden="true">▼</span> 相對弱勢與調節族群</h4>';
        html += '<ul class="sector-list">';
        tw.sectors.weak.forEach(function (sec) {
          html += '<li class="sector-item">';
          html += '<span class="sector-item__name">' + esc(sec.name) + "</span>";
          html += '<span class="sector-item__desc">' + esc(sec.summary) + "</span>";
          html += "</li>";
        });
        html += "</ul></section>";
      }
      html += "</div>";
    }

    body.innerHTML = html;
  }

  function renderUsTab(us) {
    var body = document.getElementById("panel-us-body");
    var badge = document.getElementById("tab-badge-us");
    if (!body || !us) return;

    if (badge) badge.textContent = shortDate(us.data_date) + " " + (us.session_status || "");

    var html = "";

    if (us.note) {
      html +=
        '<div class="context-note"><strong>美股盤勢脈絡（' +
        esc(us.data_date) +
        " " +
        esc(us.session_status) +
        "）：</strong><span>" +
        esc(us.note) +
        "</span></div>";
    }

    if (Array.isArray(us.indices) && us.indices.length > 0) {
      html += '<div class="kpi-grid">';
      us.indices.forEach(function (idx) {
        var st = deltaState(idx.change_pct);
        html += '<article class="kpi-card">';
        html += '<div class="kpi-card__head">';
        html += '<span class="kpi-card__name">' + esc(idx.name) + "</span>";
        html += '<span class="kpi-card__symbol">' + esc(idx.symbol) + " · " + esc(shortDate(idx.data_date)) + "</span>";
        html += "</div>";
        html += '<div class="kpi-card__value-row">';
        html += '<span class="kpi-card__value num">' + esc(formatNumber(idx.close, 2)) + "</span>";
        html +=
          '<span class="delta-pill num ' + st.cls + '">' +
          st.arrow + " " + esc(formatSigned(idx.change, 2)) + " (" + esc(formatPct(idx.change_pct)) + ")" +
          "</span>";
        html += "</div>";
        html += "</article>";
      });
      html += "</div>";
    }

    if (Array.isArray(us.key_stocks) && us.key_stocks.length > 0) {
      html += '<div class="table-card">';
      html += '<div class="table-wrapper" tabindex="0" role="region" aria-labelledby="us-stocks-caption">';
      html += '<table class="data-table" style="--label-2:\'收盤價\';--label-3:\'漲跌額\';--label-4:\'漲跌幅\';--label-5:\'市場焦點\';">';
      html += '<caption id="us-stocks-caption">美股焦點科技股與台積電 ADR（' + esc(us.data_date) + " " + esc(us.session_status) + "）</caption>";
      html += "<thead><tr>";
      html += '<th scope="col">代號 / 個股</th>';
      html += '<th scope="col" class="col-num">收盤價 (USD)</th>';
      html += '<th scope="col" class="col-num">漲跌額</th>';
      html += '<th scope="col" class="col-num">漲跌幅</th>';
      html += '<th scope="col">焦點催化與備註</th>';
      html += "</tr></thead><tbody>";

      us.key_stocks.forEach(function (s) {
        var st = deltaState(s.change_pct);
        var changeCell = s.change === null ? "—" : esc(formatSigned(s.change, 2));
        var pctCell =
          s.change_pct === null
            ? '<span class="delta-pill is-flat">—</span>'
            : '<span class="delta-pill num ' + st.cls + '">' + st.arrow + " " + esc(formatPct(s.change_pct)) + "</span>";

        html += "<tr>";
        html += '<th scope="row"><span class="stock-ticker">' + esc(s.ticker) + "</span>" + esc(s.name) + "</th>";
        html += '<td class="col-num num">' + esc(formatPrice(s.close, s.currency || "USD")) + "</td>";
        html += '<td class="col-num num ' + st.cls + '">' + changeCell + "</td>";
        html += '<td class="col-num">' + pctCell + "</td>";
        html += '<td class="col-note">' + esc(s.note || "—") + "</td>";
        html += "</tr>";
      });

      html += "</tbody></table></div></div>";
    }

    body.innerHTML = html;
  }

  function renderMacroTab(macroList) {
    var body = document.getElementById("panel-macro-body");
    var badge = document.getElementById("tab-badge-macro");
    if (!body || !Array.isArray(macroList)) return;

    if (badge) badge.textContent = macroList.length + " 項指標";

    var html = "";

    // Highlight top 3 macro barometers (FX, DXY, US10Y) as KPI cards
    var featuredIds = ["usd_twd", "dxy", "us10y"];
    var featured = macroList.filter(function (m) {
      return featuredIds.indexOf(m.id) !== -1;
    });

    if (featured.length > 0) {
      html += '<div class="kpi-grid">';
      featured.forEach(function (m) {
        var st = deltaState(m.change_pct);
        var pillText = m.change_display || (m.change_pct !== null ? formatPct(m.change_pct) : "—");
        html += '<article class="kpi-card">';
        html += '<div class="kpi-card__head">';
        html += '<span class="kpi-card__name">' + esc(m.name) + "</span>";
        html += '<span class="kpi-card__symbol">' + esc(shortDate(m.data_date)) + " " + esc(m.session_status) + "</span>";
        html += "</div>";
        html += '<div class="kpi-card__value-row">';
        html += '<span class="kpi-card__value num">' + esc(m.display_value || formatNumber(m.value, 2)) + "</span>";
        html += '<span class="delta-pill num ' + st.cls + '">' + (m.change_pct !== null ? st.arrow + " " : "") + esc(pillText) + "</span>";
        html += "</div>";
        if (m.note) {
          html += '<p class="kpi-card__note">' + esc(m.note) + "</p>";
        }
        html += "</article>";
      });
      html += "</div>";
    }

    // Complete 7-indicator responsive table
    html += '<div class="table-card">';
    html += '<div class="table-wrapper" tabindex="0" role="region" aria-labelledby="macro-table-caption">';
    html += '<table class="data-table" style="--label-2:\'最新報價\';--label-3:\'變動表現\';--label-4:\'基準時間\';--label-5:\'市場解讀\';">';
    html += '<caption id="macro-table-caption">全球匯市、美債殖利率、原物料與加密資產報價總覽</caption>';
    html += "<thead><tr>";
    html += '<th scope="col">指標名稱</th>';
    html += '<th scope="col" class="col-num">最新報價</th>';
    html += '<th scope="col" class="col-num">變動表現</th>';
    html += '<th scope="col" class="col-num">資料日期 / 盤別</th>';
    html += '<th scope="col">市場解讀與背景</th>';
    html += "</tr></thead><tbody>";

    macroList.forEach(function (m) {
      var st = deltaState(m.change_pct);
      var deltaLabel = m.change_display || (m.change_pct !== null ? formatPct(m.change_pct) : "—");
      var pill =
        '<span class="delta-pill num ' + st.cls + '">' +
        (m.change_pct !== null ? st.arrow + " " : "") +
        esc(deltaLabel) +
        "</span>";

      html += "<tr>";
      html += '<th scope="row">' + esc(m.name) + "</th>";
      html += '<td class="col-num num">' + esc(m.display_value || formatNumber(m.value, 2)) + "</td>";
      html += '<td class="col-num">' + pill + "</td>";
      html += '<td class="col-num num" style="color:var(--ink-muted);font-size:0.82rem;">' + esc(m.data_date) + " " + esc(m.session_status) + "</td>";
      html += '<td class="col-note">' + esc(m.note || "—") + "</td>";
      html += "</tr>";
    });

    html += "</tbody></table></div></div>";

    body.innerHTML = html;
  }

  /* ------------------------------------------------------------------------
     6. News Feed Filtering & Live Search
     ------------------------------------------------------------------------ */
  function initNewsFeed(newsList) {
    var grid = document.getElementById("news-grid");
    var emptyEl = document.getElementById("news-empty");
    var countEl = document.getElementById("news-count");
    var catGroup = document.getElementById("news-category-filters");
    var sentGroup = document.getElementById("news-sentiment-filters");
    var searchInput = document.getElementById("news-search-input");
    var clearBtn = document.getElementById("news-search-clear");
    var resetBtn = document.getElementById("btn-reset-news");

    if (!grid || !Array.isArray(newsList)) return;

    var state = {
      category: "全部",
      sentiment: "全部",
      query: ""
    };

    // Build dynamic category pills preserving sensible order
    var preferredOrder = ["台股", "美股", "總經", "科技AI", "產業"];
    var presentCats = [];
    preferredOrder.forEach(function (c) {
      if (newsList.some(function (n) { return n.category === c; })) {
        presentCats.push(c);
      }
    });
    newsList.forEach(function (n) {
      if (n.category && presentCats.indexOf(n.category) === -1) {
        presentCats.push(n.category);
      }
    });

    var allCats = ["全部"].concat(presentCats);
    catGroup.innerHTML = allCats
      .map(function (cat) {
        var count =
          cat === "全部"
            ? newsList.length
            : newsList.filter(function (n) { return n.category === cat; }).length;
        return (
          '<button type="button" class="filter-pill" data-category="' +
          esc(cat) +
          '" aria-pressed="' +
          (cat === "全部" ? "true" : "false") +
          '">' +
          esc(cat) +
          ' <span class="num" style="opacity:0.78;font-size:0.76rem;">(' +
          count +
          ")</span></button>"
        );
      })
      .join("");

    function renderList() {
      var q = state.query.trim().toLowerCase();
      var filtered = newsList.filter(function (item) {
        if (state.category !== "全部" && item.category !== state.category) return false;
        if (state.sentiment !== "全部" && item.sentiment !== state.sentiment) return false;
        if (q) {
          var haystack = (
            (item.title || "") + " " +
            (item.summary || "") + " " +
            (item.source || "") + " " +
            (item.category || "")
          ).toLowerCase();
          if (haystack.indexOf(q) === -1) return false;
        }
        return true;
      });

      if (countEl) {
        countEl.textContent = "顯示 " + filtered.length + " / " + newsList.length + " 則新聞";
      }

      if (filtered.length === 0) {
        grid.innerHTML = "";
        emptyEl.hidden = false;
        return;
      }

      emptyEl.hidden = true;
      grid.innerHTML = filtered
        .map(function (item) {
          var href = safeUrl(item.url);
          return (
            '<article class="news-card">' +
            '<div class="news-card__badges">' +
            '<span class="cat-tag">' + esc(item.category || "財經") + "</span>" +
            sentimentBadgeHtml(item.sentiment) +
            "</div>" +
            '<h3 class="news-card__title">' +
            '<a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + esc(item.title) + "</a>" +
            "</h3>" +
            '<p class="news-card__summary">' + esc(item.summary) + "</p>" +
            '<div class="news-card__footer">' +
            '<div class="news-card__source">' +
            "<span>" + esc(item.source || "公開財經媒體") + "</span>" +
            (item.published_at ? '<span class="num">· ' + esc(item.published_at) + "</span>" : "") +
            "</div>" +
            '<a class="news-card__link" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">閱讀原文 ↗</a>' +
            "</div>" +
            "</article>"
          );
        })
        .join("");
    }

    catGroup.addEventListener("click", function (e) {
      var btn = e.target.closest("button[data-category]");
      if (!btn) return;
      state.category = btn.dataset.category;
      catGroup.querySelectorAll("button[data-category]").forEach(function (b) {
        b.setAttribute("aria-pressed", String(b === btn));
      });
      renderList();
    });

    if (sentGroup) {
      sentGroup.addEventListener("click", function (e) {
        var btn = e.target.closest("button[data-sentiment]");
        if (!btn) return;
        state.sentiment = btn.dataset.sentiment;
        sentGroup.querySelectorAll("button[data-sentiment]").forEach(function (b) {
          b.setAttribute("aria-pressed", String(b === btn));
        });
        renderList();
      });
    }

    if (searchInput) {
      searchInput.addEventListener("input", function () {
        state.query = searchInput.value;
        if (clearBtn) clearBtn.hidden = !state.query;
        renderList();
      });
    }

    if (clearBtn) {
      clearBtn.addEventListener("click", function () {
        state.query = "";
        searchInput.value = "";
        clearBtn.hidden = true;
        searchInput.focus();
        renderList();
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener("click", function () {
        state.category = "全部";
        state.sentiment = "全部";
        state.query = "";
        if (searchInput) searchInput.value = "";
        if (clearBtn) clearBtn.hidden = true;
        catGroup.querySelectorAll("button[data-category]").forEach(function (b) {
          b.setAttribute("aria-pressed", String(b.dataset.category === "全部"));
        });
        if (sentGroup) {
          sentGroup.querySelectorAll("button[data-sentiment]").forEach(function (b) {
            b.setAttribute("aria-pressed", String(b.dataset.sentiment === "全部"));
          });
        }
        renderList();
      });
    }

    renderList();
  }

  function renderFooter(data) {
    var market = data.market || {};
    var yt = data.youtube || {};
    var meta = market.meta || {};
    var ytMeta = yt.check_metadata || {};

    var discEl = document.getElementById("footer-disclaimer-text");
    if (discEl && meta.disclaimer) {
      discEl.textContent =
        meta.disclaimer +
        " 投資涉及風險，本頁影音摘要、新聞整理與數據皆供研究學習參考，請以各官方交易所與原始公告為準。";
    }

    var listEl = document.getElementById("footer-provenance-list");
    if (listEl) {
      var rows = [
        ["查詢基準日", (meta.as_of_date || "—") + (meta.as_of_weekday ? " (" + meta.as_of_weekday + ")" : "")],
        [
          "台股行情基準",
          market.taiwan_market
            ? market.taiwan_market.data_date + " " + market.taiwan_market.session_status
            : "—"
        ],
        [
          "美股行情基準",
          market.us_market
            ? market.us_market.data_date + " " + market.us_market.session_status
            : "—"
        ],
        [
          "影音查核時間",
          ytMeta.checked_at ? formatIsoDisplay(ytMeta.checked_at) : "—"
        ],
        [
          "主要資料來源",
          "YouTube《游庭皓的財經皓角》、Apple Podcasts、聯合新聞網／經濟日報、鉅亨網、三立新聞網及公開交易所行情"
        ]
      ];
      listEl.innerHTML = rows
        .map(function (r) {
          return "<dt>" + esc(r[0]) + "</dt><dd>" + esc(r[1]) + "</dd>";
        })
        .join("");
    }

    var genEl = document.getElementById("footer-generated-at");
    if (genEl) {
      genEl.textContent = "資料整合時間：" + formatIsoDisplay(data.built_at || meta.generated_at);
    }
  }

  /* ------------------------------------------------------------------------
     7. Bootstrap
     ------------------------------------------------------------------------ */
  function init() {
    initThemeToggle();
    initColorConventionToggle();
    initStickyBarFallback();
    initTabs();

    var data = window.FINANCE_DAILY_DATA;
    if (!data || !data.market) {
      var err = document.getElementById("data-error-banner");
      if (err) err.hidden = false;
      return;
    }

    renderMastheadAndPopover(data);
    renderTicker(data.market);
    renderYouTube(data.youtube);

    var pulseEl = document.getElementById("market-pulse-text");
    if (pulseEl) {
      pulseEl.textContent = data.market.market_pulse_summary || "";
    }

    renderTaiwanTab(data.market.taiwan_market);
    renderUsTab(data.market.us_market);
    renderMacroTab(data.market.macro_fx_commodities);
    initNewsFeed(data.market.news || []);
    renderFooter(data);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
