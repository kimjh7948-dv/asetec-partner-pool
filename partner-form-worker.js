"use strict";

importScripts("vendor/sheetjs/xlsx.mini.min.js");

const sheetName = "파트너 등록";
const title = "ASETEC 파트너 일괄 등록 양식";
const legacyTitle = "ASETEC 파트너 등록 양식";
const headerRow = 3;

self.onmessage = ({data: {file, fields, limit}}) => {
  try {
    const result = file ? readForm(file, fields, limit) : writeForm(fields, limit);
    self.postMessage({result}, file ? [] : [result]);
  } catch (error) {
    self.postMessage({error: error.message});
  }
};

function columnLabel(field) {
  return field.label + (field.required ? " *" : "");
}

function writeForm(fields, limit) {
  const rows = [
    [title],
    [`4행부터 한 행에 한 명씩 작성하세요 (최대 ${limit}명). * 항목은 필수입니다. 입력 예시는 작성 안내 시트에서 확인하세요.`],
    fields.map(columnLabel)
  ];
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  const phoneColumn = fields.findIndex(field => field.key === "phone");
  for (let r = headerRow; r < headerRow + limit; r++) {
    sheet[XLSX.utils.encode_cell({r, c: phoneColumn})] = {t: "s", v: "", z: "@"};
  }
  sheet["!ref"] = XLSX.utils.encode_range({s: {r: 0, c: 0}, e: {r: headerRow + limit - 1, c: fields.length - 1}});
  sheet["!cols"] = fields.map(({key, label}) => ({wch: key === "types" ? 32 : Math.max(17, label.length * 2 + 4)}));
  const guide = XLSX.utils.aoa_to_sheet([
    ["항목", "작성 안내", "선택 가능 값"],
    ...fields.flatMap(field => (field.options || [""]).map((option, i) =>
      [i ? "" : columnLabel(field), i ? "" : field.hint || "", option]
    ))
  ]);
  guide["!cols"] = [{wch: 29}, {wch: 48}, {wch: 35}];
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, sheetName);
  XLSX.utils.book_append_sheet(book, guide, "작성 안내");
  return XLSX.write(book, {bookType: "xlsx", type: "array", compression: true});
}

function readForm(file, fields, limit) {
  const bytes = new Uint8Array(file);
  if (bytes[0] !== 80 || bytes[1] !== 75 || bytes[2] !== 3 || bytes[3] !== 4) {
    throw new Error("엑셀(.xlsx) 파일을 선택해 주세요.");
  }
  let sheet;
  try {
    const book = XLSX.read(file, {sheets: sheetName, cellDates: true, cellText: false});
    sheet = book.Sheets[sheetName];
  } catch {
    throw new Error("엑셀 파일을 읽지 못했습니다. 파일을 열어 .xlsx 형식으로 다시 저장해 주세요.");
  }
  if (sheet?.A1?.v === legacyTitle && fields.every(({label}, i) => sheet["A" + (i + 4)]?.v === label)) {
    const issues = [];
    const values = fields.map((field, i) => readCell(sheet["B" + (i + 4)], field, issues));
    return {legacy: true, rows: [{values, issues}]};
  }
  const cellAt = (r, c) => sheet[XLSX.utils.encode_cell({r, c})];
  if (sheet?.A1?.v !== title || fields.some((field, c) => cellAt(headerRow - 1, c)?.v !== columnLabel(field))) {
    throw new Error("양식의 열 제목이 일치하지 않습니다. 파트너 풀에서 새 양식을 내려받아 작성해 주세요.");
  }
  const exceedsLimit = Object.keys(sheet).some(address => {
    if (address.startsWith("!") || !hasValue(sheet[address])) return false;
    const {r, c} = XLSX.utils.decode_cell(address);
    return r >= headerRow + limit && c < fields.length;
  });
  if (exceedsLimit) throw new Error(`4행부터 최대 ${limit}명까지 작성할 수 있습니다. 파일을 나눠 제출해 주세요.`);
  const rows = [];
  for (let r = headerRow; r < headerRow + limit; r++) {
    const cells = fields.map((_, c) => cellAt(r, c));
    if (!cells.some(hasValue)) continue;
    const issues = [];
    const values = cells.map((cell, i) => readCell(cell, fields[i], issues));
    rows.push({number: r + 1, values, issues});
  }
  return {legacy: false, rows};
}

function hasValue(cell) {
  return !!cell && (cell.f || cell.F || cell.t === "e" || String(cell.v ?? "").trim() !== "");
}

function readCell(cell, {label, key}, issues) {
  if (!cell) return "";
  if (cell.f || cell.F || cell.t === "e") {
    issues.push(`${label} 항목에 셀 값만 입력해 주세요.`);
    return "";
  }
  if (cell.t === "d" && key === "availableFrom") return cell.v.toISOString().slice(0, 10);
  if (typeof cell.v === "number" && key === "phone" && /^1[016789]\d{7,8}$/.test(String(cell.v))) return "0" + cell.v;
  return String(cell.v ?? "").trim();
}
