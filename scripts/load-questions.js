// Cloudflare injects a versioned manifest into the page after the game markup.
(async ({ parts, count, fallback, scripts }) => {
  const root = document.getElementById("app");
  const status = document.createElement("p");
  status.className = "panel";
  status.setAttribute("role", "status");
  root.replaceChildren(status);
  status.textContent = "Đang tải câu hỏi…";
  let loaded = 0;

  async function loadPart({ path, size }) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      try {
        const response = await fetch(attempt ? path + "?retry=" + attempt : path, {
          signal: controller.signal
        });
        if (!response.ok) throw new Error("Question download failed");
        const rows = await response.json();
        if (!Array.isArray(rows) || rows.length !== size) throw new Error("Incomplete question data");
        status.textContent = "Đang tải câu hỏi… " + ++loaded + "/" + parts.length;
        return rows;
      } catch (error) {
        if (attempt === 2) throw error;
      } finally {
        clearTimeout(timer);
      }
    }
  }

  function runScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.onload = resolve;
      script.onerror = reject;
      document.head.append(script);
    });
  }

  try {
    try {
      // Keep the original index order for reports, saved questions and tutoring.
      window.QUESTION_BANK = (await Promise.all(parts.map(loadPart))).flat();
    } catch {
      await runScript(fallback);
    }
    if (window.QUESTION_BANK?.length !== count) throw new Error("Incomplete bank");
    for (const src of scripts) await runScript(src);
  } catch {
    const retry = document.createElement("button");
    retry.className = "button primary";
    retry.textContent = "Tải lại";
    retry.onclick = () => location.reload();
    status.textContent = "Chưa tải được dữ liệu trò chơi. ";
    status.append(retry);
    root.replaceChildren(status);
  }
})(QUESTION_MANIFEST);
