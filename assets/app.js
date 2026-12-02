'use strict';
const CONFIG = window.STOCK_CONFIG || {};
const MOCK = CONFIG.mode === 'mock';
const mockAdapter = MOCK ? StockMock.create() : null;
const LIFF_ID = CONFIG.liffId;
const API_URL = CONFIG.usersReadUrl;
const JOBS_API_URL = CONFIG.jobsReadUrl;
const WRITE_API_URL = CONFIG.writeGatewayUrl;
const PHOTO_UPLOAD_API_URL = MOCK ? '' : CONFIG.photoGatewayUrl;
const MEMBER_PROFILE_URL = MOCK ? '' : 'https://oixxsocunhxqqbfrkgts.supabase.co/functions/v1/stock-member-profiles';
const TEAM_API_URL = MOCK ? '' : 'https://oixxsocunhxqqbfrkgts.supabase.co/functions/v1/stock-job-team';
const registrationAllowed = () => MOCK || (CONFIG.mode === 'live' && CONFIG.registrationEnabled === true && safeLink(CONFIG.registrationWriteUrl));
// The installed STK_07 V4 / STK_08 V2 / STK_06 V2 contract is a four-slot
// legacy bridge. It does NOT provide atomic version checks or a request-status API.
// Never advertise those capabilities; use readback and pending-journal safeguards.
const legacyBridgeReady = () => CONFIG.mode === 'live' && CONFIG.writesEnabled === true &&
  CONFIG.fourSlotBridgeEnabled === true && app.jobsLive === true && app.loaded === true &&
  app.recordRead === true && app.partial === false &&
  app.capabilities?.inspectionV2 === true && app.capabilities?.fourSlotBridge === true;
const liveWritesAllowed = () => MOCK || legacyBridgeReady();
let registering = false;
let sessionEpoch = 0;
const DOMAIN = StockDomain;
const isDecided = value => DOMAIN.decided(value);
const selectedProducts = job => DOMAIN.list(job?.affectedProducts?.length ? job.affectedProducts : [job?.product]);
const selectedModels = job => DOMAIN.list(job?.affectedModels?.length ? job.affectedModels : [job?.model]);

const $ = id => document.getElementById(id);
const text = value => String(value ?? '').trim();
const val = id => text($(id)?.value);
const html = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[ch]);
const icon = name => `<svg class="ico sm" aria-hidden="true"><use href="#ic-${name}"></use></svg>`;
const KNOWN_CLAIM_TYPES = ['Quick Report', 'Hotline', 'Yard claim'];
const GROUPS = ['M', 'MU', 'L', 'B', 'RX', 'FGL'];
const SLOTS = StockDomain.slots;
const SUPPORTED_CRITERIA = SLOTS.slice(0, 4); // Microsoft Lists V2 bridge currently supports exactly four slots
const PHOTOS = [1]; // One serial-number evidence photo per inspected vehicle
// Enable only when both write and read flows support inspection deletion.
const ENABLE_DELETE_INSPECTION = true; // Display deletion only if STK_07 advertises supported safe delete workflow.
const MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const STATUS = {
  unknown: 'ไม่ทราบสถานะ', new: 'รอเริ่มตรวจ', progress: 'กำลังดำเนินการ', completed: 'เสร็จแล้ว',
  'waiting-report': 'เสร็จแล้ว', 'report-ready': 'เสร็จแล้ว', closed: 'เสร็จแล้ว'
};
const TITLES = {
  reportpreview: 'Report Preview', home: 'Stock Inspection', choose: 'เลือกงานตรวจ', jobs: 'งานตรวจ', overview: 'Monthly Overview', monthdetail: 'Monthly Overview', reports: 'Reports',
  profile: 'Profile', members: 'สมาชิก', recorddetail: 'ผลตรวจรายคัน', jobdetail: 'รายละเอียดงาน', jobform: 'จัดการงานตรวจ', inspection: 'ผลตรวจรายคัน'
};
const GATES = ['gateLoading', 'gateLogin', 'gateRegister', 'gatePending', 'gateBlocked', 'gateError'];
const TIME_ZONE = 'Asia/Bangkok';
const ymdFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit'
});
const thaiDate = new Intl.DateTimeFormat('th-TH', {
  timeZone: TIME_ZONE, day: 'numeric', month: 'short', year: 'numeric'
});

function dateValue(value) {
  if (!value) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) && !StockDomain.validDate(value.slice(0, 10))) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = Object.fromEntries(ymdFormatter.formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

const app = {
  capabilities: {}, modelMaster: [], modelMasterSource: '', transfers: [], photoAssets: new Map(), vehicleGroup: true,
  ready: false, initializing: false, deleteEnabled: false, member: null, line: null, nickname: '', jobs: [], page: 'home',
  group: '', claimFilter: '', modelFilter: '', jobState: '', claimTypes: KNOWN_CLAIM_TYPES, products: GROUPS, search: '', selected: '', editJob: false, editRecord: '', viewRecord: '',
  stars: new Set(), members: [], membersReady: false, teamAssignments: [], teamReady: false,
  jobsLoading: false, jobsLive: false, recordRead: false, loaded: false, loadError: '', partial: false,
  yearsVisible: 1, jobsLoadedAt: '', month: '', monthFilter: 'all',
  reportJob: '', reportQuery: '', reportFilter: 'all', reportProduct: '', recordFilter: 'all', detailOrigin: 'jobs', detailMessage: null,
  inspectionBaseline: '', busy: false, pending: new Map(), photos: new Map(), uploadDraft: '', dirty: false
};

function safeLink(value) {
  const raw = text(value);
  if (!/^https:\/\//i.test(raw)) return '';
  try {
    const url = new URL(raw);
    return url.hostname && !url.username && !url.password ? raw : '';
  } catch {
    return '';
  }
}

function friendlyMessage(value) {
 const raw=text(value);
 if(!raw)return '';
 if(/(?:คำขอ|บันทึก).*(?:ค้าง|ยังไม่ยืนยัน|รอยืนยัน|ห้ามส่งซ้ำ|ห้ามกดส่งซ้ำ)/i.test(raw))
   return 'ยังตรวจสอบผลบันทึกไม่เสร็จ กรุณากด “ตรวจสอบผลบันทึก” และอย่ากดส่งซ้ำ';
 if(/(?:TOKEN_REQUIRED|INVALID_TOKEN|ID_TOKEN|token expired|unauthorized|expired token|login required|HTTP\s*(?:400|401)|\b401\b)/i.test(raw))
   return 'การเข้าสู่ระบบหมดอายุ กรุณาเข้าสู่ระบบ LINE อีกครั้ง';
 if(/(?:HTTP\s*403|PERMISSION_DENIED|NOT_APPROVED|\b403\b)/i.test(raw))
   return 'บัญชีนี้ยังไม่มีสิทธิ์ใช้งาน กรุณาติดต่อผู้ดูแล';
 if(/(?:HTTP\s*(?:429|500|502|503|504)|network|fetch|timeout|abort|cors)/i.test(raw))
   return 'ไม่สามารถเชื่อมต่อได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง';
 if(/(?:STK[_-]\d+|n8n|Webhook|Graph|SharePoint|Microsoft Lists|\bLists\b|\bFlow\b|\bJSON\b|\bHTTP\b|\bERROR\b|\bBAD_ACTION\b|\bINVALID_INPUT\b|\bWRITE_[A-Z_]+\b|\bUNKNOWN_RESPONSE\b|Supabase|FourSlotBridge|\bETag\b|\bRun History\b|\bExecutions\b)/i.test(raw))
   return 'ยังดำเนินการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง หากยังพบปัญหาให้ติดต่อผู้ดูแล';
 return raw;
}

function gate(which, message = '', error = false) {
  $('accessGate').hidden = false;
  $('appMain').hidden = true;
  GATES.forEach(id => $(id).hidden = id !== which);
  $('gateMessage').textContent = friendlyMessage(message);
  $('gateMessage').className = 'gate-state' + (error ? ' error' : '');
}

async function fetchJson(url, options, timeout = 14000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, { ...options, cache: 'no-store', signal: controller.signal });
    const data = await response.json().catch(error => {
      if (error.name === 'AbortError') throw error;
      return null;
    });
    if (response.status === 401 || response.status === 403) {
      const error = Error(response.status === 401
        ? 'การเข้าสู่ระบบหมดอายุ กรุณาเข้าสู่ระบบ LINE อีกครั้ง'
        : 'บัญชีนี้ยังไม่มีสิทธิ์ใช้งาน กรุณาติดต่อผู้ดูแล');
      error.httpStatus = response.status;
      throw error;
    }
    if (!response.ok) {
      console.warn('Request failed', {status:response.status,details:text(data?.status || data?.message).slice(0,160)});
      const error = Error(response.status === 400
        ? 'เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'
        : 'ไม่สามารถเชื่อมต่อได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง');
      error.httpStatus = response.status;
      throw error;
    }
    if (!data) throw Error('ไม่สามารถโหลดข้อมูลได้ กรุณาลองใหม่อีกครั้ง');
    return data;
  } catch (error) {
    if (error.name === 'AbortError') throw Error('การเชื่อมต่อใช้เวลานานเกินไป');
    if (error instanceof TypeError) throw Error('เครือข่ายไม่พร้อม กรุณาตรวจสอบอินเทอร์เน็ต');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function idToken() {
  const token = app.ready && window.liff?.isLoggedIn() && liff.getIDToken();
  if (!token) {const error=Error('กรุณาเข้าสู่ระบบ LINE ใหม่');error.sessionExpired=true;throw error;}
  return token;
}

async function post(url, action, values = {}, timeout) {
  const read = ['status', 'jobs', 'requestStatus', 'modelMaster'].includes(action);
  if (!read && !(action==='register'?registrationAllowed():liveWritesAllowed())) throw Error('ยังบันทึกไม่ได้ กรุณาโหลดข้อมูลใหม่แล้วลองอีกครั้ง');
  if (!read && action !== 'register' && CONFIG.fourSlotBridgeEnabled === true && !MOCK) {
    const payload = values?.payload || {};
    const criteria = Array.isArray(payload.criteria) ? payload.criteria : [];
    if (criteria.length > 4 || criteria.some(c => Number(c.slot) > 4 || Number(c.slot) < 1) ||
        Object.keys(payload).some(k => /^result(?:[5-9]|1[0-9]|20)(?:Criteria)?$/.test(k) && text(payload[k])))
      throw Error('เพิ่มเกณฑ์ตรวจได้ไม่เกิน 4 ข้อ กรุณาปรับก่อนบันทึก');
    if (action === 'saveInspection' && (!criteria.length || Number(payload.schemaVersion) !== 2))
      throw Error('ข้อมูลการตรวจไม่ตรงกับงานล่าสุด กรุณาเปิดงานใหม่อีกครั้ง');
  }
  if (MOCK) { await delay(120); return mockAdapter.request(action, values); }
  if (!safeLink(url)) throw Error('ยังไม่ตั้งค่าบริการที่ได้รับอนุญาต');
  return fetchJson(url, {
    method: 'POST', headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ ...values, action, idToken: idToken() })
  }, timeout);
}

async function checkAccess() {
  if (app.busy) return;
  if (!app.ready) return init();
  if (!MOCK && !liff.isLoggedIn()) {
    resetSession();
    return gate('gateLogin');
  }
  gate('gateLoading', 'กำลังตรวจสอบบัญชี');
  try {
    const data = await post(API_URL, 'status');
    if (data.registered && text(data.accessStatus).toLowerCase() === 'approved') {
      openApp(data);
      return;
    }
    resetSession();
    if (data.registered) return gate(text(data.accessStatus).toLowerCase() === 'pending' ? 'gatePending' : 'gateBlocked');
    if (data.status === 'NOT_REGISTERED') {
      $('gateRegisterButton').disabled = !registrationAllowed();
      return gate('gateRegister', registrationAllowed() ? '' : 'ยังไม่เปิดระบบลงทะเบียนจริง');
    }
    if (['TOKEN_REQUIRED','INVALID_TOKEN','TOKEN_EXPIRED','UNAUTHORIZED'].includes(text(data.status).toUpperCase())) {
      const error=Error('กรุณาเข้าสู่ระบบ LINE ใหม่');error.sessionExpired=true;throw error;
    }
    throw Error(friendlyMessage(data.message || 'เข้าสู่ระบบไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'));
  } catch (error) {
    console.warn('Login check failed', error);
    if (!MOCK && (error.sessionExpired || [400,401].includes(error.httpStatus))) {
      try { if(liff.isLoggedIn())liff.logout(); } catch(e) { console.warn('LINE logout failed',e); }
      resetSession();
      return gate('gateLogin','กรุณาเข้าสู่ระบบ LINE อีกครั้ง',true);
    }
    if (error.httpStatus === 403) {
      resetSession();
      return gate('gateBlocked','บัญชีนี้ยังไม่มีสิทธิ์ใช้งาน กรุณาติดต่อผู้ดูแล',true);
    }
    gate('gateError','เข้าสู่ระบบไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',true);
  }
}

function loginLine() {
  if (MOCK) return checkAccess();
  if (!app.ready) return init();
  if (liff.isLoggedIn()) return checkAccess();
  liff.login({ redirectUri: location.origin + location.pathname });
}

function resetSession() {
  sessionEpoch++;
  StockQR.stop();
  clearPhotoDraft();
  Object.assign(app, {
    member: null, jobs: [], members: [], membersReady: false, teamAssignments: [], teamReady: false, jobsLive: false, loaded: false, recordRead: false, partial: false, loadError: '',
    selected: '', editJob: false, editRecord: '', deleteEnabled: false, inspectionBaseline: '', jobsLoading: false, photoAssets: new Map(),
    detailMessage: null, dirty: false, busy: false, group: '', claimFilter: '', search: '', stars: new Set(),
    claimTypes: KNOWN_CLAIM_TYPES, products: GROUPS, month: '', monthFilter: 'all', yearsVisible: 1, jobsLoadedAt: ''
  });
  app.pending.clear();
}

async function logoutLine() {
  if (app.busy) return;
  if (!await confirmAction('ยืนยันการออกจากระบบ', 'ต้องการออกจากระบบตรวจสต็อกบนอุปกรณ์นี้หรือไม่', 'ออกจากระบบ', 'danger')) return;
  if (!MOCK && app.ready && liff.isLoggedIn()) liff.logout();
  resetSession();
  app.line = null;
  $('gateAvatar').hidden = true;
  $('gateAvatar').removeAttribute('src');
  $('gateDisplayName').textContent = 'สมาชิก LINE';
  gate('gateLogin', 'ออกจากระบบแล้ว');
}

async function register(event) {
  event.preventDefault();
  if (registering) return;
  if (!registrationAllowed()) return gate('gateRegister', 'ยังไม่เปิดระบบลงทะเบียนจริง', true);
  const fullName = val('gateFullName'), nickname = val('gateNickName');
  if (!fullName || !nickname) {
    gate('gateRegister', 'กรุณากรอกชื่อและชื่อเล่น', true);
    return;
  }
  registering = true;
  $('gateRegisterButton').disabled = true;
  try {
    const data = await post(CONFIG.registrationWriteUrl, 'register', { fullName, nickname });
    if (['REGISTRATION_SUBMITTED', 'REGISTRATION_REQUEST_ACCEPTED'].includes(data.status)) {
      $('gateRegisterForm').reset();
      gate('gatePending', 'ส่งคำขอแล้ว');
    } else if (data.registered) await checkAccess();
    else throw Error(friendlyMessage(data.message || 'ส่งคำขอไม่สำเร็จ กรุณาลองอีกครั้ง'));
  } catch (error) {
    console.warn('Registration failed',error);
    gate('gateRegister', friendlyMessage(error.message), true);
  } finally {
    registering = false;
    $('gateRegisterButton').disabled = false;
  }
}

function renameProfile(nickname) {
  const display = text(nickname) || text(app.member?.nickname) || text(app.line?.displayName) || 'สมาชิก';
  app.nickname = display;
  for (const id of ['topName', 'profileName', 'greetingName']) $(id).textContent = display;
  for (const id of ['topAvatarFallback', 'profileFallback', 'greetingAvatarFallback']) $(id).textContent = Array.from(display)[0];
  $('memberFullName').textContent = app.member?.displayName || app.member?.fullName || display;
}

function setAvatar(imageId, fallbackId, url) {
  const img = $(imageId);
  img.hidden = !url;
  if (fallbackId) $(fallbackId).hidden = !!url;
  if (url) img.src = url;
  else img.removeAttribute('src');
}

function openApp(member) {
  app.member = member;
  app.stars = readStars();
  restorePending();
  restoreTransfers();
  purgeExpiredDrafts();
  app.jobsLoading = false;
  $('accessGate').hidden = true;
  $('appMain').hidden = false;
  renameProfile(member.nickname);
  $('memberRole').textContent = member.role || 'Inspector';
  const avatar = safeLink(member.avatarUrl || app.line?.pictureUrl);
  setAvatar('topAvatar', 'topAvatarFallback', avatar);
  setAvatar('greetingAvatar', 'greetingAvatarFallback', avatar);
  setAvatar('profileAvatar', 'profileFallback', avatar);
  navigate('home');
  loadJobs();
}

function normalStatus(value) {
  const status = text(value).toLowerCase().replace(/[\s_]+/g, '-');
  if (['in-progress', 'selected', 'รอดำเนินการ', 'กำลังดำเนินการ', 'กำลังตรวจ'].includes(status)) return 'progress';
  if (status === 'รอเริ่มตรวจ') return 'new';
  if (['deleted','ลบออก','archived','archive'].includes(status)) return 'deleted';
  return Object.hasOwn(STATUS, status) ? status : 'unknown';
}

function photoSlots(record) {
  const urls = PHOTOS.map(slot => safeLink(record['photoUrl' + slot]));
  const photos = Array.isArray(record.photos) ? record.photos : [];
  for (const [index, photo] of photos.entries()) {
    const inferred = text(photo?.label || photo?.name).match(/([1-3])\s*$/)?.[1];
    const slot = Number(photo?.slot || inferred || index + 1);
    if (PHOTOS.includes(slot)) urls[slot - 1] ||= safeLink(photo?.url || photo);
  }
  return urls;
}

async function photoRequest(body,timeout=45000){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
 try{
  const response=await fetch(PHOTO_UPLOAD_API_URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,idToken:idToken()}),signal:controller.signal,cache:'no-store'});
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data||data.status==='ERROR'){console.warn('Image service failed',{status:response.status,code:data?.status});const error=Error(response.status===403?'ตรวจสอบสิทธิ์หรือข้อมูลงานไม่ได้':response.status===413?'รูปมีขนาดหรือรูปแบบไม่ถูกต้อง':response.status===409?'งานนี้ไม่สามารถแก้ไขรูปได้':'จัดการรูปภาพไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');error.httpStatus=response.status;if(data?.message==='LINE verification failed'||data?.message==='Invalid LINE token'||data?.message==='LINE identity mismatch')error.message='เซสชัน LINE ไม่ผ่าน กรุณาเข้าสู่ระบบใหม่';throw error}
  return data;
 }finally{clearTimeout(timer)}
}
// Private Supabase photos overlay the existing Microsoft Lists job/record data.
const photoRequests = new Map();
const activePhotoUploads = new Set();
function overlayPhotos(job){
 const cached=app.photoAssets.get(job.id);if(!cached||Date.now()-cached.loadedAt>12*60*1000)return job;
 for(const p of cached.rows){
  if(p.photoType==='JOB_OK')job.okPictureUrl=p.url;
  else if(p.photoType==='JOB_NG')job.ngPictureUrl=p.url;
  else if(p.photoType==='JOB_METHOD')job.methodPictureUrl=p.url;
  else if(p.photoType==='SERIAL'){const rec=job.records.find(r=>Number(r.sharePointItemId)===p.itemId);if(rec)rec.photoSlots[0]=p.url}
 }
 return job;
}
async function loadJobPhotos(key,refresh=false){
 if(!key||!PHOTO_UPLOAD_API_URL||MOCK||!app.member)return null;
 const cached=app.photoAssets.get(key);if(!refresh&&cached&&Date.now()-cached.loadedAt<10*60*1000)return cached;
 if(photoRequests.has(key))return photoRequests.get(key);
 const job=findJob(key);if(!job)return null;
 const epoch=sessionEpoch;
 const work=(async()=>{
  const data=await photoRequest({action:'list',jobKey:key},90000);
  if(data.status!=='OK'||!Array.isArray(data.photos))throw Error('ยังโหลดรูปภาพไม่ได้ กรุณาลองใหม่อีกครั้ง');
  if(epoch!==sessionEpoch)return null;
  const rows=data.photos.map(p=>({...p,itemId:Number(p.itemId),photoType:text(p.photoType).toUpperCase()})).filter(p=>Number.isSafeInteger(p.itemId)&&p.itemId>0&&['SERIAL','JOB_OK','JOB_NG','JOB_METHOD'].includes(p.photoType)&&safeLink(p.url));
  const index={loadedAt:Date.now(),rows};app.photoAssets.set(key,index);const current=findJob(key);if(current)overlayPhotos(current);
  if(['jobdetail','recorddetail','reportpreview'].includes(app.page)&&(app.selected===key||app.reportJob===key))renderCurrent();
  return index;
 })();
 photoRequests.set(key,work);try{return await work}finally{if(photoRequests.get(key)===work)photoRequests.delete(key)}
}
function loadVisiblePhotos(page){
 const key=page==='reportpreview'?app.reportJob:app.selected;
 if(key&&['jobdetail','recorddetail','inspection','jobform','reportpreview'].includes(page))
  loadJobPhotos(key).catch(e=>console.warn('Photo read unavailable',e.message));
}
async function memberProfileRequest(values,timeout=45000) {
  if(!MEMBER_PROFILE_URL||!app.member||MOCK)throw Error('ยังไม่พร้อมเปลี่ยนรูปโปรไฟล์');
  return fetchJson(MEMBER_PROFILE_URL,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({...values,idToken:idToken()})},timeout);
}
function applyMemberProfileUrls(rows) {
  if(!Array.isArray(rows))return;
  const map=new Map(rows.filter(item=>/^U[0-9a-f]{32}$/i.test(text(item.userId)) && safeLink(item.avatarUrl))
    .map(item=>[text(item.userId),safeLink(item.avatarUrl)]));
  for(const person of app.members)person.avatarUrl=map.get(person.userId)||person.avatarUrl||'';
  const me=app.members.find(person=>person.userId===app.line?.userId);
  const selected=map.get(text(app.line?.userId)) || me?.avatarUrl || safeLink(app.line?.pictureUrl);
  for(const [img,fallback] of [['topAvatar','topAvatarFallback'],['profileAvatar','profileFallback'],['greetingAvatar','greetingAvatarFallback']])
    setAvatar(img,fallback,selected);
  if(app.page==='members')renderMembers();
}
async function loadMemberProfiles(){
 const epoch=sessionEpoch;
 if(MOCK||!app.member||!MEMBER_PROFILE_URL)return;
 const data=await memberProfileRequest({action:'list'},25000);
 if(epoch!==sessionEpoch || !app.member)return;
 if(data.status!=='OK'||!Array.isArray(data.profiles))throw Error('ยังโหลดรูปสมาชิกไม่ได้');
 applyMemberProfileUrls(data.profiles);
}
async function uploadMemberProfile(file){
 if(!file || app.busy)return;
 if(!/^image\//.test(file.type)||file.size>10*1024*1024)return showFeedback('กรุณาเลือกรูปขนาดไม่เกิน 10 MB','warning');
 const state=$('profilePhotoStatus'); if(state)state.textContent='กำลังบันทึกรูปโปรไฟล์…';
 const button=$('profilePhotoSelect');if(button)button.disabled=true;
 try{
   const bitmap=await createImageBitmap(file);
   const canvas=document.createElement('canvas'),scale=Math.min(1,512/Math.max(bitmap.width,bitmap.height));
   canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
   const ctx=canvas.getContext('2d');if(!ctx)throw Error('เปิดรูปไม่ได้');
   ctx.fillStyle='#FFFFFF';ctx.fillRect(0,0,canvas.width,canvas.height);
   ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close?.();
   const jpeg=canvas.toDataURL('image/jpeg',0.86).split(',')[1];
   const result=await memberProfileRequest({action:'upload',fileBase64:jpeg},45000);
   if(result.status!=='OK')throw Error('ยังบันทึกรูปไม่ได้');
   applyMemberProfileUrls(result.profiles);
   if(state)state.textContent='เปลี่ยนรูปโปรไฟล์เรียบร้อยแล้ว';
 }catch(error){console.warn('Profile upload failed',error);if(state)state.textContent='เปลี่ยนรูปไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'}
 finally{if(button)button.disabled=false}
}
async function teamRequest(payload,timeout=22000){
 if(MOCK)return {status:'OK',assignments:[]};
 return fetchJson(TEAM_API_URL,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...payload,idToken:idToken()})},timeout);
}
async function loadTeamAssignments(){
 if(!app.member||!app.jobsLive)return;
 const epoch=sessionEpoch;
 const data=await teamRequest({action:'list'});
 if(epoch!==sessionEpoch||!app.member)return;
 if(data.status!=='OK'||!Array.isArray(data.assignments))throw Error('อ่านทีมตรวจไม่สำเร็จ');
 teamSelfAttempted.clear();
 app.teamAssignments=data.assignments.filter(x=>x&&text(x.jobKey)&&/^U[0-9a-f]{32}$/i.test(text(x.userId)));
 app.teamReady=true;
 if(['jobdetail','home','overview','reports'].includes(app.page))renderCurrent();
}
function teamIds(job){return app.teamAssignments.filter(x=>x.jobKey===job.id).map(x=>x.userId)}
function myJobs(){
 const myId=text(app.line?.userId),name=memberName();
 return selectedJobs().filter(job=>teamIds(job).includes(myId) || (name && job.startedBy===name) ||
  liveRecords(job).some(record=>text(record.inspector||record.checkedBy)===name));
}
function renderMyJobs(){
 const jobs=myJobs().sort((a,b)=>Number(b.status==='progress')-Number(a.status==='progress')||text(b.updated).localeCompare(text(a.updated)));
 $('myJobsCount').textContent=jobs.length+' งาน';
 $('myJobsGrid').innerHTML=jobs.length?jobs.map(jobCard).join(''):'<p class="empty">ยังไม่มีงานที่ได้รับมอบหมายหรือเริ่มตรวจเอง</p>';
}
const teamSelfPending=new Set(),teamSelfAttempted=new Set();
function renderJobTeam(job){
 if(!app.membersReady)return '';
 const myId=text(app.line?.userId),ids=teamIds(job),active=job.status==='progress';
 const assigned=app.members.filter(p=>p.userId!==myId&&ids.includes(p.userId));
 const memberAvatar=p=>p.avatarUrl?'<img class="team-photo" src="'+html(p.avatarUrl)+'" alt="">':'<span class="team-photo team-photo-initial">'+html(Array.from(p.fullName)[0]||'?')+'</span>';
 const self=Boolean(myId&&ids.includes(myId));
 const choices=app.members.filter(p=>p.userId!==myId);
 const picker=active?'<details class="team-manage" '+(app.teamPickerJob===job.id?'open':'')+' data-team-picker><summary class="btn secondary sm">'+icon('plus')+' เพิ่มสมาชิก</summary><div style="margin-top:12px"><input type="search" data-team-search placeholder="ค้นหาชื่อสมาชิก" aria-label="ค้นหาชื่อสมาชิก" style="width:100%;margin-bottom:10px" value="'+html(app.teamPickerJob===job.id?app.teamSearch||'':'')+'"><div class="team-select-list">'+choices.map(p=>'<label class="team-choice" data-team-choice data-team-name="'+html(p.fullName.toLowerCase())+'" '+(app.teamPickerJob===job.id&&app.teamSearch&&!p.fullName.toLowerCase().includes(app.teamSearch.toLowerCase())?'hidden style="display:none"':'')+'>'+memberAvatar(p)+'<span>'+html(p.fullName)+'</span><input type="checkbox" data-team-member="'+html(p.userId)+'" '+(ids.includes(p.userId)?'checked':'')+' aria-label="มอบหมายงานให้ '+html(p.fullName)+'"></label>').join('')+(choices.length?'':'<p class="hint">ยังไม่มีสมาชิกคนอื่น</p>')+'</div></div></details>':'';
 if(active&&app.teamReady&&myId&&!self&&app.members.some(p=>p.userId===myId)){
  const key=sessionEpoch+':'+job.id+':'+myId;
  if(!teamSelfAttempted.has(key)){teamSelfAttempted.add(key);Promise.resolve().then(()=>ensureSelfTeam(job.id,key));}
 }
 return '<section class="panel job-team-panel"><div class="panel-head"><h2>'+icon('users')+' ทีมตรวจงานนี้</h2><span class="muted">'+(assigned.length+Number(self))+' คน</span></div>'+
 (active||self?'<div class="team-select-list"><label class="team-choice">'+memberAvatar(app.members.find(p=>p.userId===myId)||{fullName:memberName()||'คุณ'})+'<span>'+html(memberName()||'คุณ')+(self?'':' <small class="muted">กำลังยืนยันสมาชิก</small>')+'</span><input type="checkbox" checked disabled aria-label="สมาชิกบัญชีปัจจุบัน ไม่สามารถนำออกได้"></label></div>':'')+
 (assigned.length?'<div class="job-team-list">'+assigned.map(p=>'<span class="team-person">'+memberAvatar(p)+'<span>'+html(p.fullName)+'</span></span>').join('')+'</div>':'')+picker+'</section>';
}
async function ensureSelfTeam(jobId,key){
 const epoch=sessionEpoch,myId=text(app.line?.userId),job=findJob(jobId);
 if(!job||job.status!=='progress'||app.selected!==jobId||!myId||teamIds(job).includes(myId)||teamSelfPending.has(key))return;
 teamSelfPending.add(key);
 try{
  const data=await teamRequest({action:'assign',jobKey:jobId,memberId:myId,enabled:true},30000);
  if(epoch!==sessionEpoch)return;
  if(data.status!=='OK'||!Array.isArray(data.assignments))throw Error('Team assignment failed');
  app.teamAssignments=data.assignments;app.teamReady=true;
  if(app.page==='jobdetail'&&app.selected===jobId)renderDetail();
 }catch(e){if(epoch===sessionEpoch){console.warn('Automatic team assignment failed',e);showFeedback('เพิ่มตัวเองเข้าทีมอัตโนมัติไม่สำเร็จ กรุณารีเฟรชงาน','warning');}}
 finally{teamSelfPending.delete(key);}
}
async function assignJobMember(input){
 const job=findJob(),memberId=text(input.dataset.teamMember);if(!job||job.status!=='progress'||memberId===text(app.line?.userId)||!app.members.some(p=>p.userId===memberId))return;
 const enabled=input.checked,epoch=sessionEpoch;input.disabled=true;
 try{
  const data=await teamRequest({action:'assign',jobKey:job.id,memberId,enabled},30000);
  if(epoch!==sessionEpoch)return;
  if(data.status!=='OK'||!Array.isArray(data.assignments))throw Error('ไม่สามารถบันทึกทีมตรวจได้');
  app.teamAssignments=data.assignments;app.teamReady=true;
  if(app.page==='jobdetail'&&app.selected===job.id){app.teamPickerJob=job.id;renderDetail();showFeedback('อัปเดตทีมตรวจเรียบร้อยแล้ว · สมาชิกจะเห็นงานเมื่อรีเฟรช','success');}
 }catch(error){console.warn('Assign inspection team failed',error);input.checked=!enabled;input.disabled=false;showFeedback('เพิ่มหรือเอาสมาชิกออกไม่ได้ กรุณาลองใหม่อีกครั้ง','warning')}
}
document.addEventListener('input',event=>{
 if(!event.target.matches('[data-team-search]'))return;
 app.teamPickerJob=app.selected;app.teamSearch=event.target.value;
 const q=app.teamSearch.trim().toLowerCase();
 for(const row of event.target.closest('[data-team-picker]').querySelectorAll('[data-team-choice]')){const hide=!row.dataset.teamName.includes(q);row.hidden=hide;row.style.display=hide?'none':'';}
});
document.addEventListener('toggle',event=>{
 const el=event.target;if(!el.matches?.('[data-team-picker]')||!el.isConnected)return;
 if(el.open){if(app.teamPickerJob!==app.selected)app.teamSearch='';app.teamPickerJob=app.selected;}else if(app.teamPickerJob===app.selected){app.teamPickerJob='';app.teamSearch='';}
},true);
function normalizeJob(job) {
  job = StockDomain.normalizeFields(job, 'job');
  const metadata = decodeJobNotes(job.notes);
  const rawClaim = text(job.claimType);
  const sourceProduct = text(job.product || job.sourceSheet).replace(/^Claim[-_]/i, '').toUpperCase();
  const legacyProduct = rawClaim.replace(/^Claim[-_]/i, '').toUpperCase();
  const claimAsProduct = GROUPS.includes(legacyProduct);
  const records = (Array.isArray(job.records) ? job.records : [])
    .filter(Boolean).map(record => StockDomain.normalizeFields(record, 'record'))
    .map((record, index) => ({
      ...record, ...Object.fromEntries(DOMAIN.criteria(job, record).map(c => ['result'+c.slot, DOMAIN.result(record,c)])), id: text(record.id || record.sharePointItemId || record.serial || 'missing-record-' + index),
      serial: text(record.serial), checkedAt: record.checkedAt || record.inspectionDate,
      note: record.note ?? record.remarks ?? '',
      deleted: record.deleted === true || /^(true|1|yes|deleted)$/i.test(text(record.deleted)),
      photoSlots: photoSlots(record), legacyPhotoUrl1: safeLink(record.photoUrl1)
    }));
  const mappedStatus = normalStatus(job.status);
  const status = mappedStatus === 'new' && normalStatus(job.jobStatusRaw) === 'progress' ? 'progress' : mappedStatus;
  const url = safeLink(job.reportUrl);
  const reportState = url && isWaiting(status) ? 'report-ready' :
    !url && status === 'report-ready' ? 'waiting-report' : status;
  const normalized = {
    ...job, legacyPhotoUrls: {okPictureUrl:safeLink(job.okPictureUrl),ngPictureUrl:safeLink(job.ngPictureUrl),methodPictureUrl:safeLink(job.methodPictureUrl)}, id: text(job.id), sharePointItemId: text(job.sharePointItemId),
    title: text(job.title || job.problem) || 'งานตรวจสต็อก',
    ...metadata,
    docNo2: metadata.manualDocNo2 || text(job.docNo2 || job.DocNo2),
    startedBy: text(job.startedBy || job.selectedBy) || metadata.startedBy,
    startedAt: dateValue(job.startedAt) || metadata.startedAt,
    product: sourceProduct || (claimAsProduct ? legacyProduct : ''),
    claimCategory: claimCategory(job.claimCategory || job.claimReportType || metadata.claimCategory || (!claimAsProduct ? rawClaim : '')),
    model: text(job.model), affectedModels: job.affectedModels?.length ? job.affectedModels : DOMAIN.list([job.model]),
    affectedProducts: job.affectedProducts?.length ? job.affectedProducts : DOMAIN.list([sourceProduct || legacyProduct]), status: reportState, records
  };
  return overlayPhotos(normalized);
}

