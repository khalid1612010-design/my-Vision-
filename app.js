// MY VISION 2027 — Local-First Personal Dreams & Goals App
// Storage: localStorage (text data) + IndexedDB (uploaded images)

(() => {
  "use strict";

  const STORAGE_KEY = "my_vision_2027_v1";
  const LANG_KEY = "my_vision_2027_lang";
  const IDB_NAME = "my_vision_2027_media";
  const IDB_STORE = "images";
  const IDB_FALLBACK_KEY = "my_vision_2027_images_fallback";

  // SVG fallback artwork if an image ever fails to load
  const FALLBACK_IMAGE =
    "data:image/svg+xml;charset=UTF-8," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 720">
        <defs>
          <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#0f1715"/>
            <stop offset="55%" stop-color="#0b0c0f"/>
            <stop offset="100%" stop-color="#0e1613"/>
          </linearGradient>
        </defs>
        <rect width="600" height="720" fill="url(#g)"/>
        <circle cx="300" cy="340" r="110" fill="none" stroke="#2fd08c" stroke-opacity="0.28" stroke-width="1.5"/>
        <text x="300" y="352" text-anchor="middle" fill="#2fd08c" fill-opacity="0.65" font-size="44" font-family="Georgia,serif">✦</text>
      </svg>`
    );

  // ==================== STATE ====================
  let lang = loadLang();
  let state = loadState();
  let customImages = new Map(); // dreamId -> dataURL (cached from IndexedDB)
  let filters = {
    categoryId: "all",
    status: "All",
    search: ""
  };
  let pendingImage = {
    mode: "keep", // "keep" | "upload" | "remove"
    dataUrl: null
  };
  let confirmCallback = null;
  let deferredInstallPrompt = null;

  // ==================== I18N HELPERS ====================
  function loadLang() {
    try {
      const saved = localStorage.getItem(LANG_KEY);
      if (saved === "ar" || saved === "en") return saved;
    } catch {
      // Ignore storage access issue
    }
    return "en";
  }

  function saveLang(nextLang) {
    try {
      localStorage.setItem(LANG_KEY, nextLang);
    } catch {
      // Ignore storage access issue
    }
  }

  function t(key, vars = {}) {
    const dict = (window.VISION_I18N && window.VISION_I18N.ui[lang]) || {};
    const fallback = (window.VISION_I18N && window.VISION_I18N.ui.en) || {};
    let str = dict[key] ?? fallback[key] ?? key;
    Object.entries(vars).forEach(([k, v]) => {
      str = str.replace(new RegExp(`\\{${k}\\}`, "g"), String(v));
    });
    return str;
  }

  function getStarterMap() {
    return window.VISION_STARTER || { categories: [], dreams: [], beliefs: [], notes: [] };
  }

  function getCategoryDisplayName(cat) {
    if (!cat) return "";
    if (lang === "ar") {
      const orig = getStarterMap().categories.find((c) => c.id === cat.id);
      const tr = window.VISION_I18N?.arContent?.categories?.[cat.id];
      if (tr && (!orig || cat.name === orig.name)) return tr;
    }
    return cat.name;
  }

  function getDreamDisplay(dream) {
    if (!dream) return { title: "", description: "" };
    if (lang === "ar") {
      const orig = getStarterMap().dreams.find((d) => d.id === dream.id);
      const tr = window.VISION_I18N?.arContent?.dreams?.[dream.id];
      if (tr && orig) {
        return {
          title: dream.title === orig.title ? tr.title : dream.title,
          description: (dream.description || "") === (orig.description || "") ? tr.description : dream.description || ""
        };
      }
    }
    return { title: dream.title, description: dream.description || "" };
  }

  function getBeliefDisplayText(belief) {
    if (!belief) return "";
    if (lang === "ar") {
      const orig = getStarterMap().beliefs.find((b) => b.id === belief.id);
      const tr = window.VISION_I18N?.arContent?.beliefs?.[belief.id];
      if (tr && (!orig || belief.text === orig.text)) return tr;
    }
    return belief.text;
  }

  function getNoteDisplay(note) {
    if (!note) return { title: "", content: "" };
    if (lang === "ar") {
      const orig = getStarterMap().notes.find((n) => n.id === note.id);
      const tr = window.VISION_I18N?.arContent?.notes?.[note.id];
      if (tr && orig) {
        return {
          title: note.title === orig.title ? tr.title : note.title,
          content: note.content === orig.content ? tr.content : note.content
        };
      }
    }
    return { title: note.title, content: note.content };
  }

  function getStatusLabel(status) {
    if (status === "Achieved") return t("statusAchieved");
    if (status === "In Progress") return t("statusInProgress");
    return t("statusDreaming");
  }

  function getTagLabel(tag) {
    if (tag === "Idea") return t("tagIdea");
    if (tag === "Reminder") return t("tagReminder");
    if (tag === "Lesson") return t("tagLesson");
    if (tag === "Future Self") return t("tagFutureSelf");
    if (tag === "Keep in Mind") return t("tagKeepInMind");
    return tag;
  }

  function applyLanguage() {
    const isAr = lang === "ar";
    document.documentElement.lang = isAr ? "ar" : "en";
    document.documentElement.dir = isAr ? "rtl" : "ltr";
    document.title = t("pageTitle");

    const langBtn = document.getElementById("langToggleBtn");
    if (langBtn) {
      langBtn.textContent = t("langBtnLabel");
      langBtn.title = t("langBtnTitle");
    }

    const backupBtn = document.getElementById("backupMenuBtn");
    if (backupBtn) backupBtn.title = t("backupBtnTitle");

    const installBtn = document.getElementById("installAppBtn");
    if (installBtn) {
      installBtn.title = t("installAppTitle");
      installBtn.setAttribute("aria-label", t("installApp"));
    }

    document.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      el.setAttribute("placeholder", t(el.dataset.i18nPlaceholder));
    });

    renderInstallSteps();
    renderDashboard();
    renderBeliefs();
    renderNotes();
  }

  function toggleLanguage() {
    lang = lang === "ar" ? "en" : "ar";
    saveLang(lang);
    applyLanguage();
  }

  // ==================== INDEXEDDB MEDIA STORE ====================
  let dbPromise = null;

  function openMediaDB() {
    if (!("indexedDB" in window)) return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function loadAllCustomImages() {
    customImages.clear();
    const db = await openMediaDB();
    if (!db) {
      try {
        const raw = localStorage.getItem(IDB_FALLBACK_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          Object.entries(parsed).forEach(([k, v]) => customImages.set(k, v));
        }
      } catch {
        // Ignore fallback parse error
      }
      return;
    }

    await new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, "readonly");
        const store = tx.objectStore(IDB_STORE);
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            customImages.set(String(cursor.key), cursor.value);
            cursor.continue();
          } else {
            resolve();
          }
        };
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  async function saveCustomImage(dreamId, dataUrl) {
    customImages.set(dreamId, dataUrl);
    const db = await openMediaDB();
    if (!db) {
      const obj = Object.fromEntries(customImages);
      try {
        localStorage.setItem(IDB_FALLBACK_KEY, JSON.stringify(obj));
      } catch {
        showToast(t("toastStorageFull"), true);
      }
      return;
    }

    await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(dataUrl, dreamId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  async function deleteCustomImage(dreamId) {
    customImages.delete(dreamId);
    const db = await openMediaDB();
    if (!db) {
      try {
        localStorage.setItem(IDB_FALLBACK_KEY, JSON.stringify(Object.fromEntries(customImages)));
      } catch {
        // Ignore
      }
      return;
    }

    await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).delete(dreamId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  async function clearAllCustomImages() {
    customImages.clear();
    const db = await openMediaDB();
    if (!db) {
      localStorage.removeItem(IDB_FALLBACK_KEY);
      return;
    }
    await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  // ==================== LOCALSTORAGE DATA ====================
  function cloneStarter() {
    return JSON.parse(JSON.stringify(window.VISION_STARTER));
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.dreams) && Array.isArray(parsed.categories)) {
          return {
            version: 1,
            categories: parsed.categories,
            dreams: parsed.dreams,
            beliefs: Array.isArray(parsed.beliefs) ? parsed.beliefs : [],
            notes: Array.isArray(parsed.notes) ? parsed.notes : []
          };
        }
      }
    } catch {
      // Fall back to starter data
    }
    const starter = cloneStarter();
    saveState(starter);
    return starter;
  }

  function saveState(next = state) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      showToast(t("toastSaveFailed"), true);
    }
  }

  // ==================== HELPERS ====================
  function uid(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getCategory(categoryId) {
    return (
      state.categories.find((c) => c.id === categoryId) ||
      state.categories[0] || { id: "general", name: "Personal", image: FALLBACK_IMAGE }
    );
  }

  function getDreamImageSrc(dream) {
    if (customImages.has(dream.id)) {
      return customImages.get(dream.id);
    }
    const cat = getCategory(dream.categoryId);
    return (cat && cat.image) || FALLBACK_IMAGE;
  }

  function formatDate(isoDate) {
    if (!isoDate) return "";
    const d = new Date(isoDate.length === 10 ? `${isoDate}T12:00:00` : isoDate);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString(lang === "ar" ? "ar-EG" : undefined, {
      year: "numeric",
      month: "short",
      day: "numeric"
    });
  }

  function statusClass(status) {
    if (status === "Achieved") return "status-achieved";
    if (status === "In Progress") return "status-in-progress";
    return "status-dreaming";
  }

  function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith("image/")) {
        reject(new Error(t("toastInvalidImage")));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error(t("toastReadError")));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error(t("toastUnsupportedImage")));
        img.onload = () => {
          const maxDim = 1280;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            const ratio = Math.min(maxDim / width, maxDim / height);
            width = Math.round(width * ratio);
            height = Math.round(height * ratio);
          }
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, width, height);
          const outputType = file.type === "image/png" ? "image/png" : "image/jpeg";
          const dataUrl =
            outputType === "image/png"
              ? canvas.toDataURL("image/png")
              : canvas.toDataURL("image/jpeg", 0.84);
          resolve(dataUrl);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function slugify(text) {
    return text
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || uid("cat");
  }

  // ==================== TOAST & CONFIRM ====================
  function showToast(message, isError = false) {
    const container = document.getElementById("toastContainer");
    const toast = document.createElement("div");
    toast.className = `toast${isError ? " is-error" : ""}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.classList.add("is-leaving");
      setTimeout(() => toast.remove(), 260);
    }, 2900);
  }

  function askConfirm(title, message, onAccept, acceptLabel = null) {
    document.getElementById("confirmTitle").textContent = title;
    document.getElementById("confirmMessage").textContent = message;
    document.getElementById("confirmAcceptBtn").textContent = acceptLabel || t("btnDelete");
    confirmCallback = onAccept;
    openModal("confirmModal");
  }

  // ==================== MODAL HELPERS ====================
  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.hidden = false;
    document.body.style.overflow = "hidden";
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.hidden = true;
    const anyOpen = document.querySelector(".modal-backdrop:not([hidden])");
    if (!anyOpen) document.body.style.overflow = "";
  }

  // ==================== VIEW SWITCHING ====================
  function switchView(viewName) {
    document.querySelectorAll(".nav-tab").forEach((tab) => {
      const active = tab.dataset.view === viewName;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".view").forEach((sec) => {
      const active = sec.id === `view-${viewName}`;
      sec.classList.toggle("is-active", active);
      sec.hidden = !active;
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ==================== RENDERING: DASHBOARD ====================
  function renderStats() {
    const total = state.dreams.length;
    const achieved = state.dreams.filter((d) => d.status === "Achieved").length;
    const inProgress = state.dreams.filter((d) => d.status === "In Progress").length;
    const pct = total > 0 ? Math.round((achieved / total) * 100) : 0;

    document.getElementById("statTotal").textContent = total;
    document.getElementById("statInProgress").textContent = inProgress;
    document.getElementById("statAchieved").textContent = achieved;
    document.getElementById("progressPct").textContent = `${pct}%`;

    const fill = document.getElementById("progressFill");
    const track = document.getElementById("progressTrack");
    fill.style.width = `${pct}%`;
    track.setAttribute("aria-valuenow", String(pct));
  }

  function renderFeaturedDream() {
    const container = document.getElementById("featuredDreamCard");
    if (!state.dreams.length) {
      container.innerHTML = `
        <div class="featured-empty">
          <div class="empty-icon">✦</div>
          <p>${escapeHtml(t("featuredEmpty"))}</p>
          <button class="btn btn-gold" type="button" id="featuredEmptyAddBtn">${escapeHtml(t("featuredEmptyBtn"))}</button>
        </div>
      `;
      container.onclick = null;
      document.getElementById("featuredEmptyAddBtn")?.addEventListener("click", (e) => {
        e.stopPropagation();
        openDreamModal();
      });
      return;
    }

    const featured =
      state.dreams.find((d) => d.featured) ||
      state.dreams.find((d) => d.status === "In Progress") ||
      state.dreams[0];

    const cat = getCategory(featured.categoryId);
    const catName = getCategoryDisplayName(cat);
    const display = getDreamDisplay(featured);
    const imgSrc = getDreamImageSrc(featured);

    container.innerHTML = `
      <img class="featured-bg" src="${escapeHtml(imgSrc)}" alt="${escapeHtml(display.title)}" style="object-position:${escapeHtml(featured.cropPosition || "50% 45%")}" onerror="this.src='${FALLBACK_IMAGE}'" />
      <div class="featured-overlay"></div>
      <div class="featured-inner">
        <span class="featured-top-tag">✦ ${escapeHtml(t("featuredTag"))} · ${escapeHtml(catName)}</span>
        <h2 class="featured-title">${escapeHtml(display.title)}</h2>
        ${display.description ? `<p class="featured-desc">${escapeHtml(display.description)}</p>` : ""}
        <div class="featured-meta">
          <span class="status-badge ${statusClass(featured.status)}">${escapeHtml(getStatusLabel(featured.status))}</span>
          ${featured.targetDate ? `<span class="dream-date">${escapeHtml(t("targetPrefix"))} · ${escapeHtml(formatDate(featured.targetDate))}</span>` : ""}
        </div>
      </div>
    `;
    container.onclick = () => openDreamDetail(featured.id);
  }

  function renderMindsetStrip() {
    const strip = document.getElementById("mindsetStrip");
    const quoteEl = document.getElementById("mindsetStripQuote");
    const pinned = state.beliefs.find((b) => b.pinned) || state.beliefs[0];
    if (!pinned) {
      strip.hidden = true;
      return;
    }
    strip.hidden = false;
    const text = getBeliefDisplayText(pinned);
    quoteEl.textContent = lang === "ar" ? `«${text}»` : `“${text}”`;
  }

  function renderCategoryChips() {
    const wrap = document.getElementById("categoryChips");
    const counts = new Map();
    state.dreams.forEach((d) => {
      counts.set(d.categoryId, (counts.get(d.categoryId) || 0) + 1);
    });

    const chips = [
      { id: "all", name: t("allCategories"), count: state.dreams.length },
      ...state.categories.map((c) => ({
        id: c.id,
        name: getCategoryDisplayName(c),
        count: counts.get(c.id) || 0
      }))
    ];

    wrap.innerHTML = chips
      .map(
        (c) => `
        <button class="chip${filters.categoryId === c.id ? " is-active" : ""}" data-category-id="${escapeHtml(c.id)}">
          <span>${escapeHtml(c.name)}</span>
          <span class="chip-count">${c.count}</span>
        </button>`
      )
      .join("");

    wrap.querySelectorAll(".chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        filters.categoryId = btn.dataset.categoryId;
        renderCategoryChips();
        renderDreamsGrid();
      });
    });
  }

  function getFilteredDreams() {
    const q = filters.search.trim().toLowerCase();
    return state.dreams.filter((dream) => {
      if (filters.categoryId !== "all" && dream.categoryId !== filters.categoryId) {
        return false;
      }
      if (filters.status !== "All" && dream.status !== filters.status) {
        return false;
      }
      if (q) {
        const cat = getCategory(dream.categoryId);
        const catName = `${cat.name} ${getCategoryDisplayName(cat)}`.toLowerCase();
        const disp = getDreamDisplay(dream);
        const hay = `${dream.title} ${dream.description || ""} ${disp.title} ${disp.description} ${catName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderDreamsGrid() {
    const grid = document.getElementById("dreamsGrid");
    const empty = document.getElementById("dreamsEmptyState");
    const countText = document.getElementById("resultsCountText");
    const clearBtn = document.getElementById("clearFiltersBtn");
    const filtered = getFilteredDreams();

    const hasFilters =
      filters.categoryId !== "all" || filters.status !== "All" || filters.search.trim() !== "";
    clearBtn.hidden = !hasFilters;

    const catLabel =
      filters.categoryId === "all"
        ? t("allCategoriesLower")
        : getCategoryDisplayName(getCategory(filters.categoryId));
    const unit = filtered.length === 1 ? t("dreamSingular") : t("dreamPlural");
    countText.textContent = hasFilters
      ? t("showingIn", { count: filtered.length, unit, cat: catLabel })
      : t("totalInVision", { count: filtered.length, unit });

    if (!filtered.length) {
      grid.innerHTML = "";
      empty.hidden = false;
      const titleEl = document.getElementById("emptyStateTitle");
      const subEl = document.getElementById("emptyStateSubtitle");
      const resetBtn = document.getElementById("emptyResetFiltersBtn");
      if (filters.categoryId !== "all") {
        titleEl.textContent = t("emptyCategoryTitle", { cat: catLabel });
        subEl.textContent = t("emptyCategorySub");
      } else if (hasFilters) {
        titleEl.textContent = t("emptyFilterTitle");
        subEl.textContent = t("emptyFilterSub");
      } else {
        titleEl.textContent = t("emptyBoardTitle");
        subEl.textContent = t("emptyBoardSub");
      }
      resetBtn.hidden = !hasFilters;
      return;
    }

    empty.hidden = true;

    grid.innerHTML = filtered
      .map((dream, idx) => {
        const cat = getCategory(dream.categoryId);
        const catName = getCategoryDisplayName(cat);
        const display = getDreamDisplay(dream);
        const imgSrc = getDreamImageSrc(dream);
        const isCustom = customImages.has(dream.id);
        const aspectClass = isCustom ? "aspect-custom" : `aspect-${dream.aspect || "standard"}`;
        const isAchieved = dream.status === "Achieved";
        const delay = Math.min(idx * 25, 250);

        return `
        <article class="dream-card${isAchieved ? " is-achieved" : ""}" data-dream-id="${escapeHtml(dream.id)}" style="animation-delay:${delay}ms">
          <div class="dream-media ${aspectClass}">
            <div class="card-top-badges">
              <span class="status-badge ${statusClass(dream.status)}">${escapeHtml(getStatusLabel(dream.status))}</span>
              <button
                type="button"
                class="quick-achieve-btn${isAchieved ? " is-done" : ""}"
                data-action="toggle-achieve"
                data-dream-id="${escapeHtml(dream.id)}"
                title="${escapeHtml(isAchieved ? t("moveToInProgress") : t("markAchieved"))}"
                aria-label="${escapeHtml(isAchieved ? t("moveToInProgress") : t("markAchieved"))}"
              >
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              </button>
            </div>
            <img
              src="${escapeHtml(imgSrc)}"
              alt="${escapeHtml(display.title)}"
              loading="lazy"
              style="object-position:${escapeHtml(isCustom ? "50% 50%" : dream.cropPosition || "50% 50%")}"
              onerror="this.src='${FALLBACK_IMAGE}'"
            />
          </div>

          <div class="dream-body">
            <p class="dream-category">${escapeHtml(catName)}</p>
            <h3 class="dream-title">${escapeHtml(display.title)}</h3>
            ${display.description ? `<p class="dream-desc">${escapeHtml(display.description)}</p>` : ""}

            <div class="dream-footer">
              <span class="dream-date">
                ${dream.targetDate ? `${escapeHtml(t("targetPrefix"))} · ${escapeHtml(formatDate(dream.targetDate))}` : dream.featured ? `✦ ${escapeHtml(t("featuredBadge"))}` : escapeHtml(t("visionTag"))}
              </span>
              <div class="card-actions">
                <button
                  type="button"
                  class="mini-action${dream.featured ? " is-featured" : ""}"
                  data-action="feature"
                  data-dream-id="${escapeHtml(dream.id)}"
                  title="${escapeHtml(dream.featured ? t("btnUnfeature") : t("btnFeature"))}"
                  aria-label="${escapeHtml(dream.featured ? t("btnUnfeature") : t("btnFeature"))}"
                >
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="${dream.featured ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
                    <polygon points="12 2 15.1 8.3 22 9.3 17 14.1 18.2 21 12 17.7 5.8 21 7 14.1 2 9.3 8.9 8.3 12 2" />
                  </svg>
                </button>
                <button
                  type="button"
                  class="mini-action"
                  data-action="edit"
                  data-dream-id="${escapeHtml(dream.id)}"
                  title="${escapeHtml(t("btnEdit"))}"
                  aria-label="${escapeHtml(t("btnEdit"))}"
                >
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M12 20h9" />
                    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                  </svg>
                </button>
                <button
                  type="button"
                  class="mini-action danger"
                  data-action="delete"
                  data-dream-id="${escapeHtml(dream.id)}"
                  title="${escapeHtml(t("btnDelete"))}"
                  aria-label="${escapeHtml(t("btnDelete"))}"
                >
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                    <polyline points="3 6 5 6 21 6" />
                    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                    <path d="M10 11v6M14 11v6" />
                  </svg>
                </button>
              </div>
            </div>
          </div>
        </article>`;
      })
      .join("");

    // Bind card interactions
    grid.querySelectorAll(".dream-card").forEach((card) => {
      card.addEventListener("click", (e) => {
        const actionBtn = e.target.closest("[data-action]");
        const id = card.dataset.dreamId;
        if (actionBtn) {
          e.stopPropagation();
          const action = actionBtn.dataset.action;
          if (action === "toggle-achieve") toggleAchieved(id);
          if (action === "feature") featureDream(id);
          if (action === "edit") openDreamModal(id);
          if (action === "delete") confirmDeleteDream(id);
          return;
        }
        openDreamDetail(id);
      });
    });
  }

  function renderDashboard() {
    renderStats();
    renderFeaturedDream();
    renderMindsetStrip();
    renderCategoryChips();
    renderDreamsGrid();
  }

  // ==================== DREAMS CRUD ====================
  function populateCategorySelect(selectedId) {
    const select = document.getElementById("dreamCategorySelect");
    select.innerHTML = state.categories
      .map(
        (c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(getCategoryDisplayName(c))}</option>`
      )
      .join("");
    if (selectedId && state.categories.some((c) => c.id === selectedId)) {
      select.value = selectedId;
    } else if (state.categories[0]) {
      select.value = state.categories[0].id;
    }
  }

  function updateModalImagePreview() {
    const preview = document.getElementById("dreamImagePreview");
    const removeBtn = document.getElementById("removeCustomImageBtn");
    const dropLabel = document.getElementById("dropzoneLabel");
    const id = document.getElementById("dreamIdInput").value;
    const catId = document.getElementById("dreamCategorySelect").value;
    const cat = getCategory(catId);

    if (pendingImage.mode === "upload" && pendingImage.dataUrl) {
      preview.src = pendingImage.dataUrl;
      removeBtn.hidden = false;
      dropLabel.textContent = t("dropzoneChange");
    } else if (pendingImage.mode === "keep" && id && customImages.has(id)) {
      preview.src = customImages.get(id);
      removeBtn.hidden = false;
      dropLabel.textContent = t("dropzoneChange");
    } else {
      preview.src = (cat && cat.image) || FALLBACK_IMAGE;
      removeBtn.hidden = true;
      dropLabel.textContent = t("dropzoneEmpty");
    }
    preview.onerror = () => {
      preview.src = FALLBACK_IMAGE;
    };
  }

  function openDreamModal(dreamId = null) {
    const dream = dreamId ? state.dreams.find((d) => d.id === dreamId) : null;
    document.getElementById("dreamModalTitle").textContent = dream ? t("dreamModalEdit") : t("dreamModalAdd");
    document.getElementById("dreamSubmitBtn").textContent = dream ? t("dreamSubmitEdit") : t("dreamSubmitAdd");
    document.getElementById("dreamIdInput").value = dream ? dream.id : "";
    const disp = dream ? getDreamDisplay(dream) : { title: "", description: "" };
    document.getElementById("dreamTitleInput").value = dream ? disp.title : "";
    document.getElementById("dreamDescInput").value = dream ? disp.description : "";
    document.getElementById("dreamStatusSelect").value = dream ? dream.status : "Dreaming";
    document.getElementById("dreamDateInput").value = dream ? dream.targetDate || "" : "";
    document.getElementById("dreamFeaturedInput").checked = dream ? Boolean(dream.featured) : false;
    document.getElementById("dreamImageFile").value = "";
    document.getElementById("newCategoryRow").hidden = true;
    document.getElementById("newCategoryInput").value = "";

    const defaultCat = dream
      ? dream.categoryId
      : filters.categoryId !== "all"
        ? filters.categoryId
        : state.categories[0]?.id;
    populateCategorySelect(defaultCat);

    pendingImage = { mode: "keep", dataUrl: null };
    updateModalImagePreview();
    openModal("dreamModal");
    setTimeout(() => document.getElementById("dreamTitleInput").focus(), 60);
  }

  function openDreamDetail(dreamId) {
    const dream = state.dreams.find((d) => d.id === dreamId);
    if (!dream) return;
    const cat = getCategory(dream.categoryId);
    const catName = getCategoryDisplayName(cat);
    const display = getDreamDisplay(dream);
    const imgSrc = getDreamImageSrc(dream);
    const isAchieved = dream.status === "Achieved";

    const container = document.getElementById("dreamDetailContent");
    container.innerHTML = `
      <div class="detail-layout">
        <div class="detail-media">
          <img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(display.title)}" onerror="this.src='${FALLBACK_IMAGE}'" />
        </div>
        <div class="detail-info">
          <p class="detail-category">${escapeHtml(catName)}</p>
          <h3 class="detail-title" id="detailTitle">${escapeHtml(display.title)}</h3>
          <div class="detail-badges">
            <span class="status-badge ${statusClass(dream.status)}">${escapeHtml(getStatusLabel(dream.status))}</span>
            ${dream.targetDate ? `<span class="detail-date-pill">${escapeHtml(t("targetPrefix"))} · ${escapeHtml(formatDate(dream.targetDate))}</span>` : ""}
            ${dream.featured ? `<span class="detail-date-pill text-gold">✦ ${escapeHtml(t("featuredBadge"))}</span>` : ""}
          </div>
          <p class="detail-desc">${display.description ? escapeHtml(display.description) : escapeHtml(t("noDescriptionYet"))}</p>
          <div class="detail-actions">
            <button type="button" class="btn btn-gold" id="detailToggleAchieveBtn">
              ${escapeHtml(isAchieved ? t("moveToInProgress") : t("markAchieved"))}
            </button>
            <button type="button" class="btn btn-ghost" id="detailEditBtn">${escapeHtml(t("btnEdit"))}</button>
            <button type="button" class="btn btn-subtle" id="detailFeatureBtn">
              ${escapeHtml(dream.featured ? t("btnUnfeature") : t("btnFeature"))}
            </button>
            <button type="button" class="btn btn-subtle" id="detailDeleteBtn" style="color:var(--danger)">${escapeHtml(t("btnDelete"))}</button>
          </div>
        </div>
      </div>
    `;

    document.getElementById("detailToggleAchieveBtn").onclick = () => {
      toggleAchieved(dream.id);
      openDreamDetail(dream.id);
    };
    document.getElementById("detailEditBtn").onclick = () => {
      closeModal("dreamDetailModal");
      openDreamModal(dream.id);
    };
    document.getElementById("detailFeatureBtn").onclick = () => {
      featureDream(dream.id);
      openDreamDetail(dream.id);
    };
    document.getElementById("detailDeleteBtn").onclick = () => {
      closeModal("dreamDetailModal");
      confirmDeleteDream(dream.id);
    };

    openModal("dreamDetailModal");
  }

  async function handleDreamSubmit(e) {
    e.preventDefault();
    const id = document.getElementById("dreamIdInput").value;
    const title = document.getElementById("dreamTitleInput").value.trim();
    if (!title) return;

    const description = document.getElementById("dreamDescInput").value.trim();
    const categoryId = document.getElementById("dreamCategorySelect").value;
    const status = document.getElementById("dreamStatusSelect").value;
    const targetDate = document.getElementById("dreamDateInput").value;
    const featured = document.getElementById("dreamFeaturedInput").checked;

    if (featured) {
      state.dreams.forEach((d) => {
        d.featured = false;
      });
    }

    let dreamId = id;
    if (id) {
      const idx = state.dreams.findIndex((d) => d.id === id);
      if (idx !== -1) {
        state.dreams[idx] = {
          ...state.dreams[idx],
          title,
          description,
          categoryId,
          status,
          targetDate,
          featured
        };
      }
    } else {
      dreamId = uid("dream");
      const aspects = ["tall", "standard", "compact"];
      state.dreams.unshift({
        id: dreamId,
        title,
        description,
        categoryId,
        status,
        targetDate,
        featured,
        aspect: aspects[state.dreams.length % aspects.length],
        cropPosition: "50% 45%",
        hasCustomImage: false,
        createdAt: new Date().toISOString()
      });
    }

    if (pendingImage.mode === "upload" && pendingImage.dataUrl) {
      await saveCustomImage(dreamId, pendingImage.dataUrl);
      const target = state.dreams.find((d) => d.id === dreamId);
      if (target) target.hasCustomImage = true;
    } else if (pendingImage.mode === "remove") {
      await deleteCustomImage(dreamId);
      const target = state.dreams.find((d) => d.id === dreamId);
      if (target) target.hasCustomImage = false;
    }

    saveState();
    closeModal("dreamModal");
    renderDashboard();
    showToast(id ? t("toastDreamUpdated") : t("toastDreamAdded"));
  }

  function toggleAchieved(dreamId) {
    const dream = state.dreams.find((d) => d.id === dreamId);
    if (!dream) return;
    if (dream.status === "Achieved") {
      dream.status = "In Progress";
      showToast(t("toastMovedProgress"));
    } else {
      dream.status = "Achieved";
      showToast(t("toastAchieved"));
    }
    saveState();
    renderDashboard();
  }

  function featureDream(dreamId) {
    const dream = state.dreams.find((d) => d.id === dreamId);
    if (!dream) return;
    const willFeature = !dream.featured;
    state.dreams.forEach((d) => {
      d.featured = false;
    });
    dream.featured = willFeature;
    saveState();
    renderDashboard();
    showToast(willFeature ? t("toastFeatured") : t("toastUnfeatured"));
  }

  function confirmDeleteDream(dreamId) {
    const dream = state.dreams.find((d) => d.id === dreamId);
    if (!dream) return;
    const title = getDreamDisplay(dream).title;
    askConfirm(
      t("deleteDreamTitle"),
      t("deleteDreamMsg", { title }),
      async () => {
        state.dreams = state.dreams.filter((d) => d.id !== dreamId);
        await deleteCustomImage(dreamId);
        saveState();
        renderDashboard();
        showToast(t("toastDreamDeleted"));
      }
    );
  }

  async function processSelectedImageFile(file) {
    try {
      const dataUrl = await compressImageFile(file);
      pendingImage = { mode: "upload", dataUrl };
      updateModalImagePreview();
      showToast(t("toastImageReady"));
    } catch (err) {
      showToast(err.message || t("toastImageError"), true);
    }
  }

  // ==================== MY MINDSET CRUD ====================
  function renderBeliefs() {
    const grid = document.getElementById("beliefsGrid");
    const empty = document.getElementById("beliefsEmptyState");

    if (!state.beliefs.length) {
      grid.innerHTML = "";
      empty.hidden = false;
      return;
    }
    empty.hidden = true;

    const sorted = [...state.beliefs].sort((a, b) => Number(b.pinned) - Number(a.pinned));
    grid.innerHTML = sorted
      .map(
        (b, i) => `
        <article class="belief-card${b.pinned ? " is-pinned" : ""}" style="animation-delay:${Math.min(i * 30, 240)}ms">
          <div>
            <div class="belief-quote-mark" aria-hidden="true">“</div>
            <p class="belief-text">${escapeHtml(getBeliefDisplayText(b))}</p>
          </div>
          <div class="belief-footer">
            <span class="pin-label">${b.pinned ? `✦ ${escapeHtml(t("pinnedLabel"))}` : escapeHtml(t("principleLabel"))}</span>
            <div class="belief-actions">
              <button
                type="button"
                class="mini-action${b.pinned ? " is-featured" : ""}"
                data-belief-action="pin"
                data-belief-id="${escapeHtml(b.id)}"
                title="${escapeHtml(b.pinned ? t("toastBeliefUnpinned") : t("pinnedLabel"))}"
                aria-label="${escapeHtml(b.pinned ? t("toastBeliefUnpinned") : t("pinnedLabel"))}"
              >
                <svg viewBox="0 0 24 24" width="14" height="14" fill="${b.pinned ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
                  <polygon points="12 2 15.1 8.3 22 9.3 17 14.1 18.2 21 12 17.7 5.8 21 7 14.1 2 9.3 8.9 8.3 12 2" />
                </svg>
              </button>
              <button
                type="button"
                class="mini-action"
                data-belief-action="edit"
                data-belief-id="${escapeHtml(b.id)}"
                title="${escapeHtml(t("btnEdit"))}"
                aria-label="${escapeHtml(t("btnEdit"))}"
              >
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M12 20h9" />
                  <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                </svg>
              </button>
              <button
                type="button"
                class="mini-action danger"
                data-belief-action="delete"
                data-belief-id="${escapeHtml(b.id)}"
                title="${escapeHtml(t("btnDelete"))}"
                aria-label="${escapeHtml(t("btnDelete"))}"
              >
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="3 6 5 6 21 6" />
                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                </svg>
              </button>
            </div>
          </div>
        </article>`
      )
      .join("");

    grid.querySelectorAll("[data-belief-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.beliefId;
        const action = btn.dataset.beliefAction;
        if (action === "pin") {
          const b = state.beliefs.find((x) => x.id === id);
          if (!b) return;
          b.pinned = !b.pinned;
          saveState();
          renderBeliefs();
          renderMindsetStrip();
          showToast(b.pinned ? t("toastBeliefPinned") : t("toastBeliefUnpinned"));
        } else if (action === "edit") {
          openBeliefModal(id);
        } else if (action === "delete") {
          const b = state.beliefs.find((x) => x.id === id);
          if (!b) return;
          askConfirm(t("deleteBeliefTitle"), t("deleteBeliefMsg", { text: getBeliefDisplayText(b) }), () => {
            state.beliefs = state.beliefs.filter((x) => x.id !== id);
            saveState();
            renderBeliefs();
            renderMindsetStrip();
            showToast(t("toastBeliefDeleted"));
          });
        }
      });
    });
  }

  function openBeliefModal(id = null) {
    const b = id ? state.beliefs.find((x) => x.id === id) : null;
    document.getElementById("beliefModalTitle").textContent = b ? t("beliefModalEdit") : t("beliefModalAdd");
    document.getElementById("beliefIdInput").value = b ? b.id : "";
    document.getElementById("beliefTextInput").value = b ? getBeliefDisplayText(b) : "";
    document.getElementById("beliefPinnedInput").checked = b ? Boolean(b.pinned) : false;
    openModal("beliefModal");
    setTimeout(() => document.getElementById("beliefTextInput").focus(), 60);
  }

  function handleBeliefSubmit(e) {
    e.preventDefault();
    const id = document.getElementById("beliefIdInput").value;
    const text = document.getElementById("beliefTextInput").value.trim();
    const pinned = document.getElementById("beliefPinnedInput").checked;
    if (!text) return;

    if (id) {
      const b = state.beliefs.find((x) => x.id === id);
      if (b) {
        b.text = text;
        b.pinned = pinned;
      }
    } else {
      state.beliefs.unshift({
        id: uid("belief"),
        text,
        pinned,
        createdAt: new Date().toISOString()
      });
    }

    saveState();
    closeModal("beliefModal");
    renderBeliefs();
    renderMindsetStrip();
    showToast(id ? t("toastBeliefUpdated") : t("toastBeliefAdded"));
  }

  // ==================== MY NOTES CRUD ====================
  function renderNotes() {
    const grid = document.getElementById("notesGrid");
    const empty = document.getElementById("notesEmptyState");

    if (!state.notes.length) {
      grid.innerHTML = "";
      empty.hidden = false;
      return;
    }
    empty.hidden = true;

    const sorted = [...state.notes].sort(
      (a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0)
    );
    grid.innerHTML = sorted
      .map((n, i) => {
        const disp = getNoteDisplay(n);
        return `
        <article class="note-card" style="animation-delay:${Math.min(i * 30, 240)}ms">
          <div class="note-header">
            <span class="note-tag">${escapeHtml(getTagLabel(n.tag || "Idea"))}</span>
            <div class="belief-actions">
              <button type="button" class="mini-action" data-note-action="edit" data-note-id="${escapeHtml(n.id)}" title="${escapeHtml(t("btnEdit"))}" aria-label="${escapeHtml(t("btnEdit"))}">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M12 20h9" />
                  <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                </svg>
              </button>
              <button type="button" class="mini-action danger" data-note-action="delete" data-note-id="${escapeHtml(n.id)}" title="${escapeHtml(t("btnDelete"))}" aria-label="${escapeHtml(t("btnDelete"))}">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="3 6 5 6 21 6" />
                  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                </svg>
              </button>
            </div>
          </div>
          <h3 class="note-title">${escapeHtml(disp.title)}</h3>
          <p class="note-content">${escapeHtml(disp.content)}</p>
          <div class="note-footer">
            <span>${escapeHtml(t("updatedPrefix"))} ${escapeHtml(formatDate(n.updatedAt) || t("today"))}</span>
          </div>
        </article>`;
      })
      .join("");

    grid.querySelectorAll("[data-note-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.noteId;
        const action = btn.dataset.noteAction;
        if (action === "edit") {
          openNoteModal(id);
        } else if (action === "delete") {
          const n = state.notes.find((x) => x.id === id);
          if (!n) return;
          askConfirm(t("deleteNoteTitle"), t("deleteNoteMsg", { title: getNoteDisplay(n).title }), () => {
            state.notes = state.notes.filter((x) => x.id !== id);
            saveState();
            renderNotes();
            showToast(t("toastNoteDeleted"));
          });
        }
      });
    });
  }

  function openNoteModal(id = null) {
    const n = id ? state.notes.find((x) => x.id === id) : null;
    const disp = n ? getNoteDisplay(n) : { title: "", content: "" };
    document.getElementById("noteModalTitle").textContent = n ? t("noteModalEdit") : t("noteModalAdd");
    document.getElementById("noteIdInput").value = n ? n.id : "";
    document.getElementById("noteTitleInput").value = n ? disp.title : "";
    document.getElementById("noteTagSelect").value = n ? n.tag || "Idea" : "Idea";
    document.getElementById("noteContentInput").value = n ? disp.content : "";
    openModal("noteModal");
    setTimeout(() => document.getElementById("noteTitleInput").focus(), 60);
  }

  function handleNoteSubmit(e) {
    e.preventDefault();
    const id = document.getElementById("noteIdInput").value;
    const title = document.getElementById("noteTitleInput").value.trim();
    const tag = document.getElementById("noteTagSelect").value;
    const content = document.getElementById("noteContentInput").value.trim();
    if (!title || !content) return;

    if (id) {
      const n = state.notes.find((x) => x.id === id);
      if (n) {
        n.title = title;
        n.tag = tag;
        n.content = content;
        n.updatedAt = new Date().toISOString();
      }
    } else {
      state.notes.unshift({
        id: uid("note"),
        title,
        tag,
        content,
        updatedAt: new Date().toISOString()
      });
    }

    saveState();
    closeModal("noteModal");
    renderNotes();
    showToast(id ? t("toastNoteUpdated") : t("toastNoteSaved"));
  }

  // ==================== EXPORT / IMPORT JSON BACKUP ====================
  function exportBackup() {
    const imagesObj = {};
    customImages.forEach((dataUrl, id) => {
      imagesObj[id] = dataUrl;
    });

    const payload = {
      app: "MY VISION 2027",
      version: 1,
      exportedAt: new Date().toISOString(),
      data: state,
      images: imagesObj
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `my-vision-2027-backup-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(t("toastBackupExported"));
  }

  async function importBackupFile(file) {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const data = parsed && parsed.data ? parsed.data : parsed;

      if (!data || !Array.isArray(data.dreams) || !Array.isArray(data.categories)) {
        throw new Error(t("toastBackupInvalid"));
      }

      askConfirm(
        t("restoreBackupTitle"),
        t("restoreBackupMsg", {
          dreams: data.dreams.length,
          beliefs: data.beliefs?.length || 0,
          notes: data.notes?.length || 0
        }),
        async () => {
          state = {
            version: 1,
            categories: data.categories,
            dreams: data.dreams,
            beliefs: Array.isArray(data.beliefs) ? data.beliefs : [],
            notes: Array.isArray(data.notes) ? data.notes : []
          };
          saveState();

          await clearAllCustomImages();
          if (parsed.images && typeof parsed.images === "object") {
            for (const [id, dataUrl] of Object.entries(parsed.images)) {
              if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/")) {
                await saveCustomImage(id, dataUrl);
              }
            }
          }

          filters = { categoryId: "all", status: "All", search: "" };
          document.getElementById("dreamSearchInput").value = "";
          document.querySelectorAll(".segment").forEach((s) => {
            s.classList.toggle("is-active", s.dataset.status === "All");
          });

          renderDashboard();
          renderBeliefs();
          renderNotes();
          showToast(t("toastBackupRestored"));
        },
        t("btnRestore")
      );
    } catch (err) {
      showToast(err.message || t("toastBackupImportFailed"), true);
    }
  }

  // ==================== PWA INSTALL SUPPORT ====================
  function isStandaloneMode() {
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true
    );
  }

  function isIosDevice() {
    return /iphone|ipad|ipod/i.test(window.navigator.userAgent);
  }

  function updateInstallButtonVisibility() {
    const btn = document.getElementById("installAppBtn");
    if (!btn) return;
    btn.hidden = isStandaloneMode();
  }

  function renderInstallSteps() {
    const box = document.getElementById("installStepsBox");
    const nowBtn = document.getElementById("installPromptNowBtn");
    const noteEl = document.getElementById("installProtocolNote");
    if (!box) return;

    const ios = isIosDevice();
    const heading = ios ? t("installIosHeading") : t("installOtherHeading");
    const steps = ios
      ? [t("installIosStep1"), t("installIosStep2"), t("installIosStep3")]
      : [t("installOtherStep1"), t("installOtherStep2"), t("installOtherStep3")];

    box.innerHTML = `
      <p class="install-steps-heading">${escapeHtml(heading)}</p>
      <ol class="install-steps-list">
        ${steps
          .map(
            (s, i) => `<li><span class="install-step-num">${i + 1}</span><span>${escapeHtml(s)}</span></li>`
          )
          .join("")}
      </ol>
    `;

    if (nowBtn) nowBtn.hidden = !deferredInstallPrompt;
    if (noteEl) noteEl.hidden = window.location.protocol !== "file:";
  }

  async function triggerInstall() {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const { outcome } = await deferredInstallPrompt.userChoice;
      if (outcome === "accepted") {
        deferredInstallPrompt = null;
        closeModal("installModal");
        updateInstallButtonVisibility();
        showToast(t("toastAppInstalled"));
        return;
      }
      deferredInstallPrompt = null;
      renderInstallSteps();
      return;
    }
    renderInstallSteps();
    openModal("installModal");
  }

  function registerServiceWorker() {
    if (!("serviceWorker" in navigator)) return;
    if (window.location.protocol !== "https:" && window.location.protocol !== "http:") return;
    navigator.serviceWorker.register("sw.js").catch(() => {
      // Ignore registration issues silently in restricted contexts
    });
  }

  // ==================== EVENT WIRING ====================
  function bindEvents() {
    // Install App button & events
    document.getElementById("installAppBtn")?.addEventListener("click", triggerInstall);
    document.getElementById("installPromptNowBtn")?.addEventListener("click", triggerInstall);
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      updateInstallButtonVisibility();
      renderInstallSteps();
    });
    window.addEventListener("appinstalled", () => {
      deferredInstallPrompt = null;
      updateInstallButtonVisibility();
      closeModal("installModal");
      showToast(t("toastAppInstalled"));
    });

    // Language toggle
    document.getElementById("langToggleBtn").addEventListener("click", toggleLanguage);

    // View navigation
    document.querySelectorAll(".nav-tab").forEach((tab) => {
      tab.addEventListener("click", () => switchView(tab.dataset.view));
    });
    document.querySelector("[data-view-target='vision']")?.addEventListener("click", (e) => {
      e.preventDefault();
      switchView("vision");
    });
    document.getElementById("heroJumpMindsetBtn").addEventListener("click", () => switchView("mindset"));
    document.getElementById("mindsetStripLink").addEventListener("click", () => switchView("mindset"));

    // Quick add buttons
    document.getElementById("quickAddDreamBtn").addEventListener("click", () => openDreamModal());
    document.getElementById("heroAddDreamBtn").addEventListener("click", () => openDreamModal());
    document.getElementById("emptyAddDreamBtn").addEventListener("click", () => openDreamModal());
    document.getElementById("addBeliefBtn").addEventListener("click", () => openBeliefModal());
    document.getElementById("emptyAddBeliefBtn").addEventListener("click", () => openBeliefModal());
    document.getElementById("addNoteBtn").addEventListener("click", () => openNoteModal());
    document.getElementById("emptyAddNoteBtn").addEventListener("click", () => openNoteModal());

    // Status filter
    document.querySelectorAll(".segment").forEach((seg) => {
      seg.addEventListener("click", () => {
        filters.status = seg.dataset.status;
        document.querySelectorAll(".segment").forEach((s) => {
          s.classList.toggle("is-active", s === seg);
        });
        renderDreamsGrid();
      });
    });

    // Search filter
    document.getElementById("dreamSearchInput").addEventListener("input", (e) => {
      filters.search = e.target.value;
      renderDreamsGrid();
    });

    // Clear filters
    const resetFilters = () => {
      filters = { categoryId: "all", status: "All", search: "" };
      document.getElementById("dreamSearchInput").value = "";
      document.querySelectorAll(".segment").forEach((s) => {
        s.classList.toggle("is-active", s.dataset.status === "All");
      });
      renderCategoryChips();
      renderDreamsGrid();
    };
    document.getElementById("clearFiltersBtn").addEventListener("click", resetFilters);
    document.getElementById("emptyResetFiltersBtn").addEventListener("click", resetFilters);

    // Backup dropdown
    const backupBtn = document.getElementById("backupMenuBtn");
    const backupDropdown = document.getElementById("backupDropdown");
    backupBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = backupDropdown.hidden;
      backupDropdown.hidden = !willOpen;
      backupBtn.setAttribute("aria-expanded", String(willOpen));
    });
    document.addEventListener("click", (e) => {
      if (!e.target.closest(".backup-menu-wrap")) {
        backupDropdown.hidden = true;
        backupBtn.setAttribute("aria-expanded", "false");
      }
    });
    document.getElementById("exportBackupBtn").addEventListener("click", () => {
      backupDropdown.hidden = true;
      exportBackup();
    });
    const importInput = document.getElementById("importFileInput");
    document.getElementById("importBackupBtn").addEventListener("click", () => {
      backupDropdown.hidden = true;
      importInput.value = "";
      importInput.click();
    });
    importInput.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (file) importBackupFile(file);
    });

    // Forms
    document.getElementById("dreamForm").addEventListener("submit", handleDreamSubmit);
    document.getElementById("beliefForm").addEventListener("submit", handleBeliefSubmit);
    document.getElementById("noteForm").addEventListener("submit", handleNoteSubmit);

    // Inline new category creation
    document.getElementById("toggleNewCategoryBtn").addEventListener("click", () => {
      const row = document.getElementById("newCategoryRow");
      row.hidden = !row.hidden;
      if (!row.hidden) document.getElementById("newCategoryInput").focus();
    });
    document.getElementById("saveNewCategoryBtn").addEventListener("click", () => {
      const input = document.getElementById("newCategoryInput");
      const name = input.value.trim();
      if (!name) return;
      const existing = state.categories.find((c) => c.name.toLowerCase() === name.toLowerCase());
      if (existing) {
        populateCategorySelect(existing.id);
      } else {
        const newCat = {
          id: `${slugify(name)}-${Math.random().toString(36).slice(2, 5)}`,
          name,
          image: state.categories[0]?.image || FALLBACK_IMAGE,
          accent: "#2fd08c"
        };
        state.categories.push(newCat);
        saveState();
        populateCategorySelect(newCat.id);
        renderCategoryChips();
        showToast(t("toastCategoryCreated", { name }));
      }
      input.value = "";
      document.getElementById("newCategoryRow").hidden = true;
      updateModalImagePreview();
    });

    // Category select updates default preview image when no custom upload
    document.getElementById("dreamCategorySelect").addEventListener("change", updateModalImagePreview);

    // Image picker + drag & drop
    const fileInput = document.getElementById("dreamImageFile");
    const dropzone = document.getElementById("imageDropzone");
    document.getElementById("chooseImageBtn").addEventListener("click", () => fileInput.click());
    dropzone.addEventListener("click", () => fileInput.click());
    dropzone.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        fileInput.click();
      }
    });
    fileInput.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (file) processSelectedImageFile(file);
    });
    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("is-dragover");
    });
    dropzone.addEventListener("dragleave", () => dropzone.classList.remove("is-dragover"));
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("is-dragover");
      const file = e.dataTransfer?.files?.[0];
      if (file) processSelectedImageFile(file);
    });
    document.getElementById("removeCustomImageBtn").addEventListener("click", () => {
      pendingImage = { mode: "remove", dataUrl: null };
      fileInput.value = "";
      updateModalImagePreview();
    });

    // Close modals
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
      let pressedOnBackdrop = false;
      backdrop.addEventListener("mousedown", (e) => {
        pressedOnBackdrop = e.target === backdrop;
      });
      backdrop.addEventListener("click", (e) => {
        if (pressedOnBackdrop && e.target === backdrop) closeModal(backdrop.id);
        pressedOnBackdrop = false;
      });
    });

    // Confirm dialog
    document.getElementById("confirmCancelBtn").addEventListener("click", () => {
      confirmCallback = null;
      closeModal("confirmModal");
    });
    document.getElementById("confirmAcceptBtn").addEventListener("click", () => {
      const cb = confirmCallback;
      confirmCallback = null;
      closeModal("confirmModal");
      if (cb) cb();
    });

    // Escape closes top modal
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        const openModals = Array.from(document.querySelectorAll(".modal-backdrop:not([hidden])"));
        if (openModals.length) {
          closeModal(openModals[openModals.length - 1].id);
        }
      }
    });
  }

  // ==================== INIT ====================
  async function init() {
    await loadAllCustomImages();
    bindEvents();
    updateInstallButtonVisibility();
    applyLanguage();
    registerServiceWorker();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
