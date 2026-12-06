"use strict";

const ATTENTION_QUEUES={
  reply:{title:"회신 대기",help:"파트너 답변을 기다리는 제안"},
  hold:{title:"가예약 만료 임박",help:"6시간 이내 만료 · 이미 만료된 건 포함"},
  inspection:{title:"검수 승인 대기",help:"제출 또는 재승인이 필요한 산출물"},
  settlement:{title:"정산 차단",help:"선택한 월의 정산 근거 확인 필요"}
};
const attentionMonth=()=>new Date(seoulToday()*864e5).toISOString().slice(0,7);
const attention={month:attentionMonth(),mobileQueue:"reply",offsets:{},data:null,error:"",loading:false,requestedAt:0,sequence:0};
let attentionInspection=null;
let attentionSelection=0;

function attentionError(error){
  if(["PGRST202","42883"].includes(error.raw?.code))return "관리자 현황판 SQL을 적용한 뒤 조회할 수 있습니다.";
  return "처리 대기 목록을 불러오지 못했습니다. 새로고침해 주세요.";
}

function refreshAdminAttention(){
  const sequence=++attention.sequence;
  attention.loading=true;
  attention.error="";
  attention.requestedAt=Date.now();
  redrawAdminAttention();
  db.adminAttention(attention.month,{...attention.offsets}).then(data=>{
    if(sequence!==attention.sequence)return;
    attention.data=data;
    attention.offsets=Object.fromEntries(Object.entries(data.queues).map(([key,q])=>[key,q.offset]));
  }).catch(error=>{
    if(sequence===attention.sequence)attention.error=attentionError(error);
  }).finally(()=>{
    if(sequence!==attention.sequence)return;
    attention.loading=false;
    redrawAdminAttention();
  });
}

function redrawAdminAttention(){
  const panel=$("#adminAttention");
  if(panel&&isAdmin&&role()==="admin"&&view==="dash")drawAdminAttention(panel);
}

function mountAdminAttention(panel){
  if(!panel)return;
  drawAdminAttention(panel);
  if(!attention.loading&&Date.now()-attention.requestedAt>=30000)refreshAdminAttention();
}

function drawAdminAttention(panel){
  const active=panel.contains(document.activeElement)?document.activeElement:null;
  const focusKey=active?.dataset.attentionFocus;
  const data=attention.data?.month===attention.month?attention.data:null;
  panel.innerHTML=`<div class="attention-head">
    <div><h2 id="adminAttentionTitle">처리 대기</h2><p class="small muted attention-updated" role="status">
       ${attention.loading?"목록 확인 중…":data?"갱신 "+esc(staffingTime(data.asOf)):""}</p></div>
    <div class="attention-controls">
      <label class="f"><span>정산월</span><input type="month" value="${esc(attention.month)}" max="${attentionMonth()}" data-attention-month data-attention-focus="month"></label>
      <button type="button" class="btn ghost sm" data-attention-refresh data-attention-focus="refresh" ${attention.loading?"disabled":""}>새로고침</button>
    </div>
  </div>
  ${attention.error?'<p class="note bad" role="alert">'+esc(attention.error)+'</p>':""}
  <div class="attention-shortcuts" role="group" aria-label="처리 대기 항목">${Object.entries(ATTENTION_QUEUES).map(([key,meta])=>
    `<button type="button" class="btn ghost sm" data-attention-shortcut="${key}" data-attention-focus="shortcut-${key}" aria-pressed="${attention.mobileQueue===key}">${meta.title}<b>${data?.queues[key]?.count??"–"}</b></button>`).join("")}</div>
  <div class="attention-grid">${Object.entries(ATTENTION_QUEUES).map(([key,meta])=>attentionQueue(key,meta,data)).join("")}</div>`;
  if(focusKey){
    const replacement=Array.from(panel.querySelectorAll("[data-attention-focus]")).find(el=>el.dataset.attentionFocus===focusKey&&!el.disabled);
    replacement?.focus({preventScroll:true});
  }

  panel.onchange=event=>{
    if(!event.target.matches("[data-attention-month]"))return;
    if(!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(event.target.value)||event.target.value>attentionMonth()){
      event.target.value=attention.month;
      return;
    }
    attention.month=event.target.value;
    attention.mobileQueue="settlement";
    attention.offsets.settlement=0;
    refreshAdminAttention();
  };
  panel.onclick=event=>{
    const button=event.target.closest("button");
    if(!button||!panel.contains(button))return;
    if(button.dataset.attentionShortcut){attention.mobileQueue=button.dataset.attentionShortcut;return drawAdminAttention(panel);}
    if(button.hasAttribute("data-attention-refresh"))return refreshAdminAttention();
    if(button.dataset.attentionPage){
      attention.offsets[button.dataset.attentionPage]=Number(button.value);
      return refreshAdminAttention();
    }
    if(button.dataset.attentionItem){
      const row=data?.queues[button.dataset.attentionItem]?.rows[Number(button.value)];
      if(row)openAttentionItem(button.dataset.attentionItem,row,button);
    }
  };
}

