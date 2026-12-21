/* 관리자 → 설정 → 직원 계정: 아이디·비밀번호·권한을 바로 부여 (접속 코드 없이) */
(function(){
  ADMIN_VIEWS.accounts="직원 계정";
  const g=ADMIN_GROUPS.find(x=>x.k==="g_set"); if(g&&!g.views.includes("accounts")) g.views.unshift("accounts");
  const ROLE_LABEL={admin:"관리자 (전체 권한)",viewer:"보기 전용 (관리자 화면 열람)",eval:"평가자 (협력사 평가 작성)",view:"열람자 (협력사 평가 조회)",partner:"파트너"};
  const short=e=>String(e||"").replace(/@asetec\.co\.kr$/,"");
  let cache=null, showPartners=false;

  async function call(body){
    const {data,error}=await window.ppSupabase.functions.invoke("pp-admin-account",{body});
    if(error){let m;try{m=(await error.context.json()).error}catch(e){} throw new Error(m||"요청을 처리하지 못했습니다.")}
    if(data&&data.error) throw new Error(data.error);
    return data;
  }
  function roleSelect(name,val){return `<select name="${name}">${Object.entries(ROLE_LABEL).map(([k,l])=>`<option value="${k}"${k===val?" selected":""}>${esc(l)}</option>`).join("")}</select>`}

  ADMIN_R.accounts=function(m){
    editing=false;
    if(!isAdmin){m.innerHTML=head("직원 계정","")+`<div class="empty"><b>관리자만 볼 수 있습니다</b>보기 전용 계정에서는 계정 관리를 할 수 없습니다.</div>`;return}
    m.innerHTML=head("직원 계정","직원에게 아이디와 비밀번호를 바로 만들어 줍니다. 접속 코드나 메일 인증이 필요 없습니다.")+
    `<div class="panel stack"><h2>새 계정 만들기</h2>
      <form id="acNew" class="stack" autocomplete="off">
        <div class="grid2" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px">
          <label class="f"><span>아이디 (회사 메일)</span><input name="id" required placeholder="예: hong@asetec.co.kr"></label>
          <label class="f"><span>이름</span><input name="name" placeholder="예: 홍길동"></label>
          <label class="f"><span>비밀번호 (8자 이상)</span><input name="password" type="text" minlength="8" required autocomplete="new-password" data-gen></label>
          <label class="f"><span>권한</span>${roleSelect("role","viewer")}</label>
        </div>
        <label class="small"><input type="checkbox" name="mc" checked> 첫 로그인 때 새 비밀번호를 정하게 하기</label>
        <div class="row"><button class="btn" type="submit">계정 만들기</button><span id="acMsg" class="small" role="status"></span></div>
        <p class="small muted" style="margin:0">회사 메일 주소가 로그인 아이디가 됩니다(@ 없이 넣으면 @asetec.co.kr이 붙습니다). 회사 메일(직원) 계정은 위키와 같은 회사 계정(ONE ID) 비밀번호로 로그인하므로 여기서 정한 비밀번호는 쓰이지 않습니다. 비밀번호 칸에는 매번 무작위 값이 채워집니다(파트너 계정은 이 값을 따로 전달).</p>
      </form></div>
     <div class="panel stack"><h2>여러 명 한 번에 만들기</h2>
      <form id="acBulk" class="stack" autocomplete="off">
        <label class="f"><span>한 줄에 한 명: 회사메일, 이름 (이름은 생략 가능)</span><textarea name="lines" rows="6" placeholder="hong@asetec.co.kr, 홍길동&#10;kim@asetec.co.kr, 김철수"></textarea></label>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px">
          <label class="f"><span>초기 비밀번호</span><input name="password" type="text" minlength="8" required data-gen></label>
          <label class="f"><span>권한 (모두 같게)</span>${roleSelect("role","viewer")}</label>
        </div>
        <label class="small"><input type="checkbox" name="mc" checked> 첫 로그인 때 새 비밀번호를 정하게 하기</label>
        <div class="row"><button class="btn" type="submit">한 번에 만들기</button><span id="acBulkMsg" class="small" role="status"></span></div>
        <div id="acBulkRes"></div>
      </form></div>
     <div class="panel stack"><div class="row" style="justify-content:space-between"><h2 style="margin:0">계정 목록</h2>
       <label class="small"><input type="checkbox" id="acShowP"${showPartners?" checked":""}> 파트너 계정도 보기</label></div>
       <div id="acList"><p class="muted small">불러오는 중…</p></div></div>`;
    fillRandom(m);
    const f=$("#acNew");
    f.onsubmit=async e=>{
      e.preventDefault();const o=Object.fromEntries(new FormData(f));const msg=$("#acMsg");msg.textContent="만드는 중…";
      try{const r=await call({action:"create",id:o.id,name:o.name,password:o.password,role:o.role,must_change:!!o.mc});msg.textContent="";toast(`계정을 만들었습니다: ${short(r.email)}`);f.reset();fillRandom(f);f.role.value="viewer";load()}
      catch(err){msg.textContent=err.message}
    };
    const fb=$("#acBulk");
    fb.onsubmit=async e=>{
      e.preventDefault();const o=Object.fromEntries(new FormData(fb));const msg=$("#acBulkMsg");
      const rows=String(o.lines||"").split(/\r?\n/).map(l=>l.trim()).filter(Boolean).map(l=>{const [id,...n]=l.split(/[,\t]/);return {id:id.trim(),name:n.join(" ").trim()}});
      if(!rows.length){msg.textContent="한 줄에 한 명씩 넣어 주세요.";return}
      msg.textContent=`${rows.length}명 만드는 중…`;
      try{const r=await call({action:"bulk_create",rows,password:o.password,role:o.role,must_change:!!o.mc});
        const ok=r.results.filter(x=>x.ok).length;msg.textContent=`완료: ${ok}명 생성, ${r.results.length-ok}명 실패`;
        $("#acBulkRes").innerHTML=r.results.filter(x=>!x.ok).map(x=>`<div class="small" style="color:#c0392b">${esc(x.email)}: ${esc(x.error)}</div>`).join("");
        if(ok)fb.lines.value=r.results.filter(x=>!x.ok).map(x=>x.email).join("\n");load()}
      catch(err){msg.textContent=err.message}
    };
    $("#acShowP").onchange=e=>{showPartners=e.target.checked;draw()};
    load();
  };
  /* 공통 초기 비밀번호를 쓰지 않도록 칸마다 무작위 값(12자) 채움 */
  function randomPw(){const c="ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789",b=crypto.getRandomValues(new Uint8Array(12));return Array.from(b,x=>c[x%c.length]).join("")}
  function fillRandom(root){root.querySelectorAll("input[data-gen]").forEach(i=>{i.value=randomPw()})}
  async function load(){
    try{cache=await call({action:"list"})}catch(e){const el=$("#acList");if(el)el.innerHTML=`<p class="small" style="color:#c0392b">${esc(e.message)}</p>`;return}
    draw();
  }
  function draw(){
    const el=$("#acList");if(!el||!cache)return;
    const list=cache.users.filter(u=>showPartners||u.role!=="partner").sort((a,b)=>a.role.localeCompare(b.role)||a.email.localeCompare(b.email));
    if(!list.length){el.innerHTML=`<p class="muted small">계정이 없습니다.</p>`;return}
    el.innerHTML=`<div class="tablewrap"><table><thead><tr><th>아이디</th><th>이름</th><th>권한</th><th>마지막 로그인</th><th></th></tr></thead><tbody>${list.map(u=>`<tr data-e="${esc(u.email)}">
      <td>${esc(short(u.email))}${u.must?' <span class="small muted">(첫 로그인 전)</span>':""}</td><td>${esc(u.name||"")}</td>
      <td>${u.email===cache.me?esc(ROLE_LABEL[u.role]):roleSelect("r",u.role)}</td>
      <td class="small">${u.last?esc(new Date(u.last).toLocaleString("ko-KR")):"-"}</td>
      <td class="row" style="gap:6px;flex-wrap:nowrap"><button class="btn ghost sm" data-a="pw">비밀번호 재설정</button>${u.email===cache.me?"":`<button class="btn ghost sm" data-a="del">삭제</button>`}</td></tr>`).join("")}</tbody></table></div>`;
    el.querySelectorAll("tr[data-e]").forEach(tr=>{
      const email=tr.dataset.e, sel=tr.querySelector("select");
      if(sel) sel.onchange=async()=>{try{await call({action:"set_role",email,role:sel.value});toast("권한을 바꿨습니다.");load()}catch(e){toast(e.message);load()}};
      tr.querySelector('[data-a="pw"]').onclick=()=>pwForm(email);
      const d=tr.querySelector('[data-a="del"]');
      if(d) d.onclick=()=>delForm(email);
    });
  }
  function pwForm(email){
    const p=openDrawer("비밀번호 재설정","");
    p.innerHTML=`<form class="panel stack" id="acPw"><p style="margin:0"><b>${esc(short(email))}</b>의 새 비밀번호를 정합니다.</p>
      <label class="f"><span>새 비밀번호 (8자 이상)</span><input name="password" type="text" minlength="8" required autocomplete="new-password" data-gen></label>
      <label class="small"><input type="checkbox" name="mc" checked> 다음 로그인 때 새 비밀번호를 정하게 하기</label>
      <div class="row"><button class="btn" type="submit">바꾸기</button></div></form>`;
    fillRandom(p);
    p.querySelector("#acPw").onsubmit=async e=>{e.preventDefault();try{await call({action:"reset_password",email,password:e.target.password.value,must_change:e.target.mc.checked});toast("비밀번호를 바꿨습니다.");closeDrawer()}catch(err){toast(err.message)}};
  }
  function delForm(email){
    const p=openDrawer("계정 삭제","");
    p.innerHTML=`<div class="panel stack"><p style="margin:0"><b>${esc(short(email))}</b> 계정을 삭제합니다. 이 계정으로 다시 로그인할 수 없고, 되돌릴 수 없습니다. (입력해 둔 파트너 자료는 남습니다.)</p>
      <div class="row"><button class="btn" id="acDelGo">삭제</button><button class="btn ghost" id="acDelNo">취소</button></div></div>`;
    p.querySelector("#acDelNo").onclick=closeDrawer;
    p.querySelector("#acDelGo").onclick=async()=>{try{await call({action:"delete",email});toast("삭제했습니다.");closeDrawer();load()}catch(err){toast(err.message)}};
  }
})();
