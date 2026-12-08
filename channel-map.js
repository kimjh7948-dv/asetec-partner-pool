/* 직무별 채널 지도 · 공고 채널 추천 · 자체 확보 필요 직무
   - 수치는 개인 프로필을 모으지 않은 집계만 사용합니다.
     위시켓: 파트너 검색 비로그인 필터 결과(키워드 일치 인원, 2026-12-08 확인)
     후보조사: 2026-12-07 부울경 후보조사 30건의 출처 분포(실픽 21·프리모아 8·건설워커 1)
     수치가 없는 플랫폼은 '정성'으로 표시합니다(공고형이라 인원 검색 수치를 확인하지 않음).
   - 이 파일은 pool-plus.js 다음, staffing.js 앞에 읽습니다. */
const PP_MARKET_ASOF="2026-12-08";
const PP_MARKET_NOTE="위시켓 수치는 키워드가 프로필에 들어간 인원이라 실제 수행 가능 인원보다 많을 수 있습니다(예: '자동화' 부울경 187명은 RPA·업무 자동화가 섞임, '랙'은 인터랙티브·트래킹 등 노이즈). 위시켓 전체 등록 파트너는 부울경 2,360명 / 전국 161,520명이고 개발·디자인·기획 중심입니다.";
/* lv: ok=플랫폼 풀 충분, wide=부울경은 좁아 전국 확장, post=공고형(수치 미확인), own=플랫폼에 거의 없음 → 자체 확보 */
const PP_LV={ok:{t:"플랫폼 충분",c:"good"},wide:{t:"전국 확장",c:"warn"},post:{t:"공고형",c:"info"},own:{t:"자체 확보 필요",c:"bad"}};
const PP_MARKET=[
  {k:"wms",label:"WMS·WCS S/W 개발",lv:"ok",tags:["WMS 개발","WCS 개발"],types:["WMS·WCS 개발자","SW·시스템 엔지니어"],kw:["wms","wcs"],
   ch:[{p:"위시켓",bul:"WMS 25 · WCS 0",nat:"WMS 411 · WCS 30"},{p:"프리모아",q:"후보조사 8건"},{p:"실픽",q:"후보조사 1건"}],
   tip:"위시켓·프리모아에 같은 과업을 동시에 올려 견적 비교. WCS는 부울경 0명이라 원격·출장 조건으로 전국 공고"},
  {k:"plcup",label:"PLC 상위제어·설비 연동 (HMI·SCADA·MES)",lv:"ok",tags:["설비 연동(PLC 통신)","HMI/SCADA"],types:[],kw:["hmi","scada","mes","plc 통신","상위"],
   ch:[{p:"위시켓",bul:"PLC 35",nat:"PLC 474"},{p:"실픽",q:"PLC 후보 11건 중 연동 가능자"},{p:"FA-PRO",q:"정성(PLC 분야)"}],
   tip:"연동 S/W 범위가 정해지면 위시켓, 현장 시운전까지 함께면 실픽·FA-PRO"},
  {k:"plc",label:"PLC 현장 프로그래밍·시운전",lv:"ok",tags:["PLC 프로그래밍","PLC 시운전·장애대응","서보·인버터","센서·I/O 점검"],types:["PLC·제어 엔지니어"],kw:["plc","시운전","제어"],
   ch:[{p:"실픽",q:"후보조사 11건(최다)"},{p:"FA-PRO",q:"정성(PLC·전기 분야)"},{p:"위시켓",bul:"PLC 35",nat:"PLC 474",sub:"주로 S/W 측"},{p:"건설워커",q:"후보조사 1건"}],
   tip:"실픽·FA-PRO에 일감(기간·지역·PLC 제조사)으로 공고"},
  {k:"assy",label:"기구조립·제관·정비",lv:"post",tags:["기구조립·제관·용접","기계 정비·보수"],types:[],kw:["조립","제관","용접","정비"],
   ch:[{p:"실픽",q:"후보조사 4건"},{p:"FA-PRO",q:"정성(조립 분야)"},{p:"기술온",q:"정성(철골·금속, 기계정비)"}],
   tip:"실픽 후보가 있지만 물류 설비 경험은 확인 필요"},
  {k:"mdesign",label:"기계(기구) 설계·레이아웃",lv:"wide",tags:["기계 설계(설비·구조)","물류 레이아웃 설계","랙·구조 계산","3D 모델링·시뮬레이션","도면 작성(CAD)"],types:["기계·설계 엔지니어"],kw:["기구설계","기계설계","설계","레이아웃","도면"],
   ch:[{p:"위시켓",bul:"기구설계 6",nat:"기구설계 222"},{p:"실픽",q:"설계 후보 5건(기계·전기 합산)"},{p:"FA-PRO",q:"정성(설계 분야)"}],
   tip:"부울경은 소수라 원격 설계 과업으로 전국 공고, 현장 실측만 지역 인력"},
  {k:"edesign",label:"전기·제어 설계",lv:"own",tags:["전기·제어 설계"],types:[],kw:["전기설계","전장설계","제어설계","eplan"],
   ch:[{p:"위시켓",bul:"전기설계 0",nat:"전기설계 3"},{p:"실픽",q:"설계 후보 5건(기계·전기 합산)"},{p:"FA-PRO",q:"정성(설계·전기)"}],
   tip:"플랫폼에 사실상 없음. 기존 협력 전장업체·퇴직 인력 영입과 추천인 보상 집중"},
  {k:"elec",label:"전기 배선·판넬 시공",lv:"post",tags:["전기 배선·판넬"],types:["전기팀"],kw:["배선","판넬","전기"],
   ch:[{p:"기술온",q:"정성(전기·자동화)"},{p:"FA-PRO",q:"정성(전기 분야)"},{p:"건설워커",q:"정성(현장 공고)"}],
   tip:"지역·기간·일당을 넣어 기술온·건설워커 공고"},
  {k:"rack",label:"랙 설치·이전",lv:"own",tags:["랙 설치·이전"],types:[],kw:["랙","파렛트랙","하이랙"],
   ch:[{p:"위시켓",bul:"38*",nat:"1,456*",sub:"*인터랙티브·트래킹 노이즈, 실질 0"},{p:"후보조사",q:"0건"},{p:"건설워커·기술온",q:"정성(공고형)"}],
   tip:"플랫폼으로는 확보 어려움. 지역 랙 시공업체 영입(후보함 업체)과 추천인 보상 집중"},
  {k:"conv",label:"컨베이어·소터 설치",lv:"own",tags:["컨베이어 설치·이설","소터 설치"],types:[],kw:["컨베이어","소터","콘베어"],
   ch:[{p:"위시켓",bul:"컨베이어 2",nat:"컨베이어 15"},{p:"후보조사",q:"0건"},{p:"기술온",q:"정성(산업설비)"}],
   tip:"지역 컨베이어 제작·설치업체를 우리 풀로 영입. 반장 포함 팀 단위로 확보"},
  {k:"asrs",label:"자동창고·셔틀·AGV 설치",lv:"own",tags:["자동창고(AS/RS) 설치","셔틀·리프트·AGV 설치"],types:[],kw:["자동창고","as/rs","셔틀","agv","스태커"],
   ch:[{p:"위시켓",bul:"자동창고 5",nat:"자동창고 14"},{p:"후보조사",q:"0건"}],
   tip:"과거 프로젝트 투입 인력·설비사 퇴직자를 추천으로 영입"},
  {k:"crew",label:"설치 반장·보조, 중량물 반입",lv:"post",tags:["설치 반장","설치 보조","중량물 반입·양중"],types:["시공팀(설치)","시공인력(개인)"],kw:["반장","보조","도비","양중","시공"],
   ch:[{p:"건설워커",q:"정성(현장 공고)"},{p:"기술온",q:"정성(건설기계·양중)"},{p:"위시켓",q:"해당 없음"}],
   tip:"현장 지역·기간·일당·자격으로 건설워커·기술온 공고"},
  {k:"consult",label:"물류 운영·자동화 컨설팅, PM",lv:"post",tags:["물류 운영 컨설팅","자동화 타당성 검토","PM·공정관리","안전관리"],types:["컨설턴트","PM(프로젝트 관리)","안전관리자"],kw:["컨설","pm","타당성","운영"],
   ch:[{p:"탤런트뱅크",q:"정성(매니저 추천)"},{p:"위시켓",bul:"물류 70",nat:"물류 1,393",sub:"대부분 물류 S/W"}],
   tip:"1회 자문·기간제 PM은 탤런트뱅크 의뢰가 빠름"}
];
const PP_MARKET_BY_TAG={};PP_MARKET.forEach(r=>r.tags.forEach(t=>PP_MARKET_BY_TAG[t]=r));

