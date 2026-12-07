const $ = (selector) => document.querySelector(selector);
const state = { regions: [], items: [], complexes: [], selectedKey: '', area: 'all', page: 1, pageSize: 10, lastQuery: null, householdInfo: null };
const formatNumber = (n) => new Intl.NumberFormat('ko-KR').format(n);
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const complexKey = (t) => [t.apartment, t.dong, t.jibun].join('|');
const monthLabel = (ym) => `${ym.slice(2,4)}.${ym.slice(4)}`;
const won = (manwon) => manwon == null ? '—' : `${formatNumber(manwon)}만원`;

async function init() {
  setDefaultMonths(12);
  try {
    const response = await fetch('/api/regions');
    state.regions = await response.json();
    const cities = [...new Set(state.regions.map(r => r.sido))];
    $('#sido').insertAdjacentHTML('beforeend', cities.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join(''));
  } catch { showNotice('지역 코드 목록을 불러오지 못했습니다. 페이지를 새로고침해 주세요.'); }
  $('#sido').addEventListener('change', updateDistricts);
  $('#searchForm').addEventListener('submit', search);
  document.querySelectorAll('[data-months]').forEach(button => button.addEventListener('click', () => setDefaultMonths(Number(button.dataset.months))));
  $('#complexQuery').addEventListener('input', renderComplexes);
  $('#areaSelect').addEventListener('change', () => { state.area = $('#areaSelect').value; state.page=1; renderDetail(); });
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
  state.lastQuery={code,from,to}; clearNotice(); $('#results').classList.add('hidden'); $('#welcome').classList.add('hidden'); $('#loading').classList.remove('hidden');
  try {
    const response=await fetch(`/api/transactions?${new URLSearchParams({code,from,to})}`);
    const data=await response.json();
    if(!response.ok) throw new Error(data.error||'거래 자료를 조회하지 못했습니다.');
    state.items=data.items; state.region=data.region; state.months=data.months; state.observedAt=data.observedAt;
    state.householdInfo=data.householdInfo||null;
    state.selectedKey=''; state.area='all'; state.page=1; $('#complexQuery').value=''; $('#showCanceled').checked=false; $('#sort').value='date-desc';
    buildComplexes(); renderResults();
    if(!data.items.length) showNotice('선택한 지역과 기간에는 확인된 거래가 없습니다. 다른 기간을 선택해 보세요.',true);
  } catch(error) { $('#welcome').classList.remove('hidden'); showNotice(error.message||'데이터 조회 중 오류가 발생했습니다.'); }
  finally { $('#loading').classList.add('hidden'); }
}
function buildComplexes() {
  const map=new Map();
  for(const t of state.items){
    const key=complexKey(t);
    if(!map.has(key)) map.set(key,{key,name:t.apartment||'(단지명 미제공)',dong:t.dong,jibun:t.jibun,households:Number.isFinite(t.households)?t.households:null,items:[]});
    map.get(key).items.push(t);
  }
  state.complexes=[...map.values()].sort((a,b)=>a.name.localeCompare(b.name,'ko')||a.dong.localeCompare(b.dong,'ko')||a.jibun.localeCompare(b.jibun,'ko'));
  for(const complex of state.complexes) annotateComplexTrades(complex.items);
  $('#complexTotal').textContent=state.complexes.length;
  if(state.complexes.length) selectComplex(state.complexes[0].key);
  else { renderComplexes(); $('#areaSelect').disabled=true; renderDetail(); renderTable(); }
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
  $('#totalCount').textContent=formatNumber(state.items.length);
  $('#results').classList.remove('hidden'); $('#welcome').classList.add('hidden');
  renderComplexes();
}
function selectComplex(key) {
  state.selectedKey=key; state.area='all'; state.page=1; $('#areaSelect').value='all';
  const selected=state.complexes.find(c=>c.key===key);
  const areas=[...new Set(selected?.items.map(x=>x.area).filter(Number.isFinite) || [])].sort((a,b)=>a-b);
  $('#areaSelect').innerHTML='<option value="all">전체 면적</option>'+areas.map(a=>`<option value="${a}">${a.toFixed(2)}㎡</option>`).join('');
  $('#areaSelect').disabled=!selected;
  renderComplexes(); renderDetail(); renderTable();
}
function renderComplexes() {
  const query=$('#complexQuery').value.trim().toLocaleLowerCase('ko');
  const list=state.complexes.filter(c=>`${c.name} ${c.dong} ${c.jibun}`.toLocaleLowerCase('ko').includes(query));
  $('#complexTotal').textContent=state.complexes.length;
  const householdNotice=$('#householdNotice');
  householdNotice.classList.toggle('hidden',!state.householdInfo?.message);
  householdNotice.classList.toggle('authorization-required',state.householdInfo?.status==='authorization-required');
  if(state.householdInfo?.status==='authorization-required') householdNotice.innerHTML='세대수 표시를 사용하려면 공공데이터포털에서 <a href="https://www.data.go.kr/data/15057332/openapi.do" target="_blank" rel="noreferrer">공동주택 단지 목록</a> 및 <a href="https://www.data.go.kr/data/15058453/openapi.do" target="_blank" rel="noreferrer">공동주택 기본 정보</a> API 활용 신청이 필요합니다.';
  else householdNotice.textContent=state.householdInfo?.message||'';
  $('#complexList').innerHTML=list.length ? list.map(c=>`<button class="complex-option ${c.key===state.selectedKey?'active':''}" data-key="${escapeHtml(c.key)}"><strong><span class="complex-name">${escapeHtml(c.name)}</span><span class="household-count ${c.households==null?'missing':''}">${c.households==null?'세대수 —':`${formatNumber(c.households)}세대`}</span></strong><small><span class="complex-location">${escapeHtml([c.dong,c.jibun&&`${c.jibun}번지`].filter(Boolean).join(' · ')||'위치 정보 미제공')}</span><span class="option-count">${c.items.length}건</span></small></button>`).join('') : '<div class="list-empty">검색된 단지가 없습니다.</div>';
  $('#complexList').querySelectorAll('[data-key]').forEach(button=>button.addEventListener('click',()=>selectComplex(button.dataset.key)));
}
function selectedItems() {
  const selected=state.complexes.find(c=>c.key===state.selectedKey);
  return selected?.items.filter(t=>!t.canceled && (state.area==='all'||t.area===Number(state.area))) || [];
}
function renderDetail() {
  const selected=state.complexes.find(c=>c.key===state.selectedKey);
  const valid=selectedItems();
  const mean=valid.length?valid.reduce((sum,t)=>sum+(t.amountManwon||0),0)/valid.length:null;
  const pyeongPrices=valid.map(pricePerPyeong).filter(Number.isFinite);
  const meanPyeong=pyeongPrices.length?pyeongPrices.reduce((sum,value)=>sum+value,0)/pyeongPrices.length:null;
  $('#avgPrice').textContent=mean===null?'—':formatNumber(Math.round(mean));
  $('#avgPyeongPrice').textContent=meanPyeong===null?'—':formatNumber(Math.round(meanPyeong));
  $('#pyeongCaption').textContent=meanPyeong===null?'전용면적 기준 · 해제 제외':`${pyeongPrices.length}건 평균 · 전용면적 기준`;
  $('#complexCount').textContent=formatNumber(valid.length);
  $('#avgCaption').textContent=selected ? `해제 제외 · ${valid.length}건 기준` : '단지를 선택해 주세요';
  $('#complexCaption').textContent=state.area==='all'?'해제 거래 제외':`${state.area}㎡ · 해제 거래 제외`;
  $('#selectedAddress').textContent=selected?`${[selected.dong,selected.jibun&&`${selected.jibun}번지`].filter(Boolean).join(' · ')||'상세 위치 미제공'} · 위치 구분 정보`: '단지를 선택하면 월별 흐름을 볼 수 있어요.';
  $('#tableCaption').textContent=selected?`${selected.name} · ${state.area==='all'?'전체 면적':`${state.area}㎡`} · 조회기간 신고가·신저가 및 직전 거래 비교`:'전체 지역 거래를 단지별로 살펴보세요.';
  $('#chartAreaLabel').textContent=selected?`조건 거래 ${valid.length}건`:'';
  renderChart(valid);
  renderTable();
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
function renderTable() {
  const selected=state.complexes.find(c=>c.key===state.selectedKey);
  let rows=(selected?selected.items:state.items).filter(t=>$('#showCanceled').checked||!t.canceled);
  if(selected&&state.area!=='all') rows=rows.filter(t=>t.area===Number(state.area));
  const mode=$('#sort').value;
  rows.sort((a,b)=>mode==='date-asc'?a.date.localeCompare(b.date):mode==='price-desc'?(b.amountManwon||0)-(a.amountManwon||0):mode==='price-asc'?(a.amountManwon||0)-(b.amountManwon||0):b.date.localeCompare(a.date));
  const total=rows.length,pages=Math.max(1,Math.ceil(total/state.pageSize));state.page=Math.min(Math.max(state.page,1),pages);
  const start=(state.page-1)*state.pageSize, pageRows=rows.slice(start,start+state.pageSize);
  $('#tableBody').innerHTML=pageRows.map(t=>{
    const badges=`${t.periodHigh?'<span class="record-badge high">조회기간 신고가</span>':''}${t.periodLow?'<span class="record-badge low">조회기간 신저가</span>':''}`;
    const change=t.changeManwon==null?'':`<small class="trade-change ${t.changeManwon>0?'up':t.changeManwon<0?'down':'flat'}">직전 거래 대비 ${signedAmount(t.changeManwon)}${t.changePercent==null?'':` (${t.changePercent>0?'+':''}${t.changePercent.toFixed(1)}%)`}</small>`;
    const price=pricePerPyeong(t);
    return `<tr><td>${escapeHtml(t.date)}${t.canceled?'<span class="cancel-badge">해제</span>':''}</td><td class="apt-cell"><strong>${escapeHtml(t.apartment||'(단지명 미제공)')}</strong><small>${escapeHtml([t.dong,t.jibun&&`${t.jibun}번지`].filter(Boolean).join(' · ')||'위치 정보 미제공')}</small></td><td class="amount"><div class="amount-main">${escapeHtml(won(t.amountManwon))}${badges}</div>${change}</td><td class="per-pyeong">${price===null?'—':`${formatNumber(Math.round(price))}<small>만원/평</small>`}</td><td>${t.area?`${t.area.toFixed(2)}㎡`:'—'}</td><td>${escapeHtml(t.floor||'—')}${t.dongNumber?`<small> · ${escapeHtml(t.dongNumber)}동</small>`:''}</td><td>${escapeHtml(t.buildYear||'—')}</td><td>${escapeHtml(t.type||'—')}${t.canceled&&t.cancelDate?`<small> · 해제 ${escapeHtml(t.cancelDate)}</small>`:''}</td></tr>`;
  }).join('');
  $('#tableEmpty').classList.toggle('hidden',pageRows.length>0);
  $('#pageLabel').textContent=total?`${formatNumber(start+1)}–${formatNumber(Math.min(start+state.pageSize,total))} / ${formatNumber(total)}건`:'0건';
  $('#pageNumber').textContent=`${state.page} / ${pages}`;$('#prevPage').disabled=state.page<=1;$('#nextPage').disabled=state.page>=pages;
}
init();
