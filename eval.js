/* 아세테크 파트너 풀 — 협력사 평가 모듈
   관리자·평가자(PM·현장·구매)·열람자(구매·영업)만 볼 수 있습니다. 파트너는 DB 권한(RLS)으로 차단됩니다.
   데이터: evcos/{id} 평가 대상, evals/{id} 프로젝트 평가, evissues/{id} 이슈 기록, evcfg/main 가중치 */
"use strict";
const EV_CRIT=[
 {k:"q",l:"품질",w:25,d:"설치·배선·시공 품질, 하자·재작업"},
 {k:"sch",l:"일정 준수",w:20,d:"공정·납기·인력 투입 약속"},
 {k:"safe",l:"안전",w:15,d:"안전수칙·TBM·보호구, 사고·아차사고"},
 {k:"tech",l:"기술 역량",w:10,d:"PLC·전기·시운전 문제 해결력"},
 {k:"com",l:"협업·소통",w:10,d:"보고, 현장 태도, 고객 응대"},
 {k:"cost",l:"원가·정산",w:10,d:"견적 적정성, 무리한 추가비 요구"},
 {k:"as",l:"A/S·하자 대응",w:5,d:"요청 후 대응 속도와 마무리"},
 {k:"doc",l:"서류·규정",w:5,d:"작업일보·안전서류·세금계산서"}
];
const EV_SCALE=[[5,"매우 우수"],[4,"우수"],[3,"보통"],[2,"미흡"],[1,"매우 미흡"]];
const EV_STATUS=[
 {k:"우수",cls:"of-합의",d:"우선 추천 업체"},
 {k:"정상",cls:"st-later",d:"일반 거래"},
 {k:"주의",cls:"ap-보류",d:"관찰 필요, 투입 전 확인"},
 {k:"거래제한",cls:"ap-반려",d:"신규 투입·발주 중단"}
];
const EV_ROLES=["PM","현장소장","구매","영업","품질·안전","기타"];
const EV_ISSUE_KINDS=["품질 불량","일정 지연","안전 사고","아차사고","클레임","추가비 요구","서류 미비","무단 이탈·교체","칭찬","상태 변경 건의","기타"];
const EV_SEV=[{k:"경미",p:1},{k:"보통",p:3},{k:"중대",p:7}];
const EV_KIND=["업체","개인"];
const EVS={cos:{},evals:{},issues:{},cfg:null};
const evF={q:"",st:"",gr:"",type:"",tab:"list"};

function evWeights(){const w=(EVS.cfg&&EVS.cfg.weights)||{};const o={};EV_CRIT.forEach(c=>{const v=Number(w[c.k]);o[c.k]=isFinite(v)&&v>=0&&w[c.k]!==undefined&&w[c.k]!==""?v:c.w});return o}
function evCanWrite(){return role()==="admin"||(role()==="staff"&&staffRole==="eval")}
function evIsAdmin(){return role()==="admin"&&isAdmin}
function evDateMs(s){const t=Date.parse(String(s||"")+"T00:00:00");return isNaN(t)?0:t}
function evRecency(s){const d=daysAgo(evDateMs(s));return d<=365?1:d<=730?0.5:0.25}
function evOne(e){const W=evWeights();let a=0,b=0;EV_CRIT.forEach(c=>{const v=Number(e.scores&&e.scores[c.k]);if(v>=1&&v<=5&&W[c.k]>0){a+=v/5*W[c.k];b+=W[c.k]}});return b?Math.round(a/b*1000)/10:null}
function evGrade(n){if(n==null)return "–";return n>=90?"S":n>=80?"A":n>=70?"B":n>=60?"C":"D"}
function evGradePill(n){const g=evGrade(n);const cls={S:"of-합의",A:"st-free",B:"st-m1",C:"ap-보류",D:"ap-반려"}[g]||"st-later";return `<span class="pill ${cls}" title="${n==null?"평가 없음":n+"점"}">${g==="–"?"평가 없음":g+" 등급"}</span>`}
function evStPill(s){s=s||"정상";const x=EV_STATUS.find(v=>v.k===s)||EV_STATUS[1];return `<span class="pill ${x.cls}">${esc(s)}</span>`}
function evListOf(map,coId){return Object.entries(map).filter(([,x])=>x&&x.coId===coId).map(([id,x])=>Object.assign({_id:id},x)).sort((a,b)=>String(b.date||"").localeCompare(String(a.date||""))||(b.createdAt||0)-(a.createdAt||0))}
/* 업체 누적 점수: 항목별 최근성 가중 평균(1년 이내 1, 2년 이내 0.5, 그 이전 0.25) → 가중치 합산 → 최근 1년 이슈 감점 */
function evSummary(coId){
  const W=evWeights();const L=evListOf(EVS.evals,coId);const I=evListOf(EVS.issues,coId);
  const per={};EV_CRIT.forEach(c=>{let s=0,n=0,cnt=0;L.forEach(e=>{const v=Number(e.scores&&e.scores[c.k]);if(v>=1&&v<=5){const r=evRecency(e.date);s+=v*r;n+=r;cnt++}});per[c.k]=n?{avg:Math.round(s/n*10)/10,cnt}:null});
  let a=0,b=0;EV_CRIT.forEach(c=>{if(per[c.k]&&W[c.k]>0){a+=per[c.k].avg/5*W[c.k];b+=W[c.k]}});
  const base=b?Math.round(a/b*1000)/10:null;
  const recent=I.filter(i=>daysAgo(evDateMs(i.date))<=365);
  let ded=0,bonus=0,severe=0;recent.forEach(i=>{if(i.kind==="칭찬"){bonus+=1;return}if(i.kind==="상태 변경 건의")return;const s=EV_SEV.find(v=>v.k===i.sev);ded+=s?s.p:0;if(i.sev==="중대")severe++});
  ded=Math.min(ded,20);bonus=Math.min(bonus,3);
  const score=base==null?null:Math.max(0,Math.min(100,Math.round((base-ded+bonus)*10)/10));
  const again=L.filter(e=>e.again==="아니오").length;
  return {per,base,ded,bonus,score,n:L.length,issues:I,recent,severe,last:L[0]&&L[0].date,again,evals:L};
}
function evCoName(id){const c=EVS.cos[id];return c?c.name:"(삭제된 대상)"}
function evWatch(){
  watchColl("evcos","evcos_raw");watchColl("evals","evals_raw");watchColl("evissues","evissues_raw");watchDoc("evcfg/main","evcfg_raw");
}
/* watchColl은 S[key]에 넣으므로 EVS로 연결 */
Object.defineProperty(S,"evcos_raw",{get(){return EVS.cos},set(v){EVS.cos=v||{}}});
Object.defineProperty(S,"evals_raw",{get(){return EVS.evals},set(v){EVS.evals=v||{}}});
Object.defineProperty(S,"evissues_raw",{get(){return EVS.issues},set(v){EVS.issues=v||{}}});
Object.defineProperty(S,"evcfg_raw",{get(){return EVS.cfg},set(v){EVS.cfg=v||null}});

