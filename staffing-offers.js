"use strict";

const STAFFING_STATES = {
  offered:["회신 대기","of-제안"],
  countered:["조건 회신","of-협의중"],
  accepted:["조건 합의","ap-승인"],
  held:["가예약","ap-보류"],
  expired:["가예약 만료","st-later"],
  confirmed:["투입 확정","ap-승인"],
  declined:["참여 어려움","ap-반려"]
};

function staffingState(offer,now=Date.now()){
  return offer.staffingState==="held"&&Number(offer.heldUntil)<=now?"expired":offer.staffingState;
}
function staffingStatePill(offer){
  const [label,style] = STAFFING_STATES[staffingState(offer)]||["진행 상태 확인","st-later"];
  return `<span class="pill ${style}">${label}</span>`;
}
function staffingTime(ms){
  if(!ms)return "–";
  return new Date(ms).toLocaleString("ko-KR",{timeZone:"Asia/Seoul",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
}
function staffingActionError(error){
  if(error.raw?.code==="PGRST202"||error.raw?.code==="42883")return "DB에 투입 제안 설정을 적용한 뒤 다시 시도해 주세요.";
  if(error.raw?.code==="P0001")return error.raw.message;
  return errMsg(error);
}

function staffingSendForm(editor,projectId,requestId,request,partnerId,onClose,onSent){
  const partner=S.partners[partnerId];
  const rate=request.unit==="원/일"?partner.regionRates?.[request.region]:null;
  const quoted=Number(rate||(partner.rateUnit===request.unit?partner.desiredRate:0))||0;
  const suggested=request.budget?Math.min(quoted||request.budget,request.budget):quoted;
  const maxHeads=Math.min(request.heads,Number(partner.teamSize)||1);
  const token=crypto.randomUUID();
  editor.innerHTML=`<form class="stack staffing-form">
    <h3>${esc(partner.name)}에게 제안 보내기</h3>
    <p class="small muted">${esc(request.role)} · ${esc(request.region)} · ${esc(request.start)} ~ ${esc(request.end)}</p>
    <p class="small muted">회신 기한은 제안 후 24시간입니다.</p>
    <div class="fs">
      <label class="f"><span>제안 인원</span><input type="number" name="heads" min="1" max="${esc(maxHeads)}" required value="${esc(maxHeads)}"></label>
      <label class="f"><span>제안 단가 (${esc(request.unit)})</span><input type="number" name="price" min="1" max="9999999999" required value="${esc(suggested||"")}"></label>
      <label class="f wide"><span>전달 메시지</span><textarea name="text" maxlength="2000" placeholder="작업 범위, 현장 조건, 숙식 등을 안내해 주세요.">${esc(typeof ppBriefText==="function"?ppBriefText(request):"")}</textarea></label>
    </div>
    <p class="small staffing-error" role="alert" hidden></p>
    <div class="row staffing-actions"><button class="btn ghost" type="button" data-cancel>취소</button><button class="btn" type="submit">제안 보내기</button></div>
  </form>`;
  const form=editor.querySelector("form");
  const feedback=form.querySelector("[role=alert]");
  const submit=form.querySelector('[type="submit"]');
  const cancel=form.querySelector("[data-cancel]");
  cancel.onclick=onClose;
  form.elements.price.focus();
  form.onsubmit=async event=>{
    event.preventDefault();
    if(submit.disabled)return;
    feedback.hidden=true;
    submit.disabled=cancel.disabled=true;
    try{
      await db.staffingAction(token,"send",{
        ...fd(form),projectId,requestId,partnerId,requestVersion:String(request.updatedAt??request.createdAt??"")
      });
      toast("파트너의 프로젝트 제안함으로 보냈습니다.");
      if(editor.isConnected)onSent();
    }catch(error){
      feedback.textContent=staffingActionError(error);
      feedback.hidden=false;
    }finally{
      submit.disabled=cancel.disabled=false;
    }
  };
}

function openStaffingOffer(partnerId,offerId,returnToProject,backLabel="역할 요청으로 돌아가기"){
  const admin=isAdmin&&role()==="admin";
  const drawer=openDrawer("투입 제안","");
  drawer.innerHTML=`${returnToProject?'<div><button type="button" class="btn ghost sm" data-back>'+esc(backLabel)+'</button></div>':""}
    <div class="staffing-offer-header"><p class="muted small">제안을 불러오는 중입니다.</p></div>
    <div class="staffing-offer-actions"></div>
    <section class="panel" aria-labelledby="staffingHistory"><h2 id="staffingHistory">제안·배정 기록</h2><div class="thread staffing-thread"></div></section>`;
  if(returnToProject)drawer.querySelector("[data-back]").onclick=returnToProject;
  const details=drawer.querySelector(".staffing-offer-header");
  const actions=drawer.querySelector(".staffing-offer-actions");
  const thread=drawer.querySelector(".staffing-thread");
  const ref=db.doc("deals/"+partnerId+"/items/"+offerId);
  let item=null;
  let actionKey="";
  let submitting=false;

  function renderDetails(){
    if(!item){
      details.innerHTML='<div class="empty"><b>제안을 불러올 수 없습니다</b></div>';
      actions.replaceChildren();
      return;
    }
    const state=staffingState(item);
    const deadline=state==="offered"?staffingReplyDeadline(item):0;
    const party=admin?(item.partnerName||S.partners[partnerId]?.name||"파트너"):"아세테크";
    drawer.closest(".drawer").querySelector("header h3").textContent=item.projectTitle||"투입 제안";
    details.innerHTML=`<div class="panel">
      <div class="row staffing-offer-status">${staffingStatePill(item)}<span class="small muted">${esc(party)}</span></div>
      <dl class="kv">
        <dt>역할 / 인원</dt><dd><b>${esc(item.role)}</b> · ${esc(item.heads)}명</dd>
        <dt>현장</dt><dd>${esc([item.customer,item.site,item.region].filter(Boolean).join(" · ")||"–")}</dd>
        <dt>투입 기간</dt><dd>${esc(item.period)}</dd>
        <dt>업무 범위</dt><dd>${esc(item.scope||"–")}</dd>
        ${arr(item.skills).length?'<dt>필수 기술</dt><dd>'+esc(arr(item.skills).join(", "))+'</dd>':""}
        <dt>제안 단가</dt><dd>${won(item.adminPrice)} ${esc(item.unit)}</dd>
        ${item.partnerPrice?'<dt>회신 단가</dt><dd>'+won(item.partnerPrice)+" "+esc(item.unit)+'</dd>':""}
        ${item.agreedPrice?'<dt>합의 단가</dt><dd><b>'+won(item.agreedPrice)+" "+esc(item.unit)+'</b></dd>':""}
        ${deadline?'<dt>회신 기한</dt><dd>'+esc(staffingTime(deadline))+' (한국 시간)</dd>':""}
        ${item.staffingState==="held"?'<dt>가예약 만료</dt><dd>'+esc(staffingTime(item.heldUntil))+' (한국 시간)</dd>':""}
        ${state==="confirmed"?'<dt>확정 시각</dt><dd>'+esc(staffingTime(item.confirmedAt))+' (한국 시간)</dd>':""}
      </dl>
    </div>`;
    if(actionKey===state)return;
    actionKey=state;
    renderActions(state);
  }

  function renderActions(state){
    const button=(value,label,style="")=>`<button class="btn ${style}" type="submit" value="${value}" formnovalidate>${label}</button>`;
    let controls="";
    if(!admin&&state==="offered"){
      controls=`<label class="f"><span>회신 메모</span><textarea name="text" maxlength="2000" placeholder="참여 조건이나 확인할 내용을 남겨 주세요."></textarea></label>
        <label class="f staffing-price"><span>협의 희망 단가 (${esc(item.unit)})</span><input name="price" type="number" min="1" max="9999999999" placeholder="조건 협의 시 입력"></label>
        <div class="row">${button("accept","제안 수락")}${button("counter","조건 협의","ghost")}${button("decline","참여 어려움","bad")}</div>`;
    }else if(admin&&state==="countered"){
      controls=button("accept_counter","회신 단가로 합의");
    }else if(admin&&["accepted","expired"].includes(state)){
      controls='<p class="small muted">가예약은 24시간 후 만료됩니다.</p>'+button("hold",state==="expired"?"가예약 다시 잡기":"가예약");
    }else if(admin&&state==="held"){
      controls='<div class="row">'+button("confirm","투입 확정")+button("release","가예약 해제","ghost")+'</div>';
    }else if(admin&&state==="confirmed"){
      const linked=Object.entries(S.contracts).find(([,c])=>c.dealOid===offerId);
      actions.innerHTML='<button class="btn ghost" type="button">'+(linked?"연결된 계약 보기":"계약 초안 만들기")+'</button>';
      actions.querySelector("button").onclick=()=>linked?contractForm(linked[0]):offerContractDraft(partnerId,offerId,item);
      return;
    }
    actions.innerHTML=controls?'<form class="panel stack"><p class="small staffing-error" role="alert" hidden></p>'+controls+'</form>':"";
    const form=actions.querySelector("form");
    if(!form)return;
    form.onsubmit=async event=>{
      event.preventDefault();
      if(submitting||!event.submitter)return;
      const action=event.submitter.value;
      const input=fd(form);
      const feedback=form.querySelector("[role=alert]");
      if(action==="counter"&&!/^[1-9][0-9]{0,9}$/.test(input.price||"")){
        feedback.textContent="협의 희망 단가를 입력해 주세요.";
        feedback.hidden=false;
        return;
      }
      feedback.hidden=true;
      submitting=true;
      const buttons=Array.from(form.querySelectorAll("button"));
      buttons.forEach(b=>b.disabled=true);
      try{
        await db.staffingAction(offerId.slice(2),action,input);
        toast("제안 상태를 업데이트했습니다.");
      }catch(error){
        feedback.textContent=staffingActionError(error);
        feedback.hidden=false;
      }finally{
        submitting=false;
        buttons.forEach(b=>b.disabled=false);
      }
    };
  }

  drawerSubs.push(ref.onSnapshot(snapshot=>{
    item=snapshot.exists?snapshot.data():null;
    renderDetails();
  },()=>{item=null;renderDetails()}));
  drawerSubs.push(ref.collection("msgs").orderBy("at").onSnapshot(snapshot=>{
    thread.innerHTML=snapshot.docs.length?snapshot.docs.map(doc=>{
      const message=doc.data();
      const party=message.from==="admin"?"아세테크":(item?.partnerName||"파트너");
      return `<div class="msg ${message.from===(admin?"admin":"partner")?"mine":""}"><div class="meta">${esc(party)} · ${esc(message.kind)} · ${esc(staffingTime(message.at))}</div>${esc(message.text||"")}${message.price?'<div class="price">'+won(message.price)+" "+esc(message.unit)+'</div>':""}</div>`;
    }).join(""):'<p class="small muted">기록이 없습니다.</p>';
  },()=>{thread.textContent="기록을 불러오지 못했습니다."}));
}
