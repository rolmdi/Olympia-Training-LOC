"use strict";

(() => {
  const daily = document.querySelector("#daily-panel");
  const lobby = document.querySelector("#app");
  const storageKey = "olympia-daily-v1";
  const messages = {
    auth_disabled: "Daily Quest chưa được bật trên máy chủ.",
    auth_unavailable: "Chưa kết nối được dịch vụ đăng nhập. Hãy thử lại.",
    auth_rate: "Bạn đã yêu cầu quá nhiều lần. Hãy chờ rồi thử lại.",
    invalid_email: "Hãy kiểm tra địa chỉ email.",
    invalid_code: "Mã xác nhận sai hoặc đã hết hạn.",
    invalid_username: "Tên hiển thị cần 2–24 ký tự, bắt đầu bằng chữ hoặc số. Có thể dùng dấu cách, gạch dưới và gạch ngang.",
    username_taken: "Tên hiển thị này đã có người dùng.",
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
  let clockOffset = 0;
  let playing = false;
  let away = false;
  let busy = false;
  let timer;
  let message = "";
  let otpEmail = "";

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
    if (!response.ok) throw Object.assign(new Error(data.error ?? "unavailable"), { auth:data.auth });
    return data;
  }

  function post(action, payload = {}, keepalive = false) {
    return dailyRequest("/api/daily", {action, browserId:session.browserId, ...payload}, keepalive);
  }

  function auth(action, payload = {}) {
    return dailyRequest("/api/daily/auth/" + action, payload);
  }

  function showSignIn(options) {
    if (!options) {
      return '<p>Đăng nhập để ghi điểm vào thành tích của bạn.</p>' +
        '<a class="button primary" href="/signin-with-chatgpt" target="_top">Đăng nhập với ChatGPT</a>';
    }
    if (otpEmail) {
      return '<p>Nhập mã 6 chữ số đã gửi tới <strong>' + safe(otpEmail) + '</strong>.</p>' +
        '<form id="daily-verify-form" class="answer-form with-submit">' +
        '<label for="daily-code">Mã xác nhận</label>' +
        '<input id="daily-code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required>' +
        '<button class="button primary" type="submit">Đăng nhập</button></form>' +
        '<button class="button quiet" data-daily-action="change-email">Dùng email khác hoặc gửi lại mã</button>';
    }
    return '<p>Đăng nhập để thi và xem bảng thành tích.</p>' +
      '<form id="daily-email-form" class="answer-form with-submit">' +
      '<label for="daily-email">Email</label><input id="daily-email" name="email" type="email" maxlength="254" autocomplete="email" required>' +
      '<button class="button primary" type="submit">Gửi mã</button></form>' +
      (options.facebook ? '<a class="button secondary" href="/api/daily/auth/facebook">Đăng nhập với Facebook</a>' : "");
  }

  function profile(data) {
    if (!data.profile) return "";
    return '<section class="panel daily-standings"><h2>Tên trên bảng thành tích</h2>' +
      '<form id="daily-profile-form" class="answer-form with-submit">' +
      '<label for="daily-username">Tên hiển thị</label><input id="daily-username" name="username" value="' +
      safe(data.profile.username ?? "") + '" placeholder="Người chơi ' + safe(data.code) + '" minlength="2" maxlength="24" required>' +
      '<button class="button secondary" type="submit">Lưu tên</button></form>' +
      '<button class="button quiet daily-logout" data-daily-action="logout">Đăng xuất</button></section>';
  }

  function standings(data) {
    return '<section class="panel daily-standings"><h2>Bảng thành tích hôm nay</h2>' +
      '<p>Tổng điểm của bạn <strong>' + data.total + '</strong></p>' +
      (data.leaderboard.length ? '<ol>' + data.leaderboard.map(row =>
        '<li><span>' + safe(row.username ?? (data.profile ? "Người chơi " + row.code : row.code)) +
        ((row.self ?? row.code === data.code) ? ' (Bạn)' : '') +
        '</span><strong>' + row.points + ' điểm</strong></li>'
      ).join("") + '</ol>' : '<p>Chưa có lượt thi hợp lệ đã hoàn thành.</p>') + '</section>';
  }

  function render() {
    const active = model?.state === "active";
    const round = model?.round;
    let content = "";
    if (!model) {
      content = message ? '<button class="button primary" data-daily-action="refresh">Thử lại</button>' : "";
    } else if (model.state === "sign_in") {
      content = showSignIn(model.auth);
    } else if (model.state === "ready") {
      content = '<p>10 câu Khởi động trong 90 giây. Mỗi câu đúng được 10 điểm. Mỗi tài khoản thi một lượt mỗi ngày.</p>' +
        (model.profile ? '<p>Đề gồm 8 môn học, 1 câu Thể thao và 1 câu Kiến thức chung khác.</p>' : "") +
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
    daily.innerHTML = '<section class="stage"><button class="button quiet" data-daily-action="exit">Về sảnh</button>' +
      '<div class="stage-head"><h1 tabindex="-1">Daily Quest</h1></div><div class="panel daily-quiz">' +
      alert + content + '</div>' + (model?.leaderboard ? standings(model) + profile(model) : "") + '</section>';
    const field = daily.querySelector("#daily-answer");
    if (field) field.focus({preventScroll:true});
    updateClock();
  }

  function apply(data) {
    if (model?.day === data.day) {
      if (["void","finished"].includes(model.state) && data.state === "active") return;
      if (model.round && data.round && model.round.position > data.round.position) return;
    }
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
      if (error.message === "sign_in") model = {state:"sign_in", auth:error.auth};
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

  async function open(loginFailed = false) {
    daily.hidden = false;
    lobby.hidden = true;
    document.body.dataset.daily = "true";
    render();
    daily.querySelector("h1")?.focus();
    clearInterval(timer);
    timer = setInterval(updateClock, 500);
    await loadStatus();
    if (loginFailed && model?.state === "sign_in") {
      message = "Đăng nhập Facebook chưa hoàn tất. Bạn có thể thử lại hoặc dùng email.";
      render();
    }
    if (model?.state === "active" && session.incidents > model.round.incidents) syncIncident();
  }

  function close() {
    if (busy) return;
    markAway();
    playing = false;
    away = false;
    daily.hidden = true;
    lobby.hidden = false;
    delete document.body.dataset.daily;
    clearInterval(timer);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    lobby.querySelector("[data-action='daily']")?.focus();
  }

  document.addEventListener("click", event => {
    if (event.target.closest('[data-action="daily"]')) open();
  });
  async function accountAction(action, fields) {
    if (busy) return;
    busy = true;
    let reload = false;
    try {
      await auth(action, fields);
      if (action === "email") otpEmail = fields.email;
      else {
        otpEmail = "";
        if (action === "logout") model = null;
        reload = true;
      }
      message = "";
    } catch (error) {
      message = messages[error.message] ?? messages.auth_unavailable;
    } finally {
      busy = false;
    }
    if (reload) await loadStatus();
    else {
      render();
      daily.querySelector("#daily-code, #daily-email")?.focus();
    }
  }

  daily.addEventListener("click", event => {
    const action = event.target.closest("[data-daily-action]")?.dataset.dailyAction;
    if (action === "start" || action === "resume") enter();
    if (action === "exit") close();
    if (action === "refresh") loadStatus();
    if (action === "sync") syncIncident();
    if (action === "logout") accountAction("logout");
    if (action === "change-email" && !busy) {
      otpEmail = "";
      message = "";
      render();
      daily.querySelector("#daily-email")?.focus();
    }
  });
  daily.addEventListener("submit", async event => {
    const form = event.target;
    if (["daily-email-form", "daily-verify-form", "daily-profile-form"].includes(form.id)) {
      event.preventDefault();
      if (busy) return;
      if (form.id === "daily-email-form") await accountAction("email", {email:form.elements.email.value.trim()});
      if (form.id === "daily-verify-form") await accountAction("verify", {email:otpEmail, code:form.elements.code.value});
      if (form.id === "daily-profile-form") await accountAction("profile", {username:form.elements.username.value});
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
  const entry = new URL(location.href);
  if (entry.searchParams.get("daily") === "1") {
    const loginFailed = entry.searchParams.get("login") === "failed";
    entry.searchParams.delete("daily");
    entry.searchParams.delete("login");
    history.replaceState(history.state, "", entry);
    open(loginFailed);
  }
})();
