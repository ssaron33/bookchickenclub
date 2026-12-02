// 북치킨클럽 v0.9.5 — 독서 기록 페이지네이션 및 검색
const API_URL = 'https://script.google.com/macros/s/AKfycbxONtBlo8vsHmi8xdoOt5lJGHjnLOf6o3zPuIB1sYB3Gb2tb2EGe69ET-UFSal03y3K6A/exec';
const APP_VERSION = '0.9.5';

const data = {
  books: [],
  members: [],
  records: [],
  meetings: [],
  posts: [],
  comments: [],
  recordComments: [],
  reviews: [],
  reviewComments: []
};

let sharedDbAvailable = false;
let lastDataError = '';
let dataLoading = true;

// 전체 독서 기록 목록: 페이지당 10개, 검색은 현재 로드된 전체 기록을 대상으로 수행
const RECORDS_PER_PAGE = 10;
const recordListState = { page: 1, field: 'author', query: '' };

const fallbackData = {
  books: [
    {id:'book-b001', book_id:'b001', title:'노르웨이의 숲', author:'무라카미 하루키', status:'읽은 책', date:'미정', cover:'green', participants:[{id:'m001',name:'김정운',cohort:'869기'}]}
  ],
  members: [
    {id:'m001', name:'김정운 (869기)', plain_name:'김정운', cohort:'869기'}
  ],
  records: [
    {id:'r001', book:'book-b001', book_id:'b001', member_id:'m001', author:'김정운 (869기)', date:'2026.10.07', title:'기억에 남은 구절', page:'32–33', extract:'그때의 나는 지금의 나와는 다른 사람이었다.', body:'과거의 나를 현재의 기준으로만 판단할 수는 없겠다는 생각이 들었다. 지금의 내가 과거를 기억하는 방식도 계속 달라진다.', created_at:'2026-10-07T12:00:00.000Z', updated_at:'2026-10-07T12:00:00.000Z'}
  ],
  meetings: [],
  posts: [],
  comments: [],
  recordComments: [],
  reviews: [],
  reviewComments: []
};

const app = document.getElementById('app');
const route = () => location.hash.replace(/^#\/?/, '') || 'home';

function navigate(hash){
  const target = String(hash || '#home');
  if(location.hash === target){ render(); }
  else location.hash = target;
}

function normalizeBookId(id){
  let s = String(id ?? '').trim();
  try { s = decodeURIComponent(s); } catch(e) {}
  if(!s) return '';
  return s.startsWith('book-') ? s : `book-${s}`;
}

function copyData(source){
  data.books = Array.isArray(source.books) ? source.books : [];
  data.members = Array.isArray(source.members) ? source.members : [];
  data.records = Array.isArray(source.records) ? source.records : [];
  data.meetings = Array.isArray(source.meetings) ? source.meetings : [];
  data.posts = Array.isArray(source.posts) ? source.posts : [];
  data.comments = Array.isArray(source.comments) ? source.comments : [];
  data.recordComments = Array.isArray(source.recordComments) ? source.recordComments : [];
  data.reviews = Array.isArray(source.reviews) ? source.reviews : [];
  data.reviewComments = Array.isArray(source.reviewComments) ? source.reviewComments : [];
}

function book(id){
  const target = normalizeBookId(id);
  return data.books.find(x => normalizeBookId(x.id || x.book_id) === target);
}

function normalizeDateInput(value){
  const s = String(value ?? '').trim();
  if(!s || s === '미정') return '';
  // Google Sheets에서 날짜가 2026.10.07 / 2026/10/07 등으로 들어오는 경우
  let m = s.match(/^(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  if(m) return `${m[1]}-${String(m[2]).padStart(2,'0')}-${String(m[3]).padStart(2,'0')}`;
  // ISO datetime
  m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if(m) return m[1];
  return '';
}

// Timestamps saved before v0.9.4 have a Z/UTC suffix. New timestamps are
// timezone-less local KST strings, so parse them explicitly as Asia/Seoul.
function timestampMillis(value){
  if(value instanceof Date) return value.getTime();
  const s=String(value??'').trim();
  if(!s) return NaN;
  if(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) return Date.parse(s);
  const m=s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/);
  if(m){
    const year=Number(m[1]), month=Number(m[2]), day=Number(m[3]);
    const hour=Number(m[4]||0), minute=Number(m[5]||0), second=Number(m[6]||0);
    const millis=Number(String(m[7]||'').padEnd(3,'0')||0);
    return Date.UTC(year,month-1,day,hour-9,minute,second,millis);
  }
  return Date.parse(s);
}

function todayKstInput(){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const value={}; parts.forEach(p=>{if(p.type!=='literal')value[p.type]=p.value;});
  return `${value.year}-${value.month}-${value.day}`;
}

function recordTimestamp(record){
  const created = timestampMillis(record?.created_at || '');
  if(Number.isFinite(created)) return created;
  const rawDate=String(record?.date||'').trim();
  // When Sheets serialized a date cell into an ISO timestamp, preserve that instant.
  if(/[T ]/.test(rawDate) && /Z$|[+-]\d{2}:?\d{2}$/.test(rawDate)){
    const parsed=Date.parse(rawDate);
    if(Number.isFinite(parsed)) return parsed;
  }
  const recordDate = normalizeDateInput(rawDate);
  const fallback = recordDate ? Date.parse(`${recordDate}T00:00:00+09:00`) : NaN;
  return Number.isFinite(fallback) ? fallback : 0;
}

function sortedRecords(records=data.records){
  return [...records].sort((a,b)=>recordTimestamp(b)-recordTimestamp(a)||String(b.id||'').localeCompare(String(a.id||''),undefined,{numeric:true}));
}

function recordCreatedAtLabel(record){
  return record?.created_at ? formatDateTime(record.created_at) : '작성 시각 정보 없음';
}

function recordDateLabel(value){
  if(!value) return '날짜 정보 없음';
  const s=String(value).trim();
  // Sheets can serialize a date-only cell as an ISO timestamp at 15:00Z; format it in KST.
  if(/[T ]/.test(s) && /Z$|[+-]\d{2}:?\d{2}$/.test(s)) return formatDateTime(s).split(' ').slice(0,1)[0].replace(/\.$/,'');
  const normalized=normalizeDateInput(s);
  return normalized ? normalized.replace(/-/g,'.') : s;
}

function escapeHtml(value){
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[ch]));
}


// -------------------- 요청 진행 상태 / 중복 제출 방지 --------------------
const pendingOperationKeys = new Set();

function makeButtonBusy(button, label){
  if(!button) return () => {};
  const originalHtml = button.innerHTML;
  const originalDisabled = button.disabled;
  button.disabled = true;
  button.dataset.requestBusy = 'true';
  button.setAttribute('aria-busy','true');
  button.classList.add('is-busy');
  button.innerHTML = `<span class="button-spinner" aria-hidden="true"></span><span>${escapeHtml(label || '처리 중...')}</span>`;
  return () => {
    if(!button.isConnected) return;
    button.innerHTML = originalHtml;
    button.disabled = originalDisabled;
    delete button.dataset.requestBusy;
    button.removeAttribute('aria-busy');
    button.classList.remove('is-busy');
  };
}

function submitWithLoading(event, action, label='처리 중...'){
  const form = event.currentTarget;
  event.preventDefault();
  if(!form || form.dataset.requestPending === 'true') return false;

  form.dataset.requestPending = 'true';
  form.setAttribute('aria-busy','true');
  form.classList.add('is-submitting');

  const buttons = [...form.querySelectorAll('button[type="submit"], button:not([type]), input[type="submit"]')];
  const states = buttons.map(button => ({
    button,
    html: button.innerHTML,
    disabled: button.disabled
  }));
  const activeButton = buttons.find(button => !button.disabled) || buttons[0];

  buttons.forEach(button => { button.disabled = true; });
  if(activeButton){
    activeButton.dataset.requestBusy = 'true';
    activeButton.setAttribute('aria-busy','true');
    activeButton.classList.add('is-busy');
    activeButton.innerHTML = `<span class="button-spinner" aria-hidden="true"></span><span>${escapeHtml(label)}</span>`;
  }

  Promise.resolve()
    .then(action)
    .catch(error => {
      console.error('[북치킨클럽] 폼 요청 처리 중 예기치 않은 오류', error);
      const message = form.querySelector('.form-message');
      if(message && !message.textContent.trim()) message.textContent = `요청을 처리하지 못했습니다: ${error?.message || error}`;
    })
    .finally(() => {
      if(!form.isConnected) return;
      states.forEach(({button,html,disabled}) => {
        button.innerHTML = html;
        button.disabled = disabled;
        delete button.dataset.requestBusy;
        button.removeAttribute('aria-busy');
        button.classList.remove('is-busy');
      });
      delete form.dataset.requestPending;
      form.removeAttribute('aria-busy');
      form.classList.remove('is-submitting');
    });
  return false;
}

function bindLoadingSubmit(form, handler, label='저장 중...'){
  if(!form) return;
  form.addEventListener('submit', event => submitWithLoading(event, () => handler(event), label));
}

async function runButtonOperation(button, key, label, action){
  const operationKey = String(key || 'button-operation');
  if(pendingOperationKeys.has(operationKey) || button?.dataset.requestBusy === 'true') return;
  pendingOperationKeys.add(operationKey);
  const restore = makeButtonBusy(button, label);
  try{
    return await action();
  }finally{
    pendingOperationKeys.delete(operationKey);
    restore();
  }
}

async function fetchData(){
  dataLoading = true;
  lastDataError = '';

  // Google Apps Script는 간혹 첫 요청에서 리다이렉트/네트워크 지연이 발생할 수 있으므로
  // 짧게 재시도한다. API 자체가 정상이라면 첫 번째 또는 두 번째 요청에서 복구된다.
  let lastError = null;
  for(let attempt = 1; attempt <= 3; attempt++){
    try {
      const url = `${API_URL}?action=data&client=v${APP_VERSION}&_=${Date.now()}-${attempt}`;
      const response = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        redirect: 'follow',
        credentials: 'omit'
      });

      if(!response.ok) throw new Error(`HTTP ${response.status}`);

      const result = await response.json();
      console.info(`[북치킨클럽] 공유 DB 응답 ${attempt}/3`, result);

      // Apps Script가 ok=true를 반환했다면 공유 DB 연결 자체는 성공한 것이다.
      // 일부 컬렉션이 없거나 빈 값으로 반환되어도 연결 실패로 오판하지 않는다.
      if(result && result.ok === true){
        copyData({
          books: Array.isArray(result.books) ? result.books : [],
          members: Array.isArray(result.members) ? result.members : [],
          records: Array.isArray(result.records) ? result.records : [],
          meetings: Array.isArray(result.meetings) ? result.meetings : [],
          posts: Array.isArray(result.posts) ? result.posts : [],
          comments: Array.isArray(result.comments) ? result.comments : [],
          recordComments: Array.isArray(result.record_comments) ? result.record_comments : [],
          reviews: Array.isArray(result.reviews) ? result.reviews : [],
          reviewComments: Array.isArray(result.review_comments) ? result.review_comments : []
        });
        sharedDbAvailable = true;
        lastDataError = '';
        dataLoading = false;
        console.info('[북치킨클럽] 공유 DB 연결 성공', {
          books: data.books.length,
          members: data.members.length,
          records: data.records.length,
          meetings: data.meetings.length,
          posts: data.posts.length,
          comments: data.comments.length,
          recordComments: data.recordComments.length,
          reviews: data.reviews.length,
          reviewComments: data.reviewComments.length
        });
        return true;
      }

      throw new Error(result?.error || '공유 DB 응답이 정상적으로 반환되지 않았습니다.');
    } catch(error) {
      lastError = error;
      console.warn(`[북치킨클럽] 공유 DB 연결 실패 ${attempt}/3`, error);
      if(attempt < 3) await new Promise(resolve => setTimeout(resolve, 400 * attempt));
    }
  }

  sharedDbAvailable = false;
  dataLoading = false;
  lastDataError = lastError?.message || '공유 DB에 연결할 수 없습니다.';
  // file://에서 오프라인 프로토타입을 직접 열 때만 샘플 데이터를 사용한다.
  // GitHub Pages에서는 샘플 데이터를 실제 데이터처럼 보여주지 않는다.
  if(location.protocol === 'file:') copyData(fallbackData);
  else copyData({books:[], members:[], records:[], meetings:[], posts:[], comments:[], recordComments:[], reviews:[], reviewComments:[]});
  return false;
}


function showDataErrorIfNeeded(ok){
  const banner = document.getElementById('dataStatus');
  if(!banner) return;
  banner.hidden = !!ok;
  if(ok){ banner.innerHTML = ''; return; }
  const detail = lastDataError ? ` (${escapeHtml(lastDataError)})` : '';
  const localNote = location.protocol === 'file:' ? ' 로컬 파일에서는 샘플 데이터가 표시됩니다.' : '';
  banner.innerHTML = `공유 DB에 연결하지 못했습니다.${detail}${localNote} <button type="button" onclick="retryData()">다시 연결</button>`;
}

async function retryData(){
  const banner = document.getElementById('dataStatus');
  if(banner){
    banner.hidden = false;
    banner.innerHTML = '공유 DB에 다시 연결하는 중...';
  }
  const ok = await fetchData();
  render();
  showDataErrorIfNeeded(ok);
}

