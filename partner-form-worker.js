"use strict";

importScripts("vendor/sheetjs/xlsx.mini.min.js");

const sheetName = "파트너 등록";
const title = "ASETEC 파트너 등록 양식";

self.onmessage = ({data: {file, fields}}) => {
  try {
    const result = file ? readForm(file, fields) : writeForm(fields);
    self.postMessage({result}, file ? [] : [result]);
  } catch (error) {
    self.postMessage({error: error.message});
  }
};

function writeForm(fields) {
  const rows = [
    [title],
    ["파트너 1명 기준 · B열에 입력 후 .xlsx로 저장해 주세요."],
    ["항목", "작성 내용", "작성 안내"],
    ...fields.map(({label, hint}) => [label, "", hint])
  ];
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet["!cols"] = [{wch: 29}, {wch: 41}, {wch: 76}];
  for (let r = 4; r <= rows.length; r++) sheet["B" + r].z = "@";
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, sheetName);
  return XLSX.write(book, {bookType: "xlsx", type: "array", compression: true});
}

function readForm(file, fields) {
  const bytes = new Uint8Array(file);
  if (bytes[0] !== 80 || bytes[1] !== 75 || bytes[2] !== 3 || bytes[3] !== 4) {
    throw new Error("엑셀(.xlsx) 파일을 선택해 주세요.");
  }
  let sheet;
  try {
    const book = XLSX.read(file, {sheets: sheetName, sheetRows: fields.length + 3, cellDates: true, cellText: false});
    sheet = book.Sheets[sheetName];
  } catch {
    throw new Error("엑셀 파일을 읽지 못했습니다. 파일을 열어 .xlsx 형식으로 다시 저장해 주세요.");
  }
  if (sheet?.A1?.v !== title || fields.some(({label}, i) => sheet["A" + (i + 4)]?.v !== label)) {
    throw new Error("양식의 항목이 일치하지 않습니다. 파트너 풀에서 새 양식을 내려받고 B열에 내용을 옮겨 주세요.");
  }
  return fields.map(({label, key}, i) => {
    const cell = sheet["B" + (i + 4)];
    if (!cell) return "";
    if (cell.f || cell.F || cell.t === "e") throw new Error(`${label} 항목에 셀 값만 입력해 주세요.`);
    if (cell.t === "d" && key === "availableFrom") return cell.v.toISOString().slice(0, 10);
    if (typeof cell.v === "number" && key === "phone" && /^1[016789]\d{7,8}$/.test(String(cell.v))) return "0" + cell.v;
    return String(cell.v ?? "").trim();
  });
}
