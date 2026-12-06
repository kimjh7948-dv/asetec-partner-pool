"use strict";

function settlementError(error){
  if(["PGRST202","42883"].includes(error.raw?.code))return "DB에 정산 기능을 적용한 뒤 다시 시도해 주세요.";
  return error.raw?.code==="P0001"?error.raw.message:errMsg(error);
}
function settlementAck(statement,ack){
  return ack?.status&&(statement.basisVersion||null)===(ack.basisVersion||null)?ack:null;
}
function contractSettlementMonth(contract){
  const month=new Date(seoulToday()*864e5).toISOString().slice(0,7);
  if(contract.start&&contract.start.slice(0,7)>month)return contract.start.slice(0,7);
  if(contract.end&&contract.end.slice(0,7)<month)return contract.end.slice(0,7);
  return month;
}

function renderSettlement(main){
  editing=S.loaded.contracts===true&&S.loaded.settlements===true;
  const month=settleMonth;
  const [start,end]=monthRange(month);
  const all=Object.entries(S.contracts).filter(([,c])=>["체결","변경","종료"].includes(c.status)&&(!c.start||c.start<=end)&&(!c.end||c.end>=start));
  if(S.loaded.contracts===true&&settlementContract&&!all.some(([id])=>id===settlementContract))settlementContract="";
  const contracts=settlementContract?all.filter(([id])=>id===settlementContract):all;
  const rows=Object.entries(S.settlements).filter(([,x])=>x.month===month&&(!settlementContract||x.contractId===settlementContract))
    .map(([id,x])=>({...x,_id:id})).sort((a,b)=>String(a.projectTitle).localeCompare(String(b.projectTitle),"ko"));
  main.innerHTML=head("월 정산","승인된 실적과 검수 기록으로 월 정산서를 확정합니다.")+loadNote(["contracts","settlements"])+`
    <div class="panel settlement-toolbar">
      <label class="f"><span>정산월</span><input id="smon" type="month" value="${esc(month)}"></label>
      <label class="f"><span>계약 선택</span><select id="settleContract">
        <option value="">전체 계약</option>
        ${all.map(([id,c])=>`<option value="${esc(id)}" ${id===settlementContract?"selected":""}>${esc(c.projectTitle)} · ${esc(c.partnerName)}${c.role?" · "+esc(c.role):""}</option>`).join("")}
      </select></label>
      <button class="btn" id="scalc" ${editing&&contracts.length&&contracts.length<=200?"":"disabled"}>불러와 계산</button>
    </div>
    <div id="sBox" class="settlement-section">${contracts.length?`<p class="small muted">${contracts.length>200?"계약을 선택해 한 번에 최대 200건까지 계산할 수 있습니다.":esc(month)+" 대상 계약 "+contracts.length+"건"}</p>`:'<div class="empty"><b>이달에 정산할 계약이 없습니다</b></div>'}</div>
    ${rows.length?`<div class="panel settlement-section">
      <div class="row settlement-heading"><h2>확정된 정산서</h2><button class="btn ghost sm" type="button" id="csvBtn">회계용 원본 CSV</button></div>
      <div id="savedSettlement">${savedSettlementTable(rows)}</div>
    </div>`:""}`;
  const area=main.querySelector("#sBox");
  const isCurrent=()=>area.isConnected&&view==="settle";
  const refresh=async()=>{
    const latest=await db.collection("settlements").get();
    S.settlements=Object.fromEntries(latest.docs.map(d=>[d.id,d.data()]));
    if(isCurrent())renderSettlement(main);
  };
  main.querySelector("#smon").onchange=e=>{settleMonth=e.target.value||month;renderSettlement(main)};
  main.querySelector("#settleContract").onchange=e=>{settlementContract=e.target.value;renderSettlement(main)};
  const calculate=main.querySelector("#scalc");
  calculate.onclick=async()=>{
    calculate.disabled=true;
    area.innerHTML='<p class="small muted" role="status">계약과 승인 기록을 확인하는 중입니다.</p>';
    try{
      const data=await db.settlementAction("preview",{month,rows:contracts.map(([contractId])=>({contractId}))});
      if(isCurrent())renderSettlementPreview(area,month,data,contracts,refresh);
    }catch(error){
      if(isCurrent())area.textContent=settlementError(error);
    }finally{calculate.disabled=false}
  };
  if(settlementAutoPreview&&!calculate.disabled){
    settlementAutoPreview=false;
    queueMicrotask(()=>{if(isCurrent()&&!calculate.disabled)calculate.click();});
  }
  const saved=main.querySelector("#savedSettlement");
  const csv=main.querySelector("#csvBtn");
  if(!saved)return;
  const bindSaved=()=>{
    saved.querySelectorAll("[data-correction]").forEach(b=>b.onclick=()=>settlementCorrections(b.dataset.correction,true));
    saved.querySelectorAll("[data-paid]").forEach(b=>b.onclick=async()=>{
      b.disabled=true;
      try{
        await db.settlementAction("paid",{id:b.dataset.paid});
        toast("지급 완료로 기록했습니다.");
        await refresh();
      }catch(error){toast(settlementError(error))}finally{b.disabled=false}
    });
  };
  bindSaved();
  csv.onclick=()=>exportCsv(rows);
  Promise.allSettled(rows.map(async row=>{
    const entry=await db.doc("work/"+row.partnerId+"/acks/"+row._id).get();
    S.ackCache[row._id]=entry.exists?entry.data():null;
  })).then(()=>{
    if(!isCurrent())return;
    saved.innerHTML=savedSettlementTable(rows);
    bindSaved();
  });
}