function sortJobs(a, b) {
  const groupOrder = key => GROUPS.includes(key) ? GROUPS.indexOf(key) : GROUPS.length;
  return groupOrder(a.product) - groupOrder(b.product) || text(b.updated).localeCompare(text(a.updated));
}

async function readJobs(timeout) {
  const data = await StockAdapter.readPages(cursor => post(JOBS_API_URL, 'jobs', { cursor }, timeout ?? 35000));
  return data;
}

function applyJobs(data) {
  app.capabilities = data.capabilities || {};
  app.modelMaster = Array.isArray(data.modelMaster) ? data.modelMaster.filter(row => row && text(row.product) && text(row.model)).map(row => ({product:text(row.product),model:text(row.model)})) : [];
  app.modelMasterSource = text(data.modelMasterSource);
  const normalized = data.jobs.filter(Boolean).map(normalizeJob);
  // An explicit deleted state with both identifiers proves archive completion.
  if(data.status==='OK'&&!data.partial){
    const resolved=[];
    for(const [scope,pending] of app.pending){
      if(pending.descriptor.action==='archiveJob' && normalized.filter(job=>operationIdentity(pending.descriptor,job)).length===1){
        resolved.push([scope,pending]);app.pending.delete(scope);
      }
    }
    if(resolved.length&&!persistPending())for(const [scope,pending] of resolved)app.pending.set(scope,pending);
  }
  // Soft-deleted jobs remain in Lists but are hidden from every workspace.
  app.jobs = normalized.filter(job => job.id && job.status !== 'deleted').sort(sortJobs);
  app.membersReady = Array.isArray(data.members);
  app.members = app.membersReady ? data.members.filter(person=>person && /^U[0-9a-f]{32}$/i.test(text(person.userId)) && text(person.fullName)).map(person=>({
    userId:text(person.userId),fullName:text(person.fullName),nickname:text(person.nickname),role:text(person.role),avatarUrl:safeLink(person.avatarUrl)
  })) : [];
  const self = app.members.find(person=>person.userId===app.line?.userId);
  if(self){
    // Prefer a saved, centralized profile photograph over a LINE snapshot.
    const avatar=self.avatarUrl||safeLink(app.line?.pictureUrl);
    for(const [img,fallback] of [['topAvatar','topAvatarFallback'],['profileAvatar','profileFallback'],['greetingAvatar','greetingAvatarFallback']])setAvatar(img,fallback,avatar);
    $('memberFullName').textContent=self.fullName;
  }
  const listChoices = data.choices?.claimCategory ?? data.choices?.claimType ?? data.claimCategories;
  const categories = Array.isArray(listChoices) ? listChoices.map(claimCategory).filter(Boolean) : [];
  app.claimTypes = [...new Set([...KNOWN_CLAIM_TYPES, ...categories, ...app.jobs.map(job => job.claimCategory)].filter(Boolean))];
  const suppliedProducts = data.choices?.product;
  const products = Array.isArray(suppliedProducts) ? suppliedProducts.map(choice =>
    text(choice?.value || choice?.label || choice).toUpperCase()).filter(Boolean) : [];
  app.products = [...new Set(products.length ? products :
    [...GROUPS, ...app.jobs.map(job => job.product).filter(Boolean)])];
  const systemDate = dateValue(data.systemCreatedAt);
  $('systemDateRow').hidden = !systemDate;
  $('systemDate').textContent = systemDate ? niceDate(systemDate) : '';
  app.jobsLive = true;
  app.loaded = true;
  app.jobsLoadedAt = new Date().toISOString();
  app.partial = !!data.partial || data.jobs.some(job => !job) || normalized.some(job => (job.criteria || []).length > SLOTS.length || new Set((job.criteria || []).map(c => c.id)).size !== (job.criteria || []).length || new Set((job.criteria||[]).map(c=>c.slot)).size !== (job.criteria||[]).length || (job.criteria||[]).some(c=>!SLOTS.includes(c.slot)||!c.label));
  app.deleteEnabled = ENABLE_DELETE_INSPECTION; // Show the delete control; validate live data and record ownership on click.
  app.lastReadSource = text(data.source);
  app.recordRead = /STK_Inspections/i.test(app.lastReadSource) || app.jobs.some(job => job.records.length > 0);
  if (!MOCK) $('environmentBanner').textContent = liveWritesAllowed()
    ? 'พร้อมบันทึกผลการตรวจ'
    : 'กำลังตรวจสอบข้อมูล · กรุณารีเฟรชหากยังบันทึกไม่ได้';
  syncFormControls();
  app.loadError = '';
  if (text(data.memberNickname)) renameProfile(data.memberNickname);
  renderCurrent();
}

async function loadJobs() {
  if (!app.member || app.jobsLoading || app.busy) return;
  const member = app.member, epoch = sessionEpoch;
  app.jobsLoading = true;
  app.loadError = '';
  showReadState();
  try {
    const data = await readJobs();
    if (member === app.member && epoch === sessionEpoch) {
      applyJobs(data);
      loadMemberProfiles().catch(error=>console.warn('Profile photos unavailable',error));
      loadTeamAssignments().catch(error=>console.warn('Team assignments unavailable',error));
    }
  } catch (error) {
    if (member === app.member && epoch === sessionEpoch) {
      app.loadError = error.message;
      app.jobsLive = false;
      renderCurrent();
    }
  } finally {
    if (member === app.member && epoch === sessionEpoch) {
      app.jobsLoading = false;
      renderCurrent();
    }
  }
}

function showReadState() {
  if (isForm(app.page) && $('formRefresh')) $('formRefresh').hidden = app.jobsLive || app.jobsLoading || app.busy;
  const message = app.jobsLoading ? 'กำลังโหลดรายการงาน…' : app.loadError
    ? (app.loaded ? 'รีเฟรชไม่สำเร็จ กำลังแสดงข้อมูลล่าสุดที่เคยโหลด' : 'โหลดรายการงานไม่สำเร็จ')
    : app.partial ? 'ข้อมูลที่โหลดมาอาจยังไม่ครบ' : '';
  for (const id of ['homeLiveBanner', 'jobsLiveBanner', 'chooseLiveBanner', 'overviewLiveBanner', 'reportsLiveBanner']) {
    const el = $(id);
    el.hidden = !message;
    el.className = 'notice' + (app.loadError ? ' error' : app.partial ? ' warning' : '');
    el.firstElementChild.textContent = message;
    el.lastElementChild.hidden = !app.loadError;
  }
  for (const button of document.querySelectorAll('[data-action="refresh-jobs"]')) {
    button.disabled = app.jobsLoading || app.busy;
  }
}

const findJob = (key = app.selected) => app.jobs.find(job => job.id === key);
const liveRecords = job => job.records.filter(record => !record.deleted);
const isWaiting = status => ['completed', 'waiting-report'].includes(status);
const isDone = status => ['report-ready', 'closed'].includes(status);
const finished = job => isWaiting(job.status) || isDone(job.status);
const resultCode = value => text(value).toUpperCase();
const checkedResult = isDecided;

function effectiveResult(record) {
  const results = SLOTS.map(slot => resultCode(record['result' + slot]));
  if (results.includes('NG')) return 'NG';
  if (results.includes('OK')) return 'OK';
  return ['NG', 'OK'].find(code => [record.result, record.overallResult].some(value => resultCode(value) === code)) || '';
}

const statusBadge = status => `<span class="status ${html(status)}">${html(STATUS[status])}</span>`;
const resultBadge = result => ['OK', 'NG'].includes(result)
  ? `<span class="result-tag ${result.toLowerCase()}">${result}</span>` : '<span class="result-tag">กำลังดำเนินการ</span>';
const numberText = value => app.loaded ? value : '—';
const blank = message => !app.loaded && !app.loadError ? '<div class="skeleton" role="status" aria-label="กำลังโหลดข้อมูล"></div>' : `<p class="empty">${html(app.loaded ? message :
  app.loadError ? 'แตะลองอีกครั้งเพื่อโหลดข้อมูล' : 'กำลังโหลดข้อมูล…')}</p>`;
const niceDate = value => dateValue(value) ? thaiDate.format(new Date(value)) : '—';
const groupLabel = job => [selectedProducts(job).join(', '), selectedModels(job).join(', ')].filter(Boolean).join(' · ');
const claimNumber = job => text(job.docNo2 || job.id);
const reportLink = job => safeLink(job.reportUrl);

function setPressed(container, field, value) {
  for (const button of container.querySelectorAll('[data-' + field + ']')) {
    const active = button.getAttribute('data-' + field) === value;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }
}

function selectedJobs() {
  // The jobs workspace and reports include only jobs explicitly started by inspection staff.
  return app.jobs.filter(job => !['new','unknown','deleted'].includes(job.status));
}
function activeJobs() {
  return selectedJobs().filter(job => job.status === 'progress');
}

function memberName() {
  return text(app.member?.fullName || app.member?.displayName || app.nickname);
}

function starKey() {
  const member = app.member;
  return 'stock-stars:' + CONFIG.mode + ':' + text(app.line?.userId || member?.userId || member?.id || memberName());
}

