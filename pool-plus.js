"use strict";
/* 아세테크 파트너 풀 — 풀 구조화·상세 검색·저장 그룹·후보함(서치)
   index.html 의 전역(S, db, uid, isAdmin, esc, arr, fd, toast, errMsg, head, loadNote,
   openDrawer, closeDrawer, filters, render, renderNav, approvedIds, effStatus, stPill …)을 사용합니다. */

/* ---------- 분류 ---------- */
const PP_SIDO=[
  ["서울","수도권","서울"],["부산","부울경","경상"],["대구","대경","경상"],["인천","수도권","인천"],["광주","호남","전라"],
  ["대전","충청","충청"],["울산","부울경","경상"],["세종","충청","충청"],["경기","수도권","경기"],["강원","강원","강원"],
  ["충북","충청","충청"],["충남","충청","충청"],["전북","호남","전라"],["전남","호남","전라"],["경북","대경","경상"],
  ["경남","부울경","경상"],["제주","제주","제주"]
];
const PP_AREAS=["수도권","충청","부울경","대경","호남","강원","제주"];
const PP_PILOT_AREA="부울경";
const PP_REGION_AREAS={서울:["수도권"],경기:["수도권"],인천:["수도권"],강원:["강원"],충청:["충청"],전라:["호남"],경상:["부울경","대경"],제주:["제주"]};
const PP_SIDO_AREA={},PP_SIDO_REGION={};PP_SIDO.forEach(([s,a,r])=>{PP_SIDO_AREA[s]=a;PP_SIDO_REGION[s]=r});

/* ---------- 분류(카테고리) ----------
   대분류 5개는 고정. 세부 직무·태그·동의어는 settings/taxonomy 문서에서 관리자가 관리하고,
   문서가 없거나 읽지 못하면 아래 기본값을 씁니다. */
const PP_GROUPS=[{k:"mech",label:"기계·설치(시공)"},{k:"ctrl",label:"전기·제어"},{k:"design",label:"설계"},{k:"sw",label:"S/W·IT"},{k:"consult",label:"컨설팅·관리"}];
const PP_GROUP_MAX=10;
const PP_TAG_FIELDS=[{k:"plc",label:"PLC 제조사"},{k:"equip",label:"설비"},{k:"cad",label:"설계 도구"},{k:"swTech",label:"개발 언어·DB"}];
const PP_TAX_DEFAULT={
  works:[
    ...["랙 설치·이전","자동창고(AS/RS) 설치","컨베이어 설치·이설","소터 설치","셔틀·리프트·AGV 설치","기구조립·제관·용접","중량물 반입·양중","기계 정비·보수","설치 반장","설치 보조"].map(t=>({t,g:"mech"})),
    ...["전기 배선·판넬","PLC 프로그래밍","PLC 시운전·장애대응","HMI/SCADA","서보·인버터","센서·I/O 점검"].map(t=>({t,g:"ctrl"})),
    ...["기계 설계(설비·구조)","물류 레이아웃 설계","전기·제어 설계","랙·구조 계산","3D 모델링·시뮬레이션","도면 작성(CAD)"].map(t=>({t,g:"design"})),
    ...["WCS 개발","WMS 개발","설비 연동(PLC 통신)","레거시(Delphi) 유지보수","네트워크·IT 인프라"].map(t=>({t,g:"sw"})),
    ...["물류 운영 컨설팅","자동화 타당성 검토","PM·공정관리","안전관리"].map(t=>({t,g:"consult"}))
  ],
  plc:["Mitsubishi","LS","Siemens","Omron","Rockwell(AB)","Beckhoff","기타"].map(t=>({t})),
  equip:["컨베이어","소터","AS/RS(스태커크레인)","셔틀","리프트·수직반송","AGV/AMR","랙(파렛트·하이랙)","DPS/DAS","로봇·피킹"].map(t=>({t})),
  cad:["AutoCAD","SolidWorks","Inventor","CATIA","EPLAN","FlexSim 등 시뮬레이션"].map(t=>({t})),
  swTech:["C#/.NET","Delphi","Java","Python","MS-SQL","Oracle","웹(React 등)"].map(t=>({t})),
  /* 검색 동의어: 한쪽을 입력하면 다른 표기도 같이 찾습니다 */
  synonyms:[
    ["컨베이어","컨베어","콘베어","콘베이어","conveyor","반송설비","이송라인"],
    ["파렛트랙","팔레트랙","파레트랙","물류랙","하이랙","랙"],
    ["중량물","도비","양중","반입","공장이전"],
    ["기구조립","기계조립","셋업","제관","조립"],
    ["자동창고","as/rs","asrs","스태커","stacker"],
    ["미쓰비시","미쯔비시","mitsubishi","melsec"],["지멘스","siemens","s7"],["엘에스","ls산전","ls electric","xgt"],["옴론","omron"],
    ["캐드","cad","오토캐드","autocad","도면"],["솔리드웍스","solidworks","3d설계","인벤터","inventor"],["전장설계","전기설계","제어설계","eplan"],["레이아웃","배치도","layout"],
    ["델파이","delphi"],["씨샵","c#",".net","닷넷"]
  ],
  /* 병합·이름 변경 이력: 옛 이름 → 지금 이름 (12/6 첫 버전의 세부 직무 정리 포함) */
  alias:{"랙 설치":"랙 설치·이전","랙 철거·이전":"랙 설치·이전","컨베이어 설치":"컨베이어 설치·이설","컨베이어 철거·이설":"컨베이어 설치·이설",
    "셔틀·리프트 설치":"셔틀·리프트·AGV 설치","AGV/AMR 설치":"셔틀·리프트·AGV 설치","기구조립·셋업":"기구조립·제관·용접","제관·용접·조립":"기구조립·제관·용접","중량물 반입·이설":"중량물 반입·양중"}
};
let PP_TAX=PP_TAX_DEFAULT,PP_WORKS=[],PP_WORK_GROUP={},PP_PLC=[],PP_EQUIP=[],PP_CAD=[],PP_SWTECH=[],PP_SYNONYMS=[],PP_ALIAS={};
let ppTaxSrc;
function ppTaxFrom(doc){
  const d=doc&&typeof doc==="object"&&Array.isArray(doc.works)?doc:{};
  const T={};["works","plc","equip","cad","swTech"].forEach(k=>T[k]=Array.isArray(d[k])?d[k].filter(x=>x&&x.t):PP_TAX_DEFAULT[k]);
  T.synonyms=Array.isArray(d.synonyms)?d.synonyms.filter(g=>Array.isArray(g)&&g.length>1):PP_TAX_DEFAULT.synonyms;
  T.alias=d.alias&&typeof d.alias==="object"?d.alias:PP_TAX_DEFAULT.alias;
  return T;
}
function ppSync(){
  const src=(typeof S!=="undefined"&&S.taxonomy)||null;
  if(ppTaxSrc===src&&PP_WORKS.length)return;
  ppTaxSrc=src;PP_TAX=ppTaxFrom(src);
  PP_WORK_GROUP={};PP_TAX.works.forEach(w=>PP_WORK_GROUP[w.t]=w.g);
  PP_WORKS=PP_GROUPS.map(g=>({k:g.k,label:g.label,tags:PP_TAX.works.filter(w=>w.g===g.k&&!w.h).map(w=>w.t)}));
  const vis=k=>PP_TAX[k].filter(x=>!x.h).map(x=>x.t);
  PP_PLC=vis("plc");PP_EQUIP=vis("equip");PP_CAD=vis("cad");PP_SWTECH=vis("swTech");
  PP_SYNONYMS=PP_TAX.synonyms;PP_ALIAS=PP_TAX.alias;
}
/* 옛 이름을 지금 이름으로 바꾸고 중복 제거 */
function ppWorkSel(list,g){return ppCanon(list).filter(t=>PP_WORK_GROUP[t]===g)}
function ppCanon(list){ppSync();const out=[];arr(list).forEach(t=>{let x=t,n=0;while(PP_ALIAS[x]&&n++<6)x=PP_ALIAS[x];if(x&&!out.includes(x))out.push(x)});return out}
ppSync();
/* 기존 분야(TYPES) → 공종 그룹 (직무 태그를 아직 안 넣은 파트너용) */
const PP_TYPE_GROUP={"시공팀(설치)":"mech","시공인력(개인)":"mech","기계·설계 엔지니어":"design","전기팀":"ctrl","PLC·제어 엔지니어":"ctrl",
  "SW·시스템 엔지니어":"sw","WMS·WCS 개발자":"sw","웹·앱 개발자":"sw","네트워크·IT 전문가":"sw","컨설턴트":"consult","PM(프로젝트 관리)":"consult","안전관리자":"consult"};
const PP_STAGES=["설계","제작","설치","배선","프로그래밍","시운전","장애대응","유지보수"];
const PP_CONSULT=["1회 자문","산출물 과업","기간제 PM"];
const PP_SHIFTS=["주간","야간","휴일"];
const PP_URGENT=["당일","익일","불가"];
const PP_ENT=[["개인","개인"],["팀","팀(반장·팀장)"],["법인","업체(법인·사업자)"]];
const PP_ENT_LABEL=Object.fromEntries(PP_ENT);

function ppNorm(s){return String(s||"").normalize("NFKC").toLowerCase().replace(/\s+/g,"")}
function ppExpand(q){ppSync();const n=ppNorm(q);if(!n)return [];const out=new Set([n]);PP_SYNONYMS.forEach(g=>{if(g.some(w=>n.includes(ppNorm(w))||ppNorm(w).includes(n)&&n.length>=2))g.forEach(w=>out.add(ppNorm(w)))});return [...out]}
/* 띄어쓰기를 지운 비교는 3글자 이상일 때만: "없이 설치"가 "이설"로 잘못 걸리는 것 방지 */
function ppTextHit(text,q){const keep=String(text||"").normalize("NFKC").toLowerCase().replace(/\s+/g," ");const flat=ppNorm(text);return ppExpand(q).some(w=>keep.includes(w)||(w.length>=3&&flat.includes(w)))}