function pmChText(c,bulFirst){
  if(c.q)return esc(c.q);
  const a=bulFirst?[`부울경 ${c.bul}`,`전국 ${c.nat}`]:[`전국 ${c.nat}`,`부울경 ${c.bul}`];
  return esc(a.join(" / ")+"명")+(c.sub?` <span class="muted">(${esc(c.sub)})</span>`:"");
}
function pmLv(lv){const x=PP_LV[lv];return `<span class="pp-lv pp-lv-${x.c}">${esc(x.t)}</span>`}
/* 우리 풀·후보함에서 이 직무 인원 */
function pmOwnCount(row){
  ppSync();const T=new Set(row.tags);
  const ap=approvedIds().filter(id=>{const p=S.partners[id];return ppCanon(p.works).some(t=>T.has(t))||(!arr(p.works).length&&arr(p.types).some(t=>row.types.includes(t)))});
  const bul=ap.filter(id=>ppAreas(S.partners[id]).includes(PP_PILOT_AREA)).length;
  const cands=Object.values(S.cands||{}).filter(c=>!["제외","가입 완료"].includes(c.status)&&ppCanon(c.works).some(t=>T.has(t)));
  return {ap:ap.length,bul,cand:cands.length};
}

/* 1) 후보함 '가입한 플랫폼' 카드 안의 직무별 채널 지도 */
function ppChannelMapHTML(){
  const rows=PP_MARKET.map(r=>{const o=pmOwnCount(r);
    return `<tr class="${r.lv==="own"?"pp-own-row":""}"><th>${esc(r.label)}<div>${pmLv(r.lv)}</div></th>
      <td><ol class="pp-chlist">${r.ch.map(c=>`<li><b>${esc(c.p)}</b> ${pmChText(c,true)}</li>`).join("")}</ol></td>
      <td class="num">${o.ap}<span class="small muted"> (부울경 ${o.bul})</span></td><td class="num">${o.cand}</td>
      <td class="small">${esc(r.tip)}</td></tr>`}).join("");
  return `<details class="pp-chmap" open><summary><b>직무별 채널 지도</b> <span class="small muted">— 어느 플랫폼에 사람이 있는지 (${PP_MARKET_ASOF} 집계, 개인 정보 없음)</span></summary>
   <div class="tablewrap" style="margin-top:8px"><table class="pp-chtbl"><thead><tr><th>직무</th><th>플랫폼 (위 순서대로 먼저 공고)</th><th class="num">우리 풀</th><th class="num">후보함</th><th>활용법</th></tr></thead><tbody>${rows}</tbody></table></div>
   <p class="small muted" style="margin:6px 0 0">위시켓 = 파트너 검색 키워드 일치 인원(부울경/전국). 후보조사 = 12/7 부울경 후보조사 30건의 출처. '정성' = 공고형 플랫폼이라 인원 수를 확인하지 않음. ${esc(PP_MARKET_NOTE)}</p></details>`;
}

