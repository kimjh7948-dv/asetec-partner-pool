"use strict";

let staffingAlertSession;

function staffingReplyDeadline(offer){
  const sentAt=String(offer.lastMsgAt||offer.createdAt||"");
  return /^[1-9][0-9]{0,14}$/.test(sentAt)?Number(sentAt)+86400000:0;
}

function startStaffingAlerts(){
  clearInterval(staffingAlertSession?.timer);
  staffingAlertSession=null;
  if(!isAdmin||role()!=="admin")return;
  staffingAlertSession={offset:0,timer:setInterval(()=>refreshStaffingAlerts(),30000)};
  refreshStaffingAlerts();
}

function staffingAlertCount(){
  return staffingAlertSession?.data?.unread||0;
}

async function refreshStaffingAlerts({offset=staffingAlertSession?.offset||0,read=null,force=false}={}){
  const session=staffingAlertSession;
  if(!session)return;
  if(session.loading&&!read&&!force&&offset===session.offset)return;
  const request={};
  session.loading=request;
  session.offset=offset;
  try{
    const data=await db.staffingAlerts(offset,read);
    if(session!==staffingAlertSession||session.loading!==request)return;
    const previousUnread=staffingAlertCount();
    session.data=data;
    session.offset=data.offset;
    session.error=false;
    if(previousUnread!==data.unread)renderNav();
  }catch(error){
    if(session!==staffingAlertSession||session.loading!==request)return;
    session.error=true;
    if(read)toast("알림 읽음 상태를 저장하지 못했습니다.");
  }finally{
    if(session===staffingAlertSession&&session.loading===request){
      session.loading=null;
      if(view==="alerts")drawStaffingAlerts($("#staffingAlertList"));
    }
  }
}

function drawStaffingAlerts(container){
  if(!container)return;
  const session=staffingAlertSession;
  const data=session?.data;
  const signature=JSON.stringify([session?.error,data?.offset,data?.total,data?.rows,
    data?.rows.map(row=>row.kind==="hold"&&row.deadline<=data.asOf)]);
  if(container.dataset.signature===signature)return;
  container.dataset.signature=signature;
  const notice=session?.error?'<p class="note bad" role="status">알림을 불러오지 못했습니다. 새로고침해 주세요.</p>':"";
  if(!data?.rows.length){
    const status=session?.error?"":data?'<div class="empty"><b>처리할 알림이 없습니다</b></div>':'<p class="muted small" role="status">알림을 불러오는 중…</p>';
    container.innerHTML=notice+status;
    return;
  }
  const rows=data.rows.map(row=>{
    const label=row.kind==="reply"?"회신 기한 경과":row.deadline<=data.asOf?"가예약 만료":"가예약 만료 임박";
    const context=[row.role,row.name].filter(Boolean).join(" · ");
    const timeLabel=row.kind==="reply"?"회신 기한":"만료 시각";
    return `<li><button class="staffing-alert-row" type="button" data-staffing-alert="${esc(row.id)}">
      <span>
        <span class="staffing-alert-status">${label}${row.unread?' <span class="tag">읽지 않음</span>':""}</span>
        <strong>${esc(row.title||"프로젝트 제안")}</strong>
        ${context?`<span class="small muted">${esc(context)}</span>`:""}
      </span>
      <span class="small muted">${timeLabel} ${esc(staffingTime(row.deadline))} KST</span>
    </button></li>`;
  }).join("");
  const pages=data.total>data.pageSize?`<div class="row staffing-alert-pages">
    <button type="button" class="btn ghost sm" data-page="prev" ${data.offset===0?"disabled":""}>이전</button>
    <span class="small muted">${data.offset+1}–${data.offset+data.rows.length} / ${data.total}</span>
    <button type="button" class="btn ghost sm" data-page="next" ${data.offset+data.pageSize>=data.total?"disabled":""}>다음</button>
  </div>`:"";
  container.innerHTML=notice+`<ul class="staffing-alert-list panel">${rows}</ul>`+pages;
  container.querySelectorAll("[data-staffing-alert]").forEach((button,index)=>{
    const row=data.rows[index];
    button.onclick=()=>{
      openStaffingAlert(row);
      if(row.unread)refreshStaffingAlerts({read:row.id});
    };
  });
  container.querySelector("[data-page=prev]")?.addEventListener("click",()=>refreshStaffingAlerts({offset:Math.max(0,data.offset-data.pageSize)}));
  container.querySelector("[data-page=next]")?.addEventListener("click",()=>refreshStaffingAlerts({offset:data.offset+data.pageSize}));
}

function openStaffingAlert(row){
  openOffer(row.partnerId,row.offerId,()=>{
    closeDrawer();
    const buttons=document.querySelectorAll("#staffingAlertList [data-staffing-alert]");
    const target=Array.from(buttons).find(button=>button.dataset.staffingAlert===row.id);
    (target||$("#refreshStaffingAlerts"))?.focus();
  },"알림으로 돌아가기");
}

async function openStaffingEmailLink(){
  const hash=location.hash;
  const match=hash.match(/^#staffing-email=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i);
  if(!db||!uid||!match)return;
  if(!isAdmin){
    toast("알림을 열려면 담당 관리자 계정으로 로그인해 주세요.");
    return;
  }
  closeDrawer();
  view="alerts";
  editing=false;
  if(preview){
    preview=false;
    start();
  }else{
    render();
    renderNav();
  }
  try{
    const row=await db.staffingEmailLink(match[1]);
    if(location.hash!==hash||view!=="alerts")return;
    history.replaceState(history.state,"",location.pathname+location.search);
    if(!row){
      toast("이미 처리됐거나 이 계정에서 열 수 없는 알림입니다.");
      return;
    }
    openStaffingAlert(row);
    refreshStaffingAlerts({force:true});
  }catch{
    if(location.hash===hash)toast("메일 알림을 열지 못했습니다. 페이지를 새로고침해 주세요.");
  }
}
window.addEventListener("hashchange",openStaffingEmailLink);

ADMIN_R.alerts=function(m){
  if(!$("#staffingAlertList")){
    m.innerHTML=head("알림","내가 담당하는 제안과 가예약입니다. 알림을 누르면 해당 건이 열립니다.",
      '<button type="button" class="btn ghost sm" id="refreshStaffingAlerts">새로고침</button>')+
      '<div id="staffingAlertList"></div>';
    $("#refreshStaffingAlerts").onclick=()=>refreshStaffingAlerts();
    refreshStaffingAlerts();
  }
  drawStaffingAlerts($("#staffingAlertList"));
};

async function loadStaffingContacts(select,feedback,selected){
  try{
    const contacts=await db.staffingAlertContacts();
    if(!select.isConnected)return;
    select.replaceChildren(new Option("프로젝트 등록자 우선", ""));
    if(selected&&!contacts.some(contact=>contact.id===selected)){
      select.add(new Option("기존 담당자 (현재 미등록)",selected));
    }
    contacts.forEach(contact=>select.add(new Option(contact.email,contact.id)));
    select.value=selected||"";
    select.disabled=false;
    feedback.textContent="회신 기한 경과와 가예약 만료 알림을 받습니다.";
  }catch(error){
    if(select.isConnected)feedback.textContent="담당자 목록을 불러오지 못했습니다. 설정은 그대로 유지됩니다.";
  }
}
