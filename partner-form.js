"use strict";

const partnerFormFilename = "아세테크_파트너_등록_양식.xlsx";
const partnerFormMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const partnerFormRequired = ["name", "phone", "types"];

function partnerFormFields() {
  const choices = (key, label, options, multiple = false, required = false) => ({
    key, label, options, multiple,
    hint: [required ? "필수" : "", multiple ? "여러 항목은 줄바꿈 또는 | 로 구분" : "", options.join(" / ")].filter(Boolean).join(" · ")
  });
  return [
    {key: "name", label: "이름 / 대표자", hint: "필수"},
    {key: "phone", label: "휴대폰", hint: "필수 · 예 010-0000-0000"},
    choices("types", "전문 분야", TYPES, true, true),
    {key: "company", label: "업체 / 팀명"},
    choices("entity", "참여 형태", PP_ENT.map(([value]) => value)),
    {key: "teamSize", label: "인원 수", number: 1, hint: "비워두면 1명"},
    {key: "email", label: "이메일"},
    choices("sido", "거점 시·도", PP_SIDO.map(([value]) => value)),
    {key: "sigungu", label: "거점 시·군·구"},
    {key: "careerYears", label: "경력 (년)", number: 0},
    {key: "skills", label: "보유 기술·장비·자격", max: 5000},
    {key: "intro", label: "주요 수행 이력·자기소개", max: 5000},
    choices("status", "투입 가능 상태", STATUS.map(s => s.label)),
    {key: "availableFrom", label: "투입 가능 시작일", hint: "YYYY-MM-DD"},
    choices("regions", "장기 투입 가능 지역", REGIONS, true),
    choices("shifts", "근무 가능 시간대", PP_SHIFTS, true),
    choices("urgent", "긴급 출동", PP_URGENT),
    choices("areas", "긴급·단기 출동 가능 권역", PP_AREAS, true),
    {key: "desiredRate", label: "희망 단가 (원)", number: 0},
    choices("rateUnit", "단가 단위", UNITS),
    {key: "refCode", label: "추천코드"},
    {key: "refName", label: "추천인 이름", hint: "추천코드가 없을 때"},
    ...REGIONS.map(region => ({key: region, label: region + " 희망 일당 (원)", number: 0}))
  ];
}

function runPartnerFormWorker(file, fields) {
  return new Promise((resolve, reject) => {
    const worker = new Worker("partner-form-worker.js");
    const finish = () => {
      clearTimeout(timer);
      worker.terminate();
    };
    const timer = setTimeout(() => {
      finish();
      reject(new Error("처리 시간이 길어졌습니다. 새 양식에 내용을 옮겨 다시 시도해 주세요."));
    }, 10000);
    worker.onmessage = ({data}) => {
      finish();
      if (data.error) reject(new Error(data.error));
      else resolve(data.result);
    };
    worker.onerror = () => {
      finish();
      reject(new Error("엑셀 양식을 처리하지 못했습니다. 페이지를 새로고침해 주세요."));
    };
    worker.postMessage({file, fields}, file ? [file] : []);
  });
}

async function downloadPartnerForm(button) {
  button.disabled = true;
  try {
    const bytes = await runPartnerFormWorker(null, partnerFormFields());
    const url = URL.createObjectURL(new Blob([bytes], {type: partnerFormMime}));
    const link = document.createElement("a");
    link.href = url;
    link.download = partnerFormFilename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
  }
}

function partnerPhoneKey(value) {
  return String(value || "").replace(/[^+\d]/g, "").replace(/^\+82(?=1)/, "0");
}

function partnerFormContactIssues({phone, email}) {
  const issues = [];
  if (phone && (!/^[+\d().\s-]+$/.test(phone) || !/^(?:01[016789]\d{7,8}|\+[1-9]\d{6,14})$/.test(partnerPhoneKey(phone)))) {
    issues.push("휴대폰 번호를 확인해 주세요. (예 010-0000-0000)");
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) issues.push("이메일 형식을 확인해 주세요.");
  return issues;
}

