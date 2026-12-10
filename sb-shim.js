/* 아세테크 파트너 풀 — Supabase 연결 어댑터
   claude.ai 아티팩트의 window.claude.use("db"/"user"/"downloads") API를
   Supabase(docs 테이블 + 이메일 로그인)로 대신 제공합니다. */
(function(){
  const CFG = window.PP_CONFIG || {};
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
  async function readDoc(path){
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
  async function changePassword(currentPassword, newPassword){
    if(!ME?.email || (!ADMIN && (!viewerChecked || VIEWER))) throw {code:"account_read_only"};
    const {data:{session}, error:sessionError} = await sb.auth.getSession();
    if(sessionError || session?.user?.id !== ME.id) throw {code:"session_expired"};

    // Verify the old password even if the project's current-password setting is disabled.
    const {data, error} = await sb.auth.signInWithPassword({email:ME.email, password:currentPassword});
    if(error) throw error;
    if(data.user?.id !== ME.id) throw {code:"session_expired"};

    const {error:updateError} = await sb.auth.updateUser({password:newPassword, current_password:currentPassword});
    if(updateError) throw updateError;
  }
  const db = {doc: docRef, collection: p => collRef(p), staffingAction, settlementAction, adminAttention, staffingAlerts, staffingAlertContacts, staffingEmailLink};
  const user = {id: async () => ME && ME.id, canEdit: async () => ADMIN, staff: async () => STAFF, email: () => ME && ME.email, changePassword,
    canChangePassword: () => !!ME?.email && (ADMIN || (viewerChecked && !VIEWER))};
  const downloads = {save: async ({filename, data, mimeType}) => {
    const blob = new Blob(["﻿" + data], {type: mimeType || "text/csv;charset=utf-8"});
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 1000);
  }};

  /* ---------- 로그인 화면 ---------- */
  function gateHTML(){
    return `<div class="ppgate"><div class="ppbox">
      <div class="pplogo">ASETEC</div><h2>아세테크 협력 파트너 풀</h2>
      <p class="ppsub">시범 운영 중입니다. 이메일로 로그인해 주세요.</p>
      <div class="pptabs"><button data-t="in" class="on">로그인</button><button data-t="up">처음 가입</button></div>
      <form id="ppForm">
        <label>이메일 또는 아이디<input name="email" type="text" required autocomplete="username"></label>
        <label>비밀번호<input name="pw" type="password" required minlength="8" autocomplete="current-password"></label>
        <label class="ppup" hidden>비밀번호 확인<input name="pw2" type="password" minlength="8" autocomplete="new-password"></label>
        <label class="ppup" hidden>접속 코드 <small>(아세테크 담당자에게 받은 코드)</small><input name="code" autocomplete="off"></label>
        <div id="ppErr" class="pperr"></div>
        <button class="ppgo" type="submit">로그인</button>
      </form>
      <p class="ppnote">비밀번호를 잊으셨으면 아세테크 담당자에게 문의해 주세요.</p>
    </div></div>`;
  }
  function showGate(){
    let g = document.getElementById("ppGate");
    if(!g){ g = document.createElement("div"); g.id = "ppGate"; document.body.appendChild(g) }
    g.innerHTML = gateHTML();
    let mode = "in";
    const f = g.querySelector("#ppForm"), err = g.querySelector("#ppErr"), go = g.querySelector(".ppgo");
    g.querySelectorAll(".pptabs button").forEach(b => b.onclick = () => {
      mode = b.dataset.t; g.querySelectorAll(".pptabs button").forEach(x => x.classList.toggle("on", x === b));
      g.querySelectorAll(".ppup").forEach(x => { x.hidden = mode !== "up"; x.querySelector("input").required = mode === "up" });
      go.textContent = mode === "up" ? "계정 만들기" : "로그인"; err.textContent = "";
    });
    f.onsubmit = async e => {
      e.preventDefault(); err.textContent = ""; go.disabled = true;
      const o = Object.fromEntries(new FormData(f)); let email = String(o.email).trim().toLowerCase(); if(email && !email.includes("@")) email += "@asetec.co.kr"; // 아이디만 넣으면 @asetec.co.kr
      try{
        if(mode === "up"){
          if(o.pw !== o.pw2) throw new Error("비밀번호가 서로 다릅니다.");
          const {data, error} = await sb.functions.invoke("pp-signup", {body:{email, password:o.pw, code:String(o.code || "").trim()}});
          if(error){ let m = ""; try{ m = (await error.context.json()).error }catch(x){} throw new Error(m || "가입하지 못했습니다.") }
          if(data && data.error) throw new Error(data.error);
        }
        const {error} = await sb.auth.signInWithPassword({email, password:o.pw});
        if(error) throw new Error(/invalid/i.test(error.message) ? "이메일 또는 비밀번호가 맞지 않습니다." : error.message);
        location.reload();
      }catch(x){ err.textContent = x.message; go.disabled = false }
    };
  }
  function addLogout(){
    const f = document.getElementById("sidefoot"); if(!f || f.querySelector(".pplogout")) return;
    const b = document.createElement("button"); b.className = "btn ghost sm pplogout"; b.type = "button"; b.textContent = "로그아웃";
    b.onclick = async () => { await sb.auth.signOut(); location.reload() };
    f.appendChild(b);
  }

  /* window.claude 호환 객체: 로그인되어야 db를 돌려줌 */
  const ready = (async () => {
    const {data:{session}} = await sb.auth.getSession();
    if(!session){ showGate(); return false }
    ME = session.user;
    try{ const {data} = await sb.rpc("pp_is_admin"); ADMIN = !!data }catch(e){}
    if(!ADMIN){ try{ const {data,error} = await sb.rpc("pp_is_viewer"); viewerChecked = !error && typeof data === "boolean"; VIEWER = data === true }catch(e){} }
    window.PP_VIEWER = VIEWER; // 임원 보기 전용
    try{ const {data, error} = await sb.rpc("pp_staff_me"); if(!error && data) STAFF = data }catch(e){}
    new MutationObserver(addLogout).observe(document.body, {childList:true, subtree:true});
    return true;
  })();
  window.claude = {use: async name => {
    const ok = await ready;
    if(!ok) return new Promise(() => {}); // 로그인 화면 표시 중: 부팅 대기
    if(name === "db") return db; if(name === "user") return user; if(name === "downloads") return downloads;
    return null;
  }};
})();
