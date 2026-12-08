(function () {
  "use strict";

  // In-page annotation layer. Strokes live only in memory (per page/section)
  // and are gone on reload.

  const mainEl = document.getElementById("main-content");
  const searchInput = document.getElementById("search-input");
  const toggleBtn = document.getElementById("draw-toggle");
  const modalEl = document.getElementById("diagram-modal");
  const tocModalEl = document.getElementById("toc-modal");
  const sidebarEl = document.getElementById("sidebar");
  if (!mainEl || !toggleBtn) return;

  const COLORS = [
    { value: "#d4a359", label: "Amber" },
    { value: "#cf7f87", label: "Rose" },
    { value: "#7aa2c7", label: "Blue" },
    { value: "#71b593", label: "Green" },
    { value: "#e6eaf0", label: "White" },
  ];

  const SIZES = [
    { label: "Fine", pen: 2, highlighter: 10, eraser: 8, dot: 4 },
    { label: "Medium", pen: 3.5, highlighter: 18, eraser: 14, dot: 7 },
    { label: "Thick", pen: 6, highlighter: 28, eraser: 24, dot: 11 },
  ];

  const HIGHLIGHTER_ALPHA = 0.32;
  const HISTORY_LIMIT = 100;

  const state = {
    active: false,
    tool: "pen",
    color: COLORS[0].value,
    size: 1,
    drawing: null,
    erasing: null,
    pointerId: null,
    hover: null,
    pages: new Map(),
  };

  // ---- DOM ----

  const canvas = document.createElement("canvas");
  canvas.className = "annotation-layer";
  canvas.setAttribute("aria-hidden", "true");
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d");

  const ICONS = {
    pen: '<path d="M13.6 3.4l3 3L7.2 15.8 3.5 16.5l.7-3.7z" /><path d="M11.8 5.2l3 3" />',
    highlighter:
      '<path d="M11.5 3.5l5 5-6.2 6.2H6.8l-1.5-1.5v-3.5z" /><path d="M5.3 13.2L3 16.5h4.3" />',
    eraser:
      '<path d="M8.5 16.5h8" /><path d="M4.2 11.8l7-7a1.5 1.5 0 0 1 2.1 0l2.9 2.9a1.5 1.5 0 0 1 0 2.1L9.9 16.1H7.6l-3.4-3.4a.6.6 0 0 1 0-.9z" /><path d="M7.6 8.4l5 5" />',
    undo: '<path d="M7.5 4.5L4 8l3.5 3.5" /><path d="M4 8h8.5a4 4 0 0 1 0 8H9" />',
    redo: '<path d="M12.5 4.5L16 8l-3.5 3.5" /><path d="M16 8H7.5a4 4 0 0 0 0 8H11" />',
    clear:
      '<path d="M4 6h12" /><path d="M8 6V4.3h4V6" /><path d="M5.8 6l.8 10.2h6.8L14.2 6" />',
    close: '<path d="M5 5l10 10M15 5L5 15" />',
  };

  function icon(name) {
    return (
      '<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      ICONS[name] +
      "</svg>"
    );
  }

  function btn(attrs, inner, label) {
    return (
      '<button type="button" class="annotate-btn" ' +
      attrs +
      ' aria-label="' +
      label +
      '" title="' +
      label +
      '">' +
      inner +
      "</button>"
    );
  }

  const toolbar = document.createElement("div");
  toolbar.className = "annotate-toolbar";
  toolbar.setAttribute("role", "toolbar");
  toolbar.setAttribute("aria-label", "Annotation tools");
  toolbar.hidden = true;
  toolbar.innerHTML =
    '<div class="annotate-group">' +
    btn('data-tool="pen"', icon("pen"), "Pen (P)") +
    btn('data-tool="highlighter"', icon("highlighter"), "Highlighter (H)") +
    btn('data-tool="eraser"', icon("eraser"), "Eraser (E)") +
    "</div>" +
    '<span class="annotate-sep" aria-hidden="true"></span>' +
    '<div class="annotate-group">' +
    COLORS.map(function (c) {
      return btn(
        'data-color="' + c.value + '"',
        '<span class="annotate-swatch" style="--swatch:' + c.value + '"></span>',
        c.label
      );
    }).join("") +
    "</div>" +
    '<span class="annotate-sep" aria-hidden="true"></span>' +
    '<div class="annotate-group">' +
    SIZES.map(function (s, i) {
      return btn(
        'data-size="' + i + '"',
        '<span class="annotate-dot" style="width:' + s.dot + "px;height:" + s.dot + 'px"></span>',
        s.label
      );
    }).join("") +
    "</div>" +
    '<span class="annotate-sep" aria-hidden="true"></span>' +
    '<div class="annotate-group">' +
    btn('data-action="undo"', icon("undo"), "Undo (Ctrl+Z)") +
    btn('data-action="redo"', icon("redo"), "Redo (Ctrl+Shift+Z)") +
    btn('data-action="clear"', icon("clear"), "Clear page") +
    btn('data-action="close"', icon("close"), "Stop drawing (Esc)") +
    "</div>";
  document.body.appendChild(toolbar);

  // ---- Page store ----

  function pageKey() {
    const q = searchInput ? searchInput.value.trim() : "";
    if (q) return "search:" + q.toLowerCase();
    const h = window.location.hash;
    return h && h !== "#" ? h : "#overview";
  }

  function getPage(create) {
    const key = pageKey();
    let page = state.pages.get(key);
    if (!page && create) {
      page = { strokes: [], undo: [], redo: [] };
      state.pages.set(key, page);
    }
    return page || null;
  }

  function commit(page, before) {
    page.undo.push(before);
    if (page.undo.length > HISTORY_LIMIT) page.undo.shift();
    page.redo = [];
  }

  function undo() {
    const page = getPage(false);
    if (!page || !page.undo.length) return;
    page.redo.push(page.strokes);
    page.strokes = page.undo.pop();
    afterChange();
  }

  function redo() {
    const page = getPage(false);
    if (!page || !page.redo.length) return;
    page.undo.push(page.strokes);
    page.strokes = page.redo.pop();
    afterChange();
  }

  function clearPage() {
    const page = getPage(false);
    if (!page || !page.strokes.length) return;
    commit(page, page.strokes);
    page.strokes = [];
    afterChange();
  }

  function afterChange() {
    updateUI();
    scheduleRedraw();
  }

  // ---- Geometry ----

  // Points are stored relative to the main content box so they stay pinned
  // to the notes when the page scrolls or the centered column shifts.
  function toLocal(e) {
    const rect = mainEl.getBoundingClientRect();
    return {
      x: Math.round((e.clientX - rect.left) * 10) / 10,
      y: Math.round((e.clientY - rect.top) * 10) / 10,
    };
  }

  function computeBounds(stroke) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    stroke.points.forEach(function (p) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    });
    const pad = stroke.width / 2 + 1;
    stroke.bounds = { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
  }

  function distToSegment(p, a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const x = a.x + t * dx - p.x;
    const y = a.y + t * dy - p.y;
    return Math.sqrt(x * x + y * y);
  }

  function strokeHit(stroke, p, radius) {
    const reach = radius + stroke.width / 2;
    const b = stroke.bounds;
    if (p.x < b.minX - radius || p.x > b.maxX + radius || p.y < b.minY - radius || p.y > b.maxY + radius) {
      return false;
    }
    const pts = stroke.points;
    if (pts.length === 1) return distToSegment(p, pts[0], pts[0]) <= reach;
    for (let i = 1; i < pts.length; i++) {
      if (distToSegment(p, pts[i - 1], pts[i]) <= reach) return true;
    }
    return false;
  }

  function eraseAt(p) {
    const page = getPage(false);
    const prev = state.erasing.last;
    state.erasing.last = p;
    if (!page || !page.strokes.length) return;
    const radius = SIZES[state.size].eraser;

    // Sample along the path since the last event so fast drags don't skip strokes.
    const samples = [p];
    if (prev) {
      const dist = Math.hypot(p.x - prev.x, p.y - prev.y);
      const steps = Math.ceil(dist / (radius / 2));
      for (let i = 1; i < steps; i++) {
        const t = i / steps;
        samples.push({ x: prev.x + (p.x - prev.x) * t, y: prev.y + (p.y - prev.y) * t });
      }
    }

    const kept = page.strokes.filter(function (s) {
      return !samples.some(function (q) {
        return strokeHit(s, q, radius);
      });
    });
    if (kept.length !== page.strokes.length) {
      page.strokes = kept;
      state.erasing.changed = true;
    }
  }

  // ---- Rendering ----

  let rafId = 0;

  function scheduleRedraw() {
    if (!rafId) rafId = window.requestAnimationFrame(redraw);
  }

  function resizeCanvas() {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(window.innerWidth * dpr);
    const h = Math.round(window.innerHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  function drawStroke(stroke) {
    const pts = stroke.points;
    ctx.save();
    ctx.globalAlpha = stroke.tool === "highlighter" ? HIGHLIGHTER_ALPHA : 1;
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineWidth = stroke.width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, stroke.width / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) / 2;
      const my = (pts[i].y + pts[i + 1].y) / 2;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
    ctx.restore();
  }

  function redraw() {
    rafId = 0;
    resizeCanvas();
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const rect = mainEl.getBoundingClientRect();
    ctx.setTransform(dpr, 0, 0, dpr, rect.left * dpr, rect.top * dpr);

    // Visible region in local coordinates, for culling.
    const vx0 = -rect.left;
    const vy0 = -rect.top;
    const vx1 = vx0 + window.innerWidth;
    const vy1 = vy0 + window.innerHeight;

    const page = getPage(false);
    if (page) {
      page.strokes.forEach(function (s) {
        const b = s.bounds;
        if (b.maxX < vx0 || b.minX > vx1 || b.maxY < vy0 || b.minY > vy1) return;
        drawStroke(s);
      });
    }
    if (state.drawing) drawStroke(state.drawing);

    if (state.active && state.tool === "eraser" && state.hover) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(state.hover.x, state.hover.y, SIZES[state.size].eraser, 0, Math.PI * 2);
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = "rgba(230, 234, 240, 0.75)";
      ctx.fillStyle = "rgba(230, 234, 240, 0.08)";
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  // ---- Pointer input ----

  function isEraseGesture(e) {
    // Pen "eraser end" / barrel eraser reports buttons bit 32.
    return state.tool === "eraser" || (e.buttons & 32) === 32;
  }

  canvas.addEventListener("pointerdown", function (e) {
    if (!state.active || state.pointerId !== null) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    state.pointerId = e.pointerId;
    const p = toLocal(e);

    if (isEraseGesture(e)) {
      const page = getPage(false);
      state.erasing = { before: page ? page.strokes : [], changed: false };
      eraseAt(p);
    } else {
      const size = SIZES[state.size];
      state.drawing = {
        tool: state.tool,
        color: state.color,
        width: state.tool === "highlighter" ? size.highlighter : size.pen,
        points: [p],
      };
    }
    state.hover = p;
    scheduleRedraw();
  });

  canvas.addEventListener("pointermove", function (e) {
    if (!state.active) return;
    state.hover = toLocal(e);

    if (e.pointerId === state.pointerId) {
      const events = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
      const list = events.length ? events : [e];
      list.forEach(function (ev) {
        const p = toLocal(ev);
        if (state.drawing) {
          const pts = state.drawing.points;
          const prev = pts[pts.length - 1];
          if (Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y) >= 1) pts.push(p);
        } else if (state.erasing) {
          eraseAt(p);
        }
      });
    }
    scheduleRedraw();
  });

  function endStroke(e) {
    if (e && e.pointerId !== state.pointerId) return;
    if (state.drawing) {
      const stroke = state.drawing;
      state.drawing = null;
      computeBounds(stroke);
      const page = getPage(true);
      commit(page, page.strokes);
      page.strokes = page.strokes.concat([stroke]);
    } else if (state.erasing) {
      const page = getPage(false);
      if (page && state.erasing.changed) commit(page, state.erasing.before);
      state.erasing = null;
    }
    if (state.pointerId !== null && canvas.hasPointerCapture(state.pointerId)) {
      canvas.releasePointerCapture(state.pointerId);
    }
    state.pointerId = null;
    afterChange();
  }

  canvas.addEventListener("pointerup", endStroke);
  canvas.addEventListener("pointercancel", endStroke);
  canvas.addEventListener("pointerleave", function () {
    if (state.pointerId === null) {
      state.hover = null;
      scheduleRedraw();
    }
  });

  // ---- Mode & toolbar ----

  function setActive(on) {
    if (state.active === on) return;
    if (!on && state.pointerId !== null) endStroke(null);
    state.active = on;
    state.hover = null;
    canvas.classList.toggle("is-active", on);
    toolbar.hidden = !on;
    toggleBtn.setAttribute("aria-pressed", on ? "true" : "false");
    document.body.classList.toggle("is-annotating", on);
    updateUI();
    scheduleRedraw();
  }

  function setTool(tool) {
    state.tool = tool;
    updateUI();
    scheduleRedraw();
  }

  function updateUI() {
    canvas.classList.toggle("is-erasing", state.tool === "eraser");
    toolbar.querySelectorAll("[data-tool]").forEach(function (b) {
      b.setAttribute("aria-pressed", b.dataset.tool === state.tool ? "true" : "false");
    });
    toolbar.querySelectorAll("[data-color]").forEach(function (b) {
      b.setAttribute("aria-pressed", b.dataset.color === state.color ? "true" : "false");
    });
    toolbar.querySelectorAll("[data-size]").forEach(function (b) {
      b.setAttribute("aria-pressed", Number(b.dataset.size) === state.size ? "true" : "false");
    });
    toolbar.style.setProperty("--annotate-color", state.color);
    toolbar.classList.toggle("is-eraser", state.tool === "eraser");

    const page = getPage(false);
    toolbar.querySelector('[data-action="undo"]').disabled = !page || !page.undo.length;
    toolbar.querySelector('[data-action="redo"]').disabled = !page || !page.redo.length;
    toolbar.querySelector('[data-action="clear"]').disabled = !page || !page.strokes.length;
  }

  toolbar.addEventListener("click", function (e) {
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    if (b.dataset.tool) {
      setTool(b.dataset.tool);
    } else if (b.dataset.color) {
      state.color = b.dataset.color;
      if (state.tool === "eraser") state.tool = "pen";
      updateUI();
    } else if (b.dataset.size) {
      state.size = Number(b.dataset.size);
      updateUI();
      scheduleRedraw();
    } else if (b.dataset.action === "undo") {
      undo();
    } else if (b.dataset.action === "redo") {
      redo();
    } else if (b.dataset.action === "clear") {
      clearPage();
    } else if (b.dataset.action === "close") {
      setActive(false);
    }
  });

  toggleBtn.addEventListener("click", function () {
    setActive(!state.active);
  });

  // Capture phase so Esc leaves draw mode before the app's own Esc handling.
  window.addEventListener(
    "keydown",
    function (e) {
      const t = e.target;
      const tag = (t && t.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || (t && t.isContentEditable)) return;
      if ((modalEl && !modalEl.hidden) || (tocModalEl && !tocModalEl.hidden)) return;

      const key = e.key.toLowerCase();

      if (state.active && (e.ctrlKey || e.metaKey) && !e.altKey) {
        if (key === "z") {
          e.preventDefault();
          if (e.shiftKey) redo();
          else undo();
        } else if (key === "y") {
          e.preventDefault();
          redo();
        }
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === "Escape") {
        if (state.active && !(sidebarEl && sidebarEl.classList.contains("is-open"))) {
          e.preventDefault();
          e.stopPropagation();
          setActive(false);
        }
        return;
      }

      if (key === "d") {
        e.preventDefault();
        setActive(!state.active);
      } else if (state.active && key === "p") {
        setTool("pen");
      } else if (state.active && key === "h") {
        setTool("highlighter");
      } else if (state.active && key === "e") {
        setTool("eraser");
      }
    },
    true
  );

  // ---- Keep the layer in sync with the page ----

  let lastKey = pageKey();

  function onPageChange() {
    const key = pageKey();
    if (key !== lastKey) {
      lastKey = key;
      if (state.pointerId !== null) {
        // Drop any half-drawn stroke rather than landing it on the new page.
        state.drawing = null;
        state.erasing = null;
        endStroke(null);
      }
      updateUI();
    }
    scheduleRedraw();
  }

  window.addEventListener("scroll", scheduleRedraw, { passive: true });
  window.addEventListener("resize", scheduleRedraw);
  // Layout shifts without a window resize (e.g. sidebar collapsing).
  document.addEventListener("transitionend", scheduleRedraw);
  window.addEventListener("hashchange", onPageChange);
  if (searchInput) searchInput.addEventListener("input", onPageChange);
  // Catches programmatic re-renders (search cleared, section switched, etc.).
  new MutationObserver(onPageChange).observe(mainEl, { childList: true });
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(scheduleRedraw).observe(mainEl);
  }

  updateUI();
  scheduleRedraw();
})();
