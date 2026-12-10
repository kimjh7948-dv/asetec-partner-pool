/* 의견 남기기: 로그인한 모든 사용자 → 관리자 '의견함'에서 확인 */
(function(){
  const KINDS=["불편해요","이렇게 바꿔 주세요","오류","기타"];
  const STATUS=["접수","검토 중","반영 예정","반영 완료","보류"];
  const sb=()=>window.ppSupabase;
  const viewLabel=()=>{try{return (typeof ADMIN_VIEWS!=="undefined"&&ADMIN_VIEWS[view])||(typeof PARTNER_VIEWS!=="undefined"&&PARTNER_VIEWS[view])||view||""}catch(e){return ""}};

  const css=document.createElement("style");
  css.textContent=`.fbBtn{position:fixed;right:18px;bottom:18px;z-index:900;border:0;border-radius:999px;padding:12px 18px;background:#1d4f8f;color:#fff;font:inherit;font-weight:700;box-shadow:0 6px 20px rgba(15,39,71,.3);cursor:pointer}
  .fbBtn:hover{background:#163f73}@media(max-width:760px){.fbBtn{bottom:76px;right:12px;padding:10px 14px}}
  .fbKinds{display:flex;flex-wrap:wrap;gap:6px}.fbKinds label{border:1px solid #d5dbe5;border-radius:999px;padding:6px 12px;cursor:pointer}
  .fbKinds input{display:none}.fbKinds label:has(input:checked){background:#1d4f8f;color:#fff;border-color:#1d4f8f}
  .fbItem{border:1px solid #e3e8ef;border-radius:10px;padding:12px;margin-bottom:10px}.fbItem p{white-space:pre-wrap;margin:6px 0}`;
  document.head.appendChild(css);

  function addButton(){
    if(document.querySelector(".fbBtn")||!document.querySelector(".pplogout")||document.getElementById("ppGate"))return;
    const b=document.createElement("button");b.className="fbBtn";b.type="button";b.textContent="💬 의견 남기기";
    b.onclick=openForm;document.body.appendChild(b);
  }
  new MutationObserver(addButton).observe(document.body,{childList:true,subtree:true});

  function openForm(){
    const here=viewLabel();
    const p=openDrawer("의견 남기기","사이트를 쓰면서 불편한 점, 바꿨으면 하는 점을 자유롭게 적어 주세요. 관리자만 봅니다.");
    p.innerHTML=`<form id="fbForm" class="panel stack">
      <div class="f"><span>어떤 의견인가요?</span><div class="fbKinds">${KINDS.map((k,i)=>`<label><input type="radio" name="kind" value="${esc(k)}"${i===1?" checked":""}>${esc(k)}</label>`).join("")}</div></div>
      <label class="f"><span>어느 화면인가요?</span><input name="view" value="${esc(here)}" maxlength="60" placeholder="예: 파트너 풀"></label>
      <label class="f"><span>내용</span><textarea name="body" rows="7" required maxlength="4000" placeholder="예: 파트너 검색에서 지역을 여러 개 고를 수 있으면 좋겠습니다."></textarea></label>
      <label class="f"><span>이름 (선택)</span><input name="name" maxlength="60"></label>
      <div class="row"><button class="btn" type="submit">보내기</button><span id="fbMsg" class="small" role="status"></span></div>
    </form><div class="panel stack"><h2>내가 남긴 의견</h2><div id="fbMine" class="small muted">불러오는 중…</div></div>`;
    const f=p.querySelector("#fbForm");
    f.onsubmit=async e=>{
      e.preventDefault();const o=Object.fromEntries(new FormData(f));const msg=p.querySelector("#fbMsg");
      if(!String(o.body||"").trim()){msg.textContent="내용을 입력해 주세요.";return}
      msg.textContent="보내는 중…";
      const {error}=await sb().rpc("pp_feedback_add",{p_view:o.view||"",p_kind:o.kind||"",p_body:o.body,p_name:o.name||null});
      if(error){msg.textContent="보내지 못했습니다: "+error.message;return}
      toast("의견을 보냈습니다. 감사합니다!");f.body.value="";msg.textContent="";mine(p);
    };
    mine(p);
  }
  async function mine(p){
    const el=p.querySelector("#fbMine");if(!el)return;
    const {data,error}=await sb().rpc("pp_feedback_mine");
    if(error){el.textContent="불러오지 못했습니다.";return}
    el.innerHTML=data&&data.length?data.map(x=>`<div class="fbItem"><b>${esc(x.kind||"")}</b> · ${esc(x.view||"")} · ${esc(new Date(x.created_at).toLocaleString("ko-KR"))} · <b>${esc(x.status)}</b><p>${esc(x.body)}</p>${x.admin_note?`<div class="small">관리자 답변: ${esc(x.admin_note)}</div>`:""}</div>`).join(""):"아직 남긴 의견이 없습니다.";
  }

  /* 관리자: 설정 → 의견함 */
  ADMIN_VIEWS.feedback="의견함";
  const g=ADMIN_GROUPS.find(x=>x.k==="g_home");if(g&&!g.views.includes("feedback"))g.views.push("feedback");
  let list=null,filt="미처리";
  ADMIN_R.feedback=function(m){
    editing=false;
    if(!isAdmin){m.innerHTML=head("의견함","")+`<div class="empty"><b>관리자만 볼 수 있습니다</b>오른쪽 아래 '의견 남기기'로 의견을 보내 주세요.</div>`;return}
    m.innerHTML=head("의견함","직원·파트너가 '의견 남기기'로 보낸 의견입니다. 구분(직원/파트너)이 함께 표시됩니다.")+
      `<div class="row" style="gap:6px;margin-bottom:10px">${["미처리","전체"].concat(STATUS).map(s=>`<button class="btn ${s===filt?"":"ghost"} sm" data-f="${esc(s)}">${esc(s)}</button>`).join("")}<button class="btn ghost sm" id="fbCsv">CSV 받기</button></div><div id="fbList"><p class="muted small">불러오는 중…</p></div>`;
    m.querySelectorAll("[data-f]").forEach(b=>b.onclick=()=>{filt=b.dataset.f;ADMIN_R.feedback(m)});
    m.querySelector("#fbCsv").onclick=()=>{if(!list)return;const q=v=>`"${String(v==null?"":v).replace(/"/g,'""')}"`;
      const csv=["번호,일시,구분,이메일,이름,화면,종류,내용,상태,관리자 답변"].concat(list.map(x=>[x.id,new Date(x.created_at).toLocaleString("ko-KR"),x.who,x.email,x.name,x.view,x.kind,x.body,x.status,x.admin_note].map(q).join(","))).join("\n");
      window.claude.use("downloads").then(d=>d.save({filename:"파트너풀_의견함.csv",data:csv}))};
    load(m);
  };
  async function load(m){
    const {data,error}=await sb().rpc("pp_feedback_list");const el=m.querySelector("#fbList");if(!el)return;
    if(error){el.innerHTML=`<p class="small" style="color:#c0392b">${esc(error.message)}</p>`;return}
    list=data||[];
    const rows=list.filter(x=>filt==="전체"||(filt==="미처리"?["접수","검토 중"].includes(x.status):x.status===filt));
    el.innerHTML=rows.length?rows.map(x=>`<div class="fbItem" data-id="${x.id}">
      <div class="small"><b>#${x.id}</b> · ${x.who?`<span style="border:1px solid #1d4f8f;color:#1d4f8f;border-radius:6px;padding:0 6px">${esc(x.who)}</span> · `:""}${esc(new Date(x.created_at).toLocaleString("ko-KR"))} · ${esc(x.name||"")} ${esc(String(x.email||"").replace(/@asetec\.co\.kr$/,""))} · 화면: ${esc(x.view||"-")} · <b>${esc(x.kind||"")}</b></div>
      <p>${esc(x.body)}</p>
      <div class="row" style="gap:6px"><select data-s>${STATUS.map(s=>`<option${s===x.status?" selected":""}>${esc(s)}</option>`).join("")}</select>
      <input data-n placeholder="답변·메모 (의견 남긴 분에게 보입니다)" value="${esc(x.admin_note||"")}" style="flex:1;min-width:200px"><button class="btn ghost sm" data-save>저장</button></div></div>`).join(""):`<p class="muted small">해당하는 의견이 없습니다.</p>`;
    el.querySelectorAll(".fbItem[data-id]").forEach(it=>{
      it.querySelector("[data-save]").onclick=async()=>{
        const {error}=await sb().rpc("pp_feedback_set",{p_id:Number(it.dataset.id),p_status:it.querySelector("[data-s]").value,p_note:it.querySelector("[data-n]").value});
        if(error)toast(error.message);else{toast("저장했습니다.");load(m)}
      };
    });
  }
})();