/* ---------- 파트너 파생값 ---------- */
function ppAreas(p){
  if(arr(p.areas).length)return arr(p.areas);
  const s=new Set();if(p.sido&&PP_SIDO_AREA[p.sido])s.add(PP_SIDO_AREA[p.sido]);
  arr(p.regions).forEach(r=>arr(PP_REGION_AREAS[r]).forEach(a=>s.add(a)));
  return [...s];
}
function ppGroupsOf(p){
  ppSync();const s=new Set(ppCanon(p.works).map(t=>PP_WORK_GROUP[t]).filter(Boolean));
  if(!s.size)arr(p.types).forEach(t=>{if(PP_TYPE_GROUP[t])s.add(PP_TYPE_GROUP[t])});
  return [...s];
}
function ppSearchText(p){return [p.name,p.company,p.skills,p.intro,p.phone,p.refName,p.baseRegion,p.sido,p.sigungu,arr(p.types).join(" "),arr(p.works).join(" "),arr(p.plc).join(" "),arr(p.equip).join(" "),arr(p.cad).join(" "),arr(p.swTech).join(" "),...arr(p.careers).map(c=>[c&&c.proj,c&&c.tech,c&&c.role].join(" "))].join(" ")}
function ppLoc(p){return [p.sido,p.sigungu].filter(Boolean).join(" ")||p.baseRegion||""}

/* ---------- 공통 UI ---------- */
function ppChecks(name,list,sel){sel=arr(sel);const vals=list.map(v=>Array.isArray(v)?v[0]:v);list=list.concat(sel.filter(x=>!vals.includes(x)));return `<div class="checks">${list.map(v=>{const [val,lab]=Array.isArray(v)?v:[v,v];return `<label><input type="checkbox" name="${name}" value="${esc(val)}" ${sel.includes(val)?"checked":""}>${esc(lab)}</label>`}).join("")}</div>`}
function ppOpts(list,cur,ph){return (ph!=null?`<option value="">${esc(ph)}</option>`:"")+list.map(v=>{const [val,lab]=Array.isArray(v)?v:[v,v];return `<option value="${esc(val)}" ${cur===val?"selected":""}>${esc(lab)}</option>`}).join("")}
function ppTags(list,max){list=arr(list);const shown=max?list.slice(0,max):list;return shown.map(t=>`<span class="tag">${esc(t)}</span>`).join("")+(max&&list.length>max?`<span class="small muted"> 외 ${list.length-max}</span>`:"")}

/* ---------- 프로필 폼 ---------- */
function ppBaseFields(p){
  const sido=p.sido||"";
  return `<label class="f"><span>거점 시·도</span><select name="sido">${ppOpts(PP_SIDO.map(x=>x[0]),sido,"선택")}</select></label>
     <label class="f"><span>거점 시·군·구</span><input type="text" name="sigungu" value="${esc(p.sigungu||"")}" placeholder="예: 김해시 진례면"></label>`;
}
function ppEntitySelect(p){return `<label class="f"><span>참여 형태</span><select name="entity">${ppOpts(PP_ENT,p.entity||"개인")}</select></label>`}
function ppProfileFields(p){ppSync();
  return `<fieldset><legend>3-1. 직무·설비·출동 조건 <span class="small muted">(아세테크가 현장 조건으로 찾을 때 쓰입니다)</span></legend><div class="stack" style="gap:12px">
   <p class="small muted" style="margin:0">해당하는 것만 고르세요. 팀·업체는 팀 전체가 할 수 있는 일을 고릅니다.</p>
   ${PP_WORKS.map(g=>`<div class="fgroup"><span>직무 · ${esc(g.label)}</span>${ppChecks("works",g.tags,ppWorkSel(p.works,g.k))}</div>`).join("")}
   <div class="fgroup"><span>다룰 수 있는 PLC 제조사</span>${ppChecks("plc",PP_PLC,ppCanon(p.plc))}</div>
   <div class="fgroup"><span>설비 경험</span>${ppChecks("equip",PP_EQUIP,ppCanon(p.equip))}</div>
   <div class="fgroup"><span>수행 가능 단계</span>${ppChecks("stages",PP_STAGES,p.stages)}</div>
   <div class="fgroup"><span>설계 도구 (설계 인력)</span>${ppChecks("cad",PP_CAD,ppCanon(p.cad))}</div>
   <div class="fgroup"><span>S/W 개발 언어·DB (개발자)</span>${ppChecks("swTech",PP_SWTECH,ppCanon(p.swTech))}</div>
   <div class="fgroup"><span>컨설팅·관리 업무 수행 형태</span>${ppChecks("consultKinds",PP_CONSULT,p.consultKinds)}</div>
   <div class="fgroup"><span>근무 가능 시간대</span>${ppChecks("shifts",PP_SHIFTS,p.shifts)}</div>
   <div class="fs">
     <label class="f"><span>긴급 출동 (장애·결원 대응)</span><select name="urgent">${ppOpts(PP_URGENT.map(x=>[x,x==="불가"?"어려움":x+" 출동 가능"]),p.urgent||"","선택")}</select></label>
     <div class="f" style="justify-content:flex-end"><div class="checks"><label><input type="checkbox" name="travel" value="1" ${p.travel?"checked":""}> 출장·숙박 투입 가능</label></div></div>
   </div>
   <div class="fgroup"><span>긴급·단기 출동 가능 권역</span>${ppChecks("areas",PP_AREAS,p.areas)}</div>
  </div></fieldset>`;
}
function ppProfileData(form){
  const o=fd(form);
  const sido=o.sido||"";
  const d={sido,sigungu:(o.sigungu||"").trim(),works:arr(o.works),plc:arr(o.plc),equip:arr(o.equip),stages:arr(o.stages),cad:arr(o.cad),swTech:arr(o.swTech),
    consultKinds:arr(o.consultKinds),shifts:arr(o.shifts),urgent:o.urgent||"",travel:!!o.travel,areas:arr(o.areas)};
  if(sido)d.baseRegion=PP_SIDO_REGION[sido];
  return d;
}
/* 선택 동의가 필요한 항목(지역 상세·보유 기술)을 적었는지 */
function ppOptionalFilled(form){const d=ppProfileData(form);return !!(d.sigungu||d.areas.length||d.plc.length||d.equip.length||d.stages.length||d.cad.length||d.swTech.length)}

/* ---------- 풀 목록·상세 ---------- */
function ppBadges(p){
  const bits=[ppLoc(p),arr(p.shifts).includes("야간")?"야간":"",p.urgent==="당일"||p.urgent==="익일"?"긴급 "+p.urgent:""].filter(Boolean);
  const w=ppCanon(p.works);
  return (bits.length?`<div class="small muted">${esc(bits.join(" · "))}</div>`:"")+(w.length?`<div class="pp-mini">${ppTags(w,3)}</div>`:"");
}
function ppDetail(p){
  const row=(k,v)=>v?`<dt>${esc(k)}</dt><dd>${v}</dd>`:"";
  const body=row("참여 형태",esc(PP_ENT_LABEL[p.entity]||p.entity||""))+row("거점",esc(ppLoc(p)))+row("직무",ppTags(ppCanon(p.works)))+row("PLC",ppTags(ppCanon(p.plc)))+row("설비",ppTags(p.equip))+
    row("수행 단계",ppTags(p.stages))+row("설계 도구",ppTags(p.cad))+row("개발 언어",ppTags(p.swTech))+row("컨설팅 형태",ppTags(p.consultKinds))+
    row("근무 시간대",esc(arr(p.shifts).join(", ")))+row("긴급 출동",esc(p.urgent?(p.urgent==="불가"?"어려움":p.urgent+" 가능"):""))+row("출장·숙박",p.travel?"가능":"")+row("출동 권역",esc(ppAreas(p).join(", ")));
  return `<div class="panel"><h2>직무·출동 조건</h2>${body?`<dl class="kv">${body}</dl>`:`<p class="small muted">아직 입력하지 않았습니다. 파트너에게 '내 정보'에서 직무·설비·출동 조건을 채워 달라고 요청하세요.</p>`}</div>`;
}

/* ---------- 상세 검색 + 저장 그룹 ---------- */
const PP_FILTER_KEYS=["ent","area","work","plc","equip","shift","urgent"];
function ppMatch(p,f){
  if(f.ent&&(p.entity||"개인")!==f.ent)return false;
  if(f.area&&!ppAreas(p).includes(f.area))return false;
  if(f.work&&!ppCanon(p.works).includes(ppCanon([f.work])[0]))return false;
  if(f.plc&&!ppCanon(p.plc).includes(ppCanon([f.plc])[0]))return false;
  if(f.equip&&!ppCanon(p.equip).includes(ppCanon([f.equip])[0]))return false;
  if(f.shift&&!arr(p.shifts).includes(f.shift))return false;
  if(f.urgent==="당일"&&p.urgent!=="당일")return false;
  if(f.urgent==="익일"&&!["당일","익일"].includes(p.urgent))return false;
  return true;
}
function ppQueryHit(p,q){return !q||ppTextHit(ppSearchText(p),q)}
function ppFilterBar(f){ppSync();
  const sel=(k,opts,ph)=>`<select data-f="${k}" aria-label="${esc(ph)}">${ppOpts(opts,f[k]||"",ph)}</select>`;
  const groups=Object.entries(S.pgroups||{}).sort((a,b)=>String(a[1].name).localeCompare(String(b[1].name),"ko"));
  const active=PP_FILTER_KEYS.some(k=>f[k])||f.q||f.region||f.type||f.group;
  return `<div class="row pp-filters">
     ${sel("ent",PP_ENT,"형태 전체")}${sel("area",PP_AREAS,"권역 전체")}
     <select data-f="work" aria-label="직무 전체"><option value="">직무 전체</option>${PP_WORKS.map(g=>`<optgroup label="${esc(g.label)}">${g.tags.map(t=>`<option ${f.work===t?"selected":""}>${esc(t)}</option>`).join("")}</optgroup>`).join("")}</select>
     ${sel("plc",PP_PLC,"PLC 전체")}${sel("equip",PP_EQUIP,"설비 전체")}${sel("shift",PP_SHIFTS.slice(1).map(x=>[x,x+" 가능"]),"시간대 무관")}${sel("urgent",[["당일","당일 출동"],["익일","익일 이내 출동"]],"긴급 무관")}
     ${active?`<button class="btn ghost sm" type="button" id="ppReset">조건 초기화</button>`:""}
   </div>
   <div class="row pp-groups"><span class="small muted">저장 그룹</span>${groups.length?groups.map(([id,g])=>`<span class="pp-chip"><button type="button" class="btn ghost sm" data-pg="${esc(id)}" title="${esc(ppGroupDesc(g.f))}">${esc(g.name)} <b class="mono">${ppGroupCount(g.f)}</b></button><button type="button" class="x" data-pgdel="${esc(id)}" aria-label="${esc(g.name)} 그룹 삭제">×</button></span>`).join(""):`<span class="small muted">없음</span>`}
     ${active?`<button class="btn sm" type="button" id="ppSaveGroup">현재 조건을 그룹으로 저장</button>`:""}<span id="ppSaveBox"></span></div>`;
}
function ppGroupDesc(f){f=f||{};return [f.q&&`검색 "${f.q}"`,f.group&&(GROUPS.find(g=>g.k===f.group)||{}).label,f.type,f.region,f.st&&stLabel(f.st),PP_ENT_LABEL[f.ent],f.area,f.work,f.plc,f.equip,f.shift&&f.shift+" 가능",f.urgent&&"긴급 "+f.urgent].filter(Boolean).join(" · ")||"전체"}
function ppGroupCount(f){f=f||{};return approvedIds().filter(id=>{const p=S.partners[id];
  if(f.group&&!arr(p.types).some(t=>GROUP_OF[t]===f.group))return false;if(f.type&&!arr(p.types).includes(f.type))return false;
  if(f.region&&!arr(p.regions).includes(f.region))return false;if(f.st&&effStatus(p)!==f.st)return false;
  return ppMatch(p,f)&&ppQueryHit(p,f.q)}).length}