function render(){
  const r = route();
  if(r === 'home') home();
  else if(r === 'books') books();
  else if(r === 'members') members();
  else if(r === 'member-admin') memberAdminPage();
  else if(r === 'records') records();
  else if(r === 'write-record') writeRecordPage();
  else if(r === 'board') board();
  else if(r === 'reviews') reviewsPage();
  else if(r === 'write-review') writeReviewPage();
  else if(r.startsWith('review-edit/')) reviewEditPage(decodeURIComponent(r.split('/')[1]));
  else if(r.startsWith('review/')) reviewDetail(decodeURIComponent(r.split('/')[1]));
  else if(r === 'write-post') writePostPage();
  else if(r.startsWith('post-edit/')) postEditPage(decodeURIComponent(r.split('/')[1]));
  else if(r.startsWith('post/')) postDetail(decodeURIComponent(r.split('/')[1]));
  else if(r.startsWith('book/')) bookDetail(decodeURIComponent(r.split('/').slice(1).join('/')));
  else if(r.startsWith('member/')) memberDetail(decodeURIComponent(r.split('/').slice(1).join('/')));
  else if(r.startsWith('record-edit/')) recordEditPage(decodeURIComponent(r.split('/')[1]));
  else if(r.startsWith('record/')) recordDetail(decodeURIComponent(r.split('/')[1]));
  else if(r === 'login') loginPage();
  else home();
  updateAuth();
  window.scrollTo({top:0, behavior:'instant'});
}

function navButton(text, href){ return `<button class="link-button" type="button" onclick="navigate('#${href}')">${text}</button>`; }

function home(){
  app.innerHTML = `
    <section class="hero">
      <div><div class="eyebrow">BOOK CHICKEN CLUB</div>
      <h1>읽은 책을,<br>기억으로 남기다.</h1>
      <p>북치킨클럽의 독서 기록을 책을 중심으로 모아두는 작은 아카이브입니다.</p></div>
      <div class="hero-note">책, 사람, 기록, 모임의 관계를 한 곳에서 볼 수 있는 북치킨클럽 공유 아카이브입니다.</div>
    </section>
    <section class="stats">
      <div class="stat"><strong>${data.books.length}</strong><span>등록된 책</span></div>
      <div class="stat"><strong>${data.records.length}</strong><span>독서 기록</span></div>
      <div class="stat"><strong>${data.members.length}</strong><span>회원</span></div>
    </section>
    <section class="section">
      <div class="section-head"><div><h2>최근 책</h2><p>책을 중심으로 기록을 찾아보세요.</p></div>${navButton('전체 보기 →','books')}</div>
      <div class="book-grid">${data.books.slice(0,6).map(bookCard).join('') || '<div class="empty">등록된 책이 없습니다.</div>'}</div>
    </section>
    <section class="section">
      <div class="section-head"><div><h2>최근 독서 기록</h2><p>회원들이 남긴 기록입니다.</p></div>${navButton('전체 기록 →','records')}</div>
      <div class="list">${sortedRecords().slice(0,3).map(recordCard).join('') || '<div class="empty">등록된 독서 기록이 없습니다.</div>'}</div>
    </section>`;
}

function driveFileIdFromUrl(value){
  const s=String(value ?? '').trim();
  if(!s) return '';
  if(/^[A-Za-z0-9_-]{20,}$/.test(s)) return s;
  try{
    const u=new URL(s, location.href);
    if(u.hostname!=='drive.google.com' && u.hostname!=='www.drive.google.com') return '';
    const queryId=u.searchParams.get('id');
    if(queryId) return queryId;
    const match=u.pathname.match(/\/file\/d\/([^/]+)/);
    return match ? match[1] : '';
  }catch(e){ return ''; }
}

function normalizeCoverUrl(value){
  const s=String(value ?? '').trim();
  if(!s) return '';
  const id=driveFileIdFromUrl(s);
  if(!id) return s;
  return `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w1200`;
}

function participantLabel(participant){
  if(participant && typeof participant==='object'){
    const name=String(participant.name || '').trim();
    const cohort=String(participant.cohort || '').trim();
    return cohort ? `${name} (${cohort})` : name;
  }
  return String(participant ?? '').trim();
}

function participantId(participant){
  if(participant && typeof participant==='object') return String(participant.id ?? '').trim();
  const label=participantLabel(participant);
  const plain=label.replace(/\s*\([^)]*\)\s*$/, '').trim();
  const matched=data.members.find(m=>String(m.plain_name || m.name || '').trim()===plain);
  return matched ? String(matched.id) : '';
}

function coverMarkup(item, className='book-cover'){
  const cover=normalizeCoverUrl(item.cover);
  if(cover && /^https?:\/\//i.test(cover)){
    const title=escapeHtml(item.title || '책 표지');
    return `<div class="${className} image-cover"><img src="${escapeHtml(cover)}" alt="${title}" loading="lazy" referrerpolicy="no-referrer" onerror="this.hidden=true;this.parentElement.classList.add('cover-broken')"><span class="cover-fallback">${title}</span></div>`;
  }
  const fallback=cover || 'green';
  return `<div class="${className} ${escapeHtml(fallback)}">${escapeHtml(item.title || '')}</div>`;
}

function bookCard(b){
  return `<article class="book-card" onclick="navigate('#book/${encodeURIComponent(b.id)}')">
    ${coverMarkup(b)}
    <div class="book-meta"><span class="status">${escapeHtml(b.status)}</span>
      <h3>${escapeHtml(b.title)}</h3><p>${escapeHtml(b.author)}</p>
      <div class="tags"><span class="tag">${b.participants.length}명 참여</span>
      <span class="tag">${data.records.filter(r=>normalizeBookId(r.book)===normalizeBookId(b.id)).length}개 기록</span></div>
    </div>
  </article>`;
}


function isUserParticipant(bookItem, user){
  if(!bookItem || !user) return false;
  const participants=Array.isArray(bookItem.participants) ? bookItem.participants : [];
  const userId=String(user.id ?? '').trim();
  if(!userId) return false;
  return participants.some(participant => participantId(participant) === userId);
}

function bookDetail(id){
  const b = book(id);
  if(!b){
    app.innerHTML = `<div class="empty">책 정보를 찾을 수 없습니다.<br><button class="secondary" onclick="navigate('#books')">책 목록으로 돌아가기</button></div>`;
    return;
  }

  const user = getUser();
  const participants = Array.isArray(b.participants) ? b.participants : [];
  const participated = isUserParticipant(b, user);
  const rs = sortedRecords(data.records.filter(r => normalizeBookId(r.book) === normalizeBookId(b.id)));
  const ms = data.meetings.filter(m => normalizeBookId(m.book) === normalizeBookId(b.id))
    .sort((a,b)=>String(b.date).localeCompare(String(a.date)));

  app.innerHTML = `
    <button class="back" onclick="navigate('#books')">← 책 목록으로 돌아가기</button>
    <section class="detail-header">
      ${coverMarkup(b,'detail-cover')}
      <div class="detail-info">
        <div class="eyebrow">BOOK DETAIL</div>
        <h1>${escapeHtml(b.title)}</h1>
        <div class="author">${escapeHtml(b.author)}</div>
        <div class="info-row">
          <span class="status">${escapeHtml(b.status)}</span>
          <span class="pill">모임일: ${escapeHtml(b.date || '미정')}</span>
          <span class="pill">${participants.length}명 참여</span>
          <span class="pill">${rs.length}개 기록</span>
        </div>
        <div class="action-row">
          ${user ? (participated
            ? `<button class="secondary" disabled>✓ 참여 중</button>`
            : `<button class="primary" onclick="participateBook('${escapeHtml(b.book_id)}', this)">+ 참여하기</button>`) : ''}
          ${user ? `<button class="secondary" onclick="showEditBookForm('${escapeHtml(b.book_id)}')">✎ 책 정보 수정</button>` : ''}
          ${user ? `<button class="secondary" onclick="showAddMeetingForm('${escapeHtml(b.book_id)}')">＋ 회의록 등록</button>` : ''}
          <button class="secondary" onclick="downloadBook('${encodeURIComponent(b.id)}')">TXT 다운로드</button>
        </div>
      </div>
    </section>

    <section class="content-grid">
      <div>
        <section class="section">
          <div class="section-head"><div><h2>참여자</h2><p>${b.participants.length}명</p></div></div>
          <div class="member-list">
            ${participants.map(p=>`<span class="member-chip">${escapeHtml(participantLabel(p))}</span>`).join('') || '<div class="empty">아직 참여자가 없습니다.</div>'}
          </div>
        </section>

        <section class="section">
          <div class="section-head"><div><h2>독서 기록</h2><p>${rs.length}개</p></div></div>
          <div class="list">${rs.map(recordCard).join('') || '<div class="empty">아직 독서 기록이 없습니다.</div>'}</div>
        </section>

        <div id="bookMeetingPanel" hidden></div>
        <section class="section">
          <div class="section-head"><div><h2>모임 회의록</h2><p>${ms.length}개</p></div></div>
          <div class="list">${ms.map(meetingCard).join('') || '<div class="empty">아직 회의록이 없습니다.</div>'}</div>
        </section>
      </div>
    </section>
    <div id="bookEditPanel"></div>`;
}

function showAddMeetingForm(bookId){
  const b=book(bookId), user=getUser();
  const panel=document.getElementById('bookMeetingPanel');
  if(!b || !user || !panel)return;
  panel.hidden=false;
  panel.innerHTML=`<section class="section"><div class="add-book-panel">
    <div class="section-head"><div><h2>회의록 등록</h2><p>${escapeHtml(b.title)} 모임에서 나눈 내용을 기록합니다.</p></div>
    <button class="back" type="button" onclick="hideAddMeetingForm()">닫기</button></div>
    <form id="meetingForm" class="auth-form">
      <label>모임 날짜<input id="meetingDate" type="date" required></label>
      <label>제목<input id="meetingTitle" required placeholder="예: 10월 모임 회의록"></label>
      <label>회의 내용<textarea id="meetingBody" rows="10" required placeholder="모임에서 나눈 이야기와 결정 사항을 적어주세요."></textarea></label>
      <button class="primary-button" type="submit">회의록 저장</button>
      <p id="meetingMessage" class="form-message"></p>
    </form></div></section>`;
  bindLoadingSubmit(document.getElementById('meetingForm'), e=>saveMeeting(e,b), '회의록 저장 중...');
}
function hideAddMeetingForm(){const p=document.getElementById('bookMeetingPanel');if(p){p.hidden=true;p.innerHTML='';}}
async function saveMeeting(e,b){
  e.preventDefault();
  const user=getUser(),msg=document.getElementById('meetingMessage');
  if(!user){navigate('#login');return;}
  if(!sharedDbAvailable){msg.textContent='공유 DB에 연결된 상태에서만 회의록을 저장할 수 있습니다.';return;}
  const date=document.getElementById('meetingDate').value;
  const title=document.getElementById('meetingTitle').value.trim();
  const body=document.getElementById('meetingBody').value.trim();
  if(!date||!title||!body){msg.textContent='모임 날짜, 제목, 내용을 모두 입력해주세요.';return;}
  msg.textContent='회의록을 저장하는 중...';
  try{
    const response=await fetch(API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'addMeeting',book_id:b.book_id,member_id:user.id,meeting_date:date,title,body})});
    const result=await response.json();
    if(!result.ok)throw new Error(result.error||'회의록 등록에 실패했습니다.');
    await fetchData();
    bookDetail(`book-${b.book_id}`);
  }catch(error){msg.textContent=`등록하지 못했습니다: ${error.message||error}`;}
}

function meetingCard(m){
  return `<article class="meeting-card">
    <details>
      <summary>${escapeHtml(m.date)} · ${escapeHtml(m.title)}</summary>
      <p>${m.author ? `<span class="meeting-author">작성자: ${escapeHtml(m.author)}</span>\n` : ''}${escapeHtml(m.body)}</p>
    </details>
  </article>`;
}

function showEditBookForm(bookId){
  const b = book(bookId);
  const panel = document.getElementById('bookEditPanel');
  if(!b || !panel) return;
  panel.innerHTML = `
    <section class="section">
      <div class="add-book-panel">
        <div class="section-head">
          <div><h2>책 정보 수정</h2><p>제목, 저자, 상태, 모임 날짜와 표지를 수정할 수 있습니다.</p></div>
          <button class="back" type="button" onclick="document.getElementById('bookEditPanel').innerHTML=''">닫기</button>
        </div>
        <form id="bookEditForm" class="auth-form book-form">
          <label>책 제목<input id="editBookTitle" required value="${escapeHtml(b.title)}"></label>
          <label>저자<input id="editBookAuthor" required value="${escapeHtml(b.author)}"></label>
          <label>상태<select id="editBookStatus">
            ${['읽을 책','읽는 중','읽은 책'].map(s=>`<option ${b.status===s?'selected':''}>${s}</option>`).join('')}
          </select></label>
          <label>모임 날짜 <span class="optional">(선택)</span><input id="editBookMeetingDate" type="date" value="${escapeHtml(normalizeDateInput(b.date))}"></label>
          <label>표지 교체 <span class="optional">(선택)</span><input id="editBookCover" type="file" accept="image/jpeg,image/png,image/webp,image/gif"></label>
          <p class="form-hint">새 이미지를 선택하지 않으면 기존 표지를 유지합니다. JPG, PNG, WEBP, GIF · 최대 8MB</p>
          <div id="editBookCoverPreview" class="cover-preview" hidden></div>
          <button class="primary-button" type="submit">수정 내용 저장</button>
          <p id="editBookMessage" class="form-message"></p>
        </form>
      </div>
    </section>`;
  document.getElementById('editBookCover').addEventListener('change', previewEditCover);
  bindLoadingSubmit(document.getElementById('bookEditForm'), e=>saveBookEdit(e,b), '책 정보 저장 중...');
}

function previewEditCover(e){
  const file=e.target.files?.[0], preview=document.getElementById('editBookCoverPreview');
  if(!preview) return;
  if(!file){preview.hidden=true;return;}
  if(file.size>8*1024*1024){e.target.value='';preview.hidden=true;alert('표지 이미지는 8MB 이하로 올려주세요.');return;}
  preview.hidden=false;
  preview.innerHTML=`<img src="${URL.createObjectURL(file)}" alt="표지 미리보기"><span>${escapeHtml(file.name)}</span>`;
}

