(() => {
  const bank = window.QUESTION_BANK ?? [];
  const byId = new Map(bank.map(question => [question.questionId, question]));

  function patch(questionId, changes) {
    const question = byId.get(questionId);
    if (!question) throw new Error(`Missing question for appeal patch: ${questionId}`);
    if (changes.alias) {
      question.alias = [...new Set([...(question.alias ?? []), ...changes.alias])];
    }
    for (const [key, value] of Object.entries(changes)) {
      if (key !== "alias") question[key] = value;
    }
  }

  const aliases = new Map([
    ["30 - [ĐỊA LÝ] - [221] - [O21]", ["Lõi"]],
    ["10 - [VẬT LÝ] - [211] - [O26]", ["Không đổi"]],
    ["54 - [VẬT LÝ] - [122] - [O23]", ["Không đổi"]],
    ["45 - [VẬT LÝ] - [312] - [O24]", ["Không đổi"]],
    ["180 - [KHÁC] - [113] - [O21]", ["Vua, xe"]],
    ["186 - [VẬT LÝ] - [324] - [O17]", ["mm"]],
    ["153 - [HOÁ HỌC] - [333] - [O18]", ["Hạt electron"]],
    ["324 - [LỊCH SỬ] - [xx4] - [O18]", ["Điện Biên Phủ"]],
    ["136 - [LỊCH SỬ] - [134] - [O20]", ["Điện Biên Phủ"]],
    ["20 - [LỊCH SỬ] - [321] - [O22]", ["Điện Biên Phủ"]],
    ["115 - [LỊCH SỬ] - [232] - [O24]", ["Điện Biên Phủ"]],
    ["124 - [LỊCH SỬ] - [113] - [O24]", ["Điện Biên Phủ"]],
    ["279 - [KHÁC] - [x11] - [O18]", ["GM", "Đại kiện tướng", "Grandmaster"]],
    ["2 - [ĐỊA LÝ] - [211] - [O22]", ["Á-Âu", "Á Âu"]],
    ["274 - [VẬT LÝ] - [xx2] - [O17]", ["Ma sát trượt"]],
    ["217 - [KHÁC] - [x13] - [O24]", ["Gen Alpha", "Generation Alpha"]],
    ["138 - [ANH VĂN] - [114] - [O17]", ["11"]]
  ]);
  for (const [questionId, alias] of aliases) patch(questionId, { alias });

  patch("188 - [LỊCH SỬ] - [314] - [O25]", {
    q: "Cả ba lần kháng chiến chống quân xâm lược Mông - Nguyên đều diễn ra vào thế kỉ nào?",
    alias: ["XIII", "Thế kỉ XIII", "Thế kỷ XIII"]
  });
  patch("138 - [ANH VĂN] - [114] - [O17]", {
    q: "As of 26 October 2025, how many member countries does ASEAN have?",
    a: "Eleven",
    e: "Timor-Leste was admitted on 26 October 2025, becoming ASEAN’s 11th Member State."
  });

  for (const question of bank) {
    if (question.a === "Quần vợt") {
      question.alias = [...new Set([...(question.alias ?? []), "Tennis"])];
    }
    if (/quan họ/i.test(question.a)) {
      question.alias = [...new Set([...(question.alias ?? []), "Quan họ"])];
    }
  }
})();