function ppBindFilterBar(m,rerender){
  const r=$("#ppReset");if(r)r.onclick=()=>{Object.keys(filters).forEach(k=>filters[k]="");rerender()};
  m.querySelectorAll("[data-pg]").forEach(b=>b.onclick=()=>{const g=(S.pgroups||{})[b.dataset.pg];if(!g)return;Object.keys(filters).forEach(k=>filters[k]="");Object.assign(filters,{ap:"승인"},g.f||{});rerender()});
  m.querySelectorAll("[data-pgdel]").forEach(b=>b.onclick=()=>{const id=b.dataset.pgdel;const g=(S.pgroups||{})[id];if(!g)return;
    b.outerHTML=`<button type="button" class="btn bad sm" data-pgyes="${esc(id)}">삭제 확인</button>`;
    const y=m.querySelector(`[data-pgyes="${CSS.escape(id)}"]`);y.onclick=async()=>{try{await db.doc("pgroups/"+id).delete();toast("그룹을 삭제했습니다.")}catch(e){toast(errMsg(e))}}});
  const s=$("#ppSaveGroup");if(s)s.onclick=()=>{const box=$("#ppSaveBox");box.innerHTML=`<input type="text" id="ppGroupName" maxlength="40" placeholder="예: 부울경 PLC 긴급 대응" style="max-width:220px"> <button class="btn sm" type="button" id="ppGroupOk">저장</button>`;
    const inp=$("#ppGroupName");inp.focus();$("#ppGroupOk").onclick=async()=>{const name=inp.value.trim();if(!name){toast("그룹 이름을 입력해 주세요.");return}
      const f={};["q","type","st","region","group",...PP_FILTER_KEYS].forEach(k=>{if(filters[k])f[k]=filters[k]});
      try{await db.doc("pgroups/g"+Date.now().toString(36)+rid(3)).set({name,f,createdAt:Date.now(),by:uid});toast(`'${name}' 그룹을 저장했습니다.`)}catch(e){toast(errMsg(e))}}};
}

/* ---------- 데이터 구독 ---------- */
function ppWatch(){watchColl("cands","cands");watchColl("pgroups","pgroups");watchDoc("settings/channels","chanCfg");ppWatchTax()}
function ppWatchTax(){if(S.loaded&&S.loaded.taxonomy!==undefined)return;watchDoc("settings/taxonomy","taxonomy")}

/* ---------- 후보함(서치) ---------- */
const PP_CHANNELS=[
  {k:"공식 사이트",platform:false},{k:"협회·공공 DB",platform:false},{k:"현장·지인 추천",platform:false},{k:"고용24·구인 공고",platform:false},
  {k:"실픽",platform:true},{k:"가다 팀즈",platform:true},{k:"위시켓",platform:true},{k:"원티드긱스",platform:true},{k:"이랜서",platform:true},
  {k:"탤런트뱅크",platform:true},{k:"크몽",platform:true},{k:"숨고",platform:true},{k:"건설워커",platform:true},{k:"FA-PRO",platform:true},{k:"기술온",platform:true},{k:"프리모아",platform:true},{k:"데브기어",platform:false},{k:"기타",platform:false}
];
/* 플랫폼 계정: settings/channels {joined:{이름:{on,entity,since}}} (관리자 전용) */
const PP_PLATFORM_INFO={
  "실픽":{url:"https://silpick.com/",use:"PLC·전장·기구조립·설계 개인 (부울경 시범 1순위)",how:"일감(기간·지역·보수) 등록 → 직무·기술 태그·설비 경험·활동 지역으로 인재 확인 → 일감 기준 제안"},
  "위시켓":{url:"https://www.wishket.com/",use:"WCS·WMS·PLC 통신 등 S/W 개발 (외주·기간제)",how:"프로젝트 등록(범위·기간·예산) → 지원 파트너 포트폴리오 비교 → 미팅 후 플랫폼 안에서 계약"},
  "탤런트뱅크":{url:"https://www.talentbank.co.kr/",use:"물류 운영·자동화 컨설턴트, 기간제 PM (1회 자문 포함)",how:"의뢰 등록(과제·기간·형태) → 매니저가 전문가 추천 → 인터뷰 후 플랫폼 계약"},
  "건설워커":{url:"https://www.cworker.com/",use:"설치 반장·기계설비 시공 기능인, 현장 관리자 (부울경 현장 공고)",how:"채용 공고 등록(현장 지역·기간·일당·자격) → 지원자 확인 → 이력서 열람·면접. 인재 검색이 유료일 수 있으니 공고부터"},
  "FA-PRO":{url:"https://fa-pro.co.kr/client",use:"공장자동화 엔지니어: 로봇 티칭·설계·조립·전기·PLC 제어 (실픽과 함께 1순위)",how:"발주처로 공고 등록(작업·일정·예산·현장 지역) → 지원자의 '발주처 확인' 이력 비교 후 채택. 분야·지역으로 엔지니어 직접 검색도 가능"},
  "기술온":{url:"https://gisulon.com/hire-workers",use:"현장 기술자·시공업체: 산업설비·기계정비, 철골·금속, 건설기계·양중, 전기·자동화",how:"직원·기술자 구인 등록(지역 부산·울산·경남, 작업환경 '산업시설', 유형 '설치·교체') → 지원자 확인. 시공업체 찾기에도 활용"},
  "프리모아":{url:"https://www.freemoa.net/",use:"S/W 외주 개발 (WCS·WMS 연동, 모니터링 화면)",how:"프로젝트 등록(범위·기간·예산) → 지원자 견적·포트폴리오 비교 → 플랫폼 안에서 계약. 위시켓과 같은 과업을 동시에 올려 견적 비교"},
  "가다 팀즈":{url:"",use:"시공 인력·팀",how:""},"원티드긱스":{url:"https://www.wanted.co.kr/gigs",use:"IT·기획 프리랜서",how:""},
  "이랜서":{url:"https://www.elancer.co.kr/",use:"IT 프리랜서",how:""},"크몽":{url:"https://kmong.com/",use:"도면·소규모 외주",how:""},"숨고":{url:"https://soomgo.com/",use:"지역 소규모 시공",how:""}
};
/* 사용자가 가입했다고 알려준 곳: 저장된 값이 없으면 가입으로 표시 */
const PP_PLATFORM_DEFAULT_ON=["실픽","위시켓","탤런트뱅크","건설워커","FA-PRO","기술온","프리모아"];
function ppJoined(){const j=Object.assign({},(S.chanCfg&&S.chanCfg.joined)||{});PP_PLATFORM_DEFAULT_ON.forEach(k=>{if(!j[k])j[k]={on:true,entity:"",since:"2026-12-07"}});return j}
function ppPlatformPanel(){
  const J=ppJoined(),C=S.cands||{};
  const plats=PP_CHANNELS.filter(c=>c.platform).map(c=>c.k);
  const on=plats.filter(k=>J[k]&&J[k].on),off=plats.filter(k=>!(J[k]&&J[k].on));
  const ents=[["","계정 주체 미확인"],["아세테크","아세테크"],["아세온","아세온"],["개인(이사)","개인 명의"]];
  const card=k=>{const i=Object.assign({},PP_PLATFORM_INFO[k]||{}),j=J[k]||{};if(j.url)i.url=j.url;const n=Object.values(C).filter(c=>c.channel===k&&c.status!=="제외").length;
    return `<div class="pp-plat"><div class="row" style="justify-content:space-between"><b>${esc(k)}</b>${i.url?`<a class="btn ghost sm" href="${esc(i.url)}" target="_blank" rel="noopener">열기 ↗</a>`:""}</div>
    <div class="small">${esc(i.use||"")}</div>${i.how?`<div class="small muted" style="margin-top:4px">${esc(i.how)}</div>`:""}
    ${!i.url&&isAdmin?`<div class="row" style="margin-top:6px;gap:6px"><input type="url" data-plat-url-in="${esc(k)}" placeholder="https:// 사이트 주소" style="max-width:220px"><button type="button" class="btn ghost sm" data-plat-url="${esc(k)}">주소 저장</button></div>`:""}
    <div class="row" style="margin-top:8px;gap:6px">${isAdmin?`<select data-plat-ent="${esc(k)}" aria-label="${esc(k)} 계정 주체" style="max-width:150px">${ents.map(([v,l])=>`<option value="${esc(v)}" ${v===(j.entity||"")?"selected":""}>${esc(l)}</option>`).join("")}</select>`:`<span class="small muted">${esc(j.entity||"계정 주체 미확인")}</span>`}
    <button type="button" class="btn ghost sm" data-plat-filter="${esc(k)}">후보 ${n}</button>${isAdmin?`<button type="button" class="btn ghost sm" data-plat-off="${esc(k)}" title="가입 표시 해제">해제</button>`:""}</div></div>`};
  return `<div class="panel"><h2>가입한 플랫폼 <span class="small muted">(${on.length}곳)</span></h2>
   <div class="pp-plat-grid">${on.map(card).join("")||'<p class="small muted">아직 표시된 플랫폼이 없습니다.</p>'}</div>
   ${off.length&&isAdmin?`<div class="row" style="margin-top:10px"><span class="small muted">가입하면 표시:</span>${off.map(k=>`<button type="button" class="btn ghost sm" data-plat-on="${esc(k)}">+ ${esc(k)}</button>`).join("")}</div>`:""}
   ${typeof ppChannelMapHTML==="function"?ppChannelMapHTML():""}
   <p class="small muted" style="margin:10px 0 0">플랫폼에서 찾은 후보는 후보 추가 때 출처를 그 플랫폼으로 고르세요. 의뢰·계약·결제는 플랫폼 안에서만 하고, 우리 풀 가입 권유나 거래 전 연락처 교환은 하지 않습니다.</p></div>`;
}
async function ppSavePlat(k,patch){const J=JSON.parse(JSON.stringify(ppJoined()));J[k]=Object.assign({on:true,entity:"",since:new Date().toISOString().slice(0,10)},J[k]||{},patch);
  try{await db.doc("settings/channels").set({joined:J,updatedAt:Date.now(),by:uid},{merge:true});toast("저장했습니다.")}catch(e){toast(errMsg(e))}}