async function saveBookEdit(e,b){
  e.preventDefault();
  const msg=document.getElementById('editBookMessage');
  const user=getUser();
  if(!user){navigate('#login');return;}
  if(!sharedDbAvailable){msg.textContent='공유 DB에 연결된 상태에서만 수정할 수 있습니다.';return;}
  const title=document.getElementById('editBookTitle').value.trim();
  const author=document.getElementById('editBookAuthor').value.trim();
  const status=document.getElementById('editBookStatus').value;
  const meetingDate=document.getElementById('editBookMeetingDate').value || '미정';
  const file=document.getElementById('editBookCover').files?.[0];
  if(!title||!author){msg.textContent='책 제목과 저자를 입력해주세요.';return;}
  if(file && file.size>8*1024*1024){msg.textContent='표지 이미지는 8MB 이하로 올려주세요.';return;}
  msg.textContent='수정 내용을 저장하는 중...';
  try{
    let cover_base64='', cover_type='';
    if(file){
      const dataUrl=await fileToDataUrl(file);
      cover_base64=dataUrl.split(',')[1];
      cover_type=file.type;
    }
    const response=await fetch(API_URL,{
      method:'POST',
      headers:{'Content-Type':'text/plain;charset=utf-8'},
      body:JSON.stringify({
        action:'updateBook',
        book_id:b.book_id,
        member_id:user.id,
        title, author, status,
        meeting_date:meetingDate,
        cover_base64, cover_type
      })
    });
    const result=await response.json();
    if(!result.ok) throw new Error(result.error||'책 수정에 실패했습니다.');
    await fetchData();
    bookDetail(`book-${b.book_id}`);
  }catch(error){
    msg.textContent=`수정하지 못했습니다: ${error.message||error}`;
  }
}

async function participateBook(bookId, button){
  const user=getUser();
  const b=data.books.find(x=>String(x.book_id)===String(bookId));
  if(!user){navigate('#login');return;}
  if(!b || isUserParticipant(b,user))return;

  return runButtonOperation(button, `book-participate:${bookId}:${user.id}`, '참여 등록 중...', async()=>{
    try{
      const response=await fetch(API_URL,{
        method:'POST',
        headers:{'Content-Type':'text/plain;charset=utf-8'},
        body:JSON.stringify({action:'addBookMember',book_id:bookId,member_id:user.id,role:'participant'})
      });
      const result=await response.json();
      if(!result.ok)throw new Error(result.error||'참여 등록에 실패했습니다.');
      await fetchData();
      bookDetail(`book-${bookId}`);
    }catch(error){
      alert(`참여하지 못했습니다: ${error.message||error}`);
    }
  });
}

function isAdmin(user=getUser()){ return !!user && user.is_admin === true; }

function members(){
  const ms=[...data.members].sort((a,b)=>String(a.cohort).localeCompare(String(b.cohort), 'ko') || String(a.plain_name||a.name).localeCompare(String(b.plain_name||b.name), 'ko'));
  const user=getUser();
  app.innerHTML=`<div class="page-title"><div class="eyebrow">CLUB MEMBERS</div><div class="page-title-row"><div><h1>회원</h1>
  <p>북치킨클럽의 회원과 각 회원이 남긴 독서 기록을 볼 수 있습니다.</p></div>
  ${isAdmin(user)?'<button class="primary add-book-button" onclick="navigate(\'#member-admin\')">회원 관리</button>':''}</div></div>
  <div class="stats"><div class="stat"><strong>${ms.length}</strong><span>전체 회원</span></div>
  <div class="stat"><strong>${new Set(ms.map(m=>m.cohort).filter(Boolean)).size}</strong><span>기수</span></div>
  <div class="stat"><strong>${data.records.length}</strong><span>전체 독서 기록</span></div></div>
  <section class="section"><div class="list">${ms.map(m=>`<article class="member-card" onclick="navigate('#member/${encodeURIComponent(m.id)}')" style="cursor:pointer">
    <div class="record-top"><div><strong>${escapeHtml(m.plain_name||m.name)}</strong><div class="record-book">${escapeHtml(m.cohort||'기수 미상')}</div></div>
    <span class="tag">${data.records.filter(r=>String(r.member_id)===String(m.id)).length}개 기록</span></div>
  </article>`).join('') || '<div class="empty">등록된 회원이 없습니다.</div>'}</div></section>`;
}

let adminMembersData=[];

async function memberAdminPage(){
  const user=getUser();
  if(!user){navigate('#login');return;}
  if(!isAdmin(user)){alert('관리자 권한이 필요합니다.');navigate('#members');return;}

  app.innerHTML=`<button class="back" onclick="navigate('#members')">← 회원 목록으로 돌아가기</button>
  <div class="page-title"><div class="eyebrow">MEMBER ADMIN</div><h1>회원 관리</h1><p>회원 추가 및 정보 수정은 관리자만 할 수 있습니다.</p></div>
  <section class="section"><div class="add-book-panel"><div class="section-head"><div><h2 id="memberAdminFormTitle">새 회원 추가</h2><p>군번은 로그인 식별용으로만 사용되며 일반 회원 화면에는 표시되지 않습니다.</p></div><button class="back" type="button" onclick="clearMemberAdminForm()">새로 입력</button></div>
    <form id="memberAdminForm" class="auth-form">
      <input id="memberAdminId" type="hidden">
      <label>이름<input id="memberAdminName" required placeholder="예: 김정운"></label>
      <label>기수<input id="memberAdminCohort" required placeholder="예: 869기"></label>
      <label>군번<input id="memberAdminServiceNumber" required placeholder="로그인에 사용할 군번"></label>
      <button class="primary-button" type="submit">저장</button>
      <p id="memberAdminMessage" class="form-message"></p>
    </form></div></section>
  <section class="section"><div class="section-head"><div><h2>현재 회원</h2><p id="memberAdminCount">불러오는 중...</p></div></div><div id="memberAdminList" class="list"><div class="empty">관리자 회원 목록을 불러오는 중...</div></div></section>`;

  bindLoadingSubmit(document.getElementById('memberAdminForm'), saveMemberAdmin, '회원 정보 저장 중...');
  await loadAdminMembers();
}

async function loadAdminMembers(){
  const user=getUser();
  const list=document.getElementById('memberAdminList');
  const count=document.getElementById('memberAdminCount');
  if(!user || !isAdmin(user) || !list) return;
  try{
    const response=await fetch(`${API_URL}?action=adminMembers&member_id=${encodeURIComponent(user.id)}&_=${Date.now()}`,{cache:'no-store'});
    const result=await response.json();
    if(!result.ok) throw new Error(result.error||'회원 목록을 불러오지 못했습니다.');
    adminMembersData=Array.isArray(result.members)?result.members:[];
    count.textContent=`${adminMembersData.length}명`;
    list.innerHTML=adminMembersData.map(m=>`<article class="member-card"><div class="record-top"><div><strong>${escapeHtml(m.name)}</strong><div class="record-book">${escapeHtml(m.cohort||'기수 미상')} · 군번 ${escapeHtml(m.service_number)}</div></div><button class="secondary" type="button" onclick="editMemberAdmin('${escapeHtml(m.id)}')">수정</button></div></article>`).join('') || '<div class="empty">등록된 회원이 없습니다.</div>';
  }catch(error){
    count.textContent='불러오기 실패';
    list.innerHTML=`<div class="empty">${escapeHtml(error.message||error)}</div>`;
  }
}

function clearMemberAdminForm(){
  document.getElementById('memberAdminId').value='';
  document.getElementById('memberAdminName').value='';
  document.getElementById('memberAdminCohort').value='';
  document.getElementById('memberAdminServiceNumber').value='';
  document.getElementById('memberAdminFormTitle').textContent='새 회원 추가';
  document.getElementById('memberAdminMessage').textContent='';
}

function editMemberAdmin(id){
  const m=adminMembersData.find(x=>String(x.id)===String(id));
  if(!m)return;
  document.getElementById('memberAdminId').value=m.id;
  document.getElementById('memberAdminName').value=m.name||'';
  document.getElementById('memberAdminCohort').value=m.cohort||'';
  document.getElementById('memberAdminServiceNumber').value=m.service_number||'';
  document.getElementById('memberAdminFormTitle').textContent=`회원 정보 수정 · ${m.name}`;
  document.getElementById('memberAdminMessage').textContent='';
  window.scrollTo({top:0,behavior:'smooth'});
}

async function saveMemberAdmin(e){
  e.preventDefault();
  const user=getUser();
  const msg=document.getElementById('memberAdminMessage');
  if(!user || !isAdmin(user)){msg.textContent='관리자 권한이 필요합니다.';return;}
  const memberId=document.getElementById('memberAdminId').value.trim();
  const name=document.getElementById('memberAdminName').value.trim();
  const cohort=document.getElementById('memberAdminCohort').value.trim();
  const serviceNumber=document.getElementById('memberAdminServiceNumber').value.trim();
  if(!name||!cohort||!serviceNumber){msg.textContent='이름, 기수, 군번을 모두 입력해주세요.';return;}
  msg.textContent='회원 정보를 저장하는 중...';
  try{
    const response=await fetch(API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'upsertMember',admin_member_id:user.id,member_id:memberId,name,cohort,service_number:serviceNumber})});
    const result=await response.json();
    if(!result.ok)throw new Error(result.error||'회원 저장에 실패했습니다.');
    await fetchData();
    if(memberId===String(user.id)){
      const refreshed={...user,name,cohort,service_number:serviceNumber};
      setUser(refreshed);
    }
    msg.textContent='저장했습니다.';
    clearMemberAdminForm();
    await loadAdminMembers();
  }catch(error){msg.textContent=`저장하지 못했습니다: ${error.message||error}`;}
}

function memberDetail(id){
  const m=data.members.find(x=>String(x.id)===String(id));
  if(!m){navigate('#members');return;}
  const rs=sortedRecords(data.records.filter(r=>String(r.member_id)===String(m.id)));
  const participatedBooks=data.books.filter(b=>isUserParticipant(b, {id:m.id,name:m.plain_name||m.name}));
  app.innerHTML=`<button class="back" onclick="navigate('#members')">← 회원 목록으로 돌아가기</button>
  <div class="page-title"><div class="eyebrow">MEMBER</div><h1>${escapeHtml(m.plain_name||m.name)}</h1><p>${escapeHtml(m.cohort||'기수 미상')}</p></div>
  <section class="section"><div class="section-head"><div><h2>참여한 책</h2><p>${participatedBooks.length}권</p></div></div>
    <div class="book-grid">${participatedBooks.map(bookCard).join('') || '<div class="empty">아직 참여한 책이 없습니다.</div>'}</div></section>
  <section class="section"><div class="section-head"><div><h2>독서 기록</h2><p>${rs.length}개</p></div></div>
    <div class="list">${rs.map(recordCard).join('') || '<div class="empty">아직 독서 기록이 없습니다.</div>'}</div></section>`;
}

function books(){
  const statuses=['읽는 중','읽은 책','읽을 책'];
  const user=getUser();
  app.innerHTML=`<div class="page-title"><div class="eyebrow">BOOK ARCHIVE</div><div class="page-title-row"><div><h1>등록된 책</h1>
  <p>북치킨클럽에서 함께 읽은 책과 앞으로 읽을 책을 한곳에서 찾아볼 수 있습니다.</p></div>
  ${user?'<button class="primary add-book-button" onclick="showAddBookForm()">+ 책 추가</button>':''}</div></div>
  <div class="stats"><div class="stat"><strong>${data.books.length}</strong><span>전체 책</span></div>
  <div class="stat"><strong>${data.books.filter(b=>b.status==='읽는 중').length}</strong><span>읽는 중</span></div>
  <div class="stat"><strong>${data.books.filter(b=>b.status==='읽은 책').length}</strong><span>읽은 책</span></div></div>
  ${user?`<div id="addBookPanel" class="add-book-panel" hidden></div>`:''}
  ${statuses.map(st=>{const bs=data.books.filter(b=>b.status===st);return bs.length?`<section class="section"><div class="section-head"><div><h2>${st}</h2><p>${bs.length}권</p></div></div><div class="book-grid">${bs.map(bookCard).join('')}</div></section>`:''}).join('')}`;
}