function evBanner(){const em=(user&&user.email&&user.email())||"";return `<div class="note bad" style="margin-bottom:14px"><b>사내 한정 정보</b> · 협력사 평가는 구매·영업 의사결정용입니다. 캡처·외부 전달·평가 대상에게 공개하지 마세요. 개인 엔지니어 평가는 개인정보에 해당합니다.${em?` <span class="small muted">열람자 ${esc(em)}</span>`:""}</div>`}

ADMIN_R.eval=function(m){
  const tabs=[["list","업체 평가 현황"],["issues","이슈 기록"]].concat(evIsAdmin()?[["cfg","평가 설정"]]:[]);
  if(!tabs.some(t=>t[0]===evF.tab))evF.tab="list";
  const acts=evCanWrite()?`<button class="btn" id="evNewCo">+ 평가 대상 등록</button>${evIsAdmin()?`<button class="btn ghost" id="evFromPool">파트너 풀에서 가져오기</button>`:""}`:"";
  m.innerHTML=head("협력사 평가","프로젝트별 평가와 이슈 기록을 모아 업체 등급을 냅니다. 좋은 업체는 우선 추천하고, 문제가 반복되는 업체는 미리 걸러냅니다.",acts)+loadNote(["evcos_raw","evals_raw","evissues_raw"])+evBanner()+
   `<div class="row" role="tablist" style="margin-bottom:12px">${tabs.map(([k,l])=>`<button class="btn ${evF.tab===k?"":"ghost"} sm" data-evtab="${k}" aria-pressed="${evF.tab===k}">${esc(l)}</button>`).join("")}</div><div id="evBody"></div>`;
  m.querySelectorAll("[data-evtab]").forEach(b=>b.onclick=()=>{evF.tab=b.dataset.evtab;render()});
  const nb=$("#evNewCo");if(nb)nb.onclick=()=>evCoForm();
  const fp=$("#evFromPool");if(fp)fp.onclick=evFromPool;
  const body=$("#evBody");
  if(evF.tab==="issues")evIssuesTab(body);else if(evF.tab==="cfg")evCfgTab(body);else evListTab(body);
};