function savedSettlementTable(rows){
  return `<div class="tablewrap"><table><thead><tr><th>계약주체</th><th>프로젝트 / 파트너</th><th>산정 근거</th><th class="num">지급총액</th><th class="num">세금·부가세</th><th class="num">실지급액</th><th>파트너 확인</th><th>상태</th></tr></thead>
    <tbody>${rows.map(x=>{
      x.ack=settlementAck(x,S.ackCache[x._id]);
      const paid=x.status==="지급완료";
      return `<tr><td>${entTag(x.entity)}</td><td><b>${esc(x.projectTitle)}</b><div class="small muted">${esc(x.partnerName)}</div></td>
      <td>${esc(x.basis)}${x.basisVersion?'<div class="small muted">승인 실적 '+esc(x.approvedWork)+'건 · 검수 '+esc(x.approvedInspection)+'건</div>':""}</td>
      <td class="num">${won(x.gross)}</td><td class="num">${won((x.incomeTax||0)+(x.localTax||0))}<div class="small muted">부가세 ${won(x.vat||0)}</div></td>
      <td class="num"><b>${won(x.payable)}</b></td><td>${x.ack?esc(x.ack.status)+'<div class="small muted">'+esc(x.ack.note||"")+'</div>':"대기"}</td>
      <td>${paid?'<span class="pill ap-승인">지급완료</span><button type="button" class="btn ghost sm settlement-correction" data-correction="'+esc(x._id)+'">정정 이력</button>':
      isAdmin&&x.basisVersion?'<button type="button" class="btn ghost sm" data-paid="'+esc(x._id)+'">지급 완료 기록</button>':'<span class="small muted">재확정 필요</span>'}</td></tr>`;
    }).join("")}</tbody></table></div>`;
}

function renderSettlementPreview(area,month,quotes,contracts,refresh){
  const names=new Map(contracts);
  const eligible=quotes.filter(row=>!row.blocked.length);
  area.innerHTML=`<section class="panel">
    <div class="row settlement-heading"><h2>정산 미리보기</h2><span class="small muted">확정 가능 ${eligible.length}건 · 확인 필요 ${quotes.length-eligible.length}건</span></div>
    <div class="tablewrap"><table><thead><tr><th>프로젝트 / 파트너</th><th>승인 기록</th><th class="num">지급총액</th><th class="num">예상 실지급액</th><th>확정 상태</th></tr></thead>
    <tbody>${quotes.map(row=>{
      const c=names.get(row.contractId)||{};
      return `<tr><td><b>${esc(row.projectTitle||c.projectTitle)}</b><div class="small muted">${esc(row.partnerName||c.partnerName)} · ${esc(row.unit||c.unit)}</div></td>
        <td>실적 ${esc(row.approvedWork||0)}건 · 검수 ${esc(row.approvedInspection||0)}건</td>
        <td class="num">${row.blocked.length?"–":won(row.gross)}</td><td class="num">${row.blocked.length?"–":won(row.payable)}</td>
        <td>${row.blocked.length?row.blocked.map(reason=>'<div class="small settlement-block">'+esc(reason)+'</div>').join(""):'<span class="pill ap-승인">확정 가능</span>'}</td></tr>`;
    }).join("")}</tbody></table></div>
    <div class="row settlement-actions"><button type="button" class="btn" id="sSave" ${eligible.length?"":"disabled"}>${eligible.length?"확정 가능 "+eligible.length+"건 확정":"확정 가능한 정산 없음"}</button>
      <span class="small muted">승인 기록과 금액 산정 근거를 정산서에 남깁니다.</span></div>
    <p class="small settlement-block" role="alert" hidden></p>
  </section>`;
  const save=area.querySelector("#sSave");
  if(!eligible.length)return;
  save.onclick=async()=>{
    save.disabled=true;
    const feedback=area.querySelector("[role=alert]");
    feedback.hidden=true;
    let recorded=false;
    try{
      await db.settlementAction("confirm",{month,rows:eligible.map(row=>({contractId:row.contractId,version:row.basisVersion}))});
      recorded=true;
      toast("정산서를 확정했습니다.");
      await refresh();
    }catch(error){
      feedback.textContent=recorded?"정산서를 저장했습니다. 화면을 새로고침해 확인해 주세요.":settlementError(error);
      feedback.hidden=false;
    }finally{save.disabled=recorded}
  };
}