function readStars() {
  try {
    const stored = JSON.parse(localStorage.getItem(starKey()) || '[]');
    return new Set(Array.isArray(stored) ? stored.filter(id => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

function toggleStar(id) {
  if (findJob(id)?.status !== 'progress') return;
  if (app.stars.has(id)) app.stars.delete(id);
  else app.stars.add(id);
  try { localStorage.setItem(starKey(), JSON.stringify([...app.stars])); } catch { /* Session still works. */ }
  renderCurrent();
}

function starButton(job) {
  const starred = app.stars.has(job.id);
  const label = (starred ? 'เอาดาวออกจาก ' : 'ติดดาว ') + job.title;
  return `<button class="icon-btn star-button" type="button" data-star-job="${html(job.id)}"
    aria-label="${html(label)}" title="${html(label)}" aria-pressed="${starred}">${icon('star')}</button>`;
}

function jobCard(job) {
  const active = job.status === 'progress';
  const records = liveRecords(job);
  const pending = records.filter(record => !vehicleInspection(job, record).complete).length;
  const count = records.length - pending;
  const target = Number(job.targetUnits);
  const progress = target > 0 ? count + ' / ' + target : String(count);
  return `<article class="job-entry${active ? ' active-work' : ''}${app.stars.has(job.id) && active ? ' starred' : ''}">
    <button class="job-tile" type="button" data-job="${html(job.id)}">
      <span class="tile-top"><span class="tile-model">${html(groupLabel(job))}</span>${active ? '' : statusBadge(job.status)}</span>
      <span class="tile-title">${html(job.title)}</span><span class="tile-desc">${jobClassification(job)}</span>
      <span class="tile-desc">${html([job.claimCategory, 'DocNo2: '+(job.docNo2||'—')].filter(Boolean).join(' · '))}</span>
      ${active ? `<span class="tile-meta"><span>ตรวจแล้ว <strong>${progress}</strong> คัน</span>
        ${pending ? `<span class="pending-count">กำลังดำเนินการ ${pending} คัน</span>` : ''}</span>` : ''}
    </button>${active ? starButton(job) : ''}</article>`;
}

function orderedActiveJobs() {
  return activeJobs().sort((a, b) => Number(app.stars.has(b.id)) - Number(app.stars.has(a.id)) ||
    text(b.updated).localeCompare(text(a.updated)));
}

function filterJobs(jobs) {
  const query = app.search.toLowerCase().trim();
  return jobs.filter(job => (!app.group || selectedProducts(job).includes(app.group)) &&
    (!app.claimFilter || job.claimCategory === app.claimFilter) && (app.page === 'jobs' || !app.modelFilter || selectedModels(job).includes(app.modelFilter)) &&
    (!app.jobState || job.status === app.jobState) &&
    [job.title, job.id, groupLabel(job), job.docNo2, job.detail, job.claimCategory, job.controlLevel, job.problemType, job.inspectionLocation, ...liveRecords(job).map(record => record.serial)].join(' ').toLowerCase().includes(query));
}
function syncSearch(prefix) {
  const source = app.jobs;
  choiceOptions(prefix + 'Claim', 'ทั้งหมด', app.claimTypes, app.claimFilter);
  choiceOptions(prefix + 'Product', 'ทั้งหมด', app.products, app.group);
  if ($(prefix + 'Model')) choiceOptions(prefix + 'Model', 'ทั้งหมด', [...new Set(source.flatMap(selectedModels))].sort(), app.modelFilter);
  $(prefix + 'Search').value = app.search;
}
function unitStats(jobs, includeJobs = false) {
  const counts = DOMAIN.summary(jobs);
  return `<div class="vehicle-total-line">${includeJobs ? stat('งานที่เลือกตรวจ',jobs.length,'list') : ''}${stat('รถในรายการ',counts.total,'truck')}</div>` +
    `<div class="vehicle-status-line">${stat('OK',counts.OK,'check','teal')}${stat('NG',counts.NG,'alert','negative')}${stat('กำลังดำเนินการ',counts.pending,'clock','orange')}</div>`;
}

function renderHome() {
  // Scope this summary to the same personal assignments as the job list below.
  const personal = myJobs(), active = personal.filter(job=>job.status==='progress'), done = personal.filter(finished);
  $('homeJobStats').innerHTML = `<div class="home-progress-cell all"><span class="home-progress-label">${icon('list')} งานของฉัน</span><strong>${personal.length}</strong><small>งานที่เกี่ยวข้องกับฉันทั้งหมด</small></div>
  <div class="home-progress-cell ongoing"><span class="home-progress-label">${icon('clock')} กำลังดำเนินการ</span><strong>${active.length}</strong><small>แสดงในรายการด้านล่าง</small></div>
  <div class="home-progress-cell finished"><span class="home-progress-label">${icon('check')} เสร็จแล้ว</span><strong>${done.length}</strong><small>ดูรายงานได้ใน Reports</small></div>`;

  // Pending writes remain protected and accessible within their original jobs.
  // Starred work is only pinned first. It never changes job status or assignment.
  syncSearch('home');
  const shown = filterJobs(myJobs().filter(job=>job.status==='progress')).sort((a,b) =>
    Number(app.stars.has(b.id)) - Number(app.stars.has(a.id)) ||
    text(b.updated).localeCompare(text(a.updated)));
  $('homeJobs').innerHTML = shown.length ? shown.map(jobCard).join('') : blank('ไม่มีงานที่กำลังดำเนินการตามตัวกรอง');
}
function renderJobs() {
  syncSearch('jobs');
  $('jobsState').value = app.jobState;
  // Job directory: all jobs from STK_Jobs, including New and started jobs.
  // Home and Reports deliberately remain scoped to selectedJobs().
  const jobs = filterJobs(app.jobs);
  $('jobResultCount').textContent = app.loaded ? `${jobs.length} จาก ${app.jobs.length} งานทั้งหมดในระบบ` : '';
  $('jobGrid').innerHTML = jobs.length ? jobs.map(jobCard).join('') : blank('ไม่พบงานที่ตรงกับตัวกรอง');
}

function claimCategory(value) {
  const raw = text(value?.value || value?.label || value);
  if (!raw || GROUPS.includes(raw.toUpperCase()) || /^other$|^อื่น\s*ๆ$/i.test(raw)) return '';
  if (/^quick report$/i.test(raw)) return 'Quick Report';
  if (/^hotline(?: report)?$/i.test(raw)) return 'Hotline';
  return raw;
}

function choiceOptions(id, allLabel, choices, selected) {
  const select = $(id);
  select.innerHTML = `<option value="">${allLabel}</option>` +
    choices.map(value => `<option value="${html(value)}">${html(value)}</option>`).join('');
  select.value = choices.includes(selected) ? selected : '';
  return select.value;
}

function renderChoose() {
  const jobs = app.jobs.filter(job => job.status === 'new');
  const products = [...new Set([...app.products, ...jobs.map(job => job.product).filter(Boolean)])];
  app.group = choiceOptions('modelFilter', 'ทั้งหมด', products, app.group);
  app.claimFilter = choiceOptions('claimFilter', 'ทั้งหมด', app.claimTypes, app.claimFilter);
  if ($('jobSearch').value !== app.search) $('jobSearch').value = app.search;
  choiceOptions('chooseModel', 'ทั้งหมด', [...new Set(jobs.flatMap(selectedModels))], app.modelFilter);
  const query = app.search.trim().toLowerCase();
  const filtered = jobs.filter(job => (!app.modelFilter || selectedModels(job).includes(app.modelFilter)) && (!app.group || selectedProducts(job).includes(app.group)) &&
    (!app.claimFilter || job.claimCategory === app.claimFilter) &&
    [job.title, job.id, groupLabel(job), job.docNo2, job.detail, job.claimCategory, job.controlLevel, job.problemType, job.inspectionLocation, ...liveRecords(job).map(record => record.serial)].join(' ').toLowerCase().includes(query));
  $('chooseCount').textContent = app.loaded ? `${filtered.length} งานรอเริ่มตรวจ` : '';
  $('chooseGrid').innerHTML = filtered.length ? filtered.map(jobCard).join('') : blank('ไม่พบงานรอเริ่มตรวจที่ตรงกับตัวกรอง');
}

const stat = (label, value, symbol, color = '') => `<article class="stat ${color}">
  <span class="stat-top">${icon(symbol)} ${label}</span><strong>${numberText(value)}</strong></article>`;

function openedDate(job) {
  return dateValue(job.startedAt) || dateValue(job.selectedAt) || dateValue(job.openedAt) ||
    liveRecords(job).map(record => dateValue(record.checkedAt)).filter(Boolean).sort()[0] || '';
}

function jobsByMonth() {
  const buckets = new Map();
  for (const job of app.jobs) {
    if (job.status !== 'progress' && !finished(job)) continue;
    const key = openedDate(job).slice(0, 7) || 'undated';
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(job);
  }
  return buckets;
}

function monthName(key) {
  return key === 'undated' ? 'ไม่ระบุเดือนเริ่มตรวจ' : MONTHS[Number(key.slice(5, 7)) - 1];
}

function monthMetrics(jobs) {
  const done = jobs.filter(finished).length;
  return { done, open: jobs.length - done, total: jobs.length, percent: jobs.length ? Math.round(done / jobs.length * 100) : 0 };
}

function monthProgress(metrics) {
  return `<span class="month-progress" role="progressbar" aria-label="งานสำเร็จ" aria-valuenow="${metrics.percent}" aria-valuemin="0" aria-valuemax="100">
    <span style="width:${metrics.percent}%"></span></span>`;
}

function personalMonthMetrics(jobs,month){
 const done=jobs.filter(job=>finished(job)&&dateValue(job.closedAt).slice(0,7)===month).length;
 const open=jobs.filter(job=>job.status==='progress').length;
 const carry=jobs.filter(job=>job.status==='progress'&&openedDate(job)&&openedDate(job).slice(0,7)<month).length;
 const undated=jobs.filter(job=>finished(job)&&!dateValue(job.closedAt)).length;
 return {done,open,carry,undated,total:done+open,percent:done+open?Math.round(done/(done+open)*100):0};
}
function personalOverviewMarkup(){
 const key=dateValue(new Date()).slice(0,7),m=personalMonthMetrics(myJobs(),key);
 const ready=app.loaded&&app.teamReady&&!app.partial&&!app.loadError&&app.recordRead;
 const display=n=>ready?n:'—';
 return `<section class="panel" style="margin-top:20px"><div class="overview-heading"><h2>${icon('user')} ภาพรวมงานของคุณ</h2><span class="muted">${monthName(key)} ${Number(key.slice(0,4))+543}</span></div>
 <div class="system-stats" style="grid-template-columns:repeat(auto-fit,minmax(135px,1fr))">
 ${[['งานที่รับผิดชอบในรอบนี้',m.total,'clipboard','blue'],['ตรวจจบเดือนนี้',m.done,'check','green'],['งานค้างปัจจุบัน',m.open,'clock','violet']].map(([label,value,symbol,color])=>`<div class="system-stat ${color}"><span>${icon(symbol)} ${label}</span><strong>${display(value)}</strong></div>`).join('')}</div>
 ${ready?`<div class="system-completion"><span>สำเร็จ <strong>${m.percent}%</strong></span>${monthProgress(m)}</div><p class="hint" style="margin-top:10px">นับงานที่คุณเริ่ม ตรวจ หรือได้รับมอบหมาย · งานค้างรวมเดือนก่อน ${m.carry} งาน${m.undated?' · ไม่รวมงานจบที่ไม่มีวันที่ปิด '+m.undated+' งาน':''}</p>`:'<p class="hint">กำลังโหลดข้อมูลส่วนบุคคล หรือข้อมูลยังไม่ครบ กรุณารีเฟรช</p>'}</section>`;
}
function renderSystemOverview() {
  const all=selectedJobs(),currentYear=dateValue(new Date()).slice(0,4);
  const years=[...new Set([currentYear,...all.map(job=>openedDate(job).slice(0,4)).filter(Boolean)])].sort().reverse();
  const undated=all.filter(job=>!openedDate(job)).length;
  if(undated)years.push('undated');
  const year=years.includes(app.overviewYear)?app.overviewYear:currentYear;
  app.overviewYear=year;
  const selected=all.filter(job=>year==='undated'?!openedDate(job):openedDate(job).slice(0,4)===year),total=selected.length;
  const done=selected.filter(finished).length;
  const active=selected.filter(job=>job.status==='progress').length;
  const percent = total ? Math.round(done / total * 100) : 0;
  const updated = app.jobsLoadedAt ? new Intl.DateTimeFormat('th-TH', {
    timeZone: TIME_ZONE, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'
  }).format(new Date(app.jobsLoadedAt)) : '';
  const stats = [
    ['งานที่เลือกตรวจ', total, 'clipboard', 'blue'],
    ['กำลังดำเนินการ', active, 'list', 'violet'],
    ['สำเร็จ', done, 'check', 'green']
  ];
  $('systemOverview').innerHTML = `<section class="system-overview">
    <div class="overview-heading"><h2>${icon('clipboard')} ${app.partial ? 'สรุปงานที่โหลดได้' : 'สรุปงานทั้งระบบ'}</h2>
      ${updated ? `<time datetime="${app.jobsLoadedAt}">โหลดล่าสุด ${html(updated)}</time>` : ''}</div>
    <div style="display:flex;align-items:center;gap:10px;margin:0 0 14px"><label for="systemOverviewYear">เลือกปี</label><select id="systemOverviewYear" aria-label="ปีที่เริ่มงานตรวจ" style="min-width:130px">${years.map(y=>`<option value="${html(y)}" ${y===year?'selected':''}>${y==='undated'?'ไม่ระบุปี':Number(y)+543}</option>`).join('')}</select><span class="hint">ตามปีที่เริ่มงานตรวจ</span></div>
    <div class="system-stats">${stats.map(([label, value, symbol, color]) => `<div class="system-stat ${color}">
      <span>${icon(symbol)} ${label}</span><strong>${numberText(value)}</strong>
    </div>`).join('')}</div>
    ${app.loaded && total ? `<div class="system-completion"><span>สำเร็จ <strong>${percent}%</strong></span>
      ${monthProgress({percent})}</div>` : ''}
  </section>${personalOverviewMarkup()}`;
}

function monthCard(key, jobs, isCurrent = false) {
  const metrics = monthMetrics(jobs);
  return `<button class="month-card ${metrics.total && !metrics.open ? 'complete' : ''}${isCurrent ? ' current-month' : ''}"
      data-month="${key}" type="button"${isCurrent ? ' aria-current="date"' : ''}>
    <span class="month-head"><strong>${monthName(key)}</strong>${icon('arrow')}</span>
    ${isCurrent ? '<span class="month-current-label">เดือนนี้</span>' : ''}
    ${metrics.total ? `<span class="month-rate"><strong>${metrics.percent}%</strong><span>สำเร็จ</span></span>
      ${monthProgress(metrics)}
      <span class="month-foot"><span>ทั้งหมด ${metrics.total} งาน</span><span>สำเร็จ ${metrics.done} งาน</span></span>` :
      '<span class="muted month-empty">ยังไม่มีงาน</span>'}
  </button>`;
}

function renderOverview() {
  renderSystemOverview();
}
document.addEventListener('change',event=>{
 if(event.target.id==='systemOverviewYear'){app.overviewYear=event.target.value;renderSystemOverview();}
});

function renderMonthDetail() {
  const jobs = jobsByMonth().get(app.month) || [];
  const metrics = monthMetrics(jobs);
  const shown = jobs.filter(job => app.monthFilter === 'all' || (app.monthFilter === 'done' ? finished(job) : job.status === 'progress'));
  const label = monthName(app.month) + (app.month === 'undated' ? '' : ' ' + (Number(app.month.slice(0, 4)) + 543));
  $('monthContent').innerHTML = `<div class="page-head"><h1 tabindex="-1">${label}</h1></div>
    <section class="panel month-summary">
      <div class="month-rate"><strong>${metrics.percent}%</strong><span>สำเร็จ</span></div>${monthProgress(metrics)}
      <div class="month-foot"><span>ทั้งหมด ${metrics.total} งาน</span><span>สำเร็จ ${metrics.done} งาน</span><span>กำลังตรวจ ${metrics.open} งาน</span></div>
    </section>
    <div class="filters" aria-label="สถานะงาน">${[['all', 'ทั้งหมด'], ['open', 'กำลังดำเนินการ'], ['done', 'สำเร็จ']].map(([key, text]) =>
      `<button class="filter-chip ${app.monthFilter === key ? 'active' : ''}" type="button" data-month-filter="${key}" aria-pressed="${app.monthFilter === key}">${text}</button>`).join('')}</div>
    <div class="job-grid">${shown.length ? shown.map(jobCard).join('') : blank('ไม่มีงานในรายการนี้')}</div>`;
}

function reportJobs() {
  return selectedJobs().filter(job => finished(job) && (!app.reportJob || job.id === app.reportJob));
}
function scopedReportJobs() {
 return reportJobs().filter(job => job.id === app.reportJob).map(job => ({...job,records:liveRecords(job)}));
}
function reportOption(job) {
  return [job.title, claimNumber(job), job.id].filter(Boolean).join(' · ');
}
function reportScopeJobs(){
 const mine=app.reportFilter==='mine';
 const base=mine?myJobs():selectedJobs();
 return base.filter(job=>finished(job)&&(!app.reportProduct||selectedProducts(job).some(p=>text(p).toUpperCase()===app.reportProduct)));
}
function renderReports() {
  const selected = reportScopeJobs();
  setPressed($('reportFilters'),'report-filter',app.reportFilter);
  $('reportProduct').value=app.reportProduct||'';
  $('reportListHeading').textContent=app.reportFilter==='mine'?'Reports งานของฉัน':'Reports ทั้งหมด';
  if (app.reportJob && !selected.some(job => job.id === app.reportJob)) { app.reportJob = ''; app.reportQuery = ''; }
  $('reportJobOptions').innerHTML = selected.map(job => `<option value="${html(reportOption(job))}"></option>`).join('');
  if (app.reportJob) {
    const selectedJob = selected.find(job => job.id === app.reportJob);
    if (selectedJob) app.reportQuery = reportOption(selectedJob);
    else app.reportJob = '';
  }
  if ($('reportJob').value !== app.reportQuery) $('reportJob').value = app.reportQuery;
  $('previewProblem').disabled = !selected.some(job => job.id === app.reportJob);
  const query = app.reportQuery.toLocaleLowerCase().trim();
  const jobs = selected.filter(job => (!app.reportJob || job.id===app.reportJob) && (app.reportJob || !query ||
    [job.title, claimNumber(job), job.docNo2, job.id, ...selectedModels(job), ...selectedProducts(job)].join(' ').toLocaleLowerCase().includes(query)))
    .map(job => ({...job,records:liveRecords(job)}));
  if ($('reportFilters')) setPressed($('reportFilters'), 'report-filter', app.reportFilter);
  const filtered = jobs;
  $('reportList').innerHTML = filtered.length ? filtered.map(job => {
    const url = reportLink(job), counts = StockDomain.summary([job]);
    return `<article class="report-row"><span class="report-icon">${icon('file')}</span><div><h3>${html(job.title)}</h3>
      <p>${html(groupLabel(job))} · DocNo2: ${html(job.docNo2||'—')}</p><p>${counts.total} คัน · OK ${counts.OK} · NG ${counts.NG} · กำลังดำเนินการ ${counts.incomplete}</p></div>
      <div class="report-actions"><button class="btn secondary sm" type="button" data-report-details="${html(job.id)}">${icon('clipboard-list')} ดูรายละเอียดการตรวจ</button><button class="btn secondary sm" type="button" data-preview-job="${html(job.id)}">${icon('eye')} ดูรายงาน</button>
      <button class="btn primary sm" type="button" data-export-job="${html(job.id)}">${icon('download')} ดาวน์โหลด PDF</button>
      ${url ? `<a class="btn ghost sm" href="${html(url)}" target="_blank" rel="noopener noreferrer">ไฟล์รายงานเดิม</a>` : ''}</div></article>`;
  }).join('') : blank(app.reportFilter==='mine'&&!app.teamReady?'กำลังโหลดข้อมูลทีมตรวจ กรุณารีเฟรชหากข้อมูลยังไม่ครบ':'ไม่พบรายงานตามตัวกรองหรือคำค้น');
}
function reportDocument(job) {
 const records=liveRecords(job),summary=DOMAIN.summary([{...job,records}]);
 const total=summary.total,ok=summary.OK,ng=summary.NG,missing=summary.pending;
 const percent=n=>total?(n*100/total).toFixed(1)+'%':'0.0%';
 const dates=records.map(r=>dateValue(r.checkedAt)).filter(Boolean).sort();
 const period=dates.length?niceDate(dates[0])+(dates[0]!==dates[dates.length-1]?' – '+niceDate(dates[dates.length-1]):''):'—';
 const inspectors=jobInspectors(job).join(', ')||'—';
 const criteria=DOMAIN.criteria(job);
 const maxShown=10;
 // Prioritize NG examples, then fill remaining rows with OK vehicles. The
 // headline totals still use ALL saved records.
 const sampleRecords=[...records].sort((a,b)=>{
   const ar=vehicleInspection(job,a).status==='NG'?0:1;
   const br=vehicleInspection(job,b).status==='NG'?0:1;
   return ar-br;
 }).slice(0,maxShown);
 const reportRows=sampleRecords.map((record,index)=>{
   const resultCells=Array.from({length:4},(_,i)=>{
     const criterion=criteria.find(c=>c.slot===i+1);
     const value=criterion?DOMAIN.criterionValue(record,criterion).result:'';
     return `<td class="report-result ${value==='NG'?'ng':value==='OK'?'ok':''}">${html(value||'—')}</td>`;
   }).join('');
   const overall=vehicleInspection(job,record).status;
   const overallLabel=overall==='pending'?'ยังไม่ครบ':overall;
   return `<tr><td>${index+1}</td><td class="report-row-date">${html(niceDate(dateValue(record.checkedAt))||'—')}</td><td>${html(record.model||job.model||'—')}</td><td class="serial-cell">${html(record.serial||'—')}</td>${resultCells}<td class="report-overall ${overall==='NG'?'ng':overall==='OK'?'ok':'pending'}">${overallLabel}</td></tr>`;
 }).join('');
 const remaining=Math.max(0,records.length-sampleRecords.length);
 const reference=[['OK REFERENCE',safeLink(job.okPictureUrl)],['NG REFERENCE',safeLink(job.ngPictureUrl)]];
 const checkingMethod=text(job.checkingMethod);
 const issueType=text(job.problemType||'—');
 const product=selectedProducts(job).join(', ')||job.product||'—';
 const models=selectedModels(job).join(', ')||job.model||'—';
 const made=new Intl.DateTimeFormat('th-TH',{timeZone:TIME_ZONE,dateStyle:'medium',timeStyle:'short'}).format(new Date());
 const photoPending=Boolean(PHOTO_UPLOAD_API_URL&&!MOCK&&!app.photoAssets.has(job.id));
 const refPhoto=([caption,url])=>`<div class="report-reference-cell ${caption.startsWith('NG')?'reference-ng':'reference-ok'}"><div class="report-reference-label">${caption}</div>${url?`<img src="${html(url)}" crossorigin="anonymous" alt="${caption}" loading="eager" data-reference-photo><span class="report-photo-loading" role="status">กำลังซิงค์รูปภาพ…</span>`:`<span class="report-reference-empty">${photoPending?'กำลังซิงค์รูปภาพ…':'ไม่มีรูปอ้างอิง'}</span>`}</div>`;
 return `<article class="one-page-report reference-report">
  <header class="reference-report-header">
   <div class="reference-report-brand"><img src="assets/kubota.png" alt="Kubota"><div style="min-width:0;flex:0 1 260px;text-align:right"><span style="display:block;font-size:8px;margin-bottom:4px">QUALITY ASSURANCE / STOCK INSPECTION</span><table aria-label="Approval signatures" style="width:260px;max-width:100%;table-layout:fixed;border-collapse:collapse;margin:0 0 0 auto;break-inside:avoid;color:#173c29"><tbody><tr><td style="border:1px solid #738078;height:25px;padding:0"></td><td style="border:1px solid #738078;height:25px;padding:0"></td><td style="border:1px solid #738078;height:25px;padding:0"></td><td style="border:1px solid #738078;height:25px;padding:0"></td><td style="border:1px solid #738078;height:25px;padding:0"></td></tr><tr><td style="border:1px solid #738078;text-align:center;font-size:8px;line-height:1.2;padding:2px 0;white-space:nowrap">Dept MGR</td><td style="border:1px solid #738078;text-align:center;font-size:8px;line-height:1.2;padding:2px 0;white-space:nowrap">Asst MGR</td><td style="border:1px solid #738078;text-align:center;font-size:8px;line-height:1.2;padding:2px 0;white-space:nowrap">Engineer</td><td style="border:1px solid #738078;text-align:center;font-size:8px;line-height:1.2;padding:2px 0;white-space:nowrap">Foreman</td><td style="border:1px solid #738078;text-align:center;font-size:8px;line-height:1.2;padding:2px 0;white-space:nowrap">Inspector</td></tr></tbody></table></div></div>
   <div class="reference-report-heading"><div><h1>Confirm Tractor in Stock Report</h1><p>รายงานสรุปผลการตรวจสต็อก · STOCK INSPECTION SUMMARY</p></div></div>

  </header>
  <section class="reference-report-section report-problem-section"><div class="report-problem-line"><b>ปัญหา</b> ${html(job.title)}</div>
   <div class="report-meta-row"><div class="reference-report-info report-meta-grid">
    <div><small>Product</small><strong>${html(product)}</strong></div>
    <div class="report-checking-date"><small>Checking Date / วันที่ตรวจสอบ</small><strong>${html(period)}</strong></div>
    <div><small>Model</small><strong>${html(models)}</strong></div>
    <div><small>DocNo2</small><strong>${html(job.docNo2||'—')}</strong></div>
   </div><div class="reference-report-count report-count-inline"><small>INSPECTION</small><div><b>${total}</b> <small>UNITS</small></div></div></div>
  </section>
  <section class="reference-report-section"><h2>รูปตัวอย่างและวิธีการตรวจสอบ</h2>
   <div class="reference-report-images criteria-alongside">${reference.map(refPhoto).join('')}<div class="report-criteria-side"><small>Acceptance Criteria<span>เกณฑ์การตรวจสอบ</span></small>${criteria.length?criteria.map(c=>'<div class="report-criterion-row"><b>Result '+c.slot+'</b><p>'+html(c.label)+'</p></div>').join(''):'<p>—</p>'}</div></div>
   <div class="reference-report-method"><small>Checking Method</small><p>${html(checkingMethod||'—')}</p></div>
   
  </section>
  <section class="reference-report-section reference-report-results"><h2>ผลการตรวจสต็อก</h2>
   <div class="classic-report-body"><aside class="classic-report-side"><div class="report-location-pin report-meta-block"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32"><ellipse cx="16" cy="26" rx="14" ry="5" fill="#25bb73"/><path fill="#ed241b" d="M16 0a10.5 10.5 0 0 0-10.5 10.5C5.5 16 11 23 15 28a1.3 1.3 0 0 0 2 0c4-5 9.5-12 9.5-17.5A10.5 10.5 0 0 0 16 0z"/><circle cx="16" cy="10" r="4.2" fill="white"/></svg><small>Checking Location</small><b>${html(job.inspectionLocation||'—')}</b></div><div class="report-control-option ${job.controlLevel==='S'?'is-selected':'is-muted'}"><i class="control-symbol control-s">S</i><small>Control S</small></div><div class="report-control-option ${job.controlLevel==='A'?'is-selected':'is-muted'}"><i class="control-symbol control-a">A</i><small>Control A</small></div><div class="report-meta-block report-problem-type"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32"><path d="M4 2h18v25H4z" fill="#f5f5f5" stroke="#263238" stroke-width="1.5"/><path d="M8 8h10M8 13h10M8 18h8" stroke="#263238" stroke-width="1.5"/><circle cx="21" cy="16" r="8" fill="#d8eff5" stroke="#263238" stroke-width="2"/><path d="m17 16 3 3 5-5M27 22l4 7" fill="none" stroke="#263238" stroke-width="2.5" stroke-linecap="round"/></svg><small>Type of Problem</small><b>${html(issueType)}</b></div></aside><div class="classic-report-main"><div class="reference-report-table-wrap"><table class="reference-report-vehicles">
    <thead><tr><th>#</th><th>Date (วันที่)</th><th>Model</th><th>Serial Number</th><th>Result 1</th><th>Result 2</th><th>Result 3</th><th>Result 4</th><th>ผลรวม</th></tr></thead>
    <tbody>${reportRows||'<tr><td colspan="9">ไม่มีข้อมูลรถที่บันทึก</td></tr>'}</tbody>
   </table></div>
   <p class="reference-report-sample-note">แสดง ${sampleRecords.length} จาก ${records.length} คัน${remaining?' · เลือกแสดงรถที่พบ NG ก่อน และตัวอย่างรถ OK · ไม่แสดงอีก '+remaining+' คันเพื่อให้รายงานอยู่ในหน้าเดียว':''} · ยอดสรุปด้านล่างคำนวณจากรถทั้งหมด</p>
   <div class="criterion-counts">${Array.from({length:4},(_,i)=>{const c=criteria.find(x=>x.slot===i+1);return ['OK','NG'].map(v=>'<div><small>Result '+(i+1)+' - '+v+'</small><b class="'+(v==='OK'?'ok-text':'ng-text')+'">'+(c?records.filter(r=>DOMAIN.criterionValue(r,c).result===v).length:0)+'</b></div>').join('')}).join('')}</div><div class="reference-report-summary">
    <div><small>TOTAL</small><strong>${total}</strong><small>Units</small></div>
    <div class="summary-ok"><small>OK</small><strong class="ok-text">${ok}</strong><small>${percent(ok)}</small></div>
    <div class="summary-ng"><small>NG</small><strong class="ng-text">${ng}</strong><small>${percent(ng)}</small></div>
    <div class="summary-ok"><small>% OK</small><strong class="ok-text">${percent(ok)}</strong></div><div class="summary-ng"><small>% NG</small><strong class="ng-text">${percent(ng)}</strong><small>NG / Total</small></div>
   </div>
   <p class="reference-report-summary-text">สรุปผลตรวจ ${total} คัน · OK ${ok} คัน · NG ${ng} คัน (${percent(ng)})${missing?' · อยู่ระหว่างตรวจ '+missing+' คัน':''}</p></div></div>
  </section>
  <section class="reference-report-approval report-inspector-footer"><div><small>Inspector / ผู้ตรวจสอบ (${jobInspectors(job).length} คน)</small><strong>${html(inspectors)}</strong></div><div><small>Report Generated / วันที่ออกรายงาน</small><strong>${html(made)}</strong></div></section>
  <footer class="reference-report-footer"><span>KUBOTA · STOCK INSPECTION</span></footer>
 </article>`;
}
// Inline readable private photos before PDF capture; no Lists data is modified.
async function prepareReportImages(root){
 const unavailable=[];
 await Promise.all([...root.querySelectorAll('img')].map(async img=>{
  const url=img.getAttribute('src');
  if(!url||url.startsWith('data:'))return;
  try{
   const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
   let response;
   try{response=await fetch(url,{mode:'cors',cache:'no-store',signal:controller.signal})}
   finally{clearTimeout(timer)}
   if(!response.ok)throw Error('HTTP '+response.status);
   const blob=await response.blob();
   if(!blob.type.startsWith('image/'))throw Error('Not an image');
   const dataUrl=await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(Error('Image read failed'));
    reader.readAsDataURL(blob);
   });
   img.src=dataUrl;await img.decode();
  }catch(error){
   if(!img.complete)await Promise.race([
    new Promise(resolve=>{img.addEventListener('load',resolve,{once:true});img.addEventListener('error',resolve,{once:true})}),
    new Promise(resolve=>setTimeout(resolve,4000))
   ]);
   if(!img.naturalWidth||!img.naturalHeight){
    unavailable.push(img);
    const cell=img.closest('.report-reference-cell');
    if(cell){
     const note=document.createElement('span');note.className='report-reference-empty';
     note.textContent='รูปภาพยังเปิดไม่ได้ · ตรวจสอบสิทธิ์หรือลิงก์รูป';img.replaceWith(note);
    }
   }
  }
 }));
 return unavailable;
}
function renderReportPreview(){
 const job=reportJobs().find(j=>j.id===app.reportJob);
 const root=$('previewContent');
 if(!job){root.innerHTML='<p class="empty">เลือกงานที่ตรวจเสร็จแล้วจากหน้า Reports</p>';return}
 if(!finished(job)){root.innerHTML='<div class="notice warning">รายงานพร้อมหลังจบการตรวจ</div>';return}
 if(!app.jobsLive||app.partial||!app.recordRead||app.loadError){root.innerHTML='<div class="notice warning">ข้อมูลยังไม่ครบ กรุณารีเฟรชก่อนเปิดรายงาน</div>';return}
 const photoPending=Boolean(PHOTO_UPLOAD_API_URL&&!MOCK&&!app.photoAssets.has(job.id));
 root.innerHTML=`<div class="report-toolbar no-print"><div><strong>ตัวอย่างรายงาน · A4</strong>${photoPending?'<small class="report-photo-sync" role="status">กำลังซิงค์รูปภาพ…</small>':''}</div>
  <div class="report-toolbar-actions"><button class="btn primary" type="button" data-export-job="${html(job.id)}">${icon('download')} ดาวน์โหลด PDF</button></div>
 </div>${reportDocument(job)}`;
 // Show identical photo sync state for OK and NG until the image is decoded.
 for(const img of root.querySelectorAll('.report-reference-cell img[data-reference-photo]')){
  const label=img.nextElementSibling;
  if(!label||!label.classList.contains('report-photo-loading'))continue;
  const mark=()=>{
   if(img.naturalWidth>0){label.hidden=true;label.setAttribute('aria-hidden','true')}
   else label.textContent='รูปภาพยังเปิดไม่ได้ · ตรวจสอบลิงก์หรือสิทธิ์';
  };
  if(img.complete)mark();
  else{img.addEventListener('load',mark,{once:true});img.addEventListener('error',mark,{once:true})}
 }
 requestAnimationFrame(()=>{ root.scrollTop=0; window.scrollTo(0,0); });
}
let reportDownloadBusy=false;
async function exportReportPdf(jobId) {
 if(reportDownloadBusy)return;
 reportDownloadBusy=true;
 const overlay=document.getElementById('reportDownloadOverlay');
 const buttons=[...document.querySelectorAll('[data-export-job]')];
 buttons.forEach(button=>{button.disabled=true;button.setAttribute('aria-busy','true')});
 if(overlay){overlay.hidden=false;overlay.setAttribute('aria-busy','true')}
 try{return await exportReportPdfCore(jobId)}
 finally{
  reportDownloadBusy=false;
  buttons.forEach(button=>{button.disabled=false;button.removeAttribute('aria-busy')});
  if(overlay){overlay.hidden=true;overlay.removeAttribute('aria-busy')}
 }
}
async function exportReportPdfCore(jobId) {
 const job=selectedJobs().find(j=>j.id===jobId&&finished(j));
 if(!job)return showFeedback('เปิดดาวน์โหลดได้เฉพาะงานที่จบการตรวจแล้ว','warning');
 if(!app.jobsLive||app.partial||!app.recordRead||app.loadError)
  return showFeedback('ข้อมูลยังไม่ครบ กรุณาโหลดใหม่ก่อนดาวน์โหลดรายงาน','warning');
 if(!window.StockReportPdf?.download)
  return showFeedback('เครื่องมือดาวน์โหลด PDF ยังโหลดไม่สำเร็จ กรุณารีเฟรชหน้า','error');
 if(PHOTO_UPLOAD_API_URL&&!MOCK){
  try{await loadJobPhotos(job.id,true);overlayPhotos(job)}
  catch(error){console.warn('Photo sync unavailable',error);return showFeedback('ซิงค์รูปภาพไม่สำเร็จ กรุณาลองอีกครั้ง','warning')}
 }
 const records=liveRecords(job),summary=DOMAIN.summary([{...job,records}]),criteria=DOMAIN.criteria(job);
 const dates=records.map(r=>dateValue(r.checkedAt)).filter(Boolean).sort();
 const sorted=[...records].sort((a,b)=>Number(vehicleInspection(job,b).status==='NG')-Number(vehicleInspection(job,a).status==='NG'));
 const data={
  id:job.id,title:job.title,docNo2:job.docNo2,claimType:job.claimCategory||job.claimType,
  product:selectedProducts(job).join(', ')||job.product,
  model:selectedModels(job).join(', ')||job.model,
  location:job.inspectionLocation,
  date:dates.length?niceDate(dates[0])+(dates[0]!==dates[dates.length-1]?' – '+niceDate(dates[dates.length-1]):''):'—',
  method:job.checkingMethod,criteriaItems:criteria.map(c=>({slot:c.slot,label:c.label})),criteria:criteria.map((x,i)=>(i+1)+'. '+x.label).join(' | '),
  total:summary.total,ok:summary.OK,ng:summary.NG,pending:summary.pending,
  inspector:jobInspectors(job).join(', ')||'—',
  generated:new Intl.DateTimeFormat('th-TH',{timeZone:TIME_ZONE,dateStyle:'medium',timeStyle:'short'}).format(new Date()),
  logo:'assets/kubota.png',okPhoto:safeLink(job.okPictureUrl),ngPhoto:safeLink(job.ngPictureUrl),
  controlLevel:job.controlLevel,problemType:job.problemType,criterionCounts:Array.from({length:4},(_,i)=>{const c=criteria.find(x=>x.slot===i+1);return ['OK','NG'].map(v=>c?records.filter(r=>DOMAIN.criterionValue(r,c).result===v).length:0)}),
  rows:sorted.slice(0,10).map(record=>{
   const status=vehicleInspection(job,record).status;
   return {date:niceDate(dateValue(record.checkedAt))||'—',model:record.model||job.model,
    serial:record.serial,lot:record.lotNo,
    results:Array.from({length:4},(_,i)=>{
     const criterion=criteria.find(c=>c.slot===i+1);
     return criterion?DOMAIN.criterionValue(record,criterion).result:'';
    }),overall:status==='pending'?'ยังไม่ครบ':status};
  })
 };
 try{await window.StockReportPdf.download(data);showFeedback('ดาวน์โหลด PDF เรียบร้อยแล้ว','success');return true}
 catch(error){console.warn('Vector PDF export failed',error);
  showFeedback('ดาวน์โหลด PDF ไม่สำเร็จ: '+(error?.message||'ไม่ทราบสาเหตุ'),'error');return false}
}

const jobScope = job => 'job:' + job.id;
const manualScope = 'manual-job';
const criteriaSlots = job => DOMAIN.criteria(job).map(c => c.slot);

const pendingControls = scope => app.pending.has(scope) ? (() => {
  const descriptor=app.pending.get(scope).descriptor;
  return `<div class="section-actions">
    <p class="notice warning">มีรายการที่ยังรอตรวจสอบผล กรุณาตรวจสอบก่อนทำรายการใหม่ เพื่อป้องกันข้อมูลซ้ำ</p>
    <button class="btn secondary" type="button" data-action="check-save">${icon('refresh')} ${descriptor.action==='selectJob'?'ตรวจสอบ / ลองเริ่มงานใหม่':'ตรวจสอบผลบันทึก'}</button>
    ${descriptor.action==='createJob' ? `<button class="btn ghost" type="button" data-action="recover-create">กู้คืนคำขอสร้างงานที่ล้มเหลว (ผู้ดูแลยืนยัน)</button>` : ''}
    ${app.page==='jobdetail' && ['finishJob','saveInspection','updateJob','selectJob'].includes(descriptor.action)
      ? `<button class="btn ghost" type="button" data-action="recover-finish">${icon('shield-check')} ตรวจสอบรายการที่ค้าง</button>`
      : ''}
   </div>`;
})() : '';

function recordPictures(record) {
  const images = record.photoSlots.slice(0, 1).map(url => url ? `<a class="evidence-photo" href="${html(url)}" target="_blank" rel="noopener noreferrer">
    <img src="${html(url)}" alt="รูป Serial Number" data-reference-photo loading="lazy">
    <small>เปิดรูป Serial Number</small></a>` : '').join('');
  return images ? `<div class="evidence-grid">${images}</div>` : '<p class="hint">ยังไม่มีรูป Serial Number ที่ยืนยันแล้ว</p>';
}

function legacyNgCriteria(record) {
  const lines = text(record?.ngDetail).split(/\r?\n/);
  const entries = lines.map(line => line.match(/^Result ([1-4]) · (.+)$/));
  return entries.every(match => match && resultCode(record['result' + match[1]]) === 'NG')
    ? new Map(entries.map(match => [Number(match[1]), match[2]])) : new Map();
}

function criterionLabel(job, slot, oldNames) {
  return DOMAIN.criteria(job).find(c => c.slot === slot)?.label || oldNames?.get(slot) || 'เกณฑ์ข้อ ' + slot + ' (ไม่ระบุชื่อ)';
}
function recordCriteria(job, record) { return DOMAIN.criteria(job, record).map(c => c.slot); }
function resultDetail(job, record, slot) { return DOMAIN.criterionValue(record, DOMAIN.criteria(job,record).find(c => c.slot === slot) || {id:'C'+slot,slot}); }


function vehicleInspection(job, record) {
  return StockDomain.inspection(job, record);
}

function vehicleBadge(inspection) {
  return inspection.status === 'pending' ? `<span class="result-tag pending">${icon('clock')} กำลังดำเนินการ</span>` :
    resultBadge(inspection.status);
}

function vehicleProgress(inspection) {
  const { checked, total, complete } = inspection;
  return complete ? `<span class="record-progress complete">${icon('check')} ${checked===total?`ตรวจครบ ${checked}/${total} ข้อ`:`สรุป NG · ตรวจ ${checked}/${total} ข้อ`}</span>` :
    `<span class="record-progress pending-count">${icon('clock')} ตรวจแล้ว ${checked}/${total} ข้อ · กำลังดำเนินการ</span>`;
}

function recordLine(job, record, editable) {
  const inspection = vehicleInspection(job, record);
  const meta = [record.product || job.product, record.model || job.model, record.lotNo && 'Lot ' + record.lotNo, niceDate(record.checkedAt),
    record.inspector || record.checkedBy].filter(Boolean).join(' · ');
  return `<article class="record">
    <div class="record-main"><div class="vehicle-identity">${vehicleBadge(inspection)}<h3>${html(record.serial || '— (ไม่ระบุ Serial)')}</h3></div>
      <p>${html(meta)}</p>${vehicleProgress(inspection)}</div>
    <div class="record-tail">
      <button class="small-action" type="button" data-view-record="${html(record.id)}">ดูรายละเอียด</button>
      ${editable ? `<button class="small-action${!inspection.complete ? ' continue-inspection' : ''}" type="button" data-edit-record="${html(record.id)}">แก้ไข</button>
        ${app.deleteEnabled ? `<button class="small-action danger" type="button" data-delete-record="${html(record.id)}" aria-label="ลบรายการรถ ${html(record.serial)}">ลบ</button>` : ''}` : ''}
    </div></article>`;
}

function referencePictures(job) {
 return '<div class="reference-grid">'+[['OK',job.okPictureUrl],['NG',job.ngPictureUrl]].map(([label,value])=>{
  const url=safeLink(value);
  return '<div class="reference-photo '+label.toLowerCase()+'"><span>ตัวอย่าง '+label+'</span>'+
   (url?'<a href="'+html(url)+'" target="_blank" rel="noopener noreferrer" aria-label="เปิดรูปตัวอย่าง '+label+'"><img src="'+html(url)+'" crossorigin="anonymous" alt="ตัวอย่าง '+label+'" data-reference-photo loading="lazy"></a>':'<p class="hint">ยังไม่มีรูปตัวอย่าง</p>')+'</div>';
 }).join('')+'</div>';
}
function jobDetailsCapture(job) {
 const criteria=DOMAIN.criteria(job);
 return `<section class="inspection-capture-section" data-slide-capture="job-details">
   <h2>รายละเอียด</h2>
   <div class="inspection-detail-block"><h3>วิธีการตรวจสอบ</h3>
    <p class="inspection-intro">${html(text(job.checkingMethod)||'ยังไม่ระบุวิธีการตรวจสอบ')}</p></div>
   <div class="inspection-detail-block"><h3>เกณฑ์การตรวจสอบ</h3>
    ${criteria.length?`<ol>${criteria.map(c=>`<li>${html(text(c.label))}</li>`).join('')}</ol>`:'<p class="hint">ยังไม่มีเกณฑ์การตรวจสอบ</p>'}</div>
   ${referencePictures(job)}
 </section>
 ${captureActions('job-details','รายละเอียด')}`;
}
function captureActions(key,label) {
 return `<div class="detail-copy-actions no-print">
   <button class="btn secondary sm" type="button" data-slide-copy="${key}">${icon('copy')} คัดลอก${label}เป็นภาพ</button>
   <button class="btn secondary sm" type="button" data-slide-download="${key}">${icon('download')} บันทึกรูป PNG</button>
  </div>`;
}
function inspectionSummaryCapture(job) {
 const {total,OK,NG,pending}=DOMAIN.summary([{...job,records:liveRecords(job)}]);
 const pct=n=>total?(100*n/total).toFixed(1)+'%':'0.0%';
 return `<section class="inspection-summary-capture" data-slide-capture="job-summary">
   <div class="inspection-summary-title"><h2>สรุปผลการตรวจ</h2><span>${html(job.docNo2||job.title)}</span></div>
   <div class="inspection-summary-metrics">
    <div class="summary-metric total"><small>ตรวจทั้งหมด</small><strong>${total}</strong><span>คัน</span></div>
    <div class="summary-metric ok"><small>OK</small><strong>${OK}</strong><span>${pct(OK)}</span></div>
    <div class="summary-metric ng"><small>NG</small><strong>${NG}</strong><span>${pct(NG)}</span></div>
   </div>
   <div class="inspection-summary-percent"><div><span>OK</span><strong>${pct(OK)}</strong></div>
    <div class="summary-percent-track"><span style="width:${total?OK/total*100:0}%"></span></div>
    <div><span>NG</span><strong>${pct(NG)}</strong></div></div>
    ${pending?`<p class="inspection-summary-pending">ยังตรวจไม่ครบ ${pending} คัน</p>`:''}
   </section>${captureActions('job-summary','สรุปผล')}`;
}
function renderRecordDetail() {
  const job = findJob();
  const record = job && liveRecords(job).find(item => item.id === app.viewRecord);
  const root = $('recordContent');
  if (!record) {
    root.innerHTML = '<p class="empty">ไม่พบผลตรวจรายการนี้</p>';
    return;
  }
  const inspection = vehicleInspection(job, record);
  root.innerHTML = `<section class="panel">
    <div class="page-head"><div><div class="vehicle-identity">${vehicleBadge(inspection)}<h1 tabindex="-1">${html(record.serial || '— (ไม่ระบุ Serial)')}</h1></div>
    <p>${html(job.title)}</p></div></div>
    ${vehicleProgress(inspection)}
    <div class="detail-info">
      <div class="info"><small>Product</small><span>${html(record.product || job.product || '—')}</span></div>
      <div class="info"><small>Model</small><span>${html(record.model || job.model || '—')}</span></div>
      <div class="info"><small>ผู้ตรวจ</small><span>${html(record.inspector || record.checkedBy || '—')}</span></div>
      <div class="info"><small>วันที่ตรวจ</small><span>${html(niceDate(record.checkedAt))}</span></div>
      <div class="info"><small>สถานที่ตรวจ</small><span>${html(record.location || '—')}</span></div>
      ${record.lotNo ? `<div class="info"><small>Lot No.</small><span>${html(record.lotNo)}</span></div>` : ''}
    </div>
  </section>
  <section class="panel">
    <div class="panel-head"><h2>ผลตามเกณฑ์</h2></div>
    ${recordEvidence(job, record)}
  </section>${auditHistoryMarkup(job, record)}`;
}

function recordEvidence(job,record){
 const results=DOMAIN.criteria(job,record).map(c=>{
  const detail=DOMAIN.criterionValue(record,c);
  return `<article class="criterion-evidence"><div class="criterion-result"><span>${html(c.label)}</span>${detail.result?resultBadge(detail.result):'<span class="result-tag pending">กำลังดำเนินการ</span>'}</div>
   ${detail.note&&detail.note!==detail.ngDetail?`<p class="record-note">${html(detail.note)}</p>`:''}${detail.ngDetail?`<p class="record-note ng-note">NG: ${html(detail.ngDetail)}</p>`:''}
   <small class="hint">${detail.updatedAt ? 'แก้ล่าสุด '+niceDate(detail.updatedAt)+' · ' : ''}ผู้ตรวจ ${html(detail.inspector || record.inspector || record.checkedBy || '—')}</small></article>`;
 }).join('');
 return `${Number(record.schemaVersion)!==2?'<p class="notice warning">ข้อมูลรุ่นเดิมบางรายการยังต้องตรวจยืนยันผล</p>':''}${results||'<p class="hint">ไม่มีผลรายเกณฑ์</p>'}
 ${record.note?`<div class="record-extra"><h3>หมายเหตุรวม</h3><p class="record-note">${html(record.note)}</p></div>`:''}
 ${['OK','NG'].includes(vehicleInspection(job,record).status)?`<div class="record-extra result-summary"><span class="result-summary-badge ${vehicleInspection(job,record).status==='NG'?'ng':'ok'}" aria-label="ผลตรวจรวม ${vehicleInspection(job,record).status}">${vehicleInspection(job,record).status}</span></div>`:''}
 <div class="record-extra"><h3>รูป Label / PIN</h3>${recordPictures(record)}</div>`;
}
function auditHistoryMarkup(job,record){
 const history=Array.isArray(record.auditHistory)?record.auditHistory:[];
 return `<details class="panel audit-history"><summary>ประวัติการแก้ไข (${history.length})</summary>${MOCK?'<p class="hint">ประวัติจำลอง ไม่ใช่ audit ของบริษัท</p>':''}${history.length?[...history].reverse().map(entry=>`<article class="audit-entry"><h3>${html(entry.actor||'—')} · ${niceDate(entry.at)}</h3><small class="hint">Version ${html(entry.version)} · Request ${html(entry.requestId)}</small>${(entry.changes||[]).map(change=>`<p>${html(DOMAIN.criteria(job,record).find(c=>c.id===change.criterionId)?.label||change.criterionId)}: ${html(change.result||'กำลังดำเนินการ')}${change.note?' · '+html(change.note):''}${change.ngDetail?' · NG: '+html(change.ngDetail):''}</p>`).join('')}</article>`).join(''):'<p class="hint">ยังไม่มีประวัติจากบริการอ่านข้อมูล</p>'}</details>`;
}
function groupedVehicles(job,records,active,completed){
 // One unified list: unfinished inspections come first even across different Models.
 const sorted=[...records].sort((a,b)=>
   Number(!vehicleInspection(job,b).complete)-Number(!vehicleInspection(job,a).complete) ||
   text(b.checkedAt).localeCompare(text(a.checkedAt)) ||
   (Number(b.sharePointItemId)||0)-(Number(a.sharePointItemId)||0));
 const pending=sorted.filter(r=>!vehicleInspection(job,r).complete);
 const done=sorted.filter(r=>vehicleInspection(job,r).complete);
 const output=rows=>rows.map(record=>completed?reportRecord(job,record):recordLine(job,record,active)).join('');
 return (pending.length?`<section class="vehicle-priority-group"><h3>${icon('clock')} กำลังดำเนินการ <span class="pill">${pending.length} คัน</span></h3>${output(pending)}</section>`:'')+
 (done.length?`<section class="vehicle-priority-group"><h3>${icon('check')} ตรวจครบแล้ว <span class="pill">${done.length} คัน</span></h3>${output(done)}</section>`:'');
}


function reportRecord(job, record) {
  const inspection = vehicleInspection(job, record);
  const meta = [record.product || job.product, record.model || job.model, record.lotNo && 'Lot ' + record.lotNo,
    niceDate(record.checkedAt), record.inspector || record.checkedBy].filter(Boolean).join(' · ');
  return `<details class="report-record">
    <summary><span class="vehicle-identity">${vehicleBadge(inspection)}<strong>${html(record.serial || '— (ไม่ระบุ Serial)')}</strong></span><span class="report-vehicle-meta">${html(meta)}</span></summary>
    <div class="report-evidence">${recordEvidence(job, record)}</div>
  </details>`;
}

function reportSummary(job, records) {
  const counts = records.reduce((total, record) => {
    const { status } = vehicleInspection(job, record);
    if (status) total[status]++;
    return total;
  }, { OK: 0, NG: 0, pending: 0 });
  const unknown = records.length - counts.OK - counts.NG - counts.pending;
  const incomplete = StockDomain.summary([{ ...job, records }]).incomplete;
  const criteria = [...new Set(records.flatMap(record => recordCriteria(job, record)))].sort();
  return `<section class="panel report-summary">
    <div class="panel-head"><h2>Inspection Summary</h2></div>
    <div class="vehicle-stats-section">${unitStats([{...job, records}])}</div>
    ${incomplete ? `<p class="hint">มี ${incomplete} คันที่ตรวจไม่ครบ (รวมคันที่พบ NG)</p>` : ''}
    ${unknown ? `<p class="hint">มี ${unknown} คันที่ยังไม่มีข้อมูลผลตรวจ</p>` : ''}
    ${criteria.map(slot => {
      const results = records.map(record => resultCode(record['result' + slot]));
      return `<div class="criterion-result"><span>${html(criterionLabel(job, slot))}</span>
        <span class="criterion-count"><span class="result-tag ok">OK ${results.filter(result => result === 'OK').length}</span>
        <span class="result-tag ng">NG ${results.filter(result => result === 'NG').length}</span></span></div>`;
    }).join('')}
  </section>`;
}

function jobInspectors(job) {
 const names=new Set();
 for(const record of liveRecords(job)){
  const person=text(record.inspector||record.checkedBy);
  if(person)names.add(person);
  for(const value of Array.isArray(record.criterionResults)?record.criterionResults:[]){
   const name=text(value.inspector);if(name)names.add(name);
  }
 }
 return [...names];
}

async function renderSlideImage(key,mode,button) {
 const job=findJob();
 if(app.page!=='jobdetail'||!job)return;
 if(!['job-details','job-summary'].includes(key))return;
 const original=document.querySelector('[data-slide-capture="'+key+'"]');
 if(!original)return;
 const textBefore=button.textContent;
 button.disabled=true;button.textContent='กำลังสร้างภาพ…';
 let host;
 try {
  if(typeof window.html2canvas!=='function'){
   if(!window.stockImageCapturePromise){
    window.stockImageCapturePromise=new Promise((resolve,reject)=>{
     const script=document.createElement('script');
     script.src='https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js';
     script.onload=()=>typeof window.html2canvas==='function'?resolve():reject(Error('เครื่องมือสร้างรูปไม่พร้อม'));
     script.onerror=()=>reject(Error('โหลดเครื่องมือสร้างรูปไม่สำเร็จ'));
     document.head.append(script);
    }).catch(error=>{window.stockImageCapturePromise=null;throw error});
   }
   await window.stockImageCapturePromise;
  }
  host=document.createElement('div');host.className='slide-image-export';
  const clone=original.cloneNode(true);host.append(clone);document.body.append(host);
  await Promise.all([...clone.querySelectorAll('img')].map(img=>img.complete?Promise.resolve():new Promise(resolve=>{
   const timer=setTimeout(resolve,4500);
   img.addEventListener('load',()=>{clearTimeout(timer);resolve()},{once:true});
   img.addEventListener('error',()=>{clearTimeout(timer);resolve()},{once:true});
  })));
  // Keep circular and portrait references proportional in copied PNGs.
  for(const img of clone.querySelectorAll('.reference-photo img')){
   if(!img.naturalWidth||!img.naturalHeight)continue;
   const maxWidth=Math.max(1,img.parentElement.clientWidth-12),maxHeight=265;
   const ratio=Math.min(maxWidth/img.naturalWidth,maxHeight/img.naturalHeight);
   Object.assign(img.style,{width:Math.round(img.naturalWidth*ratio)+'px',height:Math.round(img.naturalHeight*ratio)+'px',objectFit:'fill',maxWidth:'none',maxHeight:'none'});
  }
  await document.fonts.ready;
  const canvas=await window.html2canvas(clone,{backgroundColor:'#fff',scale:3,useCORS:true,allowTaint:false,logging:false});
  const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
  if(!blob)throw Error('ไม่สามารถสร้างภาพ PNG ได้');
  if(mode==='copy'){
   if(!navigator.clipboard?.write||typeof ClipboardItem==='undefined')throw Error('เบราว์เซอร์ไม่รองรับคัดลอกภาพ กรุณาบันทึก PNG');
   await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);
   showFeedback('คัดลอกภาพแล้ว · กด Ctrl+V ใน PowerPoint ได้เลย','success');
  }else{
   const url=URL.createObjectURL(blob),a=document.createElement('a');
   a.href=url;a.download='STK_'+job.id.replace(/[^A-Za-z0-9_-]/g,'_')+'_'+key+'.png';
   document.body.append(a);a.click();a.remove();
   setTimeout(()=>URL.revokeObjectURL(url),10000);
   showFeedback('บันทึกภาพ PNG แล้ว','success');
  }
 }catch(error){showFeedback('สร้างภาพไม่สำเร็จ: '+text(error?.message||'ไม่ทราบสาเหตุ'),'warning')}
 finally{host?.remove();button.disabled=false;button.textContent=textBefore}
}

function recordedInspectorTeam(job) {
 const names=jobInspectors(job);
 if(!names.length)return '';
 return '<section class="panel inspection-team-history"><h2>'+icon('users')+' ผู้ร่วมตรวจที่บันทึกผลแล้ว</h2>'+
  '<p class="hint">รายชื่อนี้มาจากผลตรวจรายคัน ไม่ใช่รายชื่อผู้ได้รับมอบหมายงาน</p>'+
  '<div class="member-directory-grid">'+names.map(name=>{
   const matches=app.members.filter(member=>member.fullName===name);
   const member=matches.length===1?matches[0]:null;
   const avatar=member?.avatarUrl
    ? '<img class="member-photo" src="'+html(member.avatarUrl)+'" alt="" loading="lazy">'
    : '<span class="member-photo member-initial">'+html(Array.from(name)[0]||'?')+'</span>';
   return '<article class="member-directory-card">'+avatar+'<div><strong>'+html(name)+'</strong>'+
    '<span>'+html(member?.nickname||'ผู้ตรวจ')+'</span></div></article>';
  }).join('')+'</div></section>';
}

function renderDetail() {
  const job = findJob();
  const root = $('detailContent');
  if (!job) {
    root.innerHTML = '<p class="empty">ไม่พบงานนี้ กรุณาย้อนกลับเพื่อเลือกงานอีกครั้ง</p>';
    return;
  }
  const records = liveRecords(job);
  const active = job.status === 'progress';
  const completed = finished(job);
  const criteria = criteriaSlots(job);
  const counts = { all: records.length, OK: 0, NG: 0, pending: 0 };
  if (app.recordFilter === 'NA') app.recordFilter = 'pending';
  const filtered = records.filter(record => {
    const inspection = vehicleInspection(job, record);
    const category = inspection.complete ? inspection.status : 'pending';
    if (Object.hasOwn(counts,category)) counts[category]++;
    return app.recordFilter === 'all' || category === app.recordFilter;
  }).sort((a, b) =>
    Number(!vehicleInspection(job,b).complete) - Number(!vehicleInspection(job,a).complete) ||
    text(b.checkedAt).localeCompare(text(a.checkedAt)) ||
    (Number(b.sharePointItemId) || 0) - (Number(a.sharePointItemId) || 0));
  const filters = [['all', 'รถในรายการทั้งหมด'], ['OK', 'OK'], ['NG', 'NG']];
  if (active || counts.pending || app.recordFilter === 'pending') filters.push(['pending', 'กำลังดำเนินการ']);
  const url = reportLink(job);
  const target = Number(job.targetUnits);
  const incomplete = records.filter(record => !vehicleInspection(job, record).complete).length;
  const isNew = job.status === 'new';
  root.classList.remove('detail-with-vehicle-sidebar');
  const action = isNew ? `<button class="btn primary" type="button" data-action="select-job">${icon('check')} ตั้งค่าก่อนเริ่มตรวจ</button>` :
    active ? `<button class="btn primary" type="button" data-action="inspect-job">${icon('plus')} เพิ่มการตรวจ</button>` :
    '';
  root.innerHTML = `<section class="panel job-detail-head">
    ${completed ? '<p class="report-caption">Report Preview</p>' : ''}
    <div class="detail-kicker"><span>${html(claimNumber(job))}</span>${statusBadge(job.status)}${active ? starButton(job) : ''}</div>
    <div class="job-title-row"><h1 tabindex="-1">${html(job.title)}</h1>
      ${active ? `<button class="btn ghost sm edit-job-button" type="button" data-action="edit-job">${icon('edit')} แก้รายละเอียดงาน</button>` : ''}
    </div>
    ${active ? `<div class="detail-actions start-inspection">${action}</div>` : ''}
    <div class="job-inspection-summary" style="grid-template-columns:repeat(2,minmax(0,1fr))" aria-label="สรุปจำนวนรถที่ตรวจ">
      <article class="job-inspection-summary-card total">
        <span class="job-inspection-summary-label">${icon('truck')} รถในรายการ</span>
        <strong>${records.length}</strong>
        <small>${target > 0 ? 'เป้าหมาย ' + target + ' คัน' : 'จำนวนรถทั้งหมดในงานนี้'}</small>
      </article>
      <article class="job-inspection-summary-card done">
        <span class="job-inspection-summary-label">${icon('check')} เสร็จแล้ว</span>
        <strong>${records.length - incomplete}</strong>
        <small>ตรวจครบทุกเกณฑ์ · OK ${counts.OK} / NG ${counts.NG}</small>
      </article>
    </div>
    ${job.detail && text(job.detail) !== job.title ? `<p class="detail-desc">${html(job.detail)}</p>` : ''}
    <div class="detail-info">
      <div class="info"><small>Control / Type of Problem</small><span>${jobClassification(job)}</span></div><div class="info"><small>ClaimType</small><span>${html(job.claimCategory || '—')}</span></div>
      <div class="info"><small>เลขที่เคลม (DocNo2)</small><span>${html(job.docNo2||'—')}</span></div>
      <div class="info"><small>Product · Model</small><span>${html(groupLabel(job) || '—')}</span></div>
      ${job.inspectionLocation ? `<div class="info"><small>จุดตรวจ</small><span>${html(job.inspectionLocation)}</span></div>` : ''}
      ${completed && openedDate(job) ? `<div class="info"><small>Start Date</small><span>${niceDate(openedDate(job))}</span></div>` : ''}
      ${completed && dateValue(job.closedAt) ? `<div class="info"><small>Completion Date</small><span>${niceDate(job.closedAt)}</span></div>` : ''}
    </div>
    ${jobDetailsCapture(job)}
    ${inspectionSummaryCapture(job)}
    ${job.notes ? `<section class="inspection-info-section notes-visible"><h2>หมายเหตุงาน</h2><p class="detail-desc">${html(job.notes)}</p></section>` : ''}
    ${action && !active ? `<div class="detail-actions">${action}</div>` : ''}
  </section>
  ${renderJobTeam(job)}
  ${recordedInspectorTeam(job)}

  ${detailNotice(job)}${transferMarkup(job)}

  ${completed ? `<section class="panel completed-work-records-intro"><h2>${icon('clipboard-check')} ประวัติการตรวจทั้งหมด</h2></section>` : ''}
  ${isNew ? '' : `<div class="vehicle-board-layout"><section class="panel vehicle-records-panel">
    <div class="panel-head"><div><h2>รถในรายการ</h2><span class="muted">${records.length} คัน${target > 0 ? ' จาก ' + target : ''}</span></div>
      ${active && !app.loadError ? `<button class="btn ghost sm" type="button" data-action="refresh-jobs">${icon('refresh')} รีเฟรช</button>` : ''}</div>
    ${!app.recordRead ? '<p class="hint">ยังไม่มีข้อมูลรายการตรวจรายคันจากฐานข้อมูล</p>' : ''}
    <div class="filters vehicle-filters" role="group" aria-label="กรองผลตรวจรถ">
      ${filters.map(([value, label]) =>
        `<button class="filter-chip ${app.recordFilter === value ? 'active' : ''}" type="button" data-record-filter="${value}" aria-pressed="${app.recordFilter === value}">
          ${label} <span>${counts[value]}</span></button>`).join('')}
    </div>
    ${filtered.length ? groupedVehicles(job, filtered, active, completed) :
      `<p class="empty">${records.length ? 'ไม่มีรถในผลตรวจที่เลือก' : 'ยังไม่มีรถที่บันทึกผลตรวจ'}</p>`}
  </section><aside class="vehicle-status-sidebar" aria-label="สถานะการตรวจรายคัน">
    <div class="vehicle-status-mini done"><span class="vehicle-status-mini-label">${icon('check')} ตรวจสำเร็จ</span><strong>${records.length-incomplete}</strong><small>คันที่ตรวจครบทุกเกณฑ์</small></div>
  </aside></div>`}
  ${active ? `<div class="finish-actions">
    ${!records.length ? '<p class="hint">บันทึกผลอย่างน้อย 1 คันเพื่อจบการตรวจ</p>' : ''}
    ${incomplete ? `<p class="hint">ตรวจรถที่ค้างอีก ${incomplete} คันให้ครบก่อนจบงาน</p>` : ''}
    <button class="btn finish" type="button" data-action="finish-job">${icon('check')} จบการตรวจ</button>
    <div class="finish-job-feedback" id="finishJobFeedback" role="status" aria-live="polite" ${app.detailMessage?.jobId === job.id && app.detailMessage.text ? '' : 'hidden'}>${html(app.detailMessage?.jobId === job.id ? app.detailMessage.text : '')}</div>
  </div>` : ''}`;
}

function detailNotice(job) {
  const status = app.detailMessage?.jobId === job.id ? app.detailMessage : null;
  const waiting = app.pending.has(jobScope(job));
  const message = status?.text || (waiting ? 'รับคำขอแล้ว กำลังรอยืนยันผลบันทึก' :
    app.loadError ? 'ข้อมูลหน้านี้อาจไม่ใช่ข้อมูลล่าสุด' : '');
  const variant = status?.kind || (waiting || app.loadError ? 'warning' : '');
  return `<div id="detailMessage" class="notice ${variant}" role="status"${message ? '' : ' hidden'}>${html(message)}</div>
    ${app.loadError ? '<button class="btn secondary" type="button" data-action="refresh-jobs">โหลดข้อมูลอีกครั้ง</button>' : ''}
    ${pendingControls(jobScope(job))}`;
}

const field = (id, label, value = '', options = {}) => `<div class="field">
  <label for="${id}">${html(label)}${options.required ? ' *' : ''}</label>
  <input class="control" id="${id}" type="${options.type || 'text'}" ${options.required ? 'required' : ''}
    ${options.readOnly ? 'readonly' : ''}
    ${options.serial ? 'autocapitalize="characters" spellcheck="false" autocomplete="off"' : ''}
    maxlength="${options.max || 700}" value="${html(value)}" placeholder="${html(options.placeholder || '')}">
</div>`;
const area = (id, label, value = '', { max = 1200, rows = 2, required = false } = {}) => `<div class="field"><label for="${id}">${html(label)}</label>
  <textarea class="control" id="${id}" ${required ? 'required' : ''} maxlength="${max}" rows="${rows}">${html(value)}</textarea></div>`;

function formFoot(label, scope) {
  return `<div class="form-foot">
    <div id="formMessage" class="saving-indicator" role="status" aria-live="polite"></div>
    <div id="formPending">${pendingControls(scope)}</div>
    <div id="formRefresh" hidden><button class="btn secondary" type="button" data-action="refresh-jobs">โหลดข้อมูลอีกครั้ง</button></div>
    <button class="btn ghost" type="button" data-action="back">ย้อนกลับ</button>
    <button class="btn ghost" type="button" data-action="discard-draft">ล้างร่าง</button>
    <button class="btn primary" type="submit" id="formSubmit">${html(label)}</button>
  </div>`;
}

function criteriaEditor(job) {
  const shown = slot => slot === 1 || !!text(job?.['result' + slot + 'Criteria']);
  return `<div class="section-title"><h2>เกณฑ์ตรวจ</h2><small class="hint">อย่างน้อย 1 เกณฑ์ · ระบบปัจจุบันรองรับ 4 เกณฑ์</small></div>
    <div class="criteria-editor" id="criteriaEditor">${SUPPORTED_CRITERIA.map(slot => `<div data-criteria-row ${shown(slot) ? '' : 'hidden'}>
      ${field('jfCriteria' + slot, 'เกณฑ์ข้อ ' + slot, job?.['result' + slot + 'Criteria'], {
        placeholder: 'เช่น ไม่มีน้ำมันรั่วบริเวณจุดต่อ'
      })}</div>`).join('')}</div>
    <div><button class="btn secondary sm" type="button" data-action="add-criteria" ${SUPPORTED_CRITERIA.every(shown) ? 'hidden' : ''}>
      ${icon('plus')} เพิ่มเกณฑ์</button></div>`;
}

const INSPECTION_LOCATIONS=['AGLT','FGL','FI','Freezone','IDC','SKCA','TST','ลานจอด VN'];
const PROBLEM_TYPES=['Customer Claim','AD Claim','Yard claim','MFG In-house','Stop shipment'];
const CONTROL_LEVELS=['S','A'];
function jobSelect(id,label,value,options,required=true){
 const current=text(value),list=[...new Set([...options,...(current?[current]:[])])];
 return '<div class="field"><label for="'+id+'">'+html(label)+(required?' *':'')+'</label><select class="control" id="'+id+'" '+(required?'required':'')+'><option value="">เลือก '+html(label)+'</option>'+list.map(v=>'<option value="'+html(v)+'" '+(v===current?'selected':'')+'>'+html(id==='jfControl'?'Control '+v:v)+'</option>').join('')+'</select></div>';
}
function controlChoice(value){
 const current=text(value);
 return '<fieldset class="control-choice-field"><legend>Control S / Control A *</legend><div class="control-choice-grid">'+['S','A'].map(c=>'<label class="control-choice-card"><input type="radio" name="jfControl" value="'+c+'" '+(current===c?'checked':'')+' required><span class="control-symbol control-'+c.toLowerCase()+'">'+c+'</span><span>Control '+c+'</span><span class="control-choice-tick" aria-hidden="true">✓</span></label>').join('')+'</div></fieldset>';
}
function jobClassification(job){
 return '<span class="classification-badge '+(job.controlLevel==='S'?'control-s':job.controlLevel==='A'?'control-a':'')+'">'+html(job.controlLevel?'Control '+job.controlLevel:'ยังไม่ระบุ Control')+'</span> · '+html(job.problemType||'ยังไม่ระบุ Type of Problem')+' · '+html(job.inspectionLocation||'ยังไม่ระบุสถานที่');
}
function renderJobForm() {
  const job = app.editJob ? findJob() : null;
  if (app.editJob && !job) {
    navigate('jobdetail');
    return;
  }
  const manual = !job, starting = manual || job.status === 'new';
  const products = [...new Set([...app.products, job?.product].filter(Boolean))];
  const categories = [...new Set([...app.claimTypes, job?.claimCategory].filter(Boolean))];
  const scope = manual ? manualScope : jobScope(job);
  $('jobFormContent').innerHTML = `<div class="page-head"><div><h1 tabindex="-1">${manual ? 'สร้างงานตรวจ' : starting ? 'ตั้งค่าก่อนเริ่มตรวจ' : 'แก้รายละเอียดงาน'}</h1>
    ${job ? `<p>${html(claimNumber(job))}</p>` : ''}</div></div>
    <form class="panel wide-form" id="jobForm">
      <fieldset class="form-layout" id="formFields">
        ${field('jfProblem', 'ชื่อปัญหา', job?.title, { required: true, max: 240 })}
        <div class="section-title"><h2>ตั้งค่าการตรวจสอบ</h2></div>
        ${controlChoice(job?.controlLevel)}
        <div class="two-col">${jobSelect('jfProblemType','Type of Problem',job?.problemType,PROBLEM_TYPES)}${jobSelect('jfLocation','สถานที่ตรวจสอบ',job?.inspectionLocation,INSPECTION_LOCATIONS)}</div>
        ${field('jfDocNo2', 'เลขที่เคลม (DocNo2)', job?.docNo2, { max: 100, placeholder: 'กรอกเลขที่เคลม (ถ้ามี)', readOnly: Boolean(job?.docNo2 && !job?.manualDocNo2) })}
        <div class="two-col">
          ${manual ? `<div class="field"><label for="jfCategory">ClaimType *</label>
            <select class="control" id="jfCategory" required><option value="">เลือกประเภทเคลม</option>
              ${categories.map(category => `<option value="${html(category)}">${html(category)}</option>`).join('')}</select></div>` :
            field('jfCategory', 'ClaimType', job.claimCategory || '—', { readOnly: true })}
          <div class="field"><label for="jfClaimType">Product${manual ? ' *' : ''}</label>
            <select class="control" id="jfClaimType" ${manual ? 'required' : 'disabled'}><option value="">เลือก Product</option>
              ${products.map(product => `<option value="${html(product)}" ${job?.product === product ? 'selected' : ''}>${html(product)}</option>`).join('')}</select></div>
        </div>
        ${field('jfModel', 'Model เริ่มต้น', job ? inspectionModel(job) : '', { placeholder: 'เช่น L5018SP-CF', required: manual, max: 70 })}
        ${area('jfModels', 'รุ่นที่เกี่ยวข้อง (คั่นด้วย comma หรือขึ้นบรรทัดใหม่)', selectedModels(job).join(', '), {max:2000})}
        <fieldset class="scope-products product-options"><legend>Product เพิ่มเติมในงานนี้</legend>${GROUPS.map(product => `<label><input type="checkbox" name="affectedProduct" value="${product}" ${selectedProducts(job).includes(product) ? 'checked' : ''}> ${product}</label>`).join('')}</fieldset>
        ${job ? `<p class="hint">เลือก Product และ Model แยกได้ในผลตรวจแต่ละคัน</p>` : ''}
        ${job?.detail && text(job.detail) !== job.title ? `<div class="method-box"><h3>รายละเอียดปัญหา</h3><p>${html(job.detail)}</p></div>` : ''}
        <div class="section-title"><h2>รูปตัวอย่าง</h2><span class="hint">ไม่บังคับ</span></div>
        <div class="two-col">
          <div class="reference-field ok">${photoInput('ok', job?.okPictureUrl, 'OK Reference')}</div>
          <div class="reference-field ng">${photoInput('ng', job?.ngPictureUrl, 'NG Reference')}</div>
        </div>
        ${photoConnectionHint()}
        ${field('jfTarget', 'จำนวนเป้าหมาย (คัน)', job?.targetUnits ?? '', { type: 'number', max: 7 })}

        ${area('jfMethod', 'Checking Method *', job?.checkingMethod, { required: true, max: 255, rows: 4 })}
        ${criteriaEditor(job)}
        ${area('jfNotes', 'หมายเหตุงาน', job?.notes, { max: 700 })}
      </fieldset>
      ${formFoot(manual ? 'สร้างงานและเริ่มตรวจ' : starting ? 'บันทึกและเริ่มตรวจ' : 'บันทึกรายละเอียดงาน', scope)}
    </form>
    ${job ? `<section class="panel delete-job-section" aria-label="จัดการงาน">
      <h2>จัดการงาน</h2>
      <p class="hint">ลบงานนี้ออกจากรายการในระบบ โดยเก็บผลตรวจรถ รูปภาพ และประวัติไว้ ไม่ใช่การลบข้อมูลถาวร</p>
      <button class="btn secondary sm danger" type="button" data-action="archive-job">${icon('archive')} ลบงานนี้ (นำออกจากระบบ)</button>
    </section>` : ''}`;
  syncFormControls();
}

function photoInput(slot, value, label) {
  const url = safeLink(value);
  return `<div class="camera-slot">
    <strong>${label}</strong>
    <input id="photoValue${slot}" type="hidden" value="${html(url)}">
    <div class="camera-preview" id="cameraPreview${slot}">${url
      ? `<img src="${html(url)}" alt="${label}" data-reference-photo>` : 'ยังไม่เลือกรูป'}</div>
    <div class="camera-controls">
      <button class="btn secondary sm" type="button" data-pick-file="capture${slot}">${icon('camera')} ถ่ายรูป</button>
      <input hidden id="capture${slot}" type="file" accept="image/*" capture="environment" data-photo-slot="${slot}">
      <button class="btn ghost sm" type="button" data-pick-file="choose${slot}">เลือกจากอัลบั้ม</button>
      <input hidden id="choose${slot}" type="file" accept="image/*" data-photo-slot="${slot}">
      <button class="btn ghost sm danger" type="button" data-photo-remove="${slot}" ${url ? '' : 'hidden'}>ลบรูป</button>
    </div>
    <p class="camera-state" id="cameraState${slot}" role="status">${url ? 'มีรูปที่บันทึกแล้ว' : ''}</p>
  </div>`;
}

function photoConnectionHint() {
 return PHOTO_UPLOAD_API_URL ? '<p class="hint">รูปภาพจะถูกบันทึกหลังจากบันทึกผลตรวจสำเร็จ</p>' : '<p class="hint">ยังไม่เชื่อมระบบอัปโหลดรูปภาพ</p>';
}

function renderInspectionSetup(job) {
  $('inspectionContent').innerHTML = `<div class="page-head"><div><h1 tabindex="-1">เพิ่มการตรวจ</h1>
    <p>${html(job.title)}</p></div></div>
    <form class="panel wide-form" id="inspectionSetupForm">
      <fieldset class="form-layout" id="formFields">
        <p class="hint">งานนี้ยังไม่มีเกณฑ์ตรวจ กรอกชื่อเกณฑ์ครั้งเดียวเพื่อใช้ตรวจรถทุกคันในงานนี้</p>
        ${criteriaEditor(job)}
      </fieldset>
      ${formFoot('บันทึกเกณฑ์และไปตรวจรถ', jobScope(job))}
    </form>`;
  syncFormControls();
}

function modelChoices(job, product) {
  return DOMAIN.list([...app.modelMaster.filter(row => row.product === product).map(row => row.model), ...selectedModels(job).filter(model => !app.modelMaster.some(row => row.model === model) || app.modelMaster.some(row => row.model === model && row.product === product))]);
}
function renderInspection() {
  const job=findJob(),record=job&&liveRecords(job).find(r=>r.id===app.editRecord);
  if(!job||job.status!=='progress'||app.editRecord&&!record)return navigate('jobdetail');
  const criteria=DOMAIN.criteria(job,record||{});
  if(!criteria.length)return renderInspectionSetup(job);
  app.inspectionBaseline=record?inspectionSnapshot(job,record):'';
  const products=selectedProducts(job),product=record?.product||products[0]||job.product;
  const model=record?.model||(selectedModels(job).length===1?selectedModels(job)[0]:'');
  $('inspectionContent').innerHTML=`<div class="page-head"><div><p class="eyebrow">VEHICLE INSPECTION</p><h1 tabindex="-1">${record?'ตรวจต่อ / แก้ไขผล':'เพิ่มการตรวจ'}</h1><p>${html(job.title)}</p></div></div>
  <form class="panel wide-form" id="inspectionForm" data-record-slots="${criteria.map(c=>c.slot).join(' ')}"><fieldset class="form-layout" id="formFields">
    <div class="inspector-banner"><span class="inspector-banner-label">${icon('user')} ผู้ตรวจ</span><strong>${html(memberName() || 'ยังไม่พบชื่อผู้ตรวจ')}</strong><small>${record ? 'ผู้ที่กำลังแก้ไขผลตรวจ' : 'ผู้บันทึกผลตรวจครั้งนี้'}</small></div>
    ${record?'':`<button type="button" class="btn secondary scan-button" data-action="scan-qr">${icon('qr')} สแกน PIN / Serial</button>`}
    <div class="two-col">
      ${field('insSerial','PIN / Serial Number',record?.serial,{required:true,readOnly:!!record,serial:true,max:65,placeholder:'เช่น KBULLCDCHPTD10006'})}
      <div class="field"><label for="insProduct">Product *</label><select id="insProduct" class="control" required>${products.map(p=>`<option value="${html(p)}" ${p===product?'selected':''}>${html(p)}</option>`).join('')}</select></div>
      <div class="field"><label for="insModel">Model *</label><input id="insModel" class="control" list="inspectionModels" required maxlength="70" value="${html(model)}" placeholder="ค้นหารุ่น หรือกรอกเอง" autocomplete="off"><datalist id="inspectionModels">${modelChoices(job,product).map(m=>`<option value="${html(m)}"></option>`).join('')}</datalist></div>
      ${field('insDate','วันที่ตรวจ',dateValue(record?.checkedAt)||dateValue(new Date()),{type:'date',required:true})}
    </div>
    <p class="hint">${html(app.modelMasterSource||'ยังไม่พบ Model Master · ตัวเลือกอ้างอิงจากขอบเขต Job')} · ไม่อนุมาน Model จาก PIN</p>
    <div class="two-col location-fields">${jobSelect('insLocation','สถานที่ตรวจสอบ',record?.location||job.inspectionLocation,INSPECTION_LOCATIONS,false)}</div>
    <p class="hint">${jobClassification(job)}</p><section class="inspection-info-section method-visible"><h2>${icon('clipboard')} วิธีการตรวจ</h2><p class="inspection-intro">${html(job.checkingMethod||'ยังไม่ระบุวิธีตรวจ')}</p></section>
    <section class="inspection-info-section criteria-visible"><h2>${icon('check')} เกณฑ์การตรวจ</h2>
    <ol>${criteria.map(c=>`<li>${html(c.label)}</li>`).join('')}</ol></section>
    <section class="inspection-reference-group"><h3>รูปอ้างอิงการตรวจ</h3>${referencePictures(job)}</section>
    <div class="inspection-title"><h2>ผลตรวจรายเกณฑ์</h2><small class="hint">${criteria.length} ข้อ</small></div>
    <p class="hint">ไม่ต้องเลือก OK/NG ทุกข้อก็สามารถบันทึกได้ · ช่องที่ยังไม่เลือกเป็นกำลังดำเนินการ · กดผลที่เลือกซ้ำเพื่อยกเลิก</p>
    <div class="check-table">${criteria.map(c=>{
      const detail=DOMAIN.criterionValue(record||{},c),chosen=detail.result;
      return `<article class="check-row" data-state="${chosen.toLowerCase()||'pending'}"><div class="check-description" id="checkLabel${c.slot}">${html(c.label)}</div>
        <div class="check-choices" role="group" aria-labelledby="checkLabel${c.slot}">${['OK','NG'].map(value=>`<button class="pick-result ${chosen===value?'selected '+value.toLowerCase():''}" type="button" data-result-slot="${c.slot}" data-result-value="${value}" aria-pressed="${chosen===value}">${value}</button>`).join('')}</div>
        <input id="insR${c.slot}" type="hidden" value="${html(chosen)}">
        <div class="criterion-notes inline-notes"><div class="optional-body">${area('insNote'+c.slot,'หมายเหตุ (กรณี NG ต้องระบุ)',detail.note||detail.ngDetail,{max:500})}</div></div>
        ${(detail.updatedAt || detail.inspector || record?.inspector || record?.checkedBy)?`<small class="hint">${detail.updatedAt?'แก้ล่าสุด '+html(niceDate(detail.updatedAt))+' · ':''}ผู้ตรวจ ${html(detail.inspector || record?.inspector || record?.checkedBy || '—')}</small>`:''}</article>`;
    }).join('')}</div>
    <div id="liveOverallResult" class="live-result" aria-live="polite"></div>
    <div class="inspection-global-notes" id="inspectionNotes">${area('insRemarks','หมายเหตุรวม (ไม่บังคับ)',record?.note)}</div>
    <details class="optional-detail" id="optionalPhotos" ${record?.photoSlots?.some(Boolean)?'open':''}><summary>รูป Label / PIN <span>ไม่บังคับ</span></summary><div class="optional-body">${photoConnectionHint()}${photoInput(1,record?.photoSlots?.[0],'รูป Label / PIN ของรถคันนี้')}</div></details>
    </fieldset>${formFoot('บันทึกผลตรวจ',jobScope(job))}</form>`;
  $('insProduct').addEventListener('change',()=>{const choices=modelChoices(job,val('insProduct'));$('inspectionModels').innerHTML=choices.map(m=>`<option value="${html(m)}"></option>`).join('');$('insModel').value='';app.dirty=true;persistDraft()});
  updateQuickResult();syncFormControls();
}
function formRecord() {
  const job=findJob();
  return {schemaVersion:2,criterionResults:DOMAIN.criteria(job).map(c=>({criterionId:c.id,result:val('insR'+c.slot),note:val('insNote'+c.slot),ngDetail:val('insR'+c.slot)==='NG'?val('insNote'+c.slot):''}))};
}
function refreshCriterionColors(){
 for(const row of document.querySelectorAll('.check-row')){
  const first=row.querySelector('[data-result-slot]');if(!first)continue;const value=val('insR'+first.dataset.resultSlot);row.dataset.state=value.toLowerCase()||'pending';
  for(const button of row.querySelectorAll('[data-result-slot]')){const selected=button.dataset.resultValue===value;button.className='pick-result'+(selected?' selected '+value.toLowerCase():'');button.setAttribute('aria-pressed',String(selected))}
 }
}
function updateQuickResult(){
 if(!$('liveOverallResult'))return;
 const result=DOMAIN.inspection(findJob(),formRecord());
 $('liveOverallResult').className='live-result '+result.status.toLowerCase();
 $('liveOverallResult').innerHTML=`${vehicleBadge(result)} ${vehicleProgress(result)}`;
 refreshCriterionColors();
}


function renderMembers() {
 const root=$('membersContent');
 if(!root)return;
 if(!app.membersReady){
  root.innerHTML='<div class="notice warning">ยังแสดงรายชื่อสมาชิกไม่ได้ กรุณาลองใหม่อีกครั้ง</div>';
  return;
 }
 const people=[...app.members].sort((a,b)=>a.fullName.localeCompare(b.fullName,'th'));
 const picture=person=>person.avatarUrl
  ? '<img class="member-photo" src="'+html(person.avatarUrl)+'" alt="" loading="lazy" referrerpolicy="no-referrer">'
  : '<span class="member-photo member-initial">'+html(Array.from(person.fullName)[0]||'?')+'</span>';
 root.innerHTML='<div class="member-directory-top"><h2>สมาชิกที่ใช้งานระบบ</h2><span>'+people.length+' คน</span></div>'+
  '<p class="hint">รายชื่อสมาชิกที่ได้รับอนุมัติให้ใช้งาน</p>'+
  (people.length?'<div class="member-directory-grid">'+people.map(person=>
   '<article class="member-directory-card">'+picture(person)+'<div><strong>'+html(person.fullName)+'</strong>'+
   '<span>'+html(person.nickname||'ไม่มีชื่อเล่น')+'</span><small>'+html(person.role||'Inspector')+'</small></div>'+
   (person.userId===app.line?.userId?'<span class="member-self">คุณ</span>':'')+'</article>'
  ).join('')+'</div>':'<p class="empty">ยังไม่มีสมาชิกที่ได้รับอนุมัติ</p>');
}

function renderCurrent() {
  const render = {
    home: renderHome, members: renderMembers, overview: renderOverview, monthdetail: renderMonthDetail, jobs: renderJobs, choose: renderChoose,
    reports: renderReports, reportpreview: renderReportPreview, jobdetail: renderDetail, recorddetail: renderRecordDetail
  }[app.page];
  render?.();
  showReadState();
}

const isForm = page => page === 'jobform' || page === 'inspection';
const detailPages = ['choose', 'jobdetail', 'jobform', 'inspection', 'recorddetail', 'monthdetail', 'reportpreview'];

function closeMobileNav(restoreFocus=false){
 const root=$('appMain'),backdrop=$('mobileNavBackdrop'),toggle=$('mobileNavToggle');
 if(!root||!backdrop||!toggle)return;
 const wasOpen=root.classList.contains('mobile-nav-open');
 root.classList.remove('mobile-nav-open');backdrop.hidden=true;
 toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-label','เปิดเมนูด้านซ้าย');
 if(restoreFocus&&wasOpen)toggle.focus({preventScroll:true});
}
function openMobileNav(){
 const root=$('appMain'),sidebar=$('mainSidebar'),backdrop=$('mobileNavBackdrop'),toggle=$('mobileNavToggle');
 if(!root||!sidebar||!backdrop||!toggle||!window.matchMedia('(max-width:840px)').matches)return;
 root.classList.add('mobile-nav-open');backdrop.hidden=false;
 toggle.setAttribute('aria-expanded','true');toggle.setAttribute('aria-label','ปิดเมนูด้านซ้าย');
 sidebar.querySelector('.mobile-nav-close')?.focus({preventScroll:true});
}
function navigate(page, focus = false) {
  if (!app.member || !Object.hasOwn(TITLES, page)) return;
  StockQR.stop();
  closeMobileNav();
  app.page = page;
  $('jobFormContent').replaceChildren();
  $('inspectionContent').replaceChildren();
  app.inspectionBaseline = '';
  app.dirty = false;
  clearPhotoDraft();
  $('appMain').classList.toggle('form-page', isForm(page));
  $('backButton').hidden = !detailPages.includes(page);
  $('homeTitle').hidden = false;
  $('workspace').classList.toggle('home-page', page === 'home');
  for (const view of document.querySelectorAll('.view')) view.classList.toggle('active', view.id === page);
  const related = ['jobdetail', 'recorddetail'].includes(page);
  const current = page === 'inspection' ? 'inspection' : page === 'reportpreview' ? 'reports' : page === 'monthdetail' || related && app.detailOrigin === 'monthdetail' ? 'overview' :
    related && app.detailOrigin === 'reports' ? 'reports' : related && (app.detailOrigin === 'myjobs' || app.detailOrigin === 'home') ? 'home' : detailPages.includes(page) ? 'jobs' : page;
  for (const button of document.querySelectorAll('.nav-btn[data-nav]')) {
    button.classList.toggle('active', button.dataset.nav === current);
    if (button.dataset.nav === current) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  if (page === 'jobform') renderJobForm();
  else if (page === 'inspection') renderInspection();
  else renderCurrent();
  if (isForm(page)) restoreDraft();
  loadVisiblePhotos(page);
  window.scrollTo(0, 0);
  showReadState();
  if (focus) (page === 'home' ? $('topBrand') : $(page)).querySelector('h1')?.focus({ preventScroll: true });
}

function selectJob(key, origin = app.page) {
  if (!findJob(key)) return;
  if (app.selected !== key) app.detailMessage = null;
  Object.assign(app, { selected: key, editRecord: '', recordFilter: 'all', detailOrigin: origin });
  navigate('jobdetail', true);
}

function back() {
  if (app.page === 'reportpreview') navigate('reports', true);
  else if (app.page === 'monthdetail') navigate('overview', true);
  else if (app.page === 'choose') navigate(app.chooseOrigin, true);
  else if (app.page === 'jobdetail') navigate(app.detailOrigin==='myjobs'?'home':app.detailOrigin, true);
  else if (['recorddetail', 'inspection'].includes(app.page) || app.editJob) navigate('jobdetail', true);
  else navigate(app.detailOrigin, true);
}

function currentScope() {
  if (app.page === 'jobform' && !app.editJob) return manualScope;
  const job = findJob();
  return job ? jobScope(job) : '';
}

function syncFormControls() {
  if (!isForm(app.page)) return;
  const pending = app.pending.has(currentScope());
  $('formFields').disabled = app.busy;
  $('formSubmit').disabled = app.busy || pending || !liveWritesAllowed();
  $('formSubmit').setAttribute('aria-busy', String(app.busy));
  $('formPending').innerHTML = pendingControls(currentScope());
  for (const button of $('formPending').querySelectorAll('button')) button.disabled = app.busy;
  if (pending && !$('formMessage').textContent) {
    showFeedback('มีคำขอที่รอยืนยันผลบันทึก', 'warning');
  }
}

function showFeedback(message, kind = '') {
  message=friendlyMessage(message);
  if (app.busy && $('writeProgressMessage')) {
    // The overlay follows the actual write/confirmation stage, not a timer.
    const note = text(message);
    if (note && !/^(?:ยังยืนยัน|ติดต่อ STK_08 ไม่สำเร็จ)/.test(note))
      $('writeProgressMessage').textContent = note;
  }
  if (isForm(app.page)) {
    const output = $('formMessage');
    output.textContent = message;
    output.className = 'saving-indicator' + (kind ? ' ' + kind : '');
    return;
  }
  const job = findJob();
  if (job) {
    app.detailMessage = { jobId: job.id, text: message, kind };
    const output = $('detailMessage');
    if (output) {
      output.hidden = !message;
      output.textContent = message;
      output.className = 'notice' + (kind ? ' ' + kind : '');
    }
    const finishOutput = $('finishJobFeedback');
    if (finishOutput) {
      finishOutput.hidden = !message;
      finishOutput.textContent = message;
      finishOutput.className = 'finish-job-feedback' + (kind ? ' ' + kind : '');
    }
  }
}

function setBusy(busy) {
  app.busy = busy;
  $('workspace').classList.toggle('write-busy', busy);
  const overlay = $('writeProgressOverlay');
  if (overlay) {
    overlay.hidden = !busy;
    if (busy) $('writeProgressMessage').textContent = 'กำลังบันทึกข้อมูล กรุณาอย่าปิดหน้านี้…';
  }
  syncFormControls();
  showReadState();
}

function confirmAction(title, message, label = 'ยืนยัน', variant = '') {
  const dialog = $('confirmDialog');
  if (!dialog.showModal) return Promise.resolve(window.confirm(title + '\n\n' + message));
  if (dialog.open) return Promise.resolve(false);
  $('confirmTitle').textContent = title;
  $('confirmText').textContent = message;
  $('confirmButton').textContent = label;
  $('confirmButton').classList.toggle('danger-confirm', variant === 'danger');
  dialog.returnValue = 'cancel';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
    dialog.showModal();
  });
}

