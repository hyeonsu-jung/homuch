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
const state = { regions: [], items: [], rentItems: [], rentLoaded:false, rentPromise:null, complexes: [], selectedKey: '', area: 'all', legalDong:'all', view:'sale', page: 1, pageSize: 10, lastQuery: null, householdInfo: null, complexListExpanded:false, mobileComplexCollapsed:false };
const formatNumber = (n) => new Intl.NumberFormat('ko-KR').format(n);
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const complexKey = (t) => [t.apartment, t.dong, t.jibun].join('|');
const monthLabel = (ym) => `${ym.slice(2,4)}.${ym.slice(4)}`;
const won = (manwon) => manwon == null ? '—' : `${formatNumber(manwon)}만원`;

async function init() {
  setDefaultMonths(6);
  try {
    const response = await fetch('/regions.json');
    state.regions = await response.json();
    const cities = [...new Set(state.regions.map(r => r.sido))];
    $('#sido').insertAdjacentHTML('beforeend', cities.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join(''));
  } catch { showNotice('지역 코드 목록을 불러오지 못했습니다. 페이지를 새로고침해 주세요.'); }
  $('#sido').addEventListener('change', updateDistricts);
  $('#searchForm').addEventListener('submit', search);
  document.querySelectorAll('[data-months]').forEach(button => button.addEventListener('click', () => setDefaultMonths(Number(button.dataset.months))));
  $('#complexQuery').addEventListener('input', () => { state.mobileComplexCollapsed=false; state.complexListExpanded=false; renderComplexes(); });
  $('#complexMore').addEventListener('click', () => { state.complexListExpanded=!state.complexListExpanded; renderComplexes(); });
  $('#complexSelectionSummary').addEventListener('click', () => { state.mobileComplexCollapsed=false; state.complexListExpanded=false; renderComplexes(); $('#complexQuery').focus({preventScroll:true}); });
  $('#areaSelect').addEventListener('change', () => { state.area = $('#areaSelect').value; state.page=1; renderDetail(); });
  $('#legalDongFilter').addEventListener('change', () => applyDongFilter($('#legalDongFilter').value));
  $('#saleView').addEventListener('click', () => setTransactionView('sale'));
  $('#rentView').addEventListener('click', () => setTransactionView('rent'));
  $('#showCanceled').addEventListener('change', () => { state.page=1; renderTable(); });
  $('#sort').addEventListener('change', () => { state.page=1; renderTable(); });
  $('#prevPage').addEventListener('click', () => { state.page--; renderTable(); });
  $('#nextPage').addEventListener('click', () => { state.page++; renderTable(); });
  $('#refresh').addEventListener('click', () => state.lastQuery && search(null, true));
  $('#mobileSearch').addEventListener('click', () => { $('#searchPanel').scrollIntoView({behavior:'smooth'}); $('#sido').focus({preventScroll:true}); });
}
function setDefaultMonths(count) {
  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth(), 1);
  const start = new Date(end.getFullYear(), end.getMonth() - (count - 1), 1);
  $('#to').value = `${end.getFullYear()}-${String(end.getMonth()+1).padStart(2,'0')}`;
  $('#from').value = `${start.getFullYear()}-${String(start.getMonth()+1).padStart(2,'0')}`;
}
function monthRange(from,to){
  const [startYear,startMonth]=from.split('-').map(Number),[endYear,endMonth]=to.split('-').map(Number),months=[];
  for(let year=startYear,month=startMonth;year<endYear||(year===endYear&&month<=endMonth);){months.push(`${year}-${String(month).padStart(2,'0')}`);if(++month===13){month=1;year++;}}
  return months;
}
function splitMonthRange(months,size=3){
  const groups=[];
  for(let end=months.length;end>0;end-=size)groups.push(months.slice(Math.max(0,end-size),end));
  return groups;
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
async function search(event, refresh=false) {
  if(event) event.preventDefault();
  const code=$('#sigungu').value, from=$('#from').value, to=$('#to').value;
  if(!code){showNotice('시·군·구를 선택해 주세요.');return;}
  if(!from||!to||from>to){showNotice('조회 시작월과 종료월을 확인해 주세요.');return;}
  const diff=(Number(to.slice(0,4))-Number(from.slice(0,4)))*12 + Number(to.slice(5))-Number(from.slice(5))+1;
  if(diff>24){showNotice('한 번에 조회할 수 있는 기간은 최대 24개월입니다.');return;}
  const requestedMonths=monthRange(from,to),chunks=splitMonthRange(requestedMonths);
  state.lastQuery={code,from,to}; clearNotice(); $('#results').classList.add('hidden'); $('#welcome').classList.add('hidden'); $('#loading').classList.remove('hidden','loading-inline');
  state.items=[];state.rentItems=[];state.rentLoaded=false;state.rentPromise=null;state.view='sale';state.legalDong='all';state.householdInfo=null;state.selectedKey='';state.area='all';state.page=1;
  $('#complexQuery').value='';$('#legalDongFilter').value='all';$('#showCanceled').checked=false;$('#sort').value='date-desc';
  $('#loadingTitle').textContent=`전체 ${requestedMonths.length}개월 거래 조회 중`;
  $('#loadingDetail').textContent=`조회 범위 ${from}~${to} · 최신 월부터 순서대로 확인합니다 (0/${requestedMonths.length}개월 완료)`;
  let displayed=false,loadedMonths=0;
  const mergedItems=[],seen=new Set();
  try {
    state.complexListExpanded=false;state.mobileComplexCollapsed=false;
    for(const chunk of chunks){
      const chunkFrom=chunk[0],chunkTo=chunk.at(-1),chunkLabel=`${chunkFrom}~${chunkTo}`;
      $('#loadingTitle').textContent=`전체 ${requestedMonths.length}개월 거래 조회 중`;
      $('#loadingDetail').textContent=`현재 ${chunkLabel} 조회 중 · 전체 ${loadedMonths}/${requestedMonths.length}개월 완료`;
      const response=await fetch(`/api/transactions?${new URLSearchParams({code,from:chunkFrom,to:chunkTo})}`);
      const data=await response.json();
      if(!response.ok)throw new Error(data.error||`${chunkLabel} 거래 자료를 조회하지 못했습니다.`);
      for(const item of data.items||[]){if(!seen.has(item.id)){seen.add(item.id);mergedItems.push(item);}}
      loadedMonths+=chunk.length;
      state.items=mergedItems;state.region=data.region;state.months=requestedMonths.map(value=>value.replace('-',''));state.observedAt=data.observedAt;
      state.householdInfo=data.householdInfo||state.householdInfo;
      $('#loadingDetail').textContent=`조회 범위 ${from}~${to} · ${loadedMonths}/${requestedMonths.length}개월 완료 · 거래 ${formatNumber(mergedItems.length)}건 표시`;
      buildComplexes();renderResults();displayed=true;$('#loading').classList.add('loading-inline');
    }
    if(!mergedItems.length)showNotice('선택한 지역과 기간에는 확인된 거래가 없습니다. 다른 기간을 선택해 보세요.',true);
  } catch(error) {
    if(displayed)showNotice(`일부 기간의 조회를 마치지 못했습니다. ${error.message||'잠시 후 다시 시도해 주세요.'}`);
    else {$('#welcome').classList.remove('hidden');showNotice(error.message||'데이터 조회 중 오류가 발생했습니다.');}
  }
  finally { $('#loading').classList.add('hidden'); }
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
  const householdNotice=$('#householdNotice');
  householdNotice.classList.toggle('hidden',!state.householdInfo?.message);
  householdNotice.classList.toggle('authorization-required',state.householdInfo?.status==='authorization-required');
  if(state.householdInfo?.status==='authorization-required') householdNotice.innerHTML='세대수 표시를 사용하려면 공공데이터포털에서 <a href="https://www.data.go.kr/data/15057332/openapi.do" target="_blank" rel="noreferrer">공동주택 단지 목록</a> 및 <a href="https://www.data.go.kr/data/15058453/openapi.do" target="_blank" rel="noreferrer">공동주택 기본 정보</a> API 활용 신청이 필요합니다.';
  else householdNotice.textContent=state.householdInfo?.message||'';
  $('#complexList').innerHTML=shown.length ? shown.map(c=>{const count=state.view==='rent'?c.rentItems.length:c.items.length,householdBadge=Number.isFinite(c.households)?`<span class="household-count">${formatNumber(c.households)}세대</span>`:'';return `<button class="complex-option ${c.key===state.selectedKey?'active':''}" data-key="${escapeHtml(c.key)}"><strong><span class="complex-name">${escapeHtml(c.name)}</span>${householdBadge}</strong><small><span class="complex-location">${escapeHtml([c.dong,c.jibun&&`${c.jibun}번지`].filter(Boolean).join(' · ')||'위치 정보 미제공')}</span><span class="option-count">${count}건</span></small></button>`}).join('') : '<div class="list-empty">검색된 단지가 없습니다.</div>';
  $('#complexList').querySelectorAll('[data-key]').forEach(button=>button.addEventListener('click',()=>{state.mobileComplexCollapsed=true;state.complexListExpanded=false;selectComplex(button.dataset.key);}));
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
  document.querySelectorAll('.rent-summary-card').forEach(card=>card.classList.toggle('hidden',state.view!=='rent'));
  const valid=selectedItems();
  const mean=valid.length?valid.reduce((sum,t)=>sum+(t.amountManwon||0),0)/valid.length:null;
  const pyeongPrices=valid.map(pricePerPyeong).filter(Number.isFinite);
  const meanPyeong=pyeongPrices.length?pyeongPrices.reduce((sum,value)=>sum+value,0)/pyeongPrices.length:null;
  $('#avgPrice').textContent=mean===null?'—':formatNumber(Math.round(mean));
  $('#avgPyeongPrice').textContent=meanPyeong===null?'—':formatNumber(Math.round(meanPyeong));
  $('#pyeongCaption').textContent=meanPyeong===null?'전용면적 기준 · 해제 제외':`${pyeongPrices.length}건 평균 · 전용면적 기준`;
  const currentTrades=state.view==='sale'?valid:selectedRentItems().filter(t=>$('#showCanceled').checked||!t.canceled);
  $('#complexCount').textContent=formatNumber(currentTrades.length);
  $('#complexTypeLabel').textContent=state.view==='sale'?'선택 단지 매매':'선택 단지 전월세';
  $('#avgCaption').textContent=selected ? `해제 제외 · ${valid.length}건 기준` : '단지를 선택해 주세요';
  $('#complexCaption').textContent=state.view==='sale'?(state.area==='all'?'해제 거래 제외':`${AREA_GROUPS.find(group=>group.id===state.area)?.label||''} · 해제 거래 제외`):`${currentTrades.filter(t=>t.type==='전세').length}건 전세 · ${currentTrades.filter(t=>t.type==='월세').length}건 월세`;
  $('#selectedAddress').textContent=selected?`${[selected.dong,selected.jibun&&`${selected.jibun}번지`].filter(Boolean).join(' · ')||'상세 위치 미제공'} · 위치 구분 정보`: '단지를 선택하면 월별 흐름을 볼 수 있어요.';
  const areaLabel=AREA_GROUPS.find(group=>group.id===state.area)?.label||'전체 면적';
  $('#tableCaption').textContent=selected?`${selected.name} · ${areaLabel} · ${state.view==='sale'?'신고가·신저가 및 직전 매매 비교':'전세·월세 신고 내역'}`:'전체 지역 거래를 단지별로 살펴보세요.';
  $('#chartAreaLabel').textContent=selected?`조건 거래 ${valid.length}건`:'';
  const latestSale=[...valid].sort((a,b)=>b.date.localeCompare(a.date))[0];
  const latestJeonse=selectedRentItems().filter(item=>item.type==='전세').sort((a,b)=>b.date.localeCompare(a.date))[0];
  const paired=latestSale?findComparableJeonse(latestSale,selected?.rentItems||[]):null;
  const displayJeonse=paired?.item||(!latestSale?latestJeonse:null);
  $('#recentJeonse').textContent=displayJeonse?formatNumber(displayJeonse.depositManwon):'—';
  $('#jeonseCaption').textContent=!state.rentLoaded?'전월세 탭을 선택하면 조회합니다.':displayJeonse?`${displayJeonse.date} · ${displayJeonse.area?.toFixed(2)||'면적 미상'}㎡`:'조건에 맞는 전세 거래 없음';
  const ratio=latestSale&&paired?paired.item.depositManwon/latestSale.amountManwon*100:null;
  $('#jeonseRate').textContent=Number.isFinite(ratio)?ratio.toFixed(1):'—';
  $('#jeonseRateCaption').textContent=ratio==null?'동일 단지·유사 면적 전세 기준 부족':`${paired.item.date} 전세 ÷ ${latestSale.date} 매매 · ±1㎡·1년 이내`;
  const shownCount=state.view==='sale'?visibleItems().length:visibleRentItems().length;
  $('#totalCount').textContent=formatNumber(shownCount);
  $('#filterSummary').textContent=`${state.legalDong==='all'?'전체 법정동':state.legalDong} · ${areaLabel} · ${formatNumber(shownCount)}건`;
  renderChart(valid);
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
  if(view==='rent'&&!state.rentLoaded){await loadRents();return;}
  renderComplexes();renderDetail();renderTable();
}
async function loadRents(){
  if(state.rentPromise)return state.rentPromise;
  if(!state.lastQuery)return;
  $('#rentStatus').textContent='선택한 기간의 전월세 실거래를 조회하고 있습니다.';$('#rentStatus').classList.remove('hidden');
  state.rentPromise=(async()=>{
    try{
      const response=await fetch(`/api/rents?${new URLSearchParams({...state.lastQuery,version:'2'})}`);
      const data=await response.json();
      if(!response.ok)throw new Error(data.error||'전월세 실거래를 조회하지 못했습니다.');
      state.rentItems=data.items||[];state.rentLoaded=true;
      $('#rentStatus').textContent=state.rentItems.length?`전월세 신고 ${formatNumber(state.rentItems.length)}건 · 전세가율은 유사 면적·최근 거래 기준으로 계산합니다.`:'이 지역·기간에 확인된 전월세 신고가 없습니다.';
      const selectedArea=state.area;buildComplexes();state.area=selectedArea;$('#areaSelect').value=selectedArea;renderDetail();
    }catch(error){$('#rentStatus').textContent=error.message||'전월세 실거래를 불러오지 못했습니다.';}
    finally{state.rentPromise=null;renderComplexes();renderDetail();renderTable();}
  })();
  return state.rentPromise;
}
function renderChart(items) {
  const host=$('#chart');
  if(!items.length||!state.months?.length){host.className='chart-empty';host.textContent='선택한 조건의 거래 내역이 없습니다.';$('#chartCount').textContent='거래 없음';return;}
  host.className='';
  const data=state.months.map(ym=>{const rows=items.filter(t=>`${t.year}${t.month}`===ym);return {ym,count:rows.length,avg:rows.length?rows.reduce((s,t)=>s+(t.amountManwon||0),0)/rows.length:null};});
  const w=720,h=181,left=36,right=34,top=10,bottom=28,innerW=w-left-right,innerH=h-top-bottom;
  const maxCount=Math.max(1,...data.map(d=>d.count));
  const priceVals=data.map(d=>d.avg).filter(v=>v!==null), minPrice=priceVals.length?Math.min(...priceVals):0,maxPrice=priceVals.length?Math.max(...priceVals):1;
  const priceRange=Math.max(1,maxPrice-minPrice);
  const x=i=>left+(data.length===1?innerW/2:i*innerW/(data.length-1));
  const yCount=v=>top+innerH-(v/maxCount)*innerH;
  const yPrice=v=>top+innerH-((v-minPrice)/priceRange)*innerH;
  const barW=Math.max(3,Math.min(18,innerW/data.length*.48));
  const grid=[0,.5,1].map(f=>{const yy=top+innerH*f;return `<line x1="${left}" x2="${w-right}" y1="${yy}" y2="${yy}" stroke="#edf0ed"/><text x="${left-8}" y="${yy+3}" text-anchor="end" font-size="8" fill="#a0aaa6">${Math.round(maxCount*(1-f))}</text>`}).join('');
  const bars=data.map((d,i)=>{const xx=x(i)-barW/2,yy=yCount(d.count);return `<rect x="${xx}" y="${yy}" width="${barW}" height="${top+innerH-yy}" rx="2" fill="#a6cbc1" opacity="${d.count?0.88:0.18}"><title>${monthLabel(d.ym)} · ${d.count}건</title></rect>`}).join('');
  const points=data.map((d,i)=>d.avg===null?null:[x(i),yPrice(d.avg),d]).filter(Boolean);
  const line=points.length>1?`<polyline points="${points.map(p=>`${p[0]},${p[1]}`).join(' ')}" fill="none" stroke="#e99566" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`:'';
  const circles=points.map(([xx,yy,d])=>`<circle cx="${xx}" cy="${yy}" r="3" fill="#fff" stroke="#e99566" stroke-width="2"><title>${monthLabel(d.ym)} · 평균 ${won(Math.round(d.avg))}</title></circle>`).join('');
  const labels=data.map((d,i)=>{if(data.length>12&&i%Math.ceil(data.length/8)!==0&&i!==data.length-1)return '';return `<text x="${x(i)}" y="${h-7}" text-anchor="middle" font-size="8" fill="#929d98">${monthLabel(d.ym)}</text>`}).join('');
  const noLine=points.length===0?`<text x="${w/2}" y="${top+innerH/2}" text-anchor="middle" font-size="10" fill="#a0aaa6">이 기간 거래 없음</text>`:'';
  host.innerHTML=`<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="월별 거래 건수와 평균 거래금액">${grid}${bars}${line}${circles}${labels}${noLine}</svg>`;
  $('#chartCount').textContent=`거래 ${validItemsCount(items)}건 · 월별 평균 금액`;
}
function validItemsCount(items){return items.length;}
function pricePerPyeong(transaction){
  return Number.isFinite(transaction.amountManwon)&&Number.isFinite(transaction.area)&&transaction.area>0
    ? transaction.amountManwon*3.305785/transaction.area : null;
}
function signedAmount(value){return `${value>0?'+':value<0?'−':''}${formatNumber(Math.abs(value))}만원`;}
function renderTradeCard(t){
  const name=escapeHtml(t.apartment||'(단지명 미제공)');
  const location=escapeHtml([t.dong,t.jibun&&`${t.jibun}번지`].filter(Boolean).join(' · ')||'위치 정보 미제공');
  const area=t.area?`${t.area.toFixed(2)}㎡`:'면적 미상';
  const floor=escapeHtml(t.floor||'층 미상');
  const pyeong=state.view==='sale'?pricePerPyeong(t):null;
  if(state.view==='sale'){
    const badges=`${t.periodHigh?'<span class="record-badge high">신고가</span>':''}${t.periodLow?'<span class="record-badge low">신저가</span>':''}`;
    const change=t.changeManwon==null?'':`<span class="trade-change ${t.changeManwon>0?'up':t.changeManwon<0?'down':'flat'}">직전 거래 대비 ${signedAmount(t.changeManwon)}${t.changePercent==null?'':` (${t.changePercent>0?'+':''}${t.changePercent.toFixed(1)}%)`}</span>`;
    const matched=findComparableJeonse(t,state.rentItems),ratio=matched&&t.amountManwon?matched.item.depositManwon/t.amountManwon*100:null;
    return `<article class="trade-card"><div class="trade-card-top"><div class="trade-card-name"><strong>${name}</strong><small>${location}</small></div><div class="trade-card-price">${escapeHtml(won(t.amountManwon))}${t.canceled?'<span class="cancel-badge">해제</span>':''}</div></div><div class="trade-card-badges">${badges}${change}</div><div class="trade-card-meta"><span>${escapeHtml(t.date)}</span><span>${area}</span><span>${floor}</span><span>${pyeong===null?'평당가 미상':`${formatNumber(Math.round(pyeong))}만원/평`}</span>${Number.isFinite(ratio)?`<span>전세가율 ${ratio.toFixed(1)}%</span>`:''}</div></article>`;
  }
  const rent=Number(t.monthlyManwon)>0?`월 ${formatNumber(t.monthlyManwon)}만원`:'전세';
  return `<article class="trade-card"><div class="trade-card-top"><div class="trade-card-name"><strong>${name}</strong><small>${location}</small></div><div class="trade-card-price">${escapeHtml(won(t.depositManwon))}${t.canceled?'<span class="cancel-badge">해제</span>':''}</div></div><div class="trade-card-badges"><span class="trade-kind">${rent}</span>${t.contractType?`<span class="trade-kind">${escapeHtml(t.contractType)}</span>`:''}</div><div class="trade-card-meta"><span>${escapeHtml(t.date)}</span><span>${area}</span><span>${floor}</span><span>${escapeHtml(t.contractPeriod||'기간 미상')}</span><span>갱신 ${escapeHtml(t.renewalRight||'정보 없음')}</span></div></article>`;
}
function renderTable() {
  const selected=state.complexes.find(c=>c.key===state.selectedKey);
  const mode=$('#sort').value;
  const areaLabel=AREA_GROUPS.find(group=>group.id===state.area)?.label||'전체 면적';
  let rows=state.view==='sale'?(selected?selected.items:visibleItems()):(selected?selected.rentItems:visibleRentItems());
  rows=rows.filter(t=>($('#showCanceled').checked||!t.canceled)&&matchesArea(t.area));
  rows.sort((a,b)=>mode==='date-asc'?a.date.localeCompare(b.date):mode==='price-desc'?(state.view==='sale'?(b.amountManwon||0)-(a.amountManwon||0):(b.depositManwon||0)-(a.depositManwon||0)):mode==='price-asc'?(state.view==='sale'?(a.amountManwon||0)-(b.amountManwon||0):(a.depositManwon||0)-(b.depositManwon||0)):b.date.localeCompare(a.date));
  const total=rows.length,pages=Math.max(1,Math.ceil(total/state.pageSize));state.page=Math.min(Math.max(state.page,1),pages);
  const start=(state.page-1)*state.pageSize, pageRows=rows.slice(start,start+state.pageSize);
  if(state.view==='sale'){
    $('#tableHead').innerHTML='<tr><th>계약일</th><th>단지 · 위치</th><th>매매금액 · 변동</th><th>평당가</th><th>전세가율</th><th>전용면적</th><th>층</th><th>준공</th><th>거래유형</th></tr>';
    $('#tableBody').innerHTML=pageRows.map(t=>{
      const badges=`${t.periodHigh?'<span class="record-badge high">조회기간 신고가</span>':''}${t.periodLow?'<span class="record-badge low">조회기간 신저가</span>':''}`;
      const change=t.changeManwon==null?'':`<small class="trade-change ${t.changeManwon>0?'up':t.changeManwon<0?'down':'flat'}">직전 거래 대비 ${signedAmount(t.changeManwon)}${t.changePercent==null?'':` (${t.changePercent>0?'+':''}${t.changePercent.toFixed(1)}%)`}</small>`;
      const price=pricePerPyeong(t),matched=findComparableJeonse(t,state.rentItems),ratio=matched&&t.amountManwon?matched.item.depositManwon/t.amountManwon*100:null;
      const rentCell=Number.isFinite(ratio)?`${ratio.toFixed(1)}%<small>전세 ${formatNumber(matched.item.depositManwon)}만원</small>`:state.rentLoaded?'—':'미조회';
      return `<tr><td>${escapeHtml(t.date)}${t.canceled?'<span class="cancel-badge">해제</span>':''}</td><td class="apt-cell"><strong>${escapeHtml(t.apartment||'(단지명 미제공)')}</strong><small>${escapeHtml([t.dong,t.jibun&&`${t.jibun}번지`].filter(Boolean).join(' · ')||'위치 정보 미제공')}</small></td><td class="amount"><div class="amount-main">${escapeHtml(won(t.amountManwon))}${badges}</div>${change}</td><td class="per-pyeong">${price===null?'—':`${formatNumber(Math.round(price))}<small>만원/평</small>`}</td><td class="jeonse-cell">${rentCell}</td><td>${t.area?`${t.area.toFixed(2)}㎡`:'—'}</td><td>${escapeHtml(t.floor||'—')}${t.dongNumber?`<small> · ${escapeHtml(t.dongNumber)}동</small>`:''}</td><td>${escapeHtml(t.buildYear||'—')}</td><td>${escapeHtml(t.type||'—')}${t.canceled&&t.cancelDate?`<small> · 해제 ${escapeHtml(t.cancelDate)}</small>`:''}</td></tr>`;
    }).join('');
  }else{
    $('#tableHead').innerHTML='<tr><th>계약일</th><th>단지 · 위치</th><th>보증금</th><th>월세</th><th>전용면적</th><th>층</th><th>계약기간</th><th>계약 구분</th><th>갱신요구권</th></tr>';
    $('#tableBody').innerHTML=pageRows.map(t=>`<tr><td>${escapeHtml(t.date)}${t.canceled?'<span class="cancel-badge">해제</span>':''}</td><td class="apt-cell"><strong>${escapeHtml(t.apartment||'(단지명 미제공)')}</strong><small>${escapeHtml([t.dong,t.jibun&&`${t.jibun}번지`].filter(Boolean).join(' · ')||'위치 정보 미제공')}</small></td><td class="amount">${escapeHtml(won(t.depositManwon))}</td><td>${t.monthlyManwon?`${formatNumber(t.monthlyManwon)}만원/월`:'전세'}</td><td>${t.area?`${t.area.toFixed(2)}㎡`:'—'}</td><td>${escapeHtml(t.floor||'—')}</td><td>${escapeHtml(t.contractPeriod||'—')}</td><td>${escapeHtml(t.contractType||'—')}</td><td>${escapeHtml(t.renewalRight||'—')}</td></tr>`).join('');
  }
  $('#tableCards').innerHTML=pageRows.map(renderTradeCard).join('');
  $('#tableCaption').textContent=`${selected?`${selected.name} · `:''}${areaLabel} · ${state.view==='sale'?'매매 신고 내역':'전월세 신고 내역'}`;
  $('#tableEmpty').textContent=state.view==='rent'&&state.rentPromise?'전월세 실거래를 불러오는 중입니다.':state.view==='rent'&&!state.rentLoaded?'전월세 조회에 실패했습니다. 위 안내를 확인해 주세요.':state.view==='rent'?'선택한 조건의 전월세 내역이 없습니다.':'표시할 거래 내역이 없습니다.';
  $('#tableEmpty').classList.toggle('hidden',pageRows.length>0);
  $('#pageLabel').textContent=total?`${formatNumber(start+1)}–${formatNumber(Math.min(start+state.pageSize,total))} / ${formatNumber(total)}건`:'0건';
  $('#pageNumber').textContent=`${state.page} / ${pages}`;$('#prevPage').disabled=state.page<=1;$('#nextPage').disabled=state.page>=pages;
}
init();