function showAddBookForm(){
  const panel=document.getElementById('addBookPanel');
  if(!panel) return;
  panel.hidden=false;
  panel.innerHTML=`<div class="add-book-inner"><div class="section-head"><div><h2>새 책 등록</h2><p>등록한 회원은 자동으로 이 책의 참여자가 됩니다.</p></div><button class="back" type="button" onclick="hideAddBookForm()">닫기</button></div>
    <form id="bookForm" class="auth-form book-form">
      <label>책 제목<input id="bookTitle" required placeholder="예: 노르웨이의 숲"></label>
      <label>저자<input id="bookAuthor" required placeholder="예: 무라카미 하루키"></label>
      <label>상태<select id="bookStatus"><option>읽을 책</option><option>읽는 중</option><option>읽은 책</option></select></label>
      <label>모임 날짜 <span class="optional">(선택)</span><input id="bookMeetingDate" type="date"></label>
      <label>책 표지 <span class="optional">(선택)</span><input id="bookCover" type="file" accept="image/jpeg,image/png,image/webp,image/gif"></label>
      <p class="form-hint">JPG, PNG, WEBP, GIF · 최대 8MB</p>
      <div id="bookCoverPreview" class="cover-preview" hidden></div>
      <button class="primary-button" type="submit" ${sharedDbAvailable?'':'disabled'}>책 등록하기</button>
      <p id="bookMessage" class="form-message"></p>
    </form></div>`;
  const file=document.getElementById('bookCover');
  file.addEventListener('change',previewCover);
  bindLoadingSubmit(document.getElementById('bookForm'), saveBook, '책 등록 중...');
}
function hideAddBookForm(){const p=document.getElementById('addBookPanel');if(p){p.hidden=true;p.innerHTML='';}}
function previewCover(e){
  const file=e.target.files?.[0], preview=document.getElementById('bookCoverPreview');
  if(!file){preview.hidden=true;return;}
  if(file.size>8*1024*1024){e.target.value='';preview.hidden=true;alert('표지 이미지는 8MB 이하로 올려주세요.');return;}
  preview.hidden=false; preview.innerHTML=`<img src="${URL.createObjectURL(file)}" alt="표지 미리보기"><span>${escapeHtml(file.name)}</span>`;
}
function fileToDataUrl(file){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(file);});}
async function saveBook(e){
  e.preventDefault();
  const user=getUser(), msg=document.getElementById('bookMessage');
  if(!user){navigate('#login');return;}
  if(!sharedDbAvailable){msg.textContent='공유 DB에 연결된 상태에서만 책을 등록할 수 있습니다. 먼저 다시 연결해주세요.';return;}
  const title=document.getElementById('bookTitle').value.trim();
  const author=document.getElementById('bookAuthor').value.trim();
  const status=document.getElementById('bookStatus').value;
  const meetingDate=document.getElementById('bookMeetingDate').value;
  const file=document.getElementById('bookCover').files?.[0];
  if(!title||!author){msg.textContent='책 제목과 저자를 입력해주세요.';return;}
  if(file && file.size>8*1024*1024){msg.textContent='표지 이미지는 8MB 이하로 올려주세요.';return;}
  msg.textContent='책을 등록하는 중...';
  try{
    let cover_base64='', cover_type='';
    if(file){const dataUrl=await fileToDataUrl(file);cover_base64=dataUrl.split(',')[1];cover_type=file.type;}
    const response=await fetch(API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'addBook',title,author,status,meeting_date:meetingDate||'미정',member_id:user.id,cover_base64,cover_type})});
    const result=await response.json();
    if(!result.ok) throw new Error(result.error||'책 등록에 실패했습니다.');
    await fetchData();
    navigate(`#book/book-${encodeURIComponent(result.book_id)}`);
  }catch(error){msg.textContent=`등록하지 못했습니다: ${error.message||error}`;}
}

function normalizeRecordSearchText(value){
  return String(value ?? '').normalize('NFKC').toLocaleLowerCase('ko-KR').trim();
}

function filterRecordsForList(records){
  const query=normalizeRecordSearchText(recordListState.query);
  if(!query) return records;
  return records.filter(record=>{
    if(recordListState.field==='author'){
      return normalizeRecordSearchText(record.author).includes(query);
    }
    if(recordListState.field==='book'){
      const title=book(record.book)?.title || '';
      return normalizeRecordSearchText(title).includes(query);
    }
    // 제목·내용·인용문 검색
    return [record.title,record.body,record.extract]
      .some(value=>normalizeRecordSearchText(value).includes(query));
  });
}

function recordPaginationMarkup(currentPage,totalPages){
  if(totalPages<=1) return '';
  let pages=[];
  if(totalPages<=7){
    pages=Array.from({length:totalPages},(_,i)=>i+1);
  }else{
    pages=[1];
    const start=Math.max(2,currentPage-1);
    const end=Math.min(totalPages-1,currentPage+1);
    if(start>2) pages.push('…');
    for(let page=start;page<=end;page++) pages.push(page);
    if(end<totalPages-1) pages.push('…');
    pages.push(totalPages);
  }
  return `<nav class="record-pagination" aria-label="독서 기록 페이지 이동">
    <button type="button" class="secondary record-page-arrow" ${currentPage===1?'disabled':''} onclick="setRecordListPage(${currentPage-1})" aria-label="이전 페이지">이전</button>
    <div class="record-page-numbers">${pages.map(page=>page==='…'?'<span class="record-page-ellipsis" aria-hidden="true">…</span>':`<button type="button" class="record-page-number ${page===currentPage?'is-current':''}" ${page===currentPage?'aria-current="page"':''} onclick="setRecordListPage(${page})">${page}</button>`).join('')}</div>
    <button type="button" class="secondary record-page-arrow" ${currentPage===totalPages?'disabled':''} onclick="setRecordListPage(${currentPage+1})" aria-label="다음 페이지">다음</button>
  </nav><p class="record-page-status">${currentPage} / ${totalPages} 페이지</p>`;
}

function setRecordListPage(page){
  const filtered=filterRecordsForList(sortedRecords());
  const totalPages=Math.max(1,Math.ceil(filtered.length/RECORDS_PER_PAGE));
  recordListState.page=Math.min(Math.max(1,Number(page)||1),totalPages);
  records();
  const list=document.getElementById('recordListResults');
  if(list) list.scrollIntoView({behavior:'smooth',block:'start'});
}

function applyRecordSearch(event){
  if(event) event.preventDefault();
  const field=document.getElementById('recordSearchField');
  const input=document.getElementById('recordSearchQuery');
  recordListState.field=field?.value || 'author';
  recordListState.query=input?.value || '';
  recordListState.page=1;
  records();
  return false;
}

function resetRecordSearch(){
  recordListState.field='author';
  recordListState.query='';
  recordListState.page=1;
  records();
}

function records(){
  const all=sortedRecords();
  const rs=filterRecordsForList(all);
  const totalPages=Math.max(1,Math.ceil(rs.length/RECORDS_PER_PAGE));
  recordListState.page=Math.min(Math.max(1,recordListState.page),totalPages);
  const start=(recordListState.page-1)*RECORDS_PER_PAGE;
  const pageRecords=rs.slice(start,start+RECORDS_PER_PAGE);
  const rangeStart=rs.length ? start+1 : 0;
  const rangeEnd=Math.min(start+RECORDS_PER_PAGE,rs.length);
  app.innerHTML=`<div class="page-title"><div class="eyebrow">READING NOTES</div><h1>전체 독서 기록</h1>
  <p>북치킨클럽 회원들이 남긴 기록을 실제 작성 시각 최신순으로 볼 수 있습니다. 시간은 한국 시간(KST) 기준입니다.</p></div>
  <div class="stats"><div class="stat"><strong>${data.records.length}</strong><span>전체 기록</span></div>
  <div class="stat"><strong>${new Set(data.records.map(r=>r.author)).size}</strong><span>기록 작성자</span></div>
  <div class="stat"><strong>${new Set(data.records.map(r=>r.book)).size}</strong><span>기록이 있는 책</span></div></div>
  <form id="recordSearchForm" class="record-search-controls" onsubmit="return applyRecordSearch(event)">
    <label>검색 기준<select id="recordSearchField">
      <option value="author" ${recordListState.field==='author'?'selected':''}>작성자</option>
      <option value="content" ${recordListState.field==='content'?'selected':''}>제목·내용·인용문</option>
      <option value="book" ${recordListState.field==='book'?'selected':''}>책 제목</option>
    </select></label>
    <label class="record-search-query">검색어<input id="recordSearchQuery" type="search" value="${escapeHtml(recordListState.query)}" placeholder="검색어를 입력하세요."></label>
    <div class="record-search-actions"><button class="primary" type="submit">검색</button><button class="secondary" type="button" onclick="resetRecordSearch()">초기화</button></div>
  </form>
  <section class="section" id="recordListResults">
    <div class="record-results-summary"><span>${rs.length}개 검색 결과</span><span>${rangeStart}–${rangeEnd}개 표시 · 페이지당 ${RECORDS_PER_PAGE}개</span></div>
    <div class="list">${pageRecords.map(recordCard).join('')||`<div class="empty">${recordListState.query?'검색 결과가 없습니다. 검색어 또는 검색 기준을 확인해 주세요.':'등록된 독서 기록이 없습니다.'}</div>`}</div>
    ${recordPaginationMarkup(recordListState.page,totalPages)}
  </section>`;
}

function recordCard(r){
  const b=book(r.book), user=getUser(), mine=!!user && String(r.member_id)===String(user.id);
  const ownerActions=mine ? `<div class="record-owner-actions">
    <button type="button" onclick="event.stopPropagation();navigate('#record-edit/${encodeURIComponent(r.id)}');return false;">수정</button>
    <button type="button" onclick="event.stopPropagation();deleteRecordPrompt('${String(r.id).replace(/'/g,"\\'")}', this);return false;">삭제</button>
  </div>` : '';
  const pageMarkup=String(r.page??'').trim() ? `<span class="record-note-page">페이지 ${escapeHtml(r.page)}</span>` : '';
  const extractMarkup=String(r.extract??'').trim() ? `<blockquote class="record-quote-preview">${escapeHtml(r.extract)}</blockquote>` : '';
  const commentCount=data.recordComments.filter(c=>String(c.record_id)===String(r.id)).length;
  return `<article class="record-card" onclick="navigate('#record/${encodeURIComponent(r.id)}')">
    <div class="record-top"><div><strong>${escapeHtml(r.author)}</strong><div class="record-book">${escapeHtml(b?.title||'알 수 없는 책')}</div></div>
    <span class="tag">${escapeHtml(recordCreatedAtLabel(r))}</span></div>
    <div class="record-card-title">${escapeHtml(r.title||'독서 기록')} <span class="record-card-comment-count">(${commentCount})</span></div>
    ${pageMarkup}${extractMarkup}
    <p class="excerpt">${escapeHtml(r.body||'')}</p>${ownerActions}</article>`;
}