async function leaveForm() {
  if (!app.dirty || !isForm(app.page)) return true;
  return confirmAction('ออกจากหน้านี้', 'ข้อมูลที่ยังไม่บันทึกจะถูกล้างเมื่อออกจากหน้านี้', 'ออกจากหน้า');
}

async function withWrite(operation) {
  if (app.busy) return;
  if (!liveWritesAllowed()) return showFeedback('ยังไม่เปิดการบันทึกข้อมูลจริง', 'error');
  if (app.partial) return showFeedback('ข้อมูลไม่ครบ กรุณาโหลดข้อมูลครบก่อนบันทึก', 'error');
  if (app.jobsLoading || !app.jobsLive) {
    showFeedback('กรุณาโหลดข้อมูลให้สำเร็จก่อนบันทึก', 'error');
    return;
  }
  setBusy(true);
  try {
    await operation();
  } catch (error) {
    console.warn('Write failed',error);
    showFeedback(friendlyMessage(error.message || 'ส่งคำขอไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'), 'error');
  } finally {
    releaseWrite();
  }
}

function releaseWrite() {
  setBusy(false);
  if (app.page === 'jobdetail') renderDetail();
}

const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function confirmPending(scope, attempts = 7) {
  const pending = app.pending.get(scope);
  const epoch = sessionEpoch;
  if (!pending) return true;
  let newest, lastReadError = '';
  const deadline = Date.now() + 100000;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempts > 1) await delay(attempt ? 1900 : 650);
    const remaining = deadline - Date.now();
    if (remaining < 500) break;
    try {
      newest = await readJobs(Math.min(45000, remaining));
    } catch (error) {
      lastReadError = text(error?.message || 'ไม่ทราบสาเหตุ');
      newest = null;
      continue;
    }
    if (epoch !== sessionEpoch || !app.member || app.pending.get(scope)!==pending) return false;
    if (newest.partial || newest.status !== 'OK') {
      lastReadError = 'STK_07 ส่งข้อมูลไม่ครบ (status: ' + text(newest.status) + ', partial: ' + String(!!newest.partial) + ')';
      newest = null;
      continue;
    }
    const jobs = newest.jobs.filter(Boolean).map(normalizeJob);
    const deletingJob = pending.descriptor.action === 'deleteJob';
    const correlatedCreates = pending.descriptor.action === 'createJob' ? jobs.filter(job => operationIdentity(pending.descriptor,job)) : [];
    if (correlatedCreates.length > 1) { showFeedback('พบงานที่มีรหัสคำขอซ้ำ กรุณาให้ผู้ดูแลตรวจสอบ','warning'); return false; }
    const correlatedSaves = pending.descriptor.action==='saveInspection' ? jobs.filter(job=>{
      const d=pending.descriptor,p=d.payload;
      return job.id===p.jobKey&&Number(job.sharePointItemId)===Number(p.itemId)&&liveRecords(job).filter(record=>
        record.clientRequestId===d.clientRequestId&&record.serial.toUpperCase()===text(p.serial).toUpperCase()&&
        (!p.recordItemId||Number(record.sharePointItemId)===Number(p.recordItemId))&&
        Number(record.sharePointItemId)>0).length===1;
    }) : [];
    const match = deletingJob
      ? (pending.descriptor.response?.status === 'WRITE_REQUEST_ACCEPTED' &&
         newest.status === 'OK' &&
         !jobs.some(job => job.id === pending.descriptor.payload.jobKey))
      : pending.descriptor.action === 'createJob' ? correlatedCreates[0] : jobs.find(job => pending.matches(job, newest)) || (correlatedSaves.length===1?correlatedSaves[0]:null);
    if (match) {
      app.pending.delete(scope);
      if (!persistPending()) { app.pending.set(scope,pending); showFeedback('ยืนยันข้อมูลแล้ว แต่ยังบันทึกสถานะในเครื่องไม่ได้ กรุณาตรวจสอบอีกครั้ง','warning'); return false; }
      clearSavedDraft(scope);
      applyJobs(newest);
      if (pending.descriptor.action === 'createJob' && !pending.matches(match,newest)) {
        selectJob(match.id,'jobs');
        showFeedback('พบงานที่สร้างสำเร็จแล้ว กรุณาตรวจสอบรายละเอียดและรูปภาพของงานเดิมก่อนเริ่มตรวจ ไม่ต้องสร้างงานซ้ำ','warning');
        return true;
      }
      if(pending.descriptor.action==='saveInspection'&&!pending.matches(match,newest)){
        selectJob(match.id,'jobs');
        showFeedback('พบรายการที่บันทึกด้วยรหัสคำขอนี้แล้ว แต่รายละเอียดบางช่องไม่ตรง กรุณาเปิดรถเดิมตรวจสอบและแก้ไข ไม่ต้องสร้างรถใหม่','warning');
        return true;
      }
      await pending.onSaved(deletingJob ? null : match);
      return true;
    }
  }
  if (newest && app.member) applyJobs(newest);
  const pendingAction = pending.descriptor.action === 'finishJob' ? 'จบการตรวจ' :
    pending.descriptor.action === 'saveInspection' ? 'บันทึกผลตรวจรถ' :
    pending.descriptor.action === 'deleteInspection' ? 'ลบรถ' :
    pending.descriptor.action === 'deleteJob' ? 'ลบงาน' :
    pending.descriptor.action === 'archiveJob' ? 'นำงานออกจากระบบ' : pending.descriptor.action;
  const diagnosis = newest
    ? 'STK_07 อ่านข้อมูลได้ แต่ยังไม่พบผลที่ยืนยันคำขอนี้'
    : 'STK_07 อ่านผลยืนยันไม่ได้: ' + (lastReadError || 'ไม่มีการตอบกลับ');
  console.warn('Pending write still unconfirmed', {action:pendingAction,diagnosis});
  showFeedback('ยังตรวจสอบผลการ'+pendingAction+'ไม่เสร็จ กรุณากด “ตรวจสอบผลบันทึก” และอย่าส่งซ้ำ', 'warning');
  return false;
}