function evListTab(box){
  const ids=Object.keys(EVS.cos);
  const rows=ids.map(id=>({id,c:EVS.cos[id],s:evSummary(id)}));
  const q=evF.q.trim().toLowerCase();
  const F=rows.filter(r=>(!q||[r.c.name,r.c.contact,r.c.memo,arr(r.c.types).join(" ")].join(" ").toLowerCase().includes(q))&&(!evF.st||(r.c.status||"정상")===evF.st)&&(!evF.gr||evGrade(r.s.score)===evF.gr)&&(!evF.type||arr(r.c.types).includes(evF.type)))
   .sort((a,b)=>{const o=x=>({"거래제한":3,"주의":2,"우수":0}[x.c.status]??1);return (b.s.score??-1)-(a.s.score??-1)||o(a)-o(b)||String(a.c.name).localeCompare(String(b.c.name))});
  const cnt=k=>rows.filter(r=>(r.c.status||"정상")===k).length;
  const g=k=>rows.filter(r=>evGrade(r.s.score)===k).length;
  const sev=rows.filter(r=>r.s.severe).length;
  box.innerHTML=`<div class="stack">
   <div class="kpis">
    <div class="kpi"><span class="l">평가 대상</span><span class="n">${rows.length}</span></div>
    <div class="kpi"><span class="l">S·A 등급</span><span class="n">${g("S")+g("A")}</span></div>
    <div class="kpi ${cnt("주의")?"hl":""}"><span class="l">주의</span><span class="n">${cnt("주의")}</span></div>
    <div class="kpi ${cnt("거래제한")?"hl":""}"><span class="l">거래제한</span><span class="n">${cnt("거래제한")}</span></div>
    <div class="kpi"><span class="l">최근 1년 중대 이슈 업체</span><span class="n">${sev}</span></div>
   </div>
   <div class="row" style="flex-wrap:wrap;gap:8px">
    <input type="text" id="evQ" placeholder="업체명·분야·담당자 검색" value="${esc(evF.q)}" style="max-width:240px">
    <select id="evSt" style="width:auto"><option value="">상태 전체</option>${EV_STATUS.map(s=>`<option ${evF.st===s.k?"selected":""}>${s.k}</option>`).join("")}</select>
    <select id="evGr" style="width:auto"><option value="">등급 전체</option>${["S","A","B","C","D"].map(x=>`<option ${evF.gr===x?"selected":""}>${x}</option>`).join("")}</select>
    <select id="evTy" style="width:auto"><option value="">분야 전체</option>${TYPES.map(t=>`<option ${evF.type===t?"selected":""}>${esc(t)}</option>`).join("")}</select>
   </div>
   ${F.length?`<div class="tablewrap"><table><thead><tr><th>평가 대상</th><th>분야</th><th>등급</th><th class="num">점수</th><th class="num">평가</th><th>최근 평가</th><th class="num">이슈(1년)</th><th>상태</th></tr></thead><tbody>${F.map(r=>`<tr class="click" data-ev="${esc(r.id)}" ${r.c.status==="거래제한"?'style="background:var(--bad-soft)"':r.c.status==="주의"?'style="background:var(--warn-soft)"':""}><td><b>${esc(r.c.name)}</b> <span class="tag">${esc(r.c.kind||"업체")}</span>${r.s.severe?' <span class="tag" style="color:var(--bad)">중대 이슈</span>':""}</td><td class="small">${esc(arr(r.c.types).slice(0,2).join(", "))}${arr(r.c.types).length>2?" 외":""}</td><td>${evGradePill(r.s.score)}</td><td class="num"><b>${r.s.score==null?"–":r.s.score}</b>${r.s.ded?`<div class="small" style="color:var(--bad)">감점 −${r.s.ded}</div>`:""}</td><td class="num">${r.s.n}</td><td class="small muted">${esc(r.s.last||"–")}</td><td class="num">${r.s.recent.filter(i=>i.kind!=="칭찬").length||"<span class='muted'>·</span>"}</td><td>${evStPill(r.c.status)}</td></tr>`).join("")}</tbody></table></div>`:
   `<div class="empty"><b>${rows.length?"조건에 맞는 대상이 없습니다":"아직 평가 대상이 없습니다"}</b>${rows.length?"검색어나 필터를 바꿔 보세요.":evCanWrite()?"위의 '+ 평가 대상 등록'으로 협력사를 추가하고, 프로젝트가 끝나면 평가를 남겨 주세요.":"평가자가 업체를 등록하면 여기에 표시됩니다."}</div>`}
   <details class="terms"><summary class="small">점수·등급 계산 방법</summary><div class="small muted" style="padding:8px 2px">
    항목별 5점 척도를 가중치(${EV_CRIT.map(c=>`${esc(c.l)} ${evWeights()[c.k]}`).join(" · ")})로 합산해 100점으로 환산합니다. 평가하지 않은 항목은 빼고 계산합니다.<br>
    여러 평가는 최근 것에 더 무게를 둡니다(1년 이내 1배, 2년 이내 0.5배, 그 이전 0.25배).<br>
    최근 1년 이슈 감점: 경미 −1, 보통 −3, 중대 −7 (최대 −20). 칭찬 기록은 +1 (최대 +3).<br>
    등급: S 90점 이상 · A 80점대 · B 70점대 · C 60점대 · D 60점 미만. 상태(우수·주의·거래제한)는 점수와 별도로 관리자가 지정합니다.</div></details>
  </div>`;
  const q$=$("#evQ");q$.oninput=()=>{evF.q=q$.value;const p=q$.selectionStart;render();const n=$("#evQ");if(n){n.focus();n.setSelectionRange(p,p)}};
  $("#evSt").onchange=e=>{evF.st=e.target.value;render()};$("#evGr").onchange=e=>{evF.gr=e.target.value;render()};$("#evTy").onchange=e=>{evF.type=e.target.value;render()};
  box.querySelectorAll("tr[data-ev]").forEach(r=>r.onclick=()=>evOpen(r.dataset.ev));
}

