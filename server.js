const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

loadEnv();
const PORT = Number(process.env.PORT || 3000);
const KEY = process.env.MOLIT_SERVICE_KEY || '';
const APT_INFO_KEY = process.env.KAPT_SERVICE_KEY || KEY;
const RENT_KEY = process.env.RENT_SERVICE_KEY || KEY;
const KAKAO_MAP_JS_KEY = process.env.KAKAO_MAP_JS_KEY || '';
const KAKAO_REST_API_KEY = process.env.KAKAO_REST_API_KEY || '';
const ENDPOINT = 'https://apis.data.go.kr/1613000/RTMSDataSvcAptTrade/getRTMSDataSvcAptTrade';
const RENT_ENDPOINT = 'https://apis.data.go.kr/1613000/RTMSDataSvcAptRent/getRTMSDataSvcAptRent';
const APT_LIST_ENDPOINT = 'https://apis.data.go.kr/1613000/AptListService4/getSigunguAptList4';
const APT_BASIS_ENDPOINT = 'https://apis.data.go.kr/1613000/AptBasisInfoServiceV5/getAphusBassInfoV5';
const APT_DETAIL_ENDPOINT = 'https://apis.data.go.kr/1613000/AptBasisInfoServiceV5/getAphusDtlInfoV5';
// 전고점 계산에 쓰는 과거 실거래 시작월(이 달부터의 최고가를 '전고점'으로 봅니다).
const PEAK_SINCE = '202001';
const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const CACHE_TABLE = process.env.SUPABASE_CACHE_TABLE || 'api_cache';
const MAP_TABLE = process.env.SUPABASE_MAP_TABLE || 'apartment_map_points';
const TX_DAILY_BUDGET = Number(process.env.MOLIT_DAILY_BUDGET || 8000);
const RENT_DAILY_BUDGET = Number(process.env.RENT_DAILY_BUDGET || 8000);
const KAPT_DAILY_BUDGET = Number(process.env.KAPT_DAILY_BUDGET || 4000);
const UPSTREAM_GAP_MS = Number(process.env.UPSTREAM_GAP_MS || 350);
const UPSTREAM_CONCURRENCY = Math.min(6,Math.max(1,Number(process.env.UPSTREAM_CONCURRENCY) || 5));
const ROOT = __dirname;
const REGIONS = require('./public/regions.json');
const MIME = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.txt':'text/plain; charset=utf-8' };
const cache = new Map();
const inFlight = new Map();
const dailyUsage = new Map();
let weeklyRankingRefresh = null;
let nationalComplexRefresh = null;
let nationalComplexError = '';
let nationalComplexRetryAt = 0;
let weeklyRankingError = '';
let weeklyRankingRetryAt = 0;
let mapGeocodeFailure = '';
let nationalMapRefresh = null;
const mapGeocodeInflight = new Map();
let upstreamActive = 0;
const upstreamSlotWaiters = [];
let upstreamStartQueue = Promise.resolve();
let lastUpstreamAt = 0;
const SEO_CITY_SLUGS = {'서울특별시':'seoul','부산광역시':'busan','대구광역시':'daegu','인천광역시':'incheon','광주광역시':'gwangju','대전광역시':'daejeon','울산광역시':'ulsan','세종특별자치시':'sejong','경기도':'gyeonggi','강원특별자치도':'gangwon','충청북도':'chungbuk','충청남도':'chungnam','전북특별자치도':'jeonbuk','전라남도':'jeonnam','경상북도':'gyeongbuk','경상남도':'gyeongnam','제주특별자치도':'jeju'};
const SEO_DISTRICT_SLUGS = {'종로구':'jongno','중구':'jung','용산구':'yongsan','성동구':'seongdong','광진구':'gwangjin','동대문구':'dongdaemun','중랑구':'jungnang','성북구':'seongbuk','강북구':'gangbuk','도봉구':'dobong','노원구':'nowon','은평구':'eunpyeong','서대문구':'seodaemun','마포구':'mapo','양천구':'yangcheon','강서구':'gangseo','구로구':'guro','금천구':'geumcheon','영등포구':'yeongdeungpo','동작구':'dongjak','관악구':'gwanak','서초구':'seocho','강남구':'gangnam','송파구':'songpa','강동구':'gangdong','성남시 분당구':'bundang','수원시 영통구':'yeongtong','부천시 원미구':'wonmi','해운대구':'haeundae','수영구':'suyeong'};

function cacheTtl(key) {
  if (key.startsWith('map:coordinates:v1:')||key.startsWith('map:coordinates:v2:')) return 365*24*60*60_000;
  if (key.startsWith('weekly-report:')) return 10*365*24*60*60_000;
  if (key.startsWith('transactions:') || key.startsWith('rents:')) {
    const prefix=key.startsWith('transactions:')?'transactions:':'rents:';
    const month = key.slice(prefix.length).split(':').at(-1);
    const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit'}).formatToParts(new Date()).map(part=>[part.type,part.value]));
    const now = new Date(Number(parts.year),Number(parts.month)-1,1);
    const currentMonth = `${parts.year}${parts.month}`;
    const last = new Date(now.getFullYear(),now.getMonth()-1,1);
    const lastMonth = `${last.getFullYear()}${String(last.getMonth()+1).padStart(2,'0')}`;
    // Current and previous month reports change infrequently; avoid a new MOLIT call every hour.
    if (month === currentMonth || month === lastMonth) return 6*60*60_000;
    // 6개월 지난 신고 자료는 거의 바뀌지 않으므로 오래 보관해 전고점 계산 때 API를 다시 부르지 않습니다.
    const old=new Date(now.getFullYear(),now.getMonth()-6,1),oldMonth=`${old.getFullYear()}${String(old.getMonth()+1).padStart(2,'0')}`;
    return month < oldMonth ? 90*24*60*60_000 : 7*24*60*60_000;
  }
  if (key.startsWith('apt-list:')) return 7*24*60*60_000;
  if (key.startsWith('apt-basis:')) return 7*24*60*60_000;
  if (key.startsWith('apt-detail:')||key.startsWith('complex-info:')||key.startsWith('peaks:')) return 30*24*60*60_000;
  if (key.startsWith('nearby:')) return 180*24*60*60_000;
  if (key.startsWith('rankings:weekly:')) return 30*24*60*60_000;
  return 24*60*60_000;
}
function romanizeHangul(value){
  const initials=['g','kk','n','d','tt','r','m','b','pp','s','ss','','j','jj','ch','k','t','p','h'];
  const vowels=['a','ae','ya','yae','eo','e','yeo','ye','o','wa','wae','oe','yo','u','weo','we','wi','yu','eu','ui','i'];
  const finals=['','g','kk','gs','n','nj','nh','d','l','lg','lm','lb','ls','lt','lp','lh','m','b','bs','s','ss','ng','j','ch','k','t','p','h'];
  return Array.from(String(value||'')).map(char=>{
    const code=char.codePointAt(0)-0xac00;if(code<0||code>11171)return char;
    return initials[Math.floor(code/588)]+vowels[Math.floor((code%588)/28)]+finals[code%28];
  }).join('');
}
function seoSlug(value,kind='complex'){
  const text=String(value||'').trim();
  if(kind==='city'&&SEO_CITY_SLUGS[text])return SEO_CITY_SLUGS[text];
  if(kind==='district'&&SEO_DISTRICT_SLUGS[text])return SEO_DISTRICT_SLUGS[text];
  let slug=romanizeHangul(text).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'');
  if(kind==='district')slug=slug.replace(/-(gu|si|gun)$/,'');
  return slug;
}
function regionSeoPath(region){return `/region/${seoSlug(region.sido,'city')}/${seoSlug(region.sigungu,'district')}`;}
function complexSeoPath(region,complex){return `/apt/${seoSlug(region.sido,'city')}/${seoSlug(region.sigungu,'district')}/${seoSlug(complex.name)}-${seoSlug(complex.dong)}-${seoSlug(complex.jibun)}`;}
function supabaseHeaders(extra={}) {
  return { apikey:SUPABASE_KEY,Authorization:`Bearer ${SUPABASE_KEY}`,'Content-Type':'application/json',...extra };
}
async function getCache(key) {
  const local=cache.get(key);
  if(local&&Date.now()-local.at<cacheTtl(key))return local.value;
  if (SUPABASE_URL && SUPABASE_KEY) {
    try {
      const url=new URL(`/rest/v1/${CACHE_TABLE}`,SUPABASE_URL);
      url.searchParams.set('select','payload,cached_at');url.searchParams.set('cache_key',`eq.${key}`);url.searchParams.set('limit','1');
      const response=await fetch(url,{headers:supabaseHeaders(),signal:AbortSignal.timeout(5000)});
      if(response.ok){
        const [row]=await response.json();
        if(row){const at=Date.parse(row.cached_at)||0;if(Date.now()-at<cacheTtl(key)){cache.set(key,{at,value:row.payload});return row.payload;}}
      }
    } catch(error){console.warn(`Supabase cache read failed (${key}): ${error.message}`);}
  }
  return undefined;
}
async function getStaleCache(key) {
  const local=cache.get(key);
  if(local)return local.value;
  if(SUPABASE_URL&&SUPABASE_KEY){
    try{
      const url=new URL(`/rest/v1/${CACHE_TABLE}`,SUPABASE_URL);
      url.searchParams.set('select','payload,cached_at');url.searchParams.set('cache_key',`eq.${key}`);url.searchParams.set('limit','1');
      const response=await fetch(url,{headers:supabaseHeaders(),signal:AbortSignal.timeout(5000)});
      if(response.ok){const [row]=await response.json();if(row){const at=Date.parse(row.cached_at)||0;cache.set(key,{at,value:row.payload});return row.payload;}}
    }catch(error){console.warn(`Supabase stale cache read failed (${key}): ${error.message}`);}
  }
  return undefined;
}
async function setCache(key,value) {
  const at=Date.now();cache.set(key,{at,value});
  if (SUPABASE_URL && SUPABASE_KEY) {
    try {
      const response=await fetch(`${SUPABASE_URL}/rest/v1/${CACHE_TABLE}`,{method:'POST',headers:supabaseHeaders({Prefer:'resolution=merge-duplicates,return=minimal'}),body:JSON.stringify({cache_key:key,payload:value,cached_at:new Date(at).toISOString()}),signal:AbortSignal.timeout(5000)});
      if(!response.ok)console.warn(`Supabase cache write failed (${response.status}): ${await response.text()}`);
    } catch(error){console.warn(`Supabase cache write failed (${key}): ${error.message}`);}
  }
}
async function getOrLoad(key,loader) {
  const cached=await getCache(key);if(cached!==undefined)return cached;
  if(inFlight.has(key))return inFlight.get(key);
  const pending=(async()=>{try{const value=await loader();await setCache(key,value);return value;}finally{inFlight.delete(key);}})();
  inFlight.set(key,pending);return pending;
}
function koreaDate(){return Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(part=>[part.type,part.value]));}
async function reserveDailyCall(bucket,budget) {
  if (SUPABASE_URL && SUPABASE_KEY) {
    try {
      const response=await fetch(`${SUPABASE_URL}/rest/v1/rpc/consume_api_call_limit`,{method:'POST',headers:supabaseHeaders(),body:JSON.stringify({p_bucket:bucket,p_daily_limit:budget}),signal:AbortSignal.timeout(5000)});
      if(response.ok){const count=Number(await response.json());if(count>budget)throw Object.assign(new Error('오늘 서버의 공공 API 보호 호출량에 도달했습니다. 내일 다시 시도해 주세요.'),{code:'DAILY_BUDGET'});return;}
      throw new Error(`Supabase 일일 호출량 RPC 오류 (${response.status})`);
    } catch(error) {
      if(error.code==='DAILY_BUDGET')throw error;
      console.warn(`Shared daily limiter unavailable; using process-local budget: ${error.message}`);
    }
  }
  const date=koreaDate(),key=`${bucket}:${date.year}-${date.month}-${date.day}`,used=dailyUsage.get(key)||0;
  if(used>=budget)throw Object.assign(new Error('오늘 서버의 공공 API 보호 호출량에 도달했습니다. 내일 다시 시도해 주세요.'),{code:'DAILY_BUDGET'});
  dailyUsage.set(key,used+1);
}
async function acquireUpstreamSlot(){
  if(upstreamActive<UPSTREAM_CONCURRENCY){upstreamActive++;return;}
  await new Promise(resolve=>upstreamSlotWaiters.push(resolve));
}
function releaseUpstreamSlot(){
  const next=upstreamSlotWaiters.shift();
  if(next)next();
  else upstreamActive--;
}
async function paceUpstreamStart(){
  let release;
  const previous=upstreamStartQueue;
  upstreamStartQueue=new Promise(resolve=>release=resolve);
  await previous;
  try {
    const wait=Math.max(0,UPSTREAM_GAP_MS-(Date.now()-lastUpstreamAt));
    if(wait)await new Promise(resolve=>setTimeout(resolve,wait));
    lastUpstreamAt=Date.now();
  } finally {release();}
}
// timeoutMs는 대기열을 통과해 실제로 요청을 보내는 시점부터 계산합니다.
// (대기 중에 타이머가 흐르면 전국 집계처럼 호출이 몰릴 때 뒤쪽 요청이 보내기도 전에 시간 초과됩니다.)
async function upstreamFetch(url,options,bucket,budget) {
  await acquireUpstreamSlot();
  try {
    await reserveDailyCall(bucket,budget);
    await paceUpstreamStart();
    const {timeoutMs,...rest}=options||{};
    return await fetch(url,timeoutMs?{...rest,signal:AbortSignal.timeout(timeoutMs)}:rest);
  } finally {releaseUpstreamSlot();}
}