async function trackWrite(scope, action, payload, makeMatcher, onSaved) {
  if (app.pending.has(scope)) { showFeedback('คำขอก่อนหน้ายังไม่ยืนยัน กรุณาตรวจสอบผลก่อน', 'warning'); return false; }
  const descriptor = { scope, action, payload, clientRequestId: crypto.randomUUID(), createdAt: new Date().toISOString(), response: null };
  const pending = { descriptor, matches: job => operationMatches(descriptor, job), onSaved };
  app.pending.set(scope, pending);
  if (!persistPending()) {
    app.pending.delete(scope);
    throw Error('บันทึกข้อมูลชั่วคราวไม่ได้ กรุณาตรวจสอบพื้นที่เก็บข้อมูลของอุปกรณ์');
  }
  showFeedback('กำลังส่งคำขอ…');
  let response;
  try {
    response = await post(WRITE_API_URL, action, { payload, clientRequestId: descriptor.clientRequestId });
  } catch (error) {
    console.warn('Write submission could not be confirmed',error);
    showFeedback('ยังยืนยันผลการส่งข้อมูลไม่ได้ กรุณากด “ตรวจสอบผลบันทึก” ก่อน อย่าส่งซ้ำ', 'warning');
    return false;
  }
  const code = text(response?.status || response?.code || 'UNKNOWN_RESPONSE');
  const detail = text(response?.message).slice(0, 260);
  // Preserve the transport result for diagnostics without storing LINE tokens.
  descriptor.response = { requestId: text(response?.requestId), status: code };
  persistPending();
  // These states are explicit server-side rejections: STK_08 has not handed
  // anything to STK_06. Other states could have side effects; keep the journal.
  const definitelyNotSubmitted = new Set([
    'WRITE_REJECTED', 'WRITE_BRIDGE_NOT_CONFIGURED', 'NOT_APPROVED',
    'NOT_REGISTERED', 'TOKEN_REQUIRED', 'INVALID_INPUT', 'BAD_ACTION',
    'INVALID_ACTION', 'INVALID_REQUEST', 'PERMISSION_DENIED'
  ]);
  if (definitelyNotSubmitted.has(code)) {
    app.pending.delete(scope);
    persistPending();
    syncFormControls();
    console.warn('Write rejected before processing',{code,detail});
    showFeedback(code==='NOT_APPROVED'||code==='PERMISSION_DENIED'?'บัญชีนี้ยังไม่มีสิทธิ์ทำรายการ กรุณาติดต่อผู้ดูแล':'ทำรายการไม่สำเร็จ กรุณาตรวจสอบข้อมูลแล้วลองอีกครั้ง', 'error');
    return false;
  }
  if (code !== 'WRITE_REQUEST_ACCEPTED') {
    console.warn('Write status unconfirmed',{code,detail});
    showFeedback('ยังยืนยันผลการบันทึกไม่ได้ กรุณากด “ตรวจสอบผลบันทึก” และอย่าส่งซ้ำ', 'warning');
    return false;
  }
  const matches = makeMatcher(response);
  pending.matches = job => operationIdentity(descriptor,job) && matches(job);
  persistPending();
  showFeedback('รับคำขอแล้ว กำลังตรวจสอบผลบันทึก…');
  return confirmPending(scope);
}