function ppBindPlatform(m,rerender){
  m.querySelectorAll("[data-plat-filter]").forEach(b=>b.onclick=()=>{pcf.channel=b.dataset.platFilter;rerender()});
  m.querySelectorAll("[data-plat-ent]").forEach(s=>s.onchange=()=>ppSavePlat(s.dataset.platEnt,{entity:s.value}));
  m.querySelectorAll("[data-plat-on]").forEach(b=>b.onclick=()=>ppSavePlat(b.dataset.platOn,{on:true,since:new Date().toISOString().slice(0,10)}));
  m.querySelectorAll("[data-plat-url]").forEach(b=>b.onclick=()=>{const k=b.dataset.platUrl;const inp=[...m.querySelectorAll("[data-plat-url-in]")].find(x=>x.dataset.platUrlIn===k);const v=(inp&&inp.value||"").trim();if(!/^https?:\/\/[^\s]+\.[^\s]+/.test(v)){toast("http:// 또는 https:// 로 시작하는 주소를 넣어 주세요.");return}ppSavePlat(k,{url:v})});
  m.querySelectorAll("[data-plat-off]").forEach(b=>b.onclick=()=>ppSavePlat(b.dataset.platOff,{on:false}));
}
const PP_CH_PLATFORM=Object.fromEntries(PP_CHANNELS.map(c=>[c.k,c.platform]));
const PP_CSTATUS=["발굴","접촉","검증","초대","가입 완료","보류","제외"];
const PP_INSTALL_ONLY=[["","미확인"],["가능","설치만 수락 가능"],["불가","제작·납품 포함만 가능"],["해당 없음","해당 없음"]];
const PP_RETAIN_DAYS=180;
const pcf={q:"",kind:"",area:"",group:"",status:"",channel:""};

const PP_SEARCH_TERMS=[
  {k:"랙 시공",terms:["물류랙 설치공","파렛트랙 설치팀","팔레트랙 설치","하이랙 시공","자동창고 랙 시공","랙 철거 이전 설치"]},
  {k:"컨베이어 기계 설치",terms:["컨베이어 설치","콘베어 조립 설치","물류이송라인 기계설치","반송설비 설치","기구조립 셋업","라인 철거 이설"]},
  {k:"반입·양중",terms:["중량물 도비","기계설비 반입","공장이전 기계 이설"]},
  {k:"현장 인력",terms:["기계 설치 반장","기계조립공","제관 조립 설치","설치 보조"]},
  {k:"설계",terms:["물류설비 기계설계 프리랜서","컨베이어 설계 솔리드웍스","전장설계 EPLAN","물류센터 레이아웃 설계 CAD","랙 구조계산"]},
  {k:"PLC·전기",terms:["PLC 시운전","PLC 유지보수","제어반 판넬 배선","HMI SCADA"]},
  {k:"S/W",terms:["WCS 개발","WMS 소터 연동","Delphi 유지보수","PLC 통신 C#"]},
  {k:"컨설팅",terms:["물류센터 운영 진단","물류 레이아웃 설계","자동화 타당성 검토"]}
];
function ppSearchLinks(place,term){
  const q=encodeURIComponent([place,term].filter(Boolean).join(" "));
  return [["네이버",`https://search.naver.com/search.naver?query=${q}`],["구글",`https://www.google.com/search?q=${q}`],["고용24",`https://www.work24.go.kr/wk/a/b/1200/retriveDtlEmpSrchList.do?keyword=${q}`]];
}

/* 부울경 시범 후보: 공개 자료(공식 사이트·검토 자료)에 나온 업체만. 협력 의사·출동 범위·단가는 미확인 */
const PP_SEED=[
  {id:"seed_seyanglts",name:"세양LTS",kind:"법인",sido:"경남",sigungu:"김해시 진례면",works:["랙 설치·이전"],equip:["랙(파렛트·하이랙)"],channel:"공식 사이트",url:"https://www.seyanglts.com/",facts:"파렛트랙 설치·이전, 울산 하이랙 시공 사례 공개",toCheck:"제작·납품 없이 설치만 수락하는지, 반장 포함 투입 인원·가능 날짜"},
  {id:"seed_moarack",name:"모아랙",kind:"법인",sido:"경남",sigungu:"창원시",works:["랙 설치·이전"],equip:["랙(파렛트·하이랙)"],channel:"공식 사이트",url:"",facts:"창원·양산 파렛트랙 설치 사례 공개",toCheck:"설치만 수락 여부, 반장 포함 투입 인원·가능 날짜"},
  {id:"seed_dhconveyor",name:"대화콘베어",kind:"법인",sido:"부산",sigungu:"기장군",works:["컨베이어 설치·이설","기계 정비·보수"],equip:["컨베이어"],channel:"공식 사이트",url:"https://www.dhconveyor.com/",facts:"벨트·롤러, 상하차 컨베이어 제작·설치 사례",toCheck:"타사 설비 설치·고장 교체만 수락 여부, 반장 포함 인원·야간 가능"},
  {id:"seed_sangjon",name:"상존중량",kind:"법인",sido:"부산",sigungu:"강서구",works:["중량물 반입·양중"],equip:[],channel:"공식 사이트",url:"https://sangjon.co.kr/",facts:"공장이전, 중량물 운반, 기계설비 해체·설치 안내",toCheck:"물류설비 반입·양중 단독 수락 여부, 장비·인원, 가능 날짜"},
  {id:"seed_srtech",name:"에스알테크",kind:"법인",sido:"부산",sigungu:"사하구",works:["PLC 프로그래밍","PLC 시운전·장애대응","전기 배선·판넬"],plc:["Mitsubishi","LS"],equip:[],channel:"공식 사이트",url:"",facts:"Mitsubishi·LS 등 PLC, 전장 설계·현장 시운전",toCheck:"기종별 I/O·센서 원인 조사, 야간·긴급 출동 가능 여부"},
  {id:"seed_shinwoo",name:"신우멀티텍",kind:"법인",sido:"경남",sigungu:"김해시",works:["컨베이어 설치·이설","기계 정비·보수"],equip:["컨베이어"],channel:"공식 사이트",url:"",facts:"벨트·모듈러·롤러 컨베이어",toCheck:"구동부·벨트·롤러 조달 소요, 기계 예비 대응 가능 여부"},
  {id:"seed_tesla",name:"테슬라이엔지",kind:"법인",sido:"울산",sigungu:"남구",works:["PLC 프로그래밍","HMI/SCADA","전기 배선·판넬"],equip:[],channel:"공식 사이트",url:"",facts:"PLC·HMI/SCADA, 판넬 설치·시운전·유지보수",toCheck:"타사 물류설비 현장 조건, 울산권 출동 시간"},
  {id:"seed_jeng",name:"제이이엔지",kind:"법인",sido:"경남",sigungu:"김해시·양산시",works:["자동창고(AS/RS) 설치","컨베이어 설치·이설","WCS 개발"],equip:["AS/RS(스태커크레인)","컨베이어"],channel:"공식 사이트",url:"",facts:"AS/RS·컨베이어·WMS/WCS/ECS 설치·시험·유지",toCheck:"WCS 복합 이슈·대형 개조 백업 협력 의사"}
];

function ppCandGroups(c){ppSync();return [...new Set(ppCanon(c.works).map(t=>PP_WORK_GROUP[t]).filter(Boolean))]}
function ppCandArea(c){return c.sido?PP_SIDO_AREA[c.sido]:""}
function ppCandAreas(c){const s=new Set(arr(c.areas));const a=ppCandArea(c);if(a)s.add(a);return [...s]}
function ppCandStale(c){return c.kind==="개인"&&c.status!=="가입 완료"&&daysAgo(c.lastAt||c.createdAt)>PP_RETAIN_DAYS}

function ppGapTable(){
  const ids=approvedIds();
  const cands=Object.values(S.cands||{}).filter(c=>!["제외","가입 완료"].includes(c.status));
  const cell=(area,g)=>{
    const ap=ids.filter(id=>{const p=S.partners[id];return ppAreas(p).includes(area)&&ppGroupsOf(p).includes(g)}).length;
    const cv=cands.filter(c=>ppCandAreas(c).includes(area)&&ppCandGroups(c).includes(g));
    const ver=cv.filter(c=>["검증","초대"].includes(c.status)).length;
    return `<td class="pp-gap ${ap?"":"pp-empty"}"><button type="button" data-gap="${esc(area)}|${g}" title="${esc(area)} ${esc(PP_WORKS.find(w=>w.k===g).label)}: 승인 파트너 ${ap} · 후보 ${cv.length}(검증·초대 ${ver})"><b>${ap}</b><span>후보 ${cv.length}${ver?` · 검증 ${ver}`:""}</span></button></td>`};
  return `<div class="tablewrap"><table class="pp-gaptbl"><thead><tr><th>권역</th>${PP_WORKS.map(g=>`<th>${esc(g.label)}</th>`).join("")}</tr></thead><tbody>${PP_AREAS.map(a=>`<tr${a===PP_PILOT_AREA?' class="pp-pilot"':""}><th>${esc(a)}${a===PP_PILOT_AREA?' <span class="tag">시범</span>':""}</th>${PP_WORKS.map(g=>cell(a,g.k)).join("")}</tr>`).join("")}</tbody></table></div>
   <p class="small muted" style="margin:6px 0 0">굵은 숫자 = 승인 파트너 수(직무 태그·출동 권역 기준, 미입력자는 기존 분야·지역으로 추정). 0인 칸이 서치 대상입니다. 칸을 누르면 아래 후보 목록이 그 조건으로 걸러집니다.</p>`;
}

