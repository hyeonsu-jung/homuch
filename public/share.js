// 공유 버튼 공통 처리: 카카오톡 공유(카카오 JS SDK), 링크 복사, 요약 텍스트 복사.
// [data-share-kakao] [data-share-copy] [data-share-text] 버튼이면 어디서든 동작하며, data-share-url이 없으면 현재 주소를 씁니다.
(function(){
  if(window.homuchShare)return;
  let kakaoReady=null;
  function loadKakao(){
    if(kakaoReady)return kakaoReady;
    kakaoReady=(async()=>{
      const config=await fetch('/api/map-config',{headers:{Accept:'application/json'}}).then(r=>r.json());
      if(!config.mapKey)throw new Error('카카오 키가 없습니다.');
      if(!window.Kakao){await new Promise((resolve,reject)=>{const script=document.createElement('script');script.src='https://t1.kakaocdn.net/kakao_js_sdk/2.7.4/kakao.min.js';script.crossOrigin='anonymous';script.onload=resolve;script.onerror=()=>reject(new Error('카카오 SDK를 불러오지 못했습니다.'));document.head.append(script);});}
      if(!window.Kakao.isInitialized())window.Kakao.init(config.mapKey);
      return window.Kakao;
    })();
    kakaoReady.catch(()=>{kakaoReady=null;});
    return kakaoReady;
  }
  function flash(button,text){if(!button)return;const original=button.dataset.label||button.textContent;button.dataset.label=original;button.textContent=text;clearTimeout(button._flash);button._flash=setTimeout(()=>{button.textContent=original;},1600);}
  async function copyText(text,button,done){
    try{await navigator.clipboard.writeText(text);flash(button,done);}
    catch{const area=document.createElement('textarea');area.value=text;area.setAttribute('readonly','');area.style.cssText='position:fixed;top:0;left:0;opacity:0';document.body.append(area);area.select();let ok=false;try{ok=document.execCommand('copy');}catch{}area.remove();if(ok)flash(button,done);else prompt('아래 내용을 복사해 주세요.',text);}
  }
  async function kakao(url,button){
    try{const Kakao=await loadKakao();Kakao.Share.sendScrap({requestUrl:url});}
    catch(error){console.warn('[homuch] 카카오톡 공유 실패:',error.message);await copyText(url,button,'링크 복사됨');}
  }
  window.homuchShare={kakao,copy:(url,button)=>copyText(url,button,'복사됨'),copyText};
  document.addEventListener('click',event=>{
    const button=event.target.closest('[data-share-kakao],[data-share-copy],[data-share-text]');if(!button)return;
    const url=button.dataset.shareUrl||location.href.split('#')[0];
    if(button.hasAttribute('data-share-kakao'))kakao(url,button);
    else if(button.hasAttribute('data-share-copy'))copyText(url,button,'복사됨');
    else{const source=document.getElementById(button.dataset.shareText||'weeklyShareText');if(source)copyText(source.value||source.textContent,button,'복사됨 · 블로그·카페에 붙여넣기');}
  });
})();
