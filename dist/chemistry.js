"use strict";

const chemicalTerms = new Map([
  ["Na", ["natri", "sodium", "kim loại natri", "sodium metal"]],
  ["He", ["heli", "hêli", "helium"]],
  ["Cr", ["crom", "crôm", "chromium", "chrome"]],
  ["Cs", ["xesi", "xêsi", "caesium", "cesium"]],
  ["O", ["oxi", "oxy", "ôxi", "ôxy", "oxygen"]],
  ["O2", ["oxi", "oxy", "ôxi", "ôxy", "oxygen", "khí oxi", "khí oxy", "khí ôxi", "khí ôxy", "khí oxygen", "oxi phân tử", "dioxygen", "oxygen gas"]],
  ["O3", ["ozon", "ôzôn", "ôzon", "ozone", "khí ozon", "khí ozone", "trioxygen"]],
  ["Li", ["liti", "lithi", "lithium"]],
  ["C", ["cacbon", "cácbon", "carbon"]],
  ["Al", ["nhôm", "aluminium", "aluminum"]],
  ["Fe", ["sắt", "iron"]],
  ["S", ["lưu huỳnh", "sulfur", "sulphur"]],
  ["Sα", ["lưu huỳnh tà phương", "lưu huỳnh alpha", "lưu huỳnh α", "tà phương", "orthorhombic sulfur", "rhombic sulfur", "alpha sulfur", "α-S"]],
  ["Sβ", ["lưu huỳnh đơn tà", "lưu huỳnh beta", "lưu huỳnh β", "đơn tà", "monoclinic sulfur", "beta sulfur", "β-S"]],
  ["P", ["phospho", "phốt pho", "phốtpho", "photpho", "phosphor", "phosphorus", "phốtfor"]],
  ["Ag", ["bạc", "silver"]],
  ["Fr", ["franci", "frăngxi", "francium"]],
  ["H2O", ["nước", "water"]],
  ["NH3", ["amoniac", "a-mô-ni-ắc", "ammonia", "khí amoniac", "khí ammonia"]],
  ["NH4Cl", ["amoni clorua", "amoni chloride", "ammonium chloride", "muối amoni clorua"]],
  ["NaCl", ["natri clorua", "natri chloride", "sodium chloride", "muối ăn", "muối natri clorua", "table salt"]],
  ["H2SO4", ["acid sulfuric", "axit sulfuric", "axit sunfuric", "acid sunfuric", "sulfuric acid", "sulphuric acid"]],
  ["AgNO3", ["bạc nitrat", "bạc nitrate", "silver nitrate", "bạc (I) nitrat", "silver (I) nitrate"]],
  ["CaOCl2", ["clorua vôi", "chloride of lime", "canxi oxiclorua", "calcium oxychloride"]],
  ["C2H2", ["axetilen", "axetylene", "acetilen", "acetylen", "acetylene", "ethyne", "etin", "ethin", "HC≡CH"]],
  ["CuO", ["đồng (II) oxit", "đồng (II) oxide", "oxit đồng (II)", "copper (II) oxide", "cupric oxide", "copper monoxide"]],
  ["N2O", ["đinitơ monoxit", "đinitơ oxit", "dinitrogen monoxide", "nitrous oxide", "khí cười", "oxit nitơ (I)", "nitơ (I) oxit"]],
  ["MgO", ["magie oxit", "magie oxide", "magiê oxit", "magnesium oxide", "oxit magie"]],
  ["FeO", ["sắt (II) oxit", "sắt (II) oxide", "oxit sắt (II)", "iron (II) oxide", "ferrous oxide", "iron monoxide"]],
  ["NH2", ["amino", "nhóm amino", "amino group", "-NH2"]],
  ["COOH", ["carboxyl", "cacboxyl", "nhóm carboxyl", "nhóm cacboxyl", "carboxyl group", "-COOH"]],
  ["CO", ["carbon monoxide", "cacbon monoxit"]],
  ["Co", ["coban", "cobalt"]],
  ["NO", ["nitric oxide", "nitrogen monoxide"]],
  ["No", ["nobeli", "nobelium"]]
]);

const chemicalFormulas = new Map();
for (const formula of chemicalTerms.keys()) {
  const key = formula.toLowerCase();
  chemicalFormulas.set(key, chemicalFormulas.has(key) ? null : formula);
}

function chemicalName(text) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d")
    .replace(/[‐‑–—−()-]+/g, " ").trim().replace(/\s+/g, " ").replace(/^dung dich /, "");
}

for (const [formula, names] of chemicalTerms) {
  chemicalTerms.set(formula, new Set(names.map(chemicalName)));
}

function formulaFor(text) {
  const compact = text.replace(/\s/g, "");
  if (chemicalTerms.has(compact)) return compact;
  if (compact === compact.toLowerCase() || compact === compact.toUpperCase()) {
    return chemicalFormulas.get(compact.toLowerCase()) ?? null;
  }
  return null;
}

function matchesChemicalTerm(text, expected, formulaOnly) {
  const literal = text.normalize("NFKC").trim().replace(/[.!?;,]+$/, "").trimEnd();
  const matchesPart = part => {
    const label = formulaOnly ? part : part.replace(/^(?:dung d[ịi]ch|dd\.?|kh[íi]|kim lo[ạa]i)\s+/iu, "");
    const formula = formulaFor(label);
    if (formula) return formula === expected;
    return !formulaOnly && chemicalTerms.get(expected)?.has(chemicalName(part));
  };
  if (matchesPart(literal)) return true;
  const pair = literal.match(/^(.+?)\s*\(([^()]*)\)$/u);
  return !formulaOnly && !!pair && !!(formulaFor(pair[1]) || formulaFor(pair[2]))
    && matchesPart(pair[1]) && matchesPart(pair[2]);
}

function matchesChemicalAnswer(input, expected, { unordered, formulaOnly }) {
  const parts = input.normalize("NFKC").split(/[,;/&\n]+|\s+(?:v[àa]|and)\s+|\s+\+\s+|\+(?=[a-z])/iu)
    .map(part => part.trim()).filter(Boolean);
  if (expected.length === 1) {
    return matchesChemicalTerm(input, expected[0], formulaOnly)
      || (!formulaOnly && parts.length > 1 && parts.every(part => matchesChemicalTerm(part, expected[0], false)));
  }
  if (parts.length !== expected.length) return false;
  if (!unordered) return parts.every((part, index) => matchesChemicalTerm(part, expected[index], formulaOnly));
  const remaining = [...parts];
  return expected.every(formula => {
    const index = remaining.findIndex(part => matchesChemicalTerm(part, formula, formulaOnly));
    if (index === -1) return false;
    remaining.splice(index, 1);
    return true;
  });
}
