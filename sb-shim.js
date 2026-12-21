/* 아세테크 파트너 풀 — Supabase 연결 어댑터
   claude.ai 아티팩트의 window.claude.use("db"/"user"/"downloads") API를
   Supabase(docs 테이블 + 이메일 로그인)로 대신 제공합니다. */
(function(){
  const CFG = window.PP_CONFIG || {};
  const staffFirstLogin = CFG.staffFirstLogin === true;
  const phoneVerify = CFG.phoneVerify === true; // 파트너 가입 휴대폰 문자 인증 (pp-signup에 솔라피 시크릿이 있어야 동작)
  /* 직원 ONE ID 로그인: 회사 메일은 위키와 같은 ONE ID 비밀번호로 로그인 (회사 나스 /oneid-login 중계기) */
  const oneIdLogin = typeof CFG.oneIdLogin === "string" && CFG.oneIdLogin.startsWith("/") ? CFG.oneIdLogin.replace(/\/+$/, "") : "";
  const sb = window.supabase.createClient(CFG.url, CFG.key, {auth:{persistSession:true,autoRefreshToken:true}});
  window.ppSupabase = sb;

  let ME = null, ADMIN = false, STAFF = null, VIEWER = false, viewerChecked = false;
  const listeners = new Set();   // {kind:'doc'|'coll', path, order, fire}
  let channel = null, pollT = null;

  const parentOf = p => p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "";
  const idOf = p => p.slice(p.lastIndexOf("/") + 1);
  function fail(e){ const err = new Error((e && e.message) || "error"); err.code = (e && /permission|row-level|policy|denied|42501/i.test(e.message || e.code || "")) ? "invalid_argument" : "unavailable"; err.raw = e; return err }
  function docSnap(path, row){ return {id:idOf(path), exists:!!row, data:()=> row ? JSON.parse(JSON.stringify(row.data || {})) : undefined, ref:docRef(path), metadata:{fromCache:false}} }
  function collSnap(rows, order){
    let docs = rows.map(r => docSnap(r.path, r));
    if(order){ const f = order.field, d = order.dir === "desc" ? -1 : 1; docs.sort((a,b)=>{const x=a.data()[f], y=b.data()[f]; return (x>y?1:x<y?-1:0)*d}) }
    return {docs, empty:!docs.length, size:docs.length, metadata:{fromCache:false}, forEach:fn=>docs.forEach(fn)};
  }
  /* 보기 전용 계정: 파트너·후보·계약·가입심사는 연락처·메모를 가린 RPC로만 읽음 (개인정보는 관리자만) */
  const MASKED = ["partners","cands","contracts","approvals"];
  const viewerMasked = p => VIEWER && !ADMIN && MASKED.includes(p.split("/")[0]);
  async function viewerRead(coll, path){
    const {data, error} = await sb.rpc("pp_viewer_read", {p_coll:coll, p_path:path});
    if(error) throw fail(error);
    return data || [];
  }
  async function readDoc(path){
    if(viewerMasked(path)){ const r = await viewerRead(null, path); return r[0] || null }
    if(!ADMIN && path.startsWith("refcodes/")){
      const {data, error} = await sb.rpc("pp_refcode", {p_code:idOf(path)});
      if(error) throw fail(error);
      return data ? {path, data} : null;
    }
    const {data, error} = await sb.from("docs").select("path,data").eq("path", path).maybeSingle();
    if(error) throw fail(error);
    return data;
  }
  async function readColl(path){
    if(viewerMasked(path)) return viewerRead(path, null);
    const out = []; let from = 0;
    for(;;){
      const {data, error} = await sb.from("docs").select("path,data").eq("coll", path).range(from, from + 999);
      if(error) throw fail(error);
      out.push(...data); if(data.length < 1000) break; from += 1000;
    }
    return out;
  }
  function ping(path){ listeners.forEach(l => { if((l.kind === "doc" && l.path === path) || (l.kind === "coll" && l.path === parentOf(path))) l.fire() }) }
  async function setDoc(path, data, opt){
    const clean = JSON.parse(JSON.stringify(data || {}));
    const {error} = await sb.rpc("pp_set", {p_path:path, p_data:clean, p_merge:!!(opt && opt.merge)});
    if(error) throw fail(error); ping(path);
  }
  async function updateDoc(path, patch){
    const clean = JSON.parse(JSON.stringify(patch || {}));
    const {data, error} = await sb.rpc("pp_update", {p_path:path, p_patch:clean});
    if(error) throw fail(error);
    if(!data){ const e = new Error("not found"); e.code = "not_found"; throw e }
    ping(path);
  }
  async function delDoc(path){
    const {error} = await sb.from("docs").delete().eq("path", path);
    if(error) throw fail(error); ping(path);
  }
  async function createOfflinePartner(id, partner, privateData, approval){
    const rows = [
      {path:"partners/" + id, data:partner},
      {path:"private/" + id, data:privateData},
      {path:"approvals/" + id, data:approval}
    ];
    // 한 요청으로 세 문서를 생성합니다. 응답 유실 후 같은 등록을 재시도해도 기존 문서를 덮어쓰지 않습니다.
    const {error} = await sb.from("docs").upsert(rows, {onConflict:"path", ignoreDuplicates:true});
    if(error) throw fail(error);
    rows.forEach(row => ping(row.path));
  }
  async function registerPartnerBatch(batchId, rows){
    const {data, error} = await sb.rpc("pp_register_partner_batch", {p_batch:batchId, p_rows:rows});
    if(error) throw fail(error);
    if(data.count){
      ping("partners/");
      ping("approvals/");
    }
    return data;
  }
  function watch(kind, path, order, cb, ecb){
    const l = {kind, path, order, busy:false, again:false};
    l.fire = async () => {
      if(l.busy){ l.again = true; return } l.busy = true;
      try{
        if(kind === "doc"){ const r = await readDoc(path); if(!l.dead) cb(docSnap(path, r)) }
        else { const rows = await readColl(path); if(!l.dead) cb(collSnap(rows, order)) }
      }catch(e){ if(!l.dead && ecb) ecb(e) }
      l.busy = false; if(l.again){ l.again = false; l.fire() }
    };
    listeners.add(l); l.fire(); ensureRealtime();
    return () => { l.dead = true; listeners.delete(l) };
  }
  function ensureRealtime(){
    if(channel) return;
    channel = sb.channel("pp-docs").on("postgres_changes", {event:"*", schema:"public", table:"docs"}, p => {
      const path = (p.new && p.new.path) || (p.old && p.old.path); if(path) ping(path);
    }).subscribe();
    pollT = setInterval(() => listeners.forEach(l => l.fire()), 30000); // 실시간 연결이 끊겨도 30초마다 갱신
  }
  function docRef(path){
    return {id:idOf(path), path,
      get: async () => docSnap(path, await readDoc(path)),
      set: (d, o) => setDoc(path, d, o),
      update: p => updateDoc(path, p),
      delete: () => delDoc(path),
      onSnapshot: (cb, ecb) => watch("doc", path, null, cb, ecb),
      collection: sub => collRef(path + "/" + sub)};
  }
  function collRef(path, order){
    return {id:idOf(path), path,
      doc: id => docRef(path + "/" + (id || ("d" + Date.now().toString(36) + Math.random().toString(36).slice(2,8)))),
      orderBy: (field, dir) => collRef(path, {field, dir}),
      get: async () => collSnap(await readColl(path), order),
      add: async d => { const r = collRef(path).doc(); await r.set(d); return r },
      onSnapshot: (cb, ecb) => watch("coll", path, order, cb, ecb)};
  }
  async function staffingAction(offerId, action, payload){
    const {data,error} = await sb.rpc("pp_staffing_action", {p_offer:offerId,p_action:action,p_data:payload});
    if(error) throw fail(error);
    ping("staffing_offers/" + data.offerId);
    ping("deals/" + data.partnerId);
    ping("deals/" + data.partnerId + "/items/" + data.offerId);
    if(data.messagePath) ping(data.messagePath);
    return data;
  }
  async function settlementAction(action,payload){
    const {data,error}=await sb.rpc("pp_settlement_action",{p_action:action,p_data:payload});
    if(error)throw fail(error);
    if(action==="confirm")data.forEach(row=>ping("settlements/"+row.id));
    else if(data.path)ping(data.path);
    return data;
  }
  async function adminAttention(month,offsets){
    const {data,error}=await sb.rpc("pp_admin_attention",{p_month:month,p_offsets:offsets});
    if(error)throw fail(error);
    return data;
  }
  async function staffingAlerts(offset,read){
    const {data,error}=await sb.rpc("pp_admin_staffing_alerts",{p_offset:offset,p_read:read});
    if(error)throw fail(error);
    return data;
  }
  async function staffingAlertContacts(){
    const {data,error}=await sb.rpc("pp_admin_staffing_contacts");
    if(error)throw fail(error);
    return data;
  }
  async function staffingEmailLink(link){
    const {data,error}=await sb.rpc("pp_admin_staffing_email_link",{p_link:link});
    if(error)throw fail(error);
    return data;
  }
  /* 개인 계정(보기 전용 직원 포함)은 본인 비밀번호 변경 가능. 여러 명이 쓰는 공용 계정만 막음 */
  const SHARED_ACCOUNTS = ["asetec@asetec.co.kr"];
  const isOneId = () => ME?.app_metadata?.pp_oneid === true;
  const canChangePw = () => !!ME?.email && !isOneId() && (ADMIN || (viewerChecked && !SHARED_ACCOUNTS.includes(String(ME.email).toLowerCase())));
  async function changePassword(currentPassword, newPassword){
    if(!canChangePw()) throw {code:"account_read_only"};
    const {data:{session}, error:sessionError} = await sb.auth.getSession();
    if(sessionError || session?.user?.id !== ME.id) throw {code:"session_expired"};

    // Verify the old password even if the project's current-password setting is disabled.
    const {data, error} = await sb.auth.signInWithPassword({email:ME.email, password:currentPassword});
    if(error) throw error;
    if(data.user?.id !== ME.id) throw {code:"session_expired"};

    const {error:updateError} = await sb.auth.updateUser({password:newPassword, current_password:currentPassword});
    if(updateError) throw updateError;
  }
  const db = {doc: docRef, collection: p => collRef(p), createOfflinePartner, registerPartnerBatch, staffingAction, settlementAction, adminAttention, staffingAlerts, staffingAlertContacts, staffingEmailLink};
  const user = {id: async () => ME && ME.id, canEdit: async () => ADMIN, staff: async () => STAFF, email: () => ME && ME.email, changePassword,
    canChangePassword: () => canChangePw(), oneId: () => isOneId()};
  const downloads = {save: async ({filename, data, mimeType}) => {
    const blob = new Blob(["﻿" + data], {type: mimeType || "text/csv;charset=utf-8"});
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 1000);
  }};

  /* ---------- 로그인 화면 ---------- */
  function gateHTML(){
    return `<div class="ppgate"><div class="ppbox">
      <div class="pplogo">ASETEC</div><h2>아세테크 협력 파트너 풀</h2>
      <p class="ppsub">${oneIdLogin ? "아세테크 직원은 회사 메일과 위키(ONE ID) 비밀번호로 로그인합니다." : "시범 운영 중입니다. 이메일로 로그인해 주세요."}</p>
      <div class="pptabs${staffFirstLogin ? " staff-first-login" : ""}" role="group" aria-label="계정 메뉴"><button type="button" data-t="in" aria-pressed="true">로그인</button><button type="button" data-t="up" aria-pressed="false">처음 가입</button>${staffFirstLogin ? '<button type="button" data-t="staff" aria-pressed="false">직원 첫 로그인</button>' : ""}</div>
      <form id="ppForm">
        <label><span class="ppEmailLabel">이메일 또는 아이디</span><input name="email" type="text" required autocomplete="username"></label>
        <label class="pppw">비밀번호<input name="pw" type="password" required minlength="8" autocomplete="current-password"></label>
        <label class="ppup" hidden>비밀번호 확인<input name="pw2" type="password" minlength="8" autocomplete="new-password"></label>
        ${phoneVerify ? "" : '<label class="ppup" hidden>접속 코드 <small>담당자에게 받은 코드</small><input name="code" autocomplete="off"></label>'}
        ${phoneVerify ? `<label class="ppphone" hidden>휴대폰 번호 <small>본인 확인·중복 가입 방지·비밀번호 찾기에만 씁니다</small><span class="ppinline"><input name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="010-0000-0000" maxlength="16"><button class="btn ghost sm" type="button" id="ppSms">인증번호 받기</button></span></label>
        <label class="ppsms" hidden>문자 인증번호 <small id="ppSmsLeft"></small><input name="sms_code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6"></label>` : ""}
        ${staffFirstLogin ? `<label class="ppstaff" hidden>초기 비밀번호<input name="initial_password" type="password" autocomplete="off"></label>
        <label class="ppcode" hidden>회사 메일 인증번호<input name="staff_code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,8}" maxlength="8"></label>
        <label class="ppcode" hidden>새 비밀번호 <small>12자 이상</small><input name="new_password" type="password" minlength="12" maxlength="72" autocomplete="new-password"></label>
        <label class="ppcode" hidden>새 비밀번호 확인<input name="confirm_password" type="password" minlength="12" maxlength="72" autocomplete="new-password"></label>
        <button class="btn ghost sm" type="button" id="ppCodeAgain" hidden>인증번호 다시 받기</button>` : ""}
        ${oneIdLogin ? `<label class="ppone" hidden>새 비밀번호 <small>8자 이상 · 위키와 같이 씁니다</small><input name="one_new" type="password" minlength="8" autocomplete="new-password"></label>
        <label class="ppone" hidden>새 비밀번호 확인<input name="one_confirm" type="password" minlength="8" autocomplete="new-password"></label>` : ""}
        <div id="ppErr" class="pperr" role="alert"></div>
        <button class="ppgo" type="submit">로그인</button>
      </form>
      <p class="ppnote">${oneIdLogin ? "직원: 비밀번호는 위키(ONE ID)와 같습니다. 잊으셨으면 ONE ID 관리자에게 재설정을 요청해 주세요.<br>" : ""}${phoneVerify ? '비밀번호를 잊으셨나요? <a href="#" id="ppForgot">휴대폰으로 비밀번호 찾기</a><br><span class="ppnote-sub">휴대폰 인증 없이 가입한 계정은 아세테크 담당자에게 문의해 주세요.</span>' : "비밀번호를 잊으셨으면 아세테크 담당자에게 문의해 주세요."}</p>
      ${phoneVerify ? '<p class="ppback" hidden><a href="#" id="ppBack">로그인으로 돌아가기</a></p>' : ""}
    </div></div>`;
  }
  /* ONE ID 중계기 호출. 중계기가 없는 곳(GitHub Pages 등)에서는 null → 기존 비밀번호 로그인으로 진행 */
  const companyMail = e => /^[^@\s]+@asetec\.co\.kr$/i.test(e) && !SHARED_ACCOUNTS.includes(e);
  async function oneIdCall(path, body){
    let r;
    try{
      r = await fetch(oneIdLogin + path, {method:"POST", credentials:"same-origin", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)});
    }catch{ return null }
    if(r.status === 404 || r.status === 405) return null;
    let data;
    try{ data = await r.json() }catch{ return null }
    return {status:r.status, data:data || {}};
  }
  async function oneIdFinish(res){
    if(res.status === 200 && res.data.must_change_password === true) return "change";
    if(res.status !== 200) throw new Error(res.data.error || "회사 계정으로 로그인하지 못했습니다.");
    const {access_token, refresh_token} = res.data;
    if(!access_token || !refresh_token) throw new Error("회사 계정으로 로그인하지 못했습니다.");
    const {error} = await sb.auth.setSession({access_token, refresh_token});
    if(error) throw new Error("로그인 정보를 저장하지 못했습니다. 다시 시도해 주세요.");
    location.reload();
    return "done";
  }
  async function invokeGate(name, body, fallback){
    const {data, error} = await sb.functions.invoke(name, {body});
    if(error){
      let message;
      try{ message = (await error.context.json()).error }catch{}
      throw new Error(message || fallback);
    }
    if(data?.error) throw new Error(data.error);
  }
  function showGate(initialMode = "in", message = "", email = ""){
    let g = document.getElementById("ppGate");
    if(!g){ g = document.createElement("div"); g.id = "ppGate"; document.body.appendChild(g) }
    g.innerHTML = gateHTML();
    const app = document.querySelector(".app");
    if(app) app.inert = true;
    let mode = initialMode, codeSent = false, smsSent = false, smsTimer = null, oneCurrent = "";
    const f = g.querySelector("#ppForm"), err = g.querySelector("#ppErr"), go = g.querySelector(".ppgo");
    const copy = g.querySelector(".ppsub"), again = g.querySelector("#ppCodeAgain");
    const tabButtons = [...g.querySelectorAll(".pptabs button")];
    const toggleFields = (selector, visible) => g.querySelectorAll(selector).forEach(label => {
      label.hidden = !visible;
      const input = label.querySelector("input");
      input.required = visible;
      input.disabled = !visible;
    });
    function showMode(){
      const staff = mode === "staff";
      tabButtons.forEach(tab => {
        tab.classList.toggle("on", tab.dataset.t === mode);
        tab.setAttribute("aria-pressed", tab.dataset.t === mode);
      });
      const reset = mode === "reset", oneChange = mode === "onechange";
      toggleFields(".pppw", !staff && !oneChange);
      if(oneIdLogin) toggleFields(".ppone", oneChange);
      g.querySelector(".pptabs").hidden = reset || oneChange;
      toggleFields(".ppup", mode === "up" || reset);
      if(reset && !phoneVerify) toggleFields(".ppup:has(input[name=code])", false);
      if(phoneVerify){
        toggleFields(".ppphone", mode === "up" || reset);
        toggleFields(".ppsms", (mode === "up" || reset) && smsSent);
        g.querySelector(".ppback").hidden = !reset;
      }
      g.querySelectorAll("#ppForm > label:first-of-type").forEach(l => l.hidden = reset);
      f.elements.email.required = !reset; f.elements.email.disabled = reset;
      toggleFields(".ppstaff", staff);
      toggleFields(".ppcode", staff && codeSent);
      f.elements.email.readOnly = (staff && codeSent) || oneChange;
      f.elements.email.type = staff ? "email" : "text";
      f.elements.email.autocomplete = staff ? "email" : "username";
      g.querySelector(".ppEmailLabel").textContent = staff ? "회사 이메일" : "이메일 또는 아이디";
      f.elements.pw.autocomplete = (mode === "up" || reset) ? "new-password" : "current-password";
      g.querySelector(".pppw").firstChild.textContent = reset ? "새 비밀번호" : "비밀번호";
      copy.textContent = oneChange ? "처음 로그인하셨습니다. 앞으로 위키와 파트너풀에 함께 쓸 새 비밀번호를 정해 주세요."
        : staff ? (codeSent ? "회사 메일로 받은 인증번호를 입력하고 개인 비밀번호를 설정하세요." : "등록된 회사 이메일과 받은 초기 비밀번호를 입력하세요.")
        : reset ? "가입할 때 인증한 휴대폰 번호로 인증번호를 받아 새 비밀번호를 정하세요."
        : mode === "up" ? (phoneVerify ? "협력 파트너는 휴대폰 문자 인증으로 가입합니다. 아세테크 직원은 가입하지 않고 [로그인]으로 들어옵니다." : "아세테크 담당자에게 받은 접속 코드로 가입해 주세요.")
        : oneIdLogin ? "아세테크 직원은 회사 메일과 위키(ONE ID) 비밀번호로 로그인합니다." : "시범 운영 중입니다. 이메일로 로그인해 주세요.";
      g.querySelector(".ppnote").hidden = mode !== "in";
      if(again) again.hidden = !(staff && codeSent);
      go.textContent = oneChange ? "비밀번호 정하고 로그인" : staff ? (codeSent ? "개인 비밀번호 설정" : "인증번호 받기") : reset ? "새 비밀번호 저장" : mode === "up" ? "계정 만들기" : "로그인";
      err.textContent = "";
    }
    tabButtons.forEach(b => b.onclick = () => {
      if(go.disabled) return;
      mode = b.dataset.t;
      codeSent = false; resetSms();
      showMode();
    });
    /* 휴대폰 문자 인증: 인증번호 받기 버튼 (가입·비밀번호 찾기 공용) */
    function resetSms(){
      smsSent = false; if(smsTimer){ clearInterval(smsTimer); smsTimer = null }
      if(phoneVerify){ f.elements.sms_code.value = ""; const b = g.querySelector("#ppSms"); b.disabled = false; b.textContent = "인증번호 받기"; g.querySelector("#ppSmsLeft").textContent = "" }
    }
    if(phoneVerify){
      const smsBtn = g.querySelector("#ppSms"), left = g.querySelector("#ppSmsLeft");
      g.querySelector("#ppForgot").onclick = e => { e.preventDefault(); if(go.disabled) return; mode = "reset"; resetSms(); showMode(); f.elements.phone.focus() };
      g.querySelector("#ppBack").onclick = e => { e.preventDefault(); if(go.disabled) return; mode = "in"; resetSms(); showMode() };
      smsBtn.onclick = async () => {
        err.textContent = "";
        const phone = String(f.elements.phone.value || "").trim();
        if(!phone){ err.textContent = "휴대폰 번호를 입력해 주세요."; f.elements.phone.focus(); return }
        const body = {action:"send_code", purpose: mode === "reset" ? "reset" : "signup", phone};
        if(mode === "up" && f.elements.code){
          body.code = String(f.elements.code.value || "").trim();
          if(!body.code){ err.textContent = "접속 코드를 먼저 입력해 주세요."; f.elements.code.focus(); return }
        }
        smsBtn.disabled = true;
        try{
          await invokeGate("pp-signup", body, "인증번호를 보내지 못했습니다.");
          smsSent = true; showMode();
          copy.textContent = mode === "reset" ? "가입된 번호라면 인증번호 문자가 갑니다. 5분 안에 입력해 주세요." : "인증번호를 보냈습니다. 5분 안에 입력해 주세요.";
          f.elements.sms_code.focus();
          // 재발송은 60초 뒤부터 (서버 기준과 같게)
          let wait = 60, until = Date.now() + 300000;
          if(smsTimer) clearInterval(smsTimer);
          const tick = () => {
            const s = Math.max(0, Math.round((until - Date.now()) / 1000));
            left.textContent = s ? `남은 시간 ${Math.floor(s/60)}:${String(s%60).padStart(2,"0")}` : "만료됨 · 다시 받아 주세요";
            if(wait > 0){ wait--; smsBtn.textContent = `다시 받기 (${wait + 1})` } else { smsBtn.disabled = false; smsBtn.textContent = "다시 받기" }
            if(!s && wait <= 0){ clearInterval(smsTimer); smsTimer = null }
          };
          tick(); smsTimer = setInterval(tick, 1000);
        }catch(x){ err.textContent = x.message; smsBtn.disabled = false }
      };
    }
    if(again) again.onclick = () => {
      if(go.disabled) return;
      codeSent = false;
      f.elements.staff_code.value = "";
      showMode();
    };
    f.elements.email.value = email;
    showMode();
    if(message) copy.textContent = message;
    f.onsubmit = async e => {
      e.preventDefault(); err.textContent = ""; go.disabled = true;
      const o = Object.fromEntries(new FormData(f)); let email = String(o.email).trim().toLowerCase();
      if(mode !== "staff" && email && !email.includes("@")) email += "@asetec.co.kr";
      try{
        if(oneIdLogin && mode === "onechange"){
          if(o.one_new !== o.one_confirm) throw new Error("새 비밀번호가 서로 다릅니다.");
          const res = await oneIdCall("/change-password", {email, current:oneCurrent, password:o.one_new, confirm:o.one_confirm});
          if(!res) throw new Error("회사 계정 확인 서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.");
          if(res.status === 401){ oneCurrent = ""; mode = "in"; showMode(); throw new Error(res.data.error || "메일 주소 또는 비밀번호를 확인하세요.") }
          await oneIdFinish(res);
          return;
        }
        if(oneIdLogin && mode === "in" && companyMail(email)){
          const res = await oneIdCall("/sign-in", {email, password:o.pw});
          if(res){
            if(await oneIdFinish(res) === "change"){ oneCurrent = o.pw; mode = "onechange"; showMode(); f.elements.one_new.focus() }
            return;
          }
          // 중계기가 없는 주소: 아래 기존 비밀번호 로그인으로 진행
        }
        if(mode === "staff"){
          const setup = {email, initial_password:o.initial_password};
          if(!codeSent){
            await invokeGate("pp-staff-first-login", {...setup, action:"send_code"}, "인증번호를 요청하지 못했습니다.");
            codeSent = true;
            showMode();
            f.elements.staff_code.focus();
            return;
          }
          if(o.new_password !== o.confirm_password) throw new Error("새 비밀번호가 서로 다릅니다.");
          await invokeGate("pp-staff-first-login", {...setup, action:"set_password", code:o.staff_code, new_password:o.new_password}, "개인 비밀번호를 설정하지 못했습니다.");
          showGate("in", "개인 비밀번호를 설정했습니다. 새 비밀번호로 로그인하세요.", email);
          return;
        }
        if(mode === "reset"){
          if(o.pw !== o.pw2) throw new Error("비밀번호가 서로 다릅니다.");
          if(!smsSent) throw new Error("먼저 '인증번호 받기'를 눌러 문자 인증번호를 받아 주세요.");
          const {data, error} = await sb.functions.invoke("pp-signup", {body:{action:"reset", phone:o.phone, sms_code:String(o.sms_code || "").trim(), password:o.pw}});
          if(error){ let m; try{ m = (await error.context.json()).error }catch{} throw new Error(m || "비밀번호를 바꾸지 못했습니다.") }
          if(data?.error) throw new Error(data.error);
          resetSms();
          showGate("in", "새 비밀번호를 저장했습니다. 아래 아이디와 새 비밀번호로 로그인해 주세요.", String(data?.email || "").replace(/@asetec\.co\.kr$/i, ""));
          return;
        }
        if(mode === "up"){
          if(o.pw !== o.pw2) throw new Error("비밀번호가 서로 다릅니다.");
          if(/@asetec\.co\.kr$/.test(email)) throw new Error("아세테크 직원은 가입하지 않고 [로그인]에서 회사 메일과 위키 비밀번호로 들어옵니다.");
          const body = {email, password:o.pw, code:String(o.code || "").trim()};
          if(phoneVerify){
            if(!smsSent) throw new Error("휴대폰 번호를 입력하고 '인증번호 받기'를 눌러 주세요.");
            body.phone = o.phone; body.sms_code = String(o.sms_code || "").trim();
          }
          await invokeGate("pp-signup", body, "가입하지 못했습니다.");
        }
        const {error} = await sb.auth.signInWithPassword({email, password:o.pw});
        if(error) throw new Error(/invalid/i.test(error.message) ? "이메일 또는 비밀번호가 맞지 않습니다." : error.message);
        location.reload();
      }catch(x){ err.textContent = x.message }
      finally{ go.disabled = false }
    };
  }
  function addLogout(){
    const f = document.getElementById("sidefoot"); if(!f) return; addWho(f); if(f.querySelector(".pplogout")) return;
    const b = document.createElement("button"); b.className = "btn ghost sm pplogout"; b.type = "button"; b.textContent = "로그아웃";
    b.onclick = async () => { await sb.auth.signOut(); location.reload() };
    f.appendChild(b);
  }
  /* 사이드바 아래: 누가 로그인했는지 이름 + 아이디로 표시 */
  function myName(){
    const m = (ME && ME.user_metadata) || {};
    let n = m.name || m.display_name || m.full_name || "";
    if(!n){ try{ if(typeof S !== "undefined" && S.me && S.me.name) n = S.me.name }catch(e){} }
    return String(n);
  }
  function addWho(f){
    if(!ME) return;
    const had = f.querySelector(".ppwho");
    if(had){ if(!had.dataset.named){ const n = myName(); if(n){ had.dataset.named = "1"; had.querySelector("b").textContent = n; had.querySelector("small").textContent = had.dataset.id; had.querySelector(".ppwho-i").textContent = n.slice(0,1) } } return }
    const email = String(ME.email || "");
    const id = /@asetec\.co\.kr$/i.test(email) ? email.split("@")[0] : email;
    const w = document.createElement("div"); w.className = "ppwho";
    w.title = email;
    const n = myName(); w.dataset.id = id; if(n) w.dataset.named = "1";
    w.innerHTML = `<span class="ppwho-i" aria-hidden="true">${(n || id).slice(0,1).toUpperCase().replace(/[<>&"]/g,"")}</span><span class="ppwho-t"><b></b><small></small></span>`;
    w.querySelector("b").textContent = n || id;
    w.querySelector("small").textContent = n ? id : "로그인 중";
    f.insertBefore(w, f.firstChild);
  }

  /* window.claude 호환 객체: 로그인되어야 db를 돌려줌 */
  /* 관리자가 만든 계정의 첫 로그인: 새 비밀번호를 정해야 업무 화면이 열림 */
  function showMustChange(email){
    let g = document.getElementById("ppGate");
    if(!g){ g = document.createElement("div"); g.id = "ppGate"; document.body.appendChild(g) }
    g.innerHTML = `<div class="ppgate"><div class="ppbox">
      <div class="pplogo">ASETEC</div><h2>새 비밀번호 정하기</h2>
      <p class="ppsub">${String(email).replace(/[<>&"]/g,"")} 계정으로 처음 로그인하셨습니다. 초기 비밀번호 대신 쓸 새 비밀번호를 정해 주세요.</p>
      <form id="ppForm">
        <label>새 비밀번호 (8자 이상)<input name="pw" type="password" required minlength="8" autocomplete="new-password"></label>
        <label>새 비밀번호 확인<input name="pw2" type="password" required minlength="8" autocomplete="new-password"></label>
        <div id="ppErr" class="pperr" role="alert"></div>
        <button class="ppgo" type="submit">저장하고 시작하기</button>
      </form>
      <p class="ppnote"><a href="#" id="ppOut">다른 계정으로 로그인</a></p>
    </div></div>`;
    const f = g.querySelector("#ppForm"), err = g.querySelector("#ppErr"), go = g.querySelector(".ppgo");
    g.querySelector("#ppOut").onclick = async e => { e.preventDefault(); await sb.auth.signOut(); location.reload() };
    f.onsubmit = async e => {
      e.preventDefault(); err.textContent = ""; go.disabled = true;
      const o = Object.fromEntries(new FormData(f));
      try{
        if(o.pw !== o.pw2) throw new Error("비밀번호가 서로 다릅니다.");
        if(o.pw === "asetec0000") throw new Error("초기 비밀번호와 다른 비밀번호로 정해 주세요.");
        try{
          await invokeGate("pp-admin-account", {action:"self_set_password", password:o.pw}, "비밀번호를 바꾸지 못했습니다.");
        }catch(x){
          // 로그인 정보가 만료됨(이미 비밀번호를 바꾼 경우 포함): 로그인 화면으로 돌려보냄
          if(/다시 로그인/.test(x.message)){ await sb.auth.signOut({scope:"local"}).catch(()=>{}); showGate("in", "로그인이 만료되었습니다. 비밀번호를 이미 바꾸셨다면 새 비밀번호로, 아니면 초기 비밀번호로 다시 로그인해 주세요.", email); return }
          throw x;
        }
        // 비밀번호가 바뀌면 이전 로그인은 끊기므로 새 비밀번호로 다시 로그인
        await sb.auth.signOut({scope:"local"}).catch(()=>{});
        const {error} = await sb.auth.signInWithPassword({email, password:o.pw});
        if(error){ showGate("in", "비밀번호를 바꿨습니다. 새 비밀번호로 로그인해 주세요.", email); return }
        location.reload();
      }catch(x){ err.textContent = x.message; go.disabled = false }
    };
  }
  const ready = (async () => {
    const {data:{session}} = await sb.auth.getSession();
    if(!session){ showGate(); return false }
    if(staffFirstLogin){
      const {data:required, error} = await sb.rpc("pp_staff_first_login_required");
      if(error || typeof required !== "boolean"){
        showGate("in", "로그인 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.", session.user.email || "");
        return false;
      }
      if(required){
        await sb.auth.signOut({scope:"local"});
        showGate("staff", "회사 메일을 인증하고 개인 비밀번호를 설정해야 업무 화면을 열 수 있습니다.", session.user.email || "");
        return false;
      }
    }
    if(session.user.app_metadata && session.user.app_metadata.pp_must_change === true){
      // 저장된 로그인 정보가 오래됐을 수 있어 서버에서 다시 확인
      const {data:fresh, error:ue} = await sb.auth.getUser();
      if(ue || !fresh || !fresh.user){ await sb.auth.signOut({scope:"local"}).catch(()=>{}); showGate("in", "로그인이 만료되었습니다. 다시 로그인해 주세요.", session.user.email || ""); return false }
      if(fresh.user.app_metadata && fresh.user.app_metadata.pp_must_change === true){ showMustChange(fresh.user.email || ""); return false }
      const {error:re} = await sb.auth.refreshSession();
      if(re){ await sb.auth.signOut({scope:"local"}).catch(()=>{}); showGate("in", "비밀번호가 바뀌었습니다. 새 비밀번호로 다시 로그인해 주세요.", session.user.email || ""); return false }
      location.reload(); return false;
    }
    ME = session.user;
    { const ph = String((ME.app_metadata && ME.app_metadata.pp_phone) || ""); window.PP_VERIFIED_PHONE = /^82\d{9,10}$/.test(ph) ? ("0" + ph.slice(2)).replace(/^(\d{3})(\d{3,4})(\d{4})$/, "$1-$2-$3") : "" }
    try{ const {data} = await sb.rpc("pp_is_admin"); ADMIN = !!data }catch(e){}
    if(!ADMIN){ try{ const {data,error} = await sb.rpc("pp_is_viewer"); viewerChecked = !error && typeof data === "boolean"; VIEWER = data === true }catch(e){} }
    window.PP_VIEWER = VIEWER; // 임원 보기 전용
    try{ const {data, error} = await sb.rpc("pp_staff_me"); if(!error && data) STAFF = data }catch(e){}
    new MutationObserver(addLogout).observe(document.body, {childList:true, subtree:true});
    // 저장된 세션에는 이름이 없을 수 있어 최신 계정 정보로 한 번 갱신
    if(!myName()) sb.auth.getUser().then(r => { if(r && r.data && r.data.user){ ME = Object.assign({}, ME, {user_metadata: r.data.user.user_metadata || {}}); addLogout() } }).catch(()=>{});
    return true;
  })();
  window.claude = {use: async name => {
    const ok = await ready;
    if(!ok) return new Promise(() => {}); // 로그인 화면 표시 중: 부팅 대기
    if(name === "db") return db; if(name === "user") return user; if(name === "downloads") return downloads;
    return null;
  }};
})();
