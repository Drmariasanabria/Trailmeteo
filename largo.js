'use strict';
/* TrailMeteo 18 · Previsión de 15 días y largo plazo para el lugar elegido, a su altitud.
   1. 15 días: Open-Meteo (mejor modelo, hasta 16 días) + el conjunto de ECMWF (51 miembros) para dar la horquilla de cada
      día (percentiles 10–90) y la probabilidad de lluvia y de nieve. La confianza baja con los días y con la dispersión.
   2. Semanas 3 a 6: tendencia semanal de ECMWF EC46 respecto a lo normal (anomalías frente al clima del propio modelo).
   3. Próximos meses: anomalías mensuales de ECMWF SEAS5. Orientativo: la fiabilidad estacional en la Península es baja.
   Las anomalías no están corregidas de sesgo localmente y la rejilla del largo plazo es de unos 36 km. */
(function(){
const D=86400000;
const LG={key:'',seq:0,fc:null,ens:null,seas:null,err:{},sel:null};
const WD=new Intl.DateTimeFormat('es-ES',{weekday:'short'}),DM=new Intl.DateTimeFormat('es-ES',{day:'numeric',month:'short'}),MON=new Intl.DateTimeFormat('es-ES',{month:'long'});
const cap=s=>s.charAt(0).toUpperCase()+s.slice(1);
const q=(a,p)=>{const v=a.filter(finite).sort((x,y)=>x-y);if(!v.length)return null;const i=(v.length-1)*p,lo=Math.floor(i),hi=Math.ceil(i);return v[lo]+(v[hi]-v[lo])*(i-lo)};
const r1=v=>finite(v)?Math.round(v*10)/10:null;
const sign=v=>(v>0?'+':v<0?'−':'')+fmt(Math.abs(v),Math.abs(v)<10?1:0);

/* ---------- Cálculos (puros, se prueban sin red) ---------- */
/* Conjunto horario → por día local: percentiles de máxima, mínima, lluvia y nieve, y probabilidades. */
function dailyEnsemble(d){const h=d?.hourly;if(!h?.time)return[];const off=(d.utc_offset_seconds||0)*1000,members=v=>Object.keys(h).filter(k=>k===v||k.startsWith(v+'_member'));
 const day=i=>Math.floor((h.time[i]*1000+off)/D),days=new Map();h.time.forEach((t,i)=>{const k=day(i);if(!days.has(k))days.set(k,[]);days.get(k).push(i)});
 const T=members('temperature_2m'),P=members('precipitation'),S=members('snowfall');
 return[...days.entries()].filter(([,ix])=>ix.length>=18).map(([k,ix])=>{const per=(keys,f)=>keys.map(m=>f(ix.map(i=>h[m][i]).filter(finite))).filter(finite);
  const tx=per(T,a=>a.length?Math.max(...a):null),tn=per(T,a=>a.length?Math.min(...a):null),pr=per(P,a=>a.length?a.reduce((s,x)=>s+x,0):null),sn=per(S,a=>a.length?a.reduce((s,x)=>s+x,0):null);
  return{day:k*D-off,n:tx.length,tmax:[q(tx,.1),q(tx,.5),q(tx,.9)],tmin:[q(tn,.1),q(tn,.5),q(tn,.9)],rain:[q(pr,.1),q(pr,.5),q(pr,.9)],snow:[q(sn,.1),q(sn,.5),q(sn,.9)],
   pRain:pr.length?pr.filter(x=>x>=1).length/pr.length:null,pSnow:sn.length?sn.filter(x=>x>=1).length/sn.length:null}})}
/* Confianza del día: por plazo y por la dispersión de la máxima entre miembros. */
function confidence(i,e){const spread=e&&finite(e.tmax[2])&&finite(e.tmax[0])?e.tmax[2]-e.tmax[0]:null;let s=i<4?3:i<8?2:1;if(finite(spread)){if(spread>8)s=Math.min(s,1);else if(spread>5)s=Math.min(s,2);else if(spread<3&&i<10)s=Math.min(3,s+1)}return[null,'Baja','Media','Alta'][s]}
/* Serie del largo plazo: busca la variable aunque venga con sufijo de modelo. */
function series(block,name){if(!block)return null;const keys=Object.keys(block),k=keys.includes(name)?name:keys.find(x=>x.startsWith(name+'_')&&!/^_(anomaly|mean|gt|lt|max|min|sum)/.test(x.slice(name.length)));return k?block[k]:null}
/* Anomalía relativa (%) a partir de la media prevista y su anomalía: clima = media − anomalía. */
function pct(mean,anom){if(!finite(mean)||!finite(anom))return null;const clim=mean-anom;return clim>.05?Math.round(anom/clim*100):null}
function tempWord(a){if(!finite(a))return['—','n'];if(a>=2)return['Mucho más cálido','w3'];if(a>=1)return['Más cálido','w2'];if(a>=.4)return['Algo más cálido','w1'];if(a<=-2)return['Mucho más frío','c3'];if(a<=-1)return['Más frío','c2'];if(a<=-.4)return['Algo más frío','c1'];return['Normal','n']}
function wetWord(p,a){const v=finite(p)?p:null;if(v==null){if(!finite(a))return['—','n'];return a>.2?['Más húmedo','h1']:a<-.2?['Más seco','s1']:['Normal','n']}if(v>=40)return['Mucho más húmedo','h2'];if(v>=15)return['Más húmedo','h1'];if(v<=-40)return['Mucho más seco','s2'];if(v<=-15)return['Más seco','s1'];return['Normal','n']}
function periods(block,start){const t=block?.time||[];const get=n=>series(block,n)||[];const ta=get('temperature_2m_anomaly'),pm=get('precipitation_mean'),pa=get('precipitation_anomaly'),sm=get('snowfall_mean'),sa=get('snowfall_anomaly'),da=get('snow_depth_anomaly');
 return t.map((iso,i)=>({t:typeof iso==='number'?iso*1000:Date.parse(iso),ta:r1(ta[i]),pa:pa[i],pp:pct(pm[i],pa[i]),sa:sa[i],sp:pct(sm[i],sa[i]),da:da[i]})).filter(p=>finite(p.t)&&p.t>=start-3*D)}

/* ---------- Datos ---------- */
function place(){const l=S.location||{};return{name:l.name||'Picos de Europa',lat:+(+l.lat).toFixed(3),lon:+(+l.lon).toFixed(3),ele:finite(l.ele)?Math.round(l.ele):null}}
async function load(force=false){const p=place();if(!finite(p.lat))return;const key=[p.lat,p.lon,p.ele].join();if(key===LG.key&&!force&&LG.fc)return;LG.key=key;const my=++LG.seq;LG.fc=LG.ens=LG.seas=null;LG.err={};render();
 const base={latitude:p.lat,longitude:p.lon,timezone:'auto'};if(finite(p.ele))base.elevation=String(p.ele);
 const fc=json('https://api.open-meteo.com/v1/forecast?'+new URLSearchParams({...base,daily:'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum,precipitation_probability_max,wind_gusts_10m_max',hourly:'freezing_level_height',forecast_days:'16',timeformat:'unixtime'}),force?0:1800000)
  .then(d=>{if(my===LG.seq){LG.fc=d;render()}}).catch(e=>{if(my===LG.seq){LG.err.fc=e.message;render()}});
 const ens=json('https://ensemble-api.open-meteo.com/v1/ensemble?'+new URLSearchParams({...base,hourly:'temperature_2m,precipitation,snowfall',models:'ecmwf_ifs025',forecast_days:'15',timeformat:'unixtime'}),force?0:3*3600000)
  .then(d=>{if(my===LG.seq){LG.ens=dailyEnsemble(d);render()}}).catch(e=>{if(my===LG.seq){LG.err.ens=e.message;render()}});
 const vars='temperature_2m_mean,temperature_2m_anomaly,precipitation_mean,precipitation_anomaly,snowfall_mean,snowfall_anomaly';
 const tries=[{...base,weekly:vars,monthly:vars+',snow_depth_anomaly',models:'ecmwf_seasonal_ensemble_mean_seamless'},{...base,weekly:vars,monthly:vars+',snow_depth_anomaly'},{...base,weekly:'temperature_2m_anomaly,precipitation_anomaly',monthly:'temperature_2m_anomaly,precipitation_anomaly'}];
 const seas=(async()=>{let last;for(const t of tries){try{const d=await json('https://seasonal-api.open-meteo.com/v1/seasonal?'+new URLSearchParams(t),force?0:6*3600000);if(d?.weekly||d?.monthly)return d;last=Error(d?.reason||'sin datos')}catch(e){last=e}}throw last})()
  .then(d=>{if(my===LG.seq){LG.seas=d;render()}}).catch(e=>{if(my===LG.seq){LG.err.seas=e?.message||'no disponible';render()}});
 await Promise.allSettled([fc,ens,seas])}

/* ---------- Pintado ---------- */
const spin=t=>`<p class="muted lg-wait"><span class="spinner"></span>${t}</p>`;
function days(){const d=LG.fc?.daily;if(!d?.time)return[];const fz=hours(LG.fc);
 return d.time.map((t,i)=>{const day=t*1000,e=(LG.ens||[]).find(x=>Math.abs(x.day-day)<3*3600000)||null,f=fz.filter(r=>r.time>=day&&r.time<day+D).map(r=>r.freezing_level_height).filter(finite),band=f.length&&globalThis.TMSnow?.snowBand?TMSnow.snowBand(Math.min(...f)):null;
  return{day,i,code:d.weather_code?.[i],tmax:d.temperature_2m_max?.[i],tmin:d.temperature_2m_min?.[i],rain:d.precipitation_sum?.[i],snow:d.snowfall_sum?.[i],prob:d.precipitation_probability_max?.[i],gust:d.wind_gusts_10m_max?.[i],line:band?.mid??null,e,conf:confidence(i,e)}}).filter(x=>x.day+D>Date.now()).slice(0,16)}
function chart(ds){if(ds.length<3)return'';const W=Math.max(640,ds.length*56),Hh=210,px=28,top=18,bot=58,iw=W-px*2,ih=Hh-top-bot,x=i=>px+iw*(i+.5)/ds.length;
 const vals=ds.flatMap(d=>[d.tmax,d.tmin,...(d.e?[d.e.tmax[2],d.e.tmin[0]]:[])]).filter(finite),lo=Math.floor(Math.min(...vals)-1),hi=Math.ceil(Math.max(...vals)+1),y=v=>top+ih*(1-(v-lo)/Math.max(1,hi-lo));
 const band=(k)=>{const pts=ds.filter(d=>d.e&&finite(d.e[k][0])&&finite(d.e[k][2]));if(pts.length<2)return'';return`<path class="lg-band lg-band-${k}" d="M${pts.map(d=>`${x(d.i)},${y(d.e[k][2])}`).join('L')}L${[...pts].reverse().map(d=>`${x(d.i)},${y(d.e[k][0])}`).join('L')}Z"/>`};
 const line=(k,c)=>{const pts=ds.filter(d=>finite(d[k]));return`<path class="lg-l ${c}" d="M${pts.map(d=>`${x(d.i)},${y(d[k])}`).join('L')}"/>${pts.map(d=>`<circle class="${c}" cx="${x(d.i)}" cy="${y(d[k])}" r="3"/><text class="lg-v ${c}" x="${x(d.i)}" y="${y(d[k])+(k==='tmax'?-8:15)}">${Math.round(d[k])}°</text>`).join('')}`};
 const maxP=Math.max(5,...ds.flatMap(d=>[d.rain,d.e?.rain[2]]).filter(finite)),bh=34,by=Hh-bot+12,bw=Math.min(22,iw/ds.length*.5);
 const bars=ds.map(d=>{const v=d.rain||0,s=d.snow||0,h=v/maxP*bh,p90=d.e?.rain[2],h9=finite(p90)?p90/maxP*bh:0;return`${h9>h?`<rect class="lg-p90" x="${x(d.i)-bw/2}" y="${by+bh-h9}" width="${bw}" height="${h9}" rx="3"/>`:''}<rect class="lg-bar${s>=1?' snow':''}" x="${x(d.i)-bw/2}" y="${by+bh-h}" width="${bw}" height="${Math.max(h,v>0?2:0)}" rx="3"/>${v>=1?`<text class="lg-bv" x="${x(d.i)}" y="${by+bh-h-3}">${Math.round(v)}</text>`:''}`}).join('');
 const grid=[...Array(4)].map((_,k)=>{const v=lo+(hi-lo)*k/3;return`<line class="lg-g" x1="${px}" x2="${W-px}" y1="${y(v)}" y2="${y(v)}"/><text class="lg-gl" x="4" y="${y(v)+4}">${Math.round(v)}°</text>`}).join('');
 const conf=ds.map(d=>`<rect class="lg-c lg-c-${(d.conf||'').toLowerCase()}" x="${x(d.i)-iw/ds.length/2+1}" y="2" width="${iw/ds.length-2}" height="4" rx="2"/>`).join('');
 return`<div class="lg-chartwrap" role="img" aria-label="Temperatura máxima y mínima con su horquilla y precipitación de los próximos ${ds.length} días"><svg class="lg-chart" viewBox="0 0 ${W} ${Hh}" width="${W}" height="${Hh}">${grid}${conf}${band('tmax')}${band('tmin')}${line('tmax','mx')}${line('tmin','mn')}${bars}${ds.map(d=>`<text class="lg-dl" x="${x(d.i)}" y="${Hh-4}">${esc(WD.format(new Date(d.day)).replace('.',''))} ${new Date(d.day).getDate()}</text>`).join('')}</svg></div>`}
function dayCard(d){const w=weather(d.code),e=d.e,rg=a=>a&&finite(a[0])&&finite(a[2])?`${Math.round(a[0])}…${Math.round(a[2])}°`:'',pr=finite(e?.pRain)?Math.round(e.pRain*100):d.prob;
 return`<article class="lg-day c-${(d.conf||'').toLowerCase()}${LG.sel===d.i?' sel':''}" data-lg-day="${d.i}" tabindex="0"><header><b>${d.i===0?'Hoy':d.i===1?'Mañana':cap(WD.format(new Date(d.day)).replace('.',''))}</b><small>${esc(DM.format(new Date(d.day)))}</small></header>
  <span class="lg-ic" aria-hidden="true">${w[0]}</span><span class="lg-wt">${esc(w[1])}</span>
  <p class="lg-t"><b>${finite(d.tmax)?Math.round(d.tmax)+'°':'—'}</b><span>${finite(d.tmin)?Math.round(d.tmin)+'°':'—'}</span></p>${e?`<p class="lg-rg" title="Horquilla del conjunto (10–90 %)">máx. ${rg(e.tmax)}</p>`:''}
  <p class="lg-pr"><i style="--p:${finite(pr)?pr:0}%"></i><span>${finite(pr)?pr+' %':'—'} · ${finite(d.rain)?fmt(r1(d.rain),1)+' mm':'—'}</span></p>
  ${(d.snow>=.5||e?.pSnow>=.2)?`<p class="lg-sn">❄ ${finite(d.snow)&&d.snow>=.5?fmt(Math.round(d.snow))+' cm':'posible'}${finite(e?.pSnow)?` · ${Math.round(e.pSnow*100)} %`:''}</p>`:''}
  <p class="lg-mt">${finite(d.gust)?`Rachas ${Math.round(d.gust)} km/h`:''}${finite(d.line)?`<br>Cota nieve ~${fmt(d.line)} m`:''}</p><span class="lg-conf">Confianza ${esc(d.conf||'—')}</span></article>`}
function anomCard(p,kind){const [tw,tc]=tempWord(p.ta),[ww,wc]=wetWord(p.pp,p.pa),snowTxt=finite(p.sp)&&Math.abs(p.sp)>=20&&(p.sa||0)!==0?(Math.abs(p.sp)>150?`Nieve muy ${p.sp>0?'por encima':'por debajo'} de lo normal`:`Nieve ${p.sp>0?'+':''}${p.sp} %`):finite(p.da)&&Math.abs(p.da)>=.02?`Manto ${p.da>0?'por encima':'por debajo'} de lo normal`:'';
 const label=kind==='w'?`Semana del ${DM.format(new Date(p.t))}`:cap(MON.format(new Date(p.t)));
 return`<article class="lg-an"><h4>${esc(label)}</h4><p class="lg-chip t-${tc}"><b>${esc(tw)}</b>${finite(p.ta)?`<span>${sign(p.ta)} °C</span>`:''}</p><p class="lg-chip t-${wc}"><b>${esc(ww)}</b>${finite(p.pp)?`<span>${p.pp>0?'+':''}${p.pp} %</span>`:''}</p>${snowTxt?`<p class="lg-snx">${esc(snowTxt)}</p>`:''}</article>`}
function render(){const el=$('#largoApp');if(!el||S.tab!=='largo')return;const p=place(),ds=days(),now=Date.now();
 const wk=periods(LG.seas?.weekly,now).filter(x=>x.t>=now+11*D).slice(0,4),mo=periods(LG.seas?.monthly,now).filter(x=>x.t+20*D>=now).slice(0,6),firstWeek=periods(LG.seas?.weekly,now);
 el.innerHTML=`<header class="lg-top"><p class="eyebrow">Previsión extendida · ${esc(p.name)}${finite(p.ele)?` · ${fmt(p.ele)} m`:''}</p><h2>15 días y largo plazo</h2><p class="lg-sub">Del detalle de los próximos días a la tendencia de los próximos meses. Cuanto más lejos, menos certeza: cada bloque lo dice.</p>
  <ol class="lg-ruler" aria-label="Fiabilidad según el plazo"><li class="r3"><b>Días 1–4</b><span>Fiable</span></li><li class="r2"><b>Días 5–8</b><span>Bastante fiable</span></li><li class="r1"><b>Días 9–15</b><span>Tendencia con horquilla</span></li><li class="r0"><b>Semanas 3–6</b><span>Tendencia frente a lo normal</span></li><li class="rm"><b>Meses</b><span>Orientativo</span></li></ol></header>
 <section class="card lg-sec"><div class="lg-h"><div><p class="eyebrow">Próximos 15 días <span class="pv pv-mod">Modelo</span></p><h3>Día a día, con su horquilla</h3></div><div class="lg-key"><span><i class="k-mx"></i>Máxima</span><span><i class="k-mn"></i>Mínima</span><span><i class="k-band"></i>Horquilla 10–90 %</span><span><i class="k-bar"></i>Lluvia (mm)</span><span><i class="k-snow"></i>Nieve</span></div></div>
  ${ds.length?chart(ds)+`<div class="lg-days">${ds.map(dayCard).join('')}</div>`:LG.err.fc?`<p class="muted">No se pudo consultar la previsión: ${esc(LG.err.fc)}</p>`:spin('Consultando la previsión de 16 días…')}
  ${!LG.ens&&!LG.err.ens&&ds.length?spin('Calculando la horquilla con los 51 miembros de ECMWF…'):''}
  <p class="footnote">Valor central: el mejor modelo disponible para este punto (Open-Meteo), corregido a ${finite(p.ele)?fmt(p.ele)+' m':'la altitud del terreno'}. Horquilla y probabilidades: conjunto ECMWF IFS de 51 miembros${LG.err.ens?' (no disponible ahora)':''}. La banda de colores de arriba es la confianza de cada día.</p></section>
 <section class="card lg-sec"><div class="lg-h"><div><p class="eyebrow">Semanas 3 a 6 <span class="pv pv-mod">Modelo</span></p><h3>Tendencia respecto a lo normal</h3></div></div>
  ${wk.length?`<div class="lg-ans">${wk.map(x=>anomCard(x,'w')).join('')}</div>`:firstWeek.length?'<p class="muted">Sin semanas más allá de los 15 días en esta pasada.</p>':LG.err.seas?`<p class="muted">El largo plazo no está disponible ahora (${esc(LG.err.seas)}).</p>`:spin('Consultando ECMWF EC46…')}
  <p class="footnote">ECMWF EC46 (conjunto, se actualiza a diario): media semanal comparada con el clima del propio modelo para esa época. Sirve para saber si viene una racha fría, cálida, seca o húmeda, no el tiempo de un día concreto.</p></section>
 <section class="card lg-sec"><div class="lg-h"><div><p class="eyebrow">Próximos meses <span class="pv pv-mod">Modelo</span></p><h3>Tendencia estacional</h3></div></div>
  ${mo.length?`<div class="lg-ans lg-months">${mo.map(x=>anomCard(x,'m')).join('')}</div>`:LG.err.seas?`<p class="muted">El largo plazo no está disponible ahora (${esc(LG.err.seas)}).</p>`:spin('Consultando ECMWF SEAS5…')}
  <p class="footnote">ECMWF SEAS5 (se actualiza cada mes): anomalía mensual frente al clima del modelo, en una rejilla de unos 36 km. En la Península la fiabilidad estacional es baja, sobre todo para la precipitación: tómalo como una inclinación, nunca como previsión. Contrasta con la <a href="https://www.aemet.es/es/serviciosclimaticos/prediccion" target="_blank" rel="noopener">predicción estacional de AEMET</a>.</p></section>`}
let wired=false;function wire(){const el=$('#largoApp');if(!el||wired)return;wired=true;
 el.addEventListener('click',e=>{const c=e.target.closest('[data-lg-day]');if(!c)return;LG.sel=LG.sel===+c.dataset.lgDay?null:+c.dataset.lgDay;render()})}
/* Cielo: pestaña «15 días» junto a Previsión en todas las subnavegaciones del cielo. */
function subnavs(){for(const nav of $$('.subnav[aria-label="Cielo"]')){if(nav.querySelector('[data-nav="largo"]'))continue;const prev=nav.querySelector('[data-tab="now"]');prev?.insertAdjacentHTML('afterend','<button type="button" role="tab" data-nav="largo" aria-selected="false">15 días</button>')}
 const pane=$('#pane-largo');if(pane&&!pane.querySelector('.subnav')){const src=$('#pane-now .subnav');if(src){const c=src.cloneNode(true);for(const b of c.querySelectorAll('[data-tab]')){b.dataset.nav=b.dataset.tab;b.removeAttribute('data-tab');b.classList.remove('active');b.setAttribute('aria-selected','false')}pane.prepend(c)}}}
function mark(t){for(const b of $$('.subnav [data-nav="largo"]')){b.classList.toggle('active',t==='largo');b.setAttribute('aria-selected',String(t==='largo'))}if(t==='largo')for(const b of $$('#pane-largo .subnav [data-nav]:not([data-nav="largo"])')){b.classList.remove('active')}}
async function open(){wire();subnavs();render();await load()}
subnavs();
const prevShow=showTab;showTab=function(t){prevShow.apply(this,arguments);mark(t);if(t==='largo')open()};
const prevRender=typeof renderNow==='function'?renderNow:null;if(prevRender){renderNow=function(){prevRender.apply(this,arguments);if(S.tab==='largo')load()}}
globalThis.TMLargo={dailyEnsemble,confidence,series,pct,tempWord,wetWord,periods,load,open,render,state:LG};
})();
