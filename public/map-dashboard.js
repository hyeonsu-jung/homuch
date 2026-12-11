(() => {
  const $ = selector => document.querySelector(selector);
  let map = null, overlays = [], currentPoints = [], requestId = 0, activeView = 'map', selectedBand = 'all', selectedRegionSort = 'ratio', mapRefreshTimer = null, lastBoundsKey = '';
  const area = () => $('#mapAreaFilter')?.value || 'all';
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money = value => Number(value) >= 10000 ? `${(Number(value)/10000).toFixed(1).replace(/\.0$/,'')}억` : `${Number(value||0).toLocaleString('ko-KR')}만원`;
  const priceLabel = value => { const v=Math.round(Number(value)||0); if(v<=0)return '—'; if(v<10000)return `${v.toLocaleString('ko-KR')}만`; const eok=Math.floor(v/10000),rest=v%10000; return `${eok}억${rest?` ${rest.toLocaleString('ko-KR')}`:''}`; };
  const shortDate = value => value?String(value).slice(5).replace('-','.'):'';
  let popupOverlay=null,selectedPointId='',budget=null,selectedPeakTab='drop';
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
    kakao.maps.event.addListener(map,'click',closePopup);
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
  function focusRegion(region,level=7) {
    if(!map||!region?.sigungu||!window.kakao?.maps?.services)return;
    new kakao.maps.services.Geocoder().addressSearch(`${region.sido} ${region.sigungu}`,(result,status)=>{
      if(status!==kakao.maps.services.Status.OK||!result?.[0])return;
      map.setLevel(level);map.setCenter(new kakao.maps.LatLng(Number(result[0].y),Number(result[0].x)));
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
      document.querySelectorAll('[data-popular-band]').forEach(item => {item.classList.toggle('active', item === button);item.setAttribute('aria-pressed', String(item === button));});
      renderPopular(state.rankings); refreshHomuchMapPoints();
    }));
    $('#popularSido')?.addEventListener('change', () => renderPopular(state.rankings));
    document.querySelectorAll('[data-peak-tab]').forEach(button=>button.addEventListener('click',()=>{selectedPeakTab=button.dataset.peakTab;document.querySelectorAll('[data-peak-tab]').forEach(item=>{item.classList.toggle('active',item===button);item.setAttribute('aria-pressed',String(item===button));});renderPeak(state.rankings);}));
    $('#peakList')?.addEventListener('click',event=>{const button=event.target.closest('[data-peak-index]');if(!button)return;const rows=state.rankings?.curation?.[selectedPeakTab==='drop'?'peakDrop':'peakRecovery']||[];openPoint(rows[Number(button.dataset.peakIndex)]);});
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
    $('#mapList')?.addEventListener('click', event => { const button=event.target.closest('[data-map-index]'); if(button){const item=currentPoints[Number(button.dataset.mapIndex)];document.querySelector('[data-map-view="map"]')?.click();setTimeout(()=>openPoint(item),60);} });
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
    // 이전 기준(누적 가격대)으로 만든 집계에는 새 구간이 없으므로 갱신 중임을 알립니다.
    if(data?.curation&&data.curation.popular84&&!data.curation.popular84[selectedBand]){list.innerHTML='<li class="curation-placeholder">가격 구간 기준으로 새로 집계하고 있습니다. 잠시 후 다시 확인해 주세요.</li>';return;}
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
      const content=document.createElement('button');content.type='button';
      if(item.cluster){content.className='price-map-pin map-cluster-pin';content.setAttribute('aria-label',`${item.name} ${item.count}개 단지`);content.innerHTML=`<span>${escape(item.name)}</span><b>${formatCount(item.count)}</b>`;}
      else{content.className=`complex-pin${pointId(item)===selectedPointId?' is-selected':''}${budget&&Number(item.amountManwon)>budget.maxPrice?' is-over-budget':''}`;content.dataset.pointId=pointId(item);content.setAttribute('aria-label',`${item.name} 최근 거래 ${priceLabel(item.amountManwon)}`);content.innerHTML=`<span class="complex-pin-name">${escape(item.name)}</span><span class="complex-pin-price">${escape(priceLabel(item.amountManwon))}</span>`;}
      content.addEventListener('click',()=>{if(item.cluster){map.setLevel(item.clusterLevel==='sigungu'?9:6,{anchor:position});map.panTo(position);}else openPoint(item);});
      const overlay=new kakao.maps.CustomOverlay({position,content,yAnchor:1,clickable:true,zIndex:item.cluster?2:pointId(item)===selectedPointId?40:3});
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
    focusPointOrCard(item);
    $('#previewTitle').textContent=item.name;$('#previewLocation').textContent=[item.sido,item.sigungu,item.dong].filter(Boolean).join(' ');$('#previewPrice').textContent=money(item.amountManwon);$('#previewChange').textContent='최근 실거래가';$('#previewSave').disabled=false;
    if(item.series)renderRankingChart(item.series);
  }
  const findPoint=item=>currentPoints.find(row=>!row.cluster&&pointId(row)===pointId(item))||currentPoints.find(row=>!row.cluster&&row.code===item.code&&row.name===item.name&&row.dong===item.dong);
  let focusRequest=0;
  // 단지를 고르면 지도에서 그 단지로 이동해 핀 위 팝업으로 보여줍니다.
  // 지금 화면에 핀이 없으면 단지 위치를 찾아 확대·이동한 뒤 핀이 그려지기를 기다려 팝업을 엽니다.
  async function focusPointOrCard(item){
    const request=++focusRequest;$('#mapSelectedCard').classList.add('hidden');
    let point=findPoint(item);
    if(point&&map){openPopup(point);revealMap();return;}
    if(!map){showSelectedCard(item);loadMapComplexDetails(item);return;}
    closePopup();
    const coords=Number.isFinite(Number(item.lat))&&Number.isFinite(Number(item.lng))?{lat:Number(item.lat),lng:Number(item.lng)}:await locateComplex(item);
    if(request!==focusRequest)return;
    if(!coords){showSelectedCard(item);loadMapComplexDetails(item);return;}
    if(activeView!=='map')$('[data-map-view="map"]')?.click();
    map.setLevel(4);map.setCenter(new kakao.maps.LatLng(coords.lat,coords.lng));revealMap();
    await refreshHomuchMapPoints();
    for(let i=0;i<20&&!(point=findPoint(item));i++){await new Promise(resolve=>setTimeout(resolve,150));if(request!==focusRequest)return;}
    if(request!==focusRequest)return;
    // 지도 자료에 없는 단지(최근 3개월 거래 없음 등)는 찾은 위치에 랭킹 정보로 팝업을 띄웁니다.
    openPopup(point||{...item,lat:coords.lat,lng:coords.lng});
  }
  const locateCache=new Map();
  function locateComplex(item){
    const key=pointId(item);if(locateCache.has(key))return locateCache.get(key);
    const promise=new Promise(resolve=>{
      if(!window.kakao?.maps?.services){resolve(null);return;}
      const places=new kakao.maps.services.Places(),query=[item.sigungu,item.dong,item.name].filter(Boolean).join(' ');
      places.keywordSearch(query,(result,status)=>{
        if(status!==kakao.maps.services.Status.OK||!result.length){resolve(null);return;}
        const best=result.find(place=>place.category_name?.includes('아파트'))||result[0];
        resolve({lat:Number(best.y),lng:Number(best.x)});
      },{size:5});
    });
    locateCache.set(key,promise);return promise;
  }
  // 모바일처럼 지도가 화면 밖에 있으면 지도가 보이도록 스크롤합니다.
  function revealMap(){const node=$('#kakaoMap');if(!node)return;const rect=node.getBoundingClientRect(),visible=Math.min(rect.bottom,innerHeight)-Math.max(rect.top,0);if(visible<rect.height*.6)node.scrollIntoView({behavior:'smooth',block:'center'});}
  function markSelectedPin(id){
    selectedPointId=id;
    overlays.forEach(overlay=>{const node=overlay.getContent();if(node?.dataset?.pointId){const on=node.dataset.pointId===id;node.classList.toggle('is-selected',on);overlay.setZIndex(on?40:3);}});
  }
  function closePopup(){if(popupOverlay){popupOverlay.setMap(null);popupOverlay=null;}markSelectedPin('');}
  // 핀 바로 위에 단지 요약 팝업을 띄웁니다(하단 카드 대신 지도 안에서 정보 확인).
  function openPopup(item){
    if(!map||!item)return;
    if(popupOverlay)popupOverlay.setMap(null);
    const position=new kakao.maps.LatLng(item.lat,item.lng),id=pointId(item);
    const favorite=state.favorites.some(saved=>savedId(saved)===savedId(item));
    const wrap=document.createElement('div');wrap.className='map-popup-wrap';
    const high=Number(item.maxAmountManwon)>0?item.maxAmountManwon:item.amountManwon;
    wrap.innerHTML=`<div class="map-popup" role="dialog" aria-label="${escape(item.name)} 단지 정보"><div class="map-popup-head"><strong>${escape(item.name)}</strong><button type="button" class="map-popup-icon" data-popup-save aria-pressed="${favorite}" aria-label="관심 단지 ${favorite?'해제':'등록'}">${favorite?'★':'☆'}</button><button type="button" class="map-popup-icon" data-popup-close aria-label="닫기">×</button></div><p class="map-popup-loc">${escape([item.sigungu,item.dong].filter(Boolean).join(' '))}</p><dl><div><dt>준공년도</dt><dd data-popup-build>확인 중</dd></div><div><dt>세대수</dt><dd data-popup-homes>확인 중</dd></div><div data-popup-extra hidden><dt>주차 · 난방</dt><dd data-popup-park></dd></div><div><dt>최근 3개월 최고가</dt><dd>${escape(priceLabel(high))}</dd></div><div><dt>최근 거래</dt><dd>${escape(priceLabel(item.amountManwon))}${item.date?` <small>${escape(shortDate(item.date))}</small>`:''}</dd></div></dl><p class="map-popup-near" data-popup-near hidden></p><button type="button" class="map-popup-cta" data-popup-open>단지 상세보기</button></div>`;
    ['mousedown','touchstart','pointerdown','dblclick','wheel'].forEach(type=>wrap.addEventListener(type,event=>event.stopPropagation(),{passive:true}));
    wrap.querySelector('[data-popup-close]').addEventListener('click',closePopup);
    wrap.querySelector('[data-popup-open]').addEventListener('click',()=>visitRankedComplex(item.code,item.name,item.dong,item.jibun));
    wrap.querySelector('[data-popup-save]').addEventListener('click',event=>{
      const record={code:item.code,sido:item.sido,sigungu:item.sigungu,name:item.name,dong:item.dong,jibun:item.jibun,lastSeenDate:item.date||'',lastSeenTradeIds:[],newCount:0,savedAt:new Date().toISOString()},sid=savedId(record),existing=state.favorites.some(saved=>savedId(saved)===sid);
      state.favorites=existing?state.favorites.filter(saved=>savedId(saved)!==sid):[{...record},...state.favorites].slice(0,20);persistSavedCollections();renderSavedCollections();
      const button=event.currentTarget;button.textContent=existing?'☆':'★';button.setAttribute('aria-pressed',String(!existing));button.setAttribute('aria-label',`관심 단지 ${existing?'등록':'해제'}`);
    });
    popupOverlay=new kakao.maps.CustomOverlay({position,content:wrap,yAnchor:1,zIndex:60,clickable:true});
    popupOverlay.setMap(map);markSelectedPin(id);
    // 팝업이 지도 위쪽에서 잘리지 않도록 핀을 화면 중앙보다 아래에 오도록 이동합니다.
    const projection=map.getProjection(),pinPoint=projection.containerPointFromCoords(position),height=$('#kakaoMap').clientHeight||480;
    const target=projection.coordsFromContainerPoint(new kakao.maps.Point(pinPoint.x,pinPoint.y-Math.min(140,height*.28)));
    map.panTo(target);
    fetchComplexDetails(item).then(data=>{if(!wrap.isConnected)return;wrap.querySelector('[data-popup-build]').textContent=Number(data.buildYear)>0?`${data.buildYear}년`:'정보 없음';wrap.querySelector('[data-popup-homes]').textContent=Number(data.households)>0?`${Number(data.households).toLocaleString('ko-KR')}세대`:'정보 없음';const park=[Number(data.parkingPerHousehold)>0&&`${Number(data.parkingPerHousehold).toFixed(2)}대/세대`,data.heating].filter(Boolean).join(' · ');if(park){wrap.querySelector('[data-popup-park]').textContent=park;wrap.querySelector('[data-popup-extra]').hidden=false;}const near=[data.nearby?.station&&`${data.nearby.station.name} 도보 ${data.nearby.station.walkMin}분`,data.nearby?.school&&`${data.nearby.school.name} 도보 ${data.nearby.school.walkMin}분`].filter(Boolean).join(' · ');if(near){const node=wrap.querySelector('[data-popup-near]');node.textContent=near;node.hidden=false;}});
  }
  const detailsCache=new Map();
  function fetchComplexDetails(item){
    const key=pointId(item);if(detailsCache.has(key))return detailsCache.get(key);
    const params=new URLSearchParams({code:item.code||item.region_code||'',name:item.name||'',dong:item.dong||'',jibun:item.jibun||'',buildYear:item.build_year||item.buildYear||''});if(Number.isFinite(Number(item.lat))&&Number.isFinite(Number(item.lng))&&item.lat){params.set('lat',item.lat);params.set('lng',item.lng);}
    const promise=fetch(`/api/map-complex?${params}`,{headers:{Accept:'application/json'}}).then(response=>parseApiJson(response,'단지 기본정보')).catch(()=>({buildYear:item.build_year||item.buildYear||null,households:null}));
    detailsCache.set(key,promise);return promise;
  }
  function showSelectedCard(item){
    if(!item)return;
    $('#mapSelectedCard').classList.remove('hidden');$('#mapSelectedCard').innerHTML=`<button type="button" class="map-selected-close" data-map-close aria-label="닫기">×</button><strong>${escape(item.name)} <small>· ${escape(item.dong||item.sigungu)}</small></strong><span>${escape(item.sido)} ${escape(item.sigungu)} · ${item.area?`${Number(item.area).toFixed(1)}㎡ · `:''}${priceLabel(item.amountManwon)} · 최근 ${escape(item.date||'')}</span><span class="map-basic-details" aria-live="polite">준공연도·세대수 확인 중</span><div><button type="button" data-map-save>☆ 관심 단지 등록</button><button type="button" data-map-open-details>거래 상세·차트 보기 ↗</button></div>`;
    $('#mapSelectedCard [data-map-save]').addEventListener('click',()=>{
      const record={code:item.code,sido:item.sido,sigungu:item.sigungu,name:item.name,dong:item.dong,jibun:item.jibun,lastSeenDate:item.date||'',lastSeenTradeIds:[],newCount:0,savedAt:new Date().toISOString()},id=savedId(record),existing=state.favorites.some(saved=>savedId(saved)===id);
      state.favorites=existing?state.favorites.filter(saved=>savedId(saved)!==id):[{...record},...state.favorites].slice(0,20);persistSavedCollections();renderSavedCollections();
    });
    $('#mapSelectedCard [data-map-close]').addEventListener('click',()=>$('#mapSelectedCard').classList.add('hidden'));
    $('#mapSelectedCard [data-map-open-details]').addEventListener('click',()=>visitRankedComplex(item.code,item.name,item.dong,item.jibun));
  }
  let detailsRequestId=0;
  async function loadMapComplexDetails(item){
    const id=++detailsRequestId,data=await fetchComplexDetails(item);if(id!==detailsRequestId)return;
    const target=$('#mapSelectedCard .map-basic-details');if(target)target.textContent=basicDetails(data.buildYear,data.households);
  }
  function handleViewToggle(event) {
    const button=event.target.closest('[data-map-view]');if(!button)return;
    activeView=button.dataset.mapView;document.querySelectorAll('[data-map-view]').forEach(item=>item.classList.toggle('active',item===button));
    $('#kakaoMap').classList.toggle('hidden',activeView!=='map');$('#mapList').classList.toggle('hidden',activeView!=='list');
    if(activeView==='map'&&map)map.relayout();
  }
  // 전고점 대비 하락률·회복률 랭킹(주간 집계에 포함).
  function renderPeak(data){
    const list=$('#peakList');if(!list)return;
    const cur=data?.curation;if(!cur)return;
    if(!cur.peakDrop){list.innerHTML='<li class="curation-placeholder">전고점 비교를 새로 집계하고 있습니다. 잠시 후 다시 확인해 주세요.</li>';return;}
    if(cur.peakSince&&$('#peakCaption'))$('#peakCaption').textContent=`${cur.peakSince.slice(0,4)}년 이후 최고가와 최근 30일 거래가 비교 · 같은 전용면적 기준`;
    const drop=selectedPeakTab==='drop',rows=(drop?cur.peakDrop:cur.peakRecovery)||[];
    list.innerHTML=rows.length?rows.slice(0,5).map((item,index)=>`<li><button type="button" data-peak-index="${index}"><span class="curation-rank">${index+1}</span><span class="curation-main"><strong>${escape(item.name)}</strong><small>${escape([item.sigungu,item.dong].filter(Boolean).join(' '))} · 전용 ${Math.round(item.area)}㎡</small></span><span class="curation-value">${drop?`<b class="peak-down">${item.changePercent}%</b>`:`<b class="peak-up">회복 ${Math.round(item.recoveryPercent)}%</b>`}<small>최고 ${escape(money(item.peakManwon))} → ${escape(money(item.amountManwon))}</small></span></button></li>`).join(''):'<li class="curation-placeholder">조건에 맞는 단지가 아직 없습니다.</li>';
  }
  // 예산 필터: 예산을 넘는 핀은 흐리게 표시하고, 지역·평형을 맞춰 지도를 이동합니다.
  function renderBudgetChip(){
    const toolbar=$('.map-toolbar');if(!toolbar)return;let chip=$('#mapBudgetChip');
    if(!budget){chip?.remove();return;}
    if(!chip){chip=document.createElement('button');chip.type='button';chip.id='mapBudgetChip';chip.className='map-budget-chip';chip.addEventListener('click',()=>{budget=null;renderBudgetChip();lastBoundsKey='';refreshHomuchMapPoints();});toolbar.append(chip);}
    chip.innerHTML=`예산 ${escape(money(budget.maxPrice))} 이하 강조 <span aria-hidden="true">×</span>`;chip.setAttribute('aria-label',`예산 ${money(budget.maxPrice)} 이하 강조 해제`);
  }
  window.setHomuchMapBudget=({maxPrice,area:areaId,region})=>{
    budget={maxPrice};const select=$('#mapAreaFilter');if(select&&[...select.options].some(option=>option.value===areaId))select.value=areaId;
    renderBudgetChip();if(activeView!=='map')$('[data-map-view="map"]')?.click();
    lastBoundsKey='';focusRegion(region,6);refreshHomuchMapPoints();
  };
  window.renderHomuchMapCurations=(data)=>{renderDistricts(data);renderPopular(data);renderPeak(data);const select=$('#popularSido');if(select&&select.options.length<=1&&state.regions?.length){[...new Set(state.regions.map(item=>item.sido))].sort().forEach(sido=>select.add(new Option(sido,sido)));}if(data?.ready)refreshHomuchMapPoints();};
  window.highlightHomuchMapComplex=(item,{user=false}={})=>{if(user)focusPointOrCard(item);};
  window.refreshHomuchMapPoints=refreshHomuchMapPoints;
  window.focusHomuchMapRegion=focusRegion;
  start();
})();