function recordDetail(id){
  const r=data.records.find(x=>String(x.id)===String(id));
  if(!r) return records();
  const b=book(r.book), user=getUser(), mine=!!user && String(r.member_id)===String(user.id);
  const pageMarkup=String(r.page??'').trim() ? `<div class="record-note-page record-note-page-detail">페이지 ${escapeHtml(r.page)}</div>` : '';
  const extractMarkup=String(r.extract??'').trim() ? `<section class="record-section"><h4>기억에 남은 구절</h4><blockquote class="record-quote">${escapeHtml(r.extract)}</blockquote></section>` : '';
  const recordComments=data.recordComments.filter(c=>String(c.record_id)===String(r.id)).sort((a,b)=>commentTimestamp(a)-commentTimestamp(b)||String(a.id).localeCompare(String(b.id),undefined,{numeric:true}));
  app.innerHTML=`<button class="back" onclick="navigate('#records')">← 독서 기록 목록</button>
  <div class="page-title"><div class="eyebrow">READING NOTE</div><h1>${escapeHtml(r.title||'독서 기록')}</h1>
  <p>${escapeHtml(r.author)} · ${escapeHtml(recordCreatedAtLabel(r))} · ${escapeHtml(b?.title||'')}</p></div>
  <article class="record-full"><h3>${escapeHtml(r.author)}</h3><div class="date">작성 시각 ${escapeHtml(recordCreatedAtLabel(r))} · 기록일 ${escapeHtml(recordDateLabel(r.date))}</div>
  ${pageMarkup}${extractMarkup}
  <section class="record-section"><h4>내 생각</h4><div class="record-body">${escapeHtml(r.body||'')}</div></section></article>
  <div class="action-row"><button class="primary" onclick="navigate('#book/${encodeURIComponent(r.book)}')">책 페이지로 이동</button>${mine?`<button class="secondary" onclick="navigate('#record-edit/${encodeURIComponent(r.id)}')">✎ 수정</button><button class="danger-button" type="button" onclick="deleteRecordPrompt('${String(r.id).replace(/'/g,"\\'")}', this);return false;">삭제</button>`:''}</div>
  <section class="section board-comments-section record-comments-section"><div class="section-head"><div><h2>댓글</h2><p>${recordComments.length}개의 댓글</p></div></div>
    ${user?`<form id="recordCommentForm" class="board-comment-form"><label for="newRecordCommentBody">독서 기록에 댓글 남기기</label><textarea id="newRecordCommentBody" rows="3" maxlength="5000" required placeholder="이 기록에 대한 생각을 남겨보세요."></textarea><div class="board-comment-form-bottom"><p id="recordCommentMessage" class="form-message"></p><button class="primary" type="submit" ${sharedDbAvailable?'':'disabled'}>댓글 등록</button></div></form>`:`<div class="empty">댓글을 남기려면 로그인해주세요. <button class="secondary" onclick="navigate('#login')">로그인</button></div>`}
    <div class="board-comment-list">${recordComments.map(recordCommentCard).join('')||'<div class="empty">아직 댓글이 없습니다.</div>'}</div>
  </section>`;
  if(user) bindLoadingSubmit(document.getElementById('recordCommentForm'), e=>saveRecordComment(e,r.id), '댓글 등록 중...');
}

function commentTimestamp(comment){
  const value=timestampMillis(comment?.created_at||'');
  return Number.isFinite(value)?value:0;
}

function recordCommentCard(comment){
  const actions=canManageComment(comment)?`<div class="board-comment-actions"><button type="button" onclick="toggleRecordCommentEdit('${escapeJs(comment.id)}')">수정</button><button type="button" class="text-danger" onclick="deleteRecordCommentPrompt('${escapeJs(comment.id)}', this)">삭제</button></div>`:'';
  return `<article class="board-comment" id="record-comment-${escapeHtml(comment.id)}"><div class="board-comment-meta"><strong>${escapeHtml(comment.author||'알 수 없는 회원')}</strong><time>${escapeHtml(formatDateTime(comment.created_at))}</time></div>
    <div id="recordCommentRead-${escapeHtml(comment.id)}"><p class="board-comment-body">${escapeHtml(comment.body)}</p>${actions}</div>
    <form id="recordCommentEdit-${escapeHtml(comment.id)}" class="board-inline-edit" hidden onsubmit="return submitWithLoading(event, () => saveRecordCommentEdit(event,'${escapeJs(comment.id)}'), '댓글 수정 중...')"><textarea id="recordCommentEditBody-${escapeHtml(comment.id)}" rows="3" maxlength="5000" required>${escapeHtml(comment.body)}</textarea><div><button class="primary" type="submit">저장</button><button class="secondary" type="button" onclick="toggleRecordCommentEdit('${escapeJs(comment.id)}')">취소</button></div></form>
  </article>`;
}

async function saveRecordComment(e,recordId){
  e.preventDefault();
  const user=getUser(),field=document.getElementById('newRecordCommentBody'),msg=document.getElementById('recordCommentMessage');
  if(!user){navigate('#login');return;}
  if(!sharedDbAvailable){msg.textContent='공유 DB에 연결된 상태에서만 댓글을 작성할 수 있습니다.';return;}
  const body=field.value.trim();
  if(!body){msg.textContent='댓글 내용을 입력해주세요.';return;}
  msg.textContent='댓글을 등록하는 중...';
  try{
    const response=await fetch(API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'addRecordComment',record_id:recordId,member_id:user.id,body})});
    const result=await response.json();
    if(!result.ok)throw new Error(result.error||'댓글 등록에 실패했습니다.');
    await fetchData();
    recordDetail(recordId);
  }catch(error){msg.textContent=`댓글을 등록하지 못했습니다: ${error.message||error}`;}
}

function toggleRecordCommentEdit(id){
  const read=document.getElementById(`recordCommentRead-${id}`),edit=document.getElementById(`recordCommentEdit-${id}`);
  if(!read||!edit)return;
  edit.hidden=!edit.hidden;
  read.hidden=!read.hidden;
  if(!edit.hidden)document.getElementById(`recordCommentEditBody-${id}`)?.focus();
}

async function saveRecordCommentEdit(e,id){
  e.preventDefault();
  const user=getUser(),comment=data.recordComments.find(c=>String(c.id)===String(id)),field=document.getElementById(`recordCommentEditBody-${id}`);
  if(!user||!comment)return;
  if(!sharedDbAvailable){alert('공유 DB에 연결된 상태에서만 댓글을 수정할 수 있습니다.');return;}
  const body=field.value.trim();
  if(!body){alert('댓글 내용을 입력해주세요.');return;}
  try{
    const response=await fetch(API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'updateRecordComment',record_comment_id:id,member_id:user.id,body})});
    const result=await response.json();
    if(!result.ok)throw new Error(result.error||'댓글 수정에 실패했습니다.');
    await fetchData();
    recordDetail(comment.record_id);
  }catch(error){alert(`댓글을 수정하지 못했습니다: ${error.message||error}`);}
}

async function deleteRecordCommentPrompt(id, button){
  const user=getUser(),comment=data.recordComments.find(c=>String(c.id)===String(id));
  if(!user||!comment)return;
  if(!sharedDbAvailable){alert('공유 DB에 연결된 상태에서만 댓글을 삭제할 수 있습니다.');return;}
  if(!confirm('이 댓글을 삭제할까요?'))return;
  return runButtonOperation(button, `record-comment-delete:${id}`, '삭제 중...', async()=>{
    try{
      const response=await fetch(API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'deleteRecordComment',record_comment_id:id,member_id:user.id})});
      const result=await response.json();
      if(!result.ok)throw new Error(result.error||'댓글 삭제에 실패했습니다.');
      await fetchData();
      recordDetail(comment.record_id);
    }catch(error){alert(`댓글을 삭제하지 못했습니다: ${error.message||error}`);}
  });
}

function recordEditPage(id){
  const r=data.records.find(x=>String(x.id)===String(id)), user=getUser();
  if(!user){navigate('#login');return;}
  if(!r || String(r.member_id)!==String(user.id)){alert('본인이 작성한 기록만 수정할 수 있습니다.');navigate('#records');return;}
  app.innerHTML=`<button class="back" onclick="navigate('#record/${encodeURIComponent(r.id)}')">← 기록으로 돌아가기</button>
  <div class="page-title"><div class="eyebrow">EDIT READING NOTE</div><h1>독서 기록 수정</h1><p>작성자: ${escapeHtml(user.name)}</p></div>
  <div class="auth-card wide"><form id="recordEditForm" class="auth-form">
    <label>책<input disabled value="${escapeHtml(book(r.book)?.title||'알 수 없는 책')}"></label>
    <label>작성자<input disabled value="${escapeHtml(user.name)}"></label>
    <label>작성일<input id="editRecordDate" type="date" value="${escapeHtml(normalizeDateInput(r.date))}"></label>
    <label>제목<input id="editRecordTitle" value="${escapeHtml(r.title||'')}" placeholder="예: 기억에 남은 구절"></label>
    <label>페이지 <span class="optional">(선택)</span><input id="editRecordPage" value="${escapeHtml(r.page||'')}" placeholder="예: 32 또는 32–34"></label>
    <label>기억에 남은 구절 <span class="optional">(선택)</span><textarea id="editRecordExtract" rows="4" placeholder="책에서 인용하고 싶은 구절을 적어주세요.">${escapeHtml(r.extract||'')}</textarea></label>
    <label>내 생각 <textarea id="editRecordContent" rows="10" required placeholder="이 구절을 읽고 어떤 생각이나 감정이 들었나요?">${escapeHtml(r.body||'')}</textarea></label>
    <button class="primary-button" type="submit">수정 내용 저장</button><p id="editRecordMessage" class="form-message"></p>
  </form></div>`;
  bindLoadingSubmit(document.getElementById('recordEditForm'), e=>saveRecordEdit(e,r), '독서 기록 저장 중...');
}

async function saveRecordEdit(e,r){
  e.preventDefault();
  const msg=document.getElementById('editRecordMessage');
  if(!sharedDbAvailable){msg.textContent='공유 DB에 연결된 상태에서만 수정할 수 있습니다.';return;}
  const body=document.getElementById('editRecordContent').value.trim();
  const title=document.getElementById('editRecordTitle').value.trim();
  const page=document.getElementById('editRecordPage').value.trim();
  const extract=document.getElementById('editRecordExtract').value.trim();
  const date=document.getElementById('editRecordDate').value;
  if(!date){msg.textContent='작성일을 입력해주세요.';return;}
  if(!body){msg.textContent='내 생각을 입력해주세요.';return;}
  msg.textContent='수정 내용을 저장하는 중...';
  try{
    const response=await fetch(API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'updateRecord',record_id:r.id,member_id:r.member_id,record_date:date,title:title||`${book(r.book)?.title||'책'} — 독서 기록`,page,extract,body})});
    const result=await response.json();
    if(!result.ok)throw new Error(result.error||'수정에 실패했습니다.');
    await fetchData();
    navigate(`#record/${encodeURIComponent(r.id)}`);
  }catch(error){msg.textContent=`수정하지 못했습니다: ${error.message||error}`;}
}

async function deleteRecordPrompt(id, button){
  const r=data.records.find(x=>String(x.id)===String(id)), user=getUser();
  if(!r){alert('삭제할 기록을 찾을 수 없습니다.');return;}
  if(!user){navigate('#login');return;}
  if(String(r.member_id)!==String(user.id)){
    alert('본인이 작성한 기록만 삭제할 수 있습니다.');
    return;
  }
  if(!sharedDbAvailable){alert('공유 DB에 연결된 상태에서만 삭제할 수 있습니다.');return;}
  if(!confirm('이 독서 기록을 삭제할까요? 삭제하면 되돌릴 수 없습니다.'))return;
  return runButtonOperation(button, `record-delete:${id}`, '삭제 중...', async()=>{
    try{
      const response=await fetch(API_URL,{
        method:'POST',
        headers:{'Content-Type':'text/plain;charset=utf-8'},
        body:JSON.stringify({action:'deleteRecord',record_id:r.id,member_id:user.id})
      });
      const result=await response.json();
      if(!result.ok)throw new Error(result.error||'삭제에 실패했습니다.');
      await fetchData();
      navigate('#records');
    }catch(error){
      alert(`삭제하지 못했습니다: ${error.message||error}`);
    }
  });
}
window.deleteRecordPrompt = deleteRecordPrompt;
window.toggleRecordCommentEdit = toggleRecordCommentEdit;
window.saveRecordCommentEdit = saveRecordCommentEdit;
window.deleteRecordCommentPrompt = deleteRecordCommentPrompt;

function writeRecordPage(){
  const user=getUser();
  if(!user){ navigate('#login'); return; }
  app.innerHTML=`<div class="page-title"><div class="eyebrow">READING NOTE</div><h1>독서 기록 작성</h1>
  <p>책에서 기억하고 싶은 구절과 그 구절을 읽고 든 생각을 남겨보세요. 작성자는 현재 로그인한 회원으로 자동 지정됩니다.</p></div>
  <div class="auth-card wide">
    <form id="recordForm" class="auth-form">
      <label>책<select id="recordBook" required>${data.books.map(b=>`<option value="${escapeHtml(b.book_id)}">${escapeHtml(b.title)} — ${escapeHtml(b.author)}</option>`).join('')}</select></label>
      <label>작성자<input id="recordAuthor" disabled value="${escapeHtml(user.name)}"></label>
      <label>제목<input id="recordTitle" placeholder="예: 기억에 남은 구절"></label>
      <label>페이지 <span class="optional">(선택)</span><input id="recordPage" placeholder="예: 32 또는 32–34"></label>
      <label>기억에 남은 구절 <span class="optional">(선택)</span><textarea id="recordExtract" rows="4" placeholder="책에서 인용하고 싶은 구절을 적어주세요."></textarea></label>
      <label>내 생각 <textarea id="recordContent" rows="10" required placeholder="이 구절을 읽고 어떤 생각이나 감정이 들었나요?"></textarea></label>
      <button class="primary-button" type="submit" ${sharedDbAvailable && data.books.length?'':'disabled'}>공유 DB에 저장</button>
      <p id="recordMessage" class="form-message"></p>
    </form>
  </div>`;
  bindLoadingSubmit(document.getElementById('recordForm'), saveRecord, '독서 기록 저장 중...');
}

// -------------------- 게시판 v0.9.1 --------------------
const BOARD_CATEGORIES = ['자유', '독서 토론', '책 추천'];
let boardSearch = '';
let boardCategory = '전체';

function postTimestamp(post){
  const value = timestampMillis(post?.created_at || '');
  return Number.isFinite(value) ? value : 0;
}

function sortedPosts(posts=data.posts){
  // 공지는 상단 고정, 각 묶음 안에서는 실제 작성 시각 최신순
  return [...posts].sort((a,b)=>{
    const noticeDiff = Number(Boolean(b.is_notice)) - Number(Boolean(a.is_notice));
    return noticeDiff || postTimestamp(b)-postTimestamp(a) || String(b.id).localeCompare(String(a.id));
  });
}

function formatDateTime(value){
  if(!value) return '시간 정보 없음';
  const millis=timestampMillis(value);
  if(!Number.isFinite(millis)) return String(value);
  const parts = new Intl.DateTimeFormat('ko-KR', {
    timeZone:'Asia/Seoul', year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', hourCycle:'h23'
  }).formatToParts(new Date(millis)).reduce((acc,part)=>{ if(part.type!=='literal') acc[part.type]=part.value; return acc; },{});
  return `${parts.year}.${parts.month}.${parts.day}. ${parts.hour}:${parts.minute}`;
}

function canManagePost(post,user=getUser()){
  return !!user && (isAdmin(user) || String(post.member_id)===String(user.id));
}

function canManageComment(comment,user=getUser()){
  return !!user && (isAdmin(user) || String(comment.member_id)===String(user.id));
}

function postCard(post){
  const commentCount = data.comments.filter(c=>String(c.post_id)===String(post.id)).length;
  const author = post.author || '알 수 없는 회원';
  const category = post.category || '자유';
  return `<article class="board-post-row ${post.is_notice?'is-notice':''}" role="link" tabindex="0" aria-label="${escapeHtml(post.title)} - 댓글 ${commentCount}개, 작성자 ${escapeHtml(author)}" onclick="navigate('#post/${encodeURIComponent(post.id)}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();navigate('#post/${encodeURIComponent(post.id)}')}">
    <div class="board-row-main">
      <div class="board-row-title-line">
        ${post.is_notice?'<span class="board-notice-tag"><span aria-hidden="true">📌</span> 공지</span>':''}
        <span class="board-row-category">[${escapeHtml(category)}]</span>
        <h2>${escapeHtml(post.title)}</h2>
        <span class="board-comment-count">(${commentCount})</span>
      </div>
    </div>
    <div class="board-row-meta"><span class="board-row-author">${escapeHtml(author)}</span><time class="board-datetime">${escapeHtml(formatDateTime(post.created_at))}</time></div>
  </article>`;
}

function board(){
  boardSearch='';
  boardCategory='전체';
  const user=getUser();
  app.innerHTML=`<div class="page-title"><div class="eyebrow">CLUB BOARD</div><div class="page-title-row"><div><h1>게시판</h1><p>함께 읽고, 이야기하고, 기록하는 공간입니다.</p></div><button class="primary add-book-button" type="button" onclick="navigate('#write-post')">글쓰기</button></div></div>
    <section class="board-controls" aria-label="게시글 검색 및 분류">
      <label class="board-search-label">게시글 검색<input id="boardSearch" type="search" placeholder="제목, 내용, 작성자 검색" autocomplete="off" oninput="filterPosts()"></label>
      <label class="board-category-label">분류<select id="boardCategory" onchange="filterPosts()"><option>전체</option><option>공지사항</option><option>자유</option><option>독서 토론</option><option>책 추천</option></select></label>
    </section>
    <div class="board-list-heading"><span id="boardCount">게시글 ${data.posts.length}개</span><span>최신 작성순 · 한국 시간(KST)</span></div>
    <div class="board-table-head" aria-hidden="true"><span>제목</span><span>작성자 / 작성일</span></div>
    <section id="postList" class="board-post-list"><div class="loading">게시글을 불러오는 중...</div></section>`;
  filterPosts();
}