async function recoverPendingFinish() {
  const job=findJob();
  if(!job || app.page!=='jobdetail') return;
  const scope=jobScope(job);
  const pending=app.pending.get(scope);
  if(!pending || !['finishJob','saveInspection','updateJob','selectJob'].includes(pending.descriptor.action)) {
    return showFeedback('ไม่พบคำขอจบงานที่ค้างสำหรับงานนี้','warning');
  }
  if(app.busy || app.jobsLoading) return;
  if(!await confirmAction(
    'ตรวจสอบคำขอบันทึกที่ค้าง',
    'ระบบจะตรวจสอบผลการบันทึกล่าสุดก่อน\n\nหากต้องการปลดรายการที่ค้าง ต้องให้ผู้ดูแลตรวจสอบก่อนว่าการส่งครั้งเดิมไม่ได้กำลังทำงานอยู่\n\nขั้นตอนนี้จะยังไม่จบงานหรือส่งคำสั่งใหม่',
    'อ่านสถานะล่าสุด'
  )) return;
  setBusy(true);
  try {
    const data=await readJobs();
    if(data.status!=='OK'||data.partial) {
      return showFeedback('ข้อมูลล่าสุดยังไม่ครบ กรุณาลองใหม่อีกครั้ง','warning');
    }
    const latest=data.jobs.filter(Boolean).map(normalizeJob).find(item=>item.id===job.id);
    if(!latest || Number(latest.sharePointItemId)!==Number(pending.descriptor.payload.itemId) ||
       pending.descriptor.payload.jobKey!==job.id) {
      return showFeedback('รายการนี้มีข้อมูลเปลี่ยนไป กรุณาติดต่อผู้ดูแลก่อนทำรายการต่อ','warning');
    }
    if(finished(latest)) {
      applyJobs(data);
      const confirmed=app.pending.get(scope);
      if(confirmed===pending){
        app.pending.delete(scope);
        if(!persistPending()){app.pending.set(scope,pending);return showFeedback('เก็บผลยืนยันในอุปกรณ์ไม่ได้ จึงยังไม่ปลดคำขอ','error')}
      }
      app.reportJob=job.id;
      navigate('reports',true);
      return;
    }
    if(latest.status!=='progress') {
      applyJobs(data);
      return showFeedback('สถานะงานเปลี่ยนไป กรุณาโหลดรายการใหม่','warning');
    }
    const records=liveRecords(latest);
    if(!records.length || records.some(record=>!vehicleInspection(latest,record).complete)) {
      applyJobs(data);
      return showFeedback('ข้อมูลล่าสุดยังมีรถที่ตรวจไม่ครบ กรุณาตรวจให้ครบก่อน','warning');
    }
    if(app.pending.get(scope)!==pending) return showFeedback('คำขอค้างเปลี่ยนระหว่างตรวจสอบ กรุณาโหลดใหม่','warning');
    const request=String(pending.descriptor.clientRequestId||'');
    const approved=await confirmAction(
       'ตรวจสอบรายการค้าง',
       'โปรดยืนยันว่าผู้ดูแลตรวจสอบแล้วว่าไม่มีการบันทึกเดิมกำลังดำเนินการ\n\nรายการนี้ยังไม่จบ ระบบจะปลดเฉพาะคำขอที่ค้างในอุปกรณ์ ไม่ลบข้อมูลรถหรือรูป และไม่ส่งคำสั่งใหม่\n\nหากไม่แน่ใจ ให้กดยกเลิกและติดต่อผู้ดูแล',
       'ยืนยัน',
       'danger'
     );
    if(!approved) return;
    if(app.pending.get(scope)!==pending) return;
    // Keep a local recovery audit separate from the write journal. If storage
    // is inaccessible, do not remove the pending safeguard.
    const auditKey='stock-finish-recovery-v1:'+storageIdentity();
    try {
      const old=JSON.parse(localStorage.getItem(auditKey)||'[]');
      const entries=Array.isArray(old)?old:[];
      entries.push({jobKey:job.id,itemId:Number(latest.sharePointItemId),clientRequestId:request,action:pending.descriptor.action,recoveredAt:new Date().toISOString()});
      localStorage.setItem(auditKey,JSON.stringify(entries.slice(-30)));
    }catch(error){
      return showFeedback('บันทึกประวัติการปลดคำขอไม่ได้ จึงยังไม่ปลดคำขอ','error');
    }
    app.pending.delete(scope);
    if(!persistPending()){
      app.pending.set(scope,pending);
      return showFeedback('เก็บสถานะคำขอใหม่ไม่ได้ ระบบคงคำขอเดิมไว้','error');
    }
    applyJobs(data);
    showFeedback('ตรวจสอบรายการค้างเรียบร้อยแล้ว · งานยังไม่จบ หากต้องการจบงานให้กด “จบการตรวจ” อีกครั้ง','success');
  } catch(error) {
    console.warn('Pending finish recovery failed',error);
    showFeedback('ยังตรวจสอบรายการค้างไม่ได้ กรุณาติดต่อผู้ดูแล และอย่ากดส่งซ้ำ','warning');
  } finally {
    releaseWrite();
  }
}

async function recoverPendingCreate() {
  const scope=manualScope, pending=app.pending.get(scope), epoch=sessionEpoch;
  if (!pending || pending.descriptor.action!=='createJob' || app.busy || app.jobsLoading || !liveWritesAllowed()) return;
  setBusy(true);
  try {
    const data=await readJobs();
    if(epoch!==sessionEpoch || app.pending.get(scope)!==pending || data.status!=='OK' || data.partial)
      return showFeedback('ยังอ่านข้อมูลล่าสุดไม่ครบ จึงไม่ปลดคำขอ','warning');
    const jobs=data.jobs.filter(Boolean).map(normalizeJob);
    const d=pending.descriptor;
    const possible=jobs.some(job=>operationIdentity(d,job) || (text(job.title)===text(d.payload.title) && text(job.model)===text(d.payload.model)));
    if(possible) return showFeedback('พบงานที่อาจตรงกับคำขอเดิม กรุณาติดต่อผู้ดูแลเพื่อตรวจสอบก่อน','warning');
    if(!await confirmAction('กู้คืนคำขอสร้างงานที่ล้มเหลว',
      'ให้ผู้ดูแลตรวจสอบ Run History ของคำขอเดิมและยืนยันว่า CreateManualJob ล้มเหลวก่อนสร้างรายการ ไม่มีการทำงานหรือ retry ค้าง และไม่มีรายการใน STK_Jobs เท่านั้น หากไม่แน่ใจให้ยกเลิก\nRequest ID: '+d.clientRequestId,
      'ยืนยันว่าบันทึกไม่สำเร็จ','danger')) return;
    if(epoch!==sessionEpoch || app.pending.get(scope)!==pending) return;
    const key='stock-create-recovery-v1:'+storageIdentity();
    const old=JSON.parse(localStorage.getItem(key)||'[]');
    localStorage.setItem(key,JSON.stringify([...(Array.isArray(old)?old:[]),{clientRequestId:d.clientRequestId,recoveredAt:new Date().toISOString()}].slice(-30)));
    app.pending.delete(scope);
    if(!persistPending()){app.pending.set(scope,pending);return showFeedback('ไม่สามารถเก็บสถานะใหม่ได้','error')}
    syncFormControls();
    showFeedback('ปลดคำขอเดิมแล้ว กรุณาแก้ไขข้อมูลก่อนสร้างงานใหม่','success');
  } catch(error) { console.warn('Create recovery failed',error);showFeedback('ยังปลดคำขอไม่ได้ กรุณาติดต่อผู้ดูแล','warning'); }
  finally {releaseWrite();}
}

async function recheckSave() {
  const scope = currentScope();
  const pending = app.pending.get(scope);
  if (!pending || app.busy || app.jobsLoading) return;
  if (app.capabilities.requestStatus) {
    try {
      const status = await post(JOBS_API_URL, 'requestStatus', {clientRequestId:pending.descriptor.clientRequestId});
      if (status.status === 'WRITE_REJECTED') { app.pending.delete(scope); persistPending(); syncFormControls(); return showFeedback(status.message || 'ระบบยืนยันว่าไม่บันทึกคำขอนี้ กรุณาโหลดข้อมูลล่าสุด', 'error'); }
    } catch { /* Read-back below is still safe; never resend. */ }
  }
  if (!pending.descriptor.response) pending.matches = job => operationMatches(pending.descriptor, job);
  setBusy(true);
  try {
    if (pending.descriptor.action !== 'selectJob') { await confirmPending(scope, 2); return; }
    const epoch = sessionEpoch;
    const d = pending.descriptor;
    const data = await readJobs();
    if (epoch !== sessionEpoch || app.pending.get(scope) !== pending) return;
    if (data.status !== 'OK' || data.partial) return showFeedback('ข้อมูลล่าสุดยังไม่ครบ กรุณาลองใหม่','warning');
    const latest = data.jobs.filter(Boolean).map(normalizeJob).find(j => j.id === d.payload.jobKey && Number(j.sharePointItemId) === Number(d.payload.itemId));
    if (!latest) return showFeedback('ไม่พบงานเดิม กรุณาติดต่อผู้ดูแล','warning');
    if (latest.status === 'progress') { await confirmPending(scope, 1); return; }
    if (latest.status !== 'new' || text(latest.version) !== text(d.payload.expectedJobVersion)) return showFeedback('สถานะหรือรายละเอียดงานเปลี่ยนแล้ว กรุณาติดต่อผู้ดูแล','warning');
    if (!await confirmAction('ลองเริ่มงานอีกครั้ง','ตรวจสอบแล้วว่างานเดิมยังไม่ได้เริ่ม ระบบจะส่งคำสั่งเลือกงานเดิมอีกครั้งโดยไม่สร้างงานใหม่','ลองใหม่')) return;
    if (epoch !== sessionEpoch || app.pending.get(scope) !== pending || !liveWritesAllowed()) return;
    showFeedback('กำลังส่งคำสั่งเริ่มงานอีกครั้ง…');
    const response = await post(WRITE_API_URL, 'selectJob', {payload:d.payload,clientRequestId:d.clientRequestId});
    d.response = {requestId:text(response?.requestId),status:text(response?.status)};
    persistPending();
    await confirmPending(scope);
  } catch(error) {
    console.warn('Write recovery failed',error);
    showFeedback('ยังตรวจสอบหรือเริ่มงานไม่ได้ ข้อมูลเดิมยังอยู่ กรุณาลองใหม่','warning');
  } finally { releaseWrite(); }
}

function jobData(job) {
  if (!job) return { jobKey: '', itemId: 0 };
  const itemId = Number(job.sharePointItemId);
  if (!job.id || !Number.isSafeInteger(itemId) || itemId < 1) throw Error('ไม่พบ Item ID ที่ใช้บันทึก กรุณาโหลดงานอีกครั้ง');
  return { jobKey: job.id, itemId, expectedJobVersion: job.version };
}
const validModel = /^[\p{L}\p{N} _./-]{1,70}$/u;
function inspectionModel(job) {
  return [job.defaultInspectionModel, job.model].find(model => validModel.test(text(model))) || '';
}

const serialPattern = /^[A-Z0-9_.-]{3,65}$/;
const jobFields = { docNo2:'jfDocNo2', inspectionLocation:'jfLocation', checkingMethod:'jfMethod', ...Object.fromEntries(SLOTS.map(slot => ['result'+slot+'Criteria', 'jfCriteria'+slot])), okPictureUrl:'photoValueok', ngPictureUrl:'photoValueng', methodPictureUrl:'photoValuemethod', notes:'jfNotes' };

function jobDetailsMatch(job, fields) {
  const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key,stable(value[key])])) : value;
  const normalize = value => Array.isArray(value) || value && typeof value === 'object' ? JSON.stringify(stable(value)) : text(value).replace(/\r\n/g, '\n');
  return Object.entries(fields).every(([key, value]) =>
    normalize(key === 'notes' ? job.storedNotes : (job.legacyPhotoUrls&&key in job.legacyPhotoUrls ? job.legacyPhotoUrls[key] : job[key])) === normalize(value));
}

function validationError(message, inputId) {
  showFeedback(message, 'error');
  const input = $(inputId) || (inputId==='jfControl'?document.querySelector('input[name="jfControl"]'):null);
  const details = input?.closest('details');
  if (details) details.open = true;
  input?.focus();
}

// The existing write endpoint stores the product in claimType and accepts up to 700 characters in Notes.
// Keep the extra job fields in a delimited header so older notes and existing Flows continue to work.
const notesHeader = '[Stock Inspection]';
function decodeJobNotes(value) {
  const storedNotes = text(value);
  const [header, ...rest] = storedNotes.replace(/\r\n/g, '\n').split('\n\n');
  if (!header.startsWith(notesHeader + '\n')) {
    return { storedNotes, notes: storedNotes, claimCategory: '', startedBy: '', startedAt: '', defaultInspectionModel: '', controlLevel:'', problemType:'' };
  }
  const lines = header.split('\n');
  const read = label => text(lines.find(line => line.startsWith(label))?.slice(label.length));
  return {
    storedNotes, notes: rest.join('\n\n'), claimCategory: read('ประเภทเคลม: '), controlLevel: read('Control: '), problemType: read('Type of Problem: '),
    startedBy: read('ผู้เริ่มตรวจ: '), startedAt: read('เริ่มตรวจเมื่อ: '), defaultInspectionModel: read('รุ่นเริ่มต้นสำหรับตรวจ: '), manualDocNo2: read('DocNo2: ')
  };
}

function encodeJobNotes({ notes, claimCategory, startedBy, startedAt, defaultInspectionModel, manualDocNo2, controlLevel, problemType }) {
  const fields = [
    ['ประเภทเคลม', claimCategory], ['ผู้เริ่มตรวจ', startedBy], ['เริ่มตรวจเมื่อ', startedAt],
    ['รุ่นเริ่มต้นสำหรับตรวจ', defaultInspectionModel], ['DocNo2', manualDocNo2], ['Control', controlLevel], ['Type of Problem', problemType]
  ].filter(([, value]) => text(value));
  if (!fields.length) return notes;
  const metadata = fields.map(([label, value]) => label + ': ' + text(value).replace(/[\r\n]+/g, ' '));
  return [notesHeader, ...metadata].join('\n') + (notes ? '\n\n' + notes : '');
}

async function archiveJobFromWeb() {
 const job=findJob();
 if(!job || job.status==='deleted') return;
 if(app.pending.has(jobScope(job))){
   const pending=app.pending.get(jobScope(job));
   await withWrite(async()=>{
     const resolved=await confirmPending(jobScope(job),2);
     if(resolved&&pending.descriptor.action!=='archiveJob')showFeedback('ตรวจสอบคำขอก่อนหน้าแล้ว กรุณาเปิดงานและกดลบงานอีกครั้ง','success');
   });
   return;
 }
 if(app.dirty)return showFeedback('มีแบบฟอร์มแก้ไขค้างอยู่ กรุณาออกจากแบบฟอร์มก่อน','warning');
 if(!await confirmAction('นำงานออกจากระบบ',
  'ต้องการนำงาน "'+job.title+'" ออกจากหน้ารายการหรือไม่?\n\nระบบจะเก็บผลตรวจรถ รูปภาพ และประวัติทั้งหมดไว้ งานจะถูกซ่อนหลังยืนยันการบันทึกสำเร็จ',
  'นำงานออก','danger'))return;
 await withWrite(async()=>{
  const data=await readJobs();
  if(data.status!=='OK'||data.partial)return showFeedback('ข้อมูลยังไม่ครบ กรุณาโหลดใหม่แล้วลองอีกครั้ง','warning');
  const current=data.jobs.filter(Boolean).map(normalizeJob).find(j=>j.id===job.id);
  if(!current||Number(current.sharePointItemId)!==Number(job.sharePointItemId)||
    current.status!==job.status||current.status==='deleted'){
    applyJobs(data);return showFeedback('สถานะหรือ Item ID งานเปลี่ยน กรุณารีเฟรชก่อน','warning');
  }
  await trackWrite(jobScope(current),'archiveJob',
   {...jobData(current),archiveStatus:'Deleted'},
   ()=>j=>j.id===current.id&&j.status==='deleted'&&
     Number(j.sharePointItemId)===Number(current.sharePointItemId),
   ()=>{
    app.selected='';app.reportJob='';app.editJob=false;app.dirty=false;
    navigate('jobs',true);
    showFeedback('นำงานออกจากหน้ารายการแล้ว และยังเก็บข้อมูลเดิมไว้','success');
   });
 });
}

async function finishJob() {
  const job=findJob();
  if(!job)return showFeedback('ไม่พบงานตรวจ กรุณาเปิดรายการงานอีกครั้ง','warning');
  if(finished(job)){app.reportJob=job.id;navigate('reports',true);return}
  if(job.status!=='progress')return showFeedback('กรุณาเริ่มตรวจงานก่อนจบการตรวจ','warning');
  if(app.pending.has(jobScope(job))){
    await withWrite(async()=>{await confirmPending(jobScope(job),2);});
    if(app.pending.has(jobScope(job))) {
      showFeedback('ยังมีคำขอเดิมค้าง กรุณาใช้ “ตรวจสอบรายการที่ค้าง” หลังผู้ดูแลยืนยันว่า Flow เดิมสิ้นสุดแล้ว','warning');
      $('detailMessage')?.scrollIntoView({behavior:'smooth',block:'center'});
      return;
    }
    if(app.page!=='jobdetail'||findJob()?.id!==job.id)return;
    return finishJob();
  }
  const records=liveRecords(job);
  if(!records.length){showFeedback('ยังจบงานไม่ได้ · ยังไม่มีรถที่บันทึกผล กรุณาตรวจอย่างน้อย 1 คัน','warning');return}
  const incomplete=records.filter(r=>!vehicleInspection(job,r).complete);
  if(incomplete.length){
    showFeedback('ยังจบงานไม่ได้ · มีรถตรวจไม่ครบ '+incomplete.length+' คัน กรุณาตรวจเกณฑ์ที่ค้างให้ครบก่อน','warning');
    window.alert('ยังจบการตรวจไม่ได้\n\nมีรถที่ยังตรวจไม่ครบ '+incomplete.length+' คัน\nกรุณากลับไปตรวจให้ครบก่อนจบงาน');
    return;
  }
  if(!await confirmAction('จบการตรวจ','ยืนยันปิดงานตรวจนี้ เมื่อบันทึกสำเร็จ งานจะย้ายไปหน้า Reports','จบการตรวจ'))return;
  showFeedback('กำลังตรวจข้อมูลล่าสุดก่อนส่งจบงาน…');
  await withWrite(async()=>{
    const {data,current}=await latestActiveJob(job);
    if(data.partial||data.status!=='OK'){
      return showFeedback('ข้อมูลยังไม่ครบ กรุณาโหลดใหม่ก่อนจบงาน','warning');
    }
    const latest=liveRecords(current);
    const missing=latest.filter(record=>!vehicleInspection(current,record).complete);
    if(!latest.length||missing.length){
      applyJobs(data);
      return showFeedback('ข้อมูลล่าสุดยังมีรถตรวจไม่ครบ '+missing.length+' คัน กรุณาตรวจให้ครบก่อนจบงาน','warning');
    }
    const success=await trackWrite(jobScope(current),'finishJob',jobData(current),
      ()=>item=>item.id===current.id&&finished(item),
      ()=>{app.reportJob=current.id;app.detailOrigin='reports';navigate('reports',true);});
    if(!success&&app.page==='jobdetail'&&app.pending.has(jobScope(current))) {
      // The write may already have reached STK_06: do not re-send or hide the
      // backend response. The persisted pending journal supports safe rechecks.
      $('detailMessage')?.scrollIntoView({behavior:'smooth',block:'center'});
    }
  });
}

