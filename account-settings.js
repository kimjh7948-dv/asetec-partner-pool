/* 로그인한 사용자의 계정 설정과 본인 추천코드 */
function openAccountSettings(){
  const panel=openDrawer("내 계정 설정","");
  const email=esc(user.email()||"");
  panel.innerHTML=`<div class="panel stack">
    <h2>로그인 계정</h2>
    <p style="overflow-wrap:anywhere;margin:0">${email}</p>
  </div>
  <div class="panel stack">
    <h2>비밀번호 변경</h2>
    ${user.canChangePassword()?`<form class="stack" data-password-form>
      <input type="text" name="username" value="${email}" autocomplete="username" hidden>
      <label class="f"><span>현재 비밀번호</span><input name="currentPassword" type="password" autocomplete="current-password" required></label>
      <label class="f"><span>새 비밀번호 (8자 이상)</span><input name="newPassword" type="password" autocomplete="new-password" minlength="8" required></label>
      <label class="f"><span>새 비밀번호 확인</span><input name="confirmation" type="password" autocomplete="new-password" required></label>
      <div class="row"><button class="btn" type="submit">비밀번호 변경</button></div>
      <p data-password-status role="status" class="small" style="margin:0" hidden></p>
    </form>`:`<p class="muted" style="margin:0">${browse?"공용 임원 열람 계정의 비밀번호는 아세테크 담당자에게 문의해 주세요.":"계정 권한을 확인할 수 없습니다. 다시 로그인해 주세요."}</p>`}
  </div>
  <div class="panel stack">
    <h2>본인 추천코드</h2>
    <div class="stack" data-own-referral aria-live="polite"></div>
  </div>`;
  const form=panel.querySelector("[data-password-form]");
  if(form) form.addEventListener("submit", submitAccountPassword);
  renderOwnReferral(panel.querySelector("[data-own-referral]"));
}

async function submitAccountPassword(event){
  event.preventDefault();
  const form=event.currentTarget;
  const submit=form.querySelector('[type="submit"]');
  if(submit.disabled) return;
  const result=form.querySelector("[data-password-status]");
  const showResult=(message, failed=false)=>{
    result.className="small note "+(failed?"bad":"info");
    result.textContent=message;
    result.hidden=false;
  };
  const {currentPassword,newPassword,confirmation}=fd(form);
  if(newPassword!==confirmation){
    showResult("새 비밀번호와 확인 값이 다릅니다.",true);
    form.elements.confirmation.focus();
    return;
  }
  if(newPassword===currentPassword){
    showResult("현재 비밀번호와 다른 비밀번호를 입력해 주세요.",true);
    form.elements.newPassword.focus();
    return;
  }
  submit.disabled=true;
  showResult("비밀번호를 변경 중입니다.");
  try{
    await user.changePassword(currentPassword,newPassword);
    form.reset();
    showResult("비밀번호를 변경했습니다. 다음 로그인부터 새 비밀번호를 사용해 주세요.");
  }catch(error){
    const messages={
      invalid_credentials:"현재 비밀번호가 맞지 않습니다.",
      current_password_mismatch:"현재 비밀번호가 맞지 않습니다.",
      weak_password:"새 비밀번호가 보안 기준에 맞지 않습니다. 다른 비밀번호를 입력해 주세요.",
      same_password:"현재 비밀번호와 다른 비밀번호를 입력해 주세요.",
      session_expired:"로그인 상태를 확인할 수 없습니다. 다시 로그인해 주세요.",
      session_not_found:"로그인 상태를 확인할 수 없습니다. 다시 로그인해 주세요.",
      reauthentication_needed:"다시 로그인한 뒤 비밀번호를 변경해 주세요.",
      account_read_only:"개인 비밀번호 변경은 아세테크 담당자에게 문의해 주세요."
    };
    showResult(messages[error?.code]||(error?.status===429?"시도가 많습니다. 잠시 후 다시 시도해 주세요.":"비밀번호를 변경하지 못했습니다. 잠시 후 다시 시도해 주세요."),true);
  }finally{
    submit.disabled=false;
  }
}

async function renderOwnReferral(panel){
  const say=text=>{
    const message=document.createElement("p");
    message.className="small muted";
    message.style.margin="0";
    message.textContent=text;
    panel.replaceChildren(message);
  };
  if(isAdmin) return say("직원 추천코드는 설정의 추천인 관리에서 확인해 주세요.");
  if(staffRole) return say("직원 추천코드는 아세테크 담당자에게 문의해 주세요.");
  if(browse || !uid) return say("추천코드는 승인된 파트너에게 발급됩니다.");

  const partnerId=uid;
  say("추천코드를 확인 중입니다.");
  try{
    const approval=(await db.doc("approvals/"+partnerId).get()).data();
    if(approval?.status!=="승인") return say("가입 승인 후 본인 추천코드가 표시됩니다.");
    const code=approval.refCode;
    if(!code) return say("발급된 추천코드가 없습니다. 아세테크 담당자에게 문의해 주세요.");
    const referral=(await db.doc("refcodes/"+code).get()).data();
    if(referral?.uid!==partnerId || referral.kind!=="partner" || referral.active===false){
      return say("사용 가능한 본인 추천코드가 없습니다. 아세테크 담당자에게 문의해 주세요.");
    }
    panel.innerHTML=`<div class="row">
      <span class="code" data-referral-code>${esc(code)}</span>
      <button type="button" class="btn sm" data-copy-referral>추천코드 복사</button>
    </div>
    <p class="small muted" style="margin:0">가입할 분에게 코드를 전달하세요. 가입 신청을 받으면 아세테크가 추천 사실을 확인한 뒤 승인합니다.</p>`;
    panel.querySelector("[data-copy-referral]").addEventListener("click",async ()=>{
      try{
        await navigator.clipboard.writeText(code);
        toast("추천코드를 복사했습니다.");
      }catch{
        const range=document.createRange();
        range.selectNodeContents(panel.querySelector("[data-referral-code]"));
        const selection=window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        toast("선택된 추천코드를 직접 복사해 주세요.");
      }
    });
  }catch{
    say("추천코드를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.");
  }
}