function evBars(s){
  const W=evWeights();
  return `<div class="stack" style="gap:6px">${EV_CRIT.map(c=>{const p=s.per[c.k];const pct=p?p.avg/5*100:0;const col=!p?"var(--line)":p.avg>=4?"var(--ok)":p.avg>=3?"var(--info)":p.avg>=2?"var(--warn)":"var(--bad)";
   return `<div style="display:grid;grid-template-columns:110px 1fr 64px;gap:8px;align-items:center"><span class="small">${esc(c.l)} <span class="muted">${W[c.k]}</span></span><span style="height:9px;background:var(--surface-2);border-radius:5px;overflow:hidden"><span style="display:block;height:100%;width:${pct}%;background:${col}"></span></span><span class="small mono num">${p?p.avg.toFixed(1)+" / 5":"–"}</span></div>`}).join("")}</div>`;
}
function evOpen(id){
  const c=EVS.cos[id];if(!c){toast("평가 대상을 찾을 수 없습니다.");return}
  const s=evSummary(id);
  const d=openDrawer(c.name,`${evStPill(c.status)} ${evGradePill(s.score)} <span class="tag">${esc(c.kind||"업체")}</span>`);
  const W=evCanWrite();
  const trend=s.evals.slice().reverse().map(e=>evOne(e)).filter(x=>x!=null);
  const spark=trend.length>1?(()=>{const w=220,h=40,mx=trend.length-1;const pts=trend.map((v,i)=>`${(i/mx*w).toFixed(1)},${(h-v/100*h).toFixed(1)}`).join(" ");return `<svg width="${w}" height="${h+4}" viewBox="0 -2 ${w} ${h+4}" aria-label="평가 점수 추이"><polyline points="${pts}" fill="none" stroke="var(--ink)" stroke-width="2"/></svg>`})():"";
  d.innerHTML=`<div class="stack">
   <div class="kpis">
    <div class="kpi hl"><span class="l">종합 점수</span><span class="n">${s.score==null?"–":s.score}</span></div>
    <div class="kpi"><span class="l">평가 건수</span><span class="n">${s.n}</span></div>
    <div class="kpi"><span class="l">이슈 감점(1년)</span><span class="n">${s.ded?"−"+s.ded:0}${s.bonus?` <small>+${s.bonus}</small>`:""}</span></div>
    <div class="kpi"><span class="l">재투입 '아니오'</span><span class="n">${s.again}</span></div>
   </div>
   ${c.status==="거래제한"||c.status==="주의"?`<div class="note bad"><b>${esc(c.status)}</b> · ${esc((arr(c.statusLog).slice(-1)[0]||{}).reason||"")}</div>`:""}
   ${W?`<div class="row"><button class="btn" id="evAdd">평가 작성</button><button class="btn ghost" id="evIss">이슈 기록</button><button class="btn ghost" id="evEdit">정보 수정</button></div>`:""}
   <div class="panel"><h2>항목별 평균</h2>${evBars(s)}${spark?`<div style="margin-top:10px"><div class="small muted">평가 점수 추이 (오래된 것 → 최근)</div>${spark}</div>`:""}</div>
   <div class="panel"><h2>기본 정보</h2><dl class="kv">
    <dt>분야</dt><dd>${esc(arr(c.types).join(", ")||"–")}</dd>
    <dt>사업자번호</dt><dd>${esc(c.bizNo||"–")}</dd>
    <dt>담당자·연락처</dt><dd>${esc(c.contact||"–")}</dd>
    ${c.partnerId&&role()==="admin"?`<dt>파트너 풀</dt><dd><button class="btn ghost sm" id="evToPartner">파트너 정보 열기</button></dd>`:""}
    <dt>메모</dt><dd style="white-space:pre-wrap">${esc(c.memo||"–")}</dd></dl></div>
   ${evIsAdmin()?`<div class="panel"><h2>상태 지정 <span class="small muted">(관리자)</span></h2>
    <form id="evStF" class="stack"><div class="statuspick" style="display:flex;gap:6px;flex-wrap:wrap">${EV_STATUS.map(x=>`<label class="tag" style="cursor:pointer"><input type="radio" name="st" value="${x.k}" ${(c.status||"정상")===x.k?"checked":""}> <b>${x.k}</b> <small class="muted">${esc(x.d)}</small></label>`).join("")}</div>
    <label class="f wide"><span>사유·근거 (주의·거래제한은 필수)</span><textarea name="reason" placeholder="예: 2026-11 OO센터 컨베이어 배선 재작업 2회, 안전모 미착용 지적 3회"></textarea></label>
    <div class="row"><button class="btn" type="submit">상태 저장</button></div></form></div>`:""}
   ${arr(c.statusLog).length?`<div class="panel"><h2>상태 변경 이력</h2><div class="tablewrap"><table><tbody>${arr(c.statusLog).slice().reverse().map(x=>`<tr><td class="small mono" style="white-space:nowrap">${esc(fmtDate(x.at))}</td><td>${esc(x.from||"정상")} → <b>${esc(x.to)}</b></td><td class="small">${esc(x.reason||"")}</td><td class="small muted">${esc(x.byName||"")}</td></tr>`).join("")}</tbody></table></div></div>`:""}
   <div class="panel"><h2>프로젝트 평가 (${s.n})</h2>${s.evals.length?`<div class="tablewrap"><table><thead><tr><th>날짜</th><th>프로젝트</th><th>평가자</th><th class="num">점수</th><th>재투입</th><th></th></tr></thead><tbody>${s.evals.map(e=>`<tr><td class="small mono">${esc(e.date)}</td><td>${esc(e.project||"")}${e.good||e.bad?`<div class="small muted" style="white-space:pre-wrap">${e.good?"＋ "+esc(e.good):""}${e.good&&e.bad?"\n":""}${e.bad?"－ "+esc(e.bad):""}</div>`:""}</td><td class="small">${esc(e.byName||"")}<div class="muted">${esc(e.raterRole||"")}</div></td><td class="num"><b>${evOne(e)??"–"}</b></td><td class="small">${esc(e.again||"")}</td><td>${evIsAdmin()||e.by===uid?`<button class="btn ghost sm" data-eved="${esc(e._id)}">수정</button>`:""}</td></tr>`).join("")}</tbody></table></div>`:`<p class="muted small">아직 평가가 없습니다.</p>`}</div>
   <div class="panel"><h2>이슈 기록 (${s.issues.length})</h2>${evIssueTable(s.issues,false)}</div>
   ${evIsAdmin()?`<div class="row"><button class="btn ghost sm bad" id="evDelCo">평가 대상 삭제</button> <span id="evDelConf"></span></div>`:""}
  </div>`;
  const on=(sel,fn)=>{const el=d.querySelector(sel);if(el)el.onclick=fn};
  on("#evAdd",()=>evForm(id));on("#evIss",()=>evIssueForm(id));on("#evEdit",()=>evCoForm(id));
  on("#evToPartner",()=>openPartner(c.partnerId));
  d.querySelectorAll("[data-eved]").forEach(b=>b.onclick=()=>evForm(id,b.dataset.eved));
  d.querySelectorAll("[data-isd]").forEach(b=>b.onclick=()=>evIssueForm(id,b.dataset.isd));
  const sf=d.querySelector("#evStF");if(sf)sf.onsubmit=async e=>{e.preventDefault();const o=fd(e.target);const to=o.st||"정상",from=c.status||"정상";const reason=String(o.reason||"").trim();
    if(to===from&&!reason){toast("바뀐 내용이 없습니다.");return}
    if((to==="주의"||to==="거래제한")&&!reason){toast("주의·거래제한은 사유를 적어 주세요.");return}
    const log=arr(c.statusLog).concat([{at:Date.now(),by:uid,byName:(user.email&&user.email())||"",from,to,reason}]);
    try{await db.doc("evcos/"+id).update({status:to,statusLog:log,statusAt:Date.now()});c.status=to;c.statusLog=log;toast("상태를 저장했습니다.");evOpen(id)}catch(err){toast(errMsg(err))}};
  const dc=d.querySelector("#evDelCo");if(dc)dc.onclick=()=>{const box=d.querySelector("#evDelConf");box.innerHTML=`<span class="small">평가 ${s.n}건·이슈 ${s.issues.length}건도 함께 지웁니다.</span> <button class="btn bad sm" id="evDelYes">삭제</button>`;
    d.querySelector("#evDelYes").onclick=async()=>{try{for(const e of s.evals)await db.doc("evals/"+e._id).delete();for(const i of s.issues)await db.doc("evissues/"+i._id).delete();await db.doc("evcos/"+id).delete();closeDrawer();toast("삭제했습니다.")}catch(err){toast(errMsg(err))}}};
}
function evIssueTable(list,withCo){
  if(!list.length)return `<p class="muted small">기록된 이슈가 없습니다.</p>`;
  return `<div class="tablewrap"><table><thead><tr><th>날짜</th>${withCo?"<th>대상</th>":""}<th>구분</th><th>심각도</th><th>내용</th><th>기록자</th><th></th></tr></thead><tbody>${list.map(i=>`<tr ${withCo?`class="click" data-evco="${esc(i.coId)}"`:""}><td class="small mono" style="white-space:nowrap">${esc(i.date)}</td>${withCo?`<td><b>${esc(evCoName(i.coId))}</b></td>`:""}<td class="small">${esc(i.kind)}</td><td>${i.kind==="칭찬"?'<span class="pill of-합의">칭찬</span>':i.kind==="상태 변경 건의"?'<span class="pill of-제안">건의</span>':`<span class="pill ${i.sev==="중대"?"ap-반려":i.sev==="보통"?"ap-보류":"st-later"}">${esc(i.sev||"")}</span>`}</td><td><b>${esc(i.title||"")}</b>${i.project?` <span class="small muted">· ${esc(i.project)}</span>`:""}${i.desc?`<div class="small muted" style="white-space:pre-wrap">${esc(i.desc)}</div>`:""}${i.evidence?`<div class="small">근거: ${/^https?:\/\//.test(i.evidence)?`<a href="${esc(i.evidence)}" target="_blank" rel="noopener">${esc(i.evidence)}</a>`:esc(i.evidence)}</div>`:""}</td><td class="small">${esc(i.byName||"")}</td><td>${!withCo&&(evIsAdmin()||i.by===uid)?`<button class="btn ghost sm" data-isd="${esc(i._id)}">수정</button>`:""}</td></tr>`).join("")}</tbody></table></div>`;
}
function evIssuesTab(box){
  const L=Object.entries(EVS.issues).map(([id,x])=>Object.assign({_id:id},x)).sort((a,b)=>String(b.date||"").localeCompare(String(a.date||""))||(b.createdAt||0)-(a.createdAt||0));
  const req=L.filter(i=>i.kind==="상태 변경 건의"&&!i.done);
  box.innerHTML=`<div class="stack">${req.length&&evIsAdmin()?`<div class="note info">처리할 상태 변경 건의가 ${req.length}건 있습니다. 업체를 눌러 상태를 지정하세요.</div>`:""}
   <p class="small muted">사고·클레임·지연처럼 그때그때 생긴 일을 남깁니다. 최근 1년 이슈는 업체 점수에서 감점됩니다. 기록은 평가 대상 화면의 '이슈 기록'에서 추가합니다.</p>
   <div class="panel">${evIssueTable(L,true)}</div></div>`;
  box.querySelectorAll("tr[data-evco]").forEach(r=>r.onclick=()=>evOpen(r.dataset.evco));
}

