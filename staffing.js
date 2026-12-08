"use strict";

(() => {
  const FIT = {
    match: {label:"등록 조건 일치", style:"ap-승인", order:0},
    review: {label:"확인 필요", style:"ap-보류", order:1},
    mismatch: {label:"조건 불일치", style:"ap-반려", order:2}
  };
  const period = request => request.start+" ~ "+request.end;
  const normalize = text => String(text||"").normalize("NFKC").toLowerCase().replace(/\s+/g,"");

  function options(values, selected, placeholder=""){
    return (placeholder?'<option value="">'+esc(placeholder)+'</option>':"")+values.map(value=>
      '<option '+(value===selected?"selected":"")+'>'+esc(value)+'</option>').join("");
  }

  function formHTML(project,request){
    const r = request||{region:project.region,start:project.start,end:project.end,heads:1,unit:UNITS[0]};
    return `<form class="stack staffing-form">
      <h3>${request?"투입 요청 수정":"새 투입 요청"}</h3>
      <div class="fs">
        <label class="f"><span>역할명</span><input name="role" type="text" required maxlength="80" value="${esc(r.role)}" placeholder="예: PLC 시운전"></label>
        <label class="f"><span>필요 분야</span><select name="type" required>${options(TYPES,r.type,"분야 선택")}</select></label>
        <label class="f"><span>투입 지역</span><select name="region" required>${options(REGIONS,r.region,"지역 선택")}</select></label>
        <label class="f"><span>필요 인원</span><input name="heads" type="number" required min="1" max="999" value="${esc(r.heads)}"></label>
        <label class="f"><span>시작일</span><input name="start" type="date" required value="${esc(r.start)}"></label>
        <label class="f"><span>종료일</span><input name="end" type="date" required value="${esc(r.end)}"></label>
        <label class="f wide"><span>필수 기술 <small>쉼표로 구분</small></span><input name="skills" type="text" maxlength="160" value="${esc(arr(r.skills).join(", "))}" placeholder="예: Mitsubishi, 컨베이어 시운전"></label>
        <label class="f"><span>예산 상한 <small>선택 · 원</small></span><input name="budget" type="number" min="1" max="9999999999" step="1" value="${esc(r.budget)}"></label>
        <label class="f"><span>단가 기준</span><select name="unit">${options(UNITS,r.unit)}</select></label>
      </div>
      ${typeof ppReqFields==="function"?ppReqFields(r):""}
      <p class="small staffing-error" role="alert" hidden></p>
      <div class="row staffing-actions"><button type="button" class="btn ghost" data-cancel>취소</button><button class="btn" type="submit">요청 저장</button></div>
    </form>`;
  }

  function evaluateCandidate(id,p,request,contracts,restricted,today,now){
    const mismatch = [];
    const review = [];
    const start = calendarDay(request.start);
    const end = calendarDay(request.end);
    const from = calendarDay(p.availableFrom);
    const status = effStatus(p,today);
    const lastConfirm = Number(p.statusAt)||0;
    const headcount = Number(p.teamSize)||1;
    const regions = arr(p.regions);
    const typeFits = arr(p.types).includes(request.type);
    const searchFields = [p.skills,...arr(p.careers).map(c=>c?.tech)].map(normalize);
    const skills = arr(request.skills).map(skill=>({skill,found:searchFields.some(field=>field.includes(normalize(skill)))}));
    const overlapping = contracts.filter(c=>{
      const contractStart = calendarDay(c.start);
      const contractEnd = calendarDay(c.end);
      return (contractStart===null||contractStart<=end)&&(contractEnd===null||contractEnd>=start);
    });
    const regionalRate = Number(p.regionRates?.[request.region]);
    const generalRate = Number(p.desiredRate)>0?Number(p.desiredRate):null;
    const useRegionalRate = regionalRate>0&&(request.unit==="원/일"||!generalRate||p.rateUnit!==request.unit);
    const rate = useRegionalRate?regionalRate:generalRate;
    const unit = useRegionalRate?"원/일":(p.rateUnit||"");

    if(restricted) mismatch.push("거래제한");
    if(!typeFits) mismatch.push("필요 분야 불일치");
    if(regions.length&&!regions.includes(request.region)) mismatch.push("가능 지역 외");
    if(from!==null&&from>start) mismatch.push("가용 시작일이 요청 시작일 이후");
    if(request.budget&&rate&&unit===request.unit&&rate>request.budget) mismatch.push("예산 상한 초과");

    if(!regions.length) review.push("가능 지역 미입력");
    if(lastConfirm<=0||Math.floor((now-lastConfirm)/864e5)>STALE_DAYS) review.push("투입 상태 재확인");
    if(status==="busy") review.push("현재 수행 중");
    if(status!=="free"&&status!=="busy"&&(from===null||from<=today)) review.push("가용 일정 미확정");
    if(overlapping.some(c=>!c.staffingState)) review.push("기존 계약 일정 겹침");
    if(overlapping.some(c=>c.staffingState)) review.push("다른 투입 가예약·확정 일정 겹침");
    if(skills.some(s=>!s.found)) review.push("필수 기술 확인 필요");
    if(headcount<request.heads) review.push("부분 충원 후보");
    if(request.budget&&!rate) review.push("희망 단가 미입력");
    if(request.budget&&rate&&unit!==request.unit) review.push("단가 기준 비교 필요");
    if(end<today) review.push("요청 일정 경과");
    if(typeof ppReview==="function") review.push(...ppReview(p,request));

    return {id,p,typeFits,status,lastConfirm,headcount,regions,skills,rate,unit,mismatch,review,restricted,
      fit:mismatch.length?"mismatch":review.length?"review":"match"};
  }

  function candidateRow(c,offer,canSend){
    const p = c.p;
    const fit = FIT[c.fit];
    const online = !p.offline&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(c.id);
    const canStart = canSend&&!c.restricted&&online&&(!offer||offer.staffingState==="declined");
    return `<tr role="row" data-candidate="${esc(c.id)}" data-fit="${c.fit}">
      <th scope="row" role="rowheader"><b>${esc(p.name||"이름 미입력")}</b>${p.company?'<div class="small muted">'+esc(p.company)+'</div>':""}${typeof ppBadges==="function"?ppBadges(p):""}${p.offline?'<div class="small muted">직접 등록</div>':""}</th>
      <td role="cell" class="staffing-fit"><span class="pill ${fit.style}">${fit.label}</span>
        ${c.mismatch.concat(c.review).map(reason=>'<div class="small staffing-reason">'+esc(reason)+'</div>').join("")}</td>
      <td role="cell" data-label="투입 상태">${stPill(c.status)}${calendarDay(p.availableFrom)!==null?'<div class="small muted">등록 가용일 '+esc(p.availableFrom)+'</div>':""}
        <div class="small muted">${c.lastConfirm?"갱신 "+esc(fmtDate(c.lastConfirm)):"갱신 기록 없음"}</div></td>
      <td role="cell" data-label="필수 기술">${c.skills.length?c.skills.map(s=>'<div class="small '+(s.found?"":"staffing-missing")+'">'+esc(s.skill)+' · '+(s.found?"등록":"미확인")+'</div>').join(""):'<span class="small muted">요청 조건 없음</span>'}</td>
      <td role="cell" data-label="가능 지역·인원">${esc(c.regions.join(", ")||"지역 미입력")}<div class="small muted">등록 ${esc(c.headcount)}명</div></td>
      <td role="cell" data-label="희망 단가">${c.rate?esc(won(c.rate))+'<div class="small muted">'+esc(c.unit||"단위 미입력")+'</div>':'<span class="muted">미입력</span>'}</td>
      <td role="cell" data-label="제안">${canStart?`<button type="button" class="btn ghost sm" data-send="${esc(c.id)}">${offer?"다시 제안":"제안 보내기"}</button>`:offer?`<button type="button" class="btn ghost sm" data-staffing-offer="${esc(offer.id)}">${STAFFING_STATES[staffingState(offer)]?.[0]||"제안 보기"}</button>`:`<span class="small muted">${online?"–":"온라인 계정 없음"}</span>`}</td>
    </tr>`;
  }

  function candidateTable(request,filter,offers,canSend){
    const feeds = ["partners","approvals","contracts","evcos_raw"];
    if(feeds.some(key=>S.loaded[key]!==true)){
      return loadNote(feeds)||'<p class="small muted" role="status">파트너·계약·평가 정보를 불러오는 중입니다.</p>';
    }
    const byPartner = new Map();
    for(const contract of Object.values(S.contracts)){
      if(!["체결","변경"].includes(contract.status)) continue;
      const list = byPartner.get(contract.partnerId)||[];
      list.push(contract);
      byPartner.set(contract.partnerId,list);
    }
    const selectedIDs=new Set(offers.map(offer=>offer.id));
    for(const [id,offer] of Object.entries(S.staffingOffers)){
      if(selectedIDs.has(id)||!["held","confirmed"].includes(staffingState(offer)))continue;
      const list=byPartner.get(offer.partnerId)||[];
      list.push(offer);
      byPartner.set(offer.partnerId,list);
    }
    const restricted = new Set(Object.values(S.evcos_raw).filter(c=>c.status==="거래제한").map(c=>c.partnerId));
    const now = Date.now();
    const today = seoulToday(now);
    const scored = approvedIds()
      .map(id=>evaluateCandidate(id,S.partners[id],request,byPartner.get(id)||[],restricted.has(id),today,now))
      .sort((a,b)=>FIT[a.fit].order-FIT[b.fit].order||Number(b.typeFits)-Number(a.typeFits)||a.mismatch.length-b.mismatch.length||a.review.length-b.review.length||b.lastConfirm-a.lastConfirm||String(a.p.name).localeCompare(String(b.p.name),"ko"));
    const rows = filter?scored.filter(row=>row.fit===filter):scored;
    const latestByPartner = new Map(offers.slice().reverse().map(offer=>[offer.partnerId,offer]));
    const count = scored.filter(row=>row.fit==="match").length;
    const summary = `<p class="small muted staffing-result">등록 조건 일치 ${count}건 / 승인 후보 ${scored.length}건${filter?" · 표시 "+rows.length+"건":""}</p>`;
    if(!rows.length){
      return summary+'<div class="empty"><b>'+(scored.length?"이 조건에 해당하는 후보가 없습니다":"아직 승인된 후보가 없습니다")+'</b></div>';
    }
    return summary+`
      <div class="tablewrap staffing-table" role="region" tabindex="0" aria-label="투입 후보 비교 표">
        <table role="table"><thead><tr>
          <th scope="col">파트너</th><th scope="col">비교 결과</th><th scope="col">투입 상태</th>
          <th scope="col">필수 기술</th><th scope="col">가능 지역·인원</th><th scope="col">희망 단가</th><th scope="col">제안</th>
        </tr></thead><tbody role="rowgroup">${rows.map(row=>candidateRow(row,latestByPartner.get(row.id),canSend)).join("")}</tbody></table>
      </div>`;
  }

  window.mountProjectStaffing = function(host,projectId,project,preferredRequest){
    host.innerHTML = `<div class="staffing-heading">
      <h2 id="staffingTitle">역할별 투입 요청</h2>
      ${isAdmin?'<button type="button" class="btn staffing-new">투입 요청 추가</button>':""}
    </div>
    <div class="staffing-editor" hidden></div>
    <div class="staffing-content">
      <div class="staffing-requests"><p class="small muted" role="status">투입 요청을 불러오는 중입니다.</p></div>
      <section class="staffing-comparison" aria-label="후보 비교" hidden>
        <div class="staffing-comparison-title">
          <div><h3>후보 비교</h3><p class="small muted staffing-conditions"></p><div class="staffing-chrec"></div></div>
          <label class="f staffing-filter" for="staffingFit"><span>비교 결과</span><select id="staffingFit" aria-label="비교 결과">${options(Object.values(FIT).map(f=>f.label),"","전체")}</select></label>
        </div>
        <div class="staffing-offer-list"></div>
        <div class="staffing-results"></div>
      </section>
    </div>`;
    const collection = db.collection("projects/"+projectId+"/requests");
    const content = host.querySelector(".staffing-content");
    const editor = host.querySelector(".staffing-editor");
    const list = host.querySelector(".staffing-requests");
    const comparison = host.querySelector(".staffing-comparison");
    const conditionSummary = host.querySelector(".staffing-conditions");
    const resultBox = host.querySelector(".staffing-results");
    const offerList = host.querySelector(".staffing-offer-list");
    const filter = host.querySelector(".staffing-filter select");
    const add = host.querySelector(".staffing-new");
    let requests = new Map();
    let selected = preferredRequest;
    let loaded = false;
    let readFailed = false;
    let lastResults = "";
    let lastList = "";
    let lastOffers = "";

    function selectedOffers(){
      return Object.entries(S.staffingOffers)
        .filter(([,offer])=>offer.projectId===projectId&&offer.requestId===selected)
        .map(([id,offer])=>({...offer,id}))
        .sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
    }

    function renderOffers(offers){
      if(!offers.length)return loadNote(["staffingOffers"]);
      const sum = state=>offers.filter(o=>staffingState(o)===state).reduce((n,o)=>n+o.heads,0);
      return `<div class="staffing-offer-summary"><strong>제안 ${offers.length}건</strong><span>가예약 ${sum("held")}명 · 투입 확정 ${sum("confirmed")}명</span></div>
        <div class="staffing-offer-buttons">${offers.map(o=>`<button type="button" class="btn ghost sm" data-staffing-offer="${esc(o.id)}">${esc(o.partnerName||"파트너")} ${staffingStatePill(o)}</button>`).join("")}</div>`;
    }

    function drawCandidates(){
      const request = readFailed?null:requests.get(selected);
      comparison.hidden = !request;
      if(!request) return;
      const offers = selectedOffers();
      const offerHTML = renderOffers(offers);
      if(lastOffers!==offerHTML)offerList.innerHTML=lastOffers=offerHTML;
      const key = Object.keys(FIT).find(key=>FIT[key].label===filter.value)||"";
      conditionSummary.textContent = [request.kind&&typeof ppReqKindLabel==="function"?ppReqKindLabel(request.kind):"",request.type,request.region,period(request),request.heads+"명",
        request.budget?won(request.budget)+" "+request.unit+" 이하":"",
        arr(request.works).join(", "),arr(request.plc).join(", "),arr(request.shifts).length?arr(request.shifts).join("·")+" 포함":"",request.urgent?"긴급":""].filter(Boolean).join(" · ");
      const chrec = host.querySelector(".staffing-chrec");
      if(chrec&&typeof ppChannelRecHTML==="function"){const h=ppChannelRecHTML(request,true);if(chrec.innerHTML!==h)chrec.innerHTML=h}
      const projectStatus = (S.projects[projectId]||project).status;
      const canSend = isAdmin&&S.loaded.staffingOffers===true&&!["완료","취소"].includes(projectStatus)&&calendarDay(request.end)>=seoulToday();
      const html = candidateTable(request,key,offers,canSend);
      if(lastResults===html) return;
      lastResults = html;
      resultBox.innerHTML = html;
    }
    host.refreshCandidates = drawRequests;
    filter.onchange = drawCandidates;
    comparison.onclick=event=>{
      const link=event.target.closest("button[data-send],button[data-staffing-offer]");
      if(!link)return;
      const requestID=selected;
      if(link.dataset.staffingOffer){
        const offer=S.staffingOffers[link.dataset.staffingOffer];
        if(offer)openOffer(offer.partnerId,link.dataset.staffingOffer,()=>openProject(projectId,requestID));
      }else if(S.partners[link.dataset.send]&&requests.has(requestID)){
        editor.hidden=false;
        content.hidden=true;
        add.hidden=true;
        staffingSendForm(editor,projectId,requestID,requests.get(requestID),link.dataset.send,()=>{
          closeForm();
          if(link.isConnected)link.focus();
        },()=>{closeForm();drawRequests();});
      }
    };

    function drawRequests(){
      let html = lastList;
      if(readFailed){
        html = '<p class="note bad" role="status">투입 요청을 불러오지 못했습니다. 프로젝트를 다시 열어 주세요.</p>';
      }else if(loaded&&!requests.size){
        html = '<div class="empty"><b>등록된 투입 요청이 없습니다</b>역할과 기간, 필요 인원을 입력하면 승인 파트너를 비교할 수 있습니다.</div>';
      }else if(requests.size){
        html = '<div role="group" aria-label="투입 요청 목록">'+Array.from(requests,([id,r])=>
          `<button type="button" class="staffing-request" data-request="${esc(id)}" aria-pressed="${id===selected}"><b>${esc(r.role)}</b>${r.kind&&typeof ppReqKindLabel==="function"?'<span class="pp-kindtag">'+esc(ppReqKindLabel(r.kind))+'</span>':""}<span>${esc(r.region)} · ${esc(r.heads)}명</span><span>${esc(period(r))}</span></button>`
        ).join("")+'</div>'+(isAdmin?(selectedOffers().length?'<p class="small muted">제안이 연결된 요청입니다. 조건을 변경하려면 새 요청을 추가해 주세요.</p>':'<button type="button" class="btn ghost sm staffing-edit">선택한 요청 수정</button>'):"");
      }
      if(html!==lastList){
        list.innerHTML = lastList = html;
        list.querySelectorAll("[data-request]").forEach(button=>button.onclick=()=>{
          selected = button.dataset.request;
          filter.value = "";
          drawRequests();
          list.querySelector('[aria-pressed="true"]')?.focus();
        });
        const edit = list.querySelector(".staffing-edit");
        if(edit) edit.onclick = ()=>openForm(selected);
      }
      drawCandidates();
    }

    function closeForm(){
      editor.hidden = true;
      editor.replaceChildren();
      content.hidden = false;
      add.hidden = false;
    }

    function openForm(id=""){
      const previous = requests.get(id);
      const ref = id?collection.doc(id):collection.doc();
      editor.innerHTML = formHTML(project,previous);
      editor.hidden = false;
      add.hidden = true;
      content.hidden = true;
      const form = editor.querySelector("form");
      const feedback = form.querySelector(".staffing-error");
      const save = form.querySelector('[type="submit"]');
      const cancel = form.querySelector("[data-cancel]");
      const showError = text=>{feedback.textContent=text;feedback.hidden=false;};
      cancel.onclick = ()=>{closeForm();add.focus();};
      if(typeof ppBindReqFields==="function") ppBindReqFields(form);
      form.elements.role.focus();
      form.onsubmit = async event=>{
        event.preventDefault();
        if(save.disabled) return;
        feedback.hidden = true;
        const input = fd(form);
        const role = input.role.trim();
        if(!role) return showError("역할명을 입력해 주세요.");
        if(calendarDay(input.start)===null||calendarDay(input.end)===null||input.end<input.start){
          return showError("종료일은 시작일과 같거나 이후여야 합니다.");
        }
        const now = Date.now();
        const data = {
          role,type:input.type,region:input.region,start:input.start,end:input.end,
          heads:Number(input.heads),skills:[...new Set(input.skills.split(/[,\n]+/).map(s=>s.trim()).filter(Boolean))],
          budget:input.budget?Number(input.budget):null,unit:input.unit,updatedAt:now,updatedBy:uid,
          ...(typeof ppReqData==="function"?ppReqData(form):{})
        };
        save.disabled = cancel.disabled = true;
        try{
          if(previous) await ref.update(data);
          else await ref.set({...data,createdAt:now,createdBy:uid});
          toast("투입 요청을 저장했습니다.");
          if(!host.isConnected) return;
          requests.set(ref.id,{...previous,...data});
          selected = ref.id;
          filter.value = "";
          loaded = true;
          readFailed = false;
          closeForm();
          drawRequests();
          list.querySelector('[aria-pressed="true"]')?.focus();
        }catch(error){
          showError(errMsg(error));
        }finally{
          save.disabled = cancel.disabled = false;
        }
      };
    }

    if(add) add.onclick = ()=>openForm();
    drawerSubs.push(collection.onSnapshot(snapshot=>{
      loaded = true;
      readFailed = false;
      requests = new Map(snapshot.docs.map(doc=>[doc.id,doc.data()])
        .sort((a,b)=>(b[1].createdAt||0)-(a[1].createdAt||0)||a[0].localeCompare(b[0])));
      if(!requests.has(selected)){
        selected = requests.keys().next().value||"";
        filter.value = "";
      }
      drawRequests();
    },()=>{
      readFailed = true;
      drawRequests();
    }));
  };
})();
