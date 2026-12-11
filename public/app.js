const $ = (selector) => document.querySelector(selector);
const AREA_GROUPS = [
  {id:'all',label:'전체 면적',min:0,max:Infinity},
  {id:'59',label:'59㎡대 (55–65㎡)',min:55,max:65},
  {id:'74',label:'74㎡대 (70–80㎡)',min:70,max:80},
  {id:'84',label:'84㎡대 (80–90㎡)',min:80,max:90},
  {id:'20p',label:'전용 20평대 (66–99㎡)',min:66.12,max:99.17},
  {id:'30p',label:'전용 30평대 (99–132㎡)',min:99.17,max:132.23},
  {id:'30pplus',label:'전용 30평 이상 (99㎡+)',min:99.17,max:Infinity}
];
const state = { regions: [], items: [], rentItems: [], rentLoaded:false, rentPromise:null, complexes: [], selectedKey: '', area: 'all', legalDong:'all', view:'sale', page: 1, pageSize: 10, lastQuery: null, householdInfo: null, complexListExpanded:false, mobileComplexCollapsed:false, favorites:[], recents:[], savedTab:'favorite', newTradeCutoff:'', newTradeIds:null, rankings:null, rankingCategory:'high', selectedRankingKey:'',complexLookupTimer:null,complexLookupSequence:0,complexLookupItems:[],complexLookupActive:0,transactionRequestId:0,rentRequestId:0,autoSelected:false };
const formatNumber = (n) => new Intl.NumberFormat('ko-KR').format(n);
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function parseApiJson(response,label){
  const body=await response.text();
  try{return JSON.parse(body);}catch{
    const isHtml=/^\s*(?:<!doctype\s+html|<html|<head|<body)/i.test(body);
    if(isHtml)console.warn(`[homuch] ${label} API가 HTML을 반환했습니다 (HTTP ${response.status}).`);throw new Error(`${label} 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.`);
    console.warn(`[homuch] ${label} API 응답 파싱 실패 (HTTP ${response.status}).`);throw new Error(`${label} 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.`);
  }
}
const complexKey = (t) => [t.apartment, t.dong, t.jibun].join('|');
const monthLabel = (ym) => `${ym.slice(2,4)}.${ym.slice(4)}`;
const won = (manwon) => {
  if(!Number.isFinite(Number(manwon)))return '—';
  const amount=Number(manwon);
  return amount>=10000?`${new Intl.NumberFormat('ko-KR',{maximumFractionDigits:1}).format(Math.round(amount/1000)/10)}억`:`${formatNumber(Math.round(amount))}만원`;
};
const CITY_SLUGS={'서울특별시':'seoul','부산광역시':'busan','대구광역시':'daegu','인천광역시':'incheon','광주광역시':'gwangju','대전광역시':'daejeon','울산광역시':'ulsan','세종특별자치시':'sejong','경기도':'gyeonggi','강원특별자치도':'gangwon','충청북도':'chungbuk','충청남도':'chungnam','전북특별자치도':'jeonbuk','전라남도':'jeonnam','경상북도':'gyeongbuk','경상남도':'gyeongnam','제주특별자치도':'jeju'};
const DISTRICT_SLUGS={'종로구':'jongno','중구':'jung','용산구':'yongsan','성동구':'seongdong','광진구':'gwangjin','동대문구':'dongdaemun','중랑구':'jungnang','성북구':'seongbuk','강북구':'gangbuk','도봉구':'dobong','노원구':'nowon','은평구':'eunpyeong','서대문구':'seodaemun','마포구':'mapo','양천구':'yangcheon','강서구':'gangseo','구로구':'guro','금천구':'geumcheon','영등포구':'yeongdeungpo','동작구':'dongjak','관악구':'gwanak','서초구':'seocho','강남구':'gangnam','송파구':'songpa','강동구':'gangdong','성남시 분당구':'bundang','수원시 영통구':'yeongtong','부천시 원미구':'wonmi','해운대구':'haeundae','수영구':'suyeong'};
function hangulSlug(value){
  const initial=['g','kk','n','d','tt','r','m','b','pp','s','ss','','j','jj','ch','k','t','p','h'],vowel=['a','ae','ya','yae','eo','e','yeo','ye','o','wa','wae','oe','yo','u','weo','we','wi','yu','eu','ui','i'],final=['','g','kk','gs','n','nj','nh','d','l','lg','lm','lb','ls','lt','lp','lh','m','b','bs','s','ss','ng','j','ch','k','t','p','h'];
  return Array.from(String(value||'')).map(char=>{const code=char.codePointAt(0)-0xac00;return code<0||code>11171?char:initial[Math.floor(code/588)]+vowel[Math.floor((code%588)/28)]+final[code%28];}).join('');
}
function seoSlugClient(value,kind){
  if(kind==='city'&&CITY_SLUGS[value])return CITY_SLUGS[value];
  if(kind==='district'&&DISTRICT_SLUGS[value])return DISTRICT_SLUGS[value];
  let slug=hangulSlug(value).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');
  if(kind==='district')slug=slug.replace(/-(gu|si|gun)$/,'');
  return slug;
}
function complexSeoUrl(region,complex){return `/apt/${seoSlugClient(region?.sido,'city')}/${seoSlugClient(region?.sigungu,'district')}/${seoSlugClient(complex?.name)}-${seoSlugClient(complex?.dong)}-${seoSlugClient(complex?.jibun)}`;}
function updateComplexPageMeta(complex){
  const region=state.region;if(!region||!complex)return;
  // 서버가 만든 단지 페이지 제목과 같은 형식으로 맞춥니다(검색엔진이 스크립트 실행 후 제목을 읽기도 함).
  const title=`${complex.name} 실거래가·시세 | ${[region.sigungu,complex.dong].filter(Boolean).join(' ')} 아파트 | 호머치`;
  document.title=title;
  // 서버가 이미 이 단지의 설명을 넣어 둔 페이지라면 그대로 둡니다.
  const description=location.pathname===complexSeoUrl(region,complex)?null:document.querySelector('meta[name="description"]');if(description)description.content=`${region.sido} ${region.sigungu} ${complex.name}의 최근 아파트 매매 실거래가와 가격 흐름을 확인하세요.`;
  const ogTitle=document.querySelector('meta[property="og:title"]');if(ogTitle)ogTitle.content=title;
  const ogDescription=document.querySelector('meta[property="og:description"]');if(ogDescription&&description)ogDescription.content=description.content;
  const ogUrl=document.querySelector('meta[property="og:url"]');if(ogUrl)ogUrl.content=`${location.origin}${complexSeoUrl(region,complex)}`;
  const twitterTitle=document.querySelector('meta[name="twitter:title"]');if(twitterTitle)twitterTitle.content=title;
  const twitterDescription=document.querySelector('meta[name="twitter:description"]');if(twitterDescription&&description)twitterDescription.content=description.content;
  let canonical=document.querySelector('link[rel="canonical"]');if(!canonical){canonical=document.createElement('link');canonical.rel='canonical';document.head.append(canonical);}canonical.href=`${location.origin}${complexSeoUrl(region,complex)}`;
}