function evMyName(){return staffName||(user&&user.email&&user.email())||""}
function evCoForm(id){
  const c=id?EVS.cos[id]:{};
  const d=openDrawer(id?"평가 대상 정보 수정":"평가 대상 등록","협력업체 또는 개인 엔지니어");
  d.innerHTML=`<form id="evCf" class="stack"><div class="fs" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px">
   <label class="f wide"><span>업체명·이름 <b>*</b></span><input type="text" name="name" required value="${esc(c.name||"")}" placeholder="예: OO전기, 홍길동(PLC)"></label>
   <label class="f"><span>구분</span><select name="kind">${EV_KIND.map(k=>`<option ${(c.kind||"업체")===k?"selected":""}>${k}</option>`).join("")}</select></label>
   <label class="f"><span>사업자번호 (업체)</span><input type="text" name="bizNo" value="${esc(c.bizNo||"")}"></label>
   <label class="f wide"><span>담당자·연락처</span><input type="text" name="contact" value="${esc(c.contact||"")}" placeholder="예: 김OO 소장 010-…"></label>
   <label class="f wide"><span>분야</span><div class="checks">${TYPES.map(t=>`<label><input type="checkbox" name="types" value="${esc(t)}" ${arr(c.types).includes(t)?"checked":""}>${esc(t)}</label>`).join("")}</div></label>
   <label class="f wide"><span>메모 (취급 품목·주력 설비 등)</span><textarea name="memo">${esc(c.memo||"")}</textarea></label>
  </div><div class="row"><button class="btn" type="submit">${id?"저장":"등록"}</button></div></form>`;
  d.querySelector("#evCf").onsubmit=async e=>{e.preventDefault();const o=fd(e.target);const name=String(o.name||"").trim();if(!name)return;
    const dup=Object.entries(EVS.cos).find(([k,x])=>k!==id&&String(x.name).trim()===name);if(dup&&!id){toast("같은 이름이 이미 있습니다. 기존 대상을 열었습니다.");evOpen(dup[0]);return}
    const data={name,kind:o.kind,bizNo:String(o.bizNo||"").trim(),contact:String(o.contact||"").trim(),types:arr(o.types),memo:o.memo||"",updatedAt:Date.now()};
    try{if(id){await db.doc("evcos/"+id).update(data);EVS.cos[id]=Object.assign({},c,data);toast("저장했습니다.");evOpen(id)}
      else{const nid="c"+Date.now().toString(36)+rid(3);const full=Object.assign(data,{status:"정상",statusLog:[],createdAt:Date.now(),by:uid,byName:evMyName()});await db.doc("evcos/"+nid).set(full);EVS.cos[nid]=full;toast("등록했습니다. 이제 평가를 남길 수 있습니다.");evOpen(nid)}}catch(err){toast(errMsg(err))}};
}
function evFromPool(){
  const linked=new Set(Object.values(EVS.cos).map(c=>c.partnerId).filter(Boolean));
  const ids=approvedIds().filter(id=>!linked.has(id)&&!S.partners[id].example);
  const d=openDrawer("파트너 풀에서 가져오기","승인된 파트너를 평가 대상으로 등록합니다");
  if(!ids.length){d.innerHTML=`<div class="empty"><b>가져올 파트너가 없습니다</b>승인된 파트너가 모두 평가 대상에 등록되어 있습니다.</div>`;return}
  d.innerHTML=`<form id="evPf" class="stack"><div class="checks" style="flex-direction:column;align-items:stretch">${ids.map(id=>{const p=S.partners[id];return `<label><input type="checkbox" name="pid" value="${esc(id)}"> ${esc(p.company?p.company+" · "+p.name:p.name)} <span class="small muted">${esc(arr(p.types).slice(0,2).join(", "))}</span></label>`}).join("")}</div><div class="row"><button class="btn" type="submit">선택한 파트너 등록</button></div></form>`;
  d.querySelector("#evPf").onsubmit=async e=>{e.preventDefault();const sel=arr(fd(e.target).pid);if(!sel.length){toast("파트너를 선택해 주세요.");return}
    try{for(const pid of sel){const p=S.partners[pid];const nid="c"+Date.now().toString(36)+rid(3);await db.doc("evcos/"+nid).set({name:p.company?`${p.company} (${p.name})`:p.name,kind:p.company?"업체":"개인",types:arr(p.types),contact:p.company?p.name:"",bizNo:"",memo:"",partnerId:pid,status:"정상",statusLog:[],createdAt:Date.now(),by:uid,byName:evMyName()})}
      closeDrawer();toast(`${sel.length}건을 등록했습니다.`)}catch(err){toast(errMsg(err))}};
}
function evProjectNames(){const s=new Set();Object.values(EVS.evals).forEach(e=>e.project&&s.add(e.project));if(role()==="admin")Object.values(S.projects||{}).forEach(p=>p.title&&s.add(p.title));return [...s].sort()}
function evForm(coId,eid){
  const e=eid?Object.assign({},EVS.evals[eid]):{};const c=EVS.cos[coId]||{};
  const today=new Date().toISOString().slice(0,10);
  const d=openDrawer(eid?"평가 수정":"프로젝트 평가 작성",esc(c.name||""));
  d.innerHTML=`<form id="evEf" class="stack">
   <div class="fs" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px">
    <label class="f wide"><span>프로젝트 <b>*</b></span><input type="text" name="project" required list="evPl" value="${esc(e.project||"")}" placeholder="예: OO물류센터 AS/RS 구축"><datalist id="evPl">${evProjectNames().map(n=>`<option value="${esc(n)}">`).join("")}</datalist></label>
    <label class="f"><span>평가일 <b>*</b></span><input type="date" name="date" required value="${esc(e.date||today)}"></label>
    <label class="f"><span>평가자 역할</span><select name="raterRole">${EV_ROLES.map(r=>`<option ${(e.raterRole||(staffRole?"":"PM"))===r?"selected":""}>${r}</option>`).join("")}</select></label>
    <label class="f"><span>평가자 이름</span><input type="text" name="byName" value="${esc(e.byName||evMyName())}"></label>
   </div>
   <p class="small muted" style="margin:0">5 매우 우수 · 4 우수 · 3 보통(기대 수준) · 2 미흡 · 1 매우 미흡. 직접 보지 못한 항목은 '해당 없음'으로 두세요. 구매팀은 원가·서류 항목만 평가해도 됩니다.</p>
   <div class="tablewrap"><table><thead><tr><th>항목</th>${EV_SCALE.map(([v])=>`<th class="num">${v}</th>`).join("")}<th class="num">해당 없음</th></tr></thead><tbody>${EV_CRIT.map(cr=>{const cur=e.scores&&e.scores[cr.k];return `<tr><td><b>${esc(cr.l)}</b> <span class="small muted">${evWeights()[cr.k]}%</span><div class="small muted">${esc(cr.d)}</div></td>${EV_SCALE.map(([v,l])=>`<td class="num"><input type="radio" name="s_${cr.k}" value="${v}" aria-label="${esc(cr.l)} ${l}" ${Number(cur)===v?"checked":""}></td>`).join("")}<td class="num"><input type="radio" name="s_${cr.k}" value="" aria-label="${esc(cr.l)} 해당 없음" ${cur==null||cur===""?"checked":""}></td></tr>`}).join("")}</tbody></table></div>
   <div class="kpi" style="max-width:220px"><span class="l">이 평가 점수</span><span class="n" id="evLive">–</span></div>
   <label class="f wide"><span>잘한 점</span><textarea name="good">${esc(e.good||"")}</textarea></label>
   <label class="f wide"><span>문제점·개선 요구</span><textarea name="bad">${esc(e.bad||"")}</textarea></label>
   <label class="f"><span>다음 프로젝트에 다시 투입하시겠습니까?</span><select name="again">${["예","조건부","아니오"].map(x=>`<option ${(e.again||"예")===x?"selected":""}>${x}</option>`).join("")}</select></label>
   <div class="row"><button class="btn" type="submit">${eid?"저장":"평가 저장"}</button>${eid&&evIsAdmin()?`<button class="btn ghost bad" type="button" id="evEdel">삭제</button>`:""}</div></form>`;
  const f=d.querySelector("#evEf");
  const read=()=>{const o=fd(f);const sc={};EV_CRIT.forEach(cr=>{const v=Number(o["s_"+cr.k]);sc[cr.k]=v>=1&&v<=5?v:null});return [o,sc]};
  const live=()=>{const [,sc]=read();const n=evOne({scores:sc});$("#evLive").textContent=n==null?"–":`${n}점 · ${evGrade(n)}`};
  f.addEventListener("change",live);live();
  f.onsubmit=async ev=>{ev.preventDefault();const [o,sc]=read();if(!Object.values(sc).some(v=>v!=null)){toast("한 항목 이상 점수를 매겨 주세요.");return}
    const data={coId,project:String(o.project||"").trim(),date:o.date,raterRole:o.raterRole,byName:String(o.byName||"").trim(),scores:sc,good:o.good||"",bad:o.bad||"",again:o.again,updatedAt:Date.now()};
    try{if(eid){await db.doc("evals/"+eid).update(data);EVS.evals[eid]=Object.assign({},EVS.evals[eid],data)}else{const nid="e"+Date.now().toString(36)+rid(3);const full=Object.assign(data,{by:uid,createdAt:Date.now()});await db.doc("evals/"+nid).set(full);EVS.evals[nid]=full}
      toast("평가를 저장했습니다.");evOpen(coId)}catch(err){toast(errMsg(err))}};
  const del=d.querySelector("#evEdel");if(del)del.onclick=async()=>{if(del.dataset.c!=="1"){del.dataset.c="1";del.textContent="한 번 더 누르면 삭제";return}try{await db.doc("evals/"+eid).delete();delete EVS.evals[eid];toast("삭제했습니다.");evOpen(coId)}catch(err){toast(errMsg(err))}};
}
function evIssueForm(coId,iid){
  const i=iid?EVS.issues[iid]:{};const c=EVS.cos[coId]||{};
  const d=openDrawer(iid?"이슈 수정":"이슈 기록",esc(c.name||""));
  d.innerHTML=`<form id="evIf" class="stack"><div class="fs" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px">
   <label class="f"><span>발생일 <b>*</b></span><input type="date" name="date" required value="${esc(i.date||new Date().toISOString().slice(0,10))}"></label>
   <label class="f"><span>구분</span><select name="kind">${EV_ISSUE_KINDS.map(k=>`<option ${i.kind===k?"selected":""}>${k}</option>`).join("")}</select></label>
   <label class="f"><span>심각도</span><select name="sev">${EV_SEV.map(s=>`<option ${(i.sev||"보통")===s.k?"selected":""} value="${s.k}">${s.k} (감점 ${s.p})</option>`).join("")}</select></label>
   <label class="f"><span>프로젝트</span><input type="text" name="project" list="evPl2" value="${esc(i.project||"")}"><datalist id="evPl2">${evProjectNames().map(n=>`<option value="${esc(n)}">`).join("")}</datalist></label>
   <label class="f wide"><span>제목 <b>*</b></span><input type="text" name="title" required value="${esc(i.title||"")}" placeholder="예: 컨베이어 제어반 배선 오결선으로 시운전 2일 지연"></label>
   <label class="f wide"><span>상세 내용</span><textarea name="desc">${esc(i.desc||"")}</textarea></label>
   <label class="f wide"><span>근거 (사진·문서 링크 또는 문서번호)</span><input type="text" name="evidence" value="${esc(i.evidence||"")}" placeholder="예: NAS 경로, 작업일보 번호, 공유 드라이브 링크"></label>
  </div><p class="small muted" style="margin:0">'칭찬'은 +1점, '상태 변경 건의'는 점수에 영향 없이 관리자에게 주의·거래제한 검토를 요청합니다. 사실 위주로 적어 주세요.</p>
  <div class="row"><button class="btn" type="submit">저장</button>${iid&&evIsAdmin()?`<button class="btn ghost bad" type="button" id="evIdel">삭제</button>`:""}</div></form>`;
  const f=d.querySelector("#evIf");
  f.onsubmit=async ev=>{ev.preventDefault();const o=fd(f);const data={coId,date:o.date,kind:o.kind,sev:o.kind==="칭찬"||o.kind==="상태 변경 건의"?"":o.sev,project:String(o.project||"").trim(),title:String(o.title||"").trim(),desc:o.desc||"",evidence:String(o.evidence||"").trim(),updatedAt:Date.now()};
    try{if(iid){await db.doc("evissues/"+iid).update(data);EVS.issues[iid]=Object.assign({},i,data)}else{const nid="i"+Date.now().toString(36)+rid(3);const full=Object.assign(data,{by:uid,byName:evMyName(),createdAt:Date.now()});await db.doc("evissues/"+nid).set(full);EVS.issues[nid]=full}
      toast("이슈를 기록했습니다.");evOpen(coId)}catch(err){toast(errMsg(err))}};
  const del=d.querySelector("#evIdel");if(del)del.onclick=async()=>{if(del.dataset.c!=="1"){del.dataset.c="1";del.textContent="한 번 더 누르면 삭제";return}try{await db.doc("evissues/"+iid).delete();delete EVS.issues[iid];toast("삭제했습니다.");evOpen(coId)}catch(err){toast(errMsg(err))}};
}