function filterPosts(){
  const searchEl=document.getElementById('boardSearch');
  const categoryEl=document.getElementById('boardCategory');
  const list=document.getElementById('postList');
  const count=document.getElementById('boardCount');
  if(!list) return;
  boardSearch=String(searchEl?.value||'').trim().toLocaleLowerCase('ko-KR');
  boardCategory=String(categoryEl?.value||'전체');
  const filtered=sortedPosts().filter(post=>{
    if(boardCategory==='공지사항' && !post.is_notice) return false;
    if(boardCategory!=='전체' && boardCategory!=='공지사항' && String(post.category||'자유')!==boardCategory) return false;
    const haystack=[post.title,post.body,post.author,post.category].join(' ').toLocaleLowerCase('ko-KR');
    return !boardSearch || haystack.includes(boardSearch);
  });
  if(count) count.textContent=`게시글 ${filtered.length}개`;
  list.innerHTML=filtered.map(postCard).join('') || '<div class="empty">조건에 맞는 게시글이 없습니다.</div>';
}

function writePostPage(){
  const user=getUser();
  if(!user){navigate('#login');return;}
  app.innerHTML=`<button class="back" onclick="navigate('#board')">← 게시판으로 돌아가기</button>
    <div class="page-title"><div class="eyebrow">NEW POST</div><h1>글쓰기</h1><p>독서 토론, 책 추천, 모임 이야기를 나눠보세요.</p></div>
    <div class="auth-card wide"><form id="postForm" class="auth-form">
      <label>분류<select id="postCategory" required>${BOARD_CATEGORIES.map(c=>`<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('')}</select></label>
      <label>제목<input id="postTitle" maxlength="180" required placeholder="게시글 제목"></label>
      <label>내용<textarea id="postBody" rows="12" required maxlength="20000" placeholder="함께 나누고 싶은 이야기를 적어주세요."></textarea></label>
      ${isAdmin(user)?'<label class="board-check-label"><input id="postIsNotice" type="checkbox"> 공지사항으로 등록하고 게시판 상단에 고정</label>':'<p class="form-hint">공지사항 등록은 관리자만 할 수 있습니다.</p>'}
      <button class="primary-button" type="submit" ${sharedDbAvailable?'':'disabled'}>게시글 등록</button><p id="postMessage" class="form-message"></p>
    </form></div>`;
  bindLoadingSubmit(document.getElementById('postForm'), savePost, '게시글 등록 중...');
}

async function savePost(e){
  e.preventDefault();
  const user=getUser(),msg=document.getElementById('postMessage');
  if(!user){navigate('#login');return;}
  if(!sharedDbAvailable){msg.textContent='공유 DB에 연결된 상태에서만 게시글을 작성할 수 있습니다.';return;}
  const category=document.getElementById('postCategory').value;
  const title=document.getElementById('postTitle').value.trim();
  const body=document.getElementById('postBody').value.trim();
  const isNotice=!!document.getElementById('postIsNotice')?.checked;
  if(!title||!body){msg.textContent='제목과 내용을 모두 입력해주세요.';return;}
  msg.textContent='게시글을 등록하는 중...';
  try{
    const response=await fetch(API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'addPost',member_id:user.id,category,title,body,is_notice:isNotice})});
    const result=await response.json();
    if(!result.ok)throw new Error(result.error||'게시글 등록에 실패했습니다.');
    await fetchData();
    navigate(`#post/${encodeURIComponent(result.post_id||result.post?.id||result.post?.post_id)}`);
  }catch(error){msg.textContent=`게시글을 등록하지 못했습니다: ${error.message||error}`;}
}

function postDetail(id){
  const post=data.posts.find(p=>String(p.id)===String(id));
  if(!post){board();return;}
  const user=getUser();
  const comments=data.comments.filter(c=>String(c.post_id)===String(post.id)).sort((a,b)=>postTimestamp(a)-postTimestamp(b)||String(a.id).localeCompare(String(b.id)));
  const actions=`<div class="action-row board-actions"><button class="secondary" type="button" onclick="copyPostLink('${escapeJs(post.id)}')">링크 복사</button>${canManagePost(post,user)?`<button class="secondary" type="button" onclick="navigate('#post-edit/${encodeURIComponent(post.id)}')">수정</button><button class="danger-button" type="button" onclick="deletePostPrompt('${escapeJs(post.id)}', this)">삭제</button>`:''}</div>`;
  app.innerHTML=`<button class="back" onclick="navigate('#board')">← 게시판으로 돌아가기</button>
    <article class="board-post-detail">
      <div class="board-tags">${post.is_notice?'<span class="board-notice-tag">📌 공지</span>':''}<span class="board-category-tag">${escapeHtml(post.category||'자유')}</span></div>
      <h1>${escapeHtml(post.title)}</h1>
      <div class="board-detail-meta"><strong>${escapeHtml(post.author||'알 수 없는 회원')}</strong><time>${escapeHtml(formatDateTime(post.created_at))}</time>${post.updated_at&&post.updated_at!==post.created_at?`<span>수정 ${escapeHtml(formatDateTime(post.updated_at))}</span>`:''}</div>
      <div class="board-post-body">${escapeHtml(post.body)}</div>${actions}
    </article>
    <section class="section board-comments-section"><div class="section-head"><div><h2>댓글</h2><p>${comments.length}개의 댓글</p></div></div>
      ${user?`<form id="commentForm" class="board-comment-form"><label for="newCommentBody">댓글 작성</label><textarea id="newCommentBody" rows="3" maxlength="5000" required placeholder="댓글을 남겨보세요."></textarea><div class="board-comment-form-bottom"><p id="commentMessage" class="form-message"></p><button class="primary" type="submit" ${sharedDbAvailable?'':'disabled'}>댓글 등록</button></div></form>`:'<div class="empty board-login-note">댓글을 작성하려면 <a href="#login">로그인</a>해주세요.</div>'}
      <div class="board-comment-list">${comments.map(commentCard).join('')||'<div class="empty">첫 댓글을 남겨보세요.</div>'}</div>
    </section>`;
  if(user) bindLoadingSubmit(document.getElementById('commentForm'), e=>saveComment(e,post.id), '댓글 등록 중...');
}

function commentCard(comment){
  const actions=canManageComment(comment)?`<div class="board-comment-actions"><button type="button" onclick="toggleCommentEdit('${escapeJs(comment.id)}')">수정</button><button type="button" class="text-danger" onclick="deleteCommentPrompt('${escapeJs(comment.id)}', this)">삭제</button></div>`:'';
  return `<article class="board-comment" id="comment-${escapeHtml(comment.id)}"><div class="board-comment-meta"><strong>${escapeHtml(comment.author||'알 수 없는 회원')}</strong><time>${escapeHtml(formatDateTime(comment.created_at))}</time></div>
    <div id="commentRead-${escapeHtml(comment.id)}"><p class="board-comment-body">${escapeHtml(comment.body)}</p>${actions}</div>
    <form id="commentEdit-${escapeHtml(comment.id)}" class="board-inline-edit" hidden onsubmit="return submitWithLoading(event, () => saveCommentEdit(event,'${escapeJs(comment.id)}'), '댓글 수정 중...')"><textarea id="commentEditBody-${escapeHtml(comment.id)}" rows="3" maxlength="5000" required>${escapeHtml(comment.body)}</textarea><div><button class="primary" type="submit">저장</button><button class="secondary" type="button" onclick="toggleCommentEdit('${escapeJs(comment.id)}')">취소</button></div></form>
  </article>`;
}

async function saveComment(e,postId){
  e.preventDefault();
  const user=getUser(),body=document.getElementById('newCommentBody').value.trim(),msg=document.getElementById('commentMessage');
  if(!user){navigate('#login');return;}
  if(!sharedDbAvailable){msg.textContent='공유 DB에 연결된 상태에서만 댓글을 작성할 수 있습니다.';return;}
  if(!body){msg.textContent='댓글 내용을 입력해주세요.';return;}
  msg.textContent='댓글을 등록하는 중...';
  try{
    const response=await fetch(API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'addComment',post_id:postId,member_id:user.id,body})});
    const result=await response.json();
    if(!result.ok)throw new Error(result.error||'댓글 등록에 실패했습니다.');
    await fetchData();
    postDetail(postId);
  }catch(error){msg.textContent=`댓글을 등록하지 못했습니다: ${error.message||error}`;}
}

function toggleCommentEdit(id){
  const read=document.getElementById(`commentRead-${id}`),edit=document.getElementById(`commentEdit-${id}`);
  if(!read||!edit)return;
  edit.hidden=!edit.hidden;
  read.hidden=!read.hidden;
  if(!edit.hidden)document.getElementById(`commentEditBody-${id}`)?.focus();
}

async function saveCommentEdit(e,id){
  e.preventDefault();
  const user=getUser(),comment=data.comments.find(c=>String(c.id)===String(id)),field=document.getElementById(`commentEditBody-${id}`);
  if(!user||!comment)return;
  if(!sharedDbAvailable){alert('공유 DB에 연결된 상태에서만 댓글을 수정할 수 있습니다.');return;}
  const body=field.value.trim();
  if(!body){alert('댓글 내용을 입력해주세요.');return;}
  try{
    const response=await fetch(API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'updateComment',comment_id:id,member_id:user.id,body})});
    const result=await response.json();
    if(!result.ok)throw new Error(result.error||'댓글 수정에 실패했습니다.');
    await fetchData();
    postDetail(comment.post_id);
  }catch(error){alert(`댓글을 수정하지 못했습니다: ${error.message||error}`);}
}

async function deleteCommentPrompt(id, button){
  const user=getUser(),comment=data.comments.find(c=>String(c.id)===String(id));
  if(!user||!comment)return;
  if(!sharedDbAvailable){alert('공유 DB에 연결된 상태에서만 댓글을 삭제할 수 있습니다.');return;}
  if(!confirm('이 댓글을 삭제할까요?'))return;
  return runButtonOperation(button, `board-comment-delete:${id}`, '삭제 중...', async()=>{
    try{
      const response=await fetch(API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'deleteComment',comment_id:id,member_id:user.id})});
      const result=await response.json();
      if(!result.ok)throw new Error(result.error||'댓글 삭제에 실패했습니다.');
      await fetchData();
      postDetail(comment.post_id);
    }catch(error){alert(`댓글을 삭제하지 못했습니다: ${error.message||error}`);}
  });
}

async function copyPostLink(id){
  const url=`${location.origin}${location.pathname}${location.search}#post/${encodeURIComponent(id)}`;
  try{
    if(!navigator.clipboard?.writeText) throw new Error('클립보드 기능을 사용할 수 없습니다.');
    await navigator.clipboard.writeText(url);
    alert('게시글 주소를 복사했습니다.');
  }catch(error){
    window.prompt('아래 주소를 복사해주세요.',url);
  }
}

function postEditPage(id){
  const user=getUser(),post=data.posts.find(p=>String(p.id)===String(id));
  if(!user){navigate('#login');return;}
  if(!post||!canManagePost(post,user)||(post.is_notice&&!isAdmin(user))){alert('이 게시글을 수정할 권한이 없습니다.');navigate('#board');return;}
  app.innerHTML=`<button class="back" onclick="navigate('#post/${encodeURIComponent(post.id)}')">← 게시글로 돌아가기</button>
    <div class="page-title"><div class="eyebrow">EDIT POST</div><h1>게시글 수정</h1><p>${escapeHtml(post.author||'')}</p></div>
    <div class="auth-card wide"><form id="postEditForm" class="auth-form">
      <label>분류<select id="editPostCategory" required>${BOARD_CATEGORIES.map(c=>`<option value="${escapeHtml(c)}" ${String(post.category)===c?'selected':''}>${escapeHtml(c)}</option>`).join('')}</select></label>
      <label>제목<input id="editPostTitle" maxlength="180" required value="${escapeHtml(post.title)}"></label>
      <label>내용<textarea id="editPostBody" rows="12" maxlength="20000" required>${escapeHtml(post.body)}</textarea></label>
      ${isAdmin(user)?`<label class="board-check-label"><input id="editPostIsNotice" type="checkbox" ${post.is_notice?'checked':''}> 공지사항으로 등록하고 게시판 상단에 고정</label>`:post.is_notice?'<p class="form-hint">공지사항을 수정하려면 관리자 권한이 필요합니다.</p>':''}
      <button class="primary-button" type="submit" ${sharedDbAvailable?'':'disabled'}>수정 내용 저장</button><p id="editPostMessage" class="form-message"></p>
    </form></div>`;
  bindLoadingSubmit(document.getElementById('postEditForm'), e=>savePostEdit(e,post), '게시글 저장 중...');
}