async function init() {
  const dashboard=$('.dashboard-grid'),notice=$('#notice'),loading=$('#loading'),results=$('#results');
  $('#rankingPanel')?.append($('#savedSection'));
  if(dashboard&&notice&&loading&&results){dashboard.before(notice,loading,results);}
  setDefaultMonths(6);
  try {
    const response = await fetch('/regions.json',{cache:'no-store',headers:{Accept:'application/json'}});
    state.regions = await parseApiJson(response,'지역 목록');
    const cities = [...new Set(state.regions.map(r => r.sido))];
    $('#sido').insertAdjacentHTML('beforeend', cities.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join(''));
  } catch { showNotice('지역 코드 목록을 불러오지 못했습니다. 페이지를 새로고침해 주세요.'); }
  const saved=readSavedCollections();state.favorites=saved.favorites;state.recents=saved.recents;renderSavedCollections();loadRankings();initBudgetFinder();
  $('#complexInfo')?.addEventListener('click',handleComplexInfoClick);
  $('#complexLookup').addEventListener('input',handleComplexLookupInput);
  $('#complexLookup').addEventListener('keydown',handleComplexLookupKeydown);
  $('#complexLookupResults').addEventListener('click',event=>{const option=event.target.closest('[data-complex-result]');if(option)openComplexSearchResult(Number(option.dataset.complexResult));const fallback=event.target.closest('[data-lookup-fallback]');if(fallback)focusRegionSearch();});
  document.addEventListener('click',event=>{if(!$('#complexLookupBox').contains(event.target))closeComplexLookup();});
  $('#sido').addEventListener('change', updateDistricts);
  $('#searchForm').addEventListener('submit', search);
  document.querySelectorAll('[data-months]').forEach(button => button.addEventListener('click', () => setDefaultMonths(Number(button.dataset.months))));
  ['#from','#to'].forEach(selector=>$(selector).addEventListener('change',()=>markQuickPeriod(null)));
  $('#jumpSearch')?.addEventListener('click',focusSearchPanel);
  $('#selectedComplexNote')?.addEventListener('click',event=>{if(event.target.closest('[data-change-complex]')){$('#complexPanel').scrollIntoView({behavior:'smooth',block:'start'});setTimeout(()=>$('#complexQuery').focus({preventScroll:true}),300);}});
  const backToTop=$('#backToTop');if(backToTop){const toggle=()=>backToTop.classList.toggle('visible',window.scrollY>900);window.addEventListener('scroll',toggle,{passive:true});toggle();backToTop.addEventListener('click',()=>window.scrollTo({top:0,behavior:'smooth'}));}
  window.addEventListener('popstate',()=>location.reload());
  $('#complexQuery').addEventListener('input', () => { state.mobileComplexCollapsed=false; state.complexListExpanded=false; renderComplexes(); });
  $('#complexMore').addEventListener('click', () => { state.complexListExpanded=!state.complexListExpanded; renderComplexes(); });
  $('#complexSelectionSummary').addEventListener('click', () => { state.mobileComplexCollapsed=false; state.complexListExpanded=false; renderComplexes(); $('#complexQuery').focus({preventScroll:true}); });
  $('#favoriteToggle').addEventListener('click',toggleFavorite);
  $('#savedSection').addEventListener('click',handleSavedClick);
  $('#rankingPanel').addEventListener('click',event=>{const button=event.target.closest('[data-ranking]');if(button)setRankingCategory(button.dataset.ranking);});
  $('#rankingList').addEventListener('click',event=>{const button=event.target.closest('[data-ranking-complex]');if(button){state.selectedRankingKey=button.dataset.rankingKey;state.rankingUserPick=true;renderRankings();state.rankingUserPick=false;}});
  $('#previewSave').addEventListener('click',toggleRankingFavorite);
  $('#previewOpenDetails').addEventListener('click',openRankingDetails);
  $('#tableBody').addEventListener('click',handleBuyerCostClick);$('#tableCards').addEventListener('click',handleBuyerCostClick);
  $('#buyerCostDialog').addEventListener('input',calculateBuyerCosts);$('#buyerCostDialog').addEventListener('change',calculateBuyerCosts);
  $('#buyerCostDialog').querySelectorAll('[data-dialog-close]').forEach(button=>button.addEventListener('click',()=>$('#buyerCostDialog').close()));
  $('#buyerCostDialog').addEventListener('click',event=>{if(event.target===$('#buyerCostDialog'))$('#buyerCostDialog').close();});
  $('#areaSelect').addEventListener('change', () => { state.area = $('#areaSelect').value; state.page=1; renderDetail(); });
  $('#legalDongFilter').addEventListener('change', () => applyDongFilter($('#legalDongFilter').value));
  $('#saleView').addEventListener('click', () => setTransactionView('sale'));
  $('#rentView').addEventListener('click', () => setTransactionView('rent'));
  $('#showCanceled').addEventListener('change', () => { state.page=1; renderTable(); });
  $('#sort').addEventListener('change', () => { state.page=1; renderTable(); });
  $('#prevPage').addEventListener('click', () => { state.page--; renderTable(); });
  $('#nextPage').addEventListener('click', () => { state.page++; renderTable(); });
  $('#refresh').addEventListener('click', () => state.lastQuery && search(null, true));
  $('#mobileSearch').addEventListener('click', () => { $('#complexLookupBox').scrollIntoView({behavior:'smooth',block:'center'}); $('#complexLookup').focus({preventScroll:true}); });
  if(!$('#seoBootstrap'))await loadQueryFromUrl();
  await loadSeoLanding();
}
// 조회 조건(?region=코드&from=YYYY-MM&to=YYYY-MM)을 URL에 남겨 공유·새로고침 후에도 같은 결과를 보여줍니다.
async function loadQueryFromUrl(){
  const params=new URLSearchParams(location.search),code=params.get('region');if(!code)return;
  const region=state.regions.find(item=>item.code===code);if(!region)return;
  $('#sido').value=region.sido;updateDistricts();$('#sigungu').value=region.code;
  const month=/^\d{4}-\d{2}$/;
  if(month.test(params.get('from')||'')&&month.test(params.get('to')||'')){$('#from').value=params.get('from');$('#to').value=params.get('to');markQuickPeriod(null);}
  await search(null,false,{updateUrl:false});
}
function syncQueryUrl(query){
  const url=new URL(location.origin+'/');url.searchParams.set('region',query.code);url.searchParams.set('from',query.from);url.searchParams.set('to',query.to);
  if(location.pathname+location.search===url.pathname+url.search)return;
  history.pushState({},'',url.pathname+url.search);
}
function focusSearchPanel(){$('#searchPanel').scrollIntoView({behavior:'smooth',block:'start'});setTimeout(()=>$('#sido').focus({preventScroll:true}),300);}
function markQuickPeriod(count){document.querySelectorAll('[data-months]').forEach(button=>{const active=Number(button.dataset.months)===count;button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active));});}
function normalizeComplexQuery(value){return String(value||'').normalize('NFKC').toLocaleLowerCase('ko').replace(/[\s\p{P}\p{S}\p{Cf}]/gu,'');}
function normalizeApartmentLookupName(value){return normalizeComplexQuery(value).replace(/아파트$/,'');}
function handleComplexLookupInput(){
  clearTimeout(state.complexLookupTimer);
  const query=$('#complexLookup').value.trim(),sequence=++state.complexLookupSequence;
  state.complexLookupItems=[];state.complexLookupActive=0;
  if(!normalizeComplexQuery(query)){closeComplexLookup();return;}
  $('#complexLookup').setAttribute('aria-expanded','true');
  $('#complexLookupResults').classList.remove('hidden');
  $('#complexLookupResults').innerHTML='<div class="complex-lookup-empty">단지 목록에서 찾고 있어요…</div>';
  state.complexLookupTimer=setTimeout(()=>fetchComplexLookup(query,sequence),180);
}
async function fetchComplexLookup(query,sequence,attempt=0){
  if(sequence!==state.complexLookupSequence||normalizeComplexQuery($('#complexLookup').value)!==normalizeComplexQuery(query))return;
  try{
    const response=await fetch(`/api/complex-search?q=${encodeURIComponent(query)}`,{cache:'no-store',headers:{Accept:'application/json'}}),data=await parseApiJson(response,'단지 검색');
    if(sequence!==state.complexLookupSequence)return;
    if(!response.ok)throw new Error(data.error||'검색 결과를 불러오지 못했습니다.');
    if(data.updating&&!(data.results||[]).length){const delay=Math.min(1800*Math.pow(1.35,Math.min(attempt,7)),10000),message=attempt>8?'전국 단지 목록을 계속 준비하고 있습니다. 완료되면 검색 결과가 표시됩니다.':'전국 단지 목록도 확인하고 있어요…';$('#complexLookupResults').innerHTML=`<div class="complex-lookup-empty">${message}</div>`;setTimeout(()=>fetchComplexLookup(query,sequence,attempt+1),delay);return;}
    if(!data.ready||data.updating&&!(data.results||[]).length){renderComplexLookupMessage(data.message||'단지 검색 자료가 아직 준비되지 않았습니다. 지역 선택으로 찾거나 잠시 후 다시 시도해 주세요.');return;}
    const emptyMessage=data.searchableCount!=null?`현재 ${formatNumber(data.searchableCount)}개 단지 목록에서 일치 항목을 찾지 못했습니다.`:'';
    renderComplexLookupResults(data.results||[],data.message||emptyMessage);
  }catch(error){
    if(sequence===state.complexLookupSequence)renderComplexLookupMessage(`${error.message||'검색 결과를 불러오지 못했습니다.'} 지역을 선택해 거래 내역에서 찾아보세요.`);
  }
}
function renderComplexLookupMessage(message){
  $('#complexLookupResults').innerHTML=`<div class="complex-lookup-empty">${escapeHtml(message)}<button class="complex-lookup-fallback" type="button" data-lookup-fallback>지역 선택으로 찾기</button></div>`;
  $('#complexLookupResults').classList.remove('hidden');$('#complexLookup').setAttribute('aria-expanded','true');
}
function renderComplexLookupResults(items,message=''){
  state.complexLookupItems=items;state.complexLookupActive=0;
  if(!items.length){renderComplexLookupMessage(message||'일치하는 단지를 찾지 못했습니다. 지역을 선택해 거래 내역에서 찾아보세요.');return;}
  $('#complexLookupResults').innerHTML=items.map((item,index)=>`<button class="complex-lookup-option" type="button" role="option" aria-selected="${index===state.complexLookupActive}" data-complex-result="${index}"><span><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml([item.sido,item.sigungu,item.dong].filter(Boolean).join(' '))}</small></span><em>단지 페이지 ↗</em></button>`).join('');
  $('#complexLookupResults').classList.remove('hidden');$('#complexLookup').setAttribute('aria-expanded','true');
}
function setComplexLookupActive(index){
  if(!state.complexLookupItems.length)return;
  state.complexLookupActive=(index+state.complexLookupItems.length)%state.complexLookupItems.length;
  $('#complexLookupResults').querySelectorAll('[data-complex-result]').forEach((button,i)=>{button.setAttribute('aria-selected',String(i===state.complexLookupActive));if(i===state.complexLookupActive)button.scrollIntoView({block:'nearest'});});
}
function handleComplexLookupKeydown(event){
  if(event.key==='Escape'){closeComplexLookup();return;}
  if(event.key==='ArrowDown'&&state.complexLookupItems.length){event.preventDefault();setComplexLookupActive(state.complexLookupActive+1);}
  else if(event.key==='ArrowUp'&&state.complexLookupItems.length){event.preventDefault();setComplexLookupActive(state.complexLookupActive-1);}
  else if(event.key==='Enter'&&state.complexLookupItems.length){event.preventDefault();openComplexSearchResult(state.complexLookupActive);}
}
function openComplexSearchResult(index){const item=state.complexLookupItems[index];if(item?.url)location.assign(item.url);}
function closeComplexLookup(){clearTimeout(state.complexLookupTimer);state.complexLookupSequence++;$('#complexLookupResults').classList.add('hidden');$('#complexLookup').setAttribute('aria-expanded','false');}
function focusRegionSearch(){$('#complexLookup').value='';state.complexLookupItems=[];closeComplexLookup();$('#searchPanel').scrollIntoView({behavior:'smooth',block:'start'});setTimeout(()=>$('#sido').focus({preventScroll:true}),250);}
function setDefaultMonths(count) {
  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth(), 1);
  const start = new Date(end.getFullYear(), end.getMonth() - (count - 1), 1);
  $('#to').value = `${end.getFullYear()}-${String(end.getMonth()+1).padStart(2,'0')}`;
  $('#from').value = `${start.getFullYear()}-${String(start.getMonth()+1).padStart(2,'0')}`;
  markQuickPeriod(count);
}
function monthRange(from,to){
  const [startYear,startMonth]=from.split('-').map(Number),[endYear,endMonth]=to.split('-').map(Number),months=[];
  for(let year=startYear,month=startMonth;year<endYear||(year===endYear&&month<=endMonth);){months.push(`${year}-${String(month).padStart(2,'0')}`);if(++month===13){month=1;year++;}}
  return months;
}
function updateDistricts() {
  const city = $('#sido').value;
  const district = $('#sigungu');
  const entries = state.regions.filter(r => r.sido === city);
  district.innerHTML = '<option value="">시·군·구 선택</option>' + entries.map(r => `<option value="${r.code}">${escapeHtml(r.sigungu)}</option>`).join('');
  district.disabled = entries.length === 0;
}
function showNotice(message, info=false) {
  const box=$('#notice'); box.textContent=message; box.classList.toggle('info',info); box.classList.remove('hidden');
}
function clearNotice(){ $('#notice').classList.add('hidden'); }
const SAVED_STORAGE_KEY='homuch:saved:v1';
function readSavedCollections(){try{const data=JSON.parse(localStorage.getItem(SAVED_STORAGE_KEY)||'{}');return {favorites:Array.isArray(data.favorites)?data.favorites:[],recents:Array.isArray(data.recents)?data.recents:[]};}catch{return {favorites:[],recents:[]};}}
function persistSavedCollections(){try{localStorage.setItem(SAVED_STORAGE_KEY,JSON.stringify({favorites:state.favorites,recents:state.recents}));}catch{}}
function savedId(item){return [item.code,item.name,item.dong,item.jibun].join('|');}
function currentComplexRecord(complex){
  const rows=complex.items||[],latest=rows.reduce((value,item)=>item.date>value?item.date:value,'');
  return {code:state.region?.code||'',sido:state.region?.sido||'',sigungu:state.region?.sigungu||'',name:complex.name,dong:complex.dong,jibun:complex.jibun,lastSeenDate:latest,lastSeenTradeIds:rows.map(item=>item.id),newCount:0,savedAt:new Date().toISOString()};
}
function renderSavedCollections(){
  const section=$('#savedSection');if(!section)return;
  if(state.savedTab==='favorite'&&!state.favorites.length&&state.recents.length)state.savedTab='recent';
  const render=(items,type)=>items.length?items.map(item=>`<div class="saved-pill"><button class="saved-open" type="button" data-saved-type="${type}" data-saved-id="${escapeHtml(encodeURIComponent(savedId(item)))}" title="${escapeHtml(`${item.sido||''} ${item.sigungu||''} ${item.name}${item.dong?` · ${item.dong}`:''}`.trim())}"><span class="saved-pill-name">${type==='favorite'?'★ ':''}${escapeHtml(item.name)}${item.dong?` · ${escapeHtml(item.dong)}`:''}</span>${type==='favorite'&&item.newCount?`<em>${formatNumber(item.newCount)}</em>`:''}</button><button class="saved-remove" type="button" data-saved-remove="${type}" data-saved-id="${escapeHtml(encodeURIComponent(savedId(item)))}" aria-label="${escapeHtml(item.name)} 삭제">×</button></div>`).join(''):`<span class="saved-empty">${type==='favorite'?'아직 저장한 단지가 없어요.':'최근 본 단지가 없어요.'}</span>`;
  const activeItems=state.savedTab==='favorite'?state.favorites:state.recents;
  document.querySelectorAll('[data-saved-tab]').forEach(button=>{const tab=button.dataset.savedTab;button.classList.toggle('active',tab===state.savedTab);button.setAttribute('aria-pressed',String(tab===state.savedTab));button.innerHTML=`${tab==='favorite'?'관심 단지':'최근 본 단지'} <span>${tab==='favorite'?state.favorites.length:state.recents.length}</span>`;});
  $('#savedList').innerHTML=render(activeItems,state.savedTab);
  section.classList.remove('hidden');
  const briefing=$('#savedBriefing');
  if(briefing){
    briefing.innerHTML=state.favorites.length?`<p class="saved-briefing-note">관심 단지 ${state.favorites.length}곳의 최근 거래를 확인할 수 있어요.</p>`:`<div class="saved-guide"><p>단지 화면에서 ☆를 누르면 여기에 모이고, 새 거래가 생기면 숫자로 알려드려요.</p><button type="button" data-saved-example>단지 검색하기</button></div>`;
  }
}
function recordRecent(complex){
  const record=currentComplexRecord(complex),id=savedId(record);
  state.recents=[record,...state.recents.filter(item=>savedId(item)!==id)].slice(0,6);persistSavedCollections();renderSavedCollections();
}
function updateFavoriteNewCounts(){
  let changed=false;
  state.favorites=state.favorites.map(saved=>{
    if(saved.code!==state.region?.code)return saved;
    const baseline=Array.isArray(saved.lastSeenTradeIds)?new Set(saved.lastSeenTradeIds):null;
    const rows=state.items.filter(item=>item.apartment===saved.name&&item.dong===saved.dong&&item.jibun===saved.jibun&&!item.canceled&&(baseline?!baseline.has(item.id):(!saved.lastSeenDate||item.date>saved.lastSeenDate)));
    const newCount=saved.lastSeenDate?rows.length:0;
    if(saved.newCount!==newCount){changed=true;return {...saved,newCount};}
    return saved;
  });
  if(changed){persistSavedCollections();renderSavedCollections();}
}
function toggleFavorite(){
  const complex=state.complexes.find(item=>item.key===state.selectedKey);if(!complex||!state.region)return;
  const record=currentComplexRecord(complex),id=savedId(record),index=state.favorites.findIndex(item=>savedId(item)===id);
  if(index>=0)state.favorites.splice(index,1);else state.favorites=[{...record,newCount:0},...state.favorites].slice(0,20);
  persistSavedCollections();renderSavedCollections();renderComplexes();
}
async function visitSavedRecord(record){
  const region=state.regions.find(item=>item.code===record.code);if(!region)return;
  const cutoff=record.lastSeenDate||'';
  $('#sido').value=region.sido;updateDistricts();$('#sigungu').value=region.code;setDefaultMonths(6);
  await search(null);
  const complex=state.complexes.find(item=>item.name===record.name&&item.dong===record.dong&&item.jibun===record.jibun);
  if(!complex)return;
  recordRecent(complex);updateComplexPageMeta(complex);history.pushState({},'',complexSeoUrl(region,complex));state.autoSelected=false;
  const knownIds=Array.isArray(record.lastSeenTradeIds)?new Set(record.lastSeenTradeIds):null;
  state.newTradeCutoff=cutoff;
  state.newTradeIds=new Set(state.items.filter(item=>item.apartment===record.name&&item.dong===record.dong&&item.jibun===record.jibun&&(!knownIds?(!cutoff||item.date>cutoff):!knownIds.has(item.id))).map(item=>item.id));
  state.mobileComplexCollapsed=true;selectComplex(complex.key);
  const updated=state.items.filter(item=>item.apartment===record.name&&item.dong===record.dong&&item.jibun===record.jibun).reduce((value,item)=>item.date>value?item.date:value,cutoff);
  const seenIds=state.items.filter(item=>item.apartment===record.name&&item.dong===record.dong&&item.jibun===record.jibun).map(item=>item.id);
  state.favorites=state.favorites.map(item=>savedId(item)===savedId(record)?{...item,lastSeenDate:updated,lastSeenTradeIds:seenIds,newCount:0}:item);
  persistSavedCollections();renderSavedCollections();
  $('#results').scrollIntoView({behavior:'smooth',block:'start'});
}
function handleSavedClick(event){
  const tab=event.target.closest('[data-saved-tab]');if(tab){state.savedTab=tab.dataset.savedTab;renderSavedCollections();return;}
  const remove=event.target.closest('[data-saved-remove]');
  if(remove){const type=remove.dataset.savedRemove,id=decodeURIComponent(remove.dataset.savedId);if(type==='favorite')state.favorites=state.favorites.filter(item=>savedId(item)!==id);else state.recents=state.recents.filter(item=>savedId(item)!==id);persistSavedCollections();renderSavedCollections();renderComplexes();return;}
  const button=event.target.closest('[data-saved-type]');if(!button)return;
  const type=button.dataset.savedType,id=decodeURIComponent(button.dataset.savedId),list=type==='favorite'?state.favorites:state.recents,record=list.find(item=>savedId(item)===id);if(record)visitSavedRecord(record);
}
async function visitRankedComplex(code,name,dong='',jibun=''){
  const region=state.regions.find(item=>item.code===code);if(!region)return;
  await visitSavedRecord({code,sido:region.sido,sigungu:region.sigungu,name,dong,jibun,lastSeenDate:''});
  $('#results').scrollIntoView({behavior:'smooth',block:'start'});
}
async function loadSeoLanding(){
  const node=$('#seoBootstrap');if(!node)return;
  let data;try{data=JSON.parse(node.textContent||'{}');}catch{return;}
  const region=state.regions.find(item=>item.code===data.code);if(!region)return;
  $('#sido').value=region.sido;updateDistricts();$('#sigungu').value=region.code;setDefaultMonths(6);
  await search(null,false,{updateUrl:false});
  if(data.complexName){const target=normalizeApartmentLookupName(data.complexName),candidates=state.complexes.filter(item=>normalizeApartmentLookupName(item.name)===target),complex=candidates.find(item=>item.dong===data.complexDong)||(candidates.length===1?candidates[0]:null);if(complex){recordRecent(complex);state.mobileComplexCollapsed=true;state.autoSelected=false;selectComplex(complex.key);const now=new Date(),firstRecentDay=new Date(now.getFullYear(),now.getMonth()-2,1).toISOString().slice(0,10),hasRecentSeoTrade=complex.items.some(item=>item.date>=firstRecentDay);if(hasRecentSeoTrade){history.replaceState({},'',complexSeoUrl(region,complex));updateComplexPageMeta(complex);}}else showNotice(`${data.complexName} 단지의 최근 6개월 거래를 확인하지 못했습니다. 지역 내 거래 내역에서 단지를 찾아보세요.`,true);}
}
async function loadRankings(attempt=0){
  try{const response=await fetch('/api/rankings',{cache:'no-store',headers:{Accept:'application/json'}});const data=await parseApiJson(response,'주간 랭킹');if(!response.ok)throw new Error(data.error||'랭킹을 불러오지 못했습니다.');state.rankings=data;renderRankings();if(data.updating&&attempt<20)setTimeout(()=>loadRankings(attempt+1),15000);}
  catch{if(!state.rankings)$('#rankingList').innerHTML='<p class="ranking-empty">지난 집계를 불러오지 못했습니다. 잠시 후 다시 확인해 주세요.</p>';}
}
function setRankingCategory(category){
  state.rankingCategory=category;state.selectedRankingKey='';document.querySelectorAll('[data-ranking]').forEach(button=>button.classList.toggle('active',button.dataset.ranking===category));renderRankings();
}
function renderRankings(){
  const data=state.rankings;if(!data)return;
  const updated=data.generatedAt?`${new Intl.DateTimeFormat('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(data.generatedAt))} 기준`:'집계 준비 중';
  if(data.refreshMessage)console.warn('[homuch] 랭킹 갱신 실패, 이전 집계 표시:',data.refreshMessage);
  $('#rankingUpdated').textContent=data.updating&&data.generatedAt?`${updated} · 새 집계 반영 중`:updated;
  const category=state.rankingCategory||'high',items=uniqueRankingItems(data.rankings?.[category]||[]);
  if(!data.ready||!items.length){$('#rankingList').innerHTML=!data.ready?`<div class="ranking-loading" aria-label="주간 단지 순위를 불러오고 있습니다."><i></i><i></i><i></i><i></i><i></i></div><p class="ranking-empty">${escapeHtml(data.message||'이번 주 순위를 준비하고 있어요.')}</p>`:`<p class="ranking-empty">${escapeHtml(data.message||'이번 주 조건에 맞는 거래가 없습니다.')}</p>`;state.selectedRankingKey='';renderRankingPreview(null,category);if(window.renderHomuchMapCurations)window.renderHomuchMapCurations(data);return;}
  const selected=items.find(item=>rankingItemKey(item)===state.selectedRankingKey)||items[0];state.selectedRankingKey=rankingItemKey(selected);
  $('#rankingList').innerHTML=items.slice(0,10).map((item,index)=>{const key=rankingItemKey(item),value=category==='volume'?`${item.count||0}건`:won(item.amountManwon);return `<button class="ranking-item ${key===state.selectedRankingKey?'is-selected':''}" type="button" data-ranking-complex data-ranking-key="${escapeHtml(key)}" aria-pressed="${key===state.selectedRankingKey}"><span class="ranking-number">${String(index+1).padStart(2,'0')}</span><span class="ranking-main"><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(`${item.sido} ${item.sigungu} ${item.dong||''}`.trim())}</small>${rankingMeta(item,category)}</span><span class="ranking-value">${escapeHtml(value)}</span></button>`;}).join('');
  renderRankingPreview(selected,category);
  if(window.renderHomuchMapCurations)window.renderHomuchMapCurations(data);
}
// 같은 단지가 면적별로 여러 번 오르지 않도록 단지 단위로 한 번만 보여줍니다(목록은 이미 순위순).
function uniqueRankingItems(items){const seen=new Set();return items.filter(item=>{const id=[item.code,item.name,item.dong,item.jibun].join('|');if(seen.has(id))return false;seen.add(id);return true;});}
function rankingMeta(item,category){
  const parts=[];
  if(Number.isFinite(item.area))parts.push(`전용 ${Math.round(item.area)}㎡`);
  if(item.date)parts.push(String(item.date).slice(5).replace('-','.'));
  let change='';
  if(category!=='volume'&&Number.isFinite(item.changeManwon)&&item.changeManwon!==0)change=`<b class="${item.changeManwon>0?'up':'down'}">직전 대비 ${escapeHtml(signedAmount(item.changeManwon))}</b>`;
  return parts.length||change?`<em class="ranking-meta">${escapeHtml(parts.join(' · '))}${change}</em>`:'';
}
function rankingItemKey(item){return [item.code,item.name,item.dong,item.jibun,item.area||''].join('|');}
function renderRankingPreview(item,category='high'){
  const title=$('#previewTitle'),location=$('#previewLocation'),price=$('#previewPrice'),change=$('#previewChange'),save=$('#previewSave'),details=$('#previewOpenDetails');
  if(!item){title.textContent='이번 주 대표 단지';location.textContent='랭킹에서 단지를 선택하세요.';price.textContent='—';change.textContent=state.rankings?.message||'랭킹 집계 중';save.disabled=true;details.disabled=true;$('#previewTradeCount').textContent='선택 단지의 신고 흐름';$('#previewChart').innerHTML=`<p class="preview-placeholder">${escapeHtml(state.rankings?.message||'주간 랭킹을 불러오고 있습니다.')}</p>`;return;}
  title.innerHTML=`${escapeHtml(item.name)} <span>${item.dong?`· ${escapeHtml(item.dong)}`:''}</span>`;
  location.textContent=`${item.sido} ${item.sigungu}${item.dong?` ${item.dong}`:''}`;
  price.textContent=won(item.amountManwon);
  if(category==='volume')change.textContent=`최근 7일 거래 ${item.count||0}건`;
  else if(category==='drop')change.textContent=`급락 · 직전 거래 대비 ${signedAmount(item.changeManwon||0)}${Number.isFinite(item.changePercent)?` (${item.changePercent.toFixed(1)}%)`:''}`;
  else {const badge=category==='high'?'신고가':'신저가';change.textContent=`${badge}${Number.isFinite(item.changeManwon)&&item.changeManwon!==0?` · 직전 거래 대비 ${signedAmount(item.changeManwon)}${Number.isFinite(item.changePercent)?` (${item.changePercent>0?'+':''}${item.changePercent.toFixed(1)}%)`:''}`:''}`;}
  change.className=`preview-change ${category==='drop'?'is-drop':category==='high'?'is-high':''}`;
  const favorite=state.favorites.some(saved=>saved.code===item.code&&saved.name===item.name&&saved.dong===item.dong&&saved.jibun===item.jibun);
  save.disabled=false;save.classList.toggle('is-saved',favorite);save.textContent=favorite?'★ 저장됨':'☆ 저장';details.disabled=false;
  $('#previewTradeCount').textContent=`${item.series?.reduce((sum,row)=>sum+row.count,0)||0}건 거래 · 전용 ${item.area?item.area.toFixed(2)+'㎡':'면적 전체'}`;
  renderRankingChart(item.series||[]);
  if(window.highlightHomuchMapComplex)window.highlightHomuchMapComplex(item,{user:Boolean(state.rankingUserPick)});
}
function renderRankingChart(series){
  const host=$('#previewChart'),points=series.map((row,index)=>({...row,index})).filter(row=>Number.isFinite(row.average));
  if(!points.length){host.innerHTML='<p class="preview-placeholder">선택한 단지의 최근 6개월 시세 자료가 없습니다.</p>';return;}
  const width=760,height=230,left=64,right=16,top=18,bottom=34,innerW=width-left-right,innerH=height-top-bottom;
  const values=points.map(point=>point.average),low=Math.min(...values),high=Math.max(...values),pad=Math.max((high-low)*.14,high*.035,1000),min=low-pad,max=high+pad,range=max-min;
  const x=index=>left+(series.length<=1?innerW/2:index*innerW/Math.max(1,series.length-1)),y=value=>top+innerH-(value-min)/range*innerH;
  const linePoints=points.map(point=>`${x(point.index)},${y(point.average)}`).join(' '),first=points[0],last=points.at(-1),area=`${x(first.index)},${top+innerH} ${linePoints} ${x(last.index)},${top+innerH}`;
  const grid=[0,1,2,3].map(i=>{const value=max-range*i/3,yy=y(value);return `<line x1="${left}" x2="${width-right}" y1="${yy}" y2="${yy}" stroke="#eeeae4"/><text x="${left-10}" y="${yy+4}" text-anchor="end" class="preview-axis">${escapeHtml(won(value))}</text>`;}).join('');
  const labels=[0,Math.floor((series.length-1)/2),series.length-1].filter((value,index,array)=>array.indexOf(value)===index).map(index=>`<text x="${x(index)}" y="${height-9}" text-anchor="middle" class="preview-axis">${escapeHtml(monthLabel(series[index].month))}</text>`).join('');
  host.innerHTML=`<svg class="preview-trend-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="선택 단지 최근 6개월 월별 평균 매매가"><defs><linearGradient id="previewAreaFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#D95D39" stop-opacity=".24"/><stop offset="1" stop-color="#D95D39" stop-opacity=".015"/></linearGradient></defs>${grid}<polygon points="${area}" fill="url(#previewAreaFill)"/><polyline points="${linePoints}" fill="none" stroke="#D95D39" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>${points.map(point=>`<circle cx="${x(point.index)}" cy="${y(point.average)}" r="${point.index===last.index?5:2.5}" fill="${point.index===last.index?'#D95D39':'#fff'}" stroke="#D95D39" stroke-width="2"><title>${monthLabel(point.month)} 평균 ${escapeHtml(won(point.average))} · ${point.count}건</title></circle>`).join('')}${labels}</svg>`;
}
function toggleRankingFavorite(){
  const item=(state.rankings?.rankings?.[state.rankingCategory]||[]).find(row=>rankingItemKey(row)===state.selectedRankingKey);if(!item)return;
  const id=savedId(item),index=state.favorites.findIndex(saved=>savedId(saved)===id);
  if(index>=0)state.favorites.splice(index,1);else state.favorites=[{code:item.code,sido:item.sido,sigungu:item.sigungu,name:item.name,dong:item.dong,jibun:item.jibun,lastSeenDate:item.date||'',newCount:0,savedAt:new Date().toISOString()},...state.favorites].slice(0,20);
  persistSavedCollections();renderSavedCollections();renderRankingPreview(item,state.rankingCategory);
}
async function openRankingDetails(){
  const item=(state.rankings?.rankings?.[state.rankingCategory]||[]).find(row=>rankingItemKey(row)===state.selectedRankingKey);if(item)await visitRankedComplex(item.code,item.name,item.dong,item.jibun);
}
async function search(event, refresh=false, {updateUrl=true}={}) {
  if(event) event.preventDefault();
  const code=$('#sigungu').value, from=$('#from').value, to=$('#to').value;
  if(!code){showNotice('시·군·구를 선택해 주세요.');return;}
  if(!from||!to||from>to){showNotice('조회 시작월과 종료월을 확인해 주세요.');return;}
  const diff=(Number(to.slice(0,4))-Number(from.slice(0,4)))*12 + Number(to.slice(5))-Number(from.slice(5))+1;
  if(diff>24){showNotice('한 번에 조회할 수 있는 기간은 최대 24개월입니다.');return;}
  const requestId=++state.transactionRequestId;state.rentRequestId++;
  const query={code,from,to},snapshotKey=`homuch:transactions:v1:${code}:${from}:${to}`;
  let cached=null;try{const saved=JSON.parse(sessionStorage.getItem(snapshotKey)||'null');if(saved?.query?.code===code&&saved.query.from===from&&saved.query.to===to)cached=saved.data;}catch{}
  const currentMatches=state.region?.code===code&&state.lastQuery?.from===from&&state.lastQuery?.to===to&&state.items.length>0;
  const hasSnapshot=Boolean(cached||currentMatches);
  state.lastQuery=query;clearNotice();$('#welcome').classList.add('hidden');
  $('#loading').classList.remove('hidden');$('#loading').classList.toggle('loading-inline',hasSnapshot);
  if(!hasSnapshot){$('#results').classList.add('hidden');$('#loading').scrollIntoView({behavior:'smooth',block:'start'});}
  state.rentItems=[];state.rentLoaded=false;state.rentPromise=null;state.view='sale';state.legalDong='all';state.householdInfo=null;state.selectedKey='';state.area='all';state.page=1;state.newTradeCutoff='';state.newTradeIds=null;
  $('#complexQuery').value='';$('#legalDongFilter').value='all';$('#showCanceled').checked=false;$('#sort').value='date-desc';
  $('#saleView').classList.add('active');$('#saleView').setAttribute('aria-selected','true');$('#rentView').classList.remove('active');$('#rentView').setAttribute('aria-selected','false');$('#rentStatus').classList.add('hidden');
  $('#loadingTitle').textContent=hasSnapshot?(refresh?'최신 자료를 다시 확인하고 있어요':'새 거래 자료를 확인하고 있어요'):'실거래 자료를 확인하고 있어요';
  $('#loadingDetail').textContent=`${state.regions.find(item=>item.code===code)?.sigungu||'선택 지역'}의 최근 조회 결과를 먼저 보여드리고 있습니다.`;
  if(cached)applyTransactionSnapshot(cached,{stale:true});
  else if(currentMatches)applyTransactionSnapshot({items:state.items,region:state.region,months:state.months,observedAt:state.observedAt,householdInfo:state.householdInfo},{stale:true});
  else{$('#tableBody').innerHTML='';$('#tableCards').innerHTML='';$('#chart').className='chart-empty';$('#chart').textContent='거래 흐름을 준비하고 있어요.';$('#tableEmpty').textContent='상세 거래를 정리하고 있어요.';$('#tableEmpty').classList.remove('hidden');}
  try {
    state.complexListExpanded=false;state.mobileComplexCollapsed=false;
    const params=new URLSearchParams({code,from,to,...(refresh?{refresh:'1'}:{})});
    const response=await fetch(`/api/transactions?${params}`,{cache:refresh?'no-store':'default',headers:{Accept:'application/json'}});
    const data=await parseApiJson(response,'아파트 매매');
    if(requestId!==state.transactionRequestId)return;
    if(!response.ok)throw new Error(data.error||'거래 자료를 조회하지 못했습니다.');
    applyTransactionSnapshot(data);if(updateUrl)syncQueryUrl(query);if(window.focusHomuchMapRegion)window.focusHomuchMapRegion(state.region);if(!hasSnapshot)$('#results').scrollIntoView({behavior:'smooth',block:'start'});try{for(const key of Object.keys(sessionStorage))if(key.startsWith('homuch:transactions:v1:'))sessionStorage.removeItem(key);sessionStorage.setItem(snapshotKey,JSON.stringify({query,data}));}catch{}
    if(!state.items.length)showNotice('선택한 지역과 기간에는 확인된 거래가 없습니다. 다른 기간을 선택해 보세요.',true);
  } catch(error) {
    if(requestId===state.transactionRequestId){if(hasSnapshot){$('#updatedAt').textContent='최근 조회 결과 · 갱신에 실패했습니다';showNotice(`${error.message||'자료 갱신에 실패했습니다.'} 이전 조회 결과를 표시하고 있습니다.`,true);}else{$('#welcome').classList.remove('hidden');showNotice(error.message||'데이터 조회 중 오류가 발생했습니다.');}}
  }
  finally { if(requestId===state.transactionRequestId){$('#loading').classList.add('hidden');$('#loading').classList.remove('loading-inline');} }
}
function applyTransactionSnapshot(data,{stale=false}={}){
  state.items=data.items||[];state.region=data.region;state.months=data.months||monthRange(state.lastQuery.from,state.lastQuery.to).map(value=>value.replace('-',''));state.observedAt=data.observedAt;state.householdInfo=data.householdInfo||null;
  $('#resultTitle').textContent=`${state.region.sido} ${state.region.sigungu} 거래 내역`;
  $('#updatedAt').textContent=stale?'최근 조회 결과 · 새 자료 확인 중':`마지막 확인 ${new Intl.DateTimeFormat('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(state.observedAt))}`;
  $('#totalCount').textContent=formatNumber(state.items.length);$('#filterSummary').textContent=`전체 법정동 · 전체 면적 · ${formatNumber(state.items.length)}건`;
  $('#results').classList.remove('hidden');$('#welcome').classList.add('hidden');updateFavoriteNewCounts();buildComplexes();renderResults();
  if(window.refreshHomuchMapPoints)window.refreshHomuchMapPoints();
}
function buildComplexes() {
  const previousKey=state.selectedKey;
  const map=new Map();
  const ensure=(t)=>{
    const key=complexKey(t);
    if(!map.has(key)) map.set(key,{key,name:t.apartment||'(단지명 미제공)',dong:t.dong||'',jibun:t.jibun||'',households:Number.isFinite(t.households)?t.households:null,items:[],rentItems:[]});
    return map.get(key);
  };
  for(const t of state.items)ensure(t).items.push(t);
  for(const t of state.rentItems)ensure(t).rentItems.push(t);
  state.complexes=[...map.values()].sort((a,b)=>a.name.localeCompare(b.name,'ko')||a.dong.localeCompare(b.dong,'ko')||a.jibun.localeCompare(b.jibun,'ko'));
  for(const complex of state.complexes) annotateComplexTrades(complex.items);
  updateDongOptions();
  const selected=state.complexes.find(c=>c.key===previousKey&& (state.legalDong==='all'||c.dong===state.legalDong));
  const first=filteredComplexes()[0];
  if(!selected)state.autoSelected=Boolean(first);
  if(selected||first)selectComplex((selected||first).key);
  else selectComplex('');
}
function updateDongOptions(){
  const select=$('#legalDongFilter'),previous=state.legalDong;
  const dongs=[...new Set([...state.items,...state.rentItems].map(t=>t.dong).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ko'));
  select.innerHTML='<option value="all">전체 법정동</option>'+dongs.map(d=>`<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('');
  select.disabled=dongs.length===0;
  state.legalDong=dongs.includes(previous)?previous:'all';select.value=state.legalDong;
}
function filteredComplexes(){
  const query=$('#complexQuery').value.trim().toLocaleLowerCase('ko');
  return state.complexes.filter(c=>(state.legalDong==='all'||c.dong===state.legalDong)&&`${c.name} ${c.dong} ${c.jibun}`.toLocaleLowerCase('ko').includes(query))
    .sort((a,b)=>((state.view==='rent'?b.rentItems.length:b.items.length)-(state.view==='rent'?a.rentItems.length:a.items.length))||(b.households||0)-(a.households||0)||a.name.localeCompare(b.name,'ko'));
}
function applyDongFilter(value){
  state.legalDong=value;state.page=1;
  const visible=filteredComplexes();
  if(!visible.some(c=>c.key===state.selectedKey))selectComplex(visible[0]?.key||'');
  else {renderComplexes();renderDetail();renderTable();}
}
function annotateComplexTrades(items) {
  const byArea=new Map();
  for(const t of items){
    if(t.canceled||!Number.isFinite(t.amountManwon)||!Number.isFinite(t.area)||t.area<=0)continue;
    const key=t.area.toFixed(2);
    if(!byArea.has(key))byArea.set(key,[]);
    byArea.get(key).push(t);
  }
  for(const rows of byArea.values()){
    rows.sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
    if(rows.length>1){
      const max=Math.max(...rows.map(t=>t.amountManwon));
      const min=Math.min(...rows.map(t=>t.amountManwon));
      for(const t of rows){t.periodHigh=t.amountManwon===max;t.periodLow=t.amountManwon===min;}
    }
    for(let i=1;i<rows.length;i++){
      const t=rows[i],previous=rows[i-1];
      t.changeManwon=t.amountManwon-previous.amountManwon;
      t.changePercent=previous.amountManwon?100*t.changeManwon/previous.amountManwon:null;
    }
  }
}
function renderResults() {
  $('#resultTitle').textContent=`${state.region.sido} ${state.region.sigungu} 거래 내역`;
  $('#updatedAt').textContent=`마지막 확인 ${new Intl.DateTimeFormat('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(state.observedAt))}`;
  $('#results').classList.remove('hidden'); $('#welcome').classList.add('hidden');
  renderComplexes();
}
function selectComplex(key) {
  state.selectedKey=key; state.area='all'; state.page=1; $('#areaSelect').value='all';
  const selected=state.complexes.find(c=>c.key===key);
  $('#areaSelect').innerHTML=AREA_GROUPS.map(group=>`<option value="${group.id}">${group.label}</option>`).join('');
  $('#areaSelect').disabled=!selected;
  renderComplexes(); renderDetail(); renderTable();
}
function renderComplexes() {
  const list=filteredComplexes();
  const selected=state.complexes.find(c=>c.key===state.selectedKey);
  const collapsed=state.mobileComplexCollapsed&&Boolean(selected);
  const mobile=window.matchMedia('(max-width: 680px)').matches;
  const shown=mobile&&!state.complexListExpanded?list.slice(0,5):list;
  $('#complexPanel').classList.toggle('mobile-collapsed',collapsed);
  $('#complexSelectionSummary').classList.toggle('visible',collapsed);
  $('#complexSelectionSummary').setAttribute('aria-expanded',String(!collapsed));
  $('#complexSelectionName').textContent=selected?`${selected.name}${selected.dong?` · ${selected.dong}`:''}`:'단지를 선택해 주세요';
  $('#complexMore').classList.toggle('visible',!collapsed&&mobile&&list.length>5);
  $('#complexMore').textContent=state.complexListExpanded?'접기':`단지 전체 보기 (총 ${formatNumber(list.length)}개)`;
  $('#complexTotal').textContent=list.length;
  const isFavorite=Boolean(selected&&state.favorites.some(item=>item.code===state.region?.code&&item.name===selected.name&&item.dong===selected.dong&&item.jibun===selected.jibun));
  $('#favoriteToggle').classList.toggle('hidden',!selected);$('#favoriteToggle').setAttribute('aria-pressed',String(isFavorite));$('#favoriteToggle').textContent=isFavorite?'★ 관심 단지 저장됨':'☆ 관심 단지에 저장';
  const householdNotice=$('#householdNotice');
  householdNotice.classList.toggle('hidden',!state.householdInfo?.message);
  householdNotice.classList.toggle('authorization-required',state.householdInfo?.status==='authorization-required');
  if(state.householdInfo?.status==='authorization-required') householdNotice.innerHTML='세대수 표시를 사용하려면 공공데이터포털에서 <a href="https://www.data.go.kr/data/15057332/openapi.do" target="_blank" rel="noreferrer">공동주택 단지 목록</a> 및 <a href="https://www.data.go.kr/data/15058453/openapi.do" target="_blank" rel="noreferrer">공동주택 기본 정보</a> API 활용 신청이 필요합니다.';
  else householdNotice.textContent=state.householdInfo?.message||'';
  $('#complexList').innerHTML=shown.length ? shown.map(c=>{const count=state.view==='rent'?c.rentItems.length:c.items.length,householdBadge=Number.isFinite(c.households)&&c.households>0?`<span class="household-count">${formatNumber(c.households)}세대</span>`:'';return `<button class="complex-option ${c.key===state.selectedKey?'active':''}" data-key="${escapeHtml(c.key)}"><strong><span class="complex-name">${escapeHtml(c.name)}</span>${householdBadge}</strong><small><span class="complex-location">${escapeHtml([c.dong,c.jibun&&`${c.jibun}번지`].filter(Boolean).join(' · ')||'위치 정보 미제공')}</span><span class="option-count">${count}건</span></small></button>`}).join('') : '<div class="list-empty">검색된 단지가 없습니다.</div>';
  $('#complexList').querySelectorAll('[data-key]').forEach(button=>button.addEventListener('click',()=>{const complex=state.complexes.find(item=>item.key===button.dataset.key);if(complex){state.newTradeCutoff='';state.newTradeIds=null;state.autoSelected=false;recordRecent(complex);history.pushState({},'',complexSeoUrl(state.region,complex));updateComplexPageMeta(complex);}state.mobileComplexCollapsed=true;state.complexListExpanded=false;selectComplex(button.dataset.key);}));
}
function matchesArea(area){
  if(state.area==='all')return true;
  const group=AREA_GROUPS.find(item=>item.id===state.area);
  return Number.isFinite(area)&&group&&area>=group.min&&area<group.max;
}
function selectedItems() {
  const selected=state.complexes.find(c=>c.key===state.selectedKey);
  return selected?.items.filter(t=>!t.canceled&&matchesArea(t.area))||[];
}
function selectedRentItems(){
  const selected=state.complexes.find(c=>c.key===state.selectedKey);
  return selected?.rentItems.filter(t=>!t.canceled&&matchesArea(t.area))||[];
}
function visibleItems(){
  return state.items.filter(t=>(state.legalDong==='all'||t.dong===state.legalDong)&&matchesArea(t.area));
}
function visibleRentItems(){
  return state.rentItems.filter(t=>(state.legalDong==='all'||t.dong===state.legalDong)&&matchesArea(t.area));
}
function renderDetail() {
  const selected=state.complexes.find(c=>c.key===state.selectedKey);
  renderComplexExtras(selected);
  document.querySelectorAll('.rent-summary-card').forEach(card=>card.classList.toggle('hidden',state.view!=='rent'));
  const valid=selectedItems();
  const mean=valid.length?valid.reduce((sum,t)=>sum+(t.amountManwon||0),0)/valid.length:null;
  const pyeongPrices=valid.map(pricePerPyeong).filter(Number.isFinite);
  const meanPyeong=pyeongPrices.length?pyeongPrices.reduce((sum,value)=>sum+value,0)/pyeongPrices.length:null;
  $('#avgPrice').textContent=mean===null?'—':won(Math.round(mean));
  $('#avgPyeongPrice').textContent=meanPyeong===null?'—':formatNumber(Math.round(meanPyeong));
  $('#pyeongCaption').textContent=meanPyeong===null?'전용면적 기준 · 해제 제외':`${pyeongPrices.length}건 평균 · 전용면적 기준`;
  const currentTrades=state.view==='sale'?valid:selectedRentItems().filter(t=>$('#showCanceled').checked||!t.canceled);
  $('#complexCount').textContent=formatNumber(currentTrades.length);
  $('#complexTypeLabel').textContent=state.view==='sale'?'매매 건수':'전월세 건수';
  $('#avgCaption').textContent=selected ? `해제 제외 · ${valid.length}건 기준` : '단지를 선택해 주세요';
  $('#complexCaption').textContent=state.view==='sale'?(state.area==='all'?'해제 거래 제외':`${AREA_GROUPS.find(group=>group.id===state.area)?.label||''} · 해제 거래 제외`):`${currentTrades.filter(t=>t.type==='전세').length}건 전세 · ${currentTrades.filter(t=>t.type==='월세').length}건 월세`;
  const note=$('#selectedComplexNote');
  if(note){note.classList.toggle('hidden',!selected);note.innerHTML=selected?`<span><strong>선택 단지</strong> ${escapeHtml(selected.name)}${selected.dong?` · ${escapeHtml(selected.dong)}`:''}</span>${state.autoSelected?'<small>거래가 가장 많은 단지를 먼저 보여드려요.</small>':''}<button type="button" data-change-complex>다른 단지 선택</button>`:'';}
  $('#selectedAddress').textContent=selected?`${selected.name} · ${[selected.dong,selected.jibun&&`${selected.jibun}번지`].filter(Boolean).join(' · ')||'상세 위치 미제공'}`: '단지를 선택하면 월별 흐름을 볼 수 있어요.';
  const areaLabel=AREA_GROUPS.find(group=>group.id===state.area)?.label||'전체 면적';
  $('#tableCaption').textContent=selected?`${selected.name} · ${areaLabel} · ${state.view==='sale'?'신고가·신저가 및 직전 매매 비교':'전세·월세 신고 내역'}`:'전체 지역 거래를 단지별로 살펴보세요.';
  $('#chartAreaLabel').textContent=selected?(state.view==='sale'?`조건 거래 ${currentTrades.length}건`:`전세 ${currentTrades.filter(item=>item.type==='전세').length}건`):'';
  const latestSale=[...valid].sort((a,b)=>b.date.localeCompare(a.date))[0];
  const latestJeonse=selectedRentItems().filter(item=>item.type==='전세').sort((a,b)=>b.date.localeCompare(a.date))[0];
  const paired=latestSale?findComparableJeonse(latestSale,selected?.rentItems||[]):null;
  const displayJeonse=paired?.item||(!latestSale?latestJeonse:null);
  $('#recentJeonse').textContent=displayJeonse?won(displayJeonse.depositManwon):'—';
  $('#jeonseCaption').textContent=!state.rentLoaded?'전월세 탭을 선택하면 조회합니다.':displayJeonse?`${displayJeonse.date} · ${displayJeonse.area?.toFixed(2)||'면적 미상'}㎡`:'조건에 맞는 전세 거래 없음';
  const ratio=latestSale&&paired?paired.item.depositManwon/latestSale.amountManwon*100:null;
  $('#jeonseRate').textContent=Number.isFinite(ratio)?ratio.toFixed(1):'—';
  $('#jeonseRateCaption').textContent=ratio==null?'동일 단지·유사 면적 전세 기준 부족':`${paired.item.date} 전세 ÷ ${latestSale.date} 매매 · ±1㎡·1년 이내`;
  const shownCount=state.view==='sale'?visibleItems().length:visibleRentItems().length;
  $('#totalCount').textContent=formatNumber(shownCount);
  $('#filterSummary').textContent=`${state.legalDong==='all'?'전체 법정동':state.legalDong} · ${areaLabel} · ${formatNumber(shownCount)}건`;
  if(state.view==='sale'){
    $('#chartCountLabel').textContent='거래 건수';$('#chartPriceLabel').textContent='월 평균 매매가';$('#chartFootLabel').textContent='계약월 기준 · 신고된 매매 실거래가';
    renderChart(valid,'매매');
  }else{
    $('#chartCountLabel').textContent='전세 건수';$('#chartPriceLabel').textContent='월 평균 전세 보증금';$('#chartFootLabel').textContent='계약월 기준 · 신고된 전세 보증금';
    renderChart(currentTrades.filter(item=>item.type==='전세'&&Number.isFinite(item.depositManwon)).map(item=>({...item,amountManwon:item.depositManwon})),'전세');
  }
  renderTable();
}
function findComparableJeonse(sale,rents){
  const saleDate=new Date(sale.date),candidates=rents.filter(item=>item.type==='전세'&&!item.canceled&&complexKey(item)===complexKey(sale)&&Number.isFinite(item.area)&&Number.isFinite(sale.area)&&Math.abs(item.area-sale.area)<=1&&Math.abs(saleDate-new Date(item.date))<=365*24*60*60_000);
  candidates.sort((a,b)=>Math.abs(saleDate-new Date(a.date))-Math.abs(saleDate-new Date(b.date))||Math.abs(a.area-sale.area)-Math.abs(b.area-sale.area));
  return candidates.length?{item:candidates[0]}:null;
}
async function setTransactionView(view){
  state.view=view;state.page=1;
  $('#saleView').classList.toggle('active',view==='sale');$('#saleView').setAttribute('aria-selected',String(view==='sale'));
  $('#rentView').classList.toggle('active',view==='rent');$('#rentView').setAttribute('aria-selected',String(view==='rent'));
  $('#rentStatus').classList.toggle('hidden',view!=='rent');
  if(view==='rent'&&!state.rentLoaded){
    $('#tableHead').innerHTML='';$('#tableBody').innerHTML='';$('#tableCards').innerHTML='';
    $('#complexTypeLabel').textContent='전월세 건수';$('#tableCaption').textContent='전월세 신고 내역';
    $('#chartCountLabel').textContent='전세 건수';$('#chartPriceLabel').textContent='월 평균 전세 보증금';$('#chartFootLabel').textContent='계약월 기준 · 신고된 전세 보증금';
    $('#totalCount').textContent='—';$('#filterSummary').textContent=`${state.legalDong==='all'?'전체 법정동':state.legalDong} · 전월세 거래를 불러오고 있습니다`;
    $('#chart').className='chart-empty';$('#chart').textContent='전세 보증금 흐름을 불러오고 있습니다.';$('#chartCount').textContent='전세 조회 중';
    $('#tableEmpty').textContent='전월세 실거래를 불러오고 있습니다.';$('#tableEmpty').classList.remove('hidden');
    $('#pageLabel').textContent='조회 중';$('#pageNumber').textContent='—';$('#prevPage').disabled=true;$('#nextPage').disabled=true;
    $('#rentStatus').textContent='선택한 기간의 전월세 실거래를 확인하고 있습니다.';
    renderComplexes();await loadRents();return;
  }
  renderComplexes();renderDetail();renderTable();
}
async function loadRents(){
  if(state.rentPromise)return state.rentPromise;
  if(!state.lastQuery)return;
  const requestId=state.rentRequestId,query={...state.lastQuery};
  $('#rentStatus').textContent='선택한 기간의 전월세 실거래를 조회하고 있습니다.';$('#rentStatus').classList.remove('hidden');
  state.rentPromise=(async()=>{
    try{
      const response=await fetch(`/api/rents?${new URLSearchParams({...query,version:'2'})}`,{cache:'no-store',headers:{Accept:'application/json'}});
      const data=await parseApiJson(response,'전월세');
      if(requestId!==state.rentRequestId)return;
      if(!response.ok)throw new Error(data.error||'전월세 실거래를 조회하지 못했습니다.');
      state.rentItems=data.items||[];state.rentLoaded=true;
      $('#rentStatus').textContent=state.rentItems.length?`전월세 신고 ${formatNumber(state.rentItems.length)}건 · 전세가율은 유사 면적·최근 거래 기준으로 계산합니다.`:'이 지역·기간에 확인된 전월세 신고가 없습니다.';
      const selectedArea=state.area;buildComplexes();state.area=selectedArea;$('#areaSelect').value=selectedArea;renderDetail();
    }catch(error){if(requestId===state.rentRequestId)$('#rentStatus').textContent=error.message||'전월세 실거래를 불러오지 못했습니다.';}
    finally{if(requestId===state.rentRequestId){state.rentPromise=null;renderComplexes();renderDetail();renderTable();}}
  })();
  return state.rentPromise;
}
function renderChart(items,tradeLabel='매매') {
  const host=$('#chart');
  if(!items.length||!state.months?.length){host.className='chart-empty';host.textContent=`선택한 조건의 ${tradeLabel} 내역이 없습니다.`;$('#chartCount').textContent=`${tradeLabel} 거래 없음`;return;}
  host.className='';
  const now=new Date(),currentYm=`${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}`;
  const data=state.months.map(ym=>{const rows=items.filter(t=>`${t.year}${t.month}`===ym);return {ym,count:rows.length,avg:rows.length?rows.reduce((s,t)=>s+(t.amountManwon||0),0)/rows.length:null,partial:ym===currentYm};});
  // 좌측 축: 거래 건수, 우측 축: 월 평균 금액. 글자는 viewBox 기준 11~12로 두어 실제 화면에서도 읽히게 합니다.
  // viewBox를 실제 너비에 맞춰 글자가 축소되지 않도록 합니다.
  const w=Math.max(300,Math.round(host.clientWidth||720)),h=220,left=36,right=62,top=30,bottom=30,innerW=w-left-right,innerH=h-top-bottom;
  const maxCount=Math.max(1,...data.map(d=>d.count));
  const priceVals=data.map(d=>d.avg).filter(v=>v!==null),rawMin=priceVals.length?Math.min(...priceVals):0,rawMax=priceVals.length?Math.max(...priceVals):1;
  const pad=Math.max((rawMax-rawMin)*.15,rawMax*.02,100),minPrice=Math.max(0,rawMin-pad),maxPrice=rawMax+pad,priceRange=Math.max(1,maxPrice-minPrice);
  const x=i=>left+(data.length===1?innerW/2:i*innerW/(data.length-1));
  const yCount=v=>top+innerH-(v/maxCount)*innerH;
  const yPrice=v=>top+innerH-((v-minPrice)/priceRange)*innerH;
  const barW=Math.max(4,Math.min(22,innerW/data.length*.5));
  const grid=[0,.5,1].map(f=>{const yy=top+innerH*f;return `<line x1="${left}" x2="${w-right}" y1="${yy}" y2="${yy}" stroke="#edf0ed"/><text x="${left-8}" y="${yy+4}" text-anchor="end" font-size="11" fill="#7d8985">${Math.round(maxCount*(1-f))}</text><text x="${w-right+8}" y="${yy+4}" text-anchor="start" font-size="11" fill="#c0623a">${escapeHtml(won(Math.round(maxPrice-priceRange*f)))}</text>`}).join('');
  const axisTitles=`<text x="${left-8}" y="${top-14}" text-anchor="end" font-size="11" fill="#7d8985">(건)</text><text x="${w-8}" y="${top-14}" text-anchor="end" font-size="11" fill="#c0623a">(평균가)</text>`;
  const bars=data.map((d,i)=>{const xx=x(i)-barW/2,yy=yCount(d.count);return `<rect x="${xx}" y="${yy}" width="${barW}" height="${top+innerH-yy}" rx="2" fill="#a6cbc1" opacity="${d.count?(d.partial?0.45:0.9):0.18}"${d.partial?' stroke="#7fb3a5" stroke-dasharray="3 2"':''}><title>${monthLabel(d.ym)} · ${d.count}건${d.partial?' (집계 중)':''}</title></rect>`}).join('');
  const points=data.map((d,i)=>d.avg===null?null:[x(i),yPrice(d.avg),d]).filter(Boolean);
  const solid=points.filter(p=>!p[2].partial),lastSolid=solid.at(-1),partialPoint=points.find(p=>p[2].partial);
  const line=solid.length>1?`<polyline points="${solid.map(p=>`${p[0]},${p[1]}`).join(' ')}" fill="none" stroke="#e07a4f" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`:'';
  const partialLine=lastSolid&&partialPoint?`<line x1="${lastSolid[0]}" y1="${lastSolid[1]}" x2="${partialPoint[0]}" y2="${partialPoint[1]}" stroke="#e07a4f" stroke-width="2" stroke-dasharray="4 4" opacity=".7"/>`:'';
  const circles=points.map(([xx,yy,d])=>`<circle cx="${xx}" cy="${yy}" r="4" fill="${d.partial?'#fff':'#fff'}" stroke="#e07a4f" stroke-width="2"${d.partial?' stroke-dasharray="2 2"':''}><title>${monthLabel(d.ym)} · 평균 ${won(Math.round(d.avg))} · ${d.count}건${d.partial?' (집계 중)':''}</title></circle>`).join('');
  const labels=data.map((d,i)=>{if(data.length>12&&i%Math.ceil(data.length/8)!==0&&i!==data.length-1)return '';return `<text x="${x(i)}" y="${h-9}" text-anchor="middle" font-size="11" fill="${d.partial?'#a0aaa6':'#6f7b77'}">${monthLabel(d.ym)}${d.partial?'*':''}</text>`}).join('');
  const noLine=points.length===0?`<text x="${w/2}" y="${top+innerH/2}" text-anchor="middle" font-size="12" fill="#a0aaa6">이 기간 거래 없음</text>`:'';
  host.innerHTML=`<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="월별 거래 건수(왼쪽 축)와 평균 거래금액(오른쪽 축)">${grid}${axisTitles}${bars}${line}${partialLine}${circles}${labels}${noLine}</svg>`;
  const hasPartial=data.some(d=>d.partial&&d.count);
  $('#chartCount').textContent=`${tradeLabel} ${validItemsCount(items)}건 · 월별 평균 금액${hasPartial?' · * 이번 달은 신고 기한(30일) 전이라 집계 중':''}`;
}
function validItemsCount(items){return items.length;}
let chartResizeTimer=null,chartWidth=0;
window.addEventListener('resize',()=>{clearTimeout(chartResizeTimer);chartResizeTimer=setTimeout(()=>{const width=$('#chart')?.clientWidth||0;if(width&&Math.abs(width-chartWidth)>40&&!$('#results').classList.contains('hidden')){chartWidth=width;renderDetail();}},200);});
function pricePerPyeong(transaction){
  return Number.isFinite(transaction.amountManwon)&&Number.isFinite(transaction.area)&&transaction.area>0
    ? transaction.amountManwon*3.305785/transaction.area : null;
}
function signedAmount(value){return `${value>0?'+':value<0?'−':''}${won(Math.abs(value))}`;}
function handleBuyerCostClick(event){const button=event.target.closest('[data-cost-price]');if(button)openBuyerCost(Number(button.dataset.costPrice),button.dataset.costName||'');}
function openBuyerCost(price,name){$('#costPrice').value=Math.max(0,Number(price)||0);$('#buyerCostComplex').textContent=name?`${name} 거래금액을 기준으로 계산합니다.`:'실거래가를 기준으로 예상 비용을 계산합니다.';calculateBuyerCosts();$('#buyerCostDialog').showModal();}
// 매수 비용 추정(원 단위). 계산기와 '내 예산 맞춤 단지 찾기' 역산이 같은 식을 씁니다.
function acquisitionTaxRate(price){return price<=600_000_000?.01:price<=900_000_000?((price*2/300_000_000-3)/100):.03;}
function estimateBuyerCost(price,{ltv=0,brokerRate=.004,loanCap=Infinity}={}){
  const acquisitionRate=acquisitionTaxRate(price),tax=price*acquisitionRate,broker=price*brokerRate,loan=Math.min(price*ltv,loanCap);
  return {acquisitionRate,tax,broker,loan,cash:Math.max(0,price-loan+tax+broker)};
}
// 보유 현금으로 살 수 있는 최대 매매가(원)를 이분 탐색으로 역산합니다(필요 현금은 매매가에 대해 단조 증가).
function maxAffordablePrice(cash,options){let low=0,high=Math.max(cash*20,1e8);for(let i=0;i<60;i++){const mid=(low+high)/2;if(estimateBuyerCost(mid,options).cash<=cash)low=mid;else high=mid;}return low;}
function calculateBuyerCosts(){
  const priceManwon=Number($('#costPrice').value)||0,price=priceManwon*10000,ltv=Number($('#costLtv').value)||0,rate=Number($('#costRate').value)||0,years=Number($('#costTerm').value)||30,brokerRate=(Number($('#costBrokerRate').value)||0)/100;
  const {acquisitionRate,tax,broker,loan}=estimateBuyerCost(price,{ltv,brokerRate});
  const monthlyRate=rate/100/12,payments=years*12;
  const monthly=loan===0?0:monthlyRate===0?loan/payments:loan*monthlyRate*Math.pow(1+monthlyRate,payments)/(Math.pow(1+monthlyRate,payments)-1);
  const formatWon=value=>won(Math.round(value/10000));
  $('#costTax').textContent=`${formatWon(tax)} · ${(acquisitionRate*100).toFixed(2)}%`;$('#costBroker').textContent=`${formatWon(broker)} · ${brokerRate*100}%`;
  $('#costLoan').textContent=formatWon(loan);$('#costMonthly').textContent=`${formatWon(monthly)} / 월`;$('#costCash').textContent=formatWon(Math.max(0,price-loan+tax+broker));
}
function renderTradeCard(t){
  const name=escapeHtml(t.apartment||'(단지명 미제공)');
  const location=escapeHtml([t.dong,t.jibun&&`${t.jibun}번지`].filter(Boolean).join(' · ')||'위치 정보 미제공');
  const area=t.area?`${t.area.toFixed(2)}㎡`:'면적 미상';
  const floor=escapeHtml(t.floor?(/^-?\d+$/.test(String(t.floor).trim())?`${String(t.floor).trim()}층`:t.floor):'층 미상');
  const pyeong=state.view==='sale'?pricePerPyeong(t):null;
  // 단지를 이미 골랐다면 카드마다 같은 단지명을 반복하지 않고 계약일·면적·층을 제목으로 씁니다.
  const complexChosen=Boolean(state.complexes.find(c=>c.key===state.selectedKey));
  const heading=complexChosen?`<strong>${escapeHtml(t.date)}</strong><small>${area} · ${floor}</small>`:`<strong>${name}</strong><small>${location}</small>`;
  const meta=(rest)=>complexChosen?rest:`<span>${escapeHtml(t.date)}</span><span>${area}</span><span>${floor}</span>${rest}`;
  if(state.view==='sale'){
    const badges=`${t.periodHigh?'<span class="record-badge high">신고가</span>':''}${t.periodLow?'<span class="record-badge low">신저가</span>':''}`;
    const change=t.changeManwon==null?'':`<span class="trade-change ${t.changeManwon>0?'up':t.changeManwon<0?'down':'flat'}">직전 거래 대비 ${signedAmount(t.changeManwon)}${t.changePercent==null?'':` (${t.changePercent>0?'+':''}${t.changePercent.toFixed(1)}%)`}</span>`;
    const matched=findComparableJeonse(t,state.rentItems),ratio=matched&&t.amountManwon?matched.item.depositManwon/t.amountManwon*100:null;
    return `<article class="trade-card"><div class="trade-card-top"><div class="trade-card-name">${heading}</div><div class="trade-card-price"><button class="buyer-cost-trigger" type="button" data-cost-price="${Number(t.amountManwon)||0}" data-cost-name="${name}" aria-label="${escapeHtml(won(t.amountManwon))} 기준 매수 비용 계산">${escapeHtml(won(t.amountManwon))}<small class="buyer-cost-hint">비용 계산 ›</small></button>${t.canceled?'<span class="cancel-badge">해제</span>':''}</div></div><div class="trade-card-badges">${badges}${change}</div><div class="trade-card-meta">${meta(`<span>${pyeong===null?'평당가 미상':`${formatNumber(Math.round(pyeong))}만원/평`}</span>${Number.isFinite(ratio)?`<span>전세가율 ${ratio.toFixed(1)}%</span>`:''}`)}</div></article>`;
  }
  const rent=Number(t.monthlyManwon)>0?`월 ${formatNumber(t.monthlyManwon)}만원`:'전세';
  return `<article class="trade-card"><div class="trade-card-top"><div class="trade-card-name">${heading}</div><div class="trade-card-price">${escapeHtml(won(t.depositManwon))}${t.canceled?'<span class="cancel-badge">해제</span>':''}</div></div><div class="trade-card-badges"><span class="trade-kind">${rent}</span>${t.contractType?`<span class="trade-kind">${escapeHtml(t.contractType)}</span>`:''}</div><div class="trade-card-meta">${meta('')}<span>${escapeHtml(t.contractPeriod||'기간 미상')}</span><span>갱신 ${escapeHtml(t.renewalRight||'정보 없음')}</span></div></article>`;
}
function renderTable() {
  const selected=state.complexes.find(c=>c.key===state.selectedKey);
  const mode=$('#sort').value;
  const areaLabel=AREA_GROUPS.find(group=>group.id===state.area)?.label||'전체 면적';
  let rows=state.view==='sale'?(selected?selected.items:visibleItems()):(selected?selected.rentItems:visibleRentItems());
  // '새 거래' 필터는 매매 거래 ID 기준이므로 매매 보기에서만 적용합니다(전월세에 적용하면 모두 걸러짐).
  if(state.view==='sale'){if(state.newTradeIds)rows=rows.filter(item=>state.newTradeIds.has(item.id));else if(state.newTradeCutoff)rows=rows.filter(item=>item.date>state.newTradeCutoff);}
  rows=rows.filter(t=>($('#showCanceled').checked||!t.canceled)&&matchesArea(t.area));
  rows.sort((a,b)=>mode==='date-asc'?a.date.localeCompare(b.date):mode==='price-desc'?(state.view==='sale'?(b.amountManwon||0)-(a.amountManwon||0):(b.depositManwon||0)-(a.depositManwon||0)):mode==='price-asc'?(state.view==='sale'?(a.amountManwon||0)-(b.amountManwon||0):(a.depositManwon||0)-(b.depositManwon||0)):b.date.localeCompare(a.date));
  const total=rows.length,pages=Math.max(1,Math.ceil(total/state.pageSize));state.page=Math.min(Math.max(state.page,1),pages);
  const start=(state.page-1)*state.pageSize, pageRows=rows.slice(start,start+state.pageSize);
  if(state.view==='sale'){
    const showJeonse=state.rentLoaded&&state.rentItems.length>0;
    $('#tableHead').innerHTML=`<tr><th>계약일</th><th>단지 · 위치</th><th>매매금액 · 변동</th><th>평당가 <button type="button" class="term-help" data-tip="거래금액 ÷ 전용면적(평)입니다." aria-label="평당가 설명">?</button></th>${showJeonse?'<th>전세가율 <button type="button" class="term-help" data-tip="같은 단지·비슷한 면적의 1년 이내 전세 보증금 ÷ 매매가" aria-label="전세가율 설명">?</button></th>':''}<th>전용면적</th><th>층</th><th>준공</th><th>거래유형</th></tr>`;
    $('#tableBody').innerHTML=pageRows.map(t=>{
      const badges=`${t.periodHigh?'<span class="record-badge high">조회기간 신고가</span>':''}${t.periodLow?'<span class="record-badge low">조회기간 신저가</span>':''}`;
      const change=t.changeManwon==null?'':`<small class="trade-change ${t.changeManwon>0?'up':t.changeManwon<0?'down':'flat'}">직전 거래 대비 ${signedAmount(t.changeManwon)}${t.changePercent==null?'':` (${t.changePercent>0?'+':''}${t.changePercent.toFixed(1)}%)`}</small>`;
      const price=pricePerPyeong(t),matched=findComparableJeonse(t,state.rentItems),ratio=matched&&t.amountManwon?matched.item.depositManwon/t.amountManwon*100:null;
      const rentCell=Number.isFinite(ratio)?`${ratio.toFixed(1)}%<small>전세 ${formatNumber(matched.item.depositManwon)}만원</small>`:'—';
      return `<tr><td>${escapeHtml(t.date)}${t.canceled?'<span class="cancel-badge">해제</span>':''}</td><td class="apt-cell"><strong>${escapeHtml(t.apartment||'(단지명 미제공)')}</strong><small>${escapeHtml([t.dong,t.jibun&&`${t.jibun}번지`].filter(Boolean).join(' · ')||'위치 정보 미제공')}</small></td><td class="amount"><div class="amount-main"><button class="buyer-cost-trigger" type="button" data-cost-price="${Number(t.amountManwon)||0}" data-cost-name="${escapeHtml(t.apartment||'아파트')}" aria-label="${escapeHtml(won(t.amountManwon))} 기준 매수 비용 계산">${escapeHtml(won(t.amountManwon))}<small class="buyer-cost-hint">비용 계산 ›</small></button>${badges}</div>${change}</td><td class="per-pyeong">${price===null?'—':`${formatNumber(Math.round(price))}<small>만원/평</small>`}</td>${showJeonse?`<td class="jeonse-cell">${rentCell}</td>`:''}<td>${t.area?`${t.area.toFixed(2)}㎡`:'—'}</td><td>${escapeHtml(t.floor||'—')}${t.dongNumber?`<small> · ${escapeHtml(t.dongNumber)}동</small>`:''}</td><td>${escapeHtml(t.buildYear||'—')}</td><td>${escapeHtml(t.type||'—')}${t.canceled&&t.cancelDate?`<small> · 해제 ${escapeHtml(t.cancelDate)}</small>`:''}</td></tr>`;
    }).join('');
  }else{
    $('#tableHead').innerHTML='<tr><th>계약일</th><th>단지 · 위치</th><th>보증금</th><th>월세</th><th>전용면적</th><th>층</th><th>계약기간</th><th>계약 구분</th><th>갱신요구권</th></tr>';
    $('#tableBody').innerHTML=pageRows.map(t=>`<tr><td>${escapeHtml(t.date)}${t.canceled?'<span class="cancel-badge">해제</span>':''}</td><td class="apt-cell"><strong>${escapeHtml(t.apartment||'(단지명 미제공)')}</strong><small>${escapeHtml([t.dong,t.jibun&&`${t.jibun}번지`].filter(Boolean).join(' · ')||'위치 정보 미제공')}</small></td><td class="amount">${escapeHtml(won(t.depositManwon))}</td><td>${t.monthlyManwon?`${formatNumber(t.monthlyManwon)}만원/월`:'전세'}</td><td>${t.area?`${t.area.toFixed(2)}㎡`:'—'}</td><td>${escapeHtml(t.floor||'—')}</td><td>${escapeHtml(t.contractPeriod||'—')}</td><td>${escapeHtml(t.contractType||'—')}</td><td>${escapeHtml(t.renewalRight||'—')}</td></tr>`).join('');
  }
  $('#tableCards').innerHTML=pageRows.map(renderTradeCard).join('');
  $('#tableCaption').textContent=`${selected?`${selected.name} · `:''}${areaLabel} · ${state.view==='sale'&&state.newTradeCutoff?'최근 방문 이후 새 거래 · ':''}${state.view==='sale'?'매매 신고 내역':'전월세 신고 내역'}`;
  $('#tableEmpty').textContent=state.view==='rent'&&state.rentPromise?'전월세 실거래를 불러오는 중입니다.':state.view==='rent'&&!state.rentLoaded?'전월세 조회에 실패했습니다. 위 안내를 확인해 주세요.':state.view==='rent'?'선택한 조건의 전월세 내역이 없습니다.':'표시할 거래 내역이 없습니다.';
  $('#tableEmpty').classList.toggle('hidden',pageRows.length>0);
  $('#pageLabel').textContent=total?`${formatNumber(start+1)}–${formatNumber(Math.min(start+state.pageSize,total))} / ${formatNumber(total)}건`:'0건';
  $('#pageNumber').textContent=`${state.page} / ${pages}`;$('#prevPage').disabled=state.page<=1;$('#nextPage').disabled=state.page>=pages;
}
init();

// ───────── 단지 상세: 기본정보·주변 역/초등학교·전고점 대비 ─────────
const complexExtras=new Map();
const extrasKey=complex=>[state.region?.code||'',complex.name,complex.dong,complex.jibun].join('|');
function ensureComplexExtras(complex){
  const key=extrasKey(complex);if(complexExtras.has(key)||!state.region?.code)return complexExtras.get(key);
  const entry={info:null,infoState:'loading',peak:null,peakState:'loading'};complexExtras.set(key,entry);
  const params=new URLSearchParams({code:state.region.code,name:complex.name,dong:complex.dong||'',jibun:complex.jibun||'',buildYear:complex.items.find(item=>item.buildYear)?.buildYear||''});
  fetch(`/api/map-complex?${params}`,{headers:{Accept:'application/json'}}).then(response=>parseApiJson(response,'단지 기본정보')).then(data=>{entry.info=data;entry.infoState='done';}).catch(()=>{entry.infoState='failed';}).finally(()=>rerenderExtras(key));
  fetch(`/api/complex-peak?${params}`,{headers:{Accept:'application/json'}}).then(async response=>{const data=await parseApiJson(response,'전고점');if(!response.ok)throw new Error(data.error);return data;}).then(data=>{entry.peak=data;entry.peakState='done';}).catch(()=>{entry.peakState='failed';}).finally(()=>rerenderExtras(key));
  return entry;
}
function rerenderExtras(key){const selected=state.complexes.find(c=>c.key===state.selectedKey);if(selected&&extrasKey(selected)===key)renderComplexExtras(selected);}
// 과거 요약 [최고가, 날짜, 이후 최저가, 날짜]와 현재 불러온 거래를 합쳐 전고점 대비 등락을 계산합니다(서버 combinePeak와 같은 규칙).
function peakComparison(complex,peakData){
  const rows=complex.items.filter(item=>!item.canceled&&Number.isFinite(item.amountManwon)&&Number.isFinite(item.area)&&matchesArea(item.area)).sort((a,b)=>a.date.localeCompare(b.date));
  const latest=rows.at(-1);if(!latest)return null;
  const area=String(Math.round(latest.area)),same=rows.filter(item=>String(Math.round(item.area))===area),summary=peakData?.areas?.[area];
  let peak=summary?{amount:summary[0],date:summary[1]}:null;
  for(const row of same.slice(0,-1))if(!peak||row.amountManwon>=peak.amount)peak={amount:row.amountManwon,date:row.date};
  if(!peak)return null;
  return {latest,area,peak,change:latest.amountManwon/peak.amount-1,newHigh:latest.amountManwon>=peak.amount,since:peakData?.since?`${peakData.since.slice(0,4)}년`:'조회 기간'};
}
function peakBadgeHtml(result){
  if(!result)return '';
  const ym=result.peak.date.slice(0,7).replace('-','.');
  if(result.newHigh)return `<span class="peak-chip is-high">전고점 경신</span><span>최근 ${escapeHtml(won(result.latest.amountManwon))} · ${escapeHtml(result.since)} 이후 최고가 · 전용 ${escapeHtml(result.area)}㎡</span>`;
  const pct=(result.change*100).toFixed(1);
  return `<span class="peak-chip ${result.change<0?'is-drop':''}">전고점 대비 ${result.change<0?'':'+'}${pct}%</span><span>최고가 ${escapeHtml(won(result.peak.amount))} · ${escapeHtml(ym)} → 최근 ${escapeHtml(won(result.latest.amountManwon))} · 전용 ${escapeHtml(result.area)}㎡</span>`;
}
function renderComplexExtras(selected){
  const box=$('#complexInfo'),badge=$('#peakBadge');if(!box)return;
  if(!selected){box.classList.add('hidden');box.innerHTML='';badge?.classList.add('hidden');return;}
  const entry=ensureComplexExtras(selected)||{infoState:'loading',peakState:'loading'},info=entry.info||{};
  const facts=[info.buildYear&&`준공 ${info.buildYear}년`,info.households&&`${formatNumber(info.households)}세대`,Number(info.parkingPerHousehold)>0&&`주차 ${Number(info.parkingPerHousehold).toFixed(2)}대/세대`,info.heating].filter(Boolean);
  const factsHtml=facts.length?facts.map(fact=>`<span>${escapeHtml(fact)}</span>`).join(''):`<span class="muted">${entry.infoState==='loading'?'기본정보를 확인하고 있어요':'공동주택 기본정보가 없는 단지예요'}</span>`;
  const near=info.nearby,nearParts=[near?.station&&`<span><b>역</b>${escapeHtml(near.station.name)} 도보 약 ${near.station.walkMin}분</span>`,near?.school&&`<span><b>초등학교</b>${escapeHtml(near.school.name)} 도보 약 ${near.school.walkMin}분</span>`].filter(Boolean);
  const peak=state.view==='sale'&&entry.peakState!=='failed'?peakComparison(selected,entry.peak):null;
  const peakHtml=entry.peakState==='loading'?'<span class="muted">전고점을 계산하고 있어요</span>':peakBadgeHtml(peak);
  box.classList.remove('hidden');
  box.innerHTML=`<div class="complex-info-facts">${factsHtml}<button type="button" class="complex-share is-kakao" data-share-kakao>카카오톡 공유</button><button type="button" class="complex-share" data-share-complex>링크 복사</button></div>${nearParts.length?`<div class="complex-info-near">${nearParts.join('')}<small>직선거리 기준 추정</small></div>`:''}${peakHtml?`<div class="complex-info-peak">${peakHtml}</div>`:''}`;
  if(badge){const html=entry.peakState==='done'&&state.view==='sale'?peakBadgeHtml(peak):'';badge.innerHTML=html;badge.classList.toggle('hidden',!html);}
}
function handleComplexInfoClick(event){
  const button=event.target.closest('[data-share-complex]');if(!button)return;
  const url=location.href,done=()=>{button.textContent='복사됨';setTimeout(()=>{button.textContent='링크 복사';},1600);};
  if(navigator.share&&matchMedia('(pointer:coarse)').matches){navigator.share({title:document.title,url}).catch(()=>{});return;}
  navigator.clipboard?.writeText(url).then(done).catch(()=>prompt('이 주소를 복사해 주세요.',url));
}

// ───────── 내 예산 맞춤 단지 찾기 ─────────
let budgetRequest=0;
function initBudgetFinder(){
  const sido=$('#budgetSido'),sigungu=$('#budgetSigungu');if(!sido||!state.regions.length)return;
  sido.insertAdjacentHTML('beforeend',[...new Set(state.regions.map(r=>r.sido))].map(c=>`<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join(''));
  const fill=()=>{const list=state.regions.filter(r=>r.sido===sido.value);sigungu.innerHTML='<option value="">선택</option>'+list.map(r=>`<option value="${r.code}">${escapeHtml(r.sigungu)}</option>`).join('');sigungu.disabled=!list.length;};
  sido.addEventListener('change',fill);
  // 이미 조회 중인 지역이 있으면 기본값으로 채웁니다.
  const syncFromSearch=()=>{if(sido.value||!state.region?.code)return;sido.value=state.region.sido;fill();sigungu.value=state.region.code;};
  $('#budgetForm').addEventListener('focusin',syncFromSearch,{once:true});
  $('#budgetForm').addEventListener('submit',runBudgetFinder);
  $('#budgetList').addEventListener('click',event=>{const button=event.target.closest('[data-budget-index]');if(!button)return;const item=state.budgetResults?.[Number(button.dataset.budgetIndex)];if(item&&window.highlightHomuchMapComplex)window.highlightHomuchMapComplex(item,{user:true});});
}
async function runBudgetFinder(event){
  event.preventDefault();
  const cashManwon=Number($('#budgetCash').value)||0,code=$('#budgetSigungu').value,areaId=$('#budgetArea').value,ltv=Number($('#budgetLtv').value)||0,capManwon=Number($('#budgetLoanCap').value);
  const region=state.regions.find(r=>r.code===code),summary=$('#budgetSummary'),list=$('#budgetList');
  if(!cashManwon||!region){summary.textContent='보유 현금과 지역을 입력해 주세요.';summary.classList.remove('hidden');return;}
  const options={ltv,brokerRate:.004,loanCap:Number.isFinite(capManwon)&&capManwon>0?capManwon*10000:Infinity};
  const maxPrice=Math.floor(maxAffordablePrice(cashManwon*10000,options)/10000),cost=estimateBuyerCost(maxPrice*10000,options);
  summary.innerHTML=`최대 <strong>${escapeHtml(won(maxPrice))}</strong>까지 검토 가능 <small>(대출 ${escapeHtml(won(Math.round(cost.loan/10000)))} · 취득세 ${escapeHtml(won(Math.round(cost.tax/10000)))} · 중개보수 ${escapeHtml(won(Math.round(cost.broker/10000)))} 추정)</small>`;
  summary.classList.remove('hidden');list.innerHTML='<li class="curation-placeholder">최근 6개월 실거래를 확인하고 있어요.</li>';
  const request=++budgetRequest,to=new Date(),from=new Date(to.getFullYear(),to.getMonth()-5,1),ym=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
  try{
    const response=await fetch(`/api/transactions?${new URLSearchParams({code,from:ym(from),to:ym(to)})}`,{headers:{Accept:'application/json'}}),data=await parseApiJson(response,'실거래');
    if(request!==budgetRequest)return;if(!response.ok)throw new Error(data.error);
    const range=areaId==='59'?[55,65]:areaId==='84'?[80,90]:[0,Infinity],latest=new Map();
    for(const item of data.items||[]){if(item.canceled||!Number.isFinite(item.amountManwon)||!(item.area>=range[0]&&item.area<range[1]))continue;const key=complexKey(item);const prev=latest.get(key);if(!prev||item.date>prev.date)latest.set(key,item);}
    const rows=[...latest.values()].filter(item=>item.amountManwon<=maxPrice).sort((a,b)=>b.amountManwon-a.amountManwon||b.date.localeCompare(a.date)).slice(0,10);
    state.budgetResults=rows.map(item=>({code,sido:region.sido,sigungu:region.sigungu,name:item.apartment,dong:item.dong,jibun:item.jibun,area:item.area,amountManwon:item.amountManwon,date:item.date}));
    list.innerHTML=rows.length?state.budgetResults.map((item,index)=>{const need=estimateBuyerCost(item.amountManwon*10000,options).cash/10000;return `<li><button type="button" data-budget-index="${index}"><span class="curation-rank">${index+1}</span><span class="curation-main"><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.dong||'')} · 전용 ${Math.round(item.area)}㎡ · ${escapeHtml(item.date.slice(5).replace('-','.'))}</small></span><span class="curation-value">${escapeHtml(won(item.amountManwon))}<small>필요 현금 약 ${escapeHtml(won(Math.round(need)))}</small></span></button></li>`;}).join(''):`<li class="curation-placeholder">${escapeHtml(region.sigungu)}에서 이 예산에 맞는 최근 6개월 거래가 없어요. 평형이나 지역을 바꿔 보세요.</li>`;
    if(window.setHomuchMapBudget)window.setHomuchMapBudget({maxPrice,area:areaId,region});
  }catch(error){if(request===budgetRequest)list.innerHTML='<li class="curation-placeholder">실거래를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.</li>';}
}