function loadEnv() {
  try {
    for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][\w]*)\s*=\s*(.*?)\s*$/);
      if (m && !Object.hasOwn(process.env, m[1])) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  } catch {}
}
function decodeXml(s) {
  return s.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/&#x([\da-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16))).replace(/&amp;/g,'&');
}
function tag(xml, name) {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}\\s*>`, 'i');
  return xml.match(re)?.[1]?.trim() ?? '';
}
function parseItems(xml) {
  const resultCode = tag(xml, 'resultCode');
  const resultMsg = tag(xml, 'resultMsg');
  const headerCode = tag(xml, 'header').match(/<resultCode[^>]*>([\s\S]*?)<\/resultCode>/i)?.[1]?.trim();
  const headerMsg = tag(xml, 'header').match(/<resultMsg[^>]*>([\s\S]*?)<\/resultMsg>/i)?.[1]?.trim();
  const code = decodeXml(resultCode || headerCode || '');
  const message = decodeXml(resultMsg || headerMsg || '');
  // The MOLIT endpoint returns both 000 and 0000 for normal responses.
  if (code && !['00','000','0000'].includes(code)) throw new Error(mapApiError(code, message));
  if (!code && !/<(?:\\w+:)?body\\b/i.test(xml)) {
    throw new Error(mapApiError('응답 형식 오류', message || 'API 응답에서 결과 코드를 찾지 못했습니다.'));
  }
  const body = tag(xml,'body');
  const totalCount = Number(tag(body,'totalCount') || 0);
  const itemsNode = tag(body,'items') || body;
  const items = [...itemsNode.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item\s*>/gi)].map(([,part]) => {
    const row = {};
    for (const [,k,v] of part.matchAll(/<([\w:-]+)(?:\s[^>]*)?>([\s\S]*?)<\/\1\s*>/g)) row[k] = decodeXml(v.trim());
    return row;
  });
  return { items, totalCount };
}
function mapApiError(code, message) {
  if (['20','30','31','SERVICE_KEY_IS_NULL','SERVICE_KEY_IS_NOT_REGISTERED_ERROR','DEADLINE_HAS_EXPIRED_ERROR'].includes(code)) return '인증키를 확인해 주세요. 공공데이터포털 활용 신청 상태와 .env의 MOLIT_SERVICE_KEY 값을 확인하세요.';
  if (['22','LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR'].includes(code)) return 'API 일일 호출 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.';
  if (['23','LIMITED_NUMBER_OF_SERVICE_REQUESTS_PER_SECOND_EXCEEDS_ERROR'].includes(code)) return '짧은 시간에 요청이 많습니다. 잠시 후 다시 시도해 주세요.';
  if (['05','SERVICETIMEOUT_ERROR'].includes(code)) return '국토교통부 API 응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.';
  return `국토교통부 API 오류(${code || '확인 불가'}): ${message || '응답을 처리하지 못했습니다.'}`;
}
function field(row, ...names) {
  for (const name of names) {
    if (row[name] !== undefined && row[name] !== null) return String(row[name]).trim();
  }
  return '';
}
function normalize(row, region) {
  // The current API schema uses camelCase; older reference documents use Korean labels.
  const amountText = field(row, '거래금액', 'dealAmount');
  const amount = amountText ? Number(amountText.replace(/[ ,]/g,'')) : null; // API amount is in 만원.
  const areaText = field(row, '전용면적', 'excluUseAr');
  const area = areaText ? Number(areaText) : null;
  const year = field(row, '년', 'dealYear');
  const month = String(field(row, '월', 'dealMonth')).padStart(2,'0');
  const day = String(field(row, '일', 'dealDay')).padStart(2,'0');
  const date = `${year}-${month}-${day}`;
  const cancelType = field(row, '해제여부', 'cdealType').toUpperCase();
  const canceled = cancelType === 'Y' || cancelType === 'O';
  const cancelDate = field(row, '해제사유발생일', 'cdealDay');
  const dong = field(row, '법정동', 'umdNm');
  const jibun = field(row, '지번', 'jibun');
  const apartment = field(row, '아파트', 'aptNm');
  const floor = field(row, '층', 'floor');
  const tradeType = field(row, '거래유형', 'dealingGbn');
  const aptDong = field(row, '동', 'aptDong');
  const registryDate = field(row, '등기일자', 'rgstDate');
  const buildYear = field(row, '건축년도', 'buildYear');
  return {
    id: [region.code, date, apartment, dong, jibun, area, floor, amount, tradeType, cancelDate].join('|'),
    date, year, month, day, apartment, dong, jibun,
    location: [region.sido,region.sigungu,dong,jibun && `${jibun}번지`].filter(Boolean).join(' '),
    amountManwon: amount !== null && Number.isFinite(amount) ? amount : null,
    area: area !== null && Number.isFinite(area) ? area : null,
    floor, buildYear,
    type: tradeType, canceled, cancelDate,
    dongNumber: aptDong, registryDate,
    regionCode: field(row, '지역코드', 'sggCd') || region.code, raw: row
  };
}
function normalizeRent(row,region) {
  const amount=(...names)=>{const value=field(row,...names);if(!value)return 0;const parsed=Number(value.replace(/[ ,]/g,''));return Number.isFinite(parsed)?parsed:0;};
  const areaText=field(row,'전용면적','excluUseAr');
  const area=areaText?Number(areaText):null;
  const year=field(row,'년','dealYear');
  const month=String(field(row,'월','dealMonth')).padStart(2,'0');
  const day=String(field(row,'일','dealDay')).padStart(2,'0');
  const date=`${year}-${month}-${day}`;
  const apartment=field(row,'아파트','aptNm');
  const dong=field(row,'법정동','umdNm');
  const jibun=field(row,'지번','jibun');
  const depositManwon=amount('보증금액','deposit');
  const monthlyManwon=amount('월세금액','monthlyRent');
  const cancellation=field(row,'해제여부','cdealType').toUpperCase();
  const contractPeriod=field(row,'계약기간','contractTerm');
  const contractType=field(row,'계약구분','contractType');
  const renewalRight=field(row,'갱신요구권사용','useRRRight');
  return {
    id:[region.code,date,apartment,dong,jibun,area,depositManwon,monthlyManwon,contractPeriod,contractType,renewalRight].join('|'),
    date,year,month,day,apartment,dong,jibun,
    location:[region.sido,region.sigungu,dong,jibun&&`${jibun}번지`].filter(Boolean).join(' '),
    depositManwon,monthlyManwon,area:Number.isFinite(area)?area:null,
    floor:field(row,'층','floor'),buildYear:field(row,'건축년도','buildYear'),
    type:monthlyManwon>0?'월세':'전세',contractType,contractPeriod,
    renewalRight,previousDepositManwon:amount('종전계약보증금','preDeposit'),previousMonthlyManwon:amount('종전계약월세','preMonthlyRent'),
    canceled:cancellation==='Y'||cancellation==='O',regionCode:field(row,'지역코드','sggCd'),raw:row
  };
}
async function requestMonth(code, month) {
  const cacheKey = `transactions:${code}:${month}`;
  return getOrLoad(cacheKey,async()=>{
  let pageNo = 1, totalCount = Infinity;
  const rows = [];
  while (rows.length < totalCount) {
    const url = new URL(ENDPOINT);
    url.searchParams.set('serviceKey', KEY);
    url.searchParams.set('LAWD_CD', code);
    url.searchParams.set('DEAL_YMD', month);
    url.searchParams.set('pageNo', String(pageNo));
    url.searchParams.set('numOfRows', '1000');
    const response = await upstreamFetch(url, { timeoutMs: 20000, headers: { Accept: 'application/xml,text/xml' } },'molit',TX_DAILY_BUDGET);
    if (!response.ok) throw new Error(`국토교통부 API에 연결하지 못했습니다 (HTTP ${response.status}).`);
    const xml = await response.text();
    if (!/<(?:\w+:)?response\b/i.test(xml)) throw new Error('API가 XML 응답을 반환하지 않았습니다. 인증키와 호출 주소를 확인하세요.');
    const page = parseItems(xml);
    totalCount = page.totalCount;
    rows.push(...page.items);
    if (!page.items.length || rows.length >= totalCount) break;
    pageNo++;
    if (pageNo > 100) throw new Error('페이지 수가 예상보다 많아 조회를 중단했습니다. 기간을 줄여 주세요.');
  }
  return rows;
  });
}
async function requestRentMonth(code,month) {
  return getOrLoad(`rents:${code}:${month}`,async()=>{
    let pageNo=1,totalCount=Infinity;const rows=[];
    while(rows.length<totalCount){
      const url=new URL(RENT_ENDPOINT);
      url.searchParams.set('serviceKey',RENT_KEY);
      url.searchParams.set('LAWD_CD',code);
      url.searchParams.set('DEAL_YMD',month);
      url.searchParams.set('pageNo',String(pageNo));
      url.searchParams.set('numOfRows','1000');
      const response=await upstreamFetch(url,{timeoutMs:20000,headers:{Accept:'application/xml,text/xml'}},'rent',RENT_DAILY_BUDGET);
      if(!response.ok)throw new Error(`국토교통부 전월세 API에 연결하지 못했습니다 (HTTP ${response.status}).`);
      const xml=await response.text();
      if(!/<(?:\w+:)?response\b/i.test(xml))throw new Error('전월세 API 응답 형식이 올바르지 않습니다. 활용 신청과 인증키를 확인하세요.');
      let page;
      try{page=parseItems(xml);}catch(error){
        if(error.message?.includes('인증키'))throw new Error('공공데이터포털에서 국토교통부_아파트 전월세 실거래가 자료(15126474) 활용 신청·승인 후 인증키를 설정해 주세요.');
        throw error;
      }
      totalCount=page.totalCount;rows.push(...page.items);
      if(!page.items.length||rows.length>=totalCount)break;
      pageNo++;if(pageNo>100)throw new Error('전월세 자료 페이지가 너무 많습니다. 조회 기간을 줄여 주세요.');
    }
    return rows;
  });
}
function normalizedName(value) {
  return normalizeComplexSearch(value);
}
async function requestAptXml(endpoint, params) {
  const url = new URL(endpoint);
  url.searchParams.set('serviceKey', APT_INFO_KEY);
  for (const [key,value] of Object.entries(params)) url.searchParams.set(key,String(value));
  const response = await upstreamFetch(url,{timeoutMs:20000,headers:{Accept:'application/xml,text/xml'}},'kapt',KAPT_DAILY_BUDGET);
  const payload = await response.text();
  if (response.status === 403 || /SERVICE_KEY_IS_NOT_REGISTERED_ERROR|등록되지 않은 서비스키/i.test(payload)) {
    const error = new Error('세대수 조회를 위해 공공데이터포털에서 공동주택 단지 목록 및 기본 정보 API 활용 신청이 필요합니다.');
    error.code='KAPT_NOT_AUTHORIZED';
    throw error;
  }
  if (!response.ok) throw new Error(`공동주택 세대수 API HTTP 오류 (${response.status}).`);
  if (/^\s*\{/.test(payload)) {
    let data;
    try { data=JSON.parse(payload); } catch { throw new Error('공동주택 세대수 API JSON을 해석할 수 없습니다.'); }
    const envelope=data.response||data;
    const gatewayHeader=data.OpenAPI_ServiceResponse?.cmmMsgHeader;
    const header=envelope.header||gatewayHeader||{};
    const resultCode=String(header.resultCode||header.returnReasonCode||'');
    const resultMsg=String(header.resultMsg||header.errMsg||'');
    if(resultCode&&!['00','000','0000'].includes(resultCode)){
      if(['20','30','SERVICE_KEY_IS_NOT_REGISTERED_ERROR'].includes(resultCode)){
        const error=new Error('세대수 API 인증키의 활용 신청 또는 승인 상태를 확인해 주세요.');error.code='KAPT_NOT_AUTHORIZED';throw error;
      }
      throw new Error(`공동주택 세대수 API 오류 (${resultCode}): ${resultMsg||'응답을 처리하지 못했습니다.'}`);
    }
    const body=envelope.body||{};
    let listed=body.items?.item??body.items??body.item??[];
    if(!Array.isArray(listed))listed=listed?[listed]:[];
    return {items:listed,totalCount:Number(body.totalCount??body.total_count??listed.length)};
  }
  if (!/<(?:\w+:)?response\b/i.test(payload)) throw new Error('공동주택 세대수 API 응답 형식을 확인할 수 없습니다.');
  return parseItems(payload);
}
async function requestAptList(sigunguCode) {
  return getOrLoad(`apt-list:${sigunguCode}`,async()=>{
  const rows=[];let pageNo=1,totalCount=Infinity;
  while(rows.length<totalCount){
    const page=await requestAptXml(APT_LIST_ENDPOINT,{sigunguCode,pageNo,numOfRows:1000});
    rows.push(...page.items);totalCount=page.totalCount;
    if(!page.items.length||rows.length>=totalCount)break;
    pageNo++;
    if(pageNo>30)throw new Error('공동주택 단지 목록 페이지가 너무 많습니다.');
  }
  return rows;
  });
}
async function requestAptBasis(kaptCode) {
  return getOrLoad(`apt-basis:${kaptCode}`,async()=>{
    const result=await requestAptXml(APT_BASIS_ENDPOINT,{kaptCode});
    return result.items[0]||null;
  });
}
async function attachHouseholds(sigunguCode,items) {
  if(!items.length)return {status:'empty',message:''};
  const groups=new Map();
  for(const item of items){
    const key=[item.apartment,item.dong,item.jibun].join('|');
    if(!groups.has(key))groups.set(key,{key,name:item.apartment,dong:item.dong,jibun:item.jibun});
  }
  try{
    if(!APT_INFO_KEY)throw Object.assign(new Error('K-apt API 인증키가 설정되지 않았습니다.'),{code:'KAPT_NOT_AUTHORIZED'});
    const list=await requestAptList(sigunguCode);
    const matchesByGroup=new Map(),targets=new Map();
    for(const group of groups.values()){
      const name=normalizedName(group.name),dong=normalizedName(group.dong);
      if(!name)continue;
      const matches=list.filter(row=>normalizedName(field(row,'kaptName'))===name&&(!field(row,'as3')||normalizedName(field(row,'as3'))===dong));
      for(const match of matches){const code=field(match,'kaptCode');if(code)targets.set(code,match);}
      matchesByGroup.set(group.key,matches.map(row=>field(row,'kaptCode')).filter(Boolean));
    }
    const basis=new Map(),codes=[...targets.keys()];
    // Start cache reads together; upstreamFetch still applies the configured serial throttle on misses.
    for(let i=0;i<codes.length;i+=20){
      await Promise.all(codes.slice(i,i+20).map(async code=>basis.set(code,await requestAptBasis(code))));
    }
    let matchedGroups=0;
    for(const group of groups.values()){
      const codesForGroup=matchesByGroup.get(group.key)||[];
      const candidates=codesForGroup.map(code=>basis.get(code)).filter(Boolean);
      const jibun=normalizedName(group.jibun);
      let chosen=candidates.filter(info=>field(info,'kaptAddr')&&normalizedName(field(info,'kaptAddr')).includes(jibun));
      if(chosen.length!==1&&candidates.length===1)chosen=candidates;
      const info=chosen.length===1?chosen[0]:null;
      const countText=info?field(info,'kaptdaCnt','householdCount'):'';
      const count=countText?Number(countText.replace(/,/g,'')):NaN;
      group.households=Number.isFinite(count)?count:null;
      if(group.households!==null)matchedGroups++;
    }
    const byKey=new Map([...groups.values()].map(group=>[group.key,group.households]));
    for(const item of items)item.households=byKey.get([item.apartment,item.dong,item.jibun].join('|'))??null;
    return {status:matchedGroups?'available':'unmatched',message:matchedGroups?'세대수는 국토교통부 공동주택 기본정보 기준입니다.':'K-apt 등록 정보가 없거나 단지를 명확히 연결할 수 없는 경우 세대수를 표시하지 않습니다.'};
  }catch(error){
    for(const item of items)item.households=null;
    return {status:error.code==='KAPT_NOT_AUTHORIZED'?'authorization-required':'unavailable',message:error.message||'공동주택 세대수 정보를 불러오지 못했습니다.'};
  }
}
async function requestAptDetail(kaptCode) {
  return getOrLoad(`apt-detail:${kaptCode}`,async()=>{
    const result=await requestAptXml(APT_DETAIL_ENDPOINT,{kaptCode});
    return result.items[0]||null;
  });
}
const numberField=(row,...names)=>{const text=String(field(row,...names)||'').replace(/,/g,'');const value=Number(text);return text&&Number.isFinite(value)?value:null;};
// 단지 기본정보(준공년도·세대수·주차·난방). K-apt 목록에서 단지를 찾아 기본·상세 정보를 합치고 Supabase에 30일 캐시합니다.
async function resolveComplexInfo(region,{name,dong,jibun},tradeYear=''){
  const fallbackYear=/^\d{4}$/.test(String(tradeYear))?String(tradeYear):null;
  if(!APT_INFO_KEY)return {buildYear:fallbackYear,households:null,parkingTotal:null,parkingPerHousehold:null,heating:null,infoMessage:'공동주택 기본정보 API 키가 설정되지 않았습니다.'};
  const key=`complex-info:v1:${[region.code,normalizedName(name),normalizedName(dong),normalizedName(jibun)].join('|')}`;
  const info=await getOrLoad(key,async()=>{
    const list=await requestAptList(region.code),matches=list.filter(row=>normalizedName(field(row,'kaptName'))===normalizedName(name)&&(!field(row,'as3')||normalizedName(field(row,'as3'))===normalizedName(dong))),codes=matches.map(row=>field(row,'kaptCode')).filter(Boolean);
    const basic=[];for(let i=0;i<codes.length;i+=5){const rows=await Promise.all(codes.slice(i,i+5).map(async kaptCode=>({kaptCode,info:await requestAptBasis(kaptCode)})));basic.push(...rows.filter(row=>row.info));}
    const jibunKey=normalizedName(jibun);let chosen=basic.filter(row=>jibunKey&&field(row.info,'kaptAddr')&&normalizedName(field(row.info,'kaptAddr')).includes(jibunKey));if(chosen.length!==1&&basic.length===1)chosen=basic;
    if(chosen.length!==1)return {kaptCode:null,buildYear:null,households:null,parkingTotal:null,parkingPerHousehold:null,heating:null,infoMessage:basic.length?'단지 기본정보를 명확히 연결하지 못했습니다.':'등록된 공동주택 기본정보가 없습니다.'};
    const {kaptCode,info:base}=chosen[0];let detail=null;try{detail=await requestAptDetail(kaptCode);}catch(error){console.warn('K-apt detail failed:',kaptCode,error.message);}
    const households=numberField(base,'kaptdaCnt','householdCount'),used=String(field(base,'kaptUsedate','useDate')||'');
    const ground=detail?numberField(detail,'kaptdPcnt'):null,under=detail?numberField(detail,'kaptdPcntu'):null,parkingTotal=ground===null&&under===null?null:(ground||0)+(under||0);
    return {kaptCode,buildYear:/^\d{4}/.test(used)?used.slice(0,4):null,households,parkingTotal,parkingPerHousehold:parkingTotal&&households?Math.round(parkingTotal/households*100)/100:null,heating:String(field(base,'codeHeatNm')||'').trim()||null,infoMessage:null};
  });
  return {...info,buildYear:info.buildYear||fallbackYear};
}
// 가장 가까운 지하철역(SW8)과 초등학교(SC4). 카카오 로컬 카테고리 검색 결과를 단지별로 1회만 조회해 180일 캐시합니다.
const WALK_METERS_PER_MIN=67;
async function kakaoCategory(code,{lat,lng},radius,size=15){
  const endpoint=new URL('https://dapi.kakao.com/v2/local/search/category.json');
  endpoint.searchParams.set('category_group_code',code);endpoint.searchParams.set('x',String(lng));endpoint.searchParams.set('y',String(lat));endpoint.searchParams.set('radius',String(radius));endpoint.searchParams.set('sort','distance');endpoint.searchParams.set('size',String(size));
  const response=await fetch(endpoint,{headers:{Authorization:`KakaoAK ${KAKAO_REST_API_KEY}`},signal:AbortSignal.timeout(6000)});
  if(!response.ok)throw new Error(`카카오 카테고리 검색 오류 (HTTP ${response.status})`);
  return (await response.json()).documents||[];
}
async function getComplexNearby(region,{name,dong,jibun},coords){
  if(!KAKAO_REST_API_KEY)return null;
  const key=`nearby:v2:${[region.code,normalizedName(name),normalizedName(dong),normalizedName(jibun)].join('|')}`;
  const cached=await getCache(key);if(cached!==undefined)return cached;
  // 국내 좌표 범위를 벗어난 값은 버리고 단지명으로 좌표를 다시 찾습니다.
  const inKorea=point=>point&&Number(point.lat)>=33&&Number(point.lat)<=39&&Number(point.lng)>=124&&Number(point.lng)<=132;
  let point=inKorea(coords)?coords:await geocodeComplex({code:region.code,name,dong,jibun});
  if(!inKorea(point))return null;
  return getOrLoad(key,async()=>{
    const [stations,schools]=await Promise.all([kakaoCategory('SW8',point,2000,1),kakaoCategory('SC4',point,1500,15)]);
    // distance가 비어 있으면(좌표 미적용 응답) 결과를 쓰지 않습니다.
    const pick=place=>place&&place.distance!==''&&Number.isFinite(Number(place.distance))?{name:place.place_name,distance:Number(place.distance),walkMin:Math.max(1,Math.ceil(Number(place.distance)/WALK_METERS_PER_MIN))}:null;
    const school=schools.find(place=>/초등학교$/.test(String(place.place_name||'').trim())&&!/병설|유치원/.test(place.place_name));
    return {station:pick(stations[0]),school:pick(school),checkedAt:new Date().toISOString()};
  });
}
// 지역 단위 전고점 요약: PEAK_SINCE부터 6개월 전까지의 거래로 단지·전용면적(정수 ㎡)별 최고가와 그 이후 최저가를 계산해 30일 캐시합니다.
// 최근 6개월은 일반 조회 자료와 합쳐서 판단합니다.
function monthsFrom(startYm,endYm){const months=[];let y=Number(startYm.slice(0,4)),m=Number(startYm.slice(4));while(`${y}${String(m).padStart(2,'0')}`<=endYm){months.push(`${y}${String(m).padStart(2,'0')}`);if(++m===13){m=1;y++;}}return months;}
function peakHistoryEnd(){const recent=recentMonthRange(7);return recent[0];}
const areaKeyOf=area=>String(Math.round(Number(area)));
const peakComplexKey=item=>[normalizedName(item.apartment||item.name),normalizedName(item.dong),normalizedName(item.jibun)].join('|');
async function getRegionPeaks(code){
  return getOrLoad(`peaks:v1:${code}:${PEAK_SINCE}`,async()=>{
    const region=REGIONS.find(item=>item.code===code);if(!region)throw new Error('지역을 찾을 수 없습니다.');
    const months=monthsFrom(PEAK_SINCE,peakHistoryEnd()),stats={failed:0,stale:0,missing:0,lastError:''};
    const pages=await Promise.all(months.map(month=>requestMonthForRanking(code,month,stats)));
    if(stats.missing>months.length*.2)throw new Error(`전고점 원자료 부족: ${stats.missing}/${months.length}개월 (${stats.lastError})`);
    const groups=new Map();
    for(const row of pages.flat()){const item=normalize(row,region);if(item.canceled||!item.apartment||!Number.isFinite(item.amountManwon)||!Number.isFinite(item.area))continue;const key=`${peakComplexKey(item)}|${areaKeyOf(item.area)}`;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(item);}
    const peaks={};
    for(const [key,rows] of groups){rows.sort((a,b)=>a.date.localeCompare(b.date));let peak=rows[0],trough=null;for(const row of rows){if(row.amountManwon>=peak.amountManwon){peak=row;trough=null;}else if(!trough||row.amountManwon<trough.amountManwon)trough=row;}peaks[key]=[peak.amountManwon,peak.date,trough?trough.amountManwon:null,trough?trough.date:null];}
    return {since:PEAK_SINCE,until:months.at(-1),generatedAt:new Date().toISOString(),peaks};
  });
}
// 과거 요약(summary)과 최근 거래(rows, 날짜순 무관)를 합쳐 전고점·이후 저점·최근가를 계산합니다.
function combinePeak(summary,rows){
  const sorted=rows.filter(row=>Number.isFinite(row.amountManwon)).sort((a,b)=>a.date.localeCompare(b.date));if(!sorted.length)return null;
  const latest=sorted.at(-1);let peak=summary?{amount:summary[0],date:summary[1]}:null,trough=summary&&summary[2]!=null?{amount:summary[2],date:summary[3]}:null;
  for(const row of sorted.slice(0,-1)){if(!peak||row.amountManwon>=peak.amount){peak={amount:row.amountManwon,date:row.date};trough=null;}else if(!trough||row.amountManwon<trough.amount)trough={amount:row.amountManwon,date:row.date};}
  if(!peak)return null;
  const change=latest.amountManwon/peak.amount-1,recovery=trough&&trough.amount<peak.amount&&latest.amountManwon<peak.amount?Math.max(0,(latest.amountManwon-trough.amount)/(peak.amount-trough.amount)):null;
  return {latest,peak,trough,change,recovery,newHigh:latest.amountManwon>=peak.amount};
}
async function getComplexPeak(res,url){
  const code=String(url.searchParams.get('code')||''),name=String(url.searchParams.get('name')||''),dong=String(url.searchParams.get('dong')||''),jibun=String(url.searchParams.get('jibun')||'');
  if(!REGIONS.some(item=>item.code===code)||!name||name.length>100)return json(res,400,{error:'단지 정보를 확인할 수 없습니다.'});
  try{
    const summary=await getRegionPeaks(code),prefix=`${peakComplexKey({name,dong,jibun})}|`,areas={};
    for(const [key,value] of Object.entries(summary.peaks))if(key.startsWith(prefix))areas[key.slice(prefix.length)]=value;
    return json(res,200,{since:summary.since,until:summary.until,areas},'public, s-maxage=21600, stale-while-revalidate=86400');
  }catch(error){return json(res,503,{error:'전고점 자료를 준비하고 있습니다. 잠시 후 다시 시도해 주세요.',detail:error.message});}
}
function monthsBetween(from, to) {
  const [fy,fm] = from.split('-').map(Number), [ty,tm] = to.split('-').map(Number);
  if (!fy || !fm || !ty || !tm || from > to) throw new Error('조회 기간을 확인해 주세요.');
  const months=[];
  for(let y=fy,m=fm; y<ty || (y===ty && m<=tm); ){ months.push(`${y}${String(m).padStart(2,'0')}`); if(++m===13){m=1;y++;} }
  if(months.length>24) throw new Error('한 번에 조회할 수 있는 기간은 최대 24개월입니다.');
  return months;
}
function recentMonthRange(count){
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit'}).formatToParts(new Date()).map(part=>[part.type,part.value]));
  const end=new Date(Number(parts.year),Number(parts.month)-1,1),from=new Date(end.getFullYear(),end.getMonth()-(count-1),1);
  return monthsBetween(`${from.getFullYear()}-${String(from.getMonth()+1).padStart(2,'0')}`,`${end.getFullYear()}-${String(end.getMonth()+1).padStart(2,'0')}`);
}
function htmlEscape(value){return String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));}
function absoluteBase(req){const host=String(req.headers['x-forwarded-host']||req.headers.host||'homuch.com').split(',')[0].trim();return `${String(req.headers['x-forwarded-proto']||'https').split(',')[0].trim()}://${host}`;}
function renderSeoHtml(req,region,complexSlug,allItems,selection={}){
  const grouped=new Map();
  for(const item of allItems){const key=[item.apartment,item.dong,item.jibun].join('|');if(!grouped.has(key))grouped.set(key,{name:item.apartment||'(단지명 미제공)',dong:item.dong,jibun:item.jibun,items:[]});grouped.get(key).items.push(item);}
  const complexes=[...grouped.values()].sort((a,b)=>b.items.length-a.items.length||a.name.localeCompare(b.name,'ko'));
  const target=complexSlug?complexes.find(item=>complexSeoPath(region,item).split('/').at(-1)===complexSlug):null;
  const months=recentMonthRange(3).map(value=>`${value.slice(0,4)}년 ${Number(value.slice(4))}월`).join('–');
  const base=absoluteBase(req),targetPath=target?complexSeoPath(region,target):regionSeoPath(region);
  const title=target?`${target.name} 실거래가·시세 | ${region.sigungu} ${target.dong||''} 아파트 | 호머치`.replace(/\s+\|/g,' |'):`${region.sigungu} 아파트 실거래가·시세 (${region.sido}) | 호머치`;
  const desc=target?`${region.sido} ${region.sigungu} ${target.name}의 최근 실거래 ${target.items.length}건과 계약일·거래금액을 확인하세요.`:`${region.sido} ${region.sigungu} 아파트 매매 실거래가와 거래 많은 단지를 확인하세요.`;
  // 검색 결과에 보이는 설명: 최근 거래가·건수 같은 수치를 넣어 클릭할 이유를 보여줍니다.
  const metaDesc=(()=>{
    const valid=allItems.filter(item=>!item.canceled&&Number.isFinite(item.amountManwon));
    if(target){const rows=target.items.filter(item=>!item.canceled&&Number.isFinite(item.amountManwon)).sort((a,b)=>b.date.localeCompare(a.date)),latest=rows[0];
      return latest?`${region.sigungu} ${target.dong||''} ${target.name} 최근 실거래가 ${formatAmount(latest.amountManwon)}(${latest.date.slice(2).replace(/-/g,'.')}, 전용 ${Math.round(latest.area)}㎡). 최근 3개월 ${rows.length}건 거래와 평형별 시세, 전고점 대비 등락, 준공·세대수·주차 정보를 확인하세요.`.replace(/\s+/g,' '):desc;}
    if(!valid.length)return desc;
    const avg=Math.round(valid.reduce((sum,item)=>sum+item.amountManwon,0)/valid.length);
    return `${region.sido} ${region.sigungu} 최근 3개월 아파트 매매 ${valid.length.toLocaleString('ko-KR')}건, 평균 ${formatAmount(avg)}. 거래 많은 단지와 신고가, 단지별 실거래가·시세를 지도와 차트로 확인하세요.`;
  })();
  const top=target?target.items.filter(item=>!item.canceled).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,10):[];
  const complexLinks=complexes.slice(0,200).map(item=>`<li><a href="${complexSeoPath(region,item)}">${htmlEscape(item.name)} 실거래가</a><span>${item.items.length}건 · 최근 ${htmlEscape(item.items.reduce((latest,row)=>row.date>latest?row.date:latest,''))}</span></li>`).join('');
  const tradeRows=top.map(item=>`<li><time datetime="${htmlEscape(item.date)}">${htmlEscape(item.date)}</time><strong>${formatAmount(item.amountManwon)}</strong><span>${item.area?`${item.area.toFixed(2)}㎡`:''} · ${htmlEscape(item.floor||'층 정보 없음')}층</span></li>`).join('');
  const validItems=allItems.filter(item=>!item.canceled&&Number.isFinite(item.amountManwon)),average=validItems.length?Math.round(validItems.reduce((sum,item)=>sum+item.amountManwon,0)/validItems.length):null,complexCount=new Set(validItems.map(item=>[item.apartment,item.dong,item.jibun].join('|'))).size;
  const summary=`<div class="seo-summary"><div><strong>${validItems.length.toLocaleString('ko-KR')}</strong><span>최근 3개월 거래</span></div><div><strong>${complexCount.toLocaleString('ko-KR')}</strong><span>거래 단지</span></div><div><strong>${formatAmount(average)}</strong><span>평균 매매가</span></div></div>`;
  const seoContent=target?`<section class="seo-copy">${seoBreadcrumb(region,target)}<p class="eyebrow">${htmlEscape(region.sido)} ${htmlEscape(region.sigungu)} · 최근 3개월</p><h2>${htmlEscape(target.name)} 아파트 실거래가</h2><p>${htmlEscape(desc)} 자료 기간: ${htmlEscape(months)}. 거래 신고 시점과 해제 여부에 따라 실제 현황과 다를 수 있습니다.</p>${summary}${renderComplexNarrative(region,target,validItems,selection.extras)}${renderSeoComplexExtras(target,selection.extras)}${renderSeoCuration(selection.curationSnapshot)}<h3>최근 신고 거래</h3>${tradeRows?`<ul class="seo-trades">${tradeRows}</ul>`:'<p>선택한 기간에 공개된 거래가 없습니다.</p>'}${renderNeighborLinks(region,target,complexes)}<a class="seo-backlink" href="${regionSeoPath(region)}">${htmlEscape(region.sigungu)} 다른 단지 보기</a></section>`:`<section class="seo-copy">${seoBreadcrumb(region,null)}<p class="eyebrow">HOMUCH · ${htmlEscape(months)}</p><h2>${htmlEscape(region.sido)} ${htmlEscape(region.sigungu)} 아파트 실거래</h2><p>${htmlEscape(desc)} 최근 3개월에 신고된 거래와 거래 건수 기준 주요 단지를 제공합니다.</p>${summary}${renderRegionNarrative(region,validItems,complexes)}${renderSeoCuration(selection.curationSnapshot)}<h3>단지별 실거래가 (거래 많은 순)</h3>${complexLinks?`<ul class="seo-complex-links">${complexLinks}</ul>`:'<p>아직 공개된 최근 거래 자료가 없습니다.</p>'}</section>`;
  const bootstrap=JSON.stringify({code:region.code,complexName:target?.name||selection.name||null,complexDong:target?.dong||selection.dong||null}).replace(/</g,'\\u003c');
  const template=withRegionDirectory(fs.readFileSync(path.join(ROOT,'public','index.html'),'utf8'),region);
  const meta=`<link rel="canonical" href="${base}${targetPath}"><meta name="robots" content="index,follow"><script id="seoBootstrap" type="application/json">${bootstrap}</script>${seoJsonLd(region,target,selection.extras)}${breadcrumbJsonLd(base,region,target)}`;
  return template.replace(/<title>[\s\S]*?<\/title>/,`<title>${htmlEscape(title)}</title>`).replace(/<meta name="description" content="[^"]*">/,`<meta name="description" content="${htmlEscape(metaDesc)}">`).replace(/<meta property="og:title" content="[^"]*">/,`<meta property="og:title" content="${htmlEscape(title)}">`).replace(/<meta property="og:description" content="[^"]*">/,`<meta property="og:description" content="${htmlEscape(metaDesc)}">`).replace(/<meta property="og:url" content="[^"]*">/,`<meta property="og:url" content="${base}${targetPath}">`).replace(/<meta name="twitter:title" content="[^"]*">/,`<meta name="twitter:title" content="${htmlEscape(title)}">`).replace(/<meta name="twitter:description" content="[^"]*">/,`<meta name="twitter:description" content="${htmlEscape(metaDesc)}">`).replace('</head>',`${meta}</head>`).replace('<section id="seoLanding" class="seo-landing hidden"></section>',seoContent);
}
// 단지 페이지 SSR: 기본정보·주변 역/초등학교·전고점 대비를 초기 HTML에 넣고 구조화 데이터(JSON-LD)를 함께 출력합니다.
function renderSeoComplexExtras(target,extras){
  if(!target||!extras)return '';
  const {info,nearby,peak}=extras,parts=[];
  if(info?.buildYear)parts.push(['준공년도',`${info.buildYear}년`]);
  if(info?.households)parts.push(['총 세대수',`${Number(info.households).toLocaleString('ko-KR')}세대`]);
  if(info?.parkingPerHousehold)parts.push(['세대당 주차',`${info.parkingPerHousehold.toFixed(2)}대`]);
  if(info?.heating)parts.push(['난방방식',info.heating]);
  const near=[nearby?.station&&`${nearby.station.name} 도보 약 ${nearby.station.walkMin}분`,nearby?.school&&`${nearby.school.name} 도보 약 ${nearby.school.walkMin}분`].filter(Boolean).join(' · ');
  const peakText=peak?(peak.newHigh?`최근 거래가 ${formatAmount(peak.latest.amountManwon)}로 ${peak.since} 이후 최고가입니다.`:`전고점 대비 ${(peak.change*100).toFixed(1)}% (최고가 ${formatAmount(peak.peak.amount)} · ${peak.peak.date.slice(0,7).replace('-','.')}, 전용 ${peak.area}㎡ 기준)`):'';
  if(!parts.length&&!near&&!peakText)return '';
  return `<section class="seo-complex-info"><h3>단지 기본정보</h3>${parts.length?`<dl>${parts.map(([k,v])=>`<div><dt>${k}</dt><dd>${htmlEscape(v)}</dd></div>`).join('')}</dl>`:''}${near?`<p>주변: ${htmlEscape(near)} (직선거리 기준 추정)</p>`:''}${peakText?`<p>${htmlEscape(peakText)}</p>`:''}</section>`;
}
// 검색엔진과 이용자가 읽을 수 있도록 집계 수치를 문장으로 풀어 씁니다(페이지마다 내용이 달라지는 설명문).
const josa=(word,pair)=>{const code=String(word||'').trim().slice(-1).charCodeAt(0)-0xac00;const hasFinal=code>=0&&code<=11171&&code%28!==0;return `${word}${hasFinal?pair[0]:pair[1]}`;};
const pyeongPrice=row=>row.amountManwon/(row.area/3.3058);
function statsOf(rows){const amounts=rows.map(row=>row.amountManwon);return {count:rows.length,avg:Math.round(amounts.reduce((a,b)=>a+b,0)/amounts.length),max:Math.max(...amounts),min:Math.min(...amounts)};}
function renderComplexNarrative(region,target,regionItems,extras){
  const rows=target.items.filter(row=>!row.canceled&&Number.isFinite(row.amountManwon)&&Number.isFinite(row.area)&&row.area>0);
  const info=extras?.info||{},sentences=[];
  const facts=[info.buildYear&&`${info.buildYear}년 준공`,info.households&&`총 ${Number(info.households).toLocaleString('ko-KR')}세대`].filter(Boolean).join(', ');
  sentences.push(`${josa(target.name,['은','는'])} ${region.sido} ${region.sigungu} ${[target.dong,target.jibun].filter(Boolean).join(' ')}에 있는 ${facts?`${facts} 규모의 `:''}아파트입니다.`);
  if(info.heating||info.parkingPerHousehold)sentences.push(`${[info.heating&&`난방은 ${info.heating}`,info.parkingPerHousehold&&`주차는 세대당 ${Number(info.parkingPerHousehold).toFixed(2)}대`].filter(Boolean).join(', ')}입니다.`);
  if(rows.length){
    const byArea=new Map();for(const row of rows){const key=Math.round(row.area);byArea.set(key,[...(byArea.get(key)||[]),row]);}
    const [mainArea,mainRows]=[...byArea.entries()].sort((a,b)=>b[1].length-a[1].length)[0],st=statsOf(mainRows);
    sentences.push(`최근 3개월 동안 신고된 매매는 ${rows.length}건이며, 거래가 가장 많은 전용 ${mainArea}㎡는 ${st.count}건${st.count>1?`, 평균 ${formatAmount(st.avg)}(최고 ${formatAmount(st.max)}, 최저 ${formatAmount(st.min)})`:` ${formatAmount(st.avg)}`}에 거래됐습니다.`);
    const latest=[...rows].sort((a,b)=>b.date.localeCompare(a.date))[0];
    sentences.push(`가장 최근 거래는 ${latest.date.replace(/^(\d{4})-(\d{2})-(\d{2})$/,(m,y,mo,d)=>`${y}년 ${Number(mo)}월 ${Number(d)}일`)} 전용 ${latest.area.toFixed(2)}㎡${latest.floor?` ${latest.floor}층`:''} ${formatAmount(latest.amountManwon)}입니다.`);
    const regionRows=regionItems.filter(row=>Number.isFinite(row.area)&&row.area>0);
    if(regionRows.length>=10){
      const own=rows.reduce((sum,row)=>sum+pyeongPrice(row),0)/rows.length,area=regionRows.reduce((sum,row)=>sum+pyeongPrice(row),0)/regionRows.length,diff=Math.round((own/area-1)*100);
      sentences.push(`평당가(전용 기준)는 약 ${Math.round(own).toLocaleString('ko-KR')}만원으로 ${region.sigungu} 평균 ${Math.round(area).toLocaleString('ko-KR')}만원${Math.abs(diff)<3?'과 비슷한 수준입니다.':`보다 ${Math.abs(diff)}% ${diff>0?'높습니다':'낮습니다'}.`}`);
    }
  }
  const near=extras?.nearby;
  if(near?.station||near?.school)sentences.push(`${[near.station&&`가장 가까운 지하철역은 ${near.station.name}(직선 약 ${near.station.distance.toLocaleString('ko-KR')}m)`,near.school&&`초등학교는 ${near.school.name}(약 ${near.school.distance.toLocaleString('ko-KR')}m)`].filter(Boolean).join(', ')}입니다.`);
  const peak=extras?.peak;
  if(peak)sentences.push(peak.newHigh?`전용 ${peak.area}㎡ 최근 거래는 ${peak.since} 이후 최고가입니다.`:`전용 ${peak.area}㎡ 기준 ${peak.since} 이후 최고가는 ${formatAmount(peak.peak.amount)}(${peak.peak.date.slice(0,7).replace('-','년 ')}월)이며, 최근 거래가는 이보다 ${Math.abs(peak.change*100).toFixed(1)}% ${peak.change<0?'낮습니다':'높습니다'}.`);
  return `<section class="seo-narrative"><h3>${htmlEscape(target.name)} 시세 요약</h3><p>${htmlEscape(sentences.join(' '))}</p></section>`;
}
function renderNeighborLinks(region,target,complexes){
  const same=complexes.filter(item=>item!==target&&item.dong&&item.dong===target.dong).slice(0,8);
  if(!same.length)return '';
  return `<section class="seo-neighbors"><h3>${htmlEscape(target.dong)} 다른 아파트 실거래가</h3><ul class="seo-complex-links">${same.map(item=>`<li><a href="${complexSeoPath(region,item)}">${htmlEscape(item.name)} 실거래가</a><span>최근 3개월 ${item.items.length}건</span></li>`).join('')}</ul></section>`;
}
function renderRegionNarrative(region,validItems,complexes){
  if(!validItems.length)return '';
  const st=statsOf(validItems),sentences=[];
  const complexCount=new Set(validItems.map(item=>[item.apartment,item.dong,item.jibun].join('|'))).size;
  sentences.push(`${region.sido} ${region.sigungu}에서는 최근 3개월 동안 아파트 매매 ${st.count.toLocaleString('ko-KR')}건이 ${complexCount.toLocaleString('ko-KR')}개 단지에서 신고됐고, 평균 매매가는 ${formatAmount(st.avg)}입니다.`);
  const mid=validItems.filter(item=>item.area>=80&&item.area<90);
  if(mid.length>=3)sentences.push(`국민평형으로 불리는 전용 84㎡대(80~90㎡)는 ${mid.length}건, 평균 ${formatAmount(statsOf(mid).avg)}에 거래됐습니다.`);
  const dongs=new Map();for(const item of validItems)if(item.dong)dongs.set(item.dong,(dongs.get(item.dong)||0)+1);
  const topDongs=[...dongs.entries()].sort((a,b)=>b[1]-a[1]).slice(0,3);
  if(topDongs.length)sentences.push(`거래가 많은 법정동은 ${topDongs.map(([dong,count])=>`${dong}(${count}건)`).join(', ')}입니다.`);
  const top=[...validItems].sort((a,b)=>b.amountManwon-a.amountManwon)[0];
  if(top)sentences.push(`이 기간 가장 높은 거래는 ${top.apartment} 전용 ${Math.round(top.area)}㎡ ${formatAmount(top.amountManwon)}(${top.date})입니다.`);
  const months=new Map();for(const item of validItems){const ym=item.date.slice(0,7);months.set(ym,(months.get(ym)||0)+1);}
  const series=[...months.entries()].sort((a,b)=>a[0].localeCompare(b[0]));
  if(series.length>=2)sentences.push(`월별 신고 건수는 ${series.map(([ym,count])=>`${Number(ym.slice(5))}월 ${count}건`).join(' → ')}입니다(최근 달은 신고 기한이 남아 늘어날 수 있습니다).`);
  if(complexes[0])sentences.push(`거래가 가장 활발한 단지는 ${complexes[0].name}(${complexes[0].items.length}건)입니다.`);
  return `<section class="seo-narrative"><h3>${htmlEscape(region.sigungu)} 아파트 시장 요약</h3><p>${htmlEscape(sentences.join(' '))}</p></section>`;
}
function breadcrumbJsonLd(base,region,target){
  const items=[{name:'호머치',item:`${base}/`},{name:`${region.sido} ${region.sigungu}`,item:`${base}${regionSeoPath(region)}`}];
  if(target)items.push({name:`${target.name} 실거래가`,item:`${base}${complexSeoPath(region,target)}`});
  return `<script type="application/ld+json">${JSON.stringify({'@context':'https://schema.org','@type':'BreadcrumbList',itemListElement:items.map((entry,index)=>({'@type':'ListItem',position:index+1,...entry}))}).replace(/</g,'\\u003c')}</script>`;
}
function seoBreadcrumb(region,target){return `<nav class="seo-breadcrumb" aria-label="현재 위치"><a href="/">홈</a><span aria-hidden="true">›</span><a href="${regionSeoPath(region)}">${htmlEscape(region.sido)} ${htmlEscape(region.sigungu)}</a>${target?`<span aria-hidden="true">›</span><span aria-current="page">${htmlEscape(target.name)}</span>`:''}</nav>`;}
function seoJsonLd(region,target,extras){
  if(!target)return '';
  const data={'@context':'https://schema.org','@type':'Residence',name:target.name,address:{'@type':'PostalAddress',addressCountry:'KR',addressRegion:region.sido,addressLocality:region.sigungu,streetAddress:[target.dong,target.jibun].filter(Boolean).join(' ')}};
  if(extras?.info?.households)data.numberOfAccommodationUnits=extras.info.households;
  if(extras?.info?.buildYear)data.yearBuilt=Number(extras.info.buildYear);
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g,'\\u003c')}</script>`;
}
function formatAmount(value){if(value==null)return '—';const amount=Number(value);return amount>=10000?`${new Intl.NumberFormat('ko-KR',{maximumFractionDigits:1}).format(Math.round(amount/1000)/10)}억`:`${new Intl.NumberFormat('ko-KR').format(amount)}만원`;}
function renderSeoCuration(snapshot){
  const districts=snapshot?.curation?.regionHighlightsByRatio||[],popular=snapshot?.curation?.popular84?.all||snapshot?.curation?.popular84?.['20down']||[];
  if(!districts.length&&!popular.length)return '';
  return `<section class="seo-curation"><h3>최근 아파트 흐름</h3>${districts.length?`<p>신고가 집중 지역: ${districts.slice(0,3).map(item=>`${htmlEscape(item.sigungu)} ${Math.round(item.ratio*100)}%`).join(' · ')}</p>`:''}${popular.length?`<p>84㎡ 인기 단지: ${popular.slice(0,3).map(item=>`${htmlEscape(item.name)} (${item.count}건)`).join(' · ')}</p>`:''}</section>`;
}
// SSR이 느려지지 않도록 각 조회는 최대 3.5초만 기다리고, 전고점 요약은 캐시에 있을 때만 씁니다(없으면 백그라운드로 준비).
// 사이트맵으로 검색엔진이 단지 페이지를 대량 수집해도 공공 API 일일 한도를 다 쓰지 않도록,
// 페이지 렌더링이 새로 일으키는 조회 수를 하루 단위로 제한합니다(이용자 화면의 조회는 제한하지 않음).
const SEO_DAILY_ALLOWANCE={kapt:Number(process.env.SEO_KAPT_DAILY||600),peaks:Number(process.env.SEO_PEAK_REGIONS_DAILY||25)};
const seoAllowanceUsed={day:'',kapt:0,peaks:0};
function takeSeoAllowance(kind){const day=new Date().toISOString().slice(0,10);if(seoAllowanceUsed.day!==day)Object.assign(seoAllowanceUsed,{day,kapt:0,peaks:0});if(seoAllowanceUsed[kind]>=SEO_DAILY_ALLOWANCE[kind])return false;seoAllowanceUsed[kind]++;return true;}
let seoPeakBuild=Promise.resolve();
async function loadSeoComplexExtras(region,item,items){
  const ref={name:item.apartment,dong:item.dong,jibun:item.jibun},within=(promise)=>Promise.race([promise.catch(()=>null),new Promise(resolve=>setTimeout(()=>resolve(null),3500))]);
  const peakKey=`peaks:v1:${region.code}:${PEAK_SINCE}`,infoKey=`complex-info:v1:${[region.code,normalizedName(ref.name),normalizedName(ref.dong),normalizedName(ref.jibun)].join('|')}`;
  const cachedInfo=await getCache(infoKey).catch(()=>undefined);
  const infoPromise=cachedInfo!==undefined||takeSeoAllowance('kapt')?resolveComplexInfo(region,ref,item.buildYear):Promise.resolve(null);
  const [info,nearby,summary]=await Promise.all([within(infoPromise),within(getComplexNearby(region,ref,null)),getCache(peakKey).catch(()=>undefined)]);
  // 전고점 요약이 없는 지역은 하루 정해진 수만큼, 한 번에 한 지역씩 백그라운드로 준비합니다.
  if(summary===undefined&&takeSeoAllowance('peaks'))seoPeakBuild=seoPeakBuild.then(()=>getRegionPeaks(region.code)).catch(error=>console.warn('Background peak build failed:',region.code,error.message));
  let peak=null;
  const rows=items.filter(row=>!row.canceled&&row.apartment===item.apartment&&row.dong===item.dong&&row.jibun===item.jibun&&Number.isFinite(row.area));
  const latest=[...rows].sort((a,b)=>b.date.localeCompare(a.date))[0];
  if(summary&&latest){const area=areaKeyOf(latest.area),result=combinePeak(summary.peaks[`${peakComplexKey(latest)}|${area}`],rows.filter(row=>areaKeyOf(row.area)===area));if(result)peak={...result,area,since:`${summary.since.slice(0,4)}년`};}
  return {info,nearby,peak};
}
async function getSeoPage(req,res,url){
  const sidoSlug=url.searchParams.get('sido')||'',sigunguSlug=url.searchParams.get('sigungu')||'',complexSlug=url.searchParams.get('complexSlug')||'',complexName=url.searchParams.get('complex')||'',complexDong=url.searchParams.get('dong')||'';
  const region=REGIONS.find(item=>seoSlug(item.sido,'city')===sidoSlug&&seoSlug(item.sigungu,'district')===sigunguSlug);
  if(!region)return json(res,404,{error:'지역 페이지를 찾을 수 없습니다.'});
  try{
    const months=recentMonthRange(3),batches=await Promise.all(months.map(month=>requestMonth(region.code,month)));
    const items=batches.flat().map(row=>normalize(row,region));
    const complex=complexSlug?items.find(item=>complexSeoPath(region,{name:item.apartment,dong:item.dong,jibun:item.jibun}).split('/').at(-1)===complexSlug):null;
    if(complexSlug&&!complex)return json(res,404,{error:'단지 페이지를 찾을 수 없습니다.'});
    // /region links carry a Korean complex name, while /apt links carry a slug.
    // Resolve the former against the fetched rows so a selected complex can render
    // as its own page without interpreting its name as a slug.
    const selected=complexName?items.find(item=>normalizeComplexSearch(item.apartment)===normalizeComplexSearch(complexName)&&(!complexDong||item.dong===complexDong)):null;
    const selectedSlug=selected?complexSeoPath(region,{name:selected.apartment,dong:selected.dong,jibun:selected.jibun}).split('/').at(-1):'';
    const curationSnapshot=await getCache('rankings:weekly:v4')||await getCache('rankings:weekly:v3')||await getStaleCache('rankings:weekly:v3');
    const targetItem=complex||selected;
    const extras=targetItem?await loadSeoComplexExtras(region,targetItem,items):null;
    const body=renderSeoHtml(req,region,complexSlug||selectedSlug,items,{name:complexName,dong:complexDong,curationSnapshot,extras});
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'public, s-maxage=3600, stale-while-revalidate=86400'});res.end(body);
  }catch(error){json(res,error.name==='TimeoutError'?504:502,{error:error.message||'페이지 자료를 불러오지 못했습니다.'});}
}
const RANKING_REGION_CODES=['11170','11200','11440','11650','11680','11710','26350','28185','30200','41135','41290'];
function normalizeComplexSearch(value){return String(value||'').normalize('NFKC').toLocaleLowerCase('ko').replace(/[\s\p{P}\p{S}\p{Cf}]/gu,'');}
// 주간 집계용: 한 지역·월 호출이 실패해도 전체 집계를 버리지 않고, 예전에 받아 둔 자료(만료 캐시)로 대신합니다.
async function requestMonthForRanking(code,month,stats){
  try{return await requestMonth(code,month);}
  catch(error){
    stats.failed++;stats.lastError=error.message;
    const stale=await getStaleCache(`transactions:${code}:${month}`);
    if(Array.isArray(stale)){stats.stale++;return stale;}
    stats.missing++;return [];
  }
}
async function buildWeeklyRankings(){
  const fetchStats={failed:0,stale:0,missing:0,lastError:''},extraStats={failed:0,stale:0,missing:0,lastError:''};
  const regions=REGIONS.filter(region=>RANKING_REGION_CODES.includes(region.code)),months=recentMonthRange(6),since=new Date(Date.now()-7*86400_000).toISOString().slice(0,10);
  const datasets=await Promise.all(regions.map(async region=>{
    const pages=await Promise.all(months.map(month=>requestMonthForRanking(region.code,month,fetchStats)));
    return {region,items:pages.flat().map(row=>normalize(row,region)).filter(item=>!item.canceled&&Number.isFinite(item.amountManwon)&&Number.isFinite(item.area)&&item.area>0)};
  }));
  // 핵심 랭킹 지역 자료가 절반 넘게 비면 잘못된 순위가 나오므로 이번 집계는 포기하고 이전 집계를 유지합니다.
  if(fetchStats.missing>regions.length*months.length/2)throw new Error(`랭킹 원자료 부족: ${fetchStats.missing}/${regions.length*months.length}개월 (${fetchStats.lastError})`);
  const areaGroups=new Map(),volumes=new Map();
  for(const {region,items} of datasets)for(const item of items){
    const complexKeyValue=[region.code,item.apartment,item.dong,item.jibun].join('|'),areaKey=`${complexKeyValue}|${item.area.toFixed(2)}`;
    if(!areaGroups.has(areaKey))areaGroups.set(areaKey,{region,rows:[],item});areaGroups.get(areaKey).rows.push(item);
    if(item.date>=since){if(!volumes.has(complexKeyValue))volumes.set(complexKeyValue,{region,item,count:0,amountManwon:item.amountManwon,date:item.date});const volume=volumes.get(complexKeyValue);volume.count++;if(item.date>volume.date){volume.date=item.date;volume.amountManwon=item.amountManwon;}}
  }
  const rankings={high:[],low:[],drop:[],volume:[]};
  for(const group of areaGroups.values()){
    const rows=group.rows.sort((a,b)=>a.date.localeCompare(b.date)),high=Math.max(...rows.map(item=>item.amountManwon)),low=Math.min(...rows.map(item=>item.amountManwon));
    const series=months.map(month=>{const monthRows=rows.filter(item=>item.date.startsWith(`${month.slice(0,4)}-${month.slice(4)}-`));return {month,count:monthRows.length,average:monthRows.length?monthRows.reduce((sum,item)=>sum+item.amountManwon,0)/monthRows.length:null};});
    for(let i=0;i<rows.length;i++){
      const item=rows[i];if(item.date<since)continue;
      const previous=i>0?rows[i-1]:null,changeManwon=previous?item.amountManwon-previous.amountManwon:null,changePercent=previous?.amountManwon?100*changeManwon/previous.amountManwon:null;
      const base={code:group.region.code,sido:group.region.sido,sigungu:group.region.sigungu,name:item.apartment,dong:item.dong,jibun:item.jibun,date:item.date,amountManwon:item.amountManwon,area:item.area,value:formatAmount(item.amountManwon),series,changeManwon,changePercent};
      if(rows.length>1&&item.amountManwon===high)rankings.high.push(base);
      if(rows.length>1&&item.amountManwon===low)rankings.low.push(base);
      if(previous?.amountManwon>0&&changePercent<=-5)rankings.drop.push({...base,changePercent,value:`${changePercent.toFixed(1)}%`});
    }
  }
  for(const volume of volumes.values()){
    const group=areaGroups.get(`${[volume.region.code,volume.item.apartment,volume.item.dong,volume.item.jibun].join('|')}|${volume.item.area.toFixed(2)}`);
    rankings.volume.push({code:volume.region.code,sido:volume.region.sido,sigungu:volume.region.sigungu,name:volume.item.apartment,dong:volume.item.dong,jibun:volume.item.jibun,date:volume.date,amountManwon:volume.amountManwon,area:volume.item.area,count:volume.count,value:`${volume.count}건`,series:group?months.map(month=>{const monthRows=group.rows.filter(item=>item.date.startsWith(`${month.slice(0,4)}-${month.slice(4)}-`));return {month,count:monthRows.length,average:monthRows.length?monthRows.reduce((sum,item)=>sum+item.amountManwon,0)/monthRows.length:null};}):[]});
  }
  rankings.high.sort((a,b)=>b.amountManwon-a.amountManwon);rankings.low.sort((a,b)=>a.amountManwon-b.amountManwon);rankings.drop.sort((a,b)=>a.changePercent-b.changePercent);rankings.volume.sort((a,b)=>b.count-a.count);
  for(const key of Object.keys(rankings)){
    const seen=new Set();rankings[key]=rankings[key].filter(item=>{const id=[item.code,item.name,item.dong,item.jibun].join('|');if(seen.has(id))return false;seen.add(id);return true;}).slice(0,10);
  }
  const monthSince=recentMonthRange(3).map(month=>`${month.slice(0,4)}-${month.slice(4)}`);
  const lastMonthSince=new Date(Date.now()-30*86400_000).toISOString().slice(0,10);
  const districtStats=new Map(),popularGroups=new Map();
  for(const {region,items} of datasets){
    const districtKey=[region.sido,region.sigungu].join('|');
    const groups=new Map();
    for(const item of items){
      const areaKey=[item.apartment,item.dong,item.jibun,Math.round(item.area/3)*3].join('|');
      if(!groups.has(areaKey))groups.set(areaKey,[]);groups.get(areaKey).push(item);
    }
    for(const rows of groups.values()){
      const recent=rows.filter(item=>item.date>=lastMonthSince);if(!recent.length)continue;
      if(!districtStats.has(districtKey))districtStats.set(districtKey,{sido:region.sido,sigungu:region.sigungu,region:region.code,total:0,high:0});
      const district=districtStats.get(districtKey),peak=Math.max(...rows.map(item=>item.amountManwon));
      district.total+=recent.length;district.high+=recent.filter(item=>item.amountManwon>=peak).length;
    }
  }
  const rankedRegionCodes=new Set(regions.map(region=>region.code));
  const extraPopularRegions=REGIONS.filter(region=>!rankedRegionCodes.has(region.code));
  console.log(`Nationwide 84sqm popularity refresh started: ${extraPopularRegions.length} additional regions; ${monthSince.length} months.`);
  const extraPopularDatasets=await Promise.all(extraPopularRegions.map(async region=>{
    const pages=await Promise.all(monthSince.map(month=>requestMonthForRanking(region.code,month.replace('-',''),extraStats)));
    const items=pages.flat().map(row=>normalize(row,region)).filter(item=>!item.canceled&&item.apartment&&Number.isFinite(item.amountManwon)&&Number.isFinite(item.area)&&item.area>0);
    return {region,items};
  }));
  console.log(`Nationwide 84sqm popularity source loaded: ${rankedRegionCodes.size+extraPopularDatasets.length}/${REGIONS.length} regions. ranking fetch: ${JSON.stringify(fetchStats)}, extra fetch: ${JSON.stringify(extraStats)}`);
  const popularDatasets=[...datasets,...extraPopularDatasets];
  // 단지별로 최근 3개월 84㎡대 거래를 모은 뒤, 가장 최근 거래가로 하나의 가격 구간에만 넣습니다(구간은 서로 겹치지 않음).
  for(const {region,items} of popularDatasets){
    const recentItems=items.filter(item=>monthSince.includes(item.date.slice(0,7))&&item.area>=80&&item.area<90);
    for(const item of recentItems){
      const key=[region.code,item.apartment,item.dong,item.jibun].join('|');
      if(!popularGroups.has(key))popularGroups.set(key,{sido:region.sido,sigungu:region.sigungu,code:region.code,name:item.apartment,dong:item.dong,jibun:item.jibun,count:0,date:item.date,amountManwon:item.amountManwon,area:item.area});
      const entry=popularGroups.get(key);entry.count++;if(item.date>entry.date||(item.date===entry.date&&item.amountManwon>entry.amountManwon)){entry.date=item.date;entry.amountManwon=item.amountManwon;entry.area=item.area;}
    }
  }
  for(const entry of popularGroups.values())entry.band=popularBandOf(entry.amountManwon);
  const regionHighlights=[...districtStats.values()].filter(item=>item.total).map(item=>({...item,ratio:item.high/item.total}));
  const popular84={},popular84BySido={};
  const popularSort=(a,b)=>b.count-a.count||b.date.localeCompare(a.date);
  for(const band of ['all',...POPULAR_BANDS]){
    const bandItems=[...popularGroups.values()].filter(item=>band==='all'||item.band===band).sort(popularSort);popular84[band]=bandItems.slice(0,10);popular84BySido[band]={};
    for(const sido of new Set(bandItems.map(item=>item.sido)))popular84BySido[band][sido]=bandItems.filter(item=>item.sido===sido).slice(0,10);
  }
  // 전고점 대비 하락률·회복률: 랭킹 지역의 과거 요약 + 최근 6개월 거래. 최근 30일 안에 거래된 50~140㎡ 단지만 봅니다.
  const peakDrop=[],peakRecovery=[];
  for(const {region,items} of datasets){
    let summary=null;try{summary=await getRegionPeaks(region.code);}catch(error){console.warn('Peak summary skipped:',region.code,error.message);continue;}
    const groups=new Map();
    for(const item of items){if(!item.apartment||item.area<50||item.area>=140)continue;const key=`${peakComplexKey(item)}|${areaKeyOf(item.area)}`;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(item);}
    const bestDrop=new Map(),bestRecovery=new Map();
    for(const [key,rows] of groups){
      const result=combinePeak(summary.peaks[key],rows);if(!result||result.newHigh||result.latest.date<lastMonthSince)continue;
      const latest=result.latest,complexId=[region.code,latest.apartment,latest.dong,latest.jibun].join('|');
      const entry={code:region.code,sido:region.sido,sigungu:region.sigungu,name:latest.apartment,dong:latest.dong,jibun:latest.jibun,area:latest.area,amountManwon:latest.amountManwon,date:latest.date,peakManwon:result.peak.amount,peakDate:result.peak.date,troughManwon:result.trough?.amount??null,troughDate:result.trough?.date??null,changePercent:Math.round(result.change*1000)/10,recoveryPercent:result.recovery==null?null:Math.round(result.recovery*1000)/10};
      if(result.change<=-.05&&(!bestDrop.has(complexId)||entry.changePercent<bestDrop.get(complexId).changePercent))bestDrop.set(complexId,entry);
      if(result.recovery!=null&&result.trough&&result.trough.amount<=result.peak.amount*.9&&(!bestRecovery.has(complexId)||entry.recoveryPercent>bestRecovery.get(complexId).recoveryPercent))bestRecovery.set(complexId,entry);
    }
    peakDrop.push(...bestDrop.values());peakRecovery.push(...bestRecovery.values());
  }
  peakDrop.sort((a,b)=>a.changePercent-b.changePercent||b.date.localeCompare(a.date));
  peakRecovery.sort((a,b)=>b.recoveryPercent-a.recoveryPercent||b.date.localeCompare(a.date));
  const curation={peakDrop:peakDrop.slice(0,10),peakRecovery:peakRecovery.slice(0,10),peakSince:`${PEAK_SINCE.slice(0,4)}-${PEAK_SINCE.slice(4)}`,regionHighlightsByRatio:[...regionHighlights].sort((a,b)=>b.ratio-a.ratio).slice(0,10),regionHighlightsByCount:[...regionHighlights].sort((a,b)=>b.high-a.high).slice(0,10),popular84,popular84BySido,popularCoverage:POPULAR_COVERAGE,generatedAt:new Date().toISOString()};
  const directory=new Map(),searchMonths=new Set(recentMonthRange(3).map(month=>`${month.slice(0,4)}-${month.slice(4)}`));
  for(const {region,items} of datasets)for(const item of items){
    if(!item.apartment||!searchMonths.has(item.date.slice(0,7)))continue;
    const key=[region.code,item.apartment,item.dong,item.jibun].join('|'),previous=directory.get(key);
    if(!previous||item.date>previous.date)directory.set(key,{code:region.code,name:item.apartment,dong:item.dong,jibun:item.jibun,sido:region.sido,sigungu:region.sigungu,date:item.date,url:complexSeoPath(region,{name:item.apartment,dong:item.dong,jibun:item.jibun})});
  }
  const complexSearch=[...directory.values()];
  return {ready:true,generatedAt:new Date().toISOString(),periodDays:7,basisMonths:6,regionScope:regions.map(region=>({code:region.code,sido:region.sido,sigungu:region.sigungu})),rankings,complexSearch,curation};
}
async function searchComplexDirectory(res,url){
  const query=normalizeComplexSearch(url.searchParams.get('q'));
  if(!query||query.length>40)return json(res,400,{error:'검색어를 1~40자 사이로 입력해 주세요.'});
  const [recentIndex,nationalIndex,nationalStatus]=await Promise.all([getCache('complex-search:recent:v1'),getCache('complex-search:national:v2'),getCache('complex-search:national-status:v1')]);
  const previousNationalIndex=nationalIndex?null:await getCache('complex-search:national:v1');
  if(!recentIndex&&!nationalIndex&&!previousNationalIndex){
    const canRefresh=Boolean(KEY)&&Date.now()>=weeklyRankingRetryAt;
    if(canRefresh)refreshWeeklyRankings().catch(error=>console.error('Complex search index refresh failed:',error.message));
    if(APT_INFO_KEY&&Date.now()>=nationalComplexRetryAt)refreshNationalComplexDirectory().catch(()=>{});
    return json(res,200,{ready:false,updating:Boolean(weeklyRankingRefresh)||Boolean(nationalComplexRefresh)||canRefresh,message:weeklyRankingError||nationalComplexError||(!APT_INFO_KEY?'전국 단지 검색용 K-apt 인증키가 설정되지 않았습니다.':'단지 검색 자료를 준비하고 있습니다.')});
  }
  const hasFailedRegions=Boolean(nationalStatus?.failedCodes?.length);
  if(APT_INFO_KEY&&(!nationalIndex||hasFailedRegions)&&Date.now()>=nationalComplexRetryAt){nationalComplexError='';refreshNationalComplexDirectory().catch(()=>{});}
  const directory=new Map();
  for(const item of nationalIndex||previousNationalIndex||[])directory.set([item.code,normalizedName(item.name),normalizedName(item.dong)].join('|'),item);
  for(const item of recentIndex||[]){const key=[item.code,normalizedName(item.name),normalizedName(item.dong)].join('|'),existing=directory.get(key);directory.set(key,existing?{...existing,url:item.url}:item);}
  const index=[...directory.values()];
  const matchRank=item=>{
    const name=normalizeComplexSearch(item.name),location=normalizeComplexSearch(`${item.sido||''}${item.sigungu||''}${item.dong||''}`);
    if(name===query)return 0;if(name.startsWith(query))return 1;if(name.includes(query))return 2;if(location.includes(query))return 3;return Infinity;
  };
  const matches=index.filter(item=>Number.isFinite(matchRank(item))).sort((a,b)=>matchRank(a)-matchRank(b)||b.date.localeCompare(a.date)||a.name.localeCompare(b.name,'ko'));
  const updating=Boolean(nationalComplexRefresh)||(Boolean(APT_INFO_KEY)&&(!nationalIndex||hasFailedRegions)&&Date.now()<nationalComplexRetryAt);
  const message=nationalComplexError||(hasFailedRegions?`전국 단지 목록 중 ${nationalStatus.failedCodes.length}개 지역을 다시 확인하고 있습니다.`:(!nationalIndex&&!previousNationalIndex&&!APT_INFO_KEY?'전국 단지 목록 연결을 확인하지 못해 최근 거래 단지만 검색 중입니다.':undefined));
  return json(res,200,{ready:true,updating,results:matches.slice(0,12),searchableCount:index.length,indexVersion:nationalIndex?'v2':previousNationalIndex?'v1':'recent',message},'no-store');
}
async function refreshNationalComplexDirectory(){
  if(!APT_INFO_KEY)return null;
  if(nationalComplexRefresh)return nationalComplexRefresh;
  nationalComplexRefresh=(async()=>{
    try{
      const [cached,status]=await Promise.all([getCache('complex-search:national:v2'),getCache('complex-search:national-status:v1')]);
      const retryCodes=cached&&Array.isArray(status?.failedCodes)?status.failedCodes:[];
      if(cached&&!retryCodes.length)return cached;
      const regions=retryCodes.length?REGIONS.filter(region=>retryCodes.includes(region.code)):REGIONS;
      const failedCodes=new Set();
      console.log('Nationwide apartment search index refresh started.');
      const directory=new Map((cached||[]).filter(item=>!retryCodes.includes(item.code)).map(item=>[[item.code,normalizedName(item.name),normalizedName(item.dong)].join('|'),item]));
      for(let offset=0;offset<regions.length;offset+=UPSTREAM_CONCURRENCY){
        const regionBatch=regions.slice(offset,offset+UPSTREAM_CONCURRENCY),batch=await Promise.all(regionBatch.map(async region=>{
          try{
            const rows=await requestAptList(region.code);
            return {region,items:rows.map(row=>{
              const name=field(row,'kaptName'),dong=field(row,'as3');
              return name?{code:region.code,name,dong,jibun:'',sido:region.sido,sigungu:region.sigungu,date:'',url:`${regionSeoPath(region)}?${new URLSearchParams({complex:name,...(dong?{dong}:{})})}`} : null;
            }).filter(Boolean)};
          }catch(error){
            failedCodes.add(region.code);console.warn('Nationwide apartment search region failed:',region.code,region.sigungu,error.message);return {region,items:null};
          }
        }));
        for(const result of batch){
          if(!result.items)continue;
          for(const item of result.items)directory.set([item.code,normalizedName(item.name),normalizedName(item.dong)].join('|'),item);
        }
        if(offset+UPSTREAM_CONCURRENCY<regions.length)await new Promise(resolve=>setTimeout(resolve,150));
      }
      const index=[...directory.values()];if(!index.length)throw new Error('공동주택 단지 목록에 검색할 단지가 없습니다.');
      const nextStatus={failedCodes:[...failedCodes],checkedAt:new Date().toISOString()};
      await Promise.all([setCache('complex-search:national:v2',index),setCache('complex-search:national-status:v1',nextStatus)]);
      nationalComplexError=failedCodes.size?`전국 단지 목록 중 ${failedCodes.size}개 지역을 다시 확인하고 있습니다.`:'';
      nationalComplexRetryAt=failedCodes.size?Date.now()+60_000:0;
      console.log('Nationwide apartment search index refresh completed:',index.length,'complexes; failed regions:',failedCodes.size,'of',regions.length);return index;
    }catch(error){nationalComplexError='전국 단지 검색 자료를 준비하지 못했습니다. Railway 로그에서 지역별 단지 목록 조회 오류를 확인해 주세요.';nationalComplexRetryAt=Date.now()+60_000;console.error('Nationwide apartment search index refresh failed:',error.message);throw error;}
  })().finally(()=>{nationalComplexRefresh=null;});
  return nationalComplexRefresh;
}
async function getRankings(res){
  let snapshot=await getCache('rankings:weekly:v4');
  if(!snapshot){
    snapshot=await getStaleCache('rankings:weekly:v4');
    if(!snapshot)snapshot=await getCache('rankings:weekly:v2')||await getStaleCache('rankings:weekly:v2');
    if(!snapshot)snapshot=await getCache('rankings:weekly:v3')||await getStaleCache('rankings:weekly:v3');
    if(snapshot?.curation)await setCache('rankings:weekly:v4',snapshot);
  }
  if(!snapshot){
    const canRefresh=Boolean(process.env.RAILWAY_SERVICE_ID)&&Date.now()>=weeklyRankingRetryAt;
    if(canRefresh)refreshWeeklyRankings().catch(error=>console.error('Weekly ranking refresh failed:',error.message));
    return json(res,200,{ready:false,updating:Boolean(weeklyRankingRefresh)||canRefresh,message:weeklyRankingError||(process.env.RAILWAY_SERVICE_ID?'이번 주 아파트 흐름을 처음 집계하고 있습니다. 잠시 후 자동으로 표시됩니다.':'주간 집계를 준비 중입니다. 정기 집계가 완료되면 여기에 표시됩니다.')});
  }
  const needsNationwidePopularity=snapshot.curation?.popularCoverage!==POPULAR_COVERAGE;
  if(needsNationwidePopularity&&process.env.RAILWAY_SERVICE_ID&&Date.now()>=weeklyRankingRetryAt)refreshWeeklyRankings().catch(error=>console.error('Nationwide popular apartment refresh failed:',error.message));
  const age=Date.now()-Date.parse(snapshot.generatedAt),stale=!Number.isFinite(age)||age>=23*60*60_000;
  const canRefresh=(stale||needsNationwidePopularity)&&Boolean(process.env.RAILWAY_SERVICE_ID)&&Date.now()>=weeklyRankingRetryAt;
  if(canRefresh)refreshWeeklyRankings().catch(error=>console.error('Stale weekly ranking refresh failed:',error.message));
  return json(res,200,{...snapshot,stale,updating:Boolean(weeklyRankingRefresh)||canRefresh||(!snapshot.curation&&Boolean(process.env.RAILWAY_SERVICE_ID)),refreshMessage:weeklyRankingError||undefined},'no-store');
}
// 가격대별 인기 단지 구간(만원 기준, 서로 겹치지 않음): 5억 이하 / 5~10억 / 10~15억 / 15~20억 / 20~30억 / 30억 이상.
const POPULAR_BANDS=['5down','5to10','10to15','15to20','20to30','30up'],POPULAR_COVERAGE='nationwide-v3-peaks';
function popularBandOf(amount){return amount<=50000?'5down':amount<=100000?'5to10':amount<=150000?'10to15':amount<=200000?'15to20':amount<300000?'20to30':'30up';}
function mapCandidates(snapshot,{code='',area='all',band='all'}={}){
  const popularRows=snapshot.curation?.popular84?.[band]||snapshot.curation?.popular84?.all||snapshot.curation?.popular84?.['20down']||[];
  const rows=[...(snapshot.rankings?.high||[]),...(snapshot.rankings?.low||[]),...(snapshot.rankings?.volume||[]),...(snapshot.rankings?.drop||[]),...popularRows];
  const seen=new Set();
  return rows.filter(item=>{
    if(code&&item.code!==code)return false;
    if(!code&&!['서울특별시','경기도','인천광역시'].includes(item.sido))return false;
    if(area==='59'&&(item.area<55||item.area>=65))return false;
    if(area==='84'&&(item.area<80||item.area>=90))return false;
    const id=[item.code,item.name,item.dong,item.jibun].join('|');if(seen.has(id))return false;seen.add(id);return true;
  }).sort((a,b)=>(Number(b.count)||0)-(Number(a.count)||0)).slice(0,24);
}
async function geocodeComplex(item){
  const key=`map:coordinates:v2:${[item.code,item.name,item.dong].join('|')}`,cached=await getCache(key);if(cached!==undefined)return cached;if(!KAKAO_REST_API_KEY)return null;if(mapGeocodeInflight.has(key))return mapGeocodeInflight.get(key);
  const pending=(async()=>{const region=REGIONS.find(row=>row.code===item.code),query=[region?.sido,region?.sigungu,item.dong,item.name].filter(Boolean).join(' ');
    try{const endpoint=new URL('https://dapi.kakao.com/v2/local/search/keyword.json');endpoint.searchParams.set('query',query);endpoint.searchParams.set('size','1');const response=await fetch(endpoint,{headers:{Authorization:`KakaoAK ${KAKAO_REST_API_KEY}`},signal:AbortSignal.timeout(6000)});
      if(!response.ok){mapGeocodeFailure=response.status===401||response.status===403?`Kakao REST API 인증/권한 오류 (HTTP ${response.status}). Kakao 앱의 지도 API 사용 설정과 REST 키를 확인하세요.`:response.status===429?`Kakao REST API 일일 한도 초과 (HTTP ${response.status}). 잠시 후 다시 시도해 주세요.`:`Kakao 좌표 검색 오류 (HTTP ${response.status}).`;console.warn('Kakao geocoding failed:',response.status,item.name);return null;}
      const data=await response.json(),place=data.documents?.[0];if(!place){await setCache(key,null);return null;}const point={lat:Number(place.y),lng:Number(place.x)};if(!Number.isFinite(point.lat)||!Number.isFinite(point.lng)){await setCache(key,null);return null;}await setCache(key,point);return point;
    }catch(error){console.warn('Kakao geocoding failed:',item.name,error.message);return null;}finally{mapGeocodeInflight.delete(key);}})();mapGeocodeInflight.set(key,pending);return pending;
}
async function getMapConfig(res){return json(res,200,{mapKey:KAKAO_MAP_JS_KEY,enabled:Boolean(KAKAO_MAP_JS_KEY),geocodingEnabled:Boolean(KAKAO_REST_API_KEY)});}
async function queryMapPoints(bounds,area='all'){
  if(!SUPABASE_URL||!SUPABASE_KEY)return null;
  const points=[];for(let offset=0;offset<50_000;offset+=1000){const endpoint=new URL(`/rest/v1/${MAP_TABLE}`,SUPABASE_URL);endpoint.searchParams.set('select','complex_id,region_code,sido,sigungu,dong,name,jibun,lat,lng,amount_manwon,trade_date,area');
    const firstMonth=recentMonthRange(3)[0],startDate=`${firstMonth.slice(0,4)}-${firstMonth.slice(4)}-01`;let and=`lat.gte.${bounds.south},lat.lte.${bounds.north},lng.gte.${bounds.west},lng.lte.${bounds.east},trade_date.gte.${startDate}`;if(area==='59')and+=',area.gte.55,area.lt.65';if(area==='84')and+=',area.gte.80,area.lt.90';
    endpoint.searchParams.set('and',`(${and})`);endpoint.searchParams.set('order','trade_date.desc');endpoint.searchParams.set('limit','1000');endpoint.searchParams.set('offset',String(offset));
    const response=await fetch(endpoint,{headers:supabaseHeaders(),signal:AbortSignal.timeout(8000)});if(!response.ok)throw new Error(`지도 단지 캐시 조회 실패 (${response.status})`);const page=await response.json();points.push(...page);if(page.length<1000)break;
  }return points;
}
function clusterMapPoints(points,zoom){
  const latestByComplex=new Map(),statsByComplex=new Map();for(const row of points){const key=[row.region_code,row.name,row.dong].join('|'),previous=latestByComplex.get(key);if(!previous||row.trade_date>previous.trade_date)latestByComplex.set(key,row);const stats=statsByComplex.get(key)||{max:0,count:0};stats.max=Math.max(stats.max,Number(row.amount_manwon)||0);stats.count++;statsByComplex.set(key,stats);}points=[...latestByComplex.values()].map(row=>{const stats=statsByComplex.get([row.region_code,row.name,row.dong].join('|'));return {...row,maxAmountManwon:stats?.max||null,recentCount:stats?.count||0};});
  // Kakao map levels are inverse: a smaller level number means a closer zoom.
  if(zoom<=6)return points.map(row=>({...row,lat:Number(row.lat),lng:Number(row.lng),amountManwon:Number(row.amount_manwon)||0,date:row.trade_date,code:row.region_code}));
  const level=zoom>8?'sigungu':'dong',groups=new Map();
  for(const row of points){const key=level==='sigungu'?`${row.sido}|${row.sigungu}`:`${row.sido}|${row.sigungu}|${row.dong}`;let group=groups.get(key);if(!group){group={...row,lat:0,lng:0,count:0,amountManwon:0,amountCount:0,code:row.region_code,cluster:true,clusterLevel:level};groups.set(key,group);}group.lat+=Number(row.lat);group.lng+=Number(row.lng);group.count++;if(Number(row.amount_manwon)>0){group.amountManwon+=Number(row.amount_manwon);group.amountCount++;}}
  return [...groups.values()].map(group=>({...group,lat:group.lat/group.count,lng:group.lng/group.count,amountManwon:group.amountCount?Math.round(group.amountManwon/group.amountCount):0,name:level==='sigungu'?group.sigungu:(group.dong||group.sigungu)}));
}
async function getMapPoints(res,url){
  mapGeocodeFailure='';
  const params=url.searchParams;
  const bounds={south:Number(params.get('south')),west:Number(params.get('west')),north:Number(params.get('north')),east:Number(params.get('east'))},zoom=Number(params.get('zoom'))||8;
  if(Object.values(bounds).every(Number.isFinite)&&bounds.south<bounds.north&&bounds.west<bounds.east){
    try{const rows=await queryMapPoints(bounds,params.get('area')||'all');if(rows?.length){const points=clusterMapPoints(rows,zoom),total=points.reduce((sum,point)=>sum+(point.cluster?point.count:1),0);return json(res,200,{ready:true,points,total,clustered:zoom>6,configured:Boolean(KAKAO_MAP_JS_KEY),geocodingConfigured:Boolean(KAKAO_REST_API_KEY)},'public, s-maxage=180, stale-while-revalidate=600');}}
    catch(error){console.warn('Map bounds query failed:',error.message);return json(res,503,{error:'지도 단지 자료를 불러오지 못했습니다. Supabase 지도 테이블 설정을 확인해 주세요.'});}
  }
  const snapshot=await getCache('rankings:weekly:v4')||await getStaleCache('rankings:weekly:v4')||await getCache('rankings:weekly:v3')||await getStaleCache('rankings:weekly:v3');
  if(!snapshot)return json(res,200,{ready:false,points:[],configured:Boolean(KAKAO_MAP_JS_KEY),geocodingConfigured:Boolean(KAKAO_REST_API_KEY),message:'지도 자료를 준비하고 있습니다.'});
  const candidates=mapCandidates(snapshot,{code:url.searchParams.get('code')||'',area:url.searchParams.get('area')||'all',band:url.searchParams.get('band')||'all'});
  const points=[];
  for(let i=0;i<candidates.length;i+=4){
    const batch=await Promise.all(candidates.slice(i,i+4).map(async item=>{const coordinate=await geocodeComplex(item);return coordinate?{...item,...coordinate}:null;}));points.push(...batch.filter(Boolean));
  }
  const visiblePoints=Object.values(bounds).every(Number.isFinite)?points.filter(point=>point.lat>=bounds.south&&point.lat<=bounds.north&&point.lng>=bounds.west&&point.lng<=bounds.east):points;
  return json(res,200,{ready:true,points:visiblePoints,total:visiblePoints.length,configured:Boolean(KAKAO_MAP_JS_KEY),geocodingConfigured:Boolean(KAKAO_REST_API_KEY),geocodeFailure:mapGeocodeFailure||undefined,generatedAt:snapshot.generatedAt},'public, s-maxage=180, stale-while-revalidate=600');
}
async function getMapComplexDetails(res,url){
  const code=String(url.searchParams.get('code')||''),name=String(url.searchParams.get('name')||''),dong=String(url.searchParams.get('dong')||''),jibun=String(url.searchParams.get('jibun')||''),tradeYear=String(url.searchParams.get('buildYear')||'');
  // 좌표 파라미터가 없을 때 Number(null)=0이 되지 않도록 값이 있을 때만 숫자로 바꿉니다.
  const lat=url.searchParams.get('lat')?Number(url.searchParams.get('lat')):NaN,lng=url.searchParams.get('lng')?Number(url.searchParams.get('lng')):NaN;
  const region=REGIONS.find(item=>item.code===code);if(!region||!name||name.length>100)return json(res,400,{error:'단지 정보를 확인할 수 없습니다.'});
  const [info,nearby]=await Promise.all([
    resolveComplexInfo(region,{name,dong,jibun},tradeYear).catch(error=>({buildYear:/^\d{4}$/.test(tradeYear)?tradeYear:null,households:null,parkingTotal:null,parkingPerHousehold:null,heating:null,infoMessage:error.message||'단지 기본정보를 불러오지 못했습니다.',failed:true})),
    getComplexNearby(region,{name,dong,jibun},Number.isFinite(lat)&&Number.isFinite(lng)?{lat,lng}:null).catch(error=>{console.warn('Nearby lookup failed:',name,error.message);return null;})
  ]);
  const {failed,...body}=info;
  return json(res,failed?502:200,{...body,nearby},failed?'no-store':'public, s-maxage=3600, stale-while-revalidate=86400');
}
async function refreshNationalMapCache(){
  if(nationalMapRefresh)return nationalMapRefresh;
  if(!KEY||!KAKAO_REST_API_KEY||!SUPABASE_URL||!SUPABASE_KEY)return null;
  nationalMapRefresh=(async()=>{
    console.log('National apartment map cache refresh started.');
    const months=recentMonthRange(3),batchSize=25;let geocoded=0,failed=0,firstOffset=0;const previous=await getCache('map:national-refresh:v1'),recentRun=previous&&Date.now()-Date.parse(previous.updatedAt)<20*60*60_000;if(recentRun&&previous.processedRegions>=REGIONS.length){console.log('National map cache is already fresh:',previous.updatedAt);return previous;}if(recentRun&&previous.processedRegions>0)firstOffset=Math.floor(previous.processedRegions/batchSize)*batchSize;
    for(let offset=firstOffset;offset<REGIONS.length;offset+=batchSize){
      const regionBatch=REGIONS.slice(offset,offset+batchSize);
      const datasets=await Promise.all(regionBatch.map(async region=>{try{const monthly=await Promise.all(months.map(month=>requestMonth(region.code,month)));const latest=new Map();for(const raw of monthly.flat()){const trade=normalize(raw,region);if(!trade.apartment||trade.canceled||!trade.amountManwon)continue;const areaGroup=Number.isFinite(trade.area)?String(Math.round(trade.area/5)*5):'na',key=[normalizedName(trade.apartment),normalizedName(trade.dong),areaGroup].join('|'),previous=latest.get(key);if(!previous||trade.date>previous.date)latest.set(key,trade);}return {region,latest};}catch(error){failed++;console.warn('National map transaction region failed:',region.code,error.message);return null;}}));
      const records=[];
      for(const data of datasets.filter(Boolean)){
        const candidates=[...data.latest.values()].map(trade=>({region:data.region,name:trade.apartment,dong:trade.dong,jibun:trade.jibun,area:trade.area,amountManwon:trade.amountManwon,date:trade.date}));
        for(let i=0;i<candidates.length;i+=8){const found=await Promise.all(candidates.slice(i,i+8).map(async item=>{const point=await geocodeComplex({code:item.region.code,name:item.name,dong:item.dong,jibun:item.jibun});const areaGroup=Number.isFinite(item.area)?String(Math.round(item.area/5)*5):'na';return point?{complex_id:[item.region.code,item.name,item.dong,areaGroup].join('|'),region_code:item.region.code,sido:item.region.sido,sigungu:item.region.sigungu,dong:item.dong,name:item.name,jibun:item.jibun,lat:point.lat,lng:point.lng,amount_manwon:item.amountManwon,trade_date:item.date,area:item.area}:null;}));records.push(...found.filter(Boolean));}
      }
      if(records.length){for(let i=0;i<records.length;i+=500){const batch=records.slice(i,i+500).map(row=>({...row,updated_at:new Date().toISOString()}));const response=await fetch(`${SUPABASE_URL}/rest/v1/${MAP_TABLE}`,{method:'POST',headers:supabaseHeaders({Prefer:'resolution=merge-duplicates,return=minimal'}),body:JSON.stringify(batch),signal:AbortSignal.timeout(15000)});if(!response.ok)throw new Error(`지도 단지 캐시 저장 실패 (${response.status}): ${await response.text()}`);geocoded+=Math.min(500,records.length-i);}}
      await setCache('map:national-refresh:v1',{updatedAt:new Date().toISOString(),processedRegions:Math.min(offset+batchSize,REGIONS.length),totalRegions:REGIONS.length,geocoded,failed});
      console.log(`National map cache progress: ${Math.min(offset+batchSize,REGIONS.length)}/${REGIONS.length} regions; ${geocoded} geocoded.`);
    }
    console.log('National apartment map cache refresh completed:',geocoded,'complexes; failed regions:',failed);return {geocoded,failed};
  })().finally(()=>{nationalMapRefresh=null;});return nationalMapRefresh;
}
function refreshWeeklyRankings(){
  if(weeklyRankingRefresh)return weeklyRankingRefresh;
  weeklyRankingRefresh=(async()=>{try{console.log('Weekly ranking refresh started.');const snapshot=await buildWeeklyRankings(),{complexSearch,...rankingSnapshot}=snapshot;await setCache('complex-search:recent:v1',complexSearch);await setCache('rankings:weekly:v4',rankingSnapshot);await archiveWeeklyReport(rankingSnapshot).catch(error=>console.warn('Weekly report archive failed:',error.message));weeklyRankingError='';weeklyRankingRetryAt=0;if(APT_INFO_KEY)refreshNationalComplexDirectory().catch(()=>{});console.log('Weekly ranking refresh completed:',snapshot.generatedAt);return rankingSnapshot;}catch(error){weeklyRankingError='주간 자료를 갱신하지 못했습니다. 인증키와 API 일일 호출 한도를 확인해 주세요.';weeklyRankingRetryAt=Date.now()+15*60_000;throw error;}})().finally(()=>{weeklyRankingRefresh=null;});
  return weeklyRankingRefresh;
}
async function updateRankings(req,res){
  const secret=process.env.CRON_SECRET;
  if(!secret||req.headers.authorization!==`Bearer ${secret}`)return json(res,401,{error:'Unauthorized'});
  console.log('Weekly ranking cron accepted.');
  try{const snapshot=await refreshWeeklyRankings();return json(res,200,{ok:true,generatedAt:snapshot.generatedAt,rankingCounts:Object.fromEntries(Object.entries(snapshot.rankings).map(([key,list])=>[key,list.length]))});}
  catch(error){console.error('Weekly ranking update failed:',error.message);return json(res,error.code==='DAILY_BUDGET'?429:502,{error:error.message||'주간 랭킹 갱신에 실패했습니다.'});}
}
// 사이트맵: 홈·약관·지역 페이지와 함께 최근 거래·랭킹에 오른 주요 단지 페이지를 넣습니다(최대 5,000개).
// 전국 지도 캐시(최근 3개월 거래가 있는 단지)에서 단지 페이지 주소와 최근 거래일을 모읍니다.
// 단지 페이지도 같은 3개월 범위를 쓰므로 사이트맵의 주소는 모두 실제로 열리는 페이지입니다.
async function sitemapComplexEntries(){
  if(!SUPABASE_URL||!SUPABASE_KEY)return [];
  const firstMonth=recentMonthRange(3)[0],startDate=`${firstMonth.slice(0,4)}-${firstMonth.slice(4)}-01`,latest=new Map();
  for(let offset=0;offset<120_000;offset+=1000){
    const endpoint=new URL(`/rest/v1/${MAP_TABLE}`,SUPABASE_URL);endpoint.searchParams.set('select','region_code,name,dong,jibun,trade_date');endpoint.searchParams.set('trade_date','gte.'+startDate);endpoint.searchParams.set('order','complex_id.asc');endpoint.searchParams.set('limit','1000');endpoint.searchParams.set('offset',String(offset));
    const response=await fetch(endpoint,{headers:supabaseHeaders(),signal:AbortSignal.timeout(10000)});if(!response.ok)throw new Error(`사이트맵 단지 조회 실패 (${response.status})`);
    const page=await response.json();
    for(const row of page){const region=REGIONS.find(item=>item.code===row.region_code);if(!region||!row.name)continue;const loc=`https://homuch.com${complexSeoPath(region,{name:row.name,dong:row.dong,jibun:row.jibun})}`;if(!latest.has(loc)||row.trade_date>latest.get(loc))latest.set(loc,row.trade_date);}
    if(page.length<1000)break;
  }
  return [...latest.entries()];
}
let sitemapMemo={at:0,xml:''};
async function formatSitemap(){
  if(sitemapMemo.xml&&Date.now()-sitemapMemo.at<6*60*60_000)return sitemapMemo.xml;
  const xml=await buildSitemap();sitemapMemo={at:Date.now(),xml};return xml;
}
async function buildSitemap(){
  const lastmod=new Map();
  const urls=new Set(['https://homuch.com/','https://homuch.com/about','https://homuch.com/terms','https://homuch.com/privacy',...REGIONS.map(region=>`https://homuch.com${regionSeoPath(region)}`)]);
  const add=item=>{const region=REGIONS.find(row=>row.code===item.code);if(region&&item.name)urls.add(`https://homuch.com${complexSeoPath(region,{name:item.name,dong:item.dong,jibun:item.jibun})}`);};
  try{
    const snapshot=await getCache('rankings:weekly:v4')||await getStaleCache('rankings:weekly:v4');
    for(const list of Object.values(snapshot?.rankings||{}))(list||[]).forEach(add);
    for(const list of Object.values(snapshot?.curation?.popular84||{}))(list||[]).forEach(add);
    [...(snapshot?.curation?.peakDrop||[]),...(snapshot?.curation?.peakRecovery||[])].forEach(add);
    const directory=await getCache('complex-search:recent:v1')||await getStaleCache('complex-search:recent:v1')||[];
    for(const item of directory){if(urls.size>=5000)break;if(item.url)urls.add(`https://homuch.com${item.url}`);else add(item);}
  }catch(error){console.warn('Sitemap complex pages skipped:',error.message);}
  try{const index=await getCache('weekly-report:index:v1')||[];urls.add('https://homuch.com/weekly');for(const entry of index){const loc=`https://homuch.com/weekly/${entry.id}`;urls.add(loc);lastmod.set(loc,entry.generatedAt.slice(0,10));}}catch(error){console.warn('Sitemap weekly pages skipped:',error.message);}
  try{for(const [loc,date] of await sitemapComplexEntries()){urls.add(loc);if(/^\d{4}-\d{2}-\d{2}$/.test(date||''))lastmod.set(loc,date);}}catch(error){console.warn('Sitemap national complexes skipped:',error.message);}
  // 사이트맵 한 파일의 한도(5만 개) 안에서 출력합니다.
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${[...urls].slice(0,50000).map(loc=>`<url><loc>${htmlEscape(loc)}</loc>${lastmod.has(loc)?`<lastmod>${lastmod.get(loc)}</lastmod>`:''}</url>`).join('')}</urlset>`;
}
function json(res,status,body,cacheControl='no-store') { res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':cacheControl}); res.end(JSON.stringify(body)); }
async function handleRequest(req,res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if(req.method==='GET'&&url.pathname==='/')return serveHome(res);
  // 약관·개인정보 페이지는 확장자 없는 주소(/terms, /privacy)로 통일합니다.
  if(req.method==='GET'&&(url.pathname==='/privacy.html'||url.pathname==='/terms.html'||url.pathname==='/about.html')){res.writeHead(301,{Location:url.pathname.replace(/\.html$/,'')+url.search,'Cache-Control':'public, max-age=86400'});return res.end();}
  if(req.method==='GET'&&(url.pathname==='/privacy'||url.pathname==='/privacy/'))return sendFile(res,path.join(ROOT,'public','privacy.html'));
  if(req.method==='GET'&&(url.pathname==='/terms'||url.pathname==='/terms/'))return sendFile(res,path.join(ROOT,'public','terms.html'));
  if(req.method==='GET'&&(url.pathname==='/about'||url.pathname==='/about/'))return sendFile(res,path.join(ROOT,'public','about.html'));
  if(req.method==='GET'&&(url.pathname==='/weekly'||url.pathname==='/weekly/'||/^\/weekly\/\d{4}-\d{2}-\d{2}$/.test(url.pathname)))return getWeeklyReportPage(req,res,url);
  if(req.method==='GET'&&(url.pathname==='/rss.xml'||url.pathname==='/feed'))return getWeeklyRss(res);
  if(req.method==='GET'&&url.pathname==='/health')return json(res,200,{status:'ok'});
  if(req.method==='GET'&&url.pathname==='/api/seo')return getSeoPage(req,res,url);
  if(req.method==='GET'&&url.pathname==='/api/complex-search')return searchComplexDirectory(res,url);
  if(req.method==='GET'&&url.pathname==='/api/map-config')return getMapConfig(res);
  if(req.method==='GET'&&url.pathname==='/api/map-complex')return getMapComplexDetails(res,url);
  if(req.method==='GET'&&url.pathname==='/api/complex-peak')return getComplexPeak(res,url);
  if(req.method==='GET'&&url.pathname==='/api/map-points')return getMapPoints(res,url);
  if(req.method==='GET'){
    const segments=url.pathname.split('/').filter(Boolean).map(segment=>{try{return decodeURIComponent(segment);}catch{return segment;}});
    const seoUrl=new URL('/api/seo',url.origin);
    if(segments.length===3&&segments[0]==='region'){
      seoUrl.searchParams.set('sido',segments[1]);seoUrl.searchParams.set('sigungu',segments[2]);for(const key of ['complex','dong'])if(url.searchParams.has(key))seoUrl.searchParams.set(key,url.searchParams.get(key));return getSeoPage(req,res,seoUrl);
    }
    if(segments.length===4&&segments[0]==='apt'){
      seoUrl.searchParams.set('sido',segments[1]);seoUrl.searchParams.set('sigungu',segments[2]);seoUrl.searchParams.set('complexSlug',segments[3]);return getSeoPage(req,res,seoUrl);
    }
  }
  if(req.method==='GET'&&url.pathname==='/api/rankings')return getRankings(res);
  if(req.method==='GET'&&url.pathname==='/api/rankings-cron')return updateRankings(req,res);
  if(req.method==='GET'&&(url.pathname==='/sitemap.xml'||url.pathname==='/api/sitemap')){const xml=await formatSitemap();res.writeHead(200,{'Content-Type':'application/xml; charset=utf-8','Cache-Control':'public, s-maxage=86400'});return res.end(xml);}
  if (req.method === 'GET' && url.pathname === '/api/regions') {
    return json(res,200,REGIONS,'public, s-maxage=86400, stale-while-revalidate=604800');
  }
  if (req.method === 'GET' && url.pathname === '/api/health') return json(res,200,{configured:Boolean(KEY)});
  if (req.method === 'GET' && url.pathname === '/api/transactions') {
    if (!KEY) return json(res,503,{error:'API 인증키가 설정되지 않았습니다. 프로젝트 폴더에 .env 파일을 만들고 MOLIT_SERVICE_KEY를 입력한 뒤 서버를 재시작해 주세요.'});
    const code=url.searchParams.get('code')||'', from=url.searchParams.get('from')||'', to=url.searchParams.get('to')||'';
    if (!/^\d{5}$/.test(code)) return json(res,400,{error:'지역을 선택해 주세요.'});
    try {
      const months=monthsBetween(from,to);
      const region=REGIONS.find(r=>r.code===code);
      if(!region) return json(res,400,{error:'등록된 지역 코드가 아닙니다.'});
      // Fetch cache entries concurrently. Upstream misses remain throttled within this server instance.
      const batches=await Promise.all(months.map(month=>requestMonth(code,month)));
      const seen=new Set();
      const items=batches.flat().map(row=>normalize(row,region)).filter(item=>{if(seen.has(item.id))return false;seen.add(item.id);return true;});
      const householdInfo=await attachHouseholds(code,items);
      const observedAt=new Date().toISOString();
      const cacheControl=url.searchParams.get('refresh')==='1'?'no-store':'public, s-maxage=21600, stale-while-revalidate=86400';
      return json(res,200,{items,months,observedAt,region,hasData:items.length>0,householdInfo},cacheControl);
    } catch(error) { return json(res, error.name==='TimeoutError'?504:error.code==='DAILY_BUDGET'?429:502,{error:error.message || '데이터 조회 중 오류가 발생했습니다.'}); }
  }
  if (req.method === 'GET' && url.pathname === '/api/rents') {
    if (!RENT_KEY) return json(res,503,{error:'전월세 API 인증키가 설정되지 않았습니다.'});
    const code=url.searchParams.get('code')||'', from=url.searchParams.get('from')||'', to=url.searchParams.get('to')||'';
    if (!/^\d{5}$/.test(code)) return json(res,400,{error:'지역을 선택해 주세요.'});
    try {
      const months=monthsBetween(from,to);
      const region=REGIONS.find(r=>r.code===code);
      if(!region)return json(res,400,{error:'등록된 지역 코드가 아닙니다.'});
      // Fetch cache entries concurrently. Upstream misses remain throttled within this server instance.
      const batches=await Promise.all(months.map(month=>requestRentMonth(code,month)));
      const seen=new Set();
      const items=batches.flat().map(row=>normalizeRent(row,region)).filter(item=>{if(seen.has(item.id))return false;seen.add(item.id);return true;});
      return json(res,200,{items,months,observedAt:new Date().toISOString(),hasData:items.length>0},'public, s-maxage=3600, stale-while-revalidate=86400');
    } catch(error) { return json(res,error.name==='TimeoutError'?504:error.code==='DAILY_BUDGET'?429:502,{error:error.message||'전월세 자료 조회 중 오류가 발생했습니다.'}); }
  }
  const pathname=decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname);
  const file=path.resolve(ROOT,'public',`.${pathname}`);
  if(!file.startsWith(path.resolve(ROOT,'public')+path.sep)) return json(res,404,{error:'Not found'});
  return sendFile(res,file);
}
function sendFile(res,file) {
  fs.readFile(file,(err,body)=>{if(err){res.writeHead(404);return res.end('Not found');}const extension=path.extname(file);const headers={'Content-Type':MIME[extension]||'application/octet-stream'};if(['.js','.html','.css'].includes(extension))headers['Cache-Control']='no-store';res.writeHead(200,headers);res.end(body);});
}
// 모든 페이지 하단에 시·도별 지역 페이지 링크를 넣어 검색엔진이 지역 → 단지 페이지로 따라갈 수 있게 합니다.
function withRegionDirectory(html,current=null){
  const groups=new Map();for(const region of REGIONS){if(!groups.has(region.sido))groups.set(region.sido,[]);groups.get(region.sido).push(region);}
  const nav=`<nav class="region-directory" aria-label="지역별 아파트 실거래가"><h2>지역별 아파트 실거래가</h2>${[...groups.entries()].map(([sido,rows])=>`<details${current?.sido===sido?' open':''}><summary>${htmlEscape(sido)}</summary><ul>${rows.map(region=>`<li><a href="${regionSeoPath(region)}"${current?.code===region.code?' aria-current="page"':''}>${htmlEscape(region.sigungu)}</a></li>`).join('')}</ul></details>`).join('')}</nav>`;
  return html.replace('<div class="footer-bottom">',`${nav}<div class="footer-bottom">`);
}
function renderHomeDocument(snapshot){
  let html=withRegionDirectory(fs.readFileSync(path.join(ROOT,'public','index.html'),'utf8'));
  if(!snapshot?.ready)return html;
  const high=snapshot.rankings?.high||[];
  const rankingMarkup=high.length?high.slice(0,10).map((item,index)=>`<button class="ranking-item ${index===0?'is-selected':''}" type="button" data-ranking-complex data-ranking-key="${htmlEscape([item.code,item.name,item.dong,item.jibun,item.area||''].join('|'))}"><span class="ranking-number">${String(index+1).padStart(2,'0')}</span><span class="ranking-main"><strong>${htmlEscape(item.name)}</strong><small>${htmlEscape([item.sido,item.sigungu,item.dong].filter(Boolean).join(' '))}</small></span><span class="ranking-value">${htmlEscape(item.value||formatAmount(item.amountManwon))}</span></button>`).join(''):'<p class="ranking-empty">이번 주 신고가 자료가 없습니다.</p>';
  const renderDistricts=(rows,kind)=>rows?.length?rows.slice(0,5).map((item,index)=>`<li><button type="button" data-region-code="${htmlEscape(item.region)}"><span class="curation-rank">${index+1}</span><span class="curation-main"><strong>${htmlEscape(item.sigungu)}</strong><small>${htmlEscape(item.sido)} · 신고가 ${item.high}/${item.total}건</small></span><span class="curation-value">${kind==='ratio'?`${(item.ratio*100).toFixed(1)}%`:`${item.high}건`}</span></button></li>`).join(''):'<li class="curation-placeholder">최근 신고가 자료가 없습니다.</li>';
  const renderPopular=rows=>rows?.length?rows.slice(0,5).map((item,index)=>`<li><button type="button" data-map-point="${htmlEscape([item.code,item.name,item.dong,item.jibun].join('|'))}"><span class="curation-rank">${index+1}</span><span class="curation-main"><strong>${htmlEscape(item.name)}</strong><small>${htmlEscape([item.sido,item.sigungu,item.dong].filter(Boolean).join(' '))}</small></span><span class="curation-value">${item.count}건</span></button></li>`).join(''):'<li class="curation-placeholder">해당 가격대 거래 자료가 없습니다.</li>';
  const cur=snapshot.curation||{};
  html=html.replace(/<div id="rankingList" class="ranking-list" aria-live="polite">[\s\S]*?<\/div><\/div>/,`<div id="rankingList" class="ranking-list" aria-live="polite">${rankingMarkup}</div>`)
    .replace(/(<ol id="highDistrictList" class="curation-list">)[\s\S]*?(<\/ol>)/,`$1${renderDistricts(cur.regionHighlightsByRatio,'ratio')}$2`)
    .replace(/(<ol id="popularList" class="curation-list">)[\s\S]*?(<\/ol>)/,`$1${renderPopular(cur.popular84?.all||cur.popular84?.['20down'])}$2`);
  return html;
}
async function serveHome(res){
  const snapshot=await getCache('rankings:weekly:v4')||await getStaleCache('rankings:weekly:v4')||await getCache('rankings:weekly:v3')||await getStaleCache('rankings:weekly:v3');
  const body=renderHomeDocument(snapshot);res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'public, s-maxage=300, stale-while-revalidate=3600'});res.end(body);
}
function msUntilKoreaMidnight(){
  const now=new Date(),next=new Date(now);next.setUTCHours(15,0,0,0);if(next<=now)next.setUTCDate(next.getUTCDate()+1);return next-now;
}
function scheduleRailwayRankings(){
  if(!process.env.RAILWAY_SERVICE_ID){console.warn('Weekly ranking scheduler not started: RAILWAY_SERVICE_ID is missing.');return;}
  console.log('Weekly ranking scheduler enabled; refreshing at Korea midnight.');
  const schedule=()=>setTimeout(()=>Promise.allSettled([refreshWeeklyRankings(),refreshNationalMapCache()]).then(results=>{for(const result of results)if(result.status==='rejected')console.error('Scheduled cache refresh failed:',result.reason?.message||result.reason);}).finally(schedule),msUntilKoreaMidnight());
  getCache('rankings:weekly:v4').then(snapshot=>snapshot?.curation?.popularCoverage===POPULAR_COVERAGE?null:refreshWeeklyRankings()).catch(error=>console.error('Initial weekly ranking refresh failed:',error.message)).finally(schedule);
  if(SUPABASE_URL&&SUPABASE_KEY&&KEY&&KAKAO_REST_API_KEY)refreshNationalMapCache().catch(error=>console.error('Initial national map cache refresh failed:',error.message));
}
if(require.main===module)http.createServer(handleRequest).listen(PORT,'0.0.0.0',()=>{console.log(`아파트 실거래 조회 서비스가 0.0.0.0:${PORT}에서 실행 중입니다.`);scheduleRailwayRankings();});
module.exports=handleRequest;

// ───────── 주간 리포트: 매일 갱신되는 주간 집계 중 그 주(월~일, 한국 시간)의 마지막 집계를 보관합니다 ─────────
function koreaDate(iso){return new Date(new Date(iso).getTime()+9*3600_000);}
function weekIdOf(iso){const d=koreaDate(iso),day=(d.getUTCDay()+6)%7;d.setUTCDate(d.getUTCDate()-day);return d.toISOString().slice(0,10);}
// 리포트는 집계 시점 기준 최근 7일 자료이므로, 그 주의 월요일 날짜로 'O월 O일 주간'이라고만 표시합니다.
function weekLabel(id){const start=new Date(`${id}T00:00:00Z`);return `${start.getUTCFullYear()}년 ${start.getUTCMonth()+1}월 ${start.getUTCDate()}일 주간`;}
function weeklyHeadline(snapshot){
  const high=snapshot.rankings?.high||[],drop=snapshot.rankings?.drop||[],cur=snapshot.curation||{},parts=[];
  if(high[0])parts.push(`신고가 1위 ${high[0].name}(${high[0].sigungu}) ${formatAmount(high[0].amountManwon)}`);
  if(cur.regionHighlightsByRatio?.[0])parts.push(`신고가 비중 1위 ${cur.regionHighlightsByRatio[0].sigungu} ${Math.round(cur.regionHighlightsByRatio[0].ratio*100)}%`);
  if(drop[0])parts.push(`급락 1위 ${drop[0].name} ${Math.round(drop[0].changePercent*10)/10}%`);
  return parts.join(' · ');
}
async function archiveWeeklyReport(snapshot){
  if(!snapshot?.ready||!snapshot.generatedAt||!snapshot.rankings)return null;
  const id=weekIdOf(snapshot.generatedAt),{complexSearch,...report}=snapshot;
  await setCache(`weekly-report:v1:${id}`,report);
  const index=(await getCache('weekly-report:index:v1'))||[],entry={id,generatedAt:snapshot.generatedAt,headline:weeklyHeadline(snapshot)};
  await setCache('weekly-report:index:v1',[entry,...index.filter(item=>item.id!==id)].sort((a,b)=>b.id.localeCompare(a.id)).slice(0,520));
  return entry;
}
// 배포 직후처럼 이번 주 리포트가 아직 보관되지 않았으면 현재 집계로 채웁니다.
async function ensureWeeklyArchive(){
  const index=(await getCache('weekly-report:index:v1'))||[];
  const snapshot=await getCache('rankings:weekly:v4')||await getStaleCache('rankings:weekly:v4');
  if(snapshot?.generatedAt&&!index.some(item=>item.id===weekIdOf(snapshot.generatedAt)&&item.generatedAt>=snapshot.generatedAt)){await archiveWeeklyReport(snapshot);return (await getCache('weekly-report:index:v1'))||[];}
  return index;
}
function weeklyComplexLink(item){const region=REGIONS.find(row=>row.code===item.code);return region?complexSeoPath(region,item):null;}
function weeklyList(title,rows,value,limit=10){
  if(!rows?.length)return '';
  return `<section><h2>${title}</h2><ol class="weekly-list">${rows.slice(0,limit).map(item=>{const href=weeklyComplexLink(item);return `<li><span class="weekly-name">${href?`<a href="${href}">${htmlEscape(item.name)}</a>`:htmlEscape(item.name)}<small>${htmlEscape([item.sigungu,item.dong].filter(Boolean).join(' '))}${item.area?` · 전용 ${Math.round(item.area)}㎡`:''}${item.date?` · ${htmlEscape(item.date.slice(5).replace('-','.'))}`:''}</small></span><strong>${htmlEscape(value(item))}</strong></li>`;}).join('')}</ol></section>`;
}
function weeklyShareText(id,report){
  const high=report.rankings?.high||[],drop=report.rankings?.drop||[],volume=report.rankings?.volume||[],cur=report.curation||{},lines=[`[호머치] 이번 주 아파트 흐름 (${weekLabel(id)})`,''];
  if(high.length){lines.push('▲ 신고가 TOP 5');high.slice(0,5).forEach((item,i)=>lines.push(`${i+1}. ${item.name}(${item.sigungu}) 전용 ${Math.round(item.area)}㎡ ${formatAmount(item.amountManwon)}`));lines.push('');}
  if(drop.length){lines.push('▼ 급락 TOP 5');drop.slice(0,5).forEach((item,i)=>lines.push(`${i+1}. ${item.name}(${item.sigungu}) ${formatAmount(item.amountManwon)} (${Math.round(item.changePercent*10)/10}%)`));lines.push('');}
  if(cur.regionHighlightsByRatio?.length){lines.push(`신고가 비중 높은 지역: ${cur.regionHighlightsByRatio.slice(0,3).map(item=>`${item.sigungu} ${Math.round(item.ratio*100)}%`).join(', ')}`);}
  if(volume[0])lines.push(`거래 많은 단지: ${volume.slice(0,3).map(item=>`${item.name}(${item.count}건)`).join(', ')}`);
  lines.push('',`자세히 보기: https://homuch.com/weekly/${id}`,'※ 국토교통부 실거래가 신고 자료 기준 참고용 정보입니다.');
  return lines.join('\n');
}
async function getWeeklyReportPage(req,res,url){
  try{
    const index=await ensureWeeklyArchive();
    if(!index.length)return json(res,503,{error:'주간 리포트를 준비하고 있습니다. 잠시 후 다시 확인해 주세요.'});
    const requested=url.pathname.match(/\d{4}-\d{2}-\d{2}/)?.[0];
    if(!requested){res.writeHead(302,{Location:`/weekly/${index[0].id}`,'Cache-Control':'public, max-age=600'});return res.end();}
    const report=await getCache(`weekly-report:v1:${requested}`);
    if(!report)return json(res,404,{error:'해당 주의 리포트가 없습니다.'});
    const r=report.rankings||{},cur=report.curation||{},label=weekLabel(requested),base=absoluteBase(req),pos=index.findIndex(item=>item.id===requested);
    const title=`이번 주 아파트 흐름 · ${label} | 호머치 주간 리포트`,headline=weeklyHeadline(report);
    const desc=`${label} 아파트 실거래 주간 리포트. ${headline}. 신고가·급락·거래량 TOP 10과 전고점 대비 하락률을 정리했습니다.`;
    const scope=(report.regionScope||[]).map(item=>item.sigungu).join(', ');
    const districts=(cur.regionHighlightsByRatio||[]).slice(0,5);
    const body=`
        <p class="privacy-eyebrow">HOMUCH · WEEKLY REPORT</p>
        <h1>이번 주 아파트 흐름</h1>
        <p class="privacy-effective">${htmlEscape(label)} · 집계 ${htmlEscape(koreaDate(report.generatedAt).toISOString().slice(0,16).replace('T',' '))} 기준</p>
        <p class="weekly-lead">${htmlEscape(headline)}.</p>
        <div class="weekly-share"><button type="button" data-share-kakao>카카오톡 공유</button><button type="button" data-share-copy>링크 복사</button><button type="button" data-share-text>요약 텍스트 복사</button></div>
        <textarea id="weeklyShareText" class="visually-hidden" readonly aria-hidden="true" tabindex="-1">${htmlEscape(weeklyShareText(requested,report))}</textarea>
        ${weeklyList('신고가 TOP 10',r.high,item=>formatAmount(item.amountManwon))}
        ${weeklyList('급락 TOP 10',r.drop,item=>`${Math.round(item.changePercent*10)/10}%`)}
        ${weeklyList('거래량 TOP 10',r.volume,item=>`${item.count}건`)}
        ${weeklyList('신저가 TOP 10',r.low,item=>formatAmount(item.amountManwon))}
        ${districts.length?`<section><h2>신고가 비중이 높은 지역</h2><ol class="weekly-list">${districts.map(item=>{const region=REGIONS.find(row=>row.code===item.region);return `<li><span class="weekly-name">${region?`<a href="${regionSeoPath(region)}">${htmlEscape(item.sigungu)}</a>`:htmlEscape(item.sigungu)}<small>${htmlEscape(item.sido)} · 거래 ${item.total}건 중 신고가 ${item.high}건</small></span><strong>${Math.round(item.ratio*100)}%</strong></li>`;}).join('')}</ol></section>`:''}
        ${weeklyList(`전고점 대비 하락률 TOP 5 <small>(${(cur.peakSince||'202001').slice(0,4)}년 이후 최고가 기준)</small>`,cur.peakDrop,item=>`${item.changePercent}%`,5)}
        ${weeklyList('고점 회복률 TOP 5',cur.peakRecovery,item=>`회복 ${Math.round(item.recoveryPercent)}%`,5)}
        <section><h2>집계 기준</h2><p>최근 7일 동안 신고된 매매 거래를 같은 단지·같은 전용면적의 이전 6개월 거래와 비교했습니다. 대상 지역: ${htmlEscape(scope||'주요 지역')}. 실거래 신고는 계약 후 30일 이내에 이루어지므로 이후 자료가 추가될 수 있으며, 이 리포트는 투자 권유가 아닌 참고용 정보입니다.</p></section>
        <nav class="weekly-nav" aria-label="다른 주 리포트">${index[pos+1]?`<a href="/weekly/${index[pos+1].id}">← ${htmlEscape(weekLabel(index[pos+1].id))}</a>`:'<span></span>'}${pos>0?`<a href="/weekly/${index[pos-1].id}">${htmlEscape(weekLabel(index[pos-1].id))} →</a>`:''}</nav>
        ${index.length>1?`<section><h2>지난 리포트</h2><ul class="weekly-archive">${index.slice(0,12).map(item=>`<li><a href="/weekly/${item.id}"${item.id===requested?' aria-current="page"':''}>${htmlEscape(weekLabel(item.id))}</a><small>${htmlEscape(item.headline||'')}</small></li>`).join('')}</ul></section>`:''}
        <a class="privacy-back" href="/">호머치에서 단지 시세 보기</a>`;
    const page=renderStaticShell({title,desc,canonical:`${base}/weekly/${requested}`,body,jsonLd:{'@context':'https://schema.org','@type':'Article',headline:`이번 주 아파트 흐름 (${label})`,datePublished:report.generatedAt,dateModified:report.generatedAt,author:{'@type':'Organization',name:'호머치'},publisher:{'@type':'Organization',name:'호머치'},mainEntityOfPage:`${base}/weekly/${requested}`,description:desc}});
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'public, s-maxage=1800, stale-while-revalidate=86400'});res.end(page);
  }catch(error){json(res,502,{error:error.message||'주간 리포트를 불러오지 못했습니다.'});}
}
// 소개·약관과 같은 카드형 문서 틀을 재사용해 정적 페이지를 만듭니다.
function renderStaticShell({title,desc,canonical,body,jsonLd}){
  const template=fs.readFileSync(path.join(ROOT,'public','about.html'),'utf8');
  return template
    .replace(/<title>[\s\S]*?<\/title>/,`<title>${htmlEscape(title)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/,`<meta name="description" content="${htmlEscape(desc)}">`)
    .replace(/<meta property="og:title" content="[^"]*">/,`<meta property="og:title" content="${htmlEscape(title)}">`)
    .replace(/<meta property="og:description" content="[^"]*">/,`<meta property="og:description" content="${htmlEscape(desc)}">`)
    .replace(/<meta property="og:url" content="[^"]*">/,`<meta property="og:url" content="${htmlEscape(canonical)}">`)
    .replace(/<link rel="canonical" href="[^"]*">/,`<link rel="canonical" href="${htmlEscape(canonical)}">`)
    .replace('</head>',`<link rel="stylesheet" href="/weekly.css?v=1">${jsonLd?`<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g,'\\u003c')}</script>`:''}</head>`)
    .replace(/(<article class="privacy-card">)[\s\S]*?(<\/article>)/,`$1${body}$2`)
    .replace('</body>','<script src="/share.js?v=1" defer></script></body>');
}
async function getWeeklyRss(res){
  try{
    const index=await ensureWeeklyArchive();
    const items=index.slice(0,30).map(item=>`<item><title>${htmlEscape(`이번 주 아파트 흐름 (${weekLabel(item.id)})`)}</title><link>https://homuch.com/weekly/${item.id}</link><guid isPermaLink="true">https://homuch.com/weekly/${item.id}</guid><pubDate>${new Date(item.generatedAt).toUTCString()}</pubDate><description>${htmlEscape(item.headline||'')}</description></item>`).join('');
    const xml=`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>호머치 주간 아파트 리포트</title><link>https://homuch.com/weekly</link><atom:link href="https://homuch.com/rss.xml" rel="self" type="application/rss+xml"/><description>국토교통부 실거래가로 정리한 주간 신고가·급락·거래량 리포트</description><language>ko</language>${index[0]?`<lastBuildDate>${new Date(index[0].generatedAt).toUTCString()}</lastBuildDate>`:''}${items}</channel></rss>`;
    res.writeHead(200,{'Content-Type':'application/rss+xml; charset=utf-8','Cache-Control':'public, s-maxage=3600'});res.end(xml);
  }catch(error){json(res,502,{error:error.message||'RSS를 만들지 못했습니다.'});}
}