async function openStartedMyJob(job) {
 const epoch=sessionEpoch,myId=text(app.line?.userId);
 if(job.status!=='progress')return false;
 if(myId&&!teamIds(job).includes(myId)&&!MOCK){
  try{
   const data=await teamRequest({action:'assign',jobKey:job.id,memberId:myId,enabled:true},30000);
   if(epoch!==sessionEpoch)return false;
   if(data.status!=='OK'||!Array.isArray(data.assignments))throw Error('Team assignment failed');
   app.teamAssignments=data.assignments;app.teamReady=true;
  }catch(error){console.warn('Self assignment after job start failed',error);}
 }
 if(epoch!==sessionEpoch)return false;
 if(!myJobs().some(item=>item.id===job.id)){
  selectJob(job.id,'jobs');
  showFeedback('เริ่มงานแล้ว แต่ยังไม่ยืนยันสมาชิกทีมตรวจ กรุณารีเฟรชงาน','warning');
  return false;
 }
 app.search='';app.claimFilter='';app.group='';app.modelFilter='';
 app.detailOrigin='home';app.editJob=false;
 navigate('home',true);
 showFeedback('เริ่มงานแล้ว · เพิ่มในงานของฉันเรียบร้อย','success');
 return true;
}

async function startSavedJob(job) {
 if(app.page!=='jobdetail'||app.selected!==job.id)selectJob(job.id,'jobs');
 if(job.status==='progress')return openStartedMyJob(job);
 if(job.status!=='new')return false;
 try{
  return await trackWrite(jobScope(job),'selectJob',jobData(job),
   ()=>current=>current.id===job.id&&current.status==='progress',
   current=>openStartedMyJob(current));
 }catch(error){
  showFeedback('บันทึกวิธีและเกณฑ์ตรวจแล้ว แต่ยังเริ่มงานไม่สำเร็จ กรุณาตรวจสอบผลบันทึกก่อนลองใหม่','warning');
  return false;
 }
}

async function submitJob(event) {
  event.preventDefault();
  const job = app.editJob ? findJob() : null;
  if (app.editJob && !job) return;
  const scope = job ? jobScope(job) : manualScope;
  if (app.busy || app.pending.has(scope) || job && finished(job)) return;
  if (!photosCanSave()) return;
  const starting = !job || job.status === 'new';
  const model = val('jfModel'), problem = val('jfProblem'), product = val('jfClaimType');
  const category = job ? job.claimCategory : val('jfCategory');
  if (!problem) return validationError('กรุณากรอกชื่อปัญหา', 'jfProblem');
  if (!job && !category) return validationError('กรุณาเลือกประเภทเคลม', 'jfCategory');
  if (!job && !app.products.includes(product)) return validationError('กรุณาเลือก Product', 'jfClaimType');
  if ((!job || model) && !validModel.test(model)) return validationError('กรุณาตรวจรูปแบบรุ่นรถ (สูงสุด 70 ตัวอักษร)', 'jfModel');
  if (!val('jfMethod')) return validationError('กรุณากรอกวิธีตรวจ', 'jfMethod');
  for (const id of ['jfMethod','jfLocation',...SLOTS.map(slot=>'jfCriteria'+slot)]) {
    if (val(id).length > 255) return validationError('ข้อความช่องนี้ยาวเกิน 255 ตัวอักษร กรุณาย่อก่อนบันทึก', id);
  }
  if (!SLOTS.some(slot => val('jfCriteria' + slot))) {
    return validationError('กรุณากรอกเกณฑ์ตรวจอย่างน้อย 1 ข้อ', 'jfCriteria1');
  }
  const targetRaw = val('jfTarget');
  const targetUnits = targetRaw === '' ? null : Number(targetRaw);
  if (targetUnits !== null && (!Number.isSafeInteger(targetUnits) || targetUnits < 0 || targetUnits > 9999999)) return validationError('เป้าหมายต้องเป็นจำนวนเต็มตั้งแต่ 0 ถึง 9999999', 'jfTarget');
  const values = Object.fromEntries(Object.entries(jobFields).map(([key, id]) => [key, val(id)]));
  // Supabase signed URLs are display-only; never persist them into Microsoft Lists.
  for(const key of ['okPictureUrl','ngPictureUrl','methodPictureUrl'])values[key]=job?.legacyPhotoUrls?.[key]||'';
  if (values.docNo2.length > 100) return validationError('DocNo2 ต้องไม่เกิน 100 ตัวอักษร', 'jfDocNo2');
  const notes = val('jfNotes');
  const controlLevel=text(document.querySelector('input[name="jfControl"]:checked')?.value),problemType=val('jfProblemType');
  if(!CONTROL_LEVELS.includes(controlLevel))return validationError('กรุณาเลือก Control S หรือ A','jfControl');
  if(!PROBLEM_TYPES.includes(problemType))return validationError('กรุณาเลือก Type of Problem','jfProblemType');
  if(!INSPECTION_LOCATIONS.includes(values.inspectionLocation))return validationError('กรุณาเลือกสถานที่ตรวจสอบ','jfLocation');
  values.notes = encodeJobNotes({
    notes, controlLevel, problemType, manualDocNo2: (!job || job.manualDocNo2 || !job.docNo2) ? values.docNo2 : '', claimCategory: category, startedBy: job?.startedBy || (starting ? memberName() : ''),
    startedAt: job?.startedAt || (starting ? dateValue(new Date()) : ''),
    defaultInspectionModel: job && model !== job.model ? model : ''
  });
  if (values.notes.length > 700) return validationError('หมายเหตุยาวเกินพื้นที่จัดเก็บ กรุณาย่อข้อความ', 'jfNotes');
  const affectedModels = DOMAIN.list([model, ...DOMAIN.list(val('jfModels'))]);
  if (affectedModels.some(model => !validModel.test(model))) return validationError('กรุณาตรวจรูปแบบรุ่นรถ', 'jfModels');
  const affectedProducts = DOMAIN.list([product, ...[...document.querySelectorAll('[name="affectedProduct"]:checked')].map(input => input.value)]);
  const criteria = SLOTS.filter(slot => text(values['result'+slot+'Criteria'])).map(slot => ({id:DOMAIN.criteria(job || {}).find(c => c.slot === slot)?.id || 'C'+slot,slot,label:values['result'+slot+'Criteria']}));
  Object.assign(values, { title: problem, targetUnits, affectedModels, affectedProducts, criteria, schemaVersion:2 });
  const payload = { ...jobData(job), ...values };
  const matchDetails = current => jobDetailsMatch(current, values);
  if (job && !app.photos.size && matchDetails(job)) {
    if (starting) await withWrite(() => startSavedJob(job));
    else showFeedback('ยังไม่มีรายละเอียดที่เปลี่ยนแปลง');
    return;
  }
  if (!job && !await confirmAction('สร้างงานตรวจ', problem + '\nรุ่น ' + model, 'สร้างและเริ่มตรวจ')) return;
  const photoFiles = selectedPhotoFiles();
  await withWrite(async () => {
    Object.assign(payload, values);
    if (job) {
      const latest = await readJobs();
      const currentRaw = latest.jobs.filter(Boolean).map(normalizeJob).find(item => item.id === job.id);
      if (!currentRaw || latest.partial) throw Error('ยังตรวจสอบข้อมูลงานล่าสุดไม่ได้');
      const currentJob = currentRaw;
      if (currentJob.status !== job.status || JSON.stringify([...Object.keys(jobFields), 'title', 'targetUnits', 'model'].map(key => currentJob[key])) !== JSON.stringify([...Object.keys(jobFields), 'title', 'targetUnits', 'model'].map(key => job[key]))) throw Error('รายละเอียดงานเปลี่ยนแล้ว กรุณาเปิดงานใหม่');
      if (liveRecords(currentJob).length && SLOTS.some(slot => text(values['result' + slot + 'Criteria']) !== text(currentJob['result' + slot + 'Criteria']))) throw Error('งานมีผลตรวจแล้ว ไม่สามารถเปลี่ยนเกณฑ์ที่ใช้แปลผลเดิมได้');
      await trackWrite(scope, 'updateJob', payload,
        () => current => persistedJobUpdateMatches(current, payload),
        async current => {
          if (app.page === 'jobform') navigate('jobdetail', true);
          if (starting) {
            await startSavedJob(current);
            if(photoFiles.length)await uploadSavedPhotos(photoFiles,current,'',current.sharePointItemId);
          } else if(photoFiles.length)await uploadSavedPhotos(photoFiles,current,'',current.sharePointItemId);
          else showFeedback('บันทึกรายละเอียดงานแล้ว','success');
        });
      return;
    }
    Object.assign(payload, { model, problem, claimType: product, detail: notes });
    await trackWrite(scope, 'createJob', payload, response => current => {
      const request = text(response.requestId);
      return !!request && [current.id, current.importKey].some(key => text(key).endsWith(request)) && matchDetails(current);
    }, async current => {
      await startSavedJob(current);
      if(photoFiles.length)await uploadSavedPhotos(photoFiles,current,'',current.sharePointItemId);
    });
  });
}

async function submitInspectionSetup(event) {
  event.preventDefault();
  const job = findJob();
  if (!job || job.status !== 'progress' || app.busy || app.pending.has(jobScope(job))) return;
  if (criteriaSlots(job).length) return navigate('inspection', true);
  const criteria = Object.fromEntries(SLOTS.map(slot => ['result' + slot + 'Criteria', val('jfCriteria' + slot)]));
  if (!Object.values(criteria).some(Boolean)) return validationError('กรุณากรอกชื่อเกณฑ์ตรวจอย่างน้อย 1 ข้อ', 'jfCriteria1');
  const fields = Object.fromEntries(Object.keys(jobFields).map(key => [key, text(job[key])]));
  const details = { ...fields, ...criteria, schemaVersion:2, criteria: SLOTS.filter(slot => criteria['result'+slot+'Criteria']).map(slot => ({id:'C'+slot,slot,label:criteria['result'+slot+'Criteria']})), notes: text(job.storedNotes) };
  await withWrite(() => trackWrite(jobScope(job), 'updateJob', { ...jobData(job), ...details },
    () => current => persistedJobUpdateMatches(current, { ...details, jobKey:job.id, expectedJobVersion:job.version }),
    current => {
      if (app.page === 'inspection' && app.selected === job.id) navigate('inspection', true);
      showFeedback(current.status === 'progress' ? 'บันทึกเกณฑ์แล้ว' : 'บันทึกเกณฑ์แล้ว สถานะงานมีการเปลี่ยนแปลง', 'success');
    }));
}

function formCriteria() {
  return text($('inspectionForm')?.dataset.recordSlots).split(' ').map(Number).filter(slot => SLOTS.includes(slot));
}

function ngCriteriaText(job, slots) {
  return slots.map(slot => criterionLabel(job, slot).slice(0, 260)).join('\n');
}

function inspectionNgDetail(job, results, existing) {
  const failed = SLOTS.filter(slot => results[slot - 1] === 'NG');
  if (!failed.length) return '';
  const sameFailedSlots = SLOTS.every(slot => failed.includes(slot) === (resultCode(existing?.['result' + slot]) === 'NG'));
  return sameFailedSlots && existing?.ngDetail ? text(existing.ngDetail) : ngCriteriaText(job, failed);
}

function recordMatches(record,payload){
 const job=findJob(payload.jobKey)||{criteria:payload.criteria||[]};
 const values=DOMAIN.criteria(job,record).every(c=>{
  const actual=DOMAIN.criterionValue(record,c),expected=payload.criterionResults?.find(x=>x.criterionId===c.id);
  return expected&&['result','note','ngDetail'].every(k=>text(actual[k])===text(expected[k]));
 });
 return (!payload.recordItemId||Number(record.sharePointItemId)===payload.recordItemId)&&record.serial.toUpperCase()===payload.serial&&
  record.product===payload.product&&text(record.model)===payload.model&&values&&
  text(record.location)===payload.location&&text(record.lotNo)===payload.lotNo&&dateValue(record.checkedAt)===payload.inspectionDate&&text(record.note)===payload.remarks&&
  text(record.ngDetail).replace(/\r\n/g,'\n')===text(payload.ngDetail).replace(/\r\n/g,'\n')&&text(record.legacyPhotoUrl1)===payload.photoUrl1&&Number(record.schemaVersion)===2&&
  DOMAIN.inspection(job,record).overallResult===payload.overallResult&&DOMAIN.inspection(job,record).isComplete===payload.isComplete;
}
function inspectionSnapshot(job,record){return JSON.stringify([record.version,DOMAIN.criteria(job,record).map(c=>[c.label,DOMAIN.criterionValue(record,c)]),record.product,record.model,record.location,record.lotNo,record.checkedAt,record.note,record.ngDetail,record.legacyPhotoUrl1])}
async function latestActiveJob(job){
 const data=await readJobs();const current=data.jobs.filter(Boolean).map(normalizeJob).find(item=>item.id===job.id);
 if(data.status!=='OK'||data.partial)throw Error('ข้อมูลล่าสุดยังไม่ครบ กรุณาลองใหม่');
 if(!current||current.status!=='progress'||Number(current.sharePointItemId)!==Number(job.sharePointItemId)){applyJobs(data);throw Error('งานนี้เปลี่ยนสถานะ กรุณาเปิดงานล่าสุด')}
 return {data,current};
}
async function submitInspection(event){
 event.preventDefault();const job=findJob();if(!job||job.status!=='progress'||app.busy||app.pending.has(jobScope(job)))return;
 const existing=liveRecords(job).find(r=>r.id===app.editRecord);if(app.editRecord&&!existing)return showFeedback('ไม่พบผลเดิม กรุณาเปิดรายการใหม่','error');
 const serial=val('insSerial').toUpperCase(),model=val('insModel'),product=val('insProduct'),recordItemId=Number(existing?.sharePointItemId||0);
 if(!serialPattern.test(serial))return validationError('PIN / Serial ใช้ A–Z, ตัวเลข จุด ขีด หรือขีดล่าง 3–65 ตัว','insSerial');
 if(existing&&(!Number.isSafeInteger(recordItemId)||recordItemId<1))return showFeedback('ไม่พบ Item ID เดิม','error');
 if(!validModel.test(model))return validationError('กรุณาระบุ Model ตามป้ายรถ','insModel');
 if(!selectedProducts(job).includes(product))return validationError('Product ไม่อยู่ในขอบเขตงาน','insProduct');
 if(!StockDomain.validDate(val('insDate'),dateValue(new Date())))return validationError('วันที่ไม่ถูกต้องหรืออยู่ในอนาคต','insDate');
 if(!existing&&liveRecords(job).some(r=>r.serial.toUpperCase()===serial))return validationError('มีเลขตัวรถนี้ในงานแล้ว เปิดรายการเดิมเพื่อตรวจต่อ','insSerial');
 const record=formRecord(),cs=DOMAIN.criteria(job);if(!cs.length)return showFeedback('ต้องมีเกณฑ์ตรวจอย่างน้อยหนึ่งข้อ','error');
 const ng=record.criterionResults.filter(c=>c.result==='NG');
 if(ng.some(c=>!text(c.ngDetail)))return showFeedback('กรุณากรอกหมายเหตุสำหรับเกณฑ์ที่เลือก NG ก่อนบันทึก','warning');
 const aggregate=DOMAIN.inspection(job,record),changes=DOMAIN.changes(job,existing,record);
 if(!aggregate.complete)return showFeedback('กรุณาตรวจครบทุกเกณฑ์ หรือระบุผล NG ที่พบก่อนบันทึก','warning');
 const payload={...jobData(job),schemaVersion:2,recordItemId,serial,product,model,location:val('insLocation'),expectedVersion:existing?.version??null,
  criteria:cs,criterionResults:record.criterionResults,changes,overallResult:aggregate.overallResult,isComplete:aggregate.isComplete,
  lotNo:existing?.lotNo||'',inspectionDate:val('insDate'),remarks:val('insRemarks'),photoUrl1:existing?.legacyPhotoUrl1||'',
  ngDetail:ng.map(r=>[cs.find(c=>c.id===r.criterionId)?.label,r.ngDetail].filter(Boolean).join(': ')).join('\n'),
  ...Object.fromEntries(cs.map(c=>['result'+c.slot,record.criterionResults.find(r=>r.criterionId===c.id).result]))};
 if(existing&&!app.photos.size&&recordMatches(existing,payload))return showFeedback('ยังไม่มีข้อมูลที่เปลี่ยนแปลง');
 if(!selectedModels(job).includes(model)){
  if(!await confirmAction('ยืนยัน Model นอกตัวเลือก',`Model ${model} ไม่อยู่ในรายการของงาน กรุณาตรวจป้ายรถและขอบเขตงานก่อนยืนยัน`,'ยืนยันรุ่นตามป้าย'))return;
  payload.manualModelConfirmed=true;
 }
 await withWrite(async()=>{
  const {data,current}=await latestActiveJob(job);if(data.partial)throw Error('ข้อมูลไม่ครบ ยังบันทึกไม่ได้');
  if(JSON.stringify(DOMAIN.criteria(current))!==JSON.stringify(cs))throw Error('เกณฑ์เปลี่ยนแล้ว กรุณาเปิดงานใหม่');
  if(!existing&&liveRecords(current).some(r=>r.serial.toUpperCase()===serial))return validationError('มีเลขตัวรถนี้ในงานแล้ว','insSerial');
  if(existing){const latest=liveRecords(current).find(r=>Number(r.sharePointItemId)===recordItemId);if(!latest||latest.serial.toUpperCase()!==serial||inspectionSnapshot(current,latest)!==app.inspectionBaseline){applyJobs(data);return showFeedback('ผลตรวจเดิมมีการเปลี่ยนแปลง กรุณาเปิดรายการเดิมใหม่ก่อนบันทึก','error')}payload.expectedVersion=latest.version}
  payload.expectedJobVersion=current.version;
  const files=selectedPhotoFiles();
  await trackWrite(jobScope(job),'saveInspection',payload,()=>saved=>saved.id===job.id&&liveRecords(saved).some(r=>recordMatches(r,payload)),async saved=>{
   const savedRecord=liveRecords(saved).find(r=>r.serial.toUpperCase()===serial);
   app.editRecord='';app.recordFilter='all';navigate('jobdetail',true);
   showFeedback(`${MOCK?'บันทึกข้อมูลจำลอง':'ยืนยันผลบันทึกแล้ว'} · ${serial} · ${aggregate.overallResult} · ${aggregate.checked}/${aggregate.total} ข้อ`,'success');
   if(files.length)await uploadSavedPhotos(files,saved,serial,savedRecord.sharePointItemId);
  });
 });
}


async function deleteRecord(id) {
  const job = findJob();
  const record = job && liveRecords(job).find(item => item.id === id);
  if (!app.deleteEnabled || !job || !record || job.status !== 'progress') return;
  if (app.pending.has(jobScope(job))) return showFeedback('ยังมีคำขอก่อนหน้าค้างอยู่ กรุณาตรวจสอบผลก่อน', 'warning');
  if (!app.jobsLive || app.loadError || app.partial || !/STK_Inspections/i.test(text(app.lastReadSource || ''))) {
    return showFeedback('ยังโหลดข้อมูลรายการตรวจได้ไม่ครบ กรุณาโหลดใหม่ก่อนลบ', 'warning');
  }
  const recordItemId = Number(record.sharePointItemId);
  if (!Number.isSafeInteger(recordItemId) || recordItemId < 1) {
    return showFeedback('ยังไม่พบข้อมูลที่ใช้ลบรายการนี้ กรุณาโหลดใหม่อีกครั้ง', 'error');
  }
  if (!await confirmAction('ลบผลตรวจ', 'นำผลตรวจ ' + record.serial + ' ออกจากยอดตรวจของงานนี้', 'ลบผลตรวจ', 'danger')) return;
  await withWrite(() => trackWrite(jobScope(job), 'deleteInspection',
    { ...jobData(job), recordItemId: Number(record.sharePointItemId), serial: record.serial },
    () => current => current.id === job.id &&
      !liveRecords(current).some(item => Number(item.sharePointItemId) === Number(record.sharePointItemId)),
    () => showFeedback('ลบผลตรวจ ' + record.serial + ' แล้ว', 'success')));
}

// An approved gateway must delegate all file and Lists writes to Power Automate.
// Never treat upload acceptance as a persisted photo URL; the URL must be read back.
async function jpegBase64(file) {
  if (!file || !file.type.startsWith('image/')) throw Error('กรุณาเลือกรูปภาพ');
  if (file.size > 15 * 1024 * 1024) throw Error('รูปภาพต้องไม่เกิน 15 MB');
  const image = await new Promise((resolve, reject) => {
    const img = new Image();
    const blobUrl = URL.createObjectURL(file);
    img.onload = () => { URL.revokeObjectURL(blobUrl); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(blobUrl); reject(Error('ไม่สามารถเปิดไฟล์ภาพได้')); };
    img.src = blobUrl;
  });
  let maxEdge = 1400;
  for (let pass = 0; pass < 5; pass++) {
    const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('ไม่สามารถแปลงภาพได้');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', Math.max(.46, .78 - pass * .07));
    const base64 = dataUrl.split(',')[1];
    if (base64 && base64.length <= 2350000) return base64;
    maxEdge = Math.round(maxEdge * .72);
  }
  throw Error('รูปภาพมีขนาดใหญ่เกินไปหลังบีบอัด กรุณาเลือกรูปใหม่');
}

function selectedPhotoFiles() {
  return [...app.photos.entries()].map(([slot, draft]) => ({ slot, file: draft.file }));
}

function transferKey(){return 'stock-photo-v2:'+storageIdentity()}
function saveTransfers(){try{localStorage.setItem(transferKey(),JSON.stringify(app.transfers));return true}catch{return false}}
function latestPhotoTransfers(jobId,transfers=app.transfers){
 const latest=new Map();
 for(const item of transfers){if(item.jobId!==jobId)continue;const key=JSON.stringify([Number(item.itemId),item.photoType||String(item.slot)]);latest.set(key,item);}
 return [...latest.values()];
}
function transferMarkup(job){
 const items=latestPhotoTransfers(job.id);
 return items.length?`<section class="panel"><h2>สถานะรูปภาพ</h2>${items.map(item=>`<div class="upload-state ${item.state.toLowerCase()}"><strong>${html(item.name)}</strong><span class="result-tag">${item.state}</span><p class="hint">${html(item.message)}</p>${item.state==='Pending'?`<button class="btn secondary sm" type="button" data-photo-check="${html(item.requestId)}">ตรวจสอบผลรูป</button>`:''}${item.state==='Failed'&&['new','progress'].includes(job.status)?`<label class="btn secondary sm">เลือกภาพ ${item.photoType==='JOB_OK'?'OK':item.photoType==='JOB_NG'?'NG':item.photoType==='SERIAL'?'Serial':'วิธีตรวจ'} ใหม่<input hidden type="file" accept="image/*" data-photo-retry="${html(item.requestId)}"></label>`:''}</div>`).join('')}</section>`:'';
}
async function checkPhotoTransfer(requestId){
 const entry=app.transfers.find(t=>t.requestId===requestId);if(!entry)return;
 try{
  const index=await loadJobPhotos(entry.jobId,true);
  const found=index?.rows.find(p=>p.requestId===requestId&&p.photoType===entry.photoType&&p.itemId===entry.itemId);
  if(found){entry.state='Uploaded';entry.message='บันทึกรูปภาพเรียบร้อยแล้ว'}
  else if(index && !entry.receipt && !activePhotoUploads.has(requestId) && !index.rows.some(p=>p.photoType===entry.photoType&&p.itemId===entry.itemId)){entry.state='Failed';entry.message='ตรวจสอบแล้วไม่พบรูปในช่องนี้ กรุณาเลือกไฟล์ใหม่และบันทึกอีกครั้ง'}
  else{entry.state='Pending';entry.message=entry.receipt?'ยังอ่านยืนยันรูปไม่ได้ · ไม่ส่งรูปซ้ำ':'ยังยืนยันรูปเดิมไม่ได้ กรุณาตรวจสอบก่อนส่งซ้ำ'}
 }catch(e){entry.state='Pending';entry.message='อ่านยืนยันรูปไม่ได้: '+e.message}
 saveTransfers();if(app.page==='jobdetail')renderDetail();
}
async function uploadPhoto(file,job,serial,slot,itemId){
 const photoType=String(slot)==='1'?'SERIAL':slot==='ok'?'JOB_OK':slot==='ng'?'JOB_NG':slot==='method'?'JOB_METHOD':'';
 const entry={jobId:job.id,itemId:Number(itemId),photoType,slot:String(slot),name:file.name,requestId:crypto.randomUUID(),state:'Pending',message:'กำลังเตรียมรูป'};
 const unresolved=app.transfers.find(t=>t.jobId===job.id&&t.itemId===entry.itemId&&t.slot===entry.slot&&t.state==='Pending');
 if(unresolved){if(!activePhotoUploads.has(unresolved.requestId))await checkPhotoTransfer(unresolved.requestId);if(unresolved.state==='Pending')return unresolved;}
 app.transfers.push(entry);if(!saveTransfers()){entry.state='Failed';entry.message='เก็บข้อมูลสถานะอัปโหลดไม่ได้';return entry}
 if(MOCK||!liveWritesAllowed()||!safeLink(PHOTO_UPLOAD_API_URL)){entry.state='Failed';entry.message='ระบบรูปยังไม่พร้อม';saveTransfers();return entry}
 activePhotoUploads.add(entry.requestId);
 const localRequestId=entry.requestId;
 try{
  if(!photoType||!Number.isSafeInteger(entry.itemId)||entry.itemId<1)throw Error('Item ID รูปไม่ถูกต้อง');
  const fileBase64=await jpegBase64(file);entry.message='กำลังอัปโหลด';entry.submitted=true;if(!saveTransfers()){entry.submitted=false;throw Error('เก็บสถานะก่อนส่งไม่ได้')}
  const result=await photoRequest({action:'upload',photoType,itemId:entry.itemId,jobKey:job.id,fileBase64,clientRequestId:localRequestId},95000);
  if(result.status!=='STORED'||!result.requestId)throw Error('ยังไม่ยืนยันว่ารูปจัดเก็บแล้ว');
  entry.requestId=result.requestId;entry.receipt=true;entry.message='บันทึกไฟล์แล้ว · กำลังตรวจสอบการอ่านกลับ';saveTransfers();
  await checkPhotoTransfer(entry.requestId);
 }catch(e){const knownFailure=!entry.submitted||[400,403,405,409,413].includes(e.httpStatus);entry.state=knownFailure?'Failed':'Pending';entry.message=knownFailure?'อัปโหลดไม่สำเร็จ: '+e.message:'ยังไม่ยืนยันผลอัปโหลด กรุณาตรวจสอบก่อนส่งซ้ำ';saveTransfers()}finally{activePhotoUploads.delete(localRequestId)}
 return entry;
}
async function retryFailedPhoto(input){
 const entry=app.transfers.find(t=>t.requestId===input.dataset.photoRetry&&t.state==='Failed');
 const file=input.files?.[0];if(!entry||!file)return;
 const job=findJob(entry.jobId);if(!job||!['new','progress'].includes(job.status)||!liveWritesAllowed())return showFeedback('งานนี้ยังไม่พร้อมให้แก้ไขรูป','warning');
 if(entry.photoType==='SERIAL'&&!job.records.some(r=>Number(r.sharePointItemId)===entry.itemId))return showFeedback('ไม่พบรายการรถเดิม','warning');
 if(entry.photoType!=='SERIAL'&&Number(job.sharePointItemId)!==entry.itemId)return showFeedback('ข้อมูลอ้างอิงงานเปลี่ยน กรุณารีเฟรช','warning');
 input.disabled=true;try{const result=await uploadPhoto(file,job,'',entry.slot,entry.itemId);if(result!==entry){app.transfers=app.transfers.filter(t=>t!==entry);saveTransfers();}showFeedback(result.state==='Uploaded'?'บันทึกรูปภาพสำเร็จ':result.message,result.state==='Uploaded'?'success':'warning');}finally{input.disabled=false;input.value='';if(app.page==='jobdetail')renderDetail()}
}
async function uploadSavedPhotos(files,job,serial,itemId){
 for(const {slot,file}of files)await uploadPhoto(file,job,serial,slot,itemId);
 const latest=latestPhotoTransfers(job.id);
 const failed=latest.some(item=>item.state==='Failed');
 const pending=latest.some(item=>item.state==='Pending');
 showFeedback(failed?'บันทึกข้อมูลแล้ว แต่มีรูปภาพที่อัปโหลดไม่สำเร็จ':pending?'บันทึกข้อมูลแล้ว กำลังตรวจสอบสถานะรูปภาพ':'บันทึกข้อมูลและรูปภาพเรียบร้อยแล้ว',failed||pending?'warning':'success');
 if(app.page==='jobdetail')renderDetail();
}
function photosCanSave(){return true}