ADMIN_R.cands=function(m){ppSync();
  const C=S.cands||{};
  let ids=Object.keys(C);
  ids=ids.filter(id=>{const c=C[id];
    if(pcf.kind&&c.kind!==pcf.kind)return false;if(pcf.area&&!ppCandAreas(c).includes(pcf.area))return false;
    if(pcf.group&&!ppCandGroups(c).includes(pcf.group))return false;if(pcf.status&&c.status!==pcf.status)return false;
    if(!pcf.status&&c.status==="제외")return false;if(pcf.channel&&c.channel!==pcf.channel)return false;
    if(pcf.q&&!ppTextHit([c.name,c.sido,c.sigungu,arr(c.works).join(" "),arr(c.equip).join(" "),arr(c.plc).join(" "),c.facts,c.toCheck,c.crewPlan,c.memo].join(" "),pcf.q))return false;return true});
  const order=Object.fromEntries(PP_CSTATUS.map((s,i)=>[s,i]));
  ids.sort((a,b)=>(order[C[a].status]??9)-(order[C[b].status]??9)||(C[b].lastAt||C[b].createdAt||0)-(C[a].lastAt||C[a].createdAt||0));
  const stale=Object.values(C).filter(ppCandStale).length;
  const seedLeft=PP_SEED.filter(s=>!C[s.id]).length;
  const sel=(k,opts,ph)=>`<select data-cf="${k}" aria-label="${esc(ph)}">${ppOpts(opts,pcf[k],ph)}</select>`;
  m.innerHTML=head("후보함 (서치)","외부에서 찾은 개인·팀·업체 후보를 검증해 파트너 풀로 연결합니다. 관리자만 볼 수 있고 파트너에게는 보이지 않습니다.",`<button class="btn" id="ppNewCand">후보 추가</button>`)+loadNote(["cands","partners","approvals"])+`
  <div class="stack">
   <div class="panel"><h2>권역 공백판 <span class="small muted">(승인 파트너 / 후보)</span></h2>${ppGapTable()}</div>
   ${ppPlatformPanel()}
   <details class="panel pp-terms"><summary><b>검색 도우미</b> <span class="small muted">— 시·군과 공종을 골라 바로 검색합니다(자동 수집은 하지 않습니다)</span></summary>
     <div class="row" style="margin-top:10px"><input type="text" id="ppPlace" placeholder="시·군 (예: 김해)" style="max-width:160px"><span class="small muted">공종별 검색어를 누르면 새 창으로 검색합니다.</span></div>
     <div class="stack" style="gap:6px;margin-top:8px">${PP_SEARCH_TERMS.map(g=>`<div class="row"><b class="small" style="min-width:110px">${esc(g.k)}</b>${g.terms.map(t=>`<button type="button" class="btn ghost sm" data-term="${esc(t)}">${esc(t)}</button>`).join("")}</div>`).join("")}</div>
     <div id="ppLinks" class="row" style="margin-top:8px"></div>
     <p class="small muted" style="margin:8px 0 0">실픽·가다 팀즈·위시켓·탤런트뱅크·크몽·숨고 등 플랫폼에서 찾은 후보는 그 플랫폼 안에서만 의뢰합니다. 플랫폼 회원에게 우리 풀 가입을 권유하거나 연락처를 받아 직거래로 돌리지 마세요(숨고 약관: 영입·구인 제안 금지, 크몽: 거래 전 외부 연락 금지).</p>
   </details>
   ${seedLeft?`<div class="note info">부울경 시범 후보 업체 ${seedLeft}곳(세양LTS·모아랙·대화콘베어·상존중량·에스알테크 등, 공개 자료 기준)을 후보함에 넣을 수 있습니다. 협력 의사·출동 범위·단가는 아직 확인 전입니다. <button class="btn ghost sm" id="ppSeed">부울경 시범 후보 넣기</button></div>`:""}
   ${stale?`<div class="note bad">개인 후보 ${stale}명이 마지막 확인 후 6개월이 지났습니다. 다시 확인하거나 삭제하세요(후보함 보유기간 원칙).</div>`:""}
   <div class="panel" style="margin-bottom:0"><div class="row">
     <input type="text" id="pcq" placeholder="이름·지역·직무·확인 내용 (컨베어=콘베어 등 동의어 포함)" value="${esc(pcf.q)}" style="max-width:300px">
     ${sel("kind",PP_ENT,"형태 전체")}${sel("area",PP_AREAS,"권역 전체")}${sel("group",PP_WORKS.map(g=>[g.k,g.label]),"공종 전체")}${sel("status",PP_CSTATUS,"상태(제외 숨김)")}${sel("channel",PP_CHANNELS.map(c=>c.k),"출처 전체")}
     ${Object.values(pcf).some(Boolean)?`<button class="btn ghost sm" id="pcReset">조건 초기화</button>`:""}
   </div></div>
   ${ids.length?`<div class="tablewrap"><table><thead><tr><th>후보</th><th>거점</th><th>직무·설비</th><th>설치만 / 투입 인원</th><th>출처</th><th>상태</th><th>최근 확인</th></tr></thead><tbody>${ids.map(id=>{const c=C[id];return `<tr class="click" data-cand="${esc(id)}">
     <td><b>${esc(c.name)}</b> <span class="tag">${esc((PP_ENT_LABEL[c.kind]||c.kind||"").replace(/\(.*\)/,""))}</span>${ppCandStale(c)?' <span class="tag" style="color:var(--bad)">6개월 경과</span>':""}${c.partnerId&&S.partners[c.partnerId]?`<div class="small muted">풀: ${esc(S.partners[c.partnerId].name)}</div>`:""}</td>
     <td class="small">${esc([c.sido,c.sigungu].filter(Boolean).join(" "))}<div class="muted">${esc(ppCandArea(c))}</div></td>
     <td>${ppTags(arr(c.works).concat(arr(c.plc)),4)}</td>
     <td class="small">${esc((PP_INSTALL_ONLY.find(x=>x[0]===(c.installOnly||""))||["","미확인"])[1])}${c.crewPlan?`<div class="muted">${esc(c.crewPlan)}</div>`:""}</td>
     <td class="small">${esc(c.channel||"")}${PP_CH_PLATFORM[c.channel]?'<div class="muted">플랫폼 내 거래 한정</div>':""}</td>
     <td><span class="tag">${esc(c.status||"발굴")}</span>${c.owner?`<div class="small muted">${esc(c.owner)}</div>`:""}</td>
     <td class="small muted">${esc(fmtDate(c.lastAt||c.createdAt))}</td></tr>`}).join("")}</tbody></table></div>`:`<div class="empty"><b>${Object.keys(C).length?"조건에 맞는 후보가 없습니다":"아직 후보가 없습니다"}</b>${Object.keys(C).length?"조건을 바꾸거나 권역 공백판의 칸을 다시 눌러 보세요.":"검색 도우미로 찾은 업체·팀·개인을 '후보 추가'로 저장하세요."}</div>`}
  </div>`;
  const rerender=()=>ADMIN_R.cands(m);
  const q=$("#pcq");q.oninput=()=>{pcf.q=q.value;clearTimeout(q._t);q._t=setTimeout(()=>{rerender();const n=$("#pcq");n.focus();n.setSelectionRange(n.value.length,n.value.length)},250)};
  m.querySelectorAll("[data-cf]").forEach(s=>s.onchange=()=>{pcf[s.dataset.cf]=s.value;rerender()});
  const rs=$("#pcReset");if(rs)rs.onclick=()=>{Object.keys(pcf).forEach(k=>pcf[k]="");rerender()};
  m.querySelectorAll("[data-gap]").forEach(b=>b.onclick=()=>{const [a,g]=b.dataset.gap.split("|");pcf.area=a;pcf.group=g;rerender()});
  m.querySelectorAll("[data-cand]").forEach(r=>r.onclick=()=>ppOpenCand(r.dataset.cand));
  ppBindPlatform(m,rerender);
  m.querySelectorAll("[data-term]").forEach(b=>b.onclick=()=>{const place=$("#ppPlace").value.trim();$("#ppLinks").innerHTML=`<span class="small muted">"${esc([place,b.dataset.term].filter(Boolean).join(" "))}"</span>`+ppSearchLinks(place,b.dataset.term).map(([l,u])=>`<a class="btn ghost sm" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(l)}에서 검색</a>`).join("")});
  $("#ppNewCand").onclick=()=>ppOpenCand("");
  const sd=$("#ppSeed");if(sd)sd.onclick=async()=>{sd.disabled=true;try{const now=Date.now();for(const s of PP_SEED){if(S.cands&&S.cands[s.id])continue;const {id,...d}=s;
      await db.doc("cands/"+id).set(Object.assign({plc:[],areas:[],status:"발굴",installOnly:"",crewPlan:"",owner:"",memo:"",checkedAt:new Date(now).toISOString().slice(0,10),source:"검토 자료(2026-12-06) 공개 정보",seed:true,createdAt:now,lastAt:now,by:uid},d))}
    toast("부울경 시범 후보를 넣었습니다.")}catch(e){toast(errMsg(e));sd.disabled=false}};
};

