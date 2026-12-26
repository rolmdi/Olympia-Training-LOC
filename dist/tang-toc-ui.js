"use strict";

(() => {
  const panel = document.querySelector("#tangtoc-panel");
  const lobby = document.querySelector("#app");
  const dailyPanel = document.querySelector("#daily-panel");
  const announcement = document.querySelector("#announcement");
  if (!panel || !lobby) return;

  const engine = window.tangTocEngine;
  const dataset = window.TANG_TOC_DATA;
  const matches = Array.isArray(dataset?.matches) ? dataset.matches : [];
  const seasonFilters = [
    { id: "all", label: "Tất cả O17–O26" },
    { id: "o17-o21", label: "O17–O21" },
    { id: "o22-o25", label: "O22–O25" },
    { id: "o26", label: "O26" }
  ];
  const recentStorageKey = "olympia-tangtoc-recent-v1";
  const maxRecent = 20;
  const maxListedMatches = 60;

  let active = false;
  let seasonFilter = "all";
  let searchQuery = "";
  let currentMatch = null;
  let session = null;
  let rafId = 0;
  let cueHandle = null;
  let trackWaitHandle = null;
  let phaseTimer = 0;
  let revealInterval = 0;
  let revealDeadlineMs = 0;
  let bufferingTimer = 0;
  let revealShowQuestion = false;
  let mediaFallbackUsed = false;
  let mediaFailed = false;
  let mediaReady = false;
  let skipConfirmed = false;
  let mediaSkippedDuringRun = false;
  let cueDone = false;
  let autoplayBlocked = false;
  let renderToken = 0;
  let activeVideo = null;
  let recentIds = readRecentIds();
  const bufferingWatchdogMs = 8000;
  const revealCorrectFallbackMs = 5000;
  const revealWrongAutoMs = 10000;

  const safe = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);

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

  function rememberMatch(id) {
    if (!id) return;
    recentIds = [...recentIds.filter(item => item !== id), id].slice(-maxRecent);
    try {
      localStorage.setItem(recentStorageKey, JSON.stringify(recentIds));
    } catch {
      // Keep session history in memory when storage is unavailable.
    }
  }

  function formatDurationPattern(season) {
    return engine ? engine.getSeasonDurations(season).join("-") : "";
  }

  function announce(text) {
    if (announcement) announcement.textContent = text;
  }

  function clearBufferingWatchdog() {
    if (bufferingTimer) {
      clearTimeout(bufferingTimer);
      bufferingTimer = 0;
    }
  }

  function clearScheduled() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (phaseTimer) {
      clearTimeout(phaseTimer);
      phaseTimer = 0;
    }
    if (revealInterval) {
      clearInterval(revealInterval);
      revealInterval = 0;
    }
    clearBufferingWatchdog();
    if (trackWaitHandle) {
      const wait = trackWaitHandle;
      trackWaitHandle = null;
      wait.cancel();
    }
    if (cueHandle) {
      const handle = cueHandle;
      cueHandle = null;
      handle.cancel();
    }
  }

  function stopVideo() {
    if (!activeVideo) return;
    try {
      activeVideo.pause();
      activeVideo.removeAttribute("src");
      activeVideo.load();
    } catch {
      // Ignore media teardown errors in browsers without full video support.
    }
    activeVideo = null;
  }

  function cleanup({ stopSound = true } = {}) {
    renderToken++;
    clearScheduled();
    stopVideo();
    if (stopSound) gameSound?.stop?.();
  }

  function isPlaying() {
    if (!active || !session) return false;
    const phase = session.getSnapshot(performance.now()).phase;
    return phase !== "summary";
  }

  window.tangTocUI = { isPlaying };

  function syncNav(isTangToc) {
    const navBtn = document.querySelector('[data-nav="tangtoc"]');
    if (navBtn) {
      if (isTangToc) navBtn.setAttribute("aria-current", "page");
      else navBtn.removeAttribute("aria-current");
    }
  }

  function open() {
    if (!engine || !matches.length) {
      cleanup();
      active = true;
      lobby.hidden = true;
      if (dailyPanel) dailyPanel.hidden = true;
      panel.hidden = false;
      document.body.dataset.tangtoc = "true";
      document.body.dataset.mode = "tangtoc";
      syncNav(true);
      panel.innerHTML = `<section class="stage">
        <button class="button quiet" type="button" data-action="home">Trang chủ</button>
        <div class="stage-head"><div><div class="eyebrow">Tăng tốc</div><h1 tabindex="-1">Chưa tải được dữ liệu</h1></div></div>
        <div class="panel setup-card"><p>Không tìm thấy ngân hàng đề Tăng tốc hoặc bộ máy chấm điểm. Hãy tải lại trang.</p></div>
      </section>`;
      return;
    }
    cleanup();
    active = true;
    currentMatch = null;
    session = null;
    lobby.hidden = true;
    if (dailyPanel) dailyPanel.hidden = true;
    panel.hidden = false;
    document.body.dataset.tangtoc = "true";
    document.body.dataset.mode = "tangtoc";
    syncNav(true);
    gameSound?.prepare?.("tangtoc");
    renderSelector();
    panel.querySelector("h1")?.focus({ preventScroll: true });
  }

  function close({ showLobby = true } = {}) {
    if (!active && panel.hidden) return;
    cleanup();
    active = false;
    currentMatch = null;
    session = null;
    panel.hidden = true;
    panel.innerHTML = "";
    delete document.body.dataset.tangtoc;
    syncNav(false);
    if (showLobby) lobby.hidden = false;
  }

  document.addEventListener("olympia:navigate", event => {
    const dest = event.detail;
    if (dest === "tangtoc") {
      open();
    } else if (active) {
      const openingOtherPanel = dest === "vcnv" || (dest === "account" && dailyPanel && !dailyPanel.hidden);
      close({ showLobby: !openingOtherPanel });
    }
  });

  document.addEventListener("click", event => {
    if (event.target.closest('[data-action="daily"]') && active) {
      close({ showLobby: false });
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

  function syncVideoMute(videoEl = activeVideo) {
    if (!videoEl) return;
    videoEl.muted = !(gameSound?.isEnabled?.() ?? true);
  }

  document.addEventListener("olympia:sound", event => {
    if (activeVideo) activeVideo.muted = !event.detail?.enabled;
  });

  function shouldPlayWebTimerTrack(question) {
    return question?.mediaType !== "video" || mediaFailed || skipConfirmed || mediaSkippedDuringRun;
  }

  function resumeRunningTimerAndAudio(token) {
    if (renderToken !== token || !active || !session || document.hidden) return;
    const nowMs = performance.now();
    const resumed = session.resumeTimer(nowMs);
    const snap = session.getSnapshot(nowMs);
    if (snap.phase !== "running") return;
    if (snap.timedOut) {
      handleTimeout();
      return;
    }
    const clockLabel = panel.querySelector("#tt-clock-label");
    if (clockLabel) clockLabel.textContent = "Còn lại";
    if (resumed || !rafId) {
      if (shouldPlayWebTimerTrack(snap.currentQuestion)) {
        const remainingMs = Math.max(0, (snap.totalSec - snap.elapsedSec) * 1000);
        gameSound?.startTangTocTimer?.(snap.totalSec, nowMs + remainingMs, snap.elapsedSec);
      }
      if (!rafId) startTimerLoop(token);
    }
  }

  function pauseRunningForStall(message) {
    if (!session) return;
    const nowMs = performance.now();
    if (session.getSnapshot(nowMs).phase !== "running") return;
    session.pauseTimer(nowMs);
    gameSound?.stopTrack?.();
    const clockLabel = panel.querySelector("#tt-clock-label");
    if (clockLabel) clockLabel.textContent = "Tạm dừng";
    if (message) setMediaOverlay(`<span id="tt-media-status">${safe(message)}</span>`, false);
  }

  function handleVideoPlayError(err, token) {
    if (renderToken !== token || !active || !session) return;
    if (err?.name === "AbortError") return;
    if (err?.name === "NotAllowedError") {
      clearBufferingWatchdog();
      autoplayBlocked = true;
      const isRunning = session.getSnapshot(performance.now()).phase === "running";
      if (isRunning) pauseRunningForStall();
      setMediaOverlay(`<div class="tt-overlay-actions">
        <p>Trình duyệt tạm chặn tự động phát video.</p>
        <button class="button primary" type="button" data-tt-action="play-video">${isRunning ? "Tiếp tục phát video" : "Phát video &amp; bắt đầu"}</button>
      </div>`, false);
      return;
    }
    showMediaErrorActions(token);
  }

  function startBufferingWatchdog(token) {
    clearBufferingWatchdog();
    bufferingTimer = setTimeout(() => {
      if (renderToken !== token || !active || !session || document.hidden) return;
      const phase = session.getSnapshot(performance.now()).phase;
      if (phase === "showing" && !mediaReady) {
        showMediaErrorActions(token, "Tải video quá lâu hoặc đường truyền chậm.");
      } else if (phase === "running" && session.getSnapshot(performance.now()).paused && !mediaSkippedDuringRun) {
        showMediaErrorActions(token, "Video bị gián đoạn khi đang đệm.");
      }
    }, bufferingWatchdogMs);
  }

  document.addEventListener("visibilitychange", () => {
    if (!active || !session) return;
    const nowMs = performance.now();
    const snap = session.getSnapshot(nowMs);
    if (document.hidden) {
      clearBufferingWatchdog();
      if (snap.phase === "running") {
        pauseRunningForStall();
        if (activeVideo && !activeVideo.paused) {
          try { activeVideo.pause(); } catch {}
        }
      }
      return;
    }
    if (snap.phase === "showing") {
      maybeStartRunning(renderToken);
    } else if (snap.phase === "running") {
      if (snap.timedOut) {
        handleTimeout();
        return;
      }
      if (activeVideo && !mediaFailed && !mediaSkippedDuringRun) {
        syncVideoMute(activeVideo);
        const token = renderToken;
        startBufferingWatchdog(token);
        const playPromise = activeVideo.play();
        if (playPromise && typeof playPromise.catch === "function") {
          playPromise.catch(err => handleVideoPlayError(err, token));
        }
      } else {
        resumeRunningTimerAndAudio(renderToken);
      }
    }
  });

  function filteredMatches() {
    const bySeason = engine.filterMatches(matches, seasonFilter);
    const trimmed = searchQuery.trim();
    if (!trimmed) return bySeason;
    const normalized = engine.normalizeAnswer(trimmed);
    const compact = engine.compactMatchKey(trimmed);
    return bySeason.filter(match => {
      const code = engine.normalizeAnswer(match.matchCode);
      const id = engine.normalizeAnswer(match.id);
      const codeCompact = engine.compactMatchKey(match.matchCode);
      const idCompact = engine.compactMatchKey(match.id);
      return code.includes(normalized) || id.includes(normalized) ||
        (compact && (codeCompact.includes(compact) || idCompact.includes(compact)));
    });
  }

  function renderMatchListHtml() {
    const list = filteredMatches();
    if (!list.length) {
      return `<p class="tt-empty">Không tìm thấy trận đấu phù hợp với bộ lọc hiện tại.</p>`;
    }
    const shown = list.slice(0, maxListedMatches);
    const more = list.length - shown.length;
    return `<p class="tt-list-meta">Tìm thấy <strong>${list.length}</strong> trận đủ 4 câu (TT1–TT4)${more > 0 ? ` · Đang hiển thị ${shown.length} trận đầu, hãy gõ mã trận để lọc nhanh.` : ""}</p>
      <div class="tt-match-grid" role="list">
        ${shown.map(match => `<button class="tt-match-card" type="button" role="listitem" data-tt-action="pick-match" data-match-id="${safe(match.id)}">
          <span class="tt-match-code">${safe(match.matchCode)}</span>
          <span class="tt-match-meta">
            <span class="tt-season-pill">${safe(match.seasonLabel)}</span>
            <span class="tt-dur-pill">${safe(formatDurationPattern(match.season))}s</span>
          </span>
        </button>`).join("")}
      </div>`;
  }

  function renderSelector() {
    cleanup();
    session = null;
    currentMatch = null;
    const totalCount = dataset?.stats?.completeMatches ?? matches.length;
    panel.innerHTML = `<section class="stage tt-stage">
      <button class="button quiet" type="button" data-action="home">Trang chủ</button>
      <div class="stage-head">
        <div>
          <div class="eyebrow">Phần thi 3 · Match-based O17–O26</div>
          <h1 tabindex="-1">Tăng tốc</h1>
        </div>
      </div>
      <div class="panel setup-card tt-setup">
        <div class="tt-setup-head">
          <div>
            <h2>Chọn trận thi đấu</h2>
            <p>Mỗi trận gồm đủ 4 câu đúng thứ tự TT1 → TT4 (${totalCount} trận). Thời gian tự động theo luật mùa thi: O17–O21 (30-30-30-30s), O22–O25 (10-20-30-40s), O26 (20-20-30-30s).</p>
          </div>
          <button class="button primary tt-random-btn" type="button" data-tt-action="random-match">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>
            Random 1 trận
          </button>
        </div>

        <div class="tt-controls">
          <div class="tt-filters" role="group" aria-label="Lọc theo mùa">
            ${seasonFilters.map(item => `<button class="tt-filter-chip" type="button" data-tt-action="filter-season" data-season="${item.id}" aria-pressed="${item.id === seasonFilter}">${safe(item.label)}</button>`).join("")}
          </div>
          <form class="tt-search-form" id="tt-search-form" autocomplete="off">
            <label for="tt-search-input" class="sr-only">Tìm mã trận</label>
            <input id="tt-search-input" type="search" value="${safe(searchQuery)}" placeholder="Tìm mã trận (VD: 111 - O17, O24)…">
          </form>
        </div>

        <div id="tt-match-results">${renderMatchListHtml()}</div>

        <ul class="instructions tt-rules">
          <li>Nhập đáp án và nhấn <kbd>Enter</kbd> để ghi nhận. Nhập lại và nhấn <kbd>Enter</kbd> để đổi đáp án kèm mốc thời gian mới.</li>
          <li>Nhấn <kbd>Enter</kbd> khi ô nhập đang trống để <strong>xóa</strong> đáp án đã ghi nhận.</li>
          <li>Chấm tự động 100% theo 4 mốc điểm: <strong>40đ · 30đ · 20đ · 10đ</strong>. Hết giờ ô nhập tự khóa.</li>
        </ul>
      </div>
    </section>`;
  }

  function startMatch(match) {
    if (!match) return;
    cleanup();
    currentMatch = match;
    session = engine.createTangTocSession(match);
    rememberMatch(match.id);
    revealShowQuestion = false;
    gameSound?.prepare?.("tangtoc");
    renderIntro();
  }

  function renderIntro() {
    cleanup();
    const token = renderToken;
    const durations = engine.getSeasonDurations(currentMatch.season);
    panel.innerHTML = `<section class="stage tt-stage">
      <button class="button quiet" type="button" data-tt-action="confirm-exit">Rời trận</button>
      <div class="stage-head">
        <div>
          <div class="eyebrow">${safe(currentMatch.seasonLabel)} · ${safe(currentMatch.matchCode)}</div>
          <h1 tabindex="-1">Tăng tốc</h1>
        </div>
        <div class="score"><span class="score-label">Tối đa</span><strong class="score-number">160</strong></div>
      </div>
      <div class="panel question-panel tt-arena tt-intro-card">
        <div class="tt-intro-badge">Chuẩn bị vào phần thi</div>
        <h2>Trận ${safe(currentMatch.matchCode)}</h2>
        <p class="tt-intro-sub">Khung thời gian mùa ${safe(currentMatch.seasonLabel)}</p>
        <div class="tt-intro-durations">
          ${durations.map((sec, idx) => `<div class="tt-intro-slot"><span>TT${idx + 1}</span><strong>${sec}s</strong></div>`).join("")}
        </div>
        <p class="tt-audio-status" id="tt-cue-status" role="status">Đang phát nhạc mở đầu Tăng tốc…</p>
        <div class="tt-intro-actions">
          <button class="button primary" type="button" data-tt-action="begin-round">Bắt đầu ngay</button>
        </div>
      </div>
    </section>`;
    panel.querySelector("h1")?.focus({ preventScroll: true });

    const advance = () => {
      if (renderToken !== token || !active || !session) return;
      if (session.getSnapshot(performance.now()).phase !== "intro") return;
      clearScheduled();
      session.startRound();
      renderQuestion();
    };

    cueHandle = gameSound?.playTangTocCue?.("startRound", {
      onEnded: ({ played }) => {
        if (renderToken !== token) return;
        cueHandle = null;
        if (played) {
          advance();
        } else {
          const status = panel.querySelector("#tt-cue-status");
          if (status) status.textContent = "Sẵn sàng vào câu hỏi đầu tiên…";
          phaseTimer = setTimeout(advance, 1200);
        }
      },
      onInterrupted: () => {
        if (renderToken !== token) return;
        cueHandle = null;
        const status = panel.querySelector("#tt-cue-status");
        if (status) status.textContent = "Nhạc đã dừng — nhấn Bắt đầu ngay để vào câu hỏi.";
      }
    });
    if (!cueHandle) {
      phaseTimer = setTimeout(advance, 1200);
    }
  }

  function progressStripHtml(currentIndex, results) {
    return `<ol class="progress tt-progress" aria-label="Tiến độ 4 câu Tăng tốc">
      ${[0, 1, 2, 3].map(idx => {
        const res = results[idx];
        const cls = res ? (res.correct ? "correct" : "wrong") : "";
        const current = idx === currentIndex ? 'aria-current="step"' : "";
        const label = res ? `TT${idx + 1} · +${res.points}đ` : `TT${idx + 1}`;
        return `<li class="${cls}" ${current}>${label}</li>`;
      }).join("")}
    </ol>`;
  }

  function mediaStageHtml(question, { showAnswerImage = false, allowControls = false } = {}) {
    const answerUrl = showAnswerImage ? safeUrl(question.answerImageUrl) : "";
    const answerFallback = showAnswerImage ? safeUrl(question.answerImageFallbackUrl) : "";
    if (answerUrl) {
      return `<img id="tt-media-img" class="tt-media-el" src="${safe(answerUrl)}" data-fallback="${safe(answerFallback)}" referrerpolicy="no-referrer" alt="Hình ảnh đáp án câu Tăng tốc ${question.order}">`;
    }
    const primary = safeUrl(question.mediaUrl);
    const fallback = safeUrl(question.mediaFallbackUrl);
    if (!primary) {
      return `<div class="tt-media-error"><p>Câu này không có đường dẫn hình ảnh/video hợp lệ.</p></div>`;
    }
    if (question.mediaType === "video") {
      return `<video id="tt-media-video" class="tt-media-el" src="${safe(primary)}" data-fallback="${safe(fallback)}" referrerpolicy="no-referrer" playsinline preload="auto" ${allowControls ? "controls" : ""}></video>`;
    }
    return `<img id="tt-media-img" class="tt-media-el" src="${safe(primary)}" data-fallback="${safe(fallback)}" referrerpolicy="no-referrer" alt="Đề bài Tăng tốc câu ${question.order}">`;
  }

  function renderBandBarHtml(elapsedSec, totalSec, showActive = false) {
    const pct = totalSec > 0 ? Math.min(100, Math.max(0, (elapsedSec / totalSec) * 100)) : 0;
    const band = showActive && totalSec > 0 ? engine.getCurrentBand(elapsedSec, totalSec) : null;
    const pointsOrder = [40, 30, 20, 10];
    return `<div class="tt-bands" aria-label="Bốn mốc điểm theo thời gian">
      ${pointsOrder.map((pts, idx) => {
        const isCurrent = band && band.points === pts;
        const isPassed = band && idx < band.bandIndex;
        return `<div class="tt-band tt-band-${pts} ${isCurrent ? "is-active" : ""} ${isPassed ? "is-passed" : ""}">
          <span>${pts}đ</span>
        </div>`;
      }).join("")}
      <div class="tt-band-cursor" id="tt-band-cursor" style="transform: translateX(${pct}%)"></div>
    </div>`;
  }

  function renderQuestion() {
    cleanup();
    const token = renderToken;
    const snap = session.getSnapshot(performance.now());
    const question = snap.currentQuestion;
    const totalSec = snap.totalSec;
    mediaFallbackUsed = false;
    mediaFailed = false;
    mediaReady = false;
    skipConfirmed = false;
    mediaSkippedDuringRun = false;
    cueDone = false;
    autoplayBlocked = false;

    panel.innerHTML = `<section class="stage tt-stage">
      <button class="button quiet" type="button" data-tt-action="confirm-exit">Rời trận</button>
      <div class="stage-head">
        <div>
          <div class="eyebrow">${safe(currentMatch.seasonLabel)} · ${safe(currentMatch.matchCode)}</div>
          <h1 tabindex="-1">Tăng tốc</h1>
        </div>
        <div class="score"><span class="score-label">Điểm</span><strong class="score-number">${snap.totalScore}</strong></div>
      </div>
      ${progressStripHtml(snap.currentIndex, snap.results)}
      <div class="panel question-panel tt-arena" data-phase="showing">
        <div class="question-top tt-top">
          <div class="question-markers">
            <span class="tag">Câu TT${question.order}/4</span>
            <span>${question.mediaType === "video" ? "Video" : "Hình ảnh"} · ${totalSec}s</span>
          </div>
          <div class="clock" id="tt-clock">
            <span class="clock-label" id="tt-clock-label">Chuẩn bị</span>
            <span class="clock-value tt-clock-value" id="tt-clock-value" role="timer">${engine.formatTimeSec(totalSec)}s</span>
          </div>
        </div>

        <div class="tt-media-frame" id="tt-media-frame">
          ${mediaStageHtml(question)}
          <div class="tt-media-overlay" id="tt-media-overlay">
            <span id="tt-media-status">Đang tải đề bài…</span>
          </div>
        </div>

        <div id="tt-bands-wrap">${renderBandBarHtml(0, totalSec, false)}</div>

        <div class="tt-recorded-badge" id="tt-recorded-badge" aria-live="polite">
          Chưa có đáp án — Nhập rồi nhấn <kbd>Enter</kbd> (Enter trống để xóa)
        </div>

        <form class="answer-form with-submit tt-answer-form" id="tt-answer-form" autocomplete="off">
          <label for="tt-answer" class="sr-only">Đáp án của bạn</label>
          <input id="tt-answer" name="answer" type="text" maxlength="200" placeholder="Đang chuẩn bị câu hỏi…" enterkeyhint="send" disabled>
          <button class="button primary" id="tt-submit-btn" type="submit" disabled>Gửi</button>
        </form>
      </div>
    </section>`;

    bindQuestionMedia(question, token);
    playQuestionShowingCue(question, token);
  }

  function setMediaOverlay(html, hidden = false) {
    const overlay = panel.querySelector("#tt-media-overlay");
    if (!overlay) return;
    overlay.hidden = hidden;
    if (!hidden) overlay.innerHTML = html;
  }

  function maybeStartRunning(token) {
    if (renderToken !== token || !active || !session || document.hidden) return;
    if (session.getSnapshot(performance.now()).phase !== "showing") return;
    if (!cueDone) return;

    const videoEl = panel.querySelector("#tt-media-video");
    if (videoEl && !mediaReady && !skipConfirmed) {
      if (mediaFailed || autoplayBlocked) return;
      syncVideoMute(videoEl);
      const statusText = panel.querySelector("#tt-media-status");
      if (statusText) statusText.textContent = "Đang phát video…";
      startBufferingWatchdog(token);
      const playPromise = videoEl.play();
      if (playPromise && typeof playPromise.then === "function") {
        playPromise.then(() => {
          // Timer starts strictly from the video "playing" event.
        }).catch(err => handleVideoPlayError(err, token));
      }
      return;
    }

    if (!mediaReady && !skipConfirmed) return;

    clearBufferingWatchdog();
    const durationSec = videoEl && !mediaFailed && !skipConfirmed && Number.isFinite(videoEl.duration) ? videoEl.duration : null;
    session.beginTimer(performance.now(), durationSec);
    const snap = session.getSnapshot(performance.now());
    const arena = panel.querySelector(".tt-arena");
    if (arena) arena.dataset.phase = "running";
    setMediaOverlay("", true);

    const clockLabel = panel.querySelector("#tt-clock-label");
    if (clockLabel) clockLabel.textContent = "Còn lại";
    const metaLabel = panel.querySelector(".question-markers span:nth-child(2)");
    if (metaLabel) {
      const q = snap.currentQuestion;
      metaLabel.textContent = `${q.mediaType === "video" ? "Video" : "Hình ảnh"} · ${snap.totalSec}s`;
    }

    const input = panel.querySelector("#tt-answer");
    const submitBtn = panel.querySelector("#tt-submit-btn");
    if (input) {
      input.disabled = false;
      input.placeholder = "Nhập đáp án và nhấn Enter…";
      input.focus({ preventScroll: true });
    }
    if (submitBtn) submitBtn.disabled = false;

    const deadlineMs = snap.startedAtMs + snap.totalSec * 1000;
    if (shouldPlayWebTimerTrack(snap.currentQuestion)) {
      gameSound?.startTangTocTimer?.(snap.totalSec, deadlineMs, 0);
    }
    announce(`Bắt đầu câu ${snap.currentQuestion.order}, ${snap.totalSec} giây.`);
    startTimerLoop(token);
  }

  function playQuestionShowingCue(question, token) {
    cueHandle = gameSound?.playTangTocCue?.("questionShowing", {
      onEnded: () => {
        if (renderToken !== token) return;
        cueHandle = null;
        cueDone = true;
        if (!document.hidden) maybeStartRunning(token);
      },
      onInterrupted: () => {
        if (renderToken !== token) return;
        cueHandle = null;
        cueDone = true;
        if (!document.hidden) maybeStartRunning(token);
      }
    });
    if (!cueHandle) {
      cueDone = true;
      if (!document.hidden) maybeStartRunning(token);
    }
  }

  function showMediaErrorActions(token, message = "Không tải được hình ảnh/video từ nguồn.") {
    if (renderToken !== token) return;
    clearBufferingWatchdog();
    mediaFailed = true;
    const isRunning = session?.getSnapshot(performance.now()).phase === "running";
    if (isRunning) pauseRunningForStall();
    setMediaOverlay(`<div class="tt-overlay-actions">
      <p>${safe(message)}</p>
      <div class="tt-overlay-btns">
        <button class="button secondary" type="button" data-tt-action="retry-media">Thử tải lại</button>
        <button class="button primary" type="button" data-tt-action="skip-media-start">${isRunning ? "Tiếp tục tính giờ" : "Bắt đầu tính giờ"}</button>
      </div>
    </div>`, false);
  }

  function bindQuestionMedia(question, token) {
    const imgEl = panel.querySelector("#tt-media-img");
    const videoEl = panel.querySelector("#tt-media-video");
    if (!imgEl && !videoEl) {
      showMediaErrorActions(token, "Câu này không có đường dẫn hình ảnh/video hợp lệ.");
      return;
    }

    if (imgEl) {
      const onLoaded = () => {
        if (renderToken !== token) return;
        clearBufferingWatchdog();
        mediaReady = true;
        mediaFailed = false;
        setMediaOverlay("", true);
        if (session.getSnapshot(performance.now()).phase === "running") {
          resumeRunningTimerAndAudio(token);
        } else {
          maybeStartRunning(token);
        }
      };
      imgEl.addEventListener("load", onLoaded);
      imgEl.addEventListener("error", () => {
        if (renderToken !== token) return;
        const fallback = imgEl.dataset.fallback;
        if (!mediaFallbackUsed && fallback) {
          mediaFallbackUsed = true;
          imgEl.src = fallback;
          return;
        }
        showMediaErrorActions(token);
      });
      if (imgEl.complete && imgEl.naturalWidth > 0) onLoaded();
      return;
    }

    activeVideo = videoEl;
    syncVideoMute(videoEl);
    const onPlaying = () => {
      if (renderToken !== token) return;
      clearBufferingWatchdog();
      mediaFailed = false;
      autoplayBlocked = false;
      const phase = session.getSnapshot(performance.now()).phase;
      if (phase === "running") {
        setMediaOverlay("", true);
        resumeRunningTimerAndAudio(token);
        return;
      }
      mediaReady = true;
      maybeStartRunning(token);
    };
    videoEl.addEventListener("playing", onPlaying);
    videoEl.addEventListener("waiting", () => {
      if (renderToken !== token) return;
      const phase = session.getSnapshot(performance.now()).phase;
      if (phase === "running" && !mediaSkippedDuringRun) {
        pauseRunningForStall("Đang đệm video…");
        startBufferingWatchdog(token);
      }
    });
    videoEl.addEventListener("stalled", () => {
      if (renderToken !== token) return;
      const phase = session.getSnapshot(performance.now()).phase;
      if (phase === "running" && !mediaSkippedDuringRun) {
        startBufferingWatchdog(token);
      }
    });
    videoEl.addEventListener("loadeddata", () => {
      if (renderToken !== token) return;
      if (session.getSnapshot(performance.now()).phase === "showing") {
        clearBufferingWatchdog();
        setMediaOverlay("", true);
      }
    });
    videoEl.addEventListener("canplay", () => {
      if (renderToken !== token) return;
      if (session.getSnapshot(performance.now()).phase === "showing") {
        clearBufferingWatchdog();
        setMediaOverlay("", true);
      }
    });
    videoEl.addEventListener("error", () => {
      if (renderToken !== token) return;
      const fallback = videoEl.dataset.fallback;
      if (!mediaFallbackUsed && fallback) {
        mediaFallbackUsed = true;
        videoEl.src = fallback;
        videoEl.load();
        return;
      }
      showMediaErrorActions(token);
    });
  }

  function reloadCurrentMedia(token) {
    if (!session) return;
    const question = session.getCurrentQuestion();
    const frame = panel.querySelector("#tt-media-frame");
    if (!question || !frame) return;
    stopVideo();
    clearBufferingWatchdog();
    mediaFallbackUsed = false;
    mediaFailed = false;
    mediaReady = false;
    autoplayBlocked = false;
    frame.innerHTML = `${mediaStageHtml(question)}<div class="tt-media-overlay" id="tt-media-overlay"><span id="tt-media-status">Đang tải lại đề bài…</span></div>`;
    bindQuestionMedia(question, token);
    const phase = session.getSnapshot(performance.now()).phase;
    if (phase === "showing") {
      if (cueDone && !document.hidden) maybeStartRunning(token);
    } else if (phase === "running" && activeVideo) {
      syncVideoMute(activeVideo);
      startBufferingWatchdog(token);
      const playPromise = activeVideo.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(err => handleVideoPlayError(err, token));
      }
    }
  }

  function updateRunningHud(nowMs) {
    const snap = session.getSnapshot(nowMs);
    const clockValue = panel.querySelector("#tt-clock-value");
    if (clockValue) clockValue.textContent = `${engine.formatTimeSec(snap.remainingSec)}s`;
    const clockWrap = panel.querySelector("#tt-clock");
    if (clockWrap) clockWrap.toggleAttribute("data-urgent", snap.remainingSec <= Math.min(5, snap.totalSec * 0.25));

    const pct = snap.totalSec > 0 ? Math.min(100, Math.max(0, (snap.elapsedSec / snap.totalSec) * 100)) : 0;
    const cursor = panel.querySelector("#tt-band-cursor");
    if (cursor) cursor.style.transform = `translateX(${pct}%)`;

    const band = engine.getCurrentBand(snap.elapsedSec, snap.totalSec);
    panel.querySelectorAll(".tt-band").forEach((el, idx) => {
      el.classList.toggle("is-active", idx === band.bandIndex);
      el.classList.toggle("is-passed", idx < band.bandIndex);
    });
    return snap;
  }

  function updateRecordedBadge(result) {
    const badge = panel.querySelector("#tt-recorded-badge");
    if (!badge) return;
    if (!result || result.answer === null) {
      badge.classList.remove("has-answer");
      badge.innerHTML = `Chưa có đáp án — Nhập rồi nhấn <kbd>Enter</kbd> (Enter trống để xóa)`;
      announce("Đã xóa đáp án đang ghi nhận.");
    } else {
      badge.classList.add("has-answer");
      badge.innerHTML = `Đáp án đang ghi nhận: <strong>${safe(result.answer)}</strong> — <span>${engine.formatTimeSec(result.answeredAtSec)}s</span>`;
      announce(`Đã ghi nhận đáp án ${result.answer} lúc ${engine.formatTimeSec(result.answeredAtSec)} giây.`);
    }
  }

  function startTimerLoop(token) {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    const tick = nowMs => {
      if (renderToken !== token || !active || !session) return;
      const snap = updateRunningHud(nowMs);
      if (snap.phase !== "running") return;
      if (snap.timedOut) {
        handleTimeout();
        return;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function handleTimeout() {
    if (!session) return;
    const token = renderToken;
    const snap = session.getSnapshot(performance.now());
    if (snap.phase !== "running") return;
    const input = panel.querySelector("#tt-answer");
    const submitBtn = panel.querySelector("#tt-submit-btn");
    if (input) input.disabled = true;
    if (submitBtn) submitBtn.disabled = true;
    const clockValue = panel.querySelector("#tt-clock-value");
    if (clockValue) clockValue.textContent = "0.00s";
    const clockLabel = panel.querySelector("#tt-clock-label");
    if (clockLabel) clockLabel.textContent = "Hết giờ";
    const cursor = panel.querySelector("#tt-band-cursor");
    if (cursor) cursor.style.transform = "translateX(100%)";
    clearScheduled();
    if (activeVideo) {
      try { activeVideo.pause(); } catch {}
    }
    session.lockTimeout();

    const showLocked = () => {
      if (renderToken !== token || !active || !session) return;
      if (session.getSnapshot(performance.now()).phase !== "answer-showing") return;
      renderAnswerShowing();
    };

    if (gameSound?.waitForTrackEnd) {
      trackWaitHandle = gameSound.waitForTrackEnd(({ waited }) => {
        if (renderToken !== token) return;
        trackWaitHandle = null;
        if (waited) showLocked();
        else phaseTimer = setTimeout(showLocked, 450);
      }, { maxWaitMs: 4500 });
    } else {
      phaseTimer = setTimeout(showLocked, 450);
    }
  }

  function renderAnswerShowing() {
    cleanup();
    const token = renderToken;
    const snap = session.getSnapshot(performance.now());
    const result = snap.currentResult;
    const question = snap.currentQuestion;
    const hasAnswer = result && result.answer !== null;

    panel.innerHTML = `<section class="stage tt-stage">
      <button class="button quiet" type="button" data-tt-action="confirm-exit">Rời trận</button>
      <div class="stage-head">
        <div>
          <div class="eyebrow">${safe(currentMatch.seasonLabel)} · ${safe(currentMatch.matchCode)}</div>
          <h1 tabindex="-1">Tăng tốc</h1>
        </div>
        <div class="score"><span class="score-label">Điểm</span><strong class="score-number">${snap.totalScore}</strong></div>
      </div>
      ${progressStripHtml(snap.currentIndex, snap.results.slice(0, snap.currentIndex))}
      <div class="panel question-panel tt-arena tt-answer-showing" data-phase="answer-showing">
        <div class="tt-intro-badge">Hết giờ · Câu TT${question.order}/4</div>
        <h2>Đáp án của bạn</h2>
        <div class="tt-locked-card ${hasAnswer ? "" : "is-empty"}">
          <strong class="tt-locked-value">${hasAnswer ? safe(result.answer) : "Không trả lời"}</strong>
          <span class="tt-locked-time">${hasAnswer ? `Thời gian ghi nhận: ${engine.formatTimeSec(result.answeredAtSec)}s / ${result.totalSec}s` : `Đã hết ${result.totalSec}s`}</span>
        </div>
        <p class="tt-audio-status" id="tt-cue-status" role="status">Đang công bố đáp án…</p>
        <div class="tt-intro-actions">
          <button class="button primary" type="button" data-tt-action="advance-reveal">Xem đáp án</button>
        </div>
      </div>
    </section>`;

    const advance = () => {
      if (renderToken !== token || !active || !session) return;
      if (session.getSnapshot(performance.now()).phase !== "answer-showing") return;
      clearScheduled();
      session.advanceToReveal();
      revealShowQuestion = false;
      renderReveal(true);
    };

    cueHandle = gameSound?.playTangTocCue?.("answerShowing", {
      onEnded: ({ played }) => {
        if (renderToken !== token) return;
        cueHandle = null;
        if (played) advance();
        else phaseTimer = setTimeout(advance, 1500);
      },
      onInterrupted: () => {
        if (renderToken !== token) return;
        cueHandle = null;
        const status = panel.querySelector("#tt-cue-status");
        if (status) status.textContent = "Nhấn Xem đáp án để tiếp tục.";
      }
    });
    if (!cueHandle) {
      phaseTimer = setTimeout(advance, 1500);
    }
  }

  function renderReveal(playSound = false) {
    cleanup({ stopSound: playSound });
    const snap = session.getSnapshot(performance.now());
    const result = snap.currentResult;
    const question = snap.currentQuestion;
    const hasAnswerImage = Boolean(safeUrl(question.answerImageUrl));
    const showingAnswerImg = hasAnswerImage && !revealShowQuestion;
    const isLast = snap.currentIndex === 3;
    const statusLabel = result.correct
      ? `Chính xác · +${result.points}đ`
      : result.answer === null ? "Không trả lời · 0đ" : "Chưa đúng · 0đ";

    panel.innerHTML = `<section class="stage tt-stage">
      <button class="button quiet" type="button" data-tt-action="confirm-exit">Rời trận</button>
      <div class="stage-head">
        <div>
          <div class="eyebrow">${safe(currentMatch.seasonLabel)} · ${safe(currentMatch.matchCode)}</div>
          <h1 tabindex="-1">Tăng tốc</h1>
        </div>
        <div class="score"><span class="score-label">Điểm</span><strong class="score-number">${snap.totalScore}</strong></div>
      </div>
      ${progressStripHtml(snap.currentIndex, snap.results)}
      <div class="panel question-panel tt-arena tt-reveal" data-phase="reveal" data-correct="${result.correct}">
        <div class="question-top tt-top">
          <div class="question-markers">
            <span class="tag">Câu TT${question.order}/4</span>
            <span>${showingAnswerImg ? "Ảnh đáp án" : "Đề bài"}</span>
          </div>
          <div class="tt-result-badge ${result.correct ? "is-correct" : "is-wrong"}">${statusLabel}</div>
        </div>

        <div class="tt-media-frame">
          ${mediaStageHtml(question, { showAnswerImage: showingAnswerImg, allowControls: true })}
        </div>

        ${hasAnswerImage ? `<div class="tt-media-toggle">
          <button class="button secondary" type="button" data-tt-action="toggle-reveal-media">
            ${showingAnswerImg ? "Xem lại đề" : "Xem ảnh đáp án"}
          </button>
        </div>` : ""}

        <div class="tt-reveal-body">
          <div class="tt-reveal-grid">
            <div class="tt-reveal-cell">
              <span class="tt-cell-label">Đáp án đúng</span>
              <strong class="tt-official-answer">${safe(question.answerText)}</strong>
            </div>
            <div class="tt-reveal-cell">
              <span class="tt-cell-label">Bạn trả lời</span>
              <strong>${result.answer !== null ? safe(result.answer) : "Không trả lời"}</strong>
              ${result.answeredAtSec !== null ? `<small class="tt-accepted">Thời gian: ${engine.formatTimeSec(result.answeredAtSec)}s / ${result.totalSec}s</small>` : `<small class="tt-accepted">Trong ${result.totalSec}s</small>`}
            </div>
          </div>
          ${question.explanation ? `<div class="tt-explanation"><strong>Giải thích:</strong> ${safe(question.explanation)}</div>` : ""}
        </div>

        <p class="tt-audio-status" id="tt-reveal-countdown" role="status" style="text-align:center"></p>
        <div class="tt-reveal-actions">
          <button class="button primary" type="button" data-tt-action="next-question">${isLast ? "Xem tổng kết" : "Câu tiếp theo"}</button>
        </div>
      </div>
    </section>`;

    bindRevealMedia();

    const countdownEl = panel.querySelector("#tt-reveal-countdown");
    const nextLabel = isLast ? "chuyển sang tổng kết" : "chuyển sang câu tiếp theo";
    const token = renderToken;

    const advanceFromReveal = () => {
      if (renderToken !== token || !active || !session) return;
      if (session.getSnapshot(performance.now()).phase !== "reveal") return;
      const leaveDialog = document.querySelector("#leave-dialog");
      if (leaveDialog?.open) {
        if (!revealInterval) {
          revealInterval = setInterval(() => {
            if (!document.querySelector("#leave-dialog")?.open) {
              clearInterval(revealInterval);
              revealInterval = 0;
              advanceFromReveal();
            }
          }, 200);
        }
        return;
      }
      clearScheduled();
      session.nextQuestion();
      const nextPhase = session.getSnapshot(performance.now()).phase;
      if (nextPhase === "summary") renderSummary();
      else renderQuestion();
    };

    const startRevealCountdown = durationMs => {
      revealDeadlineMs = performance.now() + durationMs;
      if (revealInterval) {
        clearInterval(revealInterval);
        revealInterval = 0;
      }
      const tickReveal = () => {
        if (renderToken !== token || !active || !session ||
            session.getSnapshot(performance.now()).phase !== "reveal") {
          clearInterval(revealInterval);
          revealInterval = 0;
          return;
        }
        const remaining = revealDeadlineMs - performance.now();
        if (remaining <= 0) {
          clearInterval(revealInterval);
          revealInterval = 0;
          advanceFromReveal();
          return;
        }
        const el = panel.querySelector("#tt-reveal-countdown");
        if (el) el.textContent = `Tự động ${nextLabel} sau ${Math.ceil(remaining / 1000)}s…`;
      };
      tickReveal();
      revealInterval = setInterval(tickReveal, 100);
    };

    if (playSound) {
      if (result.correct) {
        if (countdownEl) countdownEl.textContent = "Tự động chuyển khi hết nhạc…";
        cueHandle = gameSound?.playTangTocCue?.("correct", {
          onEnded: ({ played }) => {
            if (renderToken !== token) return;
            cueHandle = null;
            if (played) advanceFromReveal();
            else startRevealCountdown(revealCorrectFallbackMs);
          },
          onInterrupted: () => {
            if (renderToken !== token) return;
            cueHandle = null;
            startRevealCountdown(revealCorrectFallbackMs);
          }
        });
        if (!cueHandle) startRevealCountdown(revealCorrectFallbackMs);
      } else {
        gameSound?.playTangTocCue?.("wrong");
        startRevealCountdown(revealWrongAutoMs);
      }
    }

    announce(`${statusLabel}. Đáp án đúng: ${question.answerText}.`);
    panel.querySelector('[data-tt-action="next-question"]')?.focus({ preventScroll: true });
  }

  function bindRevealMedia() {
    bindImageFallback(panel.querySelector("#tt-media-img"));
    const revealVideo = panel.querySelector("#tt-media-video");
    if (revealVideo) {
      activeVideo = revealVideo;
      syncVideoMute(revealVideo);
      if (revealVideo.dataset.fallback) {
        let usedFallback = false;
        revealVideo.addEventListener("error", () => {
          if (!usedFallback) {
            usedFallback = true;
            revealVideo.src = revealVideo.dataset.fallback;
            revealVideo.load();
          }
        });
      }
    }
  }

  function renderSummary() {
    cleanup();
    const snap = session.getSnapshot(performance.now());
    const results = snap.results;
    const correctCount = results.filter(r => r.correct).length;
    const wrongCount = results.filter(r => !r.correct && r.answer !== null).length;
    const skippedCount = results.length - correctCount - wrongCount;

    panel.innerHTML = `<section class="stage tt-stage">
      <button class="button quiet" type="button" data-action="home">Trang chủ</button>
      <div class="stage-head">
        <div>
          <div class="eyebrow">Tổng kết · ${safe(currentMatch.seasonLabel)} · ${safe(currentMatch.matchCode)}</div>
          <h1 tabindex="-1">Kết quả Tăng tốc</h1>
        </div>
      </div>
      <div class="panel result-panel tt-summary-card">
        <div class="result-score">${snap.totalScore}<small>/ 160 điểm</small></div>
        <p class="result-stats">${correctCount} đúng · ${wrongCount} sai · ${skippedCount} không trả lời</p>
        <div class="result-actions">
          <button class="button primary" type="button" data-tt-action="random-match">Random trận khác</button>
          <button class="button secondary" type="button" data-tt-action="replay-match">Chơi lại trận này</button>
          <button class="button secondary" type="button" data-tt-action="back-selector">Chọn trận khác</button>
        </div>
      </div>
      <section class="review tt-summary-review">
        <h2>Chi tiết 4 câu</h2>
        ${currentMatch.questions.map((question, idx) => {
          const res = results[idx];
          const questionUrl = safeUrl(question.mediaUrl);
          const questionFallback = safeUrl(question.mediaFallbackUrl);
          const answerImg = safeUrl(question.answerImageUrl);
          const questionMediaHtml = questionUrl
            ? (question.mediaType === "video"
              ? `<video class="tt-summary-video" src="${safe(questionUrl)}" data-fallback="${safe(questionFallback)}" referrerpolicy="no-referrer" controls playsinline preload="metadata"></video>`
              : `<img class="tt-summary-img" src="${safe(questionUrl)}" data-fallback="${safe(questionFallback)}" referrerpolicy="no-referrer" loading="lazy" alt="Đề bài TT${question.order}">`)
            : "";
          return `<div class="review-item"><details ${idx === 0 ? "open" : ""}>
            <summary>
              <span class="result-pill ${res?.correct ? "correct" : ""}">+${res?.points ?? 0}</span>
              TT${question.order} · ${res?.answer !== null && res?.answer !== undefined ? `${safe(res.answer)} (${engine.formatTimeSec(res.answeredAtSec)}s)` : "Không trả lời"} · ${res?.totalSec ?? 0}s
            </summary>
            <div class="review-details">
              <p>Đáp án đúng: <strong>${safe(question.answerText)}</strong></p>
              ${question.explanation ? `<p>${safe(question.explanation)}</p>` : ""}
              ${(questionMediaHtml || answerImg) ? `<div class="tt-summary-media-grid ${answerImg && questionMediaHtml ? "has-two" : ""}">
                ${questionMediaHtml ? `<figure class="tt-summary-media-box"><figcaption>Đề bài</figcaption>${questionMediaHtml}</figure>` : ""}
                ${answerImg ? `<figure class="tt-summary-media-box"><figcaption>Ảnh đáp án</figcaption><img class="tt-summary-img" src="${safe(answerImg)}" data-fallback="${safe(safeUrl(question.answerImageFallbackUrl))}" referrerpolicy="no-referrer" loading="lazy" alt="Ảnh đáp án TT${question.order}"></figure>` : ""}
              </div>` : ""}
            </div>
          </details></div>`;
        }).join("")}
      </section>
    </section>`;
    panel.querySelectorAll(".tt-summary-img").forEach(bindImageFallback);
    panel.querySelectorAll(".tt-summary-video").forEach(videoEl => {
      if (!videoEl.dataset.fallback) return;
      let used = false;
      videoEl.addEventListener("error", () => {
        if (!used) {
          used = true;
          videoEl.src = videoEl.dataset.fallback;
          videoEl.load();
        }
      });
    });
    gameSound?.playTangTocCue?.("finishRound");
    panel.querySelector("h1")?.focus({ preventScroll: true });
  }

  function submitCurrentInput(rawValue, isRepeat = false) {
    if (!session) return;
    const res = session.submitInput(rawValue, performance.now(), { isRepeat });
    if (res.reason === "timeout") {
      handleTimeout();
      return;
    }
    if (!res.accepted) return;
    const input = panel.querySelector("#tt-answer");
    if (input) input.value = "";
    updateRecordedBadge(res);
  }

  panel.addEventListener("input", event => {
    if (event.target.id === "tt-search-input") {
      searchQuery = event.target.value;
      const resultsEl = panel.querySelector("#tt-match-results");
      if (resultsEl) resultsEl.innerHTML = renderMatchListHtml();
    }
  });

  panel.addEventListener("keydown", event => {
    if (event.target.id !== "tt-answer" || event.key !== "Enter") return;
    if (event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    submitCurrentInput(event.target.value, event.repeat);
  });

  panel.addEventListener("submit", event => {
    if (event.target.id === "tt-search-form") {
      event.preventDefault();
      const match = engine.findMatchByCode(filteredMatches(), searchQuery) || filteredMatches()[0];
      if (match && searchQuery.trim()) startMatch(match);
      return;
    }
    if (event.target.id === "tt-answer-form") {
      event.preventDefault();
      const input = event.target.elements.answer;
      submitCurrentInput(input.value, false);
      input.focus({ preventScroll: true });
    }
  });

  panel.addEventListener("click", event => {
    const btn = event.target.closest("[data-tt-action]");
    if (!btn) return;
    const action = btn.dataset.ttAction;
    if (action === "filter-season") {
      seasonFilter = btn.dataset.season;
      panel.querySelectorAll(".tt-filter-chip").forEach(chip => {
        chip.setAttribute("aria-pressed", String(chip.dataset.season === seasonFilter));
      });
      const resultsEl = panel.querySelector("#tt-match-results");
      if (resultsEl) resultsEl.innerHTML = renderMatchListHtml();
    } else if (action === "random-match") {
      const picked = engine.pickRandomMatch(matches, seasonFilter, { excludeIds: recentIds });
      if (picked) startMatch(picked);
    } else if (action === "pick-match") {
      const picked = matches.find(m => m.id === btn.dataset.matchId);
      if (picked) startMatch(picked);
    } else if (action === "begin-round" && session) {
      clearScheduled();
      session.startRound();
      renderQuestion();
    } else if (action === "play-video") {
      const videoEl = panel.querySelector("#tt-media-video");
      if (!videoEl) return;
      autoplayBlocked = false;
      syncVideoMute(videoEl);
      const token = renderToken;
      startBufferingWatchdog(token);
      const playPromise = videoEl.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(err => handleVideoPlayError(err, token));
      }
    } else if (action === "retry-media" && session) {
      reloadCurrentMedia(renderToken);
    } else if (action === "skip-media-start" && session) {
      const phase = session.getSnapshot(performance.now()).phase;
      clearBufferingWatchdog();
      if (phase === "running") {
        mediaSkippedDuringRun = true;
        setMediaOverlay("", true);
        resumeRunningTimerAndAudio(renderToken);
        panel.querySelector("#tt-answer")?.focus({ preventScroll: true });
      } else {
        skipConfirmed = true;
        if (cueHandle) {
          cueHandle.cancel();
          cueHandle = null;
        }
        cueDone = true;
        maybeStartRunning(renderToken);
      }
    } else if (action === "advance-reveal" && session) {
      clearScheduled();
      session.advanceToReveal();
      revealShowQuestion = false;
      renderReveal(true);
    } else if (action === "toggle-reveal-media" && session) {
      const snap = session.getSnapshot(performance.now());
      const question = snap.currentQuestion;
      const frame = panel.querySelector(".tt-media-frame");
      if (!question || !frame) return;
      revealShowQuestion = !revealShowQuestion;
      const showingAnswerImg = Boolean(safeUrl(question.answerImageUrl)) && !revealShowQuestion;
      stopVideo();
      frame.innerHTML = mediaStageHtml(question, { showAnswerImage: showingAnswerImg, allowControls: true });
      bindRevealMedia();
      btn.textContent = showingAnswerImg ? "Xem lại đề" : "Xem ảnh đáp án";
      const subtitle = panel.querySelector(".question-markers span:nth-child(2)");
      if (subtitle) subtitle.textContent = showingAnswerImg ? "Ảnh đáp án" : "Đề bài";
    } else if (action === "next-question" && session) {
      session.nextQuestion();
      const nextPhase = session.getSnapshot(performance.now()).phase;
      if (nextPhase === "summary") renderSummary();
      else renderQuestion();
    } else if (action === "replay-match" && currentMatch) {
      startMatch(currentMatch);
    } else if (action === "back-selector") {
      renderSelector();
      panel.querySelector("h1")?.focus({ preventScroll: true });
    } else if (action === "confirm-exit") {
      const leaveDialog = document.querySelector("#leave-dialog");
      if (leaveDialog && !leaveDialog.open && isPlaying()) {
        leaveDialog.returnValue = "";
        leaveDialog.addEventListener("close", () => {
          if (leaveDialog.returnValue === "leave") {
            renderSelector();
            panel.querySelector("h1")?.focus({ preventScroll: true });
          } else {
            const input = panel.querySelector("#tt-answer");
            if (input && !input.disabled) input.focus({ preventScroll: true });
          }
        }, { once: true });
        leaveDialog.showModal();
      } else {
        renderSelector();
      }
    }
  });
})();