/* 2) 인력 요청: 직무·지역으로 공고 채널 추천 */
function ppMarketRowsFor(req){
  ppSync();const works=ppCanon(arr(req.works));
  let rows=[...new Set(works.map(t=>PP_MARKET_BY_TAG[t]).filter(Boolean))];
  if(!rows.length&&req.type)rows=PP_MARKET.filter(r=>r.types.includes(req.type));
  if(!rows.length&&req.role){const q=String(req.role).toLowerCase().replace(/\s+/g,"");rows=PP_MARKET.filter(r=>r.kw.some(k=>q.includes(k.replace(/\s+/g,""))))}
  return rows.slice(0,3);
}
function ppChannelRecHTML(req,compact){
  const rows=ppMarketRowsFor(req||{});
  if(!rows.length)return compact?"":`<p class="small muted">필요 직무(현장 조건)나 분야를 고르면 어느 채널에 먼저 공고할지 추천합니다.</p>`;
  const bulFirst=!req.region||req.region==="경상";
  const one=r=>{const o=pmOwnCount(r);
    const own=o.ap?`우리 풀 ${o.ap}명${o.bul?`(부울경 ${o.bul})`:""}부터 확인`:"우리 풀 해당자 없음";
    if(r.lv==="own")return `<li><b>${esc(r.label)}</b> ${pmLv(r.lv)} — 플랫폼에 거의 없습니다. ${esc(own)}, 후보함 ${o.cand}건 연락, 지역 시공업체·추천인으로 확보하세요.${r.ch[0]&&!r.ch[0].q?` <span class="small muted">(위시켓 ${esc(bulFirst?"부울경 "+r.ch[0].bul:"전국 "+r.ch[0].nat)}명)</span>`:""}</li>`;
    const c=r.ch[0],c2=r.ch[1];
    return `<li><b>${esc(r.label)}</b> ${pmLv(r.lv)} — ${esc(own)} → <b>${esc(c.p)}</b>에 공고 추천 (${pmChText(c,bulFirst)})${c2?`, 함께 <b>${esc(c2.p)}</b> (${pmChText(c2,bulFirst)})`:""}${compact?"":`<div class="small muted">${esc(r.tip)}</div>`}</li>`};
  return `<div class="pp-chrec-box"><b class="small">공고 채널 추천</b>${req.region&&req.region!=="경상"?` <span class="small muted">(${esc(req.region)} 지역: 전국 수치 우선 표시)</span>`:""}<ul>${rows.map(one).join("")}</ul>
   ${compact?"":`<p class="small muted" style="margin:4px 0 0">플랫폼 공고·계약은 그 플랫폼 안에서만 진행합니다. 수치는 ${PP_MARKET_ASOF} 집계입니다.</p>`}</div>`;
}
function ppBindChannelRec(form){
  const box=form.querySelector(".pp-chrec");if(!box)return;
  const read=()=>{const e=form.elements;return {role:e.role&&e.role.value,type:e.type&&e.type.value,region:e.region&&e.region.value,works:e.works?[...e.works.selectedOptions].map(x=>x.value):[]}};
  const draw=()=>{box.innerHTML=ppChannelRecHTML(read(),false)};
  ["role","type","region","works"].forEach(n=>{const el=form.elements[n];if(el){el.addEventListener("change",draw);if(n==="role")el.addEventListener("input",draw)}});
  draw();
}