function ppOpenCand(id){ppSync();
  const c=id?(S.cands||{})[id]:null;
  if(id&&!c){toast("후보를 찾을 수 없습니다.");return}
  const v=c||{kind:"법인",status:"발굴",checkedAt:new Date().toISOString().slice(0,10)};
  const d=openDrawer(c?c.name:"후보 추가",c?`<span class="tag">${esc(v.status||"발굴")}</span> ${esc(v.channel||"")}`:"외부에서 찾은 개인·팀·업체");
  const partners=Object.entries(S.partners).sort((a,b)=>String(a[1].name).localeCompare(String(b[1].name),"ko"));
  const refs=Object.entries(S.refcodes||{}).filter(([,r])=>r.active!==false).sort((a,b)=>(a[1].kind==="staff"?0:1)-(b[1].kind==="staff"?0:1));
  d.innerHTML=`<form id="ppCand" class="stack">
   <div class="note info small">개인 후보는 <b>이름(닉네임)·공개 프로필 주소·기술·지역·확인일</b>만 적습니다. 연락처·사진·경력 상세를 옮겨 적지 말고, 연락처는 본인이 동의한 뒤에만 적습니다. 업체는 공개된 회사 정보를 적을 수 있습니다.</div>
   <div class="fs">
    <label class="f"><span>이름·업체명 <b>*</b></span><input type="text" name="name" required maxlength="80" value="${esc(v.name||"")}"></label>
    <label class="f"><span>형태</span><select name="kind">${ppOpts(PP_ENT,v.kind||"법인")}</select></label>
    <label class="f"><span>거점 시·도</span><select name="sido">${ppOpts(PP_SIDO.map(x=>x[0]),v.sido||"","선택")}</select></label>
    <label class="f"><span>시·군·구</span><input type="text" name="sigungu" maxlength="60" value="${esc(v.sigungu||"")}"></label>
    <label class="f"><span>출처 채널</span><select name="channel">${ppOpts(PP_CHANNELS.map(x=>x.k),v.channel||"","선택")}</select></label>
    <label class="f wide"><span>출처 주소 (공개 페이지)</span><input type="url" name="url" maxlength="300" value="${esc(v.url||"")}" placeholder="https://"></label>
    <label class="f"><span>조회일</span><input type="date" name="checkedAt" value="${esc(v.checkedAt||"")}"></label>
    <label class="f"><span>상태</span><select name="status">${ppOpts(PP_CSTATUS,v.status||"발굴")}</select></label>
    <label class="f"><span>담당자</span><input type="text" name="owner" maxlength="40" value="${esc(v.owner||"")}"></label>
   </div>
   ${PP_WORKS.map(g=>`<div class="fgroup"><span>직무 · ${esc(g.label)}</span>${ppChecks("works",g.tags,ppWorkSel(v.works,g.k))}</div>`).join("")}
   <div class="fgroup"><span>PLC 제조사</span>${ppChecks("plc",PP_PLC,ppCanon(v.plc))}</div>
   <div class="fgroup"><span>설비</span>${ppChecks("equip",PP_EQUIP,ppCanon(v.equip))}</div>
   <div class="fgroup"><span>출동 가능 권역 (확인된 것만)</span>${ppChecks("areas",PP_AREAS,v.areas)}</div>
   <div class="fs">
    <label class="f wide"><span>공개 자료로 확인한 사실</span><textarea name="facts" maxlength="1000">${esc(v.facts||"")}</textarea></label>
    <label class="f"><span>설치만 수락 여부</span><select name="installOnly">${ppOpts(PP_INSTALL_ONLY,v.installOnly||"")}</select></label>
    <label class="f wide"><span>반장 포함 투입 인원·가능 날짜</span><input type="text" name="crewPlan" maxlength="200" value="${esc(v.crewPlan||"")}" placeholder="예: 반장 1 + 설치공 4, 1월 2주차 주말 가능, 야간 가능"></label>
    <label class="f wide"><span>확인이 필요한 조건</span><textarea name="toCheck" maxlength="1000">${esc(v.toCheck||"")}</textarea></label>
    <label class="f wide"><span>연락처 (업체 대표번호 또는 본인 동의 후)</span><input type="text" name="contact" maxlength="120" value="${esc(v.contact||"")}"></label>
    <div class="f wide"><div class="checks"><label><input type="checkbox" name="contactOk" value="1" ${v.contactOk?"checked":""}> 개인 연락처는 본인 동의를 받고 적었습니다</label></div></div>
    <label class="f wide"><span>메모</span><textarea name="memo" maxlength="2000">${esc(v.memo||"")}</textarea></label>
    <label class="f wide"><span>풀 연결 (가입·직접 등록된 파트너)</span><select name="partnerId">${ppOpts(partners.map(([pid,p])=>[pid,`${p.name}${p.company?" · "+p.company:""}`]),v.partnerId||"","연결 안 함")}</select></label>
   </div>
   <div id="ppCandErr"></div>
   <div class="row"><button class="btn" type="submit">${c?"저장":"후보 저장"}</button><button class="btn ghost" type="button" id="ppCandClose">닫기</button>${c?`<span style="flex:1"></span><button class="btn ghost sm" type="button" id="ppCandDel">삭제</button>`:""}</div>
  </form>
  ${c?`<div class="panel"><h2>연락·검증 기록</h2><div id="ppCandLog">${arr(c.log).length?`<div class="tablewrap"><table><tbody>${arr(c.log).slice().reverse().map(x=>`<tr><td class="mono small" style="white-space:nowrap">${esc(x.d)}</td><td class="small">${esc(x.how)}</td><td>${esc(x.what)}</td></tr>`).join("")}</tbody></table></div>`:`<p class="small muted">아직 기록이 없습니다.</p>`}</div>
   <form id="ppCandLogForm" class="row" style="margin-top:8px"><input type="date" name="d" value="${new Date().toISOString().slice(0,10)}" style="max-width:150px"><select name="how" style="max-width:120px">${["전화","이메일","방문","플랫폼 메시지","현장 확인"].map(x=>`<option>${x}</option>`).join("")}</select><input type="text" name="what" maxlength="300" placeholder="예: 설치만 가능, 반장 포함 5명, 1/10~12 가능" style="flex:1;min-width:160px"><button class="btn sm" type="submit">기록</button></form></div>
   <div class="panel"><h2>풀 초대</h2>${PP_CH_PLATFORM[c.channel]?`<p class="small">이 후보는 <b>${esc(c.channel)}</b>에서 찾았습니다. 플랫폼 약관상 그 플랫폼 안에서 실제 과업으로만 의뢰하고, 우리 풀 가입을 권유하지 않습니다. 플랫폼 밖 공개 경로(공식 사이트 대표 연락처 등)로 따로 접촉한 경우에만 출처를 바꾼 뒤 초대하세요.</p>`:
     `<p class="small muted">참여 의사를 확인한 뒤 아래 안내문을 문자·카톡으로 보내세요. 가입하면 '풀 연결'에서 파트너를 골라 연결합니다.</p>
     <div class="row"><select id="ppRef" style="max-width:260px">${refs.length?refs.map(([code,r])=>`<option value="${esc(code)}">${esc(r.name)} · ${esc(code)}</option>`).join(""):`<option value="">추천코드 없음</option>`}</select><button class="btn ghost sm" type="button" id="ppInvite">안내문 복사</button></div>
     <textarea id="ppInviteText" readonly style="margin-top:8px;min-height:110px"></textarea>`}</div>`:""}`;
  const form=$("#ppCand");
  $("#ppCandClose").onclick=closeDrawer;
  form.onsubmit=async e=>{e.preventDefault();const o=fd(form);const err=$("#ppCandErr");
    if(!String(o.name||"").trim()){err.innerHTML=`<div class="note bad">이름·업체명을 입력해 주세요.</div>`;return}
    if(o.kind==="개인"&&String(o.contact||"").trim()&&!o.contactOk){err.innerHTML=`<div class="note bad">개인 후보의 연락처는 본인 동의를 받은 뒤에만 적을 수 있습니다. 동의 확인을 체크하거나 연락처를 비워 주세요.</div>`;return}
    const now=Date.now();
    const data={name:o.name.trim(),kind:o.kind,sido:o.sido||"",sigungu:(o.sigungu||"").trim(),channel:o.channel||"",url:(o.url||"").trim(),checkedAt:o.checkedAt||"",status:o.status||"발굴",owner:(o.owner||"").trim(),
      works:arr(o.works),plc:arr(o.plc),equip:arr(o.equip),areas:arr(o.areas),facts:o.facts||"",installOnly:o.installOnly||"",crewPlan:(o.crewPlan||"").trim(),toCheck:o.toCheck||"",
      contact:(o.contact||"").trim(),contactOk:!!o.contactOk,memo:o.memo||"",partnerId:o.partnerId||"",platformOnly:!!PP_CH_PLATFORM[o.channel],lastAt:now,updatedAt:now,by:uid};
    if(data.partnerId&&data.status!=="제외")data.status="가입 완료";
    try{if(c)await db.doc("cands/"+id).update(data);else await db.doc("cands/c"+now.toString(36)+rid(3)).set(Object.assign(data,{createdAt:now,log:[]}));
      toast("후보를 저장했습니다.");closeDrawer()}catch(x){err.innerHTML=`<div class="note bad">${esc(errMsg(x))}</div>`}};
  if(!c)return;
  $("#ppCandDel").onclick=e=>{const b=e.target;b.outerHTML=`<button class="btn bad sm" type="button" id="ppCandDelYes">${esc(c.name)} 후보 삭제</button>`;$("#ppCandDelYes").onclick=async()=>{try{await db.doc("cands/"+id).delete();toast("후보를 삭제했습니다.");closeDrawer()}catch(x){toast(errMsg(x))}}};
  $("#ppCandLogForm").onsubmit=async e=>{e.preventDefault();const o=fd(e.target);if(!String(o.what||"").trim()){toast("내용을 입력해 주세요.");return}
    const log=arr(c.log).concat([{d:o.d,how:o.how,what:o.what.trim(),by:uid,at:Date.now()}]).slice(-100);
    try{await db.doc("cands/"+id).update({log,lastAt:Date.now(),status:c.status==="발굴"?"접촉":c.status});toast("기록했습니다.");closeDrawer();setTimeout(()=>ppOpenCand(id),50)}catch(x){toast(errMsg(x))}};
  const inv=$("#ppInvite");
  if(inv){const draw=()=>{const code=$("#ppRef").value;const url=location.origin+location.pathname;
      $("#ppInviteText").value=`[아세테크 협력 파트너 풀 안내]\n${c.name} 담당자님, 통화로 말씀드린 아세테크 협력 파트너 등록 안내입니다.\n아래 주소에서 가입 신청 후 직무·출동 가능 권역을 입력해 주시면, 현장 조건이 맞을 때 먼저 연락드립니다.\n${url}\n가입은 [처음 가입]에서 휴대폰 문자 인증으로 하시고, 신청서 추천인 칸에 소개한 담당자 이름을 적어 주세요.\n※ 이 안내는 참여 의사를 확인한 분께만 드립니다.`};
    draw();$("#ppRef").onchange=draw;
    inv.onclick=async()=>{const t=$("#ppInviteText");try{await navigator.clipboard.writeText(t.value);toast("안내문을 복사했습니다.")}catch(x){t.select();toast("안내문을 선택했습니다. 복사해 주세요.")}
      if(["발굴","접촉","검증"].includes(c.status)){try{await db.doc("cands/"+id).update({status:"초대",lastAt:Date.now()})}catch(x){}}}}
}

