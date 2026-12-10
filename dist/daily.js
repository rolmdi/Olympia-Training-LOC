"use strict";

(() => {
  const daily = document.querySelector("#daily-panel");
  const lobby = document.querySelector("#app");
  const accountButton = document.querySelector("#daily-account-button");
  const hasAccount = accountButton && !accountButton.hidden;
  const storageKey = "olympia-daily-v1";
  const messages = {
    auth_unavailable: "Chưa kết nối được dịch vụ đăng nhập. Hãy thử lại.",
    auth_rate: "Bạn đã thử quá nhiều lần. Hãy đợi một phút rồi thử lại.",
    invalid_login: "Tên đăng nhập cần 3–24 ký tự, chỉ dùng chữ không dấu, số, gạch dưới hoặc gạch ngang.",
    invalid_password: "Mật khẩu cần từ 12 đến 128 ký tự.",
    invalid_credentials: "Tên đăng nhập hoặc mật khẩu chưa đúng.",
    username_taken: "Tên đăng nhập này đã được sử dụng.",
    other_tab: "Lượt hôm nay đang chạy ở tab đã bắt đầu.",
    day_ending: "Đã sát giờ đổi ngày. Bạn có thể bắt đầu sau 00:00 giờ Việt Nam.",
    no_questions: "Bộ đề Daily Quiz chưa được cấu hình.",
    unavailable: "Chưa kết nối được Daily Quiz. Hãy thử lại."
  };
  let session;
  try {
    session = JSON.parse(sessionStorage.getItem(storageKey)) ?? {};
  } catch {
    session = {};
  }
  session.browserId ??= crypto.randomUUID();

  const canFullscreen = Boolean(document.fullscreenEnabled && document.documentElement.requestFullscreen);
  let model;
  let history;
  let clockOffset = 0;
  let playing = false;
  let away = false;
  let busy = false;
  let timer;
  let message = "";
  let registering = false;
  let loginName = "";
  let viewingAccount = false;
  let accountInfo;
  let accountSection = "info";
  let accountRequest = 0;

  function storeSession() {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(session));
    } catch {
      // A new page must use the original tab session to resume a turn.
    }
  }

  async function dailyRequest(path, body, keepalive = false) {
    const response = await fetch(path, {
      method:"POST", headers:{"Content-Type":"application/json"}, keepalive,
      body:JSON.stringify(body)
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error ?? "unavailable"), { localAuth:data.localAuth });
    return data;
  }

  function post(action, payload = {}, keepalive = false) {
    return dailyRequest("/api/daily", {action, browserId:session.browserId, ...payload}, keepalive);
  }

  function auth(action, payload = {}) {
    return dailyRequest("/api/daily/auth/" + action, payload);
  }

  function showSignIn(localAuth) {
    if (!localAuth) {
      return '<p>Đăng nhập để ghi điểm vào thành tích của bạn.</p>' +
        '<a class="button primary" href="/signin-with-chatgpt" target="_top">Đăng nhập với ChatGPT</a>';
    }
    const label = registering ? "Tạo tài khoản" : "Đăng nhập";
    return '<form id="daily-login-form" class="answer-form">' +
      '<label for="daily-login">Tên đăng nhập</label><input id="daily-login" name="username" value="' + safe(loginName) +
      '" autocomplete="username" pattern="[A-Za-z0-9_\\-]{3,24}" maxlength="24" required>' +
      '<label for="daily-password">Mật khẩu</label><input id="daily-password" name="password" type="password" autocomplete="' +
      (registering ? "new-password" : "current-password") + '" minlength="12" maxlength="128" required' +
      (registering ? ' aria-describedby="daily-password-hint"' : "") + '>' +
      (registering ? '<p id="daily-password-hint" class="daily-hint">Dùng ít nhất 12 ký tự. Hãy lưu lại mật khẩu để đăng nhập lần sau.</p>' : "") +
      '<button class="button primary" type="submit">' + label + '</button></form>' +
      '<button class="button quiet" data-daily-action="toggle-register">' +
      (registering ? "Đã có tài khoản? Đăng nhập" : "Chưa có tài khoản? Đăng ký") + '</button>';
  }

  function clearRoundView() {
    model = null;
    history = null;
    delete session.day;
    session.incidents = 0;
    storeSession();
  }

  async function refreshAccount() {
    if (!hasAccount) return false;
    const id = ++accountRequest;
    try {
      const response = await fetch("/api/daily/auth/account");
      if (!response.ok) throw new Error("auth_unavailable");
      const data = await response.json();
      if (id !== accountRequest) return true;
      if (accountInfo && accountInfo.username !== data.username) clearRoundView();
      accountInfo = data;
      accountButton.textContent = data.username ?? "Đăng nhập";
      accountButton.title = data.username ? "Trang cá nhân" : "Đăng nhập";
      return true;
    } catch {
      return false;
    }
  }

  function renderAccount() {
    let content;
    if (accountInfo === undefined && !message) {
      content = '<p role="status">Đang tải tài khoản…</p>';
    } else if (!accountInfo?.username) {
      content = '<div class="panel daily-quiz account-login">' + showSignIn(true) + '</div>';
    } else {
      const nav = (key, label) => '<button class="button quiet" data-daily-action="account-' + key + '"' +
        (accountSection === key ? ' aria-current="page"' : '') + '>' + label + '</button>';
      const stats = accountInfo.stats;
      const details = accountSection === "stats"
        ? '<h2>Thành tích Daily Quest</h2><dl class="account-stats"><div><dt>Tổng điểm</dt><dd>' + stats.total +
          '</dd></div><div><dt>Lượt hoàn thành</dt><dd>' + stats.completed +
          '</dd></div><div><dt>Điểm cao nhất</dt><dd>' + stats.best + ' / 100</dd></div></dl>'
        : '<h2>Thông tin</h2><dl class="account-stats"><div><dt>Tên đăng nhập</dt><dd>' +
          safe(accountInfo.username) + '</dd></div></dl>';
      content = '<div class="account-layout"><aside class="panel account-sidebar">' +
        '<nav aria-label="Trang cá nhân">' + nav("info", "Thông tin") + nav("stats", "Thành tích") + '</nav>' +
        '<button class="button secondary account-logout" data-daily-action="logout">Đăng xuất</button></aside>' +
        '<section class="panel account-details">' + details + '</section></div>';
    }
    const title = accountInfo?.username ? "Trang cá nhân" : "Tài khoản";
    const alert = message ? '<p class="daily-notice" role="status">' + safe(message) + '</p>' : "";
    daily.innerHTML = '<section class="stage"><button class="button quiet" data-daily-action="exit">Về sảnh</button>' +
      '<div class="stage-head"><h1 tabindex="-1">' + title + '</h1></div>' + alert + content + '</section>';
  }

  async function openAccount() {
    if (busy) return;
    viewingAccount = true;
    accountSection = "info";
    message = "";
    daily.hidden = false;
    lobby.hidden = true;
    render();
    const loaded = await refreshAccount();
    if (!viewingAccount) return;
    if (!loaded) message = messages.auth_unavailable;
    render();
    daily.querySelector("h1")?.focus();
  }

  function standings(data, shown) {
    const picker = data.localAuth ? '<form id="daily-history-form" class="answer-form with-submit daily-rank-filter">' +
      '<label for="daily-history-day">Ngày thi</label><input id="daily-history-day" name="day" type="date" required value="' +
      safe(shown.day) + '" max="' + safe(data.day) + '">' +
      '<button class="button secondary" type="submit">Xem ngày này</button></form>' : "";
    const myResult = shown.day === data.day ? "" : '<p class="daily-rank-note">' +
      (shown.ownState === "finished" ? "Điểm của bạn ngày này " + shown.ownPoints + " / 100"
        : shown.ownState === "void" ? "Lượt của bạn ngày này đã bị hủy." : "Bạn chưa có lượt thi trong ngày này.") + '</p>';
    return '<section class="panel daily-standings"><h2>' +
      (shown.day === data.day ? 'Bảng thành tích hôm nay' : 'Bảng thành tích ngày ' + safe(shown.day.split("-").reverse().join("/"))) + '</h2>' +
      picker + '<p class="daily-rank-total"><span>Tổng điểm của bạn qua các ngày</span><strong>' +
      data.total + ' điểm</strong></p>' + myResult +
      (shown.leaderboard.length ? '<ol class="daily-rank-list" role="list">' + shown.leaderboard.map((row, index) => {
        const rank = index + 1;
        const medal = ["🥇", "🥈", "🥉"][index];
        const self = row.self ?? row.code === data.code;
        return '<li class="daily-rank-row" data-rank="' + rank + '">' +
          '<span class="daily-rank-place" role="img" aria-label="Hạng ' + rank + '">' + (medal ?? rank) + '</span>' +
          '<span class="daily-rank-name">' + safe(row.username ?? row.code) +
          (self ? ' <span class="daily-rank-self">Bạn</span>' : '') + '</span>' +
          '<strong class="daily-rank-points">' + row.points + ' điểm</strong></li>';
      }).join("") + '</ol>' : '<p class="daily-rank-note">Chưa có lượt thi hợp lệ đã hoàn thành.</p>') + '</section>';
  }

  function review(shown) {
    if (!shown.review?.length) return "";
    const statuses = {
      correct: "Đúng", incorrect: "Sai", skipped: "Bỏ qua", unanswered: "Chưa trả lời", unrecorded: "Chưa lưu chi tiết"
    };
    return '<section class="panel daily-review"><h2>Xem lại câu hỏi và đáp án</h2><ol>' + shown.review.map(row =>
      '<li><h3>' + safe(row.question) + '</h3><p><strong>' + statuses[row.result] + '</strong>' +
      (row.points != null ? ' · ' + row.points + ' điểm' : '') + '</p>' +
      (row.answer?.trim() ? '<p>Bạn trả lời <strong>' + safe(row.answer) + '</strong></p>' : '') +
      '<p>Đáp án <strong>' + safe(row.correctAnswer) + '</strong></p></li>'
    ).join("") + '</ol></section>';
  }

  function render() {
    if (viewingAccount) {
      renderAccount();
      return;
    }
    const active = model?.state === "active";
    const round = model?.round;
    let content = "";
    if (!model) {
      content = message ? '<button class="button primary" data-daily-action="refresh">Thử lại</button>' : "";
    } else if (model.state === "sign_in") {
      content = showSignIn(model.localAuth);
    } else if (model.state === "ready") {
      content = '<p>10 câu Khởi động trong 90 giây. Mỗi câu đúng được 10 điểm. Mỗi tài khoản thi một lượt mỗi ngày.</p>' +
        (model.localAuth ? '<p>Đề gồm 8 môn học, 1 câu Thể thao và 1 câu Kiến thức chung khác.</p>' : "") +
        '<p>Lần thứ ba rời tab hoặc thoát toàn màn hình sẽ hủy kết quả và khóa lượt hôm nay.</p>' +
        (!canFullscreen ? '<p>Trình duyệt này sẽ giám sát bằng trạng thái tab.</p>' : "") +
        '<button class="button primary" data-daily-action="start">Bắt đầu</button>';
    } else if (active) {
      content = '<div class="daily-meta"><strong>Câu ' + (round.position + 1) + '/' + model.count +
        '</strong><span id="daily-clock" role="timer"></span><span>Cảnh báo ' + (session.incidents ?? 0) + '/3</span></div>' +
        '<h2 class="question-text">' + safe(round.question) + '</h2>';
      if ((session.incidents ?? 0) >= 3) {
        content += '<p>Đã đủ 3 lần cảnh báo. Đang xác nhận hủy lượt.</p>' +
          '<button class="button secondary" data-daily-action="sync">Đồng bộ</button>';
      } else if (!playing || away) {
        content += '<button class="button primary" data-daily-action="resume">Tiếp tục thi</button>';
      } else {
        content += '<form class="answer-form with-submit" id="daily-answer-form" autocomplete="off">' +
          '<label for="daily-answer">Đáp án của bạn</label><input id="daily-answer" name="answer" maxlength="300" enterkeyhint="send">' +
          '<button class="button primary" type="submit">Nộp</button></form>' +
          '<p class="daily-hint">Enter để nộp hoặc bỏ qua khi ô trống.</p>';
      }
    } else if (model.state === "void") {
      content = '<h2>Lượt thi đã bị hủy</h2><p>Bạn đã có 3 lần cảnh báo. Lượt này không được tính điểm và đã khóa thi lại trong hôm nay.</p>';
    } else {
      content = '<h2>Đã kết thúc lượt thi</h2><p><strong>' + model.points + '</strong> / 100 điểm</p>';
    }
    const alert = message ? '<p class="daily-notice" role="status">' + safe(message) + '</p>' : "";
    const shown = history ?? model;
    const account = model?.localAuth && model.leaderboard
      ? '<button class="button quiet" data-daily-action="logout">Đăng xuất</button>' : "";
    daily.innerHTML = '<section class="stage"><div class="daily-meta"><button class="button quiet" data-daily-action="exit">Về sảnh</button>' +
      account + '</div>' +
      '<div class="stage-head"><h1 tabindex="-1">Daily Quest</h1></div><div class="panel daily-quiz">' +
      alert + content + '</div>' + (model?.leaderboard ? standings(model, shown) + review(shown) : "") + '</section>';
    const field = daily.querySelector("#daily-answer");
    if (field) field.focus({preventScroll:true});
    updateClock();
  }

  function apply(data) {
    if (model?.day === data.day) {
      if (["void","finished"].includes(model.state) && data.state === "active") return;
      if (model.round && data.round && model.round.position > data.round.position) return;
    }
    if (model?.day !== data.day || data.state === "active") history = null;
    model = data;
    clockOffset = data.serverNow - Date.now();
    if (session.day !== data.day) {
      session.day = data.day;
      session.incidents = 0;
    }
    if (data.round) session.incidents = Math.max(session.incidents ?? 0, data.round.incidents);
    storeSession();
    if (["void","finished"].includes(data.state)) {
      playing = false;
      away = false;
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      clearInterval(timer);
    }
    if (!daily.hidden) render();
  }

  async function loadStatus() {
    if (busy) return;
    busy = true;
    try {
      message = "";
      apply(await post("status"));
    } catch (error) {
      if (error.message === "sign_in") model = {state:"sign_in", localAuth:error.localAuth};
      else message = messages[error.message] ?? messages.unavailable;
      if (!daily.hidden) render();
    } finally {
      busy = false;
    }
  }

  function updateClock() {
    if (daily.hidden || model?.state !== "active") return;
    const clock = daily.querySelector("#daily-clock");
    const remaining = Math.max(0, model.round.deadline - (Date.now() + clockOffset));
    if (clock) clock.textContent = Math.ceil(remaining / 1000) + " giây";
    if (!remaining && !busy) {
      if ((session.incidents ?? 0) >= 3) syncIncident();
      else loadStatus();
    }
  }

  async function enter() {
    if (busy) return;
    busy = true;
    try {
      if (canFullscreen && !document.fullscreenElement) {
        try {
          await document.documentElement.requestFullscreen();
        } catch {
          message = "Hãy cho phép toàn màn hình rồi bấm lại.";
          render();
          return;
        }
      }
      const data = await post(model?.state === "active" ? "status" : "start");
      playing = data.state === "active";
      away = false;
      message = "";
      apply(data);
      if (playing && (document.hidden || (canFullscreen && !document.fullscreenElement))) markAway();
      else if (playing && session.incidents > data.round.incidents) syncIncident();
    } catch (error) {
      message = messages[error.message] ?? messages.unavailable;
      render();
    } finally {
      busy = false;
    }
  }

  async function syncIncident() {
    try {
      apply(await post("incident", {incidents:session.incidents ?? 0}, true));
    } catch {
      message = "Chưa gửi được cảnh báo. Hệ thống sẽ thử lại khi có kết nối.";
      if (!daily.hidden) render();
    }
  }

  function markAway() {
    if (!playing || away || model?.state !== "active") return;
    away = true;
    session.incidents = Math.min(3, (session.incidents ?? 0) + 1);
    storeSession();
    message = "Hệ thống ghi nhận bạn đã rời màn hình thi.";
    if (!daily.hidden) render();
    syncIncident();
  }

  async function open() {
    daily.hidden = false;
    lobby.hidden = true;
    document.body.dataset.daily = "true";
    render();
    daily.querySelector("h1")?.focus();
    clearInterval(timer);
    timer = setInterval(updateClock, 500);
    await loadStatus();
    if (model?.state === "active" && session.incidents > model.round.incidents) syncIncident();
  }

  function close(returnFocus = true) {
    if (busy && returnFocus) return;
    const wasAccount = viewingAccount;
    viewingAccount = false;
    markAway();
    playing = false;
    away = false;
    daily.hidden = true;
    lobby.hidden = false;
    delete document.body.dataset.daily;
    clearInterval(timer);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (returnFocus) {
      const button = wasAccount ? accountButton : lobby.querySelector("[data-action='daily']");
      button?.focus();
    }
  }

  document.addEventListener("olympia:navigate", event => {
    if (event.detail === "account" && hasAccount) openAccount();
    else if (viewingAccount) close(false);
  });
  if (hasAccount) refreshAccount();

  document.addEventListener("click", event => {
    if (event.target.closest('[data-action="daily"]')) open();
  });
  async function accountAction(action, fields) {
    if (busy) return;
    const fromAccount = viewingAccount;
    busy = true;
    try {
      await auth(action, fields);
      clearRoundView();
      if (action === "logout") {
        registering = false;
        loginName = "";
        if (hasAccount) {
          accountInfo = {username:null};
          accountButton.textContent = "Đăng nhập";
          accountButton.title = "Đăng nhập";
        }
      }
      const loaded = await refreshAccount();
      message = fromAccount && !loaded ? messages.auth_unavailable : "";
    } catch (error) {
      message = messages[error.message] ?? messages.auth_unavailable;
      if (!daily.hidden) {
        render();
        daily.querySelector("#daily-password")?.focus();
      }
      return;
    } finally {
      busy = false;
    }
    if (daily.hidden) return;
    if (viewingAccount) {
      render();
      daily.querySelector(accountInfo?.username ? "h1" : "#daily-login")?.focus();
    } else if (!fromAccount) {
      await loadStatus();
    }
  }

  daily.addEventListener("click", event => {
    const action = event.target.closest("[data-daily-action]")?.dataset.dailyAction;
    if (action === "start" || action === "resume") enter();
    if (action === "exit") close();
    if (action === "refresh") loadStatus();
    if (action === "sync") syncIncident();
    if (action === "logout") accountAction("logout");
    if ((action === "account-info" || action === "account-stats") && !busy) {
      accountSection = action.slice("account-".length);
      render();
      daily.querySelector('[aria-current="page"]')?.focus();
    }
    if (action === "toggle-register" && !busy) {
      loginName = daily.querySelector("#daily-login")?.value ?? "";
      registering = !registering;
      message = "";
      render();
      daily.querySelector("#daily-login")?.focus();
    }
  });
  daily.addEventListener("submit", async event => {
    const form = event.target;
    if (form.id === "daily-login-form") {
      event.preventDefault();
      if (busy) return;
      loginName = form.elements.username.value.trim();
      await accountAction(registering ? "register" : "login", {username:loginName, password:form.elements.password.value});
      return;
    }
    if (form.id === "daily-history-form") {
      event.preventDefault();
      if (busy) return;
      busy = true;
      const day = form.elements.day.value;
      try {
        history = day === model.day ? null : await post("history", {day});
        message = "";
      } catch (error) {
        message = messages[error.message] ?? messages.unavailable;
      } finally {
        busy = false;
        render();
        daily.querySelector("#daily-history-day")?.focus();
      }
      return;
    }
    if (form.id !== "daily-answer-form") return;
    event.preventDefault();
    if (busy || !playing || away || model?.state !== "active" || session.incidents >= 3) return;
    const answer = event.target.elements.answer.value;
    busy = true;
    try {
      const data = await post("answer", {answer, position:model.round.position, incidents:session.incidents ?? 0});
      if (!away) message = "";
      apply(data);
    } catch (error) {
      message = messages[error.message] ?? messages.unavailable;
      daily.querySelector(".daily-notice")?.remove();
      const alert = document.createElement("p");
      alert.className = "daily-notice";
      alert.setAttribute("role", "status");
      alert.textContent = message;
      daily.querySelector(".daily-quiz").prepend(alert);
    } finally {
      busy = false;
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) markAway();
  });
  document.addEventListener("fullscreenchange", () => {
    if (canFullscreen && !document.fullscreenElement) markAway();
  });
  window.addEventListener("pagehide", markAway);
  window.addEventListener("online", () => {
    if (model?.state === "active" && session.incidents > model.round.incidents) syncIncident();
  });
})();