/* 3) 자체 확보 필요 직무 (관리자 홈) */
function ppScarcePanelHTML(){
  const rows=PP_MARKET.filter(r=>r.lv==="own");
  return `<div class="panel pp-scarce"><h2>자체 확보 필요 직무 <span class="small muted">(플랫폼에 사람이 거의 없어 우리 풀로 직접 확보할 직무)</span></h2>
   <div class="tablewrap"><table><thead><tr><th>직무</th><th>플랫폼 상황</th><th class="num">우리 풀 (부울경)</th><th class="num">후보함</th><th>확보 방법</th><th></th></tr></thead><tbody>
   ${rows.map(r=>{const o=pmOwnCount(r);return `<tr><td><b>${esc(r.label)}</b></td><td class="small">${r.ch.map(c=>`${esc(c.p)} ${pmChText(c,true)}`).join("<br>")}</td>
     <td class="num ${o.bul?"":"pp-zero"}">${o.ap} (${o.bul})</td><td class="num">${o.cand}</td><td class="small">${esc(r.tip)}</td>
     <td><button type="button" class="btn ghost sm" data-scarce-q="${esc(r.kw[0])}">후보함</button></td></tr>`}).join("")}</tbody></table></div>
   <p class="small muted" style="margin:6px 0 0">지역 시공업체 영입과 추천인 보상은 이 직무에 먼저 씁니다. <button type="button" class="btn ghost sm" data-scarce-refs>추천인 설정</button></p></div>`;
}
function ppBindScarce(m){
  m.querySelectorAll("[data-scarce-q]").forEach(b=>b.onclick=()=>{Object.assign(pcf,{q:b.dataset.scarceQ,kind:"",area:"",group:"",status:"",channel:""});goView("cands")});
  const r=m.querySelector("[data-scarce-refs]");if(r)r.onclick=()=>goView("refs");
}
(function(){
  const dash=ADMIN_R.dash;
  ADMIN_R.dash=function(m){dash(m);
    const anchor=m.querySelector(".kpis");if(!anchor)return;
    const w=document.createElement("div");w.innerHTML=ppScarcePanelHTML();const el=w.firstElementChild;
    anchor.after(el);ppBindScarce(el);
  };
})();
