(() => {
  const $ = selector => document.querySelector(selector);
  let map = null, overlays = [], currentPoints = [], requestId = 0, activeView = 'map', selectedBand = '20down', selectedRegionSort = 'ratio', mapRefreshTimer = null, lastBoundsKey = '';
  const area = () => $('#mapAreaFilter')?.value || 'all';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money = value => Number(value) >= 10000 ? `${(Number(value)/10000).toFixed(1).replace(/\.0$/,'')}억` : `${Number(value||0).toLocaleString('ko-KR')}만원`;
  const formatCount = value => Number(value||0).toLocaleString('ko-KR');
  // 값이 있는 항목만 보여줍니다(둘 다 없으면 빈 문자열 → 줄 자체를 숨김).
  const basicDetails = (year, homes) => [Number(year)>0?`준공 ${year}년`:'', Number(homes)>0?`${Number(homes).toLocaleString('ko-KR')}세대`:''].filter(Boolean).join(' · ');
  const setMapStatus = value => { const node=$('#mapStatus');if(node)node.textContent=value; };

  function setMapMessage(title, detail) {
    if(map){let hint=$('#mapInlineMessage');if(!hint){hint=document.createElement('div');hint.id='mapInlineMessage';hint.className='map-inline-message';$('#kakaoMap').append(hint);}hint.innerHTML=`<strong>${escape(title)}</strong><small>${escape(detail)}</small>`;return;}
    $('#kakaoMap').innerHTML = `<div class="map-placeholder"><span>⌖</span><strong>${escape(title)}</strong><small>${escape(detail)}</small></div>`;
  }
  function clearOverlays() { overlays.forEach(overlay => overlay.setMap(null)); overlays = []; }
  function loadSdk(key) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(key)}&libraries=services&autoload=false`;
      script.onload = () => window.kakao?.maps?.load ? window.kakao.maps.load(resolve) : reject(new Error('Kakao 지도 SDK를 불러오지 못했습니다.'));
      script.onerror = () => reject(new Error('Kakao 지도 SDK를 불러오지 못했습니다. 도메인 등록과 앱 키를 확인해 주세요.'));
      document.head.append(script);
    });
  }
  function initMap() {
    $('#kakaoMap .map-placeholder')?.remove();
    map = new kakao.maps.Map($('#kakaoMap'), { center: new kakao.maps.LatLng(37.5665,126.978), level: 8 });
    map.addControl(new kakao.maps.ZoomControl(), kakao.maps.ControlPosition.RIGHT);
    setupWheelGuard();
    kakao.maps.event.addListener(map,'idle',()=>{clearTimeout(mapRefreshTimer);mapRefreshTimer=setTimeout(refreshHomuchMapPoints,180);});
    setMapStatus('단지별 최근 실거래가를 표시합니다.');
  }
  // 페이지 스크롤 중 지도 위에서 휠을 굴려도 지도가 확대되지 않도록, 지도를 클릭(터치)한 뒤에만 휠·핀치 확대를 허용합니다.
  function setupWheelGuard() {
    const host=$('#kakaoMap');let active=false,hintTimer=null;
    const hint=document.createElement('div');hint.className='map-wheel-hint';hint.setAttribute('aria-hidden','true');hint.textContent='지도를 클릭하면 확대·축소할 수 있어요';host.append(hint);
    const setActive=value=>{active=value;map.setZoomable(value);host.classList.toggle('is-active',value);};
    setActive(false);
    host.addEventListener('wheel',()=>{if(active)return;host.classList.add('show-wheel-hint');clearTimeout(hintTimer);hintTimer=setTimeout(()=>host.classList.remove('show-wheel-hint'),1400);},{passive:true});
    host.addEventListener('pointerdown',()=>setActive(true));
    host.addEventListener('mouseleave',()=>setActive(false));
    document.addEventListener('pointerdown',event=>{if(active&&!host.contains(event.target))setActive(false);});
  }
  // 조회한 시·군·구로 지도를 이동합니다.
  function focusRegion(region) {
    if(!map||!region?.sigungu||!window.kakao?.maps?.services)return;
    new kakao.maps.services.Geocoder().addressSearch(`${region.sido} ${region.sigungu}`,(result,status)=>{
      if(status!==kakao.maps.services.Status.OK||!result?.[0])return;
      map.setLevel(7);map.setCenter(new kakao.maps.LatLng(Number(result[0].y),Number(result[0].x)));
    });
  }
  async function start() {
    const saved=$('#savedSection'),curation=$('#highDistrictList')?.closest('.curation-panel');if(saved&&curation)curation.before(saved);
    document.querySelectorAll('[data-region-sort]').forEach(button => button.addEventListener('click', () => {
      selectedRegionSort = button.dataset.regionSort;
      document.querySelectorAll('[data-region-sort]').forEach(item => item.classList.toggle('active', item === button));
      renderDistricts(state.rankings);
    }));
    document.querySelectorAll('[data-popular-band]').forEach(button => button.addEventListener('click', () => {
      selectedBand = button.dataset.popularBand;
      document.querySelectorAll('[data-popular-band]').forEach(item => item.classList.toggle('active', item === button));
      renderPopular(state.rankings); refreshHomuchMapPoints();
    }));
    $('#popularSido')?.addEventListener('change', () => renderPopular(state.rankings));
    $('#mapAreaFilter')?.addEventListener('change', refreshHomuchMapPoints);
    $('#mapViewToggle')?.addEventListener('click', handleViewToggle);
    document.querySelectorAll('[data-map-view]').forEach(button => button.addEventListener('click', handleViewToggle));
    $('#highDistrictList')?.addEventListener('click', event => {
      const item = event.target.closest('[data-region-code]'); if (!item) return;
      const region = state.regions.find(row => row.code === item.dataset.regionCode); if (!region) return;
      $('#sido').value = region.sido; updateDistricts(); $('#sigungu').value = region.code;
      $('#searchForm').requestSubmit();
    });
    $('#popularList')?.addEventListener('click', event => { const button=event.target.closest('[data-map-point]'); if(button){const rows=state.rankings?.curation?.popular84?.[selectedBand]||[];openPoint(rows.find(item=>pointId(item)===button.dataset.mapPoint));} });
    $('#mapList')?.addEventListener('click', event => { const button=event.target.closest('[data-map-index]'); if(button) openPoint(currentPoints[Number(button.dataset.mapIndex)]); });
    $('#savedSection')?.addEventListener('click', event => { if(event.target.closest('[data-saved-example]')){$('#complexLookupBox').scrollIntoView({behavior:'smooth',block:'center'});setTimeout(()=>$('#complexLookup').focus({preventScroll:true}),300);} });
    try {
      const response = await fetch('/api/map-config',{headers:{Accept:'application/json'}}), config = await response.json();
      if (!config.enabled) { console.warn('[homuch] KAKAO_MAP_JS_KEY 미설정 또는 도메인 미등록'); showMapUnavailable(); return; }
      await loadSdk(config.mapKey); initMap();
      if (!config.geocodingEnabled) console.warn('[homuch] KAKAO_REST_API_KEY 미설정: 단지 좌표를 새로 캐시하지 못합니다.');
      refreshHomuchMapPoints();
    } catch (error) { console.warn('[homuch] 지도 SDK 로드 실패:',error); showMapUnavailable(); }
  }
  // 지도를 쓸 수 없을 때는 목록 보기로 안내합니다(설정 관련 내용은 콘솔에만 남깁니다).
  function showMapUnavailable() {
    setMapMessage('지금은 지도를 표시할 수 없어요.','잠시 후 다시 시도해 주세요. 순위와 지역 조회는 그대로 이용할 수 있어요.');
    setMapStatus('지도를 일시적으로 불러오지 못했습니다.');
  }
  function pointId(item) { return [item.code,item.name,item.dong,item.jibun].join('|'); }
  function renderDistricts(data) {
    const list=$('#highDistrictList'),rows=data?.curation?.[selectedRegionSort==='count'?'regionHighlightsByCount':'regionHighlightsByRatio']||[];
    if(!list)return;
    list.innerHTML=rows.length?rows.slice(0,5).map((item,index)=>`<li><button type="button" data-region-code="${escape(item.region)}"><span class="curation-rank">${index+1}</span><span class="curation-main"><strong>${escape(item.sigungu)}</strong><small>${escape(item.sido)} · 신고가 ${item.high}/${item.total}건</small></span><span class="curation-value">${selectedRegionSort==='ratio'?`${(item.ratio*100).toFixed(1)}%`:`${item.high}건`}</span></button></li>`).join(''):'<li class="curation-placeholder">최근 30일에 집계된 신고가가 없습니다.</li>';
  }
  function renderPopular(data) {
    const list=$('#popularList'),sido=$('#popularSido')?.value||'all',rows=data?.curation?.popular84?.[selectedBand]||[],bySido=data?.curation?.popular84BySido?.[selectedBand]?.[sido];
    if(!list)return;
    const filtered=sido==='all'?rows:(bySido||rows.filter(item=>item.sido===sido));
    list.innerHTML=filtered.length?filtered.slice(0,5).map((item,index)=>`<li><button type="button" data-map-point="${escape(pointId(item))}"><span class="curation-rank">${index+1}</span><span class="curation-main"><strong>${escape(item.name)}</strong><small>${escape([item.sido,item.sigungu,item.dong].filter(Boolean).join(' '))}</small></span><span class="curation-value">${item.count}건 · ${money(item.amountManwon)}</span></button></li>`).join(''):'<li class="curation-placeholder">선택한 지역·가격대의 거래가 아직 없습니다.</li>';
  }
  function renderMapList(points) {
    $('#mapList').innerHTML=points.length?points.map((item,index)=>`<button type="button" class="map-list-item" data-map-index="${index}"><span><strong>${escape(item.name)}</strong><small>${escape([item.sido,item.sigungu,item.dong].filter(Boolean).join(' '))} · ${item.area?`${item.area.toFixed(1)}㎡`:''}</small></span><b>${money(item.amountManwon)}</b></button>`).join(''):'<p class="curation-placeholder">지도에 표시할 단지 좌표가 없습니다.</p>';
  }
  function drawPoints(points, geocodeFailure='') {
    clearOverlays();$('#mapInlineMessage')?.remove();currentPoints=points; renderMapList(points);
    if(!map)return;
    const bounds=new kakao.maps.LatLngBounds();
    points.forEach(item=>{
      const position=new kakao.maps.LatLng(item.lat,item.lng);bounds.extend(position);
      const content=document.createElement('button');content.type='button';content.className=item.cluster?'price-map-pin map-cluster-pin':'price-map-pin';content.setAttribute('aria-label',item.cluster?`${item.name} ${item.count}개 단지`:`${escape(item.name)} ${money(item.amountManwon)}`);if(item.cluster)content.innerHTML=`<span>${escape(item.name)}</span><b>${formatCount(item.count)}</b>`;else content.textContent=money(item.amountManwon);content.addEventListener('click',()=>{if(item.cluster){map.setLevel(item.clusterLevel==='sigungu'?9:6,{anchor:position});map.panTo(position);}else openPoint(item);});
      const overlay=new kakao.maps.CustomOverlay({position,content,yAnchor:1});
      overlay.setMap(map);overlays.push(overlay);
    });
    if(geocodeFailure)console.warn('[homuch] 지도 좌표 변환 실패:',geocodeFailure);
    if(points.length)return;
    if(!state.rankings?.ready)setMapMessage('단지 가격을 불러오고 있어요.','잠시 후 지도에 가격이 표시됩니다.');
    else setMapMessage('이 영역에는 표시할 단지가 없어요.','지도를 이동하거나 축소해 보세요.');
  }
  async function refreshHomuchMapPoints() {
    if(!map)return;
    const id=++requestId,code=$('#sigungu')?.value||'',params=new URLSearchParams({area:area(),band:selectedBand}),mapBounds=map.getBounds(),sw=mapBounds.getSouthWest(),ne=mapBounds.getNorthEast(),bounds={south:sw.getLat(),west:sw.getLng(),north:ne.getLat(),east:ne.getLng()},boundsKey=[bounds.south,bounds.west,bounds.north,bounds.east,map.getLevel(),area(),code].map(value=>Number.isFinite(Number(value))?Number(value).toFixed(5):value).join('|');
    if(boundsKey===lastBoundsKey)return;lastBoundsKey=boundsKey;
    params.set('south',bounds.south);params.set('west',bounds.west);params.set('north',bounds.north);params.set('east',bounds.east);params.set('zoom',String(map.getLevel()));if(code)params.set('code',code);
    setMapStatus('단지 좌표를 확인하고 있습니다.');
    try{const response=await fetch(`/api/map-points?${params}`,{headers:{Accept:'application/json'}}),data=await parseApiJson(response,'지도 좌표');if(id!==requestId)return;
      if(!response.ok)throw new Error(data.error||`지도 좌표 조회에 실패했습니다 (HTTP ${response.status}).`);
      if(!data.configured){console.warn('[homuch] KAKAO_MAP_JS_KEY 미설정');showMapUnavailable();return;}
      if(!data.geocodingConfigured&&!data.points?.length){console.warn('[homuch] KAKAO_REST_API_KEY 미설정');showMapUnavailable();return;}
      drawPoints(data.points||[],data.geocodeFailure||'');setMapStatus(data.points?.length?`${formatCount(data.total||data.points.length)}개 단지${data.clustered?' · 확대하면 단지별 가격 표시':''}`:'이 지도 영역에 최근 거래가 있는 단지가 없습니다.');
    }catch(error){if(id===requestId){console.warn('[homuch] 지도 좌표 조회 실패:',error);setMapStatus('지도 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');}}
  }
  function openPoint(item) {
    if(!item)return;
    showSelectedCard(item);
    loadMapComplexDetails(item);
    $('#previewTitle').textContent=item.name;$('#previewLocation').textContent=[item.sido,item.sigungu,item.dong].filter(Boolean).join(' ');$('#previewPrice').textContent=money(item.amountManwon);$('#previewChange').textContent='최근 실거래가';$('#previewSave').disabled=false;
    if(item.series)renderRankingChart(item.series);
    const point=currentPoints.find(row=>pointId(row)===pointId(item));if(point&&map)map.panTo(new kakao.maps.LatLng(point.lat,point.lng));
  }
  function showSelectedCard(item){
    if(!item)return;
    $('#mapSelectedCard').classList.remove('hidden');$('#mapSelectedCard').innerHTML=`<strong>${escape(item.name)} <small>· ${escape(item.dong||item.sigungu)}</small></strong><span>${escape(item.sido)} ${escape(item.sigungu)} · ${item.area?`${Number(item.area).toFixed(1)}㎡ · `:''}${money(item.amountManwon)} · 최근 ${escape(item.date||'')}</span><span class="map-basic-details" aria-live="polite">준공연도·세대수 확인 중</span><div><button type="button" data-map-save>☆ 관심 단지 등록</button><button type="button" data-map-open-details>거래 상세·차트 보기 ↗</button></div>`;
    $('#mapSelectedCard [data-map-save]').addEventListener('click',()=>{
      const record={code:item.code,sido:item.sido,sigungu:item.sigungu,name:item.name,dong:item.dong,jibun:item.jibun,lastSeenDate:item.date||'',lastSeenTradeIds:[],newCount:0,savedAt:new Date().toISOString()},id=savedId(record),existing=state.favorites.some(saved=>savedId(saved)===id);
      state.favorites=existing?state.favorites.filter(saved=>savedId(saved)!==id):[{...record},...state.favorites].slice(0,20);persistSavedCollections();renderSavedCollections();
    });
    $('#mapSelectedCard [data-map-open-details]').addEventListener('click',()=>visitRankedComplex(item.code,item.name,item.dong,item.jibun));
  }
  let detailsRequestId=0;
  async function loadMapComplexDetails(item){
    const id=++detailsRequestId,params=new URLSearchParams({code:item.code||item.region_code||'',name:item.name||'',dong:item.dong||'',jibun:item.jibun||'',buildYear:item.build_year||item.buildYear||''});
    try{const response=await fetch(`/api/map-complex?${params}`,{headers:{Accept:'application/json'}}),data=await parseApiJson(response,'단지 기본정보');if(id!==detailsRequestId)return;const target=$('#mapSelectedCard .map-basic-details');if(!target)return;target.textContent=basicDetails(data.buildYear,data.households);}
    catch{if(id===detailsRequestId){const target=$('#mapSelectedCard .map-basic-details');if(target)target.textContent=basicDetails(item.build_year||item.buildYear,null);}}
  }
  function handleViewToggle(event) {
    const button=event.target.closest('[data-map-view]');if(!button)return;
    activeView=button.dataset.mapView;document.querySelectorAll('[data-map-view]').forEach(item=>item.classList.toggle('active',item===button));
    $('#kakaoMap').classList.toggle('hidden',activeView!=='map');$('#mapList').classList.toggle('hidden',activeView!=='list');
    if(activeView==='map'&&map)map.relayout();
  }
  window.renderHomuchMapCurations=(data)=>{renderDistricts(data);renderPopular(data);const select=$('#popularSido');if(select&&select.options.length<=1&&state.regions?.length){[...new Set(state.regions.map(item=>item.sido))].sort().forEach(sido=>select.add(new Option(sido,sido)));}if(data?.ready)refreshHomuchMapPoints();};
  window.highlightHomuchMapComplex=(item)=>{showSelectedCard(item);loadMapComplexDetails(item);const point=currentPoints.find(row=>pointId(row)===pointId(item));if(point&&map)map.panTo(new kakao.maps.LatLng(point.lat,point.lng));};
  window.refreshHomuchMapPoints=refreshHomuchMapPoints;
  window.focusHomuchMapRegion=focusRegion;
  start();
})();
