"use strict";

(() => {
  const panel = document.querySelector("#vcnv-panel");
  const lobby = document.querySelector("#app");
  const dailyPanel = document.querySelector("#daily-panel");
  const tangTocPanel = document.querySelector("#tangtoc-panel");
  const announcement = document.querySelector("#announcement");
  if (!panel || !lobby) return;

  const engine = globalThis.vcnvEngine;
  const dataset = globalThis.VCNV_DATA;
  const matches = Array.isArray(dataset?.matches) ? dataset.matches : [];
  const { PHASES } = engine ?? { PHASES: {} };

  const seasonFilters = [
    { id: "all", label: "Tất cả (O17–O26)" },
    { id: "o17-o21", label: "O17–O21" },
    { id: "o22-o26", label: "O22–O26" }
  ];
  const recentStorageKey = "olympia-vcnv-recent-v1";
  const maxRecent = 24;
  const maxListedMatches = 60;

  // Broadcast pacing (ms)
  const PICK_ROW_MS = 7000;
  const WRONG_OVERLAY_MS = 5000;
  const CORRECT_OVERLAY_MS = 3000;
  const OBSERVE_IMAGE_MS = 5000;
  const FALLBACK_CUE_MS = 1400;

  let active = false;
  let sessionCount = 1;
  let selectMode = "random";
  let seasonFilter = "all";
  let onlyWithImage = true;
  let searchQuery = "";
  let selectedManualIds = [];
  let session = null;
  let rafId = 0;
  let uiStepTimer = 0;
  let cueFallbackTimer = 0;
  let uiStepInterval = 0;
  let uiStepDeadlineMs = 0;
  let audioFallbackTimer = 0;
  let audioWatchdogTimer = 0;
  let audioAttemptId = 0;
  let interruptedCueContinue = null;
  let cueHandle = null;
  let trackWaitHandle = null;
  let flowToken = 0;

  // UI sub-step controlling broadcast choreography over vcnvEngine phases:
  // "none" | "intro" | "pick_row" | "row_choose" | "row_question" |
  // "row_audio_wait" | "answering" | "answer_tail" | "answer_showing" |
  // "reveal_wrong" | "reveal_correct" | "observe_reveal" |
  // "buzz_modal" | "buzz_wrong_alert" | "round_end" | "summary"
  let uiStep = "none";
  let pickingOrder = null;
  let renderedRound = -1;
  let rowsShowPlayed = false;
  let revealedPiecesOverride = null;
  let hiddenImageRevealOrder = null; // Hide newly opened piece until PictureReveal plays
  let hiddenRowFillOrder = null;     // Hide newly solved row letters until PictureReveal plays
  let hiddenScoreBonus = 0;          // Hide newly earned row points until verdict overlay
  let buzzResolvedRow = false;       // True if buzzCnv expired/resolved an answering row
  let pendingWrongBuzzInfo = null;
  let pausedSubStep = null;
  let pausedSubRemainingMs = 0;
  let savedRowDraft = "";
  let savedRowOrder = null;

  let rowAudio = null;
  let audioState = "idle"; // "idle" | "playing" | "paused" | "blocked" | "error" | "muted"
  let audioInterrupted = false;
  let recentIds = readRecentIds();

  const safe = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);

  const safeCount = value => {
    const n = Number(value);
    return Number.isSafeInteger(n) && n >= 0 ? n : 0;
  };

  const safeUrl = url => {
    const raw = String(url ?? "").trim();
    return /^https?:\/\//i.test(raw) ? raw : "";
  };

  function readRecentIds() {
    try {
      const parsed = JSON.parse(localStorage.getItem(recentStorageKey) ?? "[]");
      return Array.isArray(parsed) ? parsed.filter(id => typeof id === "string").slice(-maxRecent) : [];
    } catch {
      return [];
    }
  }

  function rememberMatches(picked) {
    const ids = picked.map(m => m.id).filter(Boolean);
    recentIds = [...recentIds.filter(id => !ids.includes(id)), ...ids].slice(-maxRecent);
    try { localStorage.setItem(recentStorageKey, JSON.stringify(recentIds)); } catch {}
  }

  function announce(text) {
    if (announcement) announcement.textContent = text;
  }

  function clearAudioTimers() {
    if (audioFallbackTimer) { clearTimeout(audioFallbackTimer); audioFallbackTimer = 0; }
    if (audioWatchdogTimer) { clearTimeout(audioWatchdogTimer); audioWatchdogTimer = 0; }
  }

  function clearTimers({ keepSound = false } = {}) {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    if (uiStepTimer) { clearTimeout(uiStepTimer); uiStepTimer = 0; }
    if (cueFallbackTimer) { clearTimeout(cueFallbackTimer); cueFallbackTimer = 0; }
    if (uiStepInterval) { clearInterval(uiStepInterval); uiStepInterval = 0; }
    clearAudioTimers();
    interruptedCueContinue = null;
    if (trackWaitHandle) {
      const h = trackWaitHandle;
      trackWaitHandle = null;
      h.cancel();
    }
    if (cueHandle) {
      const h = cueHandle;
      cueHandle = null;
      h.cancel();
    }
    if (!keepSound) gameSound?.stop?.();
  }

  function detachRowAudioHandlers() {
    audioAttemptId++;
    clearAudioTimers();
    if (rowAudio) {
      rowAudio.onended = null;
      rowAudio.onerror = null;
    }
  }

  function stopRowAudio() {
    detachRowAudioHandlers();
    if (rowAudio) {
      try {
        rowAudio.pause();
        rowAudio.removeAttribute("src");
        rowAudio.load();
      } catch {}
    }
    audioState = "idle";
    audioInterrupted = false;
  }

  function ensureAudioElement() {
    if (!rowAudio) {
      rowAudio = new Audio();
      rowAudio.preload = "auto";
      rowAudio.addEventListener("playing", () => {
        audioState = rowAudio.muted ? "muted" : "playing";
        updateAudioBadge();
      });
    }
    return rowAudio;
  }

  function pauseRowAudio() {
    if (!rowAudio || !rowAudio.getAttribute("src") || rowAudio.paused || rowAudio.ended) return;
    try { rowAudio.pause(); } catch {}
    audioInterrupted = true;
    audioState = "paused";
    updateAudioBadge();
  }

  function updateAudioBadge() {
    const badge = panel.querySelector("#vcnv-audio-badge");
    if (!badge) return;
    badge.dataset.state = audioState;
    const label = badge.querySelector("span");
    if (!label) return;
    if (audioState === "playing") label.textContent = "Đang phát âm thanh câu hỏi…";
    else if (audioState === "paused") label.textContent = "Âm thanh tạm dừng";
    else if (audioState === "muted") label.textContent = "Âm thanh web đang tắt";
    else if (audioState === "blocked") label.textContent = "Chạm để nghe câu hỏi";
    else if (audioState === "error") label.textContent = "Không tải được âm thanh";
    else label.textContent = "Câu hỏi âm thanh";
  }

  function playQuestionAudioAndWait(url, token, onDone, { resume = false } = {}) {
    const valid = safeUrl(url);
    if (!valid) {
      onDone();
      return;
    }
    clearAudioTimers();
    const attempt = ++audioAttemptId;
    let finished = false;
    const isCurrent = () => !finished && flowToken === token && audioAttemptId === attempt;
    const finishOnce = () => {
      if (!isCurrent()) return;
      finished = true;
      clearAudioTimers();
      if (rowAudio) {
        rowAudio.onended = null;
        rowAudio.onerror = null;
      }
      audioState = "idle";
      audioInterrupted = false;
      updateAudioBadge();
      onDone();
    };
    const audio = ensureAudioElement();
    audio.muted = !(gameSound?.isEnabled?.() ?? true);
    if (!resume || audio.getAttribute("src") !== valid) {
      audio.src = valid;
    }
    audio.onended = finishOnce;
    audio.onerror = () => {
      if (!isCurrent()) return;
      clearAudioTimers();
      audioState = "error";
      updateAudioBadge();
      audioFallbackTimer = setTimeout(finishOnce, 700);
    };
    // Cancellable stall watchdog so a hung audio CDN never freezes the round.
    audioWatchdogTimer = setTimeout(() => {
      if (!isCurrent()) return;
      if (audio.paused && audio.readyState < 2 && !document.hidden) {
        audioState = "error";
        updateAudioBadge();
        finishOnce();
      }
    }, 10000);
    audioState = audio.muted ? "muted" : "playing";
    const p = audio.play();
    if (p && typeof p.catch === "function") {
      p.catch(err => {
        if (err?.name === "AbortError" || !isCurrent()) return;
        clearAudioTimers();
        audioState = err?.name === "NotAllowedError" ? "blocked" : "error";
        updateAudioBadge();
        if (err?.name !== "NotAllowedError") {
          audioFallbackTimer = setTimeout(finishOnce, 700);
        }
      });
    }
    updateAudioBadge();
  }

  function playCue(cue, token, onDone, { fallbackMs = FALLBACK_CUE_MS, watchdogMs = 12000 } = {}) {
    if (cueFallbackTimer) { clearTimeout(cueFallbackTimer); cueFallbackTimer = 0; }
    if (cueHandle) {
      const h = cueHandle;
      cueHandle = null;
      h.cancel();
    }
    interruptedCueContinue = null;
    let done = false;
    const finish = () => {
      if (done || flowToken !== token) return;
      done = true;
      if (cueFallbackTimer) { clearTimeout(cueFallbackTimer); cueFallbackTimer = 0; }
      cueHandle = null;
      interruptedCueContinue = null;
      onDone?.();
    };
    const scheduleFallback = ms => {
      if (ms <= 0) {
        finish();
        return;
      }
      cueFallbackTimer = setTimeout(() => {
        cueFallbackTimer = 0;
        finish();
      }, ms);
    };
    if (!gameSound?.playVcnvCue) {
      scheduleFallback(fallbackMs);
      return;
    }
    cueHandle = gameSound.playVcnvCue(cue, {
      watchdogMs,
      onEnded: ({ played }) => {
        if (played) finish();
        else scheduleFallback(fallbackMs);
      },
      onInterrupted: () => {
        if (flowToken !== token) return;
        if (document.hidden) {
          interruptedCueContinue = finish;
        } else {
          scheduleFallback(fallbackMs <= 0 ? 0 : 400);
        }
      }
    });
  }

  function waitMinAndCue(cue, minMs, token, onDone, { watchdogMs = 15000 } = {}) {
    let minDone = minMs <= 0;
    let cueDone = false;
    let done = false;
    const tryFinish = () => {
      if (done || !minDone || !cueDone || flowToken !== token || !active || !session) return;
      done = true;
      onDone();
    };
    if (!minDone) {
      uiStepTimer = setTimeout(() => {
        uiStepTimer = 0;
        minDone = true;
        tryFinish();
      }, minMs);
    }
    playCue(cue, token, () => {
      cueDone = true;
      tryFinish();
    }, { fallbackMs: 0, watchdogMs });
  }

  document.addEventListener("olympia:sound", event => {
    if (!rowAudio || !rowAudio.getAttribute("src")) return;
    const enabled = Boolean(event.detail?.enabled);
    rowAudio.muted = !enabled;
    if (!rowAudio.paused) {
      audioState = enabled ? "playing" : "muted";
      updateAudioBadge();
    }
  });

  function cleanup() {
    flowToken++;
    clearTimers();
    stopRowAudio();
    uiStep = "none";
    pickingOrder = null;
    renderedRound = -1;
    rowsShowPlayed = false;
    hiddenImageRevealOrder = null;
    hiddenRowFillOrder = null;
    hiddenScoreBonus = 0;
    buzzResolvedRow = false;
    revealedPiecesOverride = null;
    pendingWrongBuzzInfo = null;
    pausedSubStep = null;
    pausedSubRemainingMs = 0;
    savedRowDraft = "";
    savedRowOrder = null;
  }

  function isPlaying() {
    if (!active || !session) return false;
    return session.getSnapshot(performance.now()).phase !== PHASES.SESSION_ENDED;
  }

  function isAudioPlaying() {
    return Boolean(active && rowAudio && rowAudio.getAttribute("src") && !rowAudio.paused && !rowAudio.ended);
  }

  globalThis.vcnvUI = { isPlaying, isAudioPlaying };

  function syncNav(isVcnv) {
    const navBtn = document.querySelector('[data-nav="vcnv"]');
    if (navBtn) {
      if (isVcnv) navBtn.setAttribute("aria-current", "page");
      else navBtn.removeAttribute("aria-current");
    }
  }

  function open() {
    cleanup();
    active = true;
    session = null;
    lobby.hidden = true;
    if (dailyPanel) dailyPanel.hidden = true;
    if (tangTocPanel) tangTocPanel.hidden = true;
    panel.hidden = false;
    document.body.dataset.vcnv = "true";
    document.body.dataset.mode = "vcnv";
    syncNav(true);
    gameSound?.prepare?.("vcnv");
    if (!engine || !matches.length) {
      panel.innerHTML = `<section class="stage">
        <button class="button quiet" type="button" data-action="home">Trang chủ</button>
        <div class="stage-head"><div><div class="eyebrow">Vượt chướng ngại vật</div><h1 tabindex="-1">Chưa tải được dữ liệu</h1></div></div>
        <div class="panel setup-card"><p>Không tìm thấy ngân hàng đề VCNV hoặc bộ máy chấm điểm. Hãy tải lại trang.</p></div>
      </section>`;
      return;
    }
    renderConfig();
    panel.querySelector("h1")?.focus({ preventScroll: true });
  }

  function close({ showLobby = true } = {}) {
    if (!active && panel.hidden) return;
    cleanup();
    active = false;
    session = null;
    panel.hidden = true;
    panel.innerHTML = "";
    delete document.body.dataset.vcnv;
    syncNav(false);
    if (showLobby) lobby.hidden = false;
  }

  document.addEventListener("olympia:navigate", event => {
    const dest = event.detail;
    if (dest === "vcnv") open();
    else if (active) {
      const openingOther = dest === "tangtoc" || (dest === "account" && dailyPanel && !dailyPanel.hidden);
      close({ showLobby: !openingOther });
    }
  });

  document.addEventListener("click", event => {
    if (event.target.closest('[data-action="daily"]') && active) close({ showLobby: false });
  });

  document.addEventListener("visibilitychange", () => {
    if (!active) return;
    if (document.hidden) {
      if (rowAudio && !rowAudio.paused) pauseRowAudio();
      return;
    }
    if (interruptedCueContinue) {
      const fn = interruptedCueContinue;
      interruptedCueContinue = null;
      fn();
      return;
    }
    if (uiStep === "row_audio_wait" && audioInterrupted && session) {
      const snap = session.getSnapshot(performance.now());
      if (snap.activeRow?.hasAudio) {
        audioInterrupted = false;
        playQuestionAudioAndWait(snap.activeRow.audioUrl, flowToken, () => startAnswering15s(), { resume: true });
      }
    }
  });

  function bindImageFallback(imgEl) {
    if (!imgEl || !imgEl.dataset.fallback) return;
    let used = false;
    imgEl.addEventListener("error", () => {
      if (!used) {
        used = true;
        imgEl.src = imgEl.dataset.fallback;
      }
    });
  }

  // ========== CONFIG SCREEN ==========
  function filteredMatches() {
    const byFilter = engine.filterMatches(matches, { seasonFilter, onlyWithImage });
    const trimmed = searchQuery.trim();
    if (!trimmed) return byFilter;
    const norm = engine.normalizeAnswer(trimmed);
    const compact = engine.compactMatchKey(trimmed);
    return byFilter.filter(m => {
      const code = engine.normalizeAnswer(m.matchCode);
      const id = engine.normalizeAnswer(m.id);
      return code.includes(norm) || id.includes(norm) ||
        (compact && (engine.compactMatchKey(m.matchCode).includes(compact) || engine.compactMatchKey(m.id).includes(compact)));
    });
  }

  function manualListHtml() {
    const list = filteredMatches();
    if (!list.length) return `<p class="vcnv-empty">Không tìm thấy trận đấu phù hợp với bộ lọc hiện tại.</p>`;
    const shown = list.slice(0, maxListedMatches);
    const more = list.length - shown.length;
    return `<p class="vcnv-list-meta">Tìm thấy <strong>${list.length}</strong> trận${more > 0 ? ` · Đang hiển thị ${shown.length} trận đầu, gõ mã trận để lọc nhanh.` : ""}</p>
      <div class="vcnv-match-grid" role="list">
        ${shown.map(m => {
          const picked = selectedManualIds.includes(m.id);
          return `<button class="vcnv-match-card ${picked ? "is-selected" : ""}" type="button" role="listitem" data-vcnv-action="toggle-manual" data-match-id="${safe(m.id)}" aria-pressed="${picked}">
            <span class="vcnv-match-code">${safe(m.matchCode)}</span>
            <span class="vcnv-match-meta">
              <span class="tt-season-pill">${safe(m.seasonLabel)}</span>
              <span class="tt-dur-pill">${safeCount(m.cnvCharCount)} ${m.cnvHasDigits ? "KT" : "CC"}</span>
              ${m.hasImage ? `<span class="vcnv-pill-img">Có ảnh</span>` : `<span class="vcnv-pill-noimg">Chưa ảnh</span>`}
            </span>
          </button>`;
        }).join("")}
      </div>`;
  }

  function selectedPillsHtml() {
    if (!selectedManualIds.length) {
      return `<p class="vcnv-selected-hint">Chọn đủ <strong>${sessionCount}</strong> trận (${selectedManualIds.length}/${sessionCount}).</p>`;
    }
    return `<div class="vcnv-selected-row">
      <span class="vcnv-selected-label">Đã chọn (${selectedManualIds.length}/${sessionCount}):</span>
      ${selectedManualIds.map(id => {
        const match = matches.find(m => m.id === id);
        if (!match) return "";
        return `<button class="vcnv-selected-chip" type="button" data-vcnv-action="toggle-manual" data-match-id="${safe(id)}" title="Bỏ chọn">${safe(match.matchCode)} ×</button>`;
      }).join("")}
    </div>`;
  }

  function renderConfig() {
    cleanup();
    session = null;
    const poolCount = engine.filterMatches(matches, { seasonFilter, onlyWithImage }).length;
    const totalWithImg = dataset?.stats?.withImage ?? 500;
    const totalNoImg = dataset?.stats?.withoutImage ?? 20;
    const canStartRandom = poolCount >= sessionCount;
    const canStartManual = selectedManualIds.length === sessionCount;

    panel.innerHTML = `<section class="stage vcnv-stage">
      <button class="button quiet" type="button" data-action="home">Trang chủ</button>
      <div class="stage-head">
        <div>
          <div class="eyebrow">Phần thi 2 · Olympia Training LOC</div>
          <h1 tabindex="-1">Vượt chướng ngại vật</h1>
        </div>
      </div>
      <div class="panel setup-card vcnv-setup">
        <div class="vcnv-config-row">
          <div>
            <h2>Số lượng Chướng ngại vật</h2>
            <p class="vcnv-sub">Chơi liên tiếp 1, 2 hoặc 3 CNV trong một phiên.</p>
          </div>
          <div class="vcnv-seg-group" role="group" aria-label="Số lượng CNV">
            ${[1, 2, 3].map(n => `<button class="tt-filter-chip" type="button" data-vcnv-action="set-count" data-count="${n}" aria-pressed="${sessionCount === n}">${n} CNV</button>`).join("")}
          </div>
        </div>

        <div class="vcnv-config-row">
          <div>
            <h2>Cách chọn đề</h2>
            <p class="vcnv-sub">Bốc ngẫu nhiên không trùng hoặc chọn đích danh mã trận.</p>
          </div>
          <div class="vcnv-seg-group" role="group" aria-label="Cách chọn đề">
            <button class="tt-filter-chip" type="button" data-vcnv-action="set-mode" data-mode="random" aria-pressed="${selectMode === "random"}">Random</button>
            <button class="tt-filter-chip" type="button" data-vcnv-action="set-mode" data-mode="manual" aria-pressed="${selectMode === "manual"}">Chọn mã trận</button>
          </div>
        </div>

        <div class="vcnv-controls">
          <div class="tt-filters" role="group" aria-label="Lọc theo mùa">
            ${seasonFilters.map(item => `<button class="tt-filter-chip" type="button" data-vcnv-action="filter-season" data-season="${item.id}" aria-pressed="${item.id === seasonFilter}">${safe(item.label)}</button>`).join("")}
          </div>
          <label class="vcnv-img-toggle">
            <input type="checkbox" id="vcnv-only-image" ${onlyWithImage ? "checked" : ""}>
            <span>Chỉ lấy trận có hình ảnh</span>
          </label>
        </div>

        ${selectMode === "random" ? `
          <div class="vcnv-random-box">
            <p>Kho đề phù hợp: <strong>${poolCount}</strong> trận (${totalWithImg} trận có ảnh · ${totalNoImg} trận đang chờ bổ sung ảnh).</p>
            <button class="button primary" type="button" data-vcnv-action="start-random" ${canStartRandom ? "" : "disabled"}>Bắt đầu phiên ${sessionCount} CNV</button>
          </div>
        ` : `
          <div class="vcnv-manual-box">
            <form class="tt-search-form" id="vcnv-search-form" autocomplete="off">
              <label for="vcnv-search-input" class="sr-only">Tìm mã trận VCNV</label>
              <input id="vcnv-search-input" type="search" value="${safe(searchQuery)}" placeholder="Tìm mã trận (VD: 111 - O17, 111 - O22)…">
            </form>
            <div id="vcnv-selected-wrap">${selectedPillsHtml()}</div>
            <div id="vcnv-match-results">${manualListHtml()}</div>
            <div class="vcnv-start-row">
              <button class="button primary" type="button" data-vcnv-action="start-manual" ${canStartManual ? "" : "disabled"}>Bắt đầu với ${sessionCount} trận đã chọn</button>
            </div>
          </div>
        `}
      </div>
    </section>`;
  }

  // ========== BROADCAST FLOW CHOREOGRAPHY ==========
  function startSession(picked) {
    if (!picked?.length) return;
    cleanup();
    rememberMatches(picked);
    gameSound?.prepare?.("vcnv");
    session = engine.createVcnvSession(picked);
    beginRoundIntro();
  }

  function beginRoundIntro() {
    clearTimers();
    stopRowAudio();
    const token = ++flowToken;
    uiStep = "intro";
    pickingOrder = null;
    rowsShowPlayed = false;
    hiddenImageRevealOrder = null;
    hiddenRowFillOrder = null;
    hiddenScoreBonus = 0;
    buzzResolvedRow = false;
    revealedPiecesOverride = null;
    pendingWrongBuzzInfo = null;
    savedRowDraft = "";
    savedRowOrder = null;
    renderStage(true);
    playCue("startRound", token, () => beginRowPick(false), { watchdogMs: 16000 });
  }

  function beginRowPick(resumeRemaining = false) {
    if (!active || !session) return;
    const snap = session.getSnapshot(performance.now());
    if (snap.phase !== PHASES.IDLE) return;
    const nextAuto = snap.nextAutoRowOrder;
    if (!nextAuto) {
      // All 5 rows resolved and not disqualified -> let player buzz final 20đ or end
      clearTimers({ keepSound: false });
      uiStep = "none";
      renderStage();
      return;
    }

    clearTimers({ keepSound: false });
    const token = ++flowToken;
    uiStep = "pick_row";
    const dur = resumeRemaining && pausedSubRemainingMs > 0 ? pausedSubRemainingMs : PICK_ROW_MS;
    pausedSubRemainingMs = 0;
    uiStepDeadlineMs = performance.now() + dur;
    renderStage();
    if (!resumeRemaining && !rowsShowPlayed) {
      rowsShowPlayed = true;
      cueHandle = gameSound?.playVcnvCue?.("rowsShow", { watchdogMs: 18000 }) ?? null;
    }
    startUiCountdown("vcnv-pick-clock", "vcnv-pick-fill", dur, () => {
      if (flowToken !== token || uiStep !== "pick_row") return;
      chooseRow(session.getNextAutoRowOrder());
    });
  }

  function chooseRow(order) {
    if (!active || !session || !order) return;
    const snap = session.getSnapshot(performance.now());
    if (snap.phase !== PHASES.IDLE) return;
    if (order === 5 && !snap.canOpenCenter) return;
    const st = snap.rowStates[order - 1];
    if (!st || st.resolved) return;

    clearTimers();
    const token = ++flowToken;
    pickingOrder = order;
    uiStep = "row_choose";
    renderStage();

    // Pre-unlock audio element inside user click gesture for iOS/mobile!
    const targetRow = order === 5 ? snap.match.center : snap.match.rows[order - 1];
    if (targetRow?.hasAudio) {
      const audio = ensureAudioElement();
      audio.muted = !(gameSound?.isEnabled?.() ?? true);
      audio.src = safeUrl(targetRow.audioUrl);
      try { audio.load(); } catch {}
    }

    playCue("rowChoose", token, () => beginRowQuestion(order));
  }

  function beginRowQuestion(order) {
    if (!active || !session) return;
    const nowMs = performance.now();
    const res = session.selectRow(order, nowMs);
    if (!res.accepted) {
      beginRowPick(false);
      return;
    }
    pickingOrder = null;
    session.setReadingHold(true, nowMs);
    const token = ++flowToken;
    uiStep = "row_question";
    savedRowDraft = "";
    savedRowOrder = null;
    renderStage();

    playCue("rowQuestionShow", token, () => {
      if (flowToken !== token || !active || !session) return;
      const snap = session.getSnapshot(performance.now());
      if (snap.phase !== PHASES.READING_QUESTION) return;
      if (snap.activeRow?.hasAudio) {
        uiStep = "row_audio_wait";
        renderStage();
        playQuestionAudioAndWait(snap.activeRow.audioUrl, token, () => {
          startAnswering15s();
        });
      } else {
        startAnswering15s();
      }
    });
  }

  function startAnswering15s() {
    if (!active || !session) return;
    const nowMs = performance.now();
    // Always release hold and force-start full 15s answering window!
    session.finishReading(nowMs, { force: true });
    clearTimers();
    detachRowAudioHandlers();
    const token = ++flowToken;
    uiStep = "answering";
    renderStage();
    gameSound?.startVcnv15s?.(nowMs + engine.ROW_ANSWER_SEC * 1000, 0);
    startEngineTicker(token);
  }

  function startEngineTicker(token) {
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    const loop = nowMs => {
      if (flowToken !== token || !active || !session) return;
      const snap = session.tick(nowMs);
      updateLiveClocks(snap);
      if (uiStep === "answering" && snap.phase === PHASES.REVEALING_ROW) {
        beginAnswerTailAndShow();
        return;
      }
      if (uiStep === "buzz_modal" && snap.phase !== PHASES.BUZZING_CNV) {
        handleBuzzResolved(snap);
        return;
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
  }

  function beginAnswerTailAndShow() {
    if (!active || !session) return;
    stopRowAudio();
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    const snap = session.getSnapshot(performance.now());
    const res = snap.lastRowResult;
    // Hide newly solved row letters, opened image piece, AND bonus points until verdict/PictureReveal!
    if (res && res.correct) {
      hiddenImageRevealOrder = res.order;
      hiddenRowFillOrder = res.order;
      hiddenScoreBonus = res.points;
    }
    const token = ++flowToken;
    uiStep = "answer_tail";
    renderStage();
    const goShow = () => {
      if (flowToken !== token || !active || !session) return;
      beginAnswerShowing();
    };
    if (gameSound?.waitForTrackEnd) {
      trackWaitHandle = gameSound.waitForTrackEnd(({ waited }) => {
        trackWaitHandle = null;
        if (waited) goShow();
        else uiStepTimer = setTimeout(goShow, 400);
      }, { maxWaitMs: 5000 });
    } else {
      uiStepTimer = setTimeout(goShow, 400);
    }
  }

  function beginAnswerShowing() {
    if (!active || !session) return;
    clearTimers();
    const token = ++flowToken;
    uiStep = "answer_showing";
    renderStage();
    playCue("answerShowing", token, () => beginRowOutcomeReveal());
  }

  function beginRowOutcomeReveal() {
    if (!active || !session) return;
    const snap = session.getSnapshot(performance.now());
    const res = snap.lastRowResult;
    if (!res) return;
    clearTimers();
    const token = ++flowToken;
    if (res.correct) {
      // Keep row letters & image piece concealed until PictureReveal; now show the +10đ score on verdict!
      hiddenImageRevealOrder = res.order;
      hiddenRowFillOrder = res.order;
      hiddenScoreBonus = 0;
      uiStep = "reveal_correct";
      renderStage();
      waitMinAndCue("correctRow", CORRECT_OVERLAY_MS, token, () => {
        beginPictureRevealAndObserve();
      }, { watchdogMs: 15000 });
    } else {
      uiStep = "reveal_wrong";
      renderStage();
      waitMinAndCue("wrongRow", WRONG_OVERLAY_MS, token, () => {
        finishRowRevealAndContinue();
      }, { watchdogMs: 15000 });
    }
  }

  function beginPictureRevealAndObserve(resumeRemaining = false) {
    if (!active || !session) return;
    clearTimers();
    const token = ++flowToken;
    hiddenImageRevealOrder = null;
    hiddenRowFillOrder = null;
    uiStep = "observe_reveal";
    const dur = resumeRemaining && pausedSubRemainingMs > 0 ? pausedSubRemainingMs : OBSERVE_IMAGE_MS;
    pausedSubRemainingMs = 0;
    uiStepDeadlineMs = 0;
    renderStage();
    const startObserveCountdown = () => {
      if (flowToken !== token || !active || !session || uiStep !== "observe_reveal") return;
      uiStepDeadlineMs = performance.now() + dur;
      startUiCountdown("vcnv-observe-clock", "vcnv-observe-fill", dur, () => {
        if (flowToken !== token || uiStep !== "observe_reveal") return;
        finishRowRevealAndContinue();
      });
    };
    if (!resumeRemaining) {
      playCue("pictureReveal", token, startObserveCountdown, { fallbackMs: 0, watchdogMs: 8000 });
    } else {
      startObserveCountdown();
    }
  }

  function finishRowRevealAndContinue() {
    if (!active || !session) return;
    clearTimers();
    hiddenImageRevealOrder = null;
    hiddenRowFillOrder = null;
    hiddenScoreBonus = 0;
    session.dismissRowReveal();
    const snap = session.getSnapshot(performance.now());
    if (snap.phase === PHASES.ROUND_ENDED) {
      uiStep = "round_end";
      renderStage();
      return;
    }
    beginRowPick(false);
  }

  function startUiCountdown(clockId, fillId, durationMs, onDone) {
    if (uiStepInterval) { clearInterval(uiStepInterval); uiStepInterval = 0; }
    const tick = () => {
      const rem = Math.max(0, uiStepDeadlineMs - performance.now());
      const clock = panel.querySelector("#" + clockId);
      const fill = panel.querySelector("#" + fillId);
      if (clock) clock.textContent = `${Math.ceil(rem / 1000)}s`;
      if (fill) fill.style.transform = `scaleX(${Math.min(1, rem / Math.max(1, durationMs))})`;
      if (rem <= 0) {
        clearInterval(uiStepInterval);
        uiStepInterval = 0;
        onDone();
      }
    };
    tick();
    uiStepInterval = setInterval(tick, 80);
  }

  function triggerBuzz() {
    if (!active || !session) return;
    const snapBefore = session.getSnapshot(performance.now());
    if (!snapBefore.canBuzz) return;

    // Remember UI step & remaining countdown so wrong buzz can resume cleanly.
    pausedSubStep = uiStep;
    pausedSubRemainingMs = (uiStep === "pick_row" || uiStep === "observe_reveal")
      ? (uiStep === "observe_reveal" && uiStepDeadlineMs === 0
          ? OBSERVE_IMAGE_MS
          : Math.max(0, uiStepDeadlineMs - performance.now()))
      : 0;
    const prevResolved = snapBefore.resolvedRounds;
    const rowInput = panel.querySelector("#vcnv-row-answer");
    if (snapBefore.phase === PHASES.ANSWERING_ROW && rowInput) {
      savedRowDraft = rowInput.value;
      savedRowOrder = snapBefore.activeRowOrder;
    }

    const res = session.buzzCnv(performance.now());
    if (!res.accepted) return;
    const snapAfter = session.getSnapshot(performance.now());
    // Detect if buzzCnv auto-expired the answering row at the exact deadline.
    buzzResolvedRow = snapBefore.phase === PHASES.ANSWERING_ROW && snapAfter.resolvedRounds > prevResolved;
    if (buzzResolvedRow && snapAfter.lastRowResult?.correct) {
      hiddenImageRevealOrder = snapAfter.lastRowResult.order;
      hiddenRowFillOrder = snapAfter.lastRowResult.order;
      hiddenScoreBonus = snapAfter.lastRowResult.points;
    }
    clearTimers();
    pauseRowAudio();
    const token = ++flowToken;
    uiStep = "buzz_modal";
    renderStage();
    gameSound?.playVcnvCue?.("obstacleGrant", { watchdogMs: 6000 });
    startEngineTicker(token);
  }

  function handleBuzzResolved(snap) {
    clearTimers();
    const token = ++flowToken;
    if (snap.cnvSolved) {
      stopRowAudio();
      hiddenImageRevealOrder = null;
      hiddenRowFillOrder = null;
      hiddenScoreBonus = 0;
      buzzResolvedRow = false;
      uiStep = "round_end";
      renderStage();
      gameSound?.playVcnvCue?.("correctObstacle", { watchdogMs: 12000 });
      return;
    }

    // Pause row answering clock during the 3.2s wrong-buzz alert so player loses zero row time!
    if (snap.phase === PHASES.ANSWERING_ROW) {
      session.pauseAnswer(performance.now());
    }
    pendingWrongBuzzInfo = snap.lastBuzzResult;
    uiStep = "buzz_wrong_alert";
    renderStage();
    waitMinAndCue("wrongRow", 3200, token, () => {
      pendingWrongBuzzInfo = null;
      resumeAfterWrongBuzz();
    }, { watchdogMs: 15000 });
  }

  function resumeAfterWrongBuzz() {
    if (!active || !session) return;
    const nowMs = performance.now();
    session.resumeAnswer(nowMs);
    const snap = session.getSnapshot(nowMs);
    if (snap.phase === PHASES.ROUND_ENDED) {
      stopRowAudio();
      uiStep = "round_end";
      renderStage();
      return;
    }
    const prev = pausedSubStep;
    pausedSubStep = null;

    if (buzzResolvedRow) {
      buzzResolvedRow = false;
      beginAnswerTailAndShow();
      return;
    }
    if (snap.phase === PHASES.ANSWERING_ROW) {
      const token = ++flowToken;
      uiStep = "answering";
      renderStage();
      const remMs = snap.answerRemainingMs;
      gameSound?.startVcnv15s?.(nowMs + remMs, engine.ROW_ANSWER_SEC - remMs / 1000);
      startEngineTicker(token);
      return;
    }
    if (prev === "row_choose" && pickingOrder) {
      chooseRow(pickingOrder);
      return;
    }
    if (snap.phase === PHASES.READING_QUESTION) {
      const token = ++flowToken;
      if (prev === "row_question") {
        uiStep = "row_question";
        renderStage();
        playCue("rowQuestionShow", token, () => {
          if (flowToken !== token || !active || !session) return;
          const s = session.getSnapshot(performance.now());
          if (s.activeRow?.hasAudio) {
            uiStep = "row_audio_wait";
            renderStage();
            playQuestionAudioAndWait(s.activeRow.audioUrl, token, () => startAnswering15s());
          } else {
            startAnswering15s();
          }
        });
        return;
      }
      if (snap.activeRow?.hasAudio) {
        uiStep = "row_audio_wait";
        renderStage();
        playQuestionAudioAndWait(snap.activeRow.audioUrl, token, () => startAnswering15s(), { resume: audioInterrupted });
      } else {
        startAnswering15s();
      }
      return;
    }
    if (prev === "observe_reveal" && snap.phase === PHASES.REVEALING_ROW) {
      if (pausedSubRemainingMs <= 0) finishRowRevealAndContinue();
      else beginPictureRevealAndObserve(true);
      return;
    }
    if (snap.phase === PHASES.REVEALING_ROW) {
      finishRowRevealAndContinue();
      return;
    }
    if (prev === "pick_row" && pausedSubRemainingMs <= 0) {
      pausedSubRemainingMs = 0;
      chooseRow(session.getNextAutoRowOrder());
      return;
    }
    beginRowPick(prev === "pick_row");
  }

  // ========== RENDERING ==========
  function effectiveImagePieces(snap) {
    if (revealedPiecesOverride) return revealedPiecesOverride;
    const pieces = { ...snap.imagePieces };
    if (hiddenImageRevealOrder === 5) pieces.center = false;
    else if (hiddenImageRevealOrder >= 1 && hiddenImageRevealOrder <= 4) pieces[hiddenImageRevealOrder] = false;
    return pieces;
  }

  function imagePiecesHtml(snap) {
    const { match } = snap;
    const pieces = effectiveImagePieces(snap);
    const imgUrl = safeUrl(match.imageUrl);
    const imgFallback = safeUrl(match.imageFallbackUrl);
    return `<div class="vcnv-image-board">
      ${imgUrl
        ? `<img class="vcnv-hint-img" id="vcnv-hint-img" src="${safe(imgUrl)}" data-fallback="${safe(imgFallback)}" referrerpolicy="no-referrer" alt="Hình ảnh gợi ý Chướng ngại vật">`
        : `<div class="vcnv-no-image"><span>Trận này chưa có hình ảnh gợi ý</span></div>`}
      <div class="vcnv-piece vcnv-p1 ${pieces[1] ? "is-open" : ""}" aria-hidden="${pieces[1]}"><span>1</span></div>
      <div class="vcnv-piece vcnv-p2 ${pieces[2] ? "is-open" : ""}" aria-hidden="${pieces[2]}"><span>2</span></div>
      <div class="vcnv-piece vcnv-p3 ${pieces[3] ? "is-open" : ""}" aria-hidden="${pieces[3]}"><span>3</span></div>
      <div class="vcnv-piece vcnv-p4 ${pieces[4] ? "is-open" : ""}" aria-hidden="${pieces[4]}"><span>4</span></div>
      <div class="vcnv-piece vcnv-pc ${pieces.center ? "is-open" : ""}" aria-hidden="${pieces.center}"></div>
    </div>`;
  }

  function rowsBoardHtml(snap) {
    const { match, rowStates, canOpenCenter, resolvedRounds, isDisqualified } = snap;
    const unit = match.cnvHasDigits ? "KÝ TỰ" : "CHỮ CÁI";
    const canClickRow = uiStep === "pick_row";
    const centerState = rowStates[4];
    const centerHidden = hiddenRowFillOrder === 5;
    const centerShowChars = !centerHidden && (centerState.status === "correct" || centerState.status === "revealed");

    const rowsHtml = match.rows.map((row, idx) => {
      const st = rowStates[idx];
      const isDelayed = hiddenRowFillOrder === row.order;
      const visualStatus = isDelayed ? "active" : (pickingOrder === row.order && uiStep === "row_choose" ? "active" : st.status);
      const showChars = !isDelayed && (st.status === "correct" || st.status === "revealed");
      const selectable = canClickRow && !st.resolved;
      const rowLen = safeCount(row.charCount);
      return `<div class="vcnv-row" data-status="${visualStatus}">
        <div class="vcnv-circles" style="--len: ${rowLen}" aria-label="Hàng ngang ${row.order}, ${rowLen} ký tự">
          ${row.displayChars.map((ch, i) => `<span class="vcnv-circle">${showChars ? safe(ch) : ""}<span class="sr-only">${i + 1}</span></span>`).join("")}
        </div>
        <button class="vcnv-row-btn" type="button" data-vcnv-action="open-row" data-order="${row.order}" ${selectable ? "" : "disabled"} aria-label="Chọn hàng ngang ${row.order}">${row.order}</button>
      </div>`;
    }).join("");

    const centerSelectable = canClickRow && canOpenCenter;
    return `<div class="vcnv-rows-board">
      <div class="vcnv-board-head">CHƯỚNG NGẠI VẬT CÓ ${safeCount(match.cnvCharCount)} ${unit}</div>
      <div class="vcnv-rows-list">${rowsHtml}</div>
      <div class="vcnv-center-row" data-status="${centerHidden ? "active" : centerState.status}">
        <button class="vcnv-center-btn" type="button" data-vcnv-action="open-row" data-order="5" ${centerSelectable ? "" : "disabled"}>
          <span>Ô trung tâm · ${safeCount(match.center.charCount)} ký tự</span>
          <small>${centerShowChars ? safe(match.center.displayChars.join(" ")) : (centerState.resolved && !centerHidden ? "Đã qua lượt" : (canOpenCenter ? "Chọn để mở câu hỏi" : "Mở sau 4 hàng ngang"))}</small>
        </button>
      </div>
      ${snap.phase === PHASES.IDLE && resolvedRounds === 5 && uiStep === "none"
        ? `<div class="vcnv-giveup-wrap"><button class="button secondary" type="button" data-vcnv-action="give-up">Kết thúc CNV này</button></div>`
        : ""}
    </div>`;
  }

  function questionAndActionHtml(snap) {
    const { activeRow, canBuzz, isDisqualified, pendingRowAnswer } = snap;
    const isAnswering = uiStep === "answering";
    const showQuestion = activeRow && ["row_question", "row_audio_wait", "answering", "answer_tail", "answer_showing", "buzz_modal"].includes(uiStep);
    const questionText = showQuestion
      ? safe(activeRow.question)
      : uiStep === "intro"
        ? "Chuẩn bị bước vào phần thi Vượt chướng ngại vật…"
        : uiStep === "row_choose"
          ? `Đang mở ${pickingOrder === 5 ? "Ô trung tâm" : `Hàng ngang ${pickingOrder}`}…`
          : uiStep === "observe_reveal"
            ? "Quan sát mảnh ghép vừa mở, bạn có thể bấm CNV ngay"
            : uiStep === "pick_row"
              ? "Hãy chọn hàng ngang ở bảng phía trên hoặc trong khung chọn."
              : "Chọn một hàng ngang hoặc nhấn Bấm CNV.";

    const inputPlaceholder = isAnswering
      ? "Nhập đáp án và nhấn Enter…"
      : (uiStep === "row_question" || uiStep === "row_audio_wait")
        ? "Đang hiện câu hỏi…"
        : "Ô nhập mở khi bắt đầu 15 giây";

    return `<div class="vcnv-bottom">
      <div class="vcnv-question-box" data-step="${uiStep}">
        <div class="vcnv-q-head">
          <span class="tag">${activeRow && showQuestion ? safe(activeRow.order === 5 ? "Ô trung tâm" : `Hàng ngang ${activeRow.order}`) : "Vượt chướng ngại vật"}</span>
          ${activeRow?.hasAudio && (uiStep === "row_audio_wait" || uiStep === "answering") ? `<button class="vcnv-audio-badge" id="vcnv-audio-badge" type="button" data-vcnv-action="replay-audio" data-state="${audioState}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4Z"/><path d="M15 9a4.2 4.2 0 0 1 0 6m2.8-9a8.5 8.5 0 0 1 0 12"/></svg>
            <span>Câu hỏi âm thanh</span>
          </button>` : ""}
          <span class="vcnv-q-clock" id="vcnv-q-clock" role="timer">${isAnswering ? "15.0s" : ""}</span>
        </div>
        <p class="vcnv-q-text">${questionText}</p>
        ${isAnswering ? `<div class="vcnv-q-track" aria-hidden="true"><div class="vcnv-q-fill" id="vcnv-q-fill"></div></div>` : ""}
      </div>

      ${isAnswering ? `<div class="vcnv-recorded-line ${pendingRowAnswer ? "has-value" : ""}" id="vcnv-recorded-line" aria-live="polite">
        ${pendingRowAnswer ? `Đã ghi nhận: <strong>${safe(pendingRowAnswer)}</strong>` : "Nhấn Enter để ghi nhận đáp án (Enter trống để xóa) — chờ hết 15s mới công bố"}
      </div>` : ""}

      ${uiStep === "observe_reveal" ? `<div class="vcnv-observe-bar">
        <span>Chuyển lượt chọn hàng ngang sau <strong id="vcnv-observe-clock">5s</strong></span>
        <div class="vcnv-q-track is-inline" aria-hidden="true"><div class="vcnv-q-fill" id="vcnv-observe-fill"></div></div>
      </div>` : ""}

      ${isDisqualified ? `<div class="vcnv-dq-banner" role="alert">
        Bạn đã trả lời sai CNV — vẫn có thể bấm CNV và mở hàng ngang để luyện tập (không tính thêm điểm; giữ nguyên điểm hàng ngang đúng trước đó).
      </div>` : ""}

      <div class="vcnv-action-bar">
        <form class="vcnv-row-form" id="vcnv-row-form" autocomplete="off">
          <label for="vcnv-row-answer" class="sr-only">Đáp án hàng ngang</label>
          <input id="vcnv-row-answer" type="text" maxlength="120" placeholder="${inputPlaceholder}" enterkeyhint="send" ${isAnswering ? "" : "disabled"}>
          <button class="button secondary" type="submit" ${isAnswering ? "" : "disabled"}>Ghi nhận</button>
        </form>
        <button class="vcnv-buzz-btn" type="button" data-vcnv-action="buzz" ${canBuzz ? "" : "disabled"}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
          <span>Bấm CNV</span>
        </button>
        <div class="vcnv-meta-side">
          <span class="vcnv-meta-pill">Đã mở: <strong>${snap.resolvedRounds}/5</strong></span>
        </div>
      </div>
    </div>`;
  }

  function overlayHtml(snap) {
    const { match, lastRowResult, buzzLockedPoints, roundScore, cnvSolved, cnvPoints, rowPointsTotal, isDisqualified, roundIndex, totalRounds } = snap;

    if (uiStep === "pick_row") {
      const choices = snap.rowStates
        .filter((st, idx) => !st.resolved && (idx < 4 || snap.canOpenCenter))
        .map(st => ({ order: st.order, label: st.order === 5 ? "Ô trung tâm" : `Hàng ngang ${st.order}` }));
      return `<div class="vcnv-overlay is-soft" role="dialog" aria-modal="false" aria-labelledby="vcnv-pick-title">
        <div class="vcnv-overlay-card vcnv-pick-card">
          <div class="vcnv-kicker">Lượt chọn hàng ngang</div>
          <h2 id="vcnv-pick-title">Chọn một hàng ngang</h2>
          <div class="vcnv-pick-clock" id="vcnv-pick-clock">7s</div>
          <div class="vcnv-q-track is-inline" aria-hidden="true"><div class="vcnv-q-fill" id="vcnv-pick-fill"></div></div>
          <div class="vcnv-pick-buttons">
            ${choices.map(c => `<button class="vcnv-pick-btn" type="button" data-vcnv-action="open-row" data-order="${c.order}">${safe(c.label)}</button>`).join("")}
          </div>
          ${snap.canBuzz ? `<button class="vcnv-buzz-btn vcnv-pick-buzz" type="button" data-vcnv-action="buzz">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
            <span>Bấm CNV</span>
          </button>` : ""}
          <p class="vcnv-pick-note">Hết 7s sẽ tự mở theo thứ tự 1 → 2 → 3 → 4</p>
          <button class="button quiet vcnv-pick-giveup" type="button" data-vcnv-action="give-up">Bỏ cuộc · Xem đáp án</button>
        </div>
      </div>`;
    }

    if (uiStep === "answer_tail" || uiStep === "answer_showing") {
      const ans = lastRowResult?.userAnswer;
      return `<div class="vcnv-overlay" role="dialog" aria-modal="false" aria-labelledby="vcnv-lock-title">
        <div class="vcnv-overlay-card vcnv-lock-card">
          <div class="vcnv-kicker">${safe(lastRowResult?.order === 5 ? "Ô trung tâm" : `Hàng ngang ${lastRowResult?.order ?? ""}`)}</div>
          <h2 id="vcnv-lock-title">Đáp án đã khóa</h2>
          <div class="vcnv-big-answer">${ans ? safe(ans) : "KHÔNG TRẢ LỜI"}</div>
        </div>
      </div>`;
    }

    if (uiStep === "reveal_correct" && lastRowResult) {
      return `<div class="vcnv-overlay" role="dialog" aria-modal="false" aria-labelledby="vcnv-res-title">
        <div class="vcnv-overlay-card vcnv-verdict-card is-correct">
          <div class="vcnv-verdict-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5.2 5.2L20 6.5"/></svg>
          </div>
          <h2 id="vcnv-res-title" class="vcnv-big-answer">${safe(lastRowResult.userAnswer || lastRowResult.officialAnswer)}</h2>
          <div class="vcnv-verdict-sub">${lastRowResult.points > 0 ? `+${lastRowResult.points} điểm` : "Chính xác"}</div>
        </div>
      </div>`;
    }

    if (uiStep === "reveal_wrong" && lastRowResult) {
      // Strictly DO NOT show the official answer when wrong!
      return `<div class="vcnv-overlay" role="dialog" aria-modal="false" aria-labelledby="vcnv-res-title">
        <div class="vcnv-overlay-card vcnv-verdict-card is-wrong">
          <div class="vcnv-verdict-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
          </div>
          <h2 id="vcnv-res-title" class="vcnv-big-answer">${lastRowResult.userAnswer ? safe(lastRowResult.userAnswer) : "KHÔNG TRẢ LỜI"}</h2>
          <div class="vcnv-verdict-sub">Chưa chính xác</div>
        </div>
      </div>`;
    }

    if (uiStep === "buzz_modal") {
      return `<div class="vcnv-overlay is-buzz" role="dialog" aria-modal="true" aria-labelledby="vcnv-buzz-title">
        <div class="vcnv-overlay-card is-buzz">
          <div class="vcnv-kicker">Trả lời Chướng ngại vật</div>
          <h2 id="vcnv-buzz-title">${safeCount(match.cnvCharCount)} ${match.cnvHasDigits ? "KÝ TỰ" : "CHỮ CÁI"}</h2>
          <div class="vcnv-buzz-clock" id="vcnv-buzz-clock" role="timer">10.0s</div>
          <div class="vcnv-q-track is-inline" aria-hidden="true"><div class="vcnv-q-fill is-buzz" id="vcnv-buzz-fill"></div></div>
          <form class="vcnv-buzz-form" id="vcnv-buzz-form" autocomplete="off">
            <label for="vcnv-cnv-answer" class="sr-only">Từ khóa Chướng ngại vật</label>
            <input id="vcnv-cnv-answer" type="text" maxlength="120" placeholder="Nhập đáp án CNV và nhấn Enter…" enterkeyhint="send">
            <button class="button primary" type="submit">Xác nhận</button>
          </form>
        </div>
      </div>`;
    }

    if (uiStep === "buzz_wrong_alert" && pendingWrongBuzzInfo) {
      return `<div class="vcnv-overlay" role="dialog" aria-modal="true" aria-labelledby="vcnv-bq-title">
        <div class="vcnv-overlay-card vcnv-verdict-card is-wrong">
          <div class="vcnv-verdict-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
          </div>
          <div class="vcnv-kicker">Sai Chướng ngại vật</div>
          <h2 id="vcnv-bq-title" class="vcnv-big-answer">${pendingWrongBuzzInfo.userAnswer ? safe(pendingWrongBuzzInfo.userAnswer) : "HẾT GIỜ"}</h2>
          <div class="vcnv-verdict-sub">Vẫn có thể trả lời tiếp (không tính thêm điểm) · giữ nguyên điểm hàng ngang trước đó</div>
        </div>
      </div>`;
    }

    if (uiStep === "round_end") {
      const isLast = roundIndex + 1 >= totalRounds;
      const cls = cnvSolved ? "is-correct" : "is-wrong";
      const label = cnvSolved
        ? (isDisqualified ? "Giải đúng CNV (không tính điểm CNV)" : "Vượt qua chướng ngại vật")
        : isDisqualified ? "Sai chướng ngại vật" : "Bỏ cuộc · Đáp án CNV";
      const imgUrl = safeUrl(match.imageUrl);
      const imgFallback = safeUrl(match.imageFallbackUrl);
      const rowsAll = [...match.rows, match.center];
      return `<div class="vcnv-overlay" role="dialog" aria-modal="true" aria-labelledby="vcnv-end-title">
        <div class="vcnv-overlay-card vcnv-spotlight-card ${cls}">
          <div class="vcnv-kicker">${label}</div>
          <div class="vcnv-spotlight-score">+${roundScore}<span>điểm</span></div>
          <h2 id="vcnv-end-title" class="vcnv-spotlight-key">${safe(engine.toUpperAnswer(match.cnv))}</h2>
          ${imgUrl ? `<div class="vcnv-spotlight-img-wrap"><img class="vcnv-spotlight-img" id="vcnv-spotlight-img" src="${safe(imgUrl)}" data-fallback="${safe(imgFallback)}" referrerpolicy="no-referrer" alt="Hình ảnh Chướng ngại vật ${safe(match.cnv)}"></div>` : ""}
          <div class="vcnv-spotlight-words">
            ${rowsAll.map((item, idx) => {
              const st = snap.rowStates[idx];
              const stCls = st?.correct === true ? "is-ok" : st?.correct === false ? "is-bad" : "";
              return `<div class="vcnv-spotlight-word ${stCls}">
                <span>${item.order === 5 ? "TT" : item.order}</span>
                <strong>${safe(engine.toUpperAnswer(item.answer))}</strong>
              </div>`;
            }).join("")}
          </div>
          <div class="vcnv-spotlight-meta">
            <span>Hàng ngang: <strong>+${rowPointsTotal}đ</strong></span>
            ${cnvSolved ? `<span>CNV: <strong>+${isDisqualified ? 0 : cnvPoints}đ</strong></span>` : ""}
          </div>
          <button class="button primary" type="button" data-vcnv-action="next-round">${isLast ? "Xem tổng kết phiên" : "Sang CNV tiếp theo"}</button>
        </div>
      </div>`;
    }

    return "";
  }

  function renderStage(focus = false) {
    if (!session) return;
    const snap = session.getSnapshot(performance.now());
    if (snap.phase === PHASES.SESSION_ENDED) {
      renderSummary(snap);
      return;
    }
    renderedRound = snap.roundIndex;
    const { match } = snap;
    panel.innerHTML = `<section class="stage vcnv-stage">
      <div class="vcnv-topbar">
        <button class="button quiet" type="button" data-vcnv-action="confirm-exit">Rời phiên</button>
        <div class="vcnv-top-meta">
          <span>CNV ${snap.roundIndex + 1}/${snap.totalRounds}</span>
          <span>·</span>
          <span>${safe(match.seasonLabel)} · ${safe(match.matchCode)}</span>
        </div>
        ${snap.phase !== PHASES.ROUND_ENDED && snap.phase !== PHASES.SESSION_ENDED
          ? `<button class="button quiet vcnv-giveup-top" type="button" data-vcnv-action="give-up">Bỏ cuộc</button>`
          : ""}
      </div>
      <div class="stage-head vcnv-head">
        <div>
          <div class="eyebrow">${safe(match.seasonLabel)} · ${safe(match.matchCode)}</div>
          <h1 tabindex="-1">Vượt chướng ngại vật</h1>
        </div>
        <div class="score"><span class="score-label">Điểm CNV</span><strong class="score-number">${Math.max(0, snap.roundScore - hiddenScoreBonus)}</strong></div>
      </div>

      <div class="panel question-panel vcnv-arena" data-step="${uiStep}">
        <div class="vcnv-grid">
          ${imagePiecesHtml(snap)}
          ${rowsBoardHtml(snap)}
        </div>
        ${questionAndActionHtml(snap)}
      </div>
      ${overlayHtml(snap)}
    </section>`;

    bindImageFallback(panel.querySelector("#vcnv-hint-img"));
    bindImageFallback(panel.querySelector("#vcnv-spotlight-img"));
    updateAudioBadge();
    updateLiveClocks(snap);

    if (uiStep === "answering") {
      const rowInput = panel.querySelector("#vcnv-row-answer");
      if (rowInput) {
        if (savedRowOrder === snap.activeRowOrder && savedRowDraft) {
          rowInput.value = savedRowDraft;
          savedRowDraft = "";
          savedRowOrder = null;
        }
        rowInput.focus({ preventScroll: true });
      }
    } else if (uiStep === "buzz_modal") {
      panel.querySelector("#vcnv-cnv-answer")?.focus({ preventScroll: true });
    } else if (focus) {
      panel.querySelector("h1")?.focus({ preventScroll: true });
    }
  }

  function renderSummary(snap) {
    cleanup();
    uiStep = "summary";
    const poolCount = engine.filterMatches(matches, { seasonFilter, onlyWithImage }).length;
    const canReplayRandom = poolCount >= sessionCount;

    panel.innerHTML = `<section class="stage vcnv-stage">
      <button class="button quiet" type="button" data-action="home">Trang chủ</button>
      <div class="stage-head">
        <div>
          <div class="eyebrow">Tổng kết phiên ${snap.totalRounds} CNV</div>
          <h1 tabindex="-1">Kết quả Vượt chướng ngại vật</h1>
        </div>
      </div>
      <div class="panel result-panel tt-summary-card">
        <div class="result-score">${snap.sessionTotalScore}<small>điểm phiên</small></div>
        <div class="result-actions">
          <button class="button primary" type="button" data-vcnv-action="start-random" ${canReplayRandom ? "" : "disabled"}>Phiên random mới</button>
          <button class="button secondary" type="button" data-vcnv-action="back-config">Thiết lập lại</button>
        </div>
      </div>
      <section class="review vcnv-summary-list">
        <h2>Chi tiết từng Chướng ngại vật</h2>
        ${snap.roundResults.map(r => {
          const match = matches.find(m => m.id === r.matchId);
          const imgUrl = safeUrl(match?.imageUrl);
          const statusClass = r.cnvSolved ? "is-solved" : r.isDisqualified ? "is-dq" : "is-ended";
          const statusLabel = r.cnvSolved ? "ĐÃ GIẢI" : r.isDisqualified ? "SAI CNV" : "CHƯA GIẢI";
          const rowsCompact = match ? [...match.rows, match.center] : [];
          return `<article class="vcnv-summary-card ${statusClass}">
            <div class="vcnv-summary-top">
              ${imgUrl ? `<img src="${safe(imgUrl)}" data-fallback="${safe(safeUrl(match?.imageFallbackUrl))}" referrerpolicy="no-referrer" loading="lazy" alt="Ảnh CNV ${safe(r.matchCode)}">` : `<div class="vcnv-summary-noimg">Chưa có ảnh</div>`}
              <div class="vcnv-summary-info">
                <div class="vcnv-summary-badges">
                  <span class="vcnv-status-chip ${statusClass}">${statusLabel}</span>
                  <span class="vcnv-score-chip">+${r.roundScore}đ</span>
                </div>
                <h3>${safe(engine.toUpperAnswer(r.cnv))}</h3>
                <p class="vcnv-summary-meta">CNV ${r.roundIndex + 1} · ${safe(r.matchCode)} · Hàng ngang +${r.rowPointsTotal}đ${r.cnvSolved ? ` · CNV +${r.cnvPoints}đ` : ""}</p>
              </div>
            </div>
            <div class="vcnv-summary-words">
              ${rowsCompact.map((item, idx) => {
                const st = r.rowStates?.[idx];
                const ok = st?.correct === true;
                const bad = st?.correct === false;
                return `<div class="vcnv-word-pill ${ok ? "is-ok" : bad ? "is-bad" : ""}">
                  <span>${item.order === 5 ? "TT" : item.order}</span>
                  <strong>${safe(engine.toUpperAnswer(item.answer))}</strong>
                </div>`;
              }).join("")}
            </div>
          </article>`;
        }).join("")}
      </section>
    </section>`;
    panel.querySelectorAll(".vcnv-summary-card img").forEach(bindImageFallback);
    panel.querySelector("h1")?.focus({ preventScroll: true });
  }

  function updateLiveClocks(snap) {
    if (uiStep === "answering") {
      const clock = panel.querySelector("#vcnv-q-clock");
      const fill = panel.querySelector("#vcnv-q-fill");
      const sec = (snap.answerRemainingMs / 1000).toFixed(1);
      if (clock) {
        clock.textContent = `${sec}s`;
        clock.toggleAttribute("data-urgent", snap.answerRemainingMs <= 4000);
      }
      if (fill) fill.style.transform = `scaleX(${Math.min(1, snap.answerRemainingMs / (engine.ROW_ANSWER_SEC * 1000))})`;
    } else if (uiStep === "buzz_modal") {
      const clock = panel.querySelector("#vcnv-buzz-clock");
      const fill = panel.querySelector("#vcnv-buzz-fill");
      const sec = (snap.buzzRemainingMs / 1000).toFixed(1);
      if (clock) {
        clock.textContent = `${sec}s`;
        clock.toggleAttribute("data-urgent", snap.buzzRemainingMs <= 3000);
      }
      if (fill) fill.style.transform = `scaleX(${Math.min(1, snap.buzzRemainingMs / (engine.CNV_BUZZ_SEC * 1000))})`;
    }
  }

  function updateRecordedLine(answer) {
    const el = panel.querySelector("#vcnv-recorded-line");
    if (!el) return;
    el.classList.toggle("has-value", Boolean(answer));
    el.innerHTML = answer
      ? `Đã ghi nhận: <strong>${safe(answer)}</strong>`
      : "Đã xóa đáp án — nhấn Enter để ghi nhận lại trước khi hết 15s";
  }

  // ========== EVENT LISTENERS ==========
  panel.addEventListener("input", event => {
    if (event.target.id === "vcnv-search-input") {
      searchQuery = event.target.value;
      const el = panel.querySelector("#vcnv-match-results");
      if (el) el.innerHTML = manualListHtml();
    }
  });

  panel.addEventListener("change", event => {
    if (event.target.id === "vcnv-only-image") {
      onlyWithImage = event.target.checked;
      selectedManualIds = selectedManualIds.filter(id => {
        const m = matches.find(item => item.id === id);
        return m && (!onlyWithImage || m.hasImage);
      });
      renderConfig();
    }
  });

  panel.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
    if (event.target.id === "vcnv-row-answer") {
      event.preventDefault();
      if (!session || uiStep !== "answering") return;
      const res = session.recordRowAnswer(event.target.value, performance.now(), { isRepeat: event.repeat });
      if (res.accepted) {
        event.target.value = "";
        updateRecordedLine(res.answer);
        announce(res.answer ? `Đã ghi nhận ${res.answer}` : "Đã xóa đáp án đang ghi nhận");
      } else if (res.reason === "timeout") {
        beginAnswerTailAndShow();
      }
    } else if (event.target.id === "vcnv-cnv-answer") {
      event.preventDefault();
      if (event.repeat || !session || uiStep !== "buzz_modal") return;
      const res = session.submitCnvAnswer(event.target.value, performance.now());
      if (res.accepted || res.reason === "timeout") {
        handleBuzzResolved(session.getSnapshot(performance.now()));
      }
    }
  });

  panel.addEventListener("submit", event => {
    if (event.target.id === "vcnv-search-form") {
      event.preventDefault();
      return;
    }
    if (event.target.id === "vcnv-row-form" && session) {
      event.preventDefault();
      if (uiStep !== "answering") return;
      const input = event.target.elements[0];
      const res = session.recordRowAnswer(input.value, performance.now(), { isRepeat: false });
      if (res.accepted) {
        input.value = "";
        updateRecordedLine(res.answer);
        input.focus({ preventScroll: true });
      } else if (res.reason === "timeout") {
        beginAnswerTailAndShow();
      }
      return;
    }
    if (event.target.id === "vcnv-buzz-form" && session) {
      event.preventDefault();
      if (uiStep !== "buzz_modal") return;
      const res = session.submitCnvAnswer(event.target.elements[0].value, performance.now());
      if (res.accepted || res.reason === "timeout") {
        handleBuzzResolved(session.getSnapshot(performance.now()));
      }
    }
  });

  panel.addEventListener("click", event => {
    const btn = event.target.closest("[data-vcnv-action]");
    if (!btn) return;
    const action = btn.dataset.vcnvAction;

    if (action === "set-count") {
      sessionCount = Number(btn.dataset.count) || 1;
      if (selectedManualIds.length > sessionCount) selectedManualIds = selectedManualIds.slice(0, sessionCount);
      renderConfig();
    } else if (action === "set-mode") {
      selectMode = btn.dataset.mode === "manual" ? "manual" : "random";
      renderConfig();
    } else if (action === "filter-season") {
      seasonFilter = btn.dataset.season || "all";
      renderConfig();
    } else if (action === "toggle-manual") {
      const id = btn.dataset.matchId;
      if (selectedManualIds.includes(id)) selectedManualIds = selectedManualIds.filter(item => item !== id);
      else if (selectedManualIds.length < sessionCount) selectedManualIds = [...selectedManualIds, id];
      else selectedManualIds = [...selectedManualIds.slice(1), id];
      const selWrap = panel.querySelector("#vcnv-selected-wrap");
      const listWrap = panel.querySelector("#vcnv-match-results");
      const startBtn = panel.querySelector('[data-vcnv-action="start-manual"]');
      if (selWrap) selWrap.innerHTML = selectedPillsHtml();
      if (listWrap) listWrap.innerHTML = manualListHtml();
      if (startBtn) startBtn.disabled = selectedManualIds.length !== sessionCount;
    } else if (action === "start-random") {
      const picked = engine.pickRandomMatches(matches, sessionCount, {
        seasonFilter, onlyWithImage, excludeIds: recentIds
      });
      if (picked.length === sessionCount) startSession(picked);
    } else if (action === "start-manual") {
      const picked = selectedManualIds.map(id => matches.find(m => m.id === id)).filter(Boolean);
      if (picked.length === sessionCount) startSession(picked);
    } else if (action === "open-row" && session) {
      if (uiStep !== "pick_row") return;
      chooseRow(Number(btn.dataset.order));
    } else if (action === "replay-audio" && session) {
      const snap = session.getSnapshot(performance.now());
      if (!snap.activeRow?.hasAudio) return;
      if (uiStep === "row_audio_wait") {
        playQuestionAudioAndWait(snap.activeRow.audioUrl, flowToken, () => startAnswering15s(), { resume: false });
      } else if (uiStep === "answering") {
        // Detach completion/error handlers so replay during 15s cannot restart the countdown!
        detachRowAudioHandlers();
        const audio = ensureAudioElement();
        audio.muted = !(gameSound?.isEnabled?.() ?? true);
        audio.src = safeUrl(snap.activeRow.audioUrl);
        audio.play().catch(() => {});
      }
    } else if (action === "buzz" && session) {
      triggerBuzz();
    } else if (action === "give-up" && session) {
      clearTimers();
      stopRowAudio();
      hiddenImageRevealOrder = null;
      hiddenRowFillOrder = null;
      hiddenScoreBonus = 0;
      buzzResolvedRow = false;
      pendingWrongBuzzInfo = null;
      if (session.giveUpRound()) {
        uiStep = "round_end";
        renderStage();
      }
    } else if (action === "next-round" && session) {
      clearTimers();
      stopRowAudio();
      if (session.nextRound()) {
        const nextSnap = session.getSnapshot(performance.now());
        if (nextSnap.phase === PHASES.SESSION_ENDED) renderSummary(nextSnap);
        else beginRoundIntro();
      }
    } else if (action === "back-config") {
      renderConfig();
      panel.querySelector("h1")?.focus({ preventScroll: true });
    } else if (action === "confirm-exit") {
      const leaveDialog = document.querySelector("#leave-dialog");
      if (leaveDialog && !leaveDialog.open && isPlaying()) {
        leaveDialog.returnValue = "";
        leaveDialog.addEventListener("close", () => {
          if (leaveDialog.returnValue === "leave") {
            renderConfig();
            panel.querySelector("h1")?.focus({ preventScroll: true });
          } else {
            panel.querySelector("#vcnv-cnv-answer, #vcnv-row-answer:not(:disabled)")?.focus({ preventScroll: true });
          }
        }, { once: true });
        leaveDialog.showModal();
      } else {
        renderConfig();
      }
    }
  });
})();