function attentionQueue(key,meta,data){
  const queue=data?.queues[key];
  const rows=queue?.rows||[];
  const size=data?.pageSize||4;
  const offset=queue?.offset||0;
  return `<section class="attention-queue" data-queue="${key}" data-mobile-visible="${attention.mobileQueue===key}" aria-labelledby="attention-${key}">
    <header><div class="attention-title"><h3 id="attention-${key}">${meta.title}</h3><b class="attention-count">${queue?queue.count:"–"}</b></div>
      <p class="small muted">${meta.help}</p></header>
    ${rows.length?`<ul>${rows.map((row,i)=>attentionRow(key,row,i,data.asOf)).join("")}</ul>`:
      `<p class="attention-empty small muted">${queue?"처리할 건이 없습니다.":attention.error?"목록을 확인할 수 없습니다.":"불러오는 중입니다."}</p>`}
    ${queue&&queue.count>size?`<div class="attention-pager">
      <span class="small muted">${offset+1}–${offset+rows.length} / ${queue.count}</span>
      <button type="button" class="btn ghost sm" aria-label="${meta.title} 이전" data-attention-page="${key}" data-attention-focus="${key}-previous" value="${Math.max(0,offset-size)}" ${offset===0||attention.loading?"disabled":""}>이전</button>
      <button type="button" class="btn ghost sm" aria-label="${meta.title} 다음" data-attention-page="${key}" data-attention-focus="${key}-next" value="${offset+size}" ${offset+rows.length>=queue.count||attention.loading?"disabled":""}>다음</button>
    </div>`:""}
  </section>`;
}

function attentionRow(key,row,index,asOf){
  const title=key==="inspection"?row.recordTitle:row.title;
  const context=(key==="inspection"?[row.title,row.name]:[row.name,row.role]).filter(Boolean).join(" · ");
  let status="";
  if(key==="reply"&&row.at)status="제안 "+staffingTime(row.at);
  if(key==="hold")status=(row.until<=asOf?"만료 ":"만료 예정 ")+staffingTime(row.until);
  if(key==="inspection")status=[row.reapproval?"재승인 필요":"",row.date].filter(Boolean).join(" · ");
  if(key==="settlement")status=(row.reasons||[]).join(" · ");
  const identity=[row.partnerId,row.contractId,row.offerId||row.recordId].filter(Boolean).join("-")||String(index);
  return `<li><button type="button" data-attention-item="${key}" value="${index}" data-attention-focus="${esc(key+"-"+identity)}">
    <span class="attention-row-title">${esc(title||"제목 미입력")}</span>
    ${context?`<span class="small muted">${esc(context)}</span>`:""}
    ${status?`<span class="small attention-row-status">${esc(status)}</span>`:""}
    <span class="attention-arrow" aria-hidden="true">›</span>
  </button></li>`;
}

async function openAttentionItem(key,row,button){
  const selection=++attentionSelection;
  if(key==="reply"||key==="hold"){
    const focusKey=button.dataset.attentionFocus;
    openOffer(row.partnerId,row.offerId,()=>{
      closeDrawer();
      Array.from(document.querySelectorAll("#adminAttention button")).find(b=>b.dataset.attentionFocus===focusKey)?.focus();
      if(!attention.loading)refreshAdminAttention();
    },"현황판으로 돌아가기");
    return;
  }

  if(!S.contracts[row.contractId]){
    button.disabled=true;
    try{
      const snap=await db.doc("contracts/"+row.contractId).get();
      if(view!=="dash"||role()!=="admin"||selection!==attentionSelection)return;
      if(!snap.exists){toast("계약을 찾을 수 없습니다. 목록을 다시 확인해 주세요.");return;}
      S.contracts[row.contractId]=snap.data();
    }catch{toast("계약을 불러오지 못했습니다.");return;}
    finally{button.disabled=false;}
  }
  closeDrawer();
  if(key==="inspection"){
    workSel=row.contractId;
    attentionInspection={contractId:row.contractId,recordId:row.recordId,focused:false};
    view="work";
  }else{
    settleMonth=row.month;
    settlementContract=row.contractId;
    settlementAutoPreview=true;
    view="settle";
  }
  editing=false;
  render();
  renderNav();
  window.scrollTo(0,0);
}

function highlightAttentionInspection(box,contractId){
  const target=attentionInspection;
  if(!target||target.contractId!==contractId)return;
  const row=Array.from(box.querySelectorAll("[data-inspection-row]")).find(tr=>tr.dataset.inspectionRow===target.recordId);
  if(!row)return;
  row.classList.add("attention-target");
  if(target.focused)return;
  requestAnimationFrame(()=>{
    if(attentionInspection===target&&!target.focused&&row.isConnected){
      target.focused=true;
      row.focus({preventScroll:true});
      row.scrollIntoView({block:"nearest"});
    }
  });
}
