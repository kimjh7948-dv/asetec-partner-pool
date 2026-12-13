"use strict";

const partnerFormFilename = "아세테크_파트너_일괄_등록_양식.xlsx";
const partnerFormMime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const partnerFormRequired = ["name", "phone", "types"];
const partnerFormLimit = 100;

function partnerFormFields() {
  const choices = (key, label, options, multiple = false) => ({
    key, label, options, multiple,
    hint: multiple ? "여러 항목은 줄바꿈 또는 | 로 구분" : "오른쪽 목록에서 선택"
  });
  return [
    {key: "name", label: "이름 / 대표자", hint: "팀·업체는 대표자 이름 입력"},
    {key: "phone", label: "휴대폰", hint: "예 010-0000-0000"},
    choices("types", "전문 분야", TYPES, true),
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
  ].map(field => ({...field, required: partnerFormRequired.includes(field.key)}));
}

function runPartnerFormWorker(file, fields) {
  return new Promise((resolve, reject) => {
    const worker = new Worker("partner-form-worker.js?v=20261210-bulk");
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
    worker.postMessage({file, fields, limit: partnerFormLimit}, file ? [file] : []);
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
  fields.forEach(({key, label, required, options, multiple, number, max = multiple ? 500 : 200}, i) => {
    let value = values[i];
    if (!value) {
      if (required) issues.push(label + " 항목을 입력해 주세요.");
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

async function reviewPartnerRows(fields, rows) {
  const [partners, refcodes] = await Promise.all([
    db.collection("partners").get(),
    db.collection("refcodes").get()
  ]);
  const registered = new Set(partners.docs.map(doc => partnerPhoneKey(doc.data().phone)));
  const activeCodes = new Set(refcodes.docs.filter(doc => doc.data().active !== false).map(doc => doc.id));
  const filePhones = new Map();
  const reviewed = rows.map(row => {
    const {data, issues} = readPartnerFormValues(fields, row.values);
    const phone = partnerPhoneKey(data.phone);
    if (phone) {
      if (!filePhones.has(phone)) filePhones.set(phone, []);
      filePhones.get(phone).push(row.number);
    }
    const refCode = (data.refCode || "").toUpperCase();
    if (refCode && !activeCodes.has(refCode)) issues.push("추천코드를 확인해 주세요.");
    return {...row, data, phone, issues: [...row.issues, ...issues]};
  });
  reviewed.forEach(row => {
    if (!row.phone) return;
    if (registered.has(row.phone)) row.issues.push("이미 등록된 휴대폰 번호입니다.");
    const duplicateRows = filePhones.get(row.phone).filter(number => number !== row.number);
    if (duplicateRows.length) row.issues.push(`${duplicateRows.join(", ")}행과 휴대폰 번호가 같습니다.`);
  });
  return reviewed;
}

function partnerBatchProfile(data) {
  return {
    name: data.name, company: data.company || "", entity: data.entity || "개인",
    teamSize: data.teamSize ?? 1, phone: data.phone, email: data.email || "",
    sido: data.sido || "", sigungu: data.sigungu || "", baseRegion: PP_SIDO_REGION[data.sido] || "",
    careerYears: String(data.careerYears ?? ""), types: data.types, skills: data.skills || "", intro: data.intro || "",
    status: data.status, availableFrom: data.availableFrom || "", regions: data.regions || [],
    desiredRate: data.desiredRate ?? null, rateUnit: data.rateUnit || UNITS[0], regionRates: data.regionRates,
    works: [], plc: [], equip: [], stages: [], cad: [], swTech: [], consultKinds: [],
    shifts: data.shifts || [], urgent: data.urgent || "", travel: false, areas: data.areas || [],
    careers: [], refCode: (data.refCode || "").toUpperCase(), refName: data.refName || "",
    refRelation: "", refYears: "", refProject: ""
  };
}

function showPartnerBatchReview(main, fields, rows) {
  const batchId = crypto.randomUUID();
  const registerLabel = `${rows.length}명 일괄 등록`;
  function draw(message = "") {
    const invalidRows = rows.filter(row => row.issues.length);
    const invalid = invalidRows.length;
    const issueTitle = message || (invalid === 1
      ? `엑셀 ${invalidRows[0].number}행을 수정해 주세요`
      : `수정할 엑셀 행이 ${invalid}개 있습니다`);
    main.innerHTML = head("파트너 일괄 등록 내용 확인", `총 ${rows.length}명 · 검사 통과 ${rows.length - invalid}명 · 수정 필요 ${invalid}명`) + `
      <section id="partnerBatchReview" class="stack" aria-label="엑셀 등록 검토">
        ${invalid ? `<div class="note bad partner-batch-issues" id="partnerBatchIssues" role="group" tabindex="-1" aria-labelledby="partnerBatchIssueTitle" aria-describedby="partnerBatchIssueHelp">
          <h2 id="partnerBatchIssueTitle">${esc(issueTitle)}</h2>
          <p id="partnerBatchIssueHelp">이번 일괄 등록에서 등록된 파트너는 0명입니다. 오류가 표시된 엑셀 행을 수정한 뒤 파일을 다시 선택해 주세요.</p>
          <ul class="row partner-batch-issue-links">
            ${invalidRows.map(({number}) => `<li><a href="#partnerBatchRow-${number}">엑셀 ${number}행</a></li>`).join("")}
          </ul>
        </div>` : '<p class="small muted" style="margin:0">행별 내용을 확인한 뒤 일괄 등록하면 모두 승인 상태로 추가됩니다.</p>'}
        <div class="tablewrap partner-batch-table" tabindex="0" aria-label="파트너 목록">
          <table>
            <thead><tr><th scope="col">엑셀 행</th><th scope="col">이름 / 업체</th><th scope="col">휴대폰</th><th scope="col">전문 분야</th><th scope="col">검토 결과</th><th scope="col">입력 내용</th></tr></thead>
            <tbody>${rows.map(({number, data, values, issues}) => `<tr id="partnerBatchRow-${number}" ${issues.length ? 'tabindex="-1"' : ""}>
              <td class="mono">${number}</td><td><b>${esc(data.name || "–")}</b><div class="small muted">${esc(data.company)}</div></td>
              <td>${esc(data.phone || "–")}</td><td>${esc(data.types?.join(", ") || "–")}</td>
              <td class="partner-batch-result">${issues.length ? `<span class="pill ap-보류">수정 필요</span><ul class="small" style="padding-left:17px;margin:5px 0 0">${issues.map(issue => `<li>${esc(issue)}</li>`).join("")}</ul>` : '<span class="pill ap-승인">검사 통과</span>'}</td>
              <td><details><summary class="small" style="cursor:pointer;white-space:nowrap">상세 보기</summary><dl class="small" style="min-width:170px;max-width:300px;overflow-wrap:anywhere">
                ${fields.map(({label}, i) => values[i] ? `<dt class="muted">${esc(label)}</dt><dd style="margin:0 0 6px;white-space:pre-wrap">${esc(values[i])}</dd>` : "").join("")}
              </dl></details></td>
            </tr>`).join("")}</tbody>
          </table>
        </div>
        <div id="partnerBatchError" role="alert"></div>
        <div class="row">
          <button type="button" class="btn accent" id="partnerBatchSave" ${invalid ? "disabled" : ""}>${registerLabel}</button>
          <button type="button" class="btn ghost" id="partnerBatchReplace" aria-haspopup="dialog">파일 다시 선택</button>
          <button type="button" class="btn ghost" id="partnerBatchCancel">취소</button>
        </div>
      </section>`;
    const review = main.querySelector("#partnerBatchReview");
    const save = review.querySelector("#partnerBatchSave");
    const replace = review.querySelector("#partnerBatchReplace");
    const cancel = review.querySelector("#partnerBatchCancel");
    const errorBox = review.querySelector("#partnerBatchError");
    const issues = review.querySelector("#partnerBatchIssues");
    let retryPending = false;
    for (const link of review.querySelectorAll(".partner-batch-issue-links a")) {
      link.onclick = event => {
        event.preventDefault();
        const row = review.querySelector(link.getAttribute("href"));
        row.focus({preventScroll: true});
        row.querySelector(".partner-batch-result").scrollIntoView({block: "nearest", inline: "nearest"});
      };
    }
    replace.onclick = () => openPartnerFormUpload(main);
    cancel.onclick = () => goView("pool");
    save.onclick = async () => {
      if (save.disabled || !isAdmin || role() !== "admin") return;
      save.disabled = replace.disabled = cancel.disabled = true;
      save.textContent = "등록 중…";
      errorBox.innerHTML = "";
      let failed = false;
      try {
        const result = await db.registerPartnerBatch(batchId, rows.map(row => ({row: row.number, profile: partnerBatchProfile(row.data)})));
        if (result.conflicts?.length) {
          for (const conflict of result.conflicts) {
            rows.find(row => row.number === conflict.row)?.issues.push(conflict.reason === "ref"
              ? "추천코드가 변경되었습니다. 코드를 다시 확인해 주세요."
              : "이미 등록된 휴대폰 번호입니다.");
          }
          if (review.isConnected) draw("검사 이후 등록 정보가 바뀌었습니다");
          return;
        }
        toast(`파트너 ${result.count}명을 등록했습니다.`);
        if (review.isConnected) goView("pool");
      } catch (error) {
        failed = true;
        const rejected = ["invalid_argument", "quota_exceeded", "resource_exhausted"].includes(error?.code);
        if (!rejected) retryPending = true;
        errorBox.innerHTML = rejected
          ? `<div class="note bad">${esc(errMsg(error))}</div>`
          : '<div class="note bad"><strong>등록 결과를 확인하지 못했습니다.</strong> 연결을 확인한 뒤 이 화면에서 같은 요청을 다시 시도해 주세요.</div>';
      } finally {
        if (review.isConnected) {
          save.disabled = replace.disabled = cancel.disabled = false;
          save.textContent = retryPending ? "같은 요청 다시 시도" : registerLabel;
          if (failed && document.activeElement === document.body) save.focus({preventScroll: true});
        }
      }
    };
    (issues || review.querySelector(".tablewrap")).focus({preventScroll: !message});
  }
  draw();
  window.scrollTo(0, 0);
}

function openPartnerFormUpload(main) {
  const drawer = openDrawer("파트너 양식 제출", "");
  drawer.innerHTML = `<form class="stack">
    <label class="partner-drop">
      <input type="file" accept=".xlsx,${partnerFormMime}" aria-label="파트너 등록 파일" aria-describedby="partnerFormHelp">
      <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg>
      <strong id="partnerFileName" role="status">엑셀 파일을 여기에 끌어다 놓으세요</strong>
      <span class="small muted" id="partnerFormHelp">.xlsx 파일 1개 · 최대 2MB · 최대 ${partnerFormLimit}명</span>
      <span class="btn ghost sm" id="partnerFilePicker">파일 선택</span>
    </label>
    <div id="partnerFormError" role="alert"></div>
    <div class="row"><button type="submit" class="btn" disabled>등록 내용 확인</button></div>
  </form>`;
  const form = drawer.querySelector("form");
  const input = form.querySelector("input");
  const button = form.querySelector("button");
  const errorBox = form.querySelector("#partnerFormError");
  const zone = form.querySelector(".partner-drop");
  const fileName = form.querySelector("#partnerFileName");
  const picker = form.querySelector("#partnerFilePicker");
  const prompt = fileName.textContent;
  let file = null;
  const showError = messages => {
    errorBox.innerHTML = `<div class="note bad"><ul style="margin:0;padding-left:18px">${messages.map(message => `<li>${esc(message)}</li>`).join("")}</ul></div>`;
  };
  function selectFile(files) {
    const selected = files[0];
    file = null;
    errorBox.innerHTML = "";
    if (files.length !== 1) {
      showError(["엑셀 파일을 한 개씩 올려 주세요."]);
    } else if (!/\.xlsx$/i.test(selected.name) || selected.size > 2 * 1024 * 1024 || !selected.size) {
      showError(["내용이 있는 2MB 이하의 엑셀(.xlsx) 파일을 선택해 주세요."]);
    } else {
      file = selected;
    }
    fileName.textContent = file ? file.name : prompt;
    picker.textContent = file ? "다른 파일 선택" : "파일 선택";
    button.disabled = !file;
    input.value = "";
  }
  input.onchange = () => selectFile(input.files);
  zone.ondragover = event => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = input.disabled ? "none" : "copy";
    zone.classList.toggle("dragging", !input.disabled);
  };
  zone.ondragleave = () => zone.classList.remove("dragging");
  zone.ondrop = event => {
    event.preventDefault();
    zone.classList.remove("dragging");
    if (!input.disabled && event.dataTransfer.types.includes("Files")) selectFile(event.dataTransfer.files);
  };
  // A file released beside the drop area must not navigate away from the current review.
  const preventFileNavigation = event => {
    if (event.dataTransfer.types.includes("Files")) event.preventDefault();
  };
  for (const type of ["dragover", "drop"]) {
    window.addEventListener(type, preventFileNavigation);
    drawerSubs.push(() => window.removeEventListener(type, preventFileNavigation));
  }
  input.focus();
  form.onsubmit = async event => {
    event.preventDefault();
    if (button.disabled || !file) return;
    input.disabled = button.disabled = true;
    zone.setAttribute("aria-disabled", "true");
    button.textContent = "파일 읽는 중…";
    errorBox.innerHTML = "";
    try {
      const fields = partnerFormFields();
      const workbook = await runPartnerFormWorker(await file.arrayBuffer(), fields);
      const active = () => drawer.isConnected && view === "pool" && role() === "admin" && isAdmin;
      if (!active()) return;
      if (workbook.legacy) {
        const [{values, issues: cellIssues}] = workbook.rows;
        const {data, issues} = readPartnerFormValues(fields, values);
        if (cellIssues.length || issues.length) { showError([...cellIssues, ...issues]); return; }
        closeDrawer();
        editing = true;
        renderProfileForm(main, {offline: true, imported: true, data});
        window.scrollTo(0, 0);
        main.querySelector("[name=name]").focus();
        return;
      }
      if (!workbook.rows.length) { showError(["엑셀 4행부터 파트너 정보를 입력해 주세요."]); return; }
      const rows = await reviewPartnerRows(fields, workbook.rows);
      if (!active()) return;
      closeDrawer();
      editing = true;
      showPartnerBatchReview(main, fields, rows);
    } catch (error) {
      showError([error.message]);
    } finally {
      input.disabled = button.disabled = false;
      zone.removeAttribute("aria-disabled");
      button.textContent = "등록 내용 확인";
    }
  };
}