/* ---------- 컨설턴트·과업형 요청 ---------- */
const PP_REQ_KINDS=[
  {k:"",label:"인력 투입",desc:"인원·기간·단가 중심 (시공·개발·PLC 투입)"},
  {k:"advice",label:"1회 자문",desc:"질문을 정해 1~2시간 자문·미팅"},
  {k:"task",label:"산출물 과업",desc:"범위·산출물·검수 기준이 있는 과업"},
  {k:"pm",label:"기간제 PM·구축 지원",desc:"투입률·책임 범위가 있는 기간 투입"}
];
const PP_REQ_KIND_CONSULT={advice:"1회 자문",task:"산출물 과업",pm:"기간제 PM"};
function ppReqKindLabel(k){return (PP_REQ_KINDS.find(x=>x.k===(k||""))||PP_REQ_KINDS[0]).label}
function ppReqFields(r){ppSync();
  r=r||{};const b=r.brief||{};const k=r.kind||"";
  const sect=(kk,html)=>`<div class="fs pp-kind" data-kind="${kk}" ${k===kk?"":"hidden"}>${html}</div>`;
  return `<div class="fs"><label class="f wide"><span>요청 유형</span><select name="kind">${PP_REQ_KINDS.map(x=>`<option value="${x.k}" ${k===x.k?"selected":""}>${esc(x.label)} — ${esc(x.desc)}</option>`).join("")}</select></label></div>
   ${sect("advice",`<label class="f wide"><span>질문 요지</span><textarea name="b_question" maxlength="1000" placeholder="예: 냉동센터 WCS 전환 시 컷오버 리스크와 대비책">${esc(b.question||"")}</textarea></label>
     <label class="f"><span>방식</span><select name="b_mode">${ppOpts(["화상","대면","전화","현장 방문"],b.mode||"")}</select></label>
     <label class="f"><span>소요 시간</span><input type="text" name="b_hours" maxlength="30" value="${esc(b.hours||"")}" placeholder="예: 2시간"></label>
     <div class="f"><div class="checks"><label><input type="checkbox" name="b_nda" value="1" ${b.nda?"checked":""}> 비밀유지(NDA) 필요</label></div></div>`)}
   ${sect("task",`<label class="f wide"><span>과업 범위</span><textarea name="b_scope" maxlength="1000" placeholder="예: 출고·피킹 동선과 물동량 검토, 개선 우선순위 도출">${esc(b.scope||"")}</textarea></label>
     <label class="f wide"><span>산출물</span><input type="text" name="b_outputs" maxlength="300" value="${esc(b.outputs||"")}" placeholder="예: 의견서(PDF), 동선도, 개선 우선순위표"></label>
     <label class="f"><span>현장 방문 횟수</span><input type="number" name="b_visits" min="0" max="99" value="${esc(b.visits??"")}"></label>
     <label class="f"><span>납기</span><input type="date" name="b_due" value="${esc(b.due||"")}"></label>
     <label class="f wide"><span>검수 기준</span><input type="text" name="b_accept" maxlength="300" value="${esc(b.accept||"")}" placeholder="예: 담당 PM 검토 후 보완 1회"></label>`)}
   ${sect("pm",`<label class="f"><span>투입률</span><select name="b_rate">${ppOpts(["주 1일","주 2일","주 3일","주 4일","주 5일(상주)"],b.rate||"")}</select></label>
     <label class="f"><span>현장 참석일</span><input type="text" name="b_onsite" maxlength="100" value="${esc(b.onsite||"")}" placeholder="예: 주간회의·연동시험일"></label>
     <label class="f wide"><span>책임 범위</span><textarea name="b_duty" maxlength="1000" placeholder="예: 연동시험·컷오버 책임, 안정화 4주, 인수인계 문서">${esc(b.duty||"")}</textarea></label>`)}
   <details class="pp-req-more" ${arr(r.works).length||arr(r.plc).length||arr(r.shifts).length||r.urgent?"open":""}><summary class="small"><b>현장 조건</b> (직무·PLC·야간·긴급 — 후보 비교에 반영)</summary>
     <div class="stack" style="gap:8px;margin-top:8px">
      <label class="f"><span>필요 직무</span><select name="works" multiple size="6">${PP_WORKS.map(g=>`<optgroup label="${esc(g.label)}">${g.tags.concat(ppWorkSel(r.works,g.k).filter(t=>!g.tags.includes(t))).map(t=>`<option ${ppCanon(r.works).includes(t)?"selected":""}>${esc(t)}</option>`).join("")}</optgroup>`).join("")}</select><small class="muted">Ctrl(⌘)을 누른 채 여러 개 선택</small></label>
      <div class="fgroup"><span>PLC 제조사</span>${ppChecks("plc",PP_PLC,ppCanon(r.plc))}</div>
      <div class="fgroup"><span>필요 시간대</span>${ppChecks("shifts",["야간","휴일"],r.shifts)}</div>
      <div class="checks"><label><input type="checkbox" name="urgent" value="1" ${r.urgent?"checked":""}> 긴급(당일·익일 출동 필요)</label></div>
     </div></details>
   <div class="pp-chrec" aria-live="polite"></div>`;
}
function ppBindReqFields(form){
  if(typeof ppBindChannelRec==="function")ppBindChannelRec(form);
  const sel=form.elements.kind;if(!sel)return;
  const sync=()=>form.querySelectorAll(".pp-kind").forEach(x=>x.hidden=x.dataset.kind!==sel.value);
  sel.onchange=()=>{sync();if(sel.value&&form.elements.type&&!form.elements.type.value&&TYPES.includes("컨설턴트"))form.elements.type.value=sel.value==="pm"?"PM(프로젝트 관리)":"컨설턴트";
    if(sel.value&&sel.value!=="pm"&&form.elements.unit)form.elements.unit.value="일괄(식)"};sync();
}
function ppReqData(form){
  const o=fd(form);const k=o.kind||"";const b={};
  if(k==="advice")Object.assign(b,{question:o.b_question||"",mode:o.b_mode||"",hours:o.b_hours||"",nda:!!o.b_nda});
  if(k==="task")Object.assign(b,{scope:o.b_scope||"",outputs:o.b_outputs||"",visits:o.b_visits===""||o.b_visits==null?null:Number(o.b_visits),due:o.b_due||"",accept:o.b_accept||""});
  if(k==="pm")Object.assign(b,{rate:o.b_rate||"",onsite:o.b_onsite||"",duty:o.b_duty||""});
  const works=[...form.elements.works.selectedOptions].map(x=>x.value);
  return {kind:k,brief:b,works,plc:arr(o.plc),shifts:arr(o.shifts),urgent:!!o.urgent};
}
function ppBriefText(r){
  const b=r.brief||{};const L=[];
  if(r.kind)L.push(`[${ppReqKindLabel(r.kind)}]`);
  if(r.kind==="advice"){if(b.question)L.push("질문: "+b.question);if(b.mode||b.hours)L.push(`방식: ${[b.mode,b.hours].filter(Boolean).join(", ")}`);if(b.nda)L.push("비밀유지 약정 필요")}
  if(r.kind==="task"){if(b.scope)L.push("범위: "+b.scope);if(b.outputs)L.push("산출물: "+b.outputs);if(b.visits!=null&&b.visits!=="")L.push(`현장 방문: ${b.visits}회`);if(b.due)L.push("납기: "+b.due);if(b.accept)L.push("검수: "+b.accept)}
  if(r.kind==="pm"){if(b.rate)L.push("투입률: "+b.rate);if(b.onsite)L.push("현장 참석: "+b.onsite);if(b.duty)L.push("책임 범위: "+b.duty)}
  if(arr(r.works).length)L.push("필요 직무: "+arr(r.works).join(", "));
  if(arr(r.plc).length)L.push("PLC: "+arr(r.plc).join(", "));
  if(arr(r.shifts).length)L.push("시간대: "+arr(r.shifts).join(", ")+" 포함");
  if(r.urgent)L.push("긴급 출동 필요");
  return L.join("\n");
}
/* 후보 비교에 붙는 추가 확인 사항 (불일치가 아닌 '확인 필요'로만 표시) */
function ppReview(p,r){
  const out=[];
  const w=ppCanon(r.works),pw=ppCanon(p.works);if(w.length){if(!pw.length)out.push("직무 태그 미입력");else if(!w.some(t=>pw.includes(t)))out.push("필요 직무 확인 필요")}
  const pl=ppCanon(r.plc),pp=ppCanon(p.plc);if(pl.length&&!pl.some(t=>pp.includes(t)))out.push("PLC 제조사 확인 필요");
  arr(r.shifts).forEach(s=>{if(!arr(p.shifts).includes(s))out.push(s+" 가능 여부 확인")});
  if(r.urgent&&!["당일","익일"].includes(p.urgent))out.push("긴급 출동 확인 필요");
  const ck=PP_REQ_KIND_CONSULT[r.kind];if(ck&&!arr(p.consultKinds).includes(ck))out.push(ck+" 수행 여부 확인");
  return out;
}