async function settlementCorrections(id,allowEdit){
  const original=S.settlements[id];
  if(!original)return;
  const drawer=openDrawer("정산 정정 이력",esc(original.projectTitle)+" · "+esc(original.month));
  drawer.innerHTML='<p class="small muted">정정 내역을 불러오는 중입니다.</p>';
  const snapshot=await db.collection("settlements/"+id+"/corrections").get().catch(()=>null);
  if(!drawer.isConnected)return;
  if(!snapshot){drawer.innerHTML='<div class="empty"><b>정정 이력을 불러오지 못했습니다</b></div>';return;}
  const items=snapshot.docs.map(doc=>doc.data()).sort((a,b)=>b.revision-a.revision);
  const latest=items[0];
  const amounts=latest?.after||original;
  const labels={gross:"지급총액",incomeTax:"원천세",localTax:"지방소득세",vat:"부가세"};
  drawer.innerHTML=`<div class="prices">
      <div><small>원래 지급액</small><b>${won(original.payable)}원</b></div>
      <div><small>정정 후 실지급액</small><b>${won(amounts.payable)}원</b></div>
      <div><small>원래 지급액과 차액</small><b>${signedAmount(Number(amounts.payable)-Number(original.payable))}</b></div>
    </div>
    <section class="panel"><h2>정정 기록</h2>
      ${items.length?`<div class="tablewrap"><table><thead><tr><th>회차 / 일자</th><th>사유</th><th class="num">정정 전</th><th class="num">정정 후</th><th class="num">차액</th></tr></thead>
      <tbody>${items.map(x=>`<tr><td>${esc(x.revision)}차<div class="small muted">${esc(staffingTime(x.at))}</div></td>
        <td>${esc(x.reason)}${x.reference?'<div class="small muted">'+esc(x.reference)+'</div>':""}
        <details class="small"><summary>세부 금액</summary>${Object.entries(labels).filter(([key])=>x.before[key]!==x.after[key]).map(([key,label])=>
          `<div>${esc(label)} ${won(x.before[key])}원 → ${won(x.after[key])}원</div>`).join("")}</details></td>
        <td class="num">${won(x.before.payable)}</td><td class="num">${won(x.after.payable)}</td><td class="num">${signedAmount(x.delta)}</td></tr>`).join("")}</tbody></table></div>`:'<p class="small muted">정정 기록이 없습니다.</p>'}
    </section>
    ${allowEdit&&isAdmin&&original.status==="지급완료"?`<form class="panel stack">
      <h2>정정 추가</h2><div class="fs">
      ${Object.entries(labels).map(([key,label])=>`<label class="f"><span>정정 후 ${label} (원)</span><input type="number" name="${key}" min="0" max="999999999999" step="1" required value="${esc(amounts[key]??0)}"></label>`).join("")}
      <label class="f wide"><span>정정 사유</span><textarea name="reason" maxlength="500" required></textarea></label>
      <label class="f wide"><span>증빙 참조 (선택)</span><input type="text" name="reference" maxlength="500" placeholder="파트너와 공유할 증빙 번호"></label></div>
      <p class="small muted">정정 사유와 증빙 참조는 파트너에게도 표시됩니다. 차액 지급·환수는 회계에서 별도로 처리합니다.</p>
      <p class="small settlement-block" role="alert" hidden></p><div class="row"><button class="btn" type="submit">정정 기록 저장</button></div>
    </form>`:""}`;
  const form=drawer.querySelector("form");
  if(!form)return;
  const token=crypto.randomUUID();
  form.onsubmit=async event=>{
    event.preventDefault();
    const button=form.querySelector('[type="submit"]');
    if(button.disabled)return;
    const feedback=form.querySelector("[role=alert]");
    feedback.hidden=true;
    button.disabled=true;
    try{
      await db.settlementAction("correct",{...fd(form),id,token,revision:latest?.revision||0});
      toast("정정 기록을 저장했습니다.");
      if(drawer.isConnected)settlementCorrections(id,allowEdit);
    }catch(error){
      feedback.textContent=settlementError(error);
      feedback.hidden=false;
    }finally{button.disabled=false}
  };
}
function signedAmount(amount){
  if(!Number.isFinite(Number(amount)))return "–";
  return (amount>0?"+":"")+won(amount)+"원";
}