/* ---------- 평가 설정 (관리자): 가중치, 평가자·열람자 계정 ---------- */
function evCfgTab(box){
  const W=evWeights();
  box.innerHTML=`<div class="stack">
   <div class="panel"><h2>항목 가중치</h2><form id="evWf" class="stack"><div class="fs" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px">${EV_CRIT.map(c=>`<label class="f"><span>${esc(c.l)}</span><input type="number" min="0" max="100" name="${c.k}" value="${W[c.k]}"></label>`).join("")}</div>
    <div class="row"><span class="small muted" id="evWsum"></span><button class="btn" type="submit">가중치 저장</button><button class="btn ghost" type="button" id="evWreset">기본값</button></div></form></div>
   <div class="panel"><h2>평가자·열람자 계정</h2>
    <p class="small muted">여기 등록된 사내 이메일은 로그인하면 '협력사 평가' 화면만 봅니다. <b>평가자</b>는 업체 등록·평가·이슈 기록, <b>열람자</b>(구매·영업)는 조회만 합니다. 먼저 이메일을 등록한 뒤, 그 사람이 접속 코드로 계정을 만들게 하세요. 파트너 이메일은 절대 등록하지 마세요.</p>
    <form id="evSf" class="row" style="flex-wrap:wrap;gap:8px"><input type="email" name="email" required placeholder="name@asetec.co.kr" style="max-width:240px"><input type="text" name="name" placeholder="이름·부서 (예: 홍길동 구매팀)" style="max-width:220px"><select name="role" style="width:auto"><option value="view">열람자 (구매·영업)</option><option value="eval">평가자 (PM·현장·구매)</option></select><button class="btn" type="submit">추가</button></form>
    <div id="evStaff" style="margin-top:10px" class="small muted">불러오는 중…</div></div>
  </div>`;
  const wf=$("#evWf");const sum=()=>{const o=fd(wf);const t=EV_CRIT.reduce((s,c)=>s+(Number(o[c.k])||0),0);$("#evWsum").textContent=`합계 ${t}${t===100?"":" (100이 아니어도 비율로 계산됩니다)"}`};wf.oninput=sum;sum();
  wf.onsubmit=async e=>{e.preventDefault();const o=fd(wf);const w={};EV_CRIT.forEach(c=>w[c.k]=Math.max(0,Number(o[c.k])||0));try{await db.doc("evcfg/main").set({weights:w,updatedAt:Date.now()},{merge:true});EVS.cfg=Object.assign({},EVS.cfg,{weights:w});toast("가중치를 저장했습니다.");render()}catch(err){toast(errMsg(err))}};
  $("#evWreset").onclick=()=>{EV_CRIT.forEach(c=>wf.elements[c.k].value=c.w);sum()};
  const sb=window.ppSupabase;
  const load=async()=>{const el=$("#evStaff");if(!el)return;if(!sb){el.textContent="이 환경에서는 계정 관리를 할 수 없습니다.";return}
    const {data,error}=await sb.from("staff").select("email,role,name").order("email");
    if(error){el.innerHTML=`<span style="color:var(--bad)">계정 목록을 불러오지 못했습니다. 평가 기능용 SQL(supabase/eval.sql)을 먼저 실행해 주세요.</span>`;return}
    el.innerHTML=data.length?`<div class="tablewrap"><table><tbody>${data.map(s=>`<tr><td>${esc(s.email)}</td><td>${esc(s.name||"")}</td><td><span class="pill ${s.role==="eval"?"of-제안":"st-later"}">${s.role==="eval"?"평가자":"열람자"}</span></td><td class="num"><button class="btn ghost sm" data-sdel="${esc(s.email)}">삭제</button></td></tr>`).join("")}</tbody></table></div>`:"등록된 계정이 없습니다.";
    el.querySelectorAll("[data-sdel]").forEach(b=>b.onclick=async()=>{if(b.dataset.c!=="1"){b.dataset.c="1";b.textContent="한 번 더";return}const {error}=await sb.from("staff").delete().eq("email",b.dataset.sdel);if(error)toast("삭제하지 못했습니다.");else{toast("삭제했습니다.");load()}});
  };
  $("#evSf").onsubmit=async e=>{e.preventDefault();const o=fd(e.target);const email=String(o.email).trim().toLowerCase();
    if(Object.values(S.partners||{}).some(p=>String(p.email||"").toLowerCase()===email)&&!confirmStaff(e.target)){return}
    const {error}=await sb.from("staff").upsert({email,role:o.role,name:String(o.name||"").trim()});if(error){toast("추가하지 못했습니다. "+(error.message||""));return}e.target.reset();toast("추가했습니다.");load()};
  load();
}
function confirmStaff(form){if(form.dataset.c==="1")return true;form.dataset.c="1";toast("이 이메일은 파트너로 가입되어 있습니다. 정말 사내 직원이면 한 번 더 '추가'를 누르세요.");return false}

/* 관리자 파트너 상세에서 평가 요약 보기 */
function evPartnerLine(pid){const e=Object.entries(EVS.cos).find(([,c])=>c.partnerId===pid);if(!e)return "";const s=evSummary(e[0]);return `<div class="note" style="margin-bottom:10px">협력사 평가: ${evGradePill(s.score)} ${s.score==null?"":`<b>${s.score}점</b>`} · 평가 ${s.n}건 · ${evStPill(e[1].status)} <button class="btn ghost sm" data-evopen="${esc(e[0])}">평가 보기</button></div>`}
document.addEventListener("click",e=>{const b=e.target.closest("[data-evopen]");if(!b)return;evOpen(b.dataset.evopen)});