/* ---------- 카테고리 관리 (관리자) ---------- */
const PP_DATA_FIELDS={works:{partners:"works",cands:"works",group:"work"},plc:{partners:"plc",cands:"plc",group:"plc"},equip:{partners:"equip",cands:"equip",group:"equip"},cad:{partners:"cad"},swTech:{partners:"swTech"}};
function ppTaxDoc(){ppSync();return JSON.parse(JSON.stringify({works:PP_TAX.works,plc:PP_TAX.plc,equip:PP_TAX.equip,cad:PP_TAX.cad,swTech:PP_TAX.swTech,synonyms:PP_TAX.synonyms,alias:PP_TAX.alias}))}
async function ppSaveTax(T){T.updatedAt=Date.now();T.by=uid;await db.doc("settings/taxonomy").set(T);S.taxonomy=T;ppSync()}
function ppTagCount(field,tag){
  const df=PP_DATA_FIELDS[field];const ap=new Set(approvedIds());let all=0,appr=0,cand=0;
  for(const [id,p] of Object.entries(S.partners))if(ppCanon(p[df.partners]).includes(tag)){all++;if(ap.has(id))appr++}
  if(df.cands)for(const c of Object.values(S.cands||{}))if(ppCanon(c[df.cands]).includes(tag))cand++;
  return {all,appr,cand};
}
/* from 을 to 로 바꿔 파트너·후보·저장 그룹 데이터를 옮깁니다. 제안이 걸린 투입 요청은 고칠 수 없으므로 별칭으로 연결합니다 */
async function ppRetag(field,from,to){
  /* 분류 문서를 먼저 저장한 뒤 호출: 옛 이름(별칭 포함)을 지금 이름으로 정규화해 저장 */
  const df=PP_DATA_FIELDS[field];let n=0,fail=0;
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  for(const [id,p] of Object.entries(S.partners)){const raw=arr(p[df.partners]),c=ppCanon(raw);if(same(raw,c))continue;try{await db.doc("partners/"+id).update({[df.partners]:c});n++}catch(e){fail++}}
  if(df.cands)for(const [id,x] of Object.entries(S.cands||{})){const raw=arr(x[df.cands]),c=ppCanon(raw);if(same(raw,c))continue;try{await db.doc("cands/"+id).update({[df.cands]:c});n++}catch(e){fail++}}
  if(df.group)for(const [id,g] of Object.entries(S.pgroups||{})){const v=g.f&&g.f[df.group];if(!v)continue;const c=ppCanon([v])[0];if(c===v)continue;try{await db.doc("pgroups/"+id).update({f:Object.assign({},g.f,{[df.group]:c})});n++}catch(e){fail++}}
  return {n,fail};
}
ADMIN_R.taxo=function(m){
  ppSync();
  const T=PP_TAX;
  const cnt=(f,t)=>ppTagCount(f,t);
  const cntCell=c=>`<td class="num">${c.appr}<span class="small muted"> / ${c.all}</span></td><td class="num">${c.cand}</td>`;
  const zero=c=>!c.all&&!c.cand;
  const actions=(f,x,c)=>`<td class="pp-tx-act"><button type="button" class="btn ghost sm" data-tx="hide" data-f="${f}" data-t="${esc(x.t)}">${x.h?"다시 표시":"숨김"}</button><button type="button" class="btn ghost sm" data-tx="merge" data-f="${f}" data-t="${esc(x.t)}">병합·이름 변경</button>${zero(c)?`<button type="button" class="btn ghost sm" data-tx="del" data-f="${f}" data-t="${esc(x.t)}">삭제</button>`:""}</td>`;
  const row=(f,x)=>{const c=cnt(f,x.t);return `<tr class="${x.h?"pp-tx-hidden":""}"><td><b>${esc(x.t)}</b>${x.h?' <span class="tag">숨김</span>':""}${zero(c)?' <span class="tag pp-zero">0건</span>':""}</td>${cntCell(c)}${actions(f,x,c)}</tr>`};
  const thead=`<thead><tr><th>항목</th><th class="num">파트너<br><span class="small muted">승인 / 전체</span></th><th class="num">후보</th><th></th></tr></thead>`;
  const groupPanel=g=>{const items=T.works.filter(w=>w.g===g.k);const vis=items.filter(w=>!w.h).length;
    return `<div class="panel"><h2>${esc(g.label)} <span class="small ${vis>PP_GROUP_MAX?"":"muted"}" ${vis>PP_GROUP_MAX?'style="color:var(--bad)"':""}>표시 ${vis} / 최대 ${PP_GROUP_MAX}</span></h2>
      <div class="tablewrap"><table>${thead}<tbody>${items.map(w=>row("works",w)).join("")}</tbody></table></div>
      <form class="row pp-tx-add" data-f="works" data-g="${g.k}" style="margin-top:8px"><input type="text" name="t" maxlength="40" placeholder="새 세부 직무" style="max-width:240px"><button class="btn sm" type="submit" ${vis>=PP_GROUP_MAX?"disabled":""}>추가</button>${vis>=PP_GROUP_MAX?'<span class="small muted">10개가 찼습니다. 비슷한 항목을 병합하거나 숨긴 뒤 추가하세요.</span>':""}</form></div>`};
  const tagPanel=tf=>{const items=T[tf.k];
    return `<div class="panel"><h2>${esc(tf.label)} <span class="small muted">표시 ${items.filter(x=>!x.h).length}</span></h2>
      <div class="tablewrap"><table>${thead}<tbody>${items.map(x=>row(tf.k,x)).join("")}</tbody></table></div>
      <form class="row pp-tx-add" data-f="${tf.k}" style="margin-top:8px"><input type="text" name="t" maxlength="40" placeholder="새 ${esc(tf.label)}" style="max-width:240px"><button class="btn sm" type="submit">추가</button></form></div>`};
  const aliasN=Object.keys(T.alias||{}).length;
  m.innerHTML=head("카테고리 관리","대분류 5개는 고정입니다. 세부 직무는 대분류마다 10개까지 두고, PLC·설비·설계 도구·개발 언어는 태그로 관리합니다. 파트너는 여기 있는 목록에서만 고릅니다.")+loadNote(["partners","approvals","cands"])+`
  <div class="stack">
   <div class="note info small">운영 원칙: 새 항목을 만들기 전에 비슷한 항목이 있는지 먼저 보세요. 표기만 다른 것은 <b>동의어</b>로, 같은 일인데 이름이 둘이면 <b>병합</b>, 더 쓰지 않을 것은 <b>숨김</b>(이미 고른 파트너 기록은 남음)으로 정리합니다. 0건인 항목만 삭제할 수 있습니다. 병합하면 파트너·후보함·저장 그룹의 기존 값이 새 항목으로 옮겨지고, 제안이 연결돼 고칠 수 없는 투입 요청은 옛 이름을 새 이름으로 자동 인식합니다.</div>
   <h2 class="pp-tx-h">세부 직무</h2>
   <div class="pp-tx-grid">${PP_GROUPS.map(groupPanel).join("")}</div>
   <h2 class="pp-tx-h">태그</h2>
   <div class="pp-tx-grid">${PP_TAG_FIELDS.map(tagPanel).join("")}</div>
   <div class="panel"><h2>동의어 사전 <span class="small muted">(한 줄에 한 묶음, 쉼표로 구분)</span></h2>
    <p class="small muted" style="margin:0 0 8px">검색할 때 한 줄 안의 표기를 모두 같은 말로 봅니다. 예: 컨베이어, 컨베어, 콘베어</p>
    <textarea id="ppSyn" style="min-height:220px">${esc(T.synonyms.map(g=>g.join(", ")).join("\n"))}</textarea>
    <div class="row" style="margin-top:8px"><button class="btn sm" type="button" id="ppSynSave">동의어 저장</button><span class="small muted">병합 이력 ${aliasN}건 (옛 이름 → 지금 이름)</span></div></div>
  </div>`;
  const re=()=>ADMIN_R.taxo(m);
  const find=(f,t)=>T[f].find(x=>x.t===t);
  m.querySelectorAll(".pp-tx-add").forEach(form=>form.onsubmit=async e=>{e.preventDefault();const f=form.dataset.f;const t=form.t.value.trim().replace(/\s+/g," ");
    if(!t)return;const N=ppTaxDoc();
    const dup=N[f].find(x=>ppNorm(x.t)===ppNorm(t));if(dup){toast(`'${dup.t}' 항목이 이미 있습니다${dup.h?" (숨김 상태)":""}.`);return}
    if(N.alias[t]){toast(`'${t}'는 '${N.alias[t]}'로 병합된 이름입니다.`);return}
    if(f==="works"){if(N.works.filter(w=>w.g===form.dataset.g&&!w.h).length>=PP_GROUP_MAX){toast("이 대분류는 10개가 찼습니다.");return}N.works.push({t,g:form.dataset.g})}else N[f].push({t});
    try{await ppSaveTax(N);toast(`'${t}'을 추가했습니다.`);re()}catch(x){toast(errMsg(x))}});
  m.querySelectorAll("[data-tx]").forEach(b=>b.onclick=async()=>{const f=b.dataset.f,t=b.dataset.t,act=b.dataset.tx;const N=ppTaxDoc();const it=N[f].find(x=>x.t===t);if(!it)return;
    if(act==="hide"){if(it.h&&f==="works"&&N.works.filter(w=>w.g===it.g&&!w.h).length>=PP_GROUP_MAX){toast("이 대분류는 10개가 찼습니다. 다른 항목을 숨긴 뒤 다시 표시하세요.");return}
      if(it.h)delete it.h;else it.h=true;try{await ppSaveTax(N);re()}catch(x){toast(errMsg(x))}return}
    if(act==="del"){const c=cnt(f,t);if(!zero(c)){toast("사용 중인 항목은 삭제할 수 없습니다. 숨기거나 병합하세요.");return}
      b.outerHTML=`<button type="button" class="btn bad sm" id="ppDelYes">'${esc(t)}' 삭제</button>`;$("#ppDelYes").onclick=async()=>{N[f]=N[f].filter(x=>x.t!==t);try{await ppSaveTax(N);toast("삭제했습니다.");re()}catch(x){toast(errMsg(x))}};return}
    if(act==="merge"){const cell=b.parentElement;const others=N[f].filter(x=>x.t!==t&&(f!=="works"||x.g===it.g));
      cell.innerHTML=`<div class="row pp-merge"><select id="ppMgTo" aria-label="병합 대상"><option value="">다른 항목으로 병합…</option>${others.map(x=>`<option>${esc(x.t)}</option>`).join("")}</select><span class="small muted">또는</span><input type="text" id="ppMgNew" maxlength="40" placeholder="새 이름으로 변경" style="max-width:170px"><button type="button" class="btn sm" id="ppMgGo">적용</button><button type="button" class="btn ghost sm" id="ppMgNo">취소</button></div>`;
      $("#ppMgNo").onclick=re;
      $("#ppMgGo").onclick=async()=>{const to=$("#ppMgTo").value||$("#ppMgNew").value.trim().replace(/\s+/g," ");if(!to||to===t){toast("병합할 항목이나 새 이름을 정해 주세요.");return}
        const go=$("#ppMgGo");go.disabled=true;go.textContent="옮기는 중…";
        const N2=ppTaxDoc();const exist=N2[f].find(x=>ppNorm(x.t)===ppNorm(to));const target=exist?exist.t:to;
        if(exist){N2[f]=N2[f].filter(x=>x.t!==t)}else{const x=N2[f].find(y=>y.t===t);x.t=target}
        N2.alias[t]=target;Object.keys(N2.alias).forEach(k=>{if(N2.alias[k]===t)N2.alias[k]=target});delete N2.alias[target];
        try{await ppSaveTax(N2);const r=await ppRetag(f,t,target);toast(`'${t}' → '${target}': 기록 ${r.n}건을 옮겼습니다${r.fail?`, ${r.fail}건 실패`:""}.`);re()}catch(x){toast(errMsg(x));go.disabled=false;go.textContent="적용"}};
    }});
  $("#ppSynSave").onclick=async()=>{const lines=$("#ppSyn").value.split(/\n+/).map(l=>[...new Set(l.split(/[,，]/).map(x=>x.trim()).filter(Boolean))]).filter(g=>g.length>1);
    const N=ppTaxDoc();N.synonyms=lines;try{await ppSaveTax(N);toast(`동의어 ${lines.length}묶음을 저장했습니다.`);re()}catch(x){toast(errMsg(x))}};
};