function clearPhotoDraft() {
  for (const draft of app.photos.values()) URL.revokeObjectURL(draft.preview);
  app.photos.clear();
  app.uploadDraft = '';
}

function removePhoto(slot) {
  const draft = app.photos.get(slot);
  if (draft) URL.revokeObjectURL(draft.preview);
  app.photos.delete(slot);
  $('photoValue' + slot).value = '';
  $('cameraPreview' + slot).textContent = 'ยังไม่เลือกรูป';
  $('cameraState' + slot).textContent = '';
  document.querySelector(`[data-photo-remove="${slot}"]`).hidden = true;
  app.dirty = true;
}

function attachInspectionPhoto(file, slot = '1') {
  if (!file || app.busy || !['inspection','jobform'].includes(app.page)) return false;
  const previewRoot = $('cameraPreview' + slot);
  const state = $('cameraState' + slot);
  if (!previewRoot || !state || !file.type.startsWith('image/') || file.size > 15 * 1024 * 1024) return false;
  const savedUrl = val('photoValue' + slot);
  removePhoto(slot);
  $('photoValue' + slot).value = savedUrl; // Keep confirmed image until new photo is stored.
  const preview = URL.createObjectURL(file);
  app.photos.set(String(slot), {file, preview});
  const img = new Image();
  img.src = preview;
  img.alt = 'ภาพป้ายรถที่เตรียมบันทึก';
  previewRoot.replaceChildren(img);
  state.textContent = 'แนบรูปแล้ว · จะอัปโหลดหลังบันทึกผลตรวจ';
  document.querySelector('[data-photo-remove="' + slot + '"]').hidden = false;
  const optional = $('optionalPhotos');
  if (optional) optional.open = true;
  app.dirty = true;
  return true;
}
function selectPhoto(input) {
  const file = input.files?.[0];
  const slot = input.dataset.photoSlot;
  input.value = '';
  if (!file || app.busy) return;
  if (!file.type.startsWith('image/') || file.size > 15 * 1024 * 1024) {
    const state = $('cameraState' + slot);
    if (state) state.textContent = 'เลือกไฟล์รูปขนาดไม่เกิน 15 MB';
    return;
  }
  attachInspectionPhoto(file, slot);
}
document.addEventListener('stock-qr-photo', event => {
  const file = event.detail?.file;
  const serial = String(event.detail?.serial || '');
  if (!file || !serial || app.page !== 'inspection' || app.editRecord) return;
  // Do not attach a photo from a different scan/vehicle.
  // The PIN field is populated just after this event by StockQR.
  attachInspectionPhoto(file, '1');
});

async function handleClick(event) {
  const button = event.target.closest('button');
  if (!button || !button.closest('#appMain') || button.disabled || app.busy) return;
  const { action, nav, job, starJob, month, monthFilter, viewRecord, reportFilter, recordFilter, resultSlot, resultValue,
    editRecord, deleteRecord: remove, pickFile, photoRemove } = button.dataset;
  if (action === 'toggle-mobile-nav') {
    if ($('appMain').classList.contains('mobile-nav-open')) closeMobileNav(true);
    else openMobileNav();
    return;
  }
  if (action === 'close-mobile-nav') { closeMobileNav(true); return; }
  if (button.dataset.slideCopy || button.dataset.slideDownload) {
    await renderSlideImage(button.dataset.slideCopy||button.dataset.slideDownload,button.dataset.slideCopy?'copy':'download',button);
  } else if (button.dataset.photoCheck) { await checkPhotoTransfer(button.dataset.photoCheck);
  } else if (button.dataset.reportDetails) {
    const target=selectedJobs().find(item=>item.id===button.dataset.reportDetails);
    if(target && finished(target)){
      app.selected=target.id;
      app.detailOrigin='reports';
      app.recordFilter='all';
      navigate('jobdetail',true);
    }else showFeedback('ไม่พบงานที่ตรวจเสร็จแล้ว กรุณารีเฟรชรายการ','warning');
  } else if (button.dataset.exportJob) {
    await exportReportPdf(button.dataset.exportJob);
  } else if (button.dataset.previewJob) {
    app.reportJob = button.dataset.previewJob;
    navigate('reportpreview', true);
  } else if (nav) {
    if (await leaveForm()) {
      if (nav === 'inspection') {
        if (findJob()?.status === 'progress') { app.editRecord = ''; navigate('inspection', true); }
        else { app.jobState = 'progress'; navigate('jobs', true); }
      } else navigate(nav, true);
    }
  } else if (job) {
    selectJob(job);
  } else if (starJob) {
    toggleStar(starJob);
    [...document.querySelectorAll('[data-star-job]')].find(item => item.dataset.starJob === starJob)?.focus({ preventScroll: true });
  } else if (month) {
    Object.assign(app, { month, monthFilter: 'all' });
    navigate('monthdetail', true);
  } else if (monthFilter) {
    app.monthFilter = monthFilter;
    renderMonthDetail();
    document.querySelector('[data-month-filter="' + monthFilter + '"]')?.focus({ preventScroll: true });
  } else if (viewRecord) {
    app.viewRecord = viewRecord;
    navigate('recorddetail', true);
  } else if (reportFilter) {
    app.reportFilter = reportFilter;
    app.reportJob='';app.reportQuery='';
    renderReports();
  } else if (recordFilter) {
    app.recordFilter = recordFilter;
    renderDetail();
    document.querySelector(`[data-record-filter="${recordFilter}"]`)?.focus({ preventScroll: true });
  } else if (resultSlot) {
    const previous = val('insR' + resultSlot);
    $('insR' + resultSlot).value = previous === resultValue ? '' : resultValue;
    const selectedResult = val('insR' + resultSlot);
    for (const choice of document.querySelectorAll(`[data-result-slot="${resultSlot}"]`)) {
      const selected = choice.dataset.resultValue === selectedResult;
      choice.classList.toggle('selected', selected);
      choice.classList.toggle('ok', selected && selectedResult === 'OK');
      choice.classList.toggle('ng', selected && selectedResult === 'NG');
      choice.setAttribute('aria-pressed', String(selected));
    }
    button.closest('.check-row')?.setAttribute('data-state', resultValue.toLowerCase());
    app.dirty = true;
    updateQuickResult();
    persistDraft();
  } else if (editRecord) {
    app.editRecord = editRecord;
    navigate('inspection', true);
  } else if (remove) {
    await deleteRecord(remove);
  } else if (pickFile) {
    $(pickFile).click();
  } else if (photoRemove) {
    if (!val('photoValue'+photoRemove) || await confirmAction('นำรูปเดิมออก', 'การบันทึกครั้งถัดไปจะนำลิงก์รูปนี้ออกจากรายการ', 'นำออก')) removePhoto(photoRemove);
  } else if (action === 'scan-qr') {
    await StockQR.start();
  } else if (action === 'preview-report') {
    navigate('reportpreview', true);
  } else if (action === 'print-report') {
    const report=$('previewContent')?.querySelector('.reference-report');
    if(report){await prepareReportImages(report);await document.fonts?.ready;const height=report.scrollHeight;const available=277*96/25.4;report.style.setProperty('--report-print-zoom',String(Math.min(1,available/Math.max(1,height))));}
    window.print();
  } else if (action === 'discard-draft') {
    if (await confirmAction('ล้างร่าง', 'ลบข้อความร่างสำหรับแบบฟอร์มนี้เท่านั้น', 'ล้างร่าง')) {
      localStorage.removeItem(draftKey()); app.dirty = false;
      navigate(app.page, true);
    }
  } else if (action === 'back') {
    if (await leaveForm()) back();
  } else if (action === 'choose-job') {
    Object.assign(app, { chooseOrigin: app.page, group: '', claimFilter: '', modelFilter: '', jobState: '', search: '' });
    navigate('choose', true);
  } else if (action === 'create-job') {
    Object.assign(app, { editJob: false, selected: '', detailOrigin: app.page });
    navigate('jobform', true);
  } else if (action === 'edit-job') {
    app.editJob = true;
    navigate('jobform', true);
  } else if (action === 'inspect-job') {
    app.editRecord = '';
    navigate('inspection', true);
  } else if (action === 'select-job') {
    app.editJob = true;
    navigate('jobform', true);
  } else if (action === 'archive-job') {
    await archiveJobFromWeb();
  } else if (action === 'finish-job') {
    await finishJob();
  } else if (action === 'check-save') {
    await recheckSave();
  } else if (action === 'recover-create') {
    await recoverPendingCreate();
  } else if (action === 'recover-finish') {
    await recoverPendingFinish();
  } else if (action === 'refresh-jobs') {
    await loadJobs();
  } else if (action === 'add-criteria') {
    const next = document.querySelector('#criteriaEditor [data-criteria-row][hidden]');
    if (next) {
      next.hidden = false;
      next.querySelector('input').focus();
    }
    button.hidden = !document.querySelector('#criteriaEditor [data-criteria-row][hidden]');
  } else if (action === 'older-months') {
    app.yearsVisible += 1;
    renderOverview();
  } else if (action === 'contact') {
    if (await leaveForm()) {
      navigate('profile', true);
      $('supportPanel').scrollIntoView({ block: 'center' });
    }
  }
}

document.addEventListener('click', handleClick);
document.addEventListener('error', event => {
  if (event.target.matches?.('img[data-reference-photo]')) {
    event.target.hidden = true;
    if(event.target.nextElementSibling?.dataset.photoError==='1')return;
    const note = document.createElement('span');
    note.dataset.photoError='1';
    note.className = 'hint';
    note.textContent = 'เปิดรูปไม่ได้ · ลิงก์อาจหมดอายุหรือต้องลงชื่อเข้าใช้ Microsoft';
    event.target.after(note);
    const key=app.page==='reportpreview'?app.reportJob:app.selected;
    const cached=app.photoAssets.get(key);
    if(key&&cached&&Date.now()-cached.loadedAt>10*60*1000&&!isForm(app.page))loadJobPhotos(key,true).catch(()=>{});
  }
}, true);
document.addEventListener('submit', event => {
  const submit = { jobForm: submitJob, inspectionSetupForm: submitInspectionSetup, inspectionForm: submitInspection }[event.target.id];
  if (submit) submit(event).catch(error => {console.warn('Form submit failed',error);showFeedback(friendlyMessage(error.message || 'บันทึกไม่ได้ กรุณาตรวจสอบข้อมูล'), 'error')});
});
document.addEventListener('invalid', event => {
  const details = event.target.closest('#inspectionForm details');
  if (details) details.open = true;
}, true);
document.addEventListener('input', event => {
  if (event.target.closest('#formFields')) { app.dirty = true; persistDraft(); }
});
document.addEventListener('change', event => {
  if (event.target.matches('input[data-photo-retry]')) {retryFailedPhoto(event.target).catch(()=>showFeedback('ส่งรูปใหม่ไม่สำเร็จ','warning'));return;}
  if (event.target.matches('input[data-photo-slot]')) selectPhoto(event.target);
  if (event.target.matches('input[data-team-member]')) assignJobMember(event.target);
});
$('jobSearch').addEventListener('input', event => {
  app.search = event.target.value;
  renderChoose();
});
$('modelFilter').addEventListener('change', event => {
  app.group = event.target.value;
  renderChoose();
});
$('claimFilter').addEventListener('change', event => {
  app.claimFilter = event.target.value;
  renderChoose();
});
$('copyLineID').addEventListener('click', async () => {
  const lineId = $('supportLineId').textContent;
  try {
    await navigator.clipboard.writeText(lineId);
    $('copyLineID').textContent = 'คัดลอก LINE ID แล้ว';
  } catch {
    window.prompt('LINE ID', lineId);
  }
});

$('profilePhotoSelect').addEventListener('click',()=>$('profilePhotoFile').click());
$('profilePhotoFile').addEventListener('change',event=>{
  const file=event.target.files?.[0];event.target.value='';
  if(file)uploadMemberProfile(file).catch(error=>console.warn('Profile photo change failed',error));
});
$('gateLoginButton').addEventListener('click', loginLine);
$('gateRegisterForm').addEventListener('submit', register);
for (const id of ['gateRefresh', 'gateBlockedRefresh', 'gateRetry', 'appRefresh']) {
  $(id).addEventListener('click', checkAccess);
}
for (const id of ['gateSwitchAccount', 'gatePendingLogout', 'gateBlockedLogout', 'gateErrorLogout', 'appLogout']) {
  $(id).addEventListener('click', logoutLine);
}
for (const [image, fallback] of [['topAvatar', 'topAvatarFallback'], ['profileAvatar', 'profileFallback'], ['greetingAvatar', 'greetingAvatarFallback']]) {
  $(image).addEventListener('error', () => setAvatar(image, fallback, ''));
}

async function init() {
  if (app.initializing) return;
  app.initializing = true;
  gate('gateLoading');
  try {
    $('environmentBanner').textContent = MOCK ? 'โหมดทดลองใช้งาน' : 'กำลังเตรียมข้อมูลสำหรับการตรวจ…';
    if (MOCK) {
      app.ready = true;
      app.line = { userId: 'mock-inspector', displayName: 'ผู้ตรวจตัวอย่าง' };
      return await checkAccess();
    }
    if (CONFIG.mode !== 'live' || !LIFF_ID || !safeLink(API_URL) || !safeLink(JOBS_API_URL)) throw Error('ยังไม่ตั้งค่า LINE LIFF และบริการอ่านข้อมูล');
    if (!window.liff) {

      await new Promise((resolve, reject) => {
        const sdk = document.createElement('script');
        const timer = setTimeout(() => { sdk.remove(); reject(Error('โหลด LINE LIFF ใช้เวลานานเกินไป')); }, 10000);
        sdk.onload = () => { clearTimeout(timer); resolve(); };
        sdk.onerror = () => { clearTimeout(timer); sdk.remove(); reject(Error('โหลด LINE LIFF ไม่สำเร็จ')); };
        sdk.src = 'https://static.line-scdn.net/liff/edge/2/sdk.js';
        document.head.append(sdk);
      });
    }
    await liff.init({ liffId: LIFF_ID });
    app.ready = true;
    if (!liff.isLoggedIn()) return gate('gateLogin');
    try {
      app.line = await liff.getProfile();
      $('gateDisplayName').textContent = app.line.displayName || 'สมาชิก LINE';
      setAvatar('gateAvatar', '', safeLink(app.line.pictureUrl));
    } catch {
      app.line = null;
    }
    await checkAccess();
  } catch (error) {
    console.warn('LINE initialization failed',error);
    gate('gateError', 'เข้าสู่ระบบไม่สำเร็จ กรุณาลองใหม่อีกครั้ง', true);
  } finally {
    app.initializing = false;
  }
}
function storageIdentity() { return CONFIG.mode + ':' + text(app.line?.userId || app.member?.userId || app.member?.id); }
function journalKey() { return 'stock-pending-v2:' + storageIdentity(); }
function persistPending() {
  try { localStorage.setItem(journalKey(), JSON.stringify([...app.pending.values()].map(item => item.descriptor))); return true; }
  catch { return false; }
}

// STK_06 V2 writes job fields but does not persist a job-level clientRequestId.
// Confirm an update using the SharePoint version change AND every persisted field.
// A successful Teams/HTTP receipt alone is never evidence of a saved Lists row.
function persistedJobUpdateMatches(job, payload) {
  if (!job || !payload || text(job.id) !== text(payload.jobKey)) return false;
  if (!payload.expectedJobVersion || !job.version ||
      text(job.version) === text(payload.expectedJobVersion)) return false;
  const same = (actual, expected) => text(actual).replace(/\r\n/g, '\n') ===
    text(expected).replace(/\r\n/g, '\n');
  for (const key of ['docNo2', 'inspectionLocation', 'checkingMethod', 'notes',
    'okPictureUrl', 'ngPictureUrl']) {
    if (Object.prototype.hasOwnProperty.call(payload, key)) {
      if (!same(key === 'notes' ? job.storedNotes : (job.legacyPhotoUrls&&key in job.legacyPhotoUrls ? job.legacyPhotoUrls[key] : job[key]), payload[key])) return false;
    }
  }
  for (let i = 1; i <= 4; i++) {
    const key = 'result' + i + 'Criteria';
    if (Object.prototype.hasOwnProperty.call(payload, key) &&
        !same(job[key], payload[key])) return false;
  }
  if (Object.prototype.hasOwnProperty.call(payload, 'title') &&
      !same(job.title, payload.title)) return false;
  if (Object.prototype.hasOwnProperty.call(payload, 'targetUnits') &&
      (job.targetUnits == null ? null : Number(job.targetUnits)) !==
      (payload.targetUnits == null ? null : Number(payload.targetUnits))) return false;
  // The current Lists schema supports one product and one model per job.
  if (Array.isArray(payload.affectedModels) && payload.affectedModels.length === 1 &&
      !same(job.model, payload.affectedModels[0])) return false;
  if (Array.isArray(payload.affectedProducts) && payload.affectedProducts.length === 1 &&
      !same(job.product, payload.affectedProducts[0])) return false;
  return true;
}

function operationIdentity(operation,job){
  if (operation.action === 'updateJob') return Number(job.sharePointItemId)===Number(operation.payload.itemId) && persistedJobUpdateMatches(job, operation.payload);
  if (operation.action === 'selectJob') return job.id === operation.payload.jobKey && Number(job.sharePointItemId) === Number(operation.payload.itemId) &&
    job.status === 'progress';
  if (operation.action === 'finishJob') return job.id === operation.payload.jobKey &&
    Number(job.sharePointItemId) === Number(operation.payload.itemId) &&
    finished(job) && liveRecords(job).length > 0 &&
    liveRecords(job).every(record => vehicleInspection(job,record).complete);
  // Completion is a durable state transition (Progress -> Completed). STK_07
  // may not expose a changed SharePoint ETag for a completed job, so require
  // the exact List item, persisted finished state and complete records instead.
  if (operation.action === 'createJob') {
    const requestId = text(operation.response?.requestId);
    // STK_06 may generate a separate JobKey; the import key can carry the
    // correlated write request. Never match by title alone (duplicate risk).
    return /^STKW_[0-9]+$/.test(requestId) && Number.isSafeInteger(Number(job.sharePointItemId)) && Number(job.sharePointItemId)>0 && [job.id, job.importKey].some(value => text(value) === 'STK-MAN-'+requestId);
  }
  if (operation.action === 'archiveJob') return job.id===operation.payload.jobKey &&
    Number(job.sharePointItemId)===Number(operation.payload.itemId) && job.status==='deleted';
  if (operation.action === 'deleteInspection') return job.id === operation.payload.jobKey && Number(job.sharePointItemId)===Number(operation.payload.itemId) &&
    Number.isSafeInteger(Number(operation.payload.recordItemId)) && Number(operation.payload.recordItemId)>0 &&
    !liveRecords(job).some(record => Number(record.sharePointItemId) === Number(operation.payload.recordItemId));
  if (operation.action === 'saveInspection') return job.id===operation.payload.jobKey && Number(job.sharePointItemId)===Number(operation.payload.itemId) && liveRecords(job).some(record =>
    record.clientRequestId === operation.clientRequestId && recordMatches(record, operation.payload));
  return false;
}
function operationMatches(operation, job) {
  if(!operationIdentity(operation,job))return false;
  const payload = operation.payload;
  if (!operation.response) {
    if (['selectJob','finishJob','updateJob','deleteInspection'].includes(operation.action)) return job.id === payload.jobKey && Number(job.sharePointItemId) === Number(payload.itemId);
    if (operation.action === 'createJob') return job.clientRequestId === operation.clientRequestId;
    if (operation.action === 'saveInspection') return job.id === payload.jobKey && liveRecords(job).some(record =>
      record.clientRequestId === operation.clientRequestId && recordMatches(record, payload, payload.overallResult));
    if (operation.action === 'archiveJob') return job.id === payload.jobKey &&
      Number(job.sharePointItemId) === Number(payload.itemId) && job.status === 'deleted';
    return job.id === payload.jobKey && job.clientRequestId === operation.clientRequestId && (operation.action === 'updateJob' ? persistedJobUpdateMatches(job, payload) : operation.action === 'finishJob' ? finished(job) : operation.action === 'selectJob' && job.status === 'progress');
  }
  if (operation.action === 'createJob') return [job.id,job.importKey].some(value => text(value).endsWith(text(operation.response.requestId))) &&
    jobDetailsMatch(job, Object.fromEntries(Object.keys(jobFields).map(key => [key, payload[key]])));
  if (job.id !== payload.jobKey) return false;
  if (operation.action === 'deleteInspection') return !liveRecords(job).some(record =>
    Number(record.sharePointItemId) === Number(payload.recordItemId));
  if (operation.action === 'saveInspection') return liveRecords(job).some(record => recordMatches(record, payload,
    payload.overallResult));
  if (operation.action === 'updateJob') return persistedJobUpdateMatches(job, payload);
  if (operation.action === 'selectJob') return job.status === 'progress';
  if (operation.action === 'finishJob') return finished(job);
  if (operation.action === 'archiveJob') return job.status === 'deleted' &&
    Number(job.sharePointItemId) === Number(payload.itemId);
  return false;
}
function restorePending() {
  try {
    const stored = JSON.parse(localStorage.getItem(journalKey()) || '[]');
    if (!Array.isArray(stored)) return;
    for (const descriptor of stored) {
      if (!descriptor.scope || !descriptor.action || !descriptor.payload || !descriptor.clientRequestId) continue;
      app.pending.set(descriptor.scope, { descriptor, matches: job => operationMatches(descriptor, job),
        onSaved: async job => {
          if(descriptor.action==='selectJob'){await openStartedMyJob(job);}
          else if (descriptor.action === 'archiveJob') {
            app.selected='';app.reportJob='';app.editJob=false;navigate('jobs',true);
            showFeedback('นำงานออกจากหน้ารายการแล้ว และยังเก็บข้อมูลเดิมไว้','success');
          } else if (descriptor.action === 'deleteJob') {
            app.selected = ''; app.editJob = false; navigate('jobs', true);
            showFeedback('นำงานออกจากหน้ารายการแล้ว','success');
          } else if (descriptor.action === 'finishJob') {
            app.reportJob = job.id;
            app.detailOrigin = 'reports';
            navigate('reports', true);
          } else {
            selectJob(job.id);
            showFeedback('ตรวจสอบพบผลบันทึกแล้ว', 'success');
          }
        } });
    }
  } catch { /* Unusable journal is not evidence of a successful write. */ }
}
function purgeExpiredDrafts() {
  // Draft recovery has been disabled: discard all legacy unsaved form drafts.
  // Do not touch stock-pending-v2 write confirmations or upload transfer state.
  try {
    const prefix = 'stock-draft-v3:' + storageIdentity() + ':';
    for (const key of Object.keys(localStorage).filter(key => key.startsWith(prefix))) {
      localStorage.removeItem(key);
    }
  } catch { /* Browser storage may be unavailable; forms still start fresh. */ }
}
function draftKey() { return 'stock-draft-v3:' + storageIdentity() + ':' + currentScope() + ':' + (app.editRecord || app.page); }
function draftSource() {
  const job = findJob();
  if (!job || app.page === 'jobform' && !app.editJob) return '';
  return JSON.stringify([job.status, job.title, job.targetUnits, inspectionModel(job),
    SLOTS.map(slot => text(job['result' + slot + 'Criteria'])),
    app.page === 'jobform' ? Object.keys(jobFields).map(key => job[key]) : null]);
}
// Incomplete form entries are session-only and are intentionally not restored after reload.
// This does not clear or affect pending requests that may already have reached STK_06.
function persistDraft() {}
function restoreDraft() {}

function clearSavedDraft(scope) {
  try {
    const prefix = 'stock-draft-v3:' + storageIdentity() + ':' + scope + ':';
    Object.keys(localStorage).filter(key => key.startsWith(prefix)).forEach(key => localStorage.removeItem(key));
  } catch { /* Saving remains successful when storage is unavailable. */ }
  app.dirty = false;
}
window.addEventListener('beforeunload', event => {
  // Unsaved inputs may be discarded on refresh without a browser warning.
  // Warn only when a write is in flight; keep the persisted pending journal intact.
  if (app.busy || (isForm(app.page) && app.dirty)) { event.preventDefault(); event.returnValue = ''; }
});
for (const prefix of ['home', 'jobs']) {
  $(prefix + 'Search').addEventListener('input', event => { app.search = event.target.value; renderCurrent(); });
  for (const [suffix, field] of [['Claim','claimFilter'],['Product','group'],['Model','modelFilter']]) {
    if ($(prefix + suffix)) $(prefix + suffix).addEventListener('change', event => { app[field] = event.target.value; renderCurrent(); });
  }
}
$('jobsState').addEventListener('change', event => { app.jobState = event.target.value; renderJobs(); });
$('chooseModel').addEventListener('change', event => { app.modelFilter = event.target.value; renderChoose(); });
$('reportProduct').addEventListener('change',event=>{app.reportProduct=event.target.value;app.reportJob='';renderReports();});
$('reportJob').addEventListener('input', event => {
  app.reportQuery = event.target.value;
  const match = reportScopeJobs().find(job => reportOption(job).toLocaleLowerCase() === app.reportQuery.trim().toLocaleLowerCase());
  app.reportJob = match ? match.id : '';
  renderReports();
});

document.addEventListener('DOMContentLoaded', init);

// Persist only upload metadata, not image bytes or authentication tokens.
function restoreTransfers(){try{const stored=JSON.parse(localStorage.getItem(transferKey())||'[]');app.transfers=Array.isArray(stored)?stored:[]}catch{app.transfers=[]}}

document.addEventListener('keydown',event=>{if(event.key==='Escape'&&$('appMain')?.classList.contains('mobile-nav-open')){closeMobileNav(true);event.preventDefault();}});
window.matchMedia('(min-width:841px)').addEventListener('change',event=>{if(event.matches)closeMobileNav();});