async function savePostEdit(e,post){
  e.preventDefault();
  const user=getUser(),msg=document.getElementById('editPostMessage');
  if(!user){navigate('#login');return;}
  if(!sharedDbAvailable){msg.textContent='공유 DB에 연결된 상태에서만 게시글을 수정할 수 있습니다.';return;}
  const title=document.getElementById('editPostTitle').value.trim();
  const body=document.getElementById('editPostBody').value.trim();
  const category=document.getElementById('editPostCategory').value;
  const isNoticeEl=document.getElementById('editPostIsNotice');
  if(!title||!body){msg.textContent='제목과 내용을 모두 입력해주세요.';return;}
  msg.textContent='수정 내용을 저장하는 중...';
  try{
    const payload={action:'updatePost',post_id:post.id,member_id:user.id,title,body,category};
    if(isNoticeEl)payload.is_notice=isNoticeEl.checked;
    const response=await fetch(API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(payload)});
    const result=await response.json();
    if(!result.ok)throw new Error(result.error||'게시글 수정에 실패했습니다.');
    await fetchData();
    navigate(`#post/${encodeURIComponent(post.id)}`);
  }catch(error){msg.textContent=`게시글을 수정하지 못했습니다: ${error.message||error}`;}
}

async function deletePostPrompt(id, button){
  const user=getUser(),post=data.posts.find(p=>String(p.id)===String(id));
  if(!user||!post)return;
  if(!canManagePost(post,user)||(post.is_notice&&!isAdmin(user))){alert('이 게시글을 삭제할 권한이 없습니다.');return;}
  if(!sharedDbAvailable){alert('공유 DB에 연결된 상태에서만 게시글을 삭제할 수 있습니다.');return;}
  if(!confirm('게시글과 포함된 댓글을 모두 삭제할까요? 삭제하면 되돌릴 수 없습니다.'))return;
  return runButtonOperation(button, `post-delete:${id}`, '삭제 중...', async()=>{
    try{
      const response=await fetch(API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'deletePost',post_id:id,member_id:user.id})});
      const result=await response.json();
      if(!result.ok)throw new Error(result.error||'게시글 삭제에 실패했습니다.');
      await fetchData();
      navigate('#board');
    }catch(error){alert(`게시글을 삭제하지 못했습니다: ${error.message||error}`);}
  });
}

// -------------------- 리뷰 공간 v0.9.4 --------------------
let reviewSearch = '';

function reviewTimestamp(review){
  const value=timestampMillis(review?.created_at||'');
  return Number.isFinite(value)?value:0;
}

function sortedReviews(reviews=data.reviews){
  return [...reviews].sort((a,b)=>reviewTimestamp(b)-reviewTimestamp(a)||String(b.id||'').localeCompare(String(a.id||''),undefined,{numeric:true}));
}

function canManageReview(review,user=getUser()){
  return !!user && (isAdmin(user)||String(review.member_id)===String(user.id));
}

function canManageReviewComment(comment,user=getUser()){
  return !!user && (isAdmin(user)||String(comment.member_id)===String(user.id));
}

function reviewCard(review){
  const count=data.reviewComments.filter(c=>String(c.review_id)===String(review.id)).length;
  const author=review.author||'알 수 없는 회원';
  const bookTitle=review.book_title||book(review.book)?.title||'알 수 없는 책';
  return `<article class="board-post-row review-post-row" role="link" tabindex="0" aria-label="${escapeHtml(review.title)} - ${escapeHtml(bookTitle)}, 댓글 ${count}개, 작성자 ${escapeHtml(author)}" onclick="navigate('#review/${encodeURIComponent(review.id)}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();navigate('#review/${encodeURIComponent(review.id)}')}">
    <div class="board-row-main review-row-main">
      <div class="board-row-title-line"><h2 class="review-row-title">${escapeHtml(review.title||'제목 없는 리뷰')}</h2><span class="board-comment-count">(${count})</span></div>
      <span class="review-list-book">${escapeHtml(bookTitle)}</span>
    </div>
    <div class="board-row-meta"><span class="board-row-author">${escapeHtml(author)}</span><time class="board-datetime">${escapeHtml(formatDateTime(review.created_at))}</time></div>
  </article>`;
}

function reviewsPage(){
  reviewSearch='';
  app.innerHTML=`<div class="page-title"><div class="eyebrow">BOOK REVIEWS</div><div class="page-title-row"><div><h1>리뷰</h1><p>책을 읽고 느낀 점과 감상을 나누는 공간입니다.</p></div><button class="primary add-book-button" type="button" onclick="navigate('#write-review')">리뷰 작성</button></div></div>
    <section class="board-controls review-controls" aria-label="리뷰 검색"><label class="board-search-label">리뷰 검색<input id="reviewSearch" type="search" placeholder="제목, 책, 내용, 작성자 검색" autocomplete="off" oninput="filterReviews()"></label></section>
    <div class="board-list-heading"><span id="reviewCount">리뷰 ${data.reviews.length}개</span><span>최신 작성순 · 한국 시간(KST)</span></div>
    <div class="board-table-head" aria-hidden="true"><span>리뷰 제목 / 책</span><span>작성자 / 작성일</span></div>
    <section id="reviewList" class="board-post-list">${sortedReviews().map(reviewCard).join('')||'<div class="empty">아직 등록된 리뷰가 없습니다.</div>'}</section>`;
}

function filterReviews(){
  const input=document.getElementById('reviewSearch');
  const list=document.getElementById('reviewList');
  const count=document.getElementById('reviewCount');
  if(!list)return;
  reviewSearch=String(input?.value||'').trim().toLocaleLowerCase('ko-KR');
  const filtered=sortedReviews().filter(review=>{
    const b=book(review.book);
    const haystack=[review.title,review.body,review.author,b?.title,b?.author].join(' ').toLocaleLowerCase('ko-KR');
    return !reviewSearch||haystack.includes(reviewSearch);
  });
  if(count)count.textContent=`리뷰 ${filtered.length}개`;
  list.innerHTML=filtered.map(reviewCard).join('')||'<div class="empty">검색 결과가 없습니다.</div>';
}

function writeReviewPage(){
  const user=getUser();
  if(!user){navigate('#login');return;}
  if(!data.books.length){app.innerHTML=`<button class="back" onclick="navigate('#reviews')">← 리뷰 목록</button><div class="empty">리뷰를 작성하려면 먼저 책을 등록해주세요. <button class="secondary" onclick="navigate('#books')">책 목록</button></div>`;return;}
  app.innerHTML=`<button class="back" onclick="navigate('#reviews')">← 리뷰 목록으로 돌아가기</button>
    <div class="page-title"><div class="eyebrow">WRITE A REVIEW</div><h1>리뷰 작성</h1><p>책을 읽고 난 뒤의 감상과 생각을 남겨보세요.</p></div>
    <div class="auth-card wide"><form id="reviewForm" class="auth-form">
      <label>책<select class="review-book-select" id="reviewBook" required>${data.books.map(b=>`<option value="${escapeHtml(b.book_id)}">${escapeHtml(b.title)} — ${escapeHtml(b.author)}</option>`).join('')}</select></label>
      <label>작성자<input disabled value="${escapeHtml(user.name)}"></label>
      <label>제목<input id="reviewTitle" maxlength="180" required placeholder="예: 오래 기억하고 싶은 이야기"></label>
      <label>리뷰<textarea id="reviewBody" rows="12" maxlength="20000" required placeholder="책을 읽고 느낀 점이나 감상을 자유롭게 적어주세요."></textarea></label>
      <button class="primary-button" type="submit" ${sharedDbAvailable?'':'disabled'}>리뷰 등록</button><p id="reviewMessage" class="form-message"></p>
    </form></div>`;
  bindLoadingSubmit(document.getElementById('reviewForm'),saveReview,'리뷰 등록 중...');
}

async function saveReview(e){
  e.preventDefault();
  const user=getUser(),msg=document.getElementById('reviewMessage');
  if(!user){navigate('#login');return;}
  if(!sharedDbAvailable){msg.textContent='공유 DB에 연결된 상태에서만 리뷰를 등록할 수 있습니다.';return;}
  const bookId=document.getElementById('reviewBook').value;
  const title=document.getElementById('reviewTitle').value.trim();
  const body=document.getElementById('reviewBody').value.trim();
  if(!bookId||!title||!body){msg.textContent='책, 제목, 리뷰 내용을 모두 입력해주세요.';return;}
  msg.textContent='리뷰를 등록하는 중...';
  try{
    const response=await fetch(API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'addReview',book_id:bookId,member_id:user.id,title,body})});
    const result=await response.json();
    if(!result.ok)throw new Error(result.error||'리뷰 등록에 실패했습니다.');
    await fetchData();
    navigate(`#review/${encodeURIComponent(result.review_id||result.review?.id||result.review?.review_id)}`);
  }catch(error){msg.textContent=`리뷰를 등록하지 못했습니다: ${error.message||error}`;}
}

function reviewDetail(id){
  const review=data.reviews.find(x=>String(x.id)===String(id));
  if(!review){reviewsPage();return;}
  const user=getUser(),b=book(review.book),comments=data.reviewComments.filter(c=>String(c.review_id)===String(review.id)).sort((a,b)=>timestampMillis(a.created_at)-timestampMillis(b.created_at)||String(a.id).localeCompare(String(b.id),undefined,{numeric:true}));
  const actions=canManageReview(review,user)?`<div class="action-row board-actions"><button class="secondary" type="button" onclick="navigate('#review-edit/${encodeURIComponent(review.id)}')">수정</button><button class="danger-button" type="button" onclick="deleteReviewPrompt('${escapeJs(review.id)}',this)">삭제</button></div>`:'';
  app.innerHTML=`<button class="back" onclick="navigate('#reviews')">← 리뷰 목록으로 돌아가기</button>
    <article class="board-post-detail review-detail">
      <a class="review-detail-book" href="#book/${encodeURIComponent(review.book)}">📖 ${escapeHtml(b?.title||review.book_title||'알 수 없는 책')} · ${escapeHtml(b?.author||review.book_author||'')}</a>
      <h1>${escapeHtml(review.title||'제목 없는 리뷰')}</h1>
      <div class="review-detail-meta"><strong>${escapeHtml(review.author||'알 수 없는 회원')}</strong><time>${escapeHtml(formatDateTime(review.created_at))}</time>${review.updated_at&&review.updated_at!==review.created_at?`<span>수정 ${escapeHtml(formatDateTime(review.updated_at))}</span>`:''}</div>
      <div class="review-content">${escapeHtml(review.body||'')}</div>${actions}
    </article>
    <section class="section board-comments-section"><div class="section-head"><div><h2>댓글</h2><p>${comments.length}개의 댓글</p></div></div>
      ${user?`<form id="reviewCommentForm" class="board-comment-form"><label for="newReviewCommentBody">리뷰에 댓글 남기기</label><textarea id="newReviewCommentBody" rows="3" maxlength="5000" required placeholder="이 리뷰에 대한 생각을 남겨보세요."></textarea><div class="board-comment-form-bottom"><p id="reviewCommentMessage" class="form-message"></p><button class="primary" type="submit" ${sharedDbAvailable?'':'disabled'}>댓글 등록</button></div></form>`:`<div class="empty board-login-note">댓글을 작성하려면 <a href="#login">로그인</a>해주세요.</div>`}
      <div class="board-comment-list">${comments.map(reviewCommentCard).join('')||'<div class="empty">아직 댓글이 없습니다.</div>'}</div>
    </section>`;
  if(user)bindLoadingSubmit(document.getElementById('reviewCommentForm'),e=>saveReviewComment(e,review.id),'댓글 등록 중...');
}

function reviewCommentCard(comment){
  const actions=canManageReviewComment(comment)?`<div class="board-comment-actions"><button type="button" onclick="toggleReviewCommentEdit('${escapeJs(comment.id)}')">수정</button><button type="button" class="text-danger" onclick="deleteReviewCommentPrompt('${escapeJs(comment.id)}',this)">삭제</button></div>`:'';
  return `<article class="board-comment" id="review-comment-${escapeHtml(comment.id)}"><div class="board-comment-meta"><strong>${escapeHtml(comment.author||'알 수 없는 회원')}</strong><time>${escapeHtml(formatDateTime(comment.created_at))}</time></div>
    <div id="reviewCommentRead-${escapeHtml(comment.id)}"><p class="board-comment-body">${escapeHtml(comment.body)}</p>${actions}</div>
    <form id="reviewCommentEdit-${escapeHtml(comment.id)}" class="board-inline-edit" hidden onsubmit="return submitWithLoading(event,()=>saveReviewCommentEdit(event,'${escapeJs(comment.id)}'),'댓글 수정 중...')"><textarea id="reviewCommentEditBody-${escapeHtml(comment.id)}" rows="3" maxlength="5000" required>${escapeHtml(comment.body)}</textarea><div><button class="primary" type="submit">저장</button><button class="secondary" type="button" onclick="toggleReviewCommentEdit('${escapeJs(comment.id)}')">취소</button></div></form>
  </article>`;
}

async function saveReviewComment(e,reviewId){
  e.preventDefault();
  const user=getUser(),field=document.getElementById('newReviewCommentBody'),msg=document.getElementById('reviewCommentMessage');
  if(!user){navigate('#login');return;}
  if(!sharedDbAvailable){msg.textContent='공유 DB에 연결된 상태에서만 댓글을 작성할 수 있습니다.';return;}
  const body=field.value.trim();
  if(!body){msg.textContent='댓글 내용을 입력해주세요.';return;}
  msg.textContent='댓글을 등록하는 중...';
  try{
    const response=await fetch(API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'addReviewComment',review_id:reviewId,member_id:user.id,body})});
    const result=await response.json();
    if(!result.ok)throw new Error(result.error||'댓글 등록에 실패했습니다.');
    await fetchData();
    reviewDetail(reviewId);
  }catch(error){msg.textContent=`댓글을 등록하지 못했습니다: ${error.message||error}`;}
}

function toggleReviewCommentEdit(id){
  const read=document.getElementById(`reviewCommentRead-${id}`),edit=document.getElementById(`reviewCommentEdit-${id}`);
  if(!read||!edit)return;
  edit.hidden=!edit.hidden;read.hidden=!read.hidden;
  if(!edit.hidden)document.getElementById(`reviewCommentEditBody-${id}`)?.focus();
}

