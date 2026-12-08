const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

loadEnv();
const PORT = Number(process.env.PORT || 3000);
const KEY = process.env.MOLIT_SERVICE_KEY || '';
const APT_INFO_KEY = process.env.KAPT_SERVICE_KEY || KEY;
const RENT_KEY = process.env.RENT_SERVICE_KEY || KEY;
const ENDPOINT = 'https://apis.data.go.kr/1613000/RTMSDataSvcAptTrade/getRTMSDataSvcAptTrade';
const RENT_ENDPOINT = 'https://apis.data.go.kr/1613000/RTMSDataSvcAptRent/getRTMSDataSvcAptRent';
const APT_LIST_ENDPOINT = 'https://apis.data.go.kr/1613000/AptListService4/getSigunguAptList4';
const APT_BASIS_ENDPOINT = 'https://apis.data.go.kr/1613000/AptBasisInfoServiceV5/getAphusBassInfoV5';
const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const CACHE_TABLE = process.env.SUPABASE_CACHE_TABLE || 'api_cache';
const TX_DAILY_BUDGET = Number(process.env.MOLIT_DAILY_BUDGET || 8000);
const RENT_DAILY_BUDGET = Number(process.env.RENT_DAILY_BUDGET || 8000);
const KAPT_DAILY_BUDGET = Number(process.env.KAPT_DAILY_BUDGET || 4000);
const UPSTREAM_GAP_MS = Number(process.env.UPSTREAM_GAP_MS || 350);
const UPSTREAM_CONCURRENCY = Math.min(6,Math.max(1,Number(process.env.UPSTREAM_CONCURRENCY) || 5));
const ROOT = __dirname;
const REGIONS = require('./public/regions.json');
const MIME = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml' };
const cache = new Map();
const inFlight = new Map();
const dailyUsage = new Map();
let upstreamActive = 0;
const upstreamSlotWaiters = [];
let upstreamStartQueue = Promise.resolve();
let lastUpstreamAt = 0;

function cacheTtl(key) {
  if (key.startsWith('transactions:') || key.startsWith('rents:')) {
    const prefix=key.startsWith('transactions:')?'transactions:':'rents:';
    const month = key.slice(prefix.length).split(':').at(-1);
    const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit'}).formatToParts(new Date()).map(part=>[part.type,part.value]));
    const now = new Date(Number(parts.year),Number(parts.month)-1,1);
    const currentMonth = `${parts.year}${parts.month}`;
    const last = new Date(now.getFullYear(),now.getMonth()-1,1);
    const lastMonth = `${last.getFullYear()}${String(last.getMonth()+1).padStart(2,'0')}`;
    return month === currentMonth || month === lastMonth ? 60*60_000 : 7*24*60*60_000;
  }
  if (key.startsWith('apt-list:')) return 24*60*60_000;
  if (key.startsWith('apt-basis:')) return 7*24*60*60_000;
  return 24*60*60_000;
}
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
async function upstreamFetch(url,options,bucket,budget) {
  await acquireUpstreamSlot();
  try {
    await reserveDailyCall(bucket,budget);
    await paceUpstreamStart();
    return await fetch(url,options);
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
    const response = await upstreamFetch(url, { signal: AbortSignal.timeout(20000), headers: { Accept: 'application/xml,text/xml' } },'molit',TX_DAILY_BUDGET);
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
      const response=await upstreamFetch(url,{signal:AbortSignal.timeout(20000),headers:{Accept:'application/xml,text/xml'}},'rent',RENT_DAILY_BUDGET);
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
  return String(value || '').normalize('NFKC').replace(/[\s()[\]{}·.,\-_]/g,'').toLocaleLowerCase('ko');
}
async function requestAptXml(endpoint, params) {
  const url = new URL(endpoint);
  url.searchParams.set('serviceKey', APT_INFO_KEY);
  for (const [key,value] of Object.entries(params)) url.searchParams.set(key,String(value));
  const response = await upstreamFetch(url,{signal:AbortSignal.timeout(20000),headers:{Accept:'application/xml,text/xml'}},'kapt',KAPT_DAILY_BUDGET);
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
function monthsBetween(from, to) {
  const [fy,fm] = from.split('-').map(Number), [ty,tm] = to.split('-').map(Number);
  if (!fy || !fm || !ty || !tm || from > to) throw new Error('조회 기간을 확인해 주세요.');
  const months=[];
  for(let y=fy,m=fm; y<ty || (y===ty && m<=tm); ){ months.push(`${y}${String(m).padStart(2,'0')}`); if(++m===13){m=1;y++;} }
  if(months.length>24) throw new Error('한 번에 조회할 수 있는 기간은 최대 24개월입니다.');
  return months;
}
function json(res,status,body,cacheControl='no-store') { res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':cacheControl}); res.end(JSON.stringify(body)); }
async function handleRequest(req,res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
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
      return json(res,200,{items,months,observedAt,region,hasData:items.length>0,householdInfo},'public, s-maxage=3600, stale-while-revalidate=86400');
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
  fs.readFile(file,(err,body)=>{if(err){res.writeHead(404);return res.end('Not found');}res.writeHead(200,{'Content-Type':MIME[path.extname(file)]||'application/octet-stream'});res.end(body);});
}
if(require.main===module)http.createServer(handleRequest).listen(PORT,()=>console.log(`아파트 실거래 조회 서비스: http://localhost:${PORT}`));
module.exports=handleRequest;
