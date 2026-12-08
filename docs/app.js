(function () {
  "use strict";

  const DATA = window.STUDY_NOTES_DATA;
  const mainEl = document.getElementById("main-content");
  const sidebarEl = document.getElementById("sidebar");
  const sidebarNavEl = document.getElementById("sidebar-nav");
  const sidebarBackdropEl = document.getElementById("sidebar-backdrop");
  const menuToggleBtn = document.getElementById("menu-toggle");
  const sidebarCloseBtn = document.getElementById("sidebar-close");
  const searchInput = document.getElementById("search-input");
  const searchClearBtn = document.getElementById("search-clear");
  const searchKbd = document.getElementById("search-kbd");
  const priorityToggleBtn = document.getElementById("priority-toggle");
  const recallToggleBtn = document.getElementById("recall-toggle");
  const scrollTopBtn = document.getElementById("scroll-top-btn");

  // Modal elements
  const modalEl = document.getElementById("diagram-modal");
  const modalBackdropEl = document.getElementById("diagram-modal-backdrop");
  const modalCloseBtn = document.getElementById("diagram-modal-close");
  const modalTitleEl = document.getElementById("diagram-modal-title");
  const modalStageEl = document.getElementById("diagram-modal-stage");
  const modalInnerEl = document.getElementById("diagram-modal-inner");
  const modalCaptionEl = document.getElementById("diagram-modal-caption");
  const zoomOutBtn = document.getElementById("zoom-out-btn");
  const zoomInBtn = document.getElementById("zoom-in-btn");
  const zoomResetBtn = document.getElementById("zoom-reset-btn");
  const zoomReadoutEl = document.getElementById("zoom-readout");

  // Table of contents elements
  const tocToggleBtn = document.getElementById("toc-toggle");
  const tocModalEl = document.getElementById("toc-modal");
  const tocBackdropEl = document.getElementById("toc-modal-backdrop");
  const tocCloseBtn = document.getElementById("toc-modal-close");
  const tocTitleEl = document.getElementById("toc-modal-title");
  const tocListEl = document.getElementById("toc-list");

  if (!DATA || !Array.isArray(DATA.sections)) {
    mainEl.innerHTML =
      '<div class="empty-state"><h2>Data file unavailable</h2><p>Confirm that data.js sits beside index.html and reload the page.</p></div>';
    return;
  }

  const sectionById = new Map();
  const sectionIndexById = new Map();
  DATA.sections.forEach(function (sec, idx) {
    sectionById.set(sec.id, sec);
    sectionIndexById.set(sec.id, idx);
  });

  const KIND_LABELS = {
    example: "Example",
    concept: "Concept",
    math: "Math",
    warning: "Trap",
    takeaway: "Takeaway",
  };

  const SUB_KIND_LABELS = {
    example: "Example",
    comparison: "Compare",
    math: "Math",
    detail: "",
  };

  // Safe localStorage helpers for file:// resilience
  function readPref(key, fallback) {
    try {
      const val = window.localStorage.getItem(key);
      if (val === null) return fallback;
      return val === "1";
    } catch (_err) {
      return fallback;
    }
  }

  function writePref(key, boolVal) {
    try {
      window.localStorage.setItem(key, boolVal ? "1" : "0");
    } catch (_err) {
      // Ignore storage errors under restricted file:// contexts
    }
  }

  const state = {
    route: "overview",
    query: "",
    highPriorityOnly: readPref("sn_hp_only", false),
    recallMode: readPref("sn_recall_mode", false),
    revealedRows: new Set(),
    expandedSubNotes: new Set(),
    pendingScrollRowId: null,
    mermaidReady: false,
    renderSeq: 0,
    activeDiagramSvg: "",
    activeDiagramTitle: "",
    activeDiagramCaption: "",
    modalZoom: 1,
    modalBaseWidth: 0,
  };

  // Initialize Mermaid v11 with dark charcoal/slate/amber theme
  function initMermaid() {
    if (state.mermaidReady || typeof window.mermaid === "undefined") return;
    try {
      window.mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: "base",
        fontFamily: "Inter, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif",
        flowchart: {
          htmlLabels: false,
          curve: "basis",
          padding: 14,
          nodeSpacing: 36,
          rankSpacing: 44,
          useMaxWidth: true,
        },
        themeVariables: {
          darkMode: true,
          background: "#14171d",
          primaryColor: "#1f242e",
          primaryTextColor: "#e6eaf0",
          primaryBorderColor: "#4b5568",
          secondaryColor: "#26221b",
          secondaryTextColor: "#f0d3a0",
          secondaryBorderColor: "#d4a359",
          tertiaryColor: "#1a222c",
          tertiaryTextColor: "#c8dcf0",
          tertiaryBorderColor: "#7aa2c7",
          lineColor: "#7c879b",
          textColor: "#e6eaf0",
          mainBkg: "#1f242e",
          nodeBorder: "#4f5b70",
          clusterBkg: "#171a20",
          clusterBorder: "#343c4a",
          edgeLabelBackground: "#171a20",
          fontSize: "13px",
        },
      });
      state.mermaidReady = true;
    } catch (_err) {
      state.mermaidReady = false;
    }
  }

  // Escaping helpers
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function formatNumber(n) {
    return Number(n).toLocaleString("en-US");
  }

  // Deterministic inline tokenizer splitting plain text, `code`, and $math$
  function tokenizeInline(text) {
    const tokens = [];
    const src = String(text || "");
    const len = src.length;
    let i = 0;
    let buf = "";

    function flush() {
      if (buf) {
        tokens.push({ type: "plain", value: buf });
        buf = "";
      }
    }

    while (i < len) {
      const ch = src[i];
      if (ch === "`") {
        const end = src.indexOf("`", i + 1);
        if (end !== -1) {
          flush();
          tokens.push({ type: "code", value: src.slice(i + 1, end) });
          i = end + 1;
          continue;
        }
      } else if (ch === "$" && (i === 0 || src[i - 1] !== "\\")) {
        let end = i + 1;
        while (end < len) {
          if (src[end] === "$" && src[end - 1] !== "\\") {
            break;
          }
          end += 1;
        }
        if (end < len) {
          flush();
          tokens.push({ type: "math", value: src.slice(i + 1, end) });
          i = end + 1;
          continue;
        }
      }
      buf += ch;
      i += 1;
    }

    flush();
    return tokens;
  }

  function buildWordBoundaryPattern(term) {
    const startsWord = /^\w/.test(term);
    const endsWord = /\w$/.test(term);
    return (startsWord ? "\\b" : "") + escapeRegex(term) + (endsWord ? "\\b" : "");
  }

  // Single-pass longest-first highlight applied strictly inside plain-text segments
  function renderPlainWithHighlights(segment, terms) {
    if (!terms || !terms.length) {
      return escapeHtml(segment);
    }
    const valid = terms
      .filter(function (t) {
        return typeof t === "string" && t.length > 0;
      })
      .sort(function (a, b) {
        return b.length - a.length;
      });
    if (!valid.length) {
      return escapeHtml(segment);
    }

    const pattern = valid.map(buildWordBoundaryPattern).join("|");
    const regex = new RegExp(pattern, "g");
    let out = "";
    let lastIndex = 0;
    let match;

    while ((match = regex.exec(segment)) !== null) {
      if (match.index > lastIndex) {
        out += escapeHtml(segment.slice(lastIndex, match.index));
      }
      out += '<mark class="hl-term">' + escapeHtml(match[0]) + "</mark>";
      lastIndex = regex.lastIndex;
      if (match[0].length === 0) {
        regex.lastIndex += 1;
      }
    }

    if (lastIndex < segment.length) {
      out += escapeHtml(segment.slice(lastIndex));
    }
    return out;
  }

  function renderInlineMath(tex) {
    if (window.katex && typeof window.katex.renderToString === "function") {
      try {
        return window.katex.renderToString(tex, {
          displayMode: false,
          throwOnError: false,
          strict: false,
        });
      } catch (_err) {
        return '<span class="math-fallback">' + escapeHtml(tex) + "</span>";
      }
    }
    return '<span class="math-fallback">' + escapeHtml(tex) + "</span>";
  }

  function renderRichText(text, highlightTerms) {
    const tokens = tokenizeInline(text);
    return tokens
      .map(function (tok) {
        if (tok.type === "code") {
          return '<code class="inline-code">' + escapeHtml(tok.value) + "</code>";
        }
        if (tok.type === "math") {
          return renderInlineMath(tok.value);
        }
        return renderPlainWithHighlights(tok.value, highlightTerms);
      })
      .join("");
  }

  function mountDisplayMath(root) {
    const nodes = root.querySelectorAll("[data-display-math]");
    nodes.forEach(function (el) {
      const tex = el.getAttribute("data-display-math") || "";
      if (window.katex && typeof window.katex.render === "function") {
        try {
          window.katex.render(tex, el, {
            displayMode: true,
            throwOnError: false,
            strict: false,
          });
          return;
        } catch (_err) {
          // Fall through to plain fallback
        }
      }
      el.innerHTML = '<span class="math-fallback">' + escapeHtml(tex) + "</span>";
    });
  }

  // Strip raw backticks/math delimiters cleanly for plain search indexing & snippets
  function toSearchPlain(text) {
    return String(text || "")
      .replace(/`/g, "")
      .replace(/\$/g, "");
  }

  // Build flat search index once
  const searchIndex = [];
  DATA.sections.forEach(function (sec) {
    searchIndex.push({
      sectionId: sec.id,
      sectionLabel: sec.shortLabel,
      group: sec.group,
      rowId: null,
      topic: sec.title,
      badge: "Section",
      highPriority: false,
      weight: 4,
      rawText: sec.title + " " + sec.subtitle + " " + sec.scope,
      haystack: toSearchPlain(sec.title + " " + sec.subtitle + " " + sec.scope).toLowerCase(),
      displayText: sec.subtitle,
    });

    sec.priorityTopics.forEach(function (pt) {
      const combined = pt.term + " " + pt.whyItMatters;
      searchIndex.push({
        sectionId: sec.id,
        sectionLabel: sec.shortLabel,
        group: sec.group,
        rowId: null,
        topic: pt.term,
        badge: "Priority Topic",
        highPriority: true,
        weight: 3.5,
        rawText: combined,
        haystack: toSearchPlain(combined).toLowerCase(),
        displayText: pt.whyItMatters,
      });
    });

    sec.cornellRows.forEach(function (row) {
      searchIndex.push({
        sectionId: sec.id,
        sectionLabel: sec.shortLabel,
        group: sec.group,
        rowId: row.id,
        topic: row.topic,
        badge: "Row Topic",
        highPriority: Boolean(row.highPriority),
        weight: 3,
        rawText: row.topic,
        haystack: toSearchPlain(row.topic).toLowerCase(),
        displayText: row.topic,
      });

      row.cues.forEach(function (cue) {
        searchIndex.push({
          sectionId: sec.id,
          sectionLabel: sec.shortLabel,
          group: sec.group,
          rowId: row.id,
          topic: row.topic,
          badge: "Cue",
          highPriority: Boolean(cue.highPriority || row.highPriority),
          weight: 2.5,
          rawText: cue.text,
          haystack: toSearchPlain(cue.text).toLowerCase(),
          displayText: cue.text,
        });
      });

      row.notes.forEach(function (note) {
        const noteSearch = note.text + (note.code ? " " + note.code : "");
        searchIndex.push({
          sectionId: sec.id,
          sectionLabel: sec.shortLabel,
          group: sec.group,
          rowId: row.id,
          topic: row.topic,
          badge: KIND_LABELS[note.kind] || "Note",
          highPriority: Boolean(note.highPriority),
          weight: note.highPriority ? 2.2 : 1.8,
          rawText: noteSearch,
          haystack: toSearchPlain(noteSearch).toLowerCase(),
          displayText: note.text,
        });

        note.subBullets.forEach(function (sb) {
          searchIndex.push({
            sectionId: sec.id,
            sectionLabel: sec.shortLabel,
            group: sec.group,
            rowId: row.id,
            topic: row.topic,
            badge: "Detail",
            highPriority: Boolean(sb.highPriority),
            weight: sb.highPriority ? 1.5 : 1.1,
            rawText: sb.text,
            haystack: toSearchPlain(sb.text).toLowerCase(),
            displayText: sb.text,
          });
        });
      });
    });

    searchIndex.push({
      sectionId: sec.id,
      sectionLabel: sec.shortLabel,
      group: sec.group,
      rowId: null,
      topic: sec.title,
      badge: "Summary",
      slideRef: "",
      highPriority: false,
      weight: 1.6,
      rawText: sec.summary,
      haystack: toSearchPlain(sec.summary).toLowerCase(),
      displayText: sec.summary,
    });
  });

  // Render Sidebar
  function renderSidebar() {
    let html =
      '<div class="nav-overview-wrap">' +
      '<button type="button" class="nav-item" data-route="overview">' +
      '<span class="nav-item-main">' +
      '<svg class="nav-overview-icon" viewBox="0 0 18 18" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<rect x="2.2" y="2.2" width="5.2" height="5.2" rx="1" />' +
      '<rect x="10.6" y="2.2" width="5.2" height="5.2" rx="1" />' +
      '<rect x="2.2" y="10.6" width="5.2" height="5.2" rx="1" />' +
      '<rect x="10.6" y="10.6" width="5.2" height="5.2" rx="1" />' +
      "</svg>" +
      '<span class="nav-item-text">Overview</span>' +
      "</span>" +
      "</button>" +
      "</div>";

    DATA.groups.forEach(function (grp) {
      html += '<div class="nav-group">';
      html +=
        '<div class="nav-group-label"><span>' +
        escapeHtml(grp.name) +
        "</span></div>";

      grp.sectionIds.forEach(function (sid) {
        const sec = sectionById.get(sid);
        if (!sec) return;
        html +=
          '<button type="button" class="nav-item" data-route="' +
          escapeHtml(sec.id) +
          '" title="' +
          escapeHtml(sec.title) +
          '">' +
          '<span class="nav-item-main">' +
          '<span class="nav-item-text">' +
          escapeHtml(sec.shortLabel) +
          "</span>" +
          "</span>" +
          "</button>";
      });
      html += "</div>";
    });

    sidebarNavEl.innerHTML = html;
  }

  function updateSidebarActive() {
    const activeRoute = state.query.trim() ? "" : state.route;
    const buttons = sidebarNavEl.querySelectorAll(".nav-item[data-route]");
    buttons.forEach(function (btn) {
      const isMatch = btn.getAttribute("data-route") === activeRoute;
      btn.classList.toggle("active", isMatch);
      if (isMatch) {
        btn.setAttribute("aria-current", "page");
        btn.scrollIntoView({ block: "nearest" });
      } else {
        btn.removeAttribute("aria-current");
      }
    });
  }

  function updateToggleButtons() {
    priorityToggleBtn.setAttribute("aria-pressed", String(state.highPriorityOnly));
    recallToggleBtn.setAttribute("aria-pressed", String(state.recallMode));
  }

  // Desktop Collapse Controls
  const desktopMq = window.matchMedia("(min-width: 1024px)");
  const appShellEl = document.querySelector(".app-shell");
  let sidebarCollapsed = readPref("sn_sidebar_collapsed", false);

  function syncMenuToggle() {
    if (desktopMq.matches) {
      appShellEl.classList.toggle("sidebar-collapsed", sidebarCollapsed);
      menuToggleBtn.setAttribute("aria-expanded", String(!sidebarCollapsed));
      menuToggleBtn.setAttribute(
        "aria-label",
        sidebarCollapsed ? "Expand navigation sidebar" : "Collapse navigation sidebar"
      );
    } else {
      appShellEl.classList.remove("sidebar-collapsed");
      menuToggleBtn.setAttribute("aria-expanded", String(sidebarEl.classList.contains("is-open")));
      menuToggleBtn.setAttribute("aria-label", "Open navigation menu");
    }
  }

  function handleMenuToggle() {
    if (desktopMq.matches) {
      sidebarCollapsed = !sidebarCollapsed;
      writePref("sn_sidebar_collapsed", sidebarCollapsed);
      syncMenuToggle();
    } else {
      openSidebar();
    }
  }

  // Mobile Drawer Controls
  function openSidebar() {
    sidebarEl.classList.add("is-open");
    sidebarBackdropEl.hidden = false;
    menuToggleBtn.setAttribute("aria-expanded", "true");
    document.body.style.overflow = "hidden";
  }

  function closeSidebar() {
    sidebarEl.classList.remove("is-open");
    sidebarBackdropEl.hidden = true;
    syncMenuToggle();
    if (modalEl.hidden) {
      document.body.style.overflow = "";
    }
  }

  // Overview View
  function renderOverview() {
    const m = DATA.meta;
    let html = "";

    html += '<section class="overview-hero">';
    html += '<span class="eyebrow">Generated with Gemini 4 Carbon-high swarm</span>';
    html += '<h1 class="overview-title">' + escapeHtml(m.title) + "</h1>";
    html += "</section>";

    // 4 Group Jump Card Grids
    DATA.groups.forEach(function (grp) {
      html += '<section aria-label="' + escapeHtml(grp.name) + '">';
      html += '<div class="block-heading">';
      html += "<h2>" + escapeHtml(grp.name) + "</h2>";
      html += "</div>";
      html += '<div class="jump-grid">';

      grp.sectionIds.forEach(function (sid) {
        const sec = sectionById.get(sid);
        if (!sec) return;
        html +=
          '<a href="#' +
          escapeHtml(sec.id) +
          '" class="jump-card">' +
          '<div class="jump-card-top">' +
          '<span class="jump-card-scope">' +
          escapeHtml(sec.scope) +
          "</span>" +
          "</div>" +
          '<h3 class="jump-card-title">' +
          escapeHtml(sec.title) +
          "</h3>" +
          (sec.group === "Core Lectures"
            ? '<p class="jump-card-sub">' + escapeHtml(sec.subtitle) + "</p>"
            : "") +
          "</a>";
      });

      html += "</div>";
      html += "</section>";
    });

    mainEl.innerHTML = html;
    document.title = "Distributed Systems & Concurrency Study Notes";
  }

  function statCard(value, label, sub, isAccent) {
    return (
      '<div class="stat-card' +
      (isAccent ? " stat-card-accent" : "") +
      '">' +
      '<span class="stat-value">' +
      escapeHtml(value) +
      "</span>" +
      '<span class="stat-label">' +
      escapeHtml(label) +
      "</span>" +
      '<span class="stat-sub">' +
      escapeHtml(sub) +
      "</span>" +
      "</div>"
    );
  }

  // Compute filtered rows/notes when High Priority Only is enabled
  function getVisibleRows(sec) {
    if (!state.highPriorityOnly) {
      return sec.cornellRows.map(function (row, idx) {
        return {
          row: row,
          rowNumber: idx + 1,
          cues: row.cues,
          notes: row.notes,
        };
      });
    }

    const result = [];
    sec.cornellRows.forEach(function (row, idx) {
      const hpNotes = row.notes.filter(function (n) {
        return n.highPriority;
      });
      if (!row.highPriority && hpNotes.length === 0) {
        return;
      }
      const visibleNotes = hpNotes.length > 0 ? hpNotes : row.notes.slice(0, 1);
      const hpCues = row.cues.filter(function (c) {
        return c.highPriority;
      });
      const visibleCues = hpCues.length > 0 ? hpCues : row.cues.slice(0, 2);
      result.push({
        row: row,
        rowNumber: idx + 1,
        cues: visibleCues,
        notes: visibleNotes,
      });
    });
    return result;
  }

  // Cornell Section View
  function renderSection(sec) {
    const seq = ++state.renderSeq;
    const visibleEntries = getVisibleRows(sec);
    const visibleNotesCount = visibleEntries.reduce(function (a, e) {
      return a + e.notes.length;
    }, 0);

    let html = "";

    // 1. Header
    html += '<header class="section-header">';
    html += '<h1 class="section-title">' + renderRichText(sec.title) + "</h1>";
    if (sec.group === "Core Lectures") {
      html += '<p class="section-subtitle">' + renderRichText(sec.subtitle) + "</p>";
    }

    // Collapsible High-Priority Emphasis Index
    html += '<details class="emphasis-index">';
    html += "<summary>";
    html +=
      '<span class="emphasis-summary-left">' +
      '<span class="emphasis-arrow" aria-hidden="true">&#8627;</span>' +
      "<span>High-Priority Emphasis Index</span>" +
      '<span class="pill pill-amber">' +
      sec.priorityTopics.length +
      "</span>" +
      "</span>";
    html += "</summary>";
    html += '<div class="emphasis-list">';
    sec.priorityTopics.forEach(function (pt) {
      html += '<article class="emphasis-item">';
      html += '<div class="emphasis-item-top">';
      html += '<div class="emphasis-term">' + renderRichText(pt.term) + "</div>";
      html += "</div>";
      html += '<p class="emphasis-why">' + renderRichText(pt.whyItMatters) + "</p>";
      html += "</article>";
    });
    html += "</div>";
    html += "</details>";
    html += "</header>";

    // 2. Concept Map (Mermaid)
    html += '<section class="diagram-card" id="concept-map" aria-label="Concept map">';
    html += '<div class="diagram-card-header">';
    html +=
      '<button type="button" id="expand-diagram-btn" class="diagram-expand-btn">' +
      '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M10 2h4v4M6 14H2v-4M14 2l-4.5 4.5M2 14l4.5-4.5" />' +
      "</svg>" +
      "<span>Expand diagram</span>" +
      "</button>";
    html += "</div>";
    html += '<div id="mermaid-stage" class="diagram-stage"><div class="loading-state">Rendering diagram...</div></div>';
    html += '<p class="diagram-caption">' + renderRichText(sec.diagram.caption) + "</p>";
    html += "</section>";

    // Optional active mode banners
    if (state.highPriorityOnly) {
      html += '<div class="mode-banner mode-banner-priority">';
      html +=
        "<span>High-priority filter active. Showing <strong>" +
        visibleEntries.length +
        "</strong> of " +
        sec.cornellRows.length +
        " rows and <strong>" +
        visibleNotesCount +
        "</strong> of " +
        totalNotes +
        " notes.</span>";
      html +=
        '<div class="mode-banner-actions"><button type="button" class="action-btn action-btn-sm" data-action="disable-hp">Show all notes</button></div>';
      html += "</div>";
    }

    if (state.recallMode) {
      const revealedCount = visibleEntries.filter(function (e) {
        return state.revealedRows.has(e.row.id);
      }).length;
      html += '<div class="mode-banner mode-banner-recall">';
      html +=
        '<span>Revealed <strong id="recall-count">' +
        revealedCount +
        "</strong> of " +
        visibleEntries.length +
        " rows.</span>";
      html += '<div class="mode-banner-actions">';
      html += '<button type="button" class="action-btn action-btn-sm" data-action="reveal-all">Reveal all</button>';
      html += '<button type="button" class="action-btn action-btn-sm" data-action="hide-all">Hide all</button>';
      html += "</div>";
      html += "</div>";
    }

    // 3. Aligned Cornell Grid
    if (visibleEntries.length === 0) {
      html +=
        '<div class="empty-state">' +
        "<h2>No high-priority rows match</h2>" +
        "<p>Turn off High Priority Only to view every row in this section.</p>" +
        '<button type="button" class="action-btn" data-action="disable-hp">Show all notes</button>' +
        "</div>";
    } else {
      html += '<section class="cornell-wrapper" aria-label="Cornell cues and notes">';

      visibleEntries.forEach(function (entry) {
        const row = entry.row;
        const isPriority = Boolean(row.highPriority);
        const isRevealed = !state.recallMode || state.revealedRows.has(row.id);
        const numStr = String(entry.rowNumber).padStart(2, "0");

        html +=
          '<article class="cornell-row' +
          (isPriority ? " is-priority" : "") +
          '" id="row-' +
          escapeHtml(row.id) +
          '">';

        html += '<div class="cornell-row-head">';
        html += '<div class="cornell-row-title-wrap">';
        html += '<span class="row-index">' + numStr + "</span>";
        html += '<h2 class="row-topic">' + renderRichText(row.topic) + "</h2>";
        html += "</div>";
        html += '<div class="cornell-row-meta">';
        if (isPriority) {
          html += '<span class="pill pill-amber">High Priority</span>';
        }
        if (state.recallMode) {
          html +=
            '<button type="button" class="recall-row-btn" data-toggle-reveal="' +
            escapeHtml(row.id) +
            '">' +
            (isRevealed ? "Hide notes" : "Reveal notes") +
            "</button>";
        }
        html += "</div>";
        html += "</div>";

        html += '<div class="cornell-row-body">';

        // Left Column Cues
        html += '<div class="cornell-cues">';
        html += '<div class="mobile-col-label">Cues</div>';
        html += '<ul class="cue-list">';
        entry.cues.forEach(function (cue) {
          const marker = cue.type === "priority" ? "&#9670;" : cue.type === "question" ? "?" : "#";
          html +=
            '<li class="cue-item cue-' +
            escapeHtml(cue.type) +
            '">' +
            '<span class="cue-marker" aria-hidden="true">' +
            marker +
            "</span>" +
            "<span>" +
            renderRichText(cue.text) +
            "</span>" +
            "</li>";
        });
        html += "</ul>";
        html += "</div>";

        // Right Column Notes
        html +=
          '<div class="cornell-notes' +
          (isRevealed ? "" : " is-concealed") +
          '" data-notes-row="' +
          escapeHtml(row.id) +
          '">';
        html += '<div class="mobile-col-label">Notes</div>';

        if (!isRevealed) {
          html +=
            '<div class="recall-overlay">' +
            '<button type="button" class="recall-overlay-pill" data-toggle-reveal="' +
            escapeHtml(row.id) +
            '">Click to reveal notes</button>' +
            "</div>";
        }

        html += '<ul class="note-list">';
        entry.notes.forEach(function (note, ni) {
          const noteKey = row.id + "::" + ni;
          const kindLabel = KIND_LABELS[note.kind] || "Concept";
          html += '<li class="note-item' + (note.highPriority ? " note-priority" : "") + '">';
          html += '<div class="note-head">';
          html += '<div class="note-head-left">';
          html += '<span class="kind-pill kind-' + escapeHtml(note.kind) + '">' + escapeHtml(kindLabel) + "</span>";
          if (note.highPriority) {
            html += '<span class="hp-star">Priority</span>';
          }
          html += "</div>";
          html += "</div>";

          html += '<p class="note-text">' + renderRichText(note.text, note.highlightTerms) + "</p>";

          if (note.math && note.math.trim()) {
            html += '<div class="math-block" data-display-math="' + escapeHtml(note.math) + '"></div>';
          }

          if (note.code && note.code.trim()) {
            html +=
              '<div class="code-block-wrap">' +
              '<button type="button" class="code-copy-btn" data-copy-code="1" aria-label="Copy code snippet">Copy</button>' +
              '<pre class="code-block"><code>' +
              escapeHtml(note.code) +
              "</code></pre>" +
              "</div>";
          }

          if (note.subBullets && note.subBullets.length) {
            const isExpanded = !state.highPriorityOnly || state.expandedSubNotes.has(noteKey);
            const hiddenCount = note.subBullets.reduce(function (cnt, sb) {
              return cnt + (sb.highPriority ? 0 : 1);
            }, 0);

            html += '<ul class="sub-list" data-sub-list="' + escapeHtml(noteKey) + '"' + (state.highPriorityOnly && !isExpanded && hiddenCount === note.subBullets.length ? " hidden" : "") + ">";
            note.subBullets.forEach(function (sb) {
              const subTag = SUB_KIND_LABELS[sb.kind] || "";
              const isHiddenSub = state.highPriorityOnly && !isExpanded && !sb.highPriority;
              html +=
                '<li class="sub-item' +
                (sb.highPriority ? " sub-priority" : "") +
                '"' +
                (sb.highPriority ? "" : ' data-supporting-sub="1"') +
                (isHiddenSub ? " hidden" : "") +
                ">";
              if (subTag) {
                html +=
                  '<span class="sub-kind-tag sub-kind-' +
                  escapeHtml(sb.kind) +
                  '">' +
                  escapeHtml(subTag) +
                  "</span>";
              }
              html += "<span>" + renderRichText(sb.text, sb.highlightTerms) + "</span>";
              if (sb.math && sb.math.trim()) {
                html +=
                  '<div class="math-block math-block-sub" data-display-math="' +
                  escapeHtml(sb.math) +
                  '"></div>';
              }
              html += "</li>";
            });
            html += "</ul>";

            if (state.highPriorityOnly && hiddenCount > 0) {
              html +=
                '<button type="button" class="sub-toggle-btn" data-toggle-subs="' +
                escapeHtml(noteKey) +
                '" data-hidden-count="' +
                hiddenCount +
                '">' +
                (isExpanded
                  ? "Hide " + hiddenCount + " supporting " + (hiddenCount === 1 ? "detail" : "details")
                  : "Show " + hiddenCount + " supporting " + (hiddenCount === 1 ? "detail" : "details")) +
                "</button>";
            }
          }

          html += "</li>";
        });
        html += "</ul>";
        html += "</div>"; // .cornell-notes
        html += "</div>"; // .cornell-row-body
        html += "</article>";
      });

      html += "</section>";
    }

    // 4. Bottom Block Summary (Cornell part 3)
    html += '<section class="summary-card" aria-label="Section summary">';
    html += '<div class="summary-label">Summary</div>';
    html += '<p class="summary-text">' + renderRichText(sec.summary) + "</p>";
    html += "</section>";

    // 5. Previous / Next Section Footer Navigation
    const idx = sectionIndexById.get(sec.id);
    const prevSec = idx > 0 ? DATA.sections[idx - 1] : null;
    const nextSec = idx < DATA.sections.length - 1 ? DATA.sections[idx + 1] : null;

    html += '<nav class="section-footer-nav" aria-label="Adjacent sections">';
    if (prevSec) {
      html +=
        '<a href="#' +
        escapeHtml(prevSec.id) +
        '" class="pager-btn pager-prev">' +
        '<span class="pager-dir">&#8592; Previous <kbd>[</kbd></span>' +
        '<span class="pager-title">' +
        escapeHtml(prevSec.shortLabel) +
        "</span>" +
        '<span class="pager-group">' +
        escapeHtml(prevSec.group) +
        "</span>" +
        "</a>";
    } else {
      html +=
        '<a href="#overview" class="pager-btn pager-prev">' +
        '<span class="pager-dir">&#8592; Overview <kbd>[</kbd></span>' +
        '<span class="pager-title">Overview</span>' +
        "</a>";
    }

    if (nextSec) {
      html +=
        '<a href="#' +
        escapeHtml(nextSec.id) +
        '" class="pager-btn pager-next">' +
        '<span class="pager-dir"><kbd>]</kbd> Next &#8594;</span>' +
        '<span class="pager-title">' +
        escapeHtml(nextSec.shortLabel) +
        "</span>" +
        '<span class="pager-group">' +
        escapeHtml(nextSec.group) +
        "</span>" +
        "</a>";
    } else {
      html +=
        '<a href="#overview" class="pager-btn pager-next">' +
        '<span class="pager-dir"><kbd>]</kbd> Overview &#8594;</span>' +
        '<span class="pager-title">Back to Overview</span>' +
        "</a>";
    }
    html += "</nav>";

    mainEl.innerHTML = html;
    document.title = sec.shortLabel + " | Distributed Systems Study Notes";

    // Render KaTeX display blocks
    mountDisplayMath(mainEl);

    // Render Mermaid diagram on demand into visible stage
    renderSectionDiagram(sec, seq);

    // Handle pending row scroll (from search result jump)
    if (state.pendingScrollRowId) {
      const rid = state.pendingScrollRowId;
      const targetEl = document.getElementById("row-" + rid);
      if (!targetEl && state.highPriorityOnly) {
        state.highPriorityOnly = false;
        writePref("sn_hp_only", false);
        updateToggleButtons();
        renderSection(sec);
        return;
      }
      state.pendingScrollRowId = null;
      if (targetEl) {
        window.requestAnimationFrame(function () {
          targetEl.scrollIntoView({ behavior: "smooth", block: "start" });
          targetEl.classList.remove("flash-focus");
          void targetEl.offsetWidth;
          targetEl.classList.add("flash-focus");
        });
      }
    }
  }

  function syncRowRevealInPlace(rowId, isRevealed) {
    const rowEl = document.getElementById("row-" + rowId);
    if (!rowEl) return;
    const notesEl = rowEl.querySelector(".cornell-notes");
    const headBtn = rowEl.querySelector(".recall-row-btn");
    if (notesEl) {
      notesEl.classList.toggle("is-concealed", !isRevealed);
      const existingOverlay = notesEl.querySelector(".recall-overlay");
      if (isRevealed && existingOverlay) {
        existingOverlay.remove();
      } else if (!isRevealed && !existingOverlay) {
        const overlay = document.createElement("div");
        overlay.className = "recall-overlay";
        const pill = document.createElement("button");
        pill.type = "button";
        pill.className = "recall-overlay-pill";
        pill.setAttribute("data-toggle-reveal", rowId);
        pill.textContent = "Click to reveal notes";
        overlay.appendChild(pill);
        const mobileLabel = notesEl.querySelector(".mobile-col-label");
        if (mobileLabel && mobileLabel.nextSibling) {
          notesEl.insertBefore(overlay, mobileLabel.nextSibling);
        } else {
          notesEl.prepend(overlay);
        }
      }
    }
    if (headBtn) {
      headBtn.textContent = isRevealed ? "Hide notes" : "Reveal notes";
    }
    const countEl = document.getElementById("recall-count");
    if (countEl) {
      const visibleNotes = mainEl.querySelectorAll(".cornell-notes");
      let shown = 0;
      visibleNotes.forEach(function (el) {
        if (!el.classList.contains("is-concealed")) shown += 1;
      });
      countEl.textContent = String(shown);
    }
  }

  async function renderSectionDiagram(sec, seq) {
    const stageEl = document.getElementById("mermaid-stage");
    const expandBtn = document.getElementById("expand-diagram-btn");
    if (!stageEl) return;

    state.activeDiagramSvg = "";
    state.activeDiagramTitle = sec.title;
    state.activeDiagramCaption = sec.diagram.caption;

    initMermaid();
    if (!state.mermaidReady || !window.mermaid || typeof window.mermaid.render !== "function") {
      showDiagramFallback(stageEl, sec.diagram.mermaid, "Diagram renderer offline. Showing Mermaid source below.");
      if (expandBtn) expandBtn.hidden = true;
      return;
    }

    try {
      const uniqueId = "mmd-" + sec.id.replace(/[^a-zA-Z0-9]/g, "") + "-" + seq;
      const rendered = await window.mermaid.render(uniqueId, sec.diagram.mermaid);
      if (seq !== state.renderSeq) return;
      stageEl.innerHTML = rendered.svg;
      const svgEl = stageEl.querySelector("svg");
      if (svgEl) {
        svgEl.removeAttribute("height");
        svgEl.style.maxWidth = "100%";
        svgEl.style.height = "auto";
      }
      state.activeDiagramSvg = rendered.svg;
      if (expandBtn) expandBtn.hidden = false;
    } catch (_err) {
      if (seq !== state.renderSeq) return;
      showDiagramFallback(stageEl, sec.diagram.mermaid, "Unable to render diagram cleanly. Showing Mermaid source below.");
      if (expandBtn) expandBtn.hidden = true;
    }
  }

  function showDiagramFallback(stageEl, source, note) {
    stageEl.innerHTML =
      '<div class="diagram-fallback">' +
      '<p class="diagram-fallback-note">' +
      escapeHtml(note) +
      "</p>" +
      "<pre><code>" +
      escapeHtml(source) +
      "</code></pre>" +
      "</div>";
  }

  // Highlight query words safely inside plain search snippets
  function highlightSearchSnippet(text, terms) {
    const plain = toSearchPlain(text);
    const trimmed = plain.length > 260 ? plain.slice(0, 257) + "..." : plain;
    if (!terms.length) return escapeHtml(trimmed);
    const regex = new RegExp(
      terms
        .slice()
        .sort(function (a, b) {
          return b.length - a.length;
        })
        .map(escapeRegex)
        .join("|"),
      "gi"
    );
    let out = "";
    let last = 0;
    let m;
    while ((m = regex.exec(trimmed)) !== null) {
      if (m.index > last) out += escapeHtml(trimmed.slice(last, m.index));
      out += '<mark class="search-hit">' + escapeHtml(m[0]) + "</mark>";
      last = regex.lastIndex;
      if (m[0].length === 0) regex.lastIndex += 1;
    }
    if (last < trimmed.length) out += escapeHtml(trimmed.slice(last));
    return out;
  }

  // Search View
  function renderSearchResults(rawQuery) {
    const q = rawQuery.trim();
    const terms = q
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    const matches = [];
    const seenKeys = new Set();

    for (let i = 0; i < searchIndex.length; i += 1) {
      const item = searchIndex[i];
      if (state.highPriorityOnly && !item.highPriority && item.badge !== "Section") {
        continue;
      }
      let ok = true;
      let score = item.weight;
      for (let t = 0; t < terms.length; t += 1) {
        const pos = item.haystack.indexOf(terms[t]);
        if (pos === -1) {
          ok = false;
          break;
        }
        if (pos < 40) score += 0.4;
      }
      if (!ok) continue;
      if (item.haystack.indexOf(q.toLowerCase()) !== -1) {
        score += 1.2;
      }
      const dedupeKey = item.sectionId + "|" + (item.rowId || "") + "|" + item.badge + "|" + item.displayText.slice(0, 60);
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      matches.push({ item: item, score: score });
    }

    matches.sort(function (a, b) {
      return b.score - a.score;
    });

    const totalFound = matches.length;
    const shown = matches.slice(0, 80);

    let html = '<div class="search-header">';
    html +=
      '<h1 class="search-title">' +
      formatNumber(totalFound) +
      " " +
      (totalFound === 1 ? "match" : "matches") +
      ' for <span class="search-query-echo">' +
      escapeHtml(q) +
      "</span></h1>";
    html +=
      '<button type="button" class="action-btn action-btn-sm" data-action="clear-search">Clear search</button>';
    html += "</div>";

    if (state.highPriorityOnly) {
      html += '<div class="mode-banner mode-banner-priority">';
      html += "<span>Searching within high-priority emphasized entries only.</span>";
      html +=
        '<div class="mode-banner-actions"><button type="button" class="action-btn action-btn-sm" data-action="disable-hp">Search all entries</button></div>';
      html += "</div>";
    }

    if (shown.length === 0) {
      html +=
        '<div class="empty-state">' +
        "<h2>No matching notes found</h2>" +
        "<p>Try shorter keywords, a slide filename like slides.08.pptx, or a concept name like Paxos, Raft, Chord, or barrier.</p>" +
        '<button type="button" class="action-btn" data-action="clear-search">Back to notes</button>' +
        "</div>";
    } else {
      html += '<div class="search-results-list">';
      shown.forEach(function (entry) {
        const it = entry.item;
        html +=
          '<button type="button" class="search-card' +
          (it.highPriority ? " is-priority" : "") +
          '" data-jump-section="' +
          escapeHtml(it.sectionId) +
          '"' +
          (it.rowId ? ' data-jump-row="' + escapeHtml(it.rowId) + '"' : "") +
          ">";
        html += '<div class="search-card-meta">';
        html += '<span class="pill pill-blue">' + escapeHtml(it.sectionLabel) + "</span>";
        html += '<span class="pill">' + escapeHtml(it.badge) + "</span>";
        if (it.highPriority) {
          html += '<span class="pill pill-amber">Priority</span>';
        }
        html += "</div>";
        html += '<div class="search-card-topic">' + highlightSearchSnippet(it.topic, terms) + "</div>";
        if (it.displayText) {
          html += '<p class="search-card-snippet">' + highlightSearchSnippet(it.displayText, terms) + "</p>";
        }
        html += "</button>";
      });
      html += "</div>";
      if (totalFound > shown.length) {
        html +=
          '<p class="diagram-caption" style="margin-top:12px;border-radius:8px;border:1px solid var(--border-subtle);">Showing top ' +
          shown.length +
          " of " +
          formatNumber(totalFound) +
          " matches. Add another word to narrow results.</p>";
      }
    }

    mainEl.innerHTML = html;
    document.title = "Search | Distributed Systems Study Notes";
  }

  // Router & Render Orchestrator
  function parseHash() {
    const raw = (window.location.hash || "").replace(/^#/, "").trim();
    if (!raw || raw === "overview") return "overview";
    if (sectionById.has(raw)) return raw;
    return "overview";
  }

  function navigateTo(route, opts) {
    const options = opts || {};
    state.route = sectionById.has(route) ? route : "overview";
    if (options.clearSearch && state.query) {
      state.query = "";
      searchInput.value = "";
      syncSearchChrome();
    }
    if (options.rowId) {
      state.pendingScrollRowId = options.rowId;
    }
    const targetHash = "#" + state.route;
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    } else {
      renderCurrent({ scrollTop: !options.rowId });
    }
    closeSidebar();
  }

  function renderCurrent(opts) {
    const options = opts || {};
    updateToggleButtons();
    tocToggleBtn.hidden = Boolean(state.query.trim());
    updateSidebarActive();
    if (state.query.trim()) {
      renderSearchResults(state.query);
    } else if (state.route === "overview") {
      renderOverview();
    } else {
      const sec = sectionById.get(state.route);
      if (sec) {
        renderSection(sec);
      } else {
        renderOverview();
      }
    }
    if (options.scrollTop) {
      window.scrollTo({ top: 0, behavior: "auto" });
    }
  }

  function syncSearchChrome() {
    const hasVal = searchInput.value.length > 0;
    searchClearBtn.hidden = !hasVal;
    searchKbd.hidden = hasVal;
  }

  // Table of Contents Modal
  function tocItem(attrs, num, labelHtml, isPriority) {
    return (
      '<button type="button" class="toc-item" ' +
      attrs +
      ">" +
      (num ? '<span class="toc-num">' + num + "</span>" : "") +
      '<span class="toc-text">' +
      labelHtml +
      "</span>" +
      (isPriority ? '<span class="toc-priority" role="img" aria-label="High priority" title="High priority"></span>' : "") +
      "</button>"
    );
  }

  function buildToc() {
    let html = "";
    if (state.route === "overview") {
      DATA.groups.forEach(function (grp) {
        html += '<div class="toc-group">' + escapeHtml(grp.name) + "</div>";
        grp.sectionIds.forEach(function (sid) {
          const sec = sectionById.get(sid);
          if (!sec) return;
          html += tocItem('data-toc-route="' + escapeHtml(sec.id) + '"', "", escapeHtml(sec.title), false);
        });
      });
      return { title: escapeHtml(DATA.meta.title), html: html };
    }

    const sec = sectionById.get(state.route);
    if (!sec) return null;
    if (sec.diagram) {
      html += tocItem('data-toc-target="concept-map"', "", "Concept Map", false);
    }
    getVisibleRows(sec).forEach(function (entry) {
      html += tocItem(
        'data-toc-target="row-' + escapeHtml(entry.row.id) + '"',
        String(entry.rowNumber).padStart(2, "0"),
        renderRichText(entry.row.topic),
        Boolean(entry.row.highPriority)
      );
    });
    return { title: renderRichText(sec.title), html: html };
  }

  function markCurrentTocItem() {
    const items = Array.from(tocListEl.querySelectorAll("[data-toc-target]"));
    const line = document.querySelector(".topbar").getBoundingClientRect().bottom + 24;
    let current = null;
    items.forEach(function (item) {
      const target = document.getElementById(item.getAttribute("data-toc-target"));
      if (target && target.getBoundingClientRect().top <= line) {
        current = item;
      }
    });
    if (state.route === "overview") {
      return null;
    }
    if (current) {
      current.classList.add("is-current");
      current.setAttribute("aria-current", "location");
    }
    return current;
  }

  function openToc() {
    if (state.query.trim()) return;
    const toc = buildToc();
    if (!toc) return;
    closeDiagramModal();
    tocTitleEl.innerHTML = toc.title;
    tocListEl.innerHTML = toc.html;
    const current = markCurrentTocItem();
    tocModalEl.hidden = false;
    tocToggleBtn.setAttribute("aria-expanded", "true");
    document.body.style.overflow = "hidden";
    const focusEl = current || tocListEl.querySelector(".toc-item");
    if (focusEl) {
      focusEl.scrollIntoView({ block: "center" });
      focusEl.focus({ preventScroll: true });
    }
  }

  function closeToc(restoreFocus) {
    if (tocModalEl.hidden) return;
    tocModalEl.hidden = true;
    tocListEl.innerHTML = "";
    tocToggleBtn.setAttribute("aria-expanded", "false");
    if (!sidebarEl.classList.contains("is-open")) {
      document.body.style.overflow = "";
    }
    if (restoreFocus) {
      tocToggleBtn.focus();
    }
  }

  function jumpToTarget(id) {
    const targetEl = document.getElementById(id);
    if (!targetEl) return;
    targetEl.scrollIntoView({ behavior: "smooth", block: "start" });
    if (targetEl.classList.contains("cornell-row")) {
      targetEl.classList.remove("flash-focus");
      void targetEl.offsetWidth;
      targetEl.classList.add("flash-focus");
    }
  }

  // Diagram Modal Controls
  function applyModalZoom() {
    const pct = Math.round(state.modalZoom * 100);
    zoomReadoutEl.textContent = pct + "%";
    const svg = modalInnerEl.querySelector("svg");
    if (svg && state.modalBaseWidth > 0) {
      svg.style.width = Math.round(state.modalBaseWidth * state.modalZoom) + "px";
      svg.style.maxWidth = "none";
      svg.style.height = "auto";
    }
  }

  function openDiagramModal() {
    if (!state.activeDiagramSvg) return;
    modalTitleEl.textContent = state.activeDiagramTitle;
    modalCaptionEl.innerHTML = renderRichText(state.activeDiagramCaption);
    modalInnerEl.innerHTML = state.activeDiagramSvg;
    const svg = modalInnerEl.querySelector("svg");
    modalEl.hidden = false;
    document.body.style.overflow = "hidden";

    state.modalZoom = 1;
    if (svg) {
      svg.removeAttribute("height");
      svg.style.maxWidth = "none";
      const vb = svg.getAttribute("viewBox");
      let naturalW = 720;
      if (vb) {
        const parts = vb.trim().split(/[\s,]+/).map(Number);
        if (parts.length === 4 && parts[2] > 0) {
          naturalW = parts[2];
        }
      }
      const stageW = Math.max(360, modalStageEl.clientWidth - 64);
      state.modalBaseWidth = Math.max(Math.min(naturalW * 1.15, stageW), Math.min(naturalW, 920));
      applyModalZoom();
    }
    modalCloseBtn.focus();
  }

  function closeDiagramModal() {
    if (modalEl.hidden) return;
    modalEl.hidden = true;
    modalInnerEl.innerHTML = "";
    if (!sidebarEl.classList.contains("is-open")) {
      document.body.style.overflow = "";
    }
  }

  // Event Listeners
  sidebarNavEl.addEventListener("click", function (e) {
    const btn = e.target.closest(".nav-item[data-route]");
    if (!btn) return;
    const target = btn.getAttribute("data-route");
    navigateTo(target, { clearSearch: true });
  });

  document.getElementById("brand-link").addEventListener("click", function (e) {
    e.preventDefault();
    navigateTo("overview", { clearSearch: true });
  });

  menuToggleBtn.addEventListener("click", handleMenuToggle);
  desktopMq.addEventListener("change", function () {
    if (desktopMq.matches) closeSidebar();
    syncMenuToggle();
  });
  sidebarCloseBtn.addEventListener("click", closeSidebar);
  sidebarBackdropEl.addEventListener("click", closeSidebar);

  searchInput.addEventListener("input", function () {
    state.query = searchInput.value;
    syncSearchChrome();
    renderCurrent({ scrollTop: true });
  });

  searchClearBtn.addEventListener("click", function () {
    state.query = "";
    searchInput.value = "";
    syncSearchChrome();
    renderCurrent({ scrollTop: false });
    searchInput.focus();
  });

  priorityToggleBtn.addEventListener("click", function () {
    state.highPriorityOnly = !state.highPriorityOnly;
    writePref("sn_hp_only", state.highPriorityOnly);
    renderCurrent({ scrollTop: false });
  });

  recallToggleBtn.addEventListener("click", function () {
    state.recallMode = !state.recallMode;
    writePref("sn_recall_mode", state.recallMode);
    if (!state.recallMode) {
      state.revealedRows.clear();
    }
    renderCurrent({ scrollTop: false });
  });

  // Delegated main-content interactions
  mainEl.addEventListener("click", function (e) {
    const expandBtn = e.target.closest("#expand-diagram-btn");
    if (expandBtn) {
      openDiagramModal();
      return;
    }

    const actionEl = e.target.closest("[data-action]");
    if (actionEl) {
      const action = actionEl.getAttribute("data-action");
      if (action === "disable-hp") {
        state.highPriorityOnly = false;
        writePref("sn_hp_only", false);
        renderCurrent({ scrollTop: false });
      } else if (action === "clear-search") {
        state.query = "";
        searchInput.value = "";
        syncSearchChrome();
        renderCurrent({ scrollTop: true });
      } else if (action === "reveal-all") {
        mainEl.querySelectorAll(".cornell-notes[data-notes-row]").forEach(function (el) {
          const rid = el.getAttribute("data-notes-row");
          state.revealedRows.add(rid);
          syncRowRevealInPlace(rid, true);
        });
      } else if (action === "hide-all") {
        mainEl.querySelectorAll(".cornell-notes[data-notes-row]").forEach(function (el) {
          const rid = el.getAttribute("data-notes-row");
          state.revealedRows.delete(rid);
          syncRowRevealInPlace(rid, false);
        });
      }
      return;
    }

    const jumpBtn = e.target.closest("[data-jump-section]");
    if (jumpBtn) {
      const sid = jumpBtn.getAttribute("data-jump-section");
      const rid = jumpBtn.getAttribute("data-jump-row");
      if (rid && state.recallMode) {
        state.revealedRows.add(rid);
      }
      navigateTo(sid, { clearSearch: true, rowId: rid || null });
      return;
    }

    const revealBtn = e.target.closest("[data-toggle-reveal]");
    if (revealBtn) {
      const rid = revealBtn.getAttribute("data-toggle-reveal");
      const nowRevealed = !state.revealedRows.has(rid);
      if (nowRevealed) {
        state.revealedRows.add(rid);
      } else {
        state.revealedRows.delete(rid);
      }
      syncRowRevealInPlace(rid, nowRevealed);
      return;
    }

    const concealedCell = e.target.closest(".cornell-notes.is-concealed");
    if (concealedCell) {
      const rid = concealedCell.getAttribute("data-notes-row");
      if (rid) {
        state.revealedRows.add(rid);
        syncRowRevealInPlace(rid, true);
      }
      return;
    }

    const subToggle = e.target.closest("[data-toggle-subs]");
    if (subToggle) {
      const key = subToggle.getAttribute("data-toggle-subs");
      const hiddenCount = Number(subToggle.getAttribute("data-hidden-count") || "0");
      const nowExpanded = !state.expandedSubNotes.has(key);
      if (nowExpanded) {
        state.expandedSubNotes.add(key);
      } else {
        state.expandedSubNotes.delete(key);
      }
      const listEl = subToggle.previousElementSibling;
      if (listEl && listEl.classList.contains("sub-list")) {
        listEl.querySelectorAll("[data-supporting-sub]").forEach(function (li) {
          li.hidden = !nowExpanded;
        });
        const anyVisible = Array.from(listEl.children).some(function (li) {
          return !li.hidden;
        });
        listEl.hidden = !anyVisible;
      }
      const noun = hiddenCount === 1 ? "detail" : "details";
      subToggle.textContent = (nowExpanded ? "Hide " : "Show ") + hiddenCount + " supporting " + noun;
      return;
    }

    const copyBtn = e.target.closest("[data-copy-code]");
    if (copyBtn) {
      const wrap = copyBtn.closest(".code-block-wrap");
      const codeEl = wrap ? wrap.querySelector("code") : null;
      if (!codeEl) return;
      const text = codeEl.textContent || "";
      copyText(text).then(function (ok) {
        if (!ok) return;
        copyBtn.textContent = "Copied";
        copyBtn.classList.add("copied");
        window.setTimeout(function () {
          copyBtn.textContent = "Copy";
          copyBtn.classList.remove("copied");
        }, 1400);
      });
    }
  });

  function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      return navigator.clipboard
        .writeText(text)
        .then(function () {
          return true;
        })
        .catch(function () {
          return fallbackCopy(text);
        });
    }
    return Promise.resolve(fallbackCopy(text));
  }

  function fallbackCopy(text) {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch (_err) {
      return false;
    }
  }

  // Table of contents events
  tocToggleBtn.addEventListener("click", function () {
    if (tocModalEl.hidden) {
      openToc();
    } else {
      closeToc(true);
    }
  });
  tocCloseBtn.addEventListener("click", function () {
    closeToc(true);
  });
  tocBackdropEl.addEventListener("click", function () {
    closeToc(true);
  });
  tocListEl.addEventListener("click", function (e) {
    const routeBtn = e.target.closest("[data-toc-route]");
    if (routeBtn) {
      closeToc(false);
      navigateTo(routeBtn.getAttribute("data-toc-route"), { clearSearch: true });
      return;
    }
    const targetBtn = e.target.closest("[data-toc-target]");
    if (targetBtn) {
      closeToc(false);
      jumpToTarget(targetBtn.getAttribute("data-toc-target"));
    }
  });
  tocListEl.addEventListener("keydown", function (e) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    const items = Array.from(tocListEl.querySelectorAll(".toc-item"));
    if (!items.length) return;
    e.preventDefault();
    const idx = items.indexOf(document.activeElement);
    let next;
    if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    else if (e.key === "ArrowDown") next = idx < 0 ? 0 : Math.min(items.length - 1, idx + 1);
    else next = idx < 0 ? 0 : Math.max(0, idx - 1);
    items[next].focus();
  });

  // Modal zoom & close events
  modalCloseBtn.addEventListener("click", closeDiagramModal);
  modalBackdropEl.addEventListener("click", closeDiagramModal);
  zoomInBtn.addEventListener("click", function () {
    state.modalZoom = Math.min(2.75, +(state.modalZoom + 0.25).toFixed(2));
    applyModalZoom();
  });
  zoomOutBtn.addEventListener("click", function () {
    state.modalZoom = Math.max(0.5, +(state.modalZoom - 0.25).toFixed(2));
    applyModalZoom();
  });
  zoomResetBtn.addEventListener("click", function () {
    state.modalZoom = 1;
    applyModalZoom();
  });

  // Scroll-to-top visibility
  window.addEventListener(
    "scroll",
    function () {
      scrollTopBtn.hidden = window.scrollY < 320;
    },
    { passive: true }
  );

  scrollTopBtn.addEventListener("click", function () {
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  // Keyboard shortcuts
  document.addEventListener("keydown", function (e) {
    const tag = (e.target && e.target.tagName) || "";
    const isTyping = tag === "INPUT" || tag === "TEXTAREA" || (e.target && e.target.isContentEditable);

    if (e.key === "Escape") {
      if (!tocModalEl.hidden) {
        closeToc(true);
        return;
      }
      if (!modalEl.hidden) {
        closeDiagramModal();
        return;
      }
      if (sidebarEl.classList.contains("is-open")) {
        closeSidebar();
        return;
      }
      if (state.query) {
        state.query = "";
        searchInput.value = "";
        syncSearchChrome();
        renderCurrent({ scrollTop: false });
        searchInput.blur();
        return;
      }
      if (document.activeElement === searchInput) {
        searchInput.blur();
      }
      return;
    }

    if (isTyping || e.ctrlKey || e.metaKey || e.altKey) {
      return;
    }

    if (e.key === "t" || e.key === "T") {
      e.preventDefault();
      if (tocModalEl.hidden) {
        openToc();
      } else {
        closeToc(true);
      }
      return;
    }

    if (!tocModalEl.hidden) {
      return;
    }

    if (e.key === "/") {
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
      return;
    }

    if (!modalEl.hidden) {
      if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        state.modalZoom = Math.min(2.75, +(state.modalZoom + 0.25).toFixed(2));
        applyModalZoom();
      } else if (e.key === "-") {
        e.preventDefault();
        state.modalZoom = Math.max(0.5, +(state.modalZoom - 0.25).toFixed(2));
        applyModalZoom();
      } else if (e.key === "0") {
        e.preventDefault();
        state.modalZoom = 1;
        applyModalZoom();
      }
      return;
    }

    if (e.key === "[") {
      e.preventDefault();
      if (state.route === "overview") return;
      const idx = sectionIndexById.get(state.route);
      if (idx > 0) {
        navigateTo(DATA.sections[idx - 1].id, { clearSearch: true });
      } else {
        navigateTo("overview", { clearSearch: true });
      }
    } else if (e.key === "]") {
      e.preventDefault();
      if (state.route === "overview") {
        navigateTo(DATA.sections[0].id, { clearSearch: true });
        return;
      }
      const idx = sectionIndexById.get(state.route);
      if (idx < DATA.sections.length - 1) {
        navigateTo(DATA.sections[idx + 1].id, { clearSearch: true });
      } else {
        navigateTo("overview", { clearSearch: true });
      }
    }
  });

  // Hash routing
  window.addEventListener("hashchange", function () {
    closeToc(false);
    const next = parseHash();
    state.route = next;
    if (state.query) {
      state.query = "";
      searchInput.value = "";
      syncSearchChrome();
    }
    renderCurrent({ scrollTop: !state.pendingScrollRowId });
    closeSidebar();
  });

  // Boot
  syncMenuToggle();
  renderSidebar();
  state.route = parseHash();
  syncSearchChrome();
  renderCurrent({ scrollTop: false });
})();