async function saveReviewCommentEdit(e,id){
  e.preventDefault();
  const user=getUser(),comment=data.reviewComments.find(c=>String(c.id)===String(id)),field=document.getElementById(`reviewCommentEditBody-${id}`);
  if(!user||!comment)return;
  if(!sharedDbAvailable){alert('공유 DB에 연결된 상태에서만 댓글을 수정할 수 있습니다.');return;}
  const body=field.value.trim();
  if(!body){alert('댓글 내용을 입력해주세요.');return;}
  try{
    const response=await fetch(API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'updateReviewComment',review_comment_id:id,member_id:user.id,body})});
    const result=await response.json();
    if(!result.ok)throw new Error(result.error||'댓글 수정에 실패했습니다.');
    await fetchData();reviewDetail(comment.review_id);
  }catch(error){alert(`댓글을 수정하지 못했습니다: ${error.message||error}`);}
}

async function deleteReviewCommentPrompt(id,button){
  const user=getUser(),comment=data.reviewComments.find(c=>String(c.id)===String(id));
  if(!user||!comment)return;
  if(!sharedDbAvailable){alert('공유 DB에 연결된 상태에서만 댓글을 삭제할 수 있습니다.');return;}
  if(!confirm('이 댓글을 삭제할까요?'))return;
  return runButtonOperation(button,`review-comment-delete:${id}`,'삭제 중...',async()=>{
    try{
      const response=await fetch(API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'deleteReviewComment',review_comment_id:id,member_id:user.id})});
      const result=await response.json();if(!result.ok)throw new Error(result.error||'댓글 삭제에 실패했습니다.');
      await fetchData();reviewDetail(comment.review_id);
    }catch(error){alert(`댓글을 삭제하지 못했습니다: ${error.message||error}`);}
  });
}

function reviewEditPage(id){
  const user=getUser(),review=data.reviews.find(r=>String(r.id)===String(id));
  if(!user){navigate('#login');return;}
  if(!review||!canManageReview(review,user)){alert('이 리뷰를 수정할 권한이 없습니다.');navigate('#reviews');return;}
  const selectedBook=review.book_id||review.book?.replace(/^book-/,'')||'';
  app.innerHTML=`<button class="back" onclick="navigate('#review/${encodeURIComponent(review.id)}')">← 리뷰로 돌아가기</button>
    <div class="page-title"><div class="eyebrow">EDIT REVIEW</div><h1>리뷰 수정</h1><p>${escapeHtml(review.author||'')}</p></div>
    <div class="auth-card wide"><form id="reviewEditForm" class="auth-form">
      <label>책<select class="review-book-select" id="editReviewBook" required>${data.books.map(b=>`<option value="${escapeHtml(b.book_id)}" ${String(b.book_id)===String(selectedBook)?'selected':''}>${escapeHtml(b.title)} — ${escapeHtml(b.author)}</option>`).join('')}</select></label>
      <label>제목<input id="editReviewTitle" maxlength="180" required value="${escapeHtml(review.title)}"></label>
      <label>리뷰<textarea id="editReviewBody" rows="12" maxlength="20000" required>${escapeHtml(review.body)}</textarea></label>
      <button class="primary-button" type="submit" ${sharedDbAvailable?'':'disabled'}>수정 내용 저장</button><p id="reviewEditMessage" class="form-message"></p>
    </form></div>`;
  bindLoadingSubmit(document.getElementById('reviewEditForm'),e=>saveReviewEdit(e,review),'리뷰 수정 중...');
}

async function saveReviewEdit(e,review){
  e.preventDefault();
  const user=getUser(),msg=document.getElementById('reviewEditMessage');
  if(!user){navigate('#login');return;}
  if(!sharedDbAvailable){msg.textContent='공유 DB에 연결된 상태에서만 리뷰를 수정할 수 있습니다.';return;}
  const bookId=document.getElementById('editReviewBook').value;
  const title=document.getElementById('editReviewTitle').value.trim();
  const body=document.getElementById('editReviewBody').value.trim();
  if(!bookId||!title||!body){msg.textContent='책, 제목, 리뷰 내용을 모두 입력해주세요.';return;}
  msg.textContent='리뷰를 수정하는 중...';
  try{
    const response=await fetch(API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'updateReview',review_id:review.id,book_id:bookId,member_id:user.id,title,body})});
    const result=await response.json();if(!result.ok)throw new Error(result.error||'리뷰 수정에 실패했습니다.');
    await fetchData();navigate(`#review/${encodeURIComponent(review.id)}`);
  }catch(error){msg.textContent=`리뷰를 수정하지 못했습니다: ${error.message||error}`;}
}

async function deleteReviewPrompt(id,button){
  const user=getUser(),review=data.reviews.find(r=>String(r.id)===String(id));
  if(!user||!review)return;
  if(!canManageReview(review,user)){alert('이 리뷰를 삭제할 권한이 없습니다.');return;}
  if(!sharedDbAvailable){alert('공유 DB에 연결된 상태에서만 리뷰를 삭제할 수 있습니다.');return;}
  if(!confirm('리뷰와 포함된 댓글을 모두 삭제할까요? 삭제하면 되돌릴 수 없습니다.'))return;
  return runButtonOperation(button,`review-delete:${id}`,'삭제 중...',async()=>{
    try{
      const response=await fetch(API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'deleteReview',review_id:id,member_id:user.id})});
      const result=await response.json();if(!result.ok)throw new Error(result.error||'리뷰 삭제에 실패했습니다.');
      await fetchData();navigate('#reviews');
    }catch(error){alert(`리뷰를 삭제하지 못했습니다: ${error.message||error}`);}
  });
}

window.filterReviews=filterReviews;
window.deleteReviewPrompt=deleteReviewPrompt;
window.toggleReviewCommentEdit=toggleReviewCommentEdit;
window.saveReviewCommentEdit=saveReviewCommentEdit;
window.deleteReviewCommentPrompt=deleteReviewCommentPrompt;


function escapeJs(value){
  return String(value??'').replace(/\\/g,'\\\\').replace(/'/g,"\\'").replace(/\r/g,'\\r').replace(/\n/g,'\\n').replace(/</g,'\\x3c').replace(/>/g,'\\x3e');
}

function loginPage(){
  app.innerHTML=`<div class="auth-page active"><div class="auth-card">
    <div class="eyebrow">BOOK CHICKEN CLUB</div><h1>로그인</h1>
    <p>군번을 입력하면 회원으로 로그인됩니다.</p>
    <form id="loginForm" class="auth-form"><label>군번<input id="loginUsername" autocomplete="username" placeholder="군번 입력" required></label>
    <button class="primary-button" type="submit">로그인</button><p id="loginMessage" class="form-message"></p></form>
  </div></div>`;
  bindLoadingSubmit(document.getElementById('loginForm'), login, '로그인 중...');
}

async function login(e){
  e.preventDefault();
  const input=document.getElementById('loginUsername');
  const msg=document.getElementById('loginMessage');
  const serviceNumber=input.value.trim();
  if(!serviceNumber) return;
  msg.textContent='회원 정보를 확인하는 중...';
  try{
    const response=await fetch(`${API_URL}?action=member&service_number=${encodeURIComponent(serviceNumber)}&_=${Date.now()}`, {cache:'no-store'});
    const result=await response.json();
    if(!result.ok) throw new Error(result.error || '등록되지 않은 군번입니다.');
    setUser({id:result.member.id,name:result.member.name,cohort:result.member.cohort,service_number:serviceNumber,is_admin:result.member.is_admin===true});
    await fetchData();
    navigate('#home');
  }catch(error){
    msg.textContent = error.message || '로그인에 실패했습니다.';
  }
}

async function refreshLoggedInUser(){
  const current=getUser();
  if(!current?.service_number) return;
  try{
    const response=await fetch(`${API_URL}?action=member&service_number=${encodeURIComponent(current.service_number)}&_=${Date.now()}`,{cache:'no-store'});
    const result=await response.json();
    if(result?.ok && result.member){
      setUser({id:result.member.id,name:result.member.name,cohort:result.member.cohort,service_number:current.service_number,is_admin:result.member.is_admin===true});
    }
  }catch(error){
    console.warn('[북치킨클럽] 기존 로그인 정보 갱신 실패',error);
  }
}

async function saveRecord(e){
  e.preventDefault();
  const user=getUser();
  const msg=document.getElementById('recordMessage');
  if(!user){navigate('#login');return;}
  if(!sharedDbAvailable){msg.textContent='공유 DB에 연결된 상태에서만 기록을 저장할 수 있습니다. 먼저 다시 연결해주세요.';return;}
  if(!data.books.length){msg.textContent='등록된 책이 없습니다. 책을 먼저 등록해주세요.';return;}
  const bookId=document.getElementById('recordBook').value;
  const body=document.getElementById('recordContent').value.trim();
  const title=document.getElementById('recordTitle').value.trim();
  const page=document.getElementById('recordPage').value.trim();
  const extract=document.getElementById('recordExtract').value.trim();
  if(!body){msg.textContent='내 생각을 입력해주세요.';return;}
  msg.textContent='저장하는 중...';
  try{
    const response=await fetch(API_URL,{
      method:'POST',
      headers:{'Content-Type':'text/plain;charset=utf-8'},
      body:JSON.stringify({
        action:'addRecord',
        book_id:bookId,
        member_id:user.id,
        record_date:todayKstInput(),
        title:title || `${book(bookId)?.title || '책'} — 독서 기록`,
        page,
        extract,
        body
      })
    });
    const result=await response.json();
    if(!result.ok) throw new Error(result.error || '저장에 실패했습니다.');
    await fetchData();
    msg.textContent='독서 기록을 저장했습니다. 이제 다른 회원도 볼 수 있습니다.';
    document.getElementById('recordContent').value='';
    document.getElementById('recordTitle').value='';
    document.getElementById('recordPage').value='';
    document.getElementById('recordExtract').value='';
  }catch(error){
    msg.textContent=`저장하지 못했습니다: ${error.message || error}`;
  }
}

window.participateBook = participateBook;
window.showEditBookForm = showEditBookForm;
window.showAddMeetingForm = showAddMeetingForm;
window.hideAddMeetingForm = hideAddMeetingForm;
window.downloadBook = downloadBook;
window.filterPosts = filterPosts;
window.copyPostLink = copyPostLink;
window.toggleCommentEdit = toggleCommentEdit;
window.saveCommentEdit = saveCommentEdit;
window.deleteCommentPrompt = deleteCommentPrompt;
window.deletePostPrompt = deletePostPrompt;

function getUser(){
  try{return JSON.parse(localStorage.getItem('bcc_user')||'null');}
  catch(e){return null;}
}
function setUser(user){
  if(user)localStorage.setItem('bcc_user',JSON.stringify(user));
  else localStorage.removeItem('bcc_user');
  updateAuth();
}
function updateAuth(){
  const user=getUser();
  const currentUser=document.getElementById('currentUser');
  const loginLink=document.getElementById('loginLink');
  const logoutButton=document.getElementById('logoutButton');
  if(currentUser){currentUser.hidden=!user;if(user)currentUser.textContent=user.name;}
  if(loginLink)loginLink.hidden=!!user;
  if(logoutButton)logoutButton.hidden=!user;
}

function bookText(id){
  const b=book(id),rs=data.records.filter(r=>r.book===id),ms=data.meetings.filter(m=>m.book===id);
  return `북치킨클럽 - ${b.title}\n========================\n\n책 정보\n--------\n제목: ${b.title}\n저자: ${b.author}\n모임일: ${b.date}\n상태: ${b.status}\n\n참여자\n--------\n${b.participants.map(participantLabel).join('\n')||'(없음)'}\n\n${rs.map(r=>`[${r.author}의 독서 기록]\n------------------------\n작성일: ${r.date}\n제목: ${r.title}\n페이지: ${r.page||'(미입력)'}\n\n[기억에 남은 구절]\n${r.extract||'(미입력)'}\n\n[내 생각]\n${r.body}`).join('\n\n')}\n\n[모임 회의록]\n------------------------\n${ms.map(m=>`${m.date} ${m.title}\n\n${m.body}`).join('\n\n')||'(없음)'}\n`;
}
function download(name,text){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}
function downloadBook(id){const decoded=decodeURIComponent(id);const b=book(decoded);if(b)download(`북치킨클럽_${b.title}.txt`,bookText(b.id));}
function downloadAll(){download('북치킨클럽_전체기록.txt',data.books.map(b=>bookText(b.id)).join('\n\n\n'));}

document.getElementById('menuButton')?.addEventListener('click',()=>document.getElementById('mobileNav')?.classList.toggle('open'));
document.querySelectorAll('[data-route]').forEach(x=>x.addEventListener('click',()=>location.hash=x.dataset.route));
document.getElementById('logoutButton')?.addEventListener('click',()=>{setUser(null);navigate('#home');});
window.addEventListener('hashchange',render);
if('serviceWorker' in navigator) window.addEventListener('load',async()=>{
  try{
    const registration=await navigator.serviceWorker.register(`sw.js?v=${APP_VERSION}`,{updateViaCache:'none'});
    await registration.update();
  }catch(error){
    console.warn('[북치킨클럽] 서비스 워커 업데이트 실패',error);
  }
});

(function initialLoading(){
  if(app) app.innerHTML='<div class="empty loading">공유 DB에서 북치킨클럽 데이터를 불러오는 중...</div>';
})();

(async function init(){
  await refreshLoggedInUser();
  const ok=await fetchData();
  const versionEl=document.getElementById('appVersion');
  if(versionEl) versionEl.textContent=`Google Sheets 공유 DB · v${APP_VERSION}`;
  render();
  showDataErrorIfNeeded(ok);
})();