function readPartnerFormValues(fields, values) {
  const data = {regionRates: {}};
  const issues = [];
  fields.forEach(({key, label, options, multiple, number, max = 200}, i) => {
    let value = values[i];
    if (!value) {
      if (partnerFormRequired.includes(key)) issues.push(label + " 항목을 입력해 주세요.");
      return;
    }
    if (value.length > max) {
      issues.push(label + " 항목은 " + max + "자까지 입력할 수 있습니다.");
      return;
    }
    if (options) {
      const entries = multiple ? value.split(/[|\n]+/).map(v => v.trim()).filter(Boolean) : [value];
      if (!entries.length || entries.some(v => !options.includes(v))) {
        issues.push(label + " 항목에 작성 안내에 있는 값을 입력해 주세요.");
        return;
      }
      if (multiple) value = [...new Set(entries)];
    }
    if (number !== undefined) {
      const digits = value.replace(/,/g, "");
      value = Number(digits);
      if (!/^\d+$/.test(digits) || !Number.isSafeInteger(value) || value < number) {
        issues.push(label + " 항목에 " + number + " 이상의 정수를 입력해 주세요.");
        return;
      }
    }
    if (REGIONS.includes(key)) data.regionRates[key] = value;
    else data[key] = value;
  });
  issues.push(...partnerFormContactIssues(data));
  if (data.availableFrom && calendarDay(data.availableFrom) === null) issues.push("투입 가능 시작일을 YYYY-MM-DD 형식으로 입력해 주세요.");
  data.status = STATUS.find(s => s.label === data.status)?.k || (data.availableFrom ? "free" : "later");
  return {data, issues};
}

function openPartnerFormUpload(main) {
  const drawer = openDrawer("파트너 양식 제출", "");
  drawer.innerHTML = `<form class="stack">
    <p class="small muted" id="partnerFormHelp" style="margin:0">작성한 엑셀(.xlsx)을 선택하면 등록 화면에서 내용을 확인·수정할 수 있습니다.</p>
    <label class="f"><span>파트너 등록 파일</span><input type="file" accept=".xlsx,${partnerFormMime}" aria-describedby="partnerFormHelp" required></label>
    <div id="partnerFormError" role="alert"></div>
    <div class="row"><button type="submit" class="btn">등록 내용 확인</button></div>
  </form>`;
  const form = drawer.querySelector("form");
  const input = form.querySelector("input");
  const button = form.querySelector("button");
  const errorBox = form.querySelector("#partnerFormError");
  input.focus();
  input.onchange = () => { errorBox.innerHTML = ""; };
  form.onsubmit = async event => {
    event.preventDefault();
    if (button.disabled) return;
    const file = input.files[0];
    const showError = messages => {
      errorBox.innerHTML = `<div class="note bad"><ul style="margin:0;padding-left:18px">${messages.map(message => `<li>${esc(message)}</li>`).join("")}</ul></div>`;
    };
    if (!file || !/\.xlsx$/i.test(file.name) || file.size > 2 * 1024 * 1024) {
      showError(["2MB 이하의 엑셀(.xlsx) 파일을 선택해 주세요."]);
      return;
    }
    input.disabled = button.disabled = true;
    button.textContent = "파일 읽는 중…";
    errorBox.innerHTML = "";
    try {
      const fields = partnerFormFields();
      const values = await runPartnerFormWorker(await file.arrayBuffer(), fields);
      if (!drawer.isConnected || view !== "pool" || role() !== "admin" || !isAdmin) return;
      const {data, issues} = readPartnerFormValues(fields, values);
      if (issues.length) { showError(issues); return; }
      closeDrawer();
      editing = true;
      renderProfileForm(main, {offline: true, imported: true, data});
      window.scrollTo(0, 0);
      main.querySelector("[name=name]").focus();
    } catch (error) {
      showError([error.message]);
    } finally {
      input.disabled = button.disabled = false;
      button.textContent = "등록 내용 확인";
    }
  };
}
