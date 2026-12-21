/* 로그인한 사용자의 계정 설정 (추천코드 안내는 2026-12-15 추천코드 폐지로 제거) */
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
    </form>`:user.oneId&&user.oneId()?`<p class="muted" style="margin:0">회사 계정(ONE ID)으로 로그인하셨습니다. 비밀번호는 위키와 같이 쓰며, 바꾸려면 위키 로그인 화면에서 바꾸거나 ONE ID 관리자에게 재설정을 요청해 주세요.</p>`:`<p class="muted" style="margin:0">${browse?"공용 임원 열람 계정의 비밀번호는 아세테크 담당자에게 문의해 주세요.":"계정 권한을 확인할 수 없습니다. 다시 로그인해 주세요."}</p>`}
  </div>
`;
  const form=panel.querySelector("[data-password-form]");
  if(form) form.addEventListener("submit", submitAccountPassword);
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

