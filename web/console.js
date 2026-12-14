"use strict";
const el = (id) => document.getElementById(id);
const fmt = (n, digits = 0) => n.toLocaleString("en-US", {maximumFractionDigits: digits});
const states = {
  A: ["Available", "#9ad3bf"], U: ["Unplanned outage", "#c04d2b"],
  P: ["Planned outage", "#4876c5"], D: ["Isolated down", "#d9942f"],
  S: ["Sleeping suspect", "#9053b1"], M: ["Missing", "#8494a8"], R: ["Decommissioned", "#e7ecf2"]
};
let report, mapPage = 0, eventPage = 0, visible = [], firstSlot = 0, endSlot = 0;
let selectedRow = 0, selectedSlot = 0, rowTops = [], rowPitch = 1;
const zone = () => el("tz").value;
const instant = (i) => new Date(Date.parse(report.start) + i * report.slot_seconds * 1000);
const siteOf = (id) => id.slice(0,id.lastIndexOf("-"));
function stamp(i, date = true) {
  return instant(i).toLocaleString("en-GB", {timeZone:zone(), ...(date ? {day:"2-digit",month:"short"} : {}),
    hour:"2-digit", minute:"2-digit", hourCycle:"h23"});
}
function elem(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function axis(id, first, end) {
  const count = Math.min(4, end - first);
  const labels = Array.from({length: count+1}, (_, i) =>
    elem("span", stamp(first + Math.round(i * (end-first) / count))));
  el(id).replaceChildren(...labels);
}
function metrics() {
  const planned = report.incidents.length - report.unplanned;
  const data = [
    ["Downlink traffic", Number(report.traffic_gb).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2}), "GB", fmt(report.clean)+" clean readings", "volume"],
    ["Unplanned incidents", report.unplanned, "", planned+" additional planned incidents", "incident"],
    ["Mean PRB", report.mean_prb ?? "—", "%", fmt(report.prb_samples)+" valid readings", "prb"],
    ["Sleeping suspects", report.suspects.length, "", "Compared with day 1 demand", "sleep"]
  ];
  el("summary").replaceChildren(...data.map(([label,val,unit,note,symbol]) => {
    const card = elem("div",undefined,"metric");
    const title = elem("div",undefined,"metric-top");
    const icon = elem("span",undefined,"metric-icon icon-"+symbol);
    icon.setAttribute("aria-hidden","true");
    title.append(icon,elem("h2",label));
    const value = elem("div",String(val),"value");
    if (unit) value.append(elem("small",unit));
    card.append(title,value,elem("p",note));
    return card;
  }));
}
let trafficView = "all";
let chartStart = 0, chartEnd = 0, chartPeak = 0, chartMax = 1, tickCount = 5;
let inspectedSlot = null;

function drawTraffic() {
  const perDay = 86400 / report.slot_seconds;
  chartStart = trafficView === "all" ? 0 : Number(trafficView) * perDay;
  chartEnd = trafficView === "all" ? report.slots : Math.min(report.slots, chartStart + perDay);
  chartPeak = chartStart;
  const series = report.traffic_by_slot;
  for (let slot = chartStart + 1; slot < chartEnd; slot++) {
    if (series[slot] > series[chartPeak]) chartPeak = slot;
  }
  // Round the tick size in GB while preserving the original five-minute readings.
  const target = Math.max(series[chartPeak] / 1e9, 0.01) / 5;
  const power = 10 ** Math.floor(Math.log10(target));
  const tick = [1, 2, 2.5, 5, 10].find(step => step * power >= target) * power;
  tickCount = Math.max(1, Math.ceil(series[chartPeak] / 1e9 / tick));
  chartMax = tickCount * tick * 1e9;
  const labels = Array.from({length:tickCount+1}, (_, i) => elem("span",fmt((tickCount-i)*tick,3)));
  el("volumeAxis").replaceChildren(...labels);
  axis("trafficAxis",chartStart,chartEnd);
  inspectedSlot = null;
  paintTraffic();
}

function paintTraffic() {
  const canvas = el("trafficPlot");
  const width = Math.max(1,canvas.clientWidth), height = canvas.clientHeight;
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(width*scale);
  canvas.height = Math.round(height*scale);
  const ctx = canvas.getContext("2d");
  ctx.scale(scale,scale);
  const top = 5, bottom = height-5;
  const series = report.traffic_by_slot;
  const x = slot => width*(slot-chartStart+0.5)/(chartEnd-chartStart);
  const y = slot => bottom-(bottom-top)*series[slot]/chartMax;
  ctx.strokeStyle = "#dbe3ee";
  ctx.setLineDash([3,4]);
  for (let n=0; n<=tickCount; n++) {
    const gridY=top+(bottom-top)*n/tickCount;
    ctx.beginPath(); ctx.moveTo(0,gridY); ctx.lineTo(width,gridY); ctx.stroke();
  }
  ctx.setLineDash([]);
  const line = new Path2D();
  line.moveTo(x(chartStart), y(chartStart));
  for (let slot=chartStart+1; slot<chartEnd; slot++) line.lineTo(x(slot),y(slot));
  const area = new Path2D(line);
  area.lineTo(x(chartEnd-1),bottom); area.lineTo(x(chartStart),bottom); area.closePath();
  const fill = ctx.createLinearGradient(0,top,0,bottom);
  fill.addColorStop(0,"rgba(58,111,223,0.28)");
  fill.addColorStop(1,"rgba(58,111,223,0.025)");
  ctx.fillStyle=fill; ctx.fill(area);
  ctx.lineJoin="round"; ctx.strokeStyle="#376bda"; ctx.lineWidth=1.8; ctx.stroke(line);
  const point = inspectedSlot ?? chartPeak;
  if (inspectedSlot !== null) {
    ctx.strokeStyle="#8899b5"; ctx.lineWidth=1; ctx.setLineDash([3,3]);
    ctx.beginPath(); ctx.moveTo(x(point),top); ctx.lineTo(x(point),bottom); ctx.stroke(); ctx.setLineDash([]);
  }
  ctx.beginPath(); ctx.arc(x(point),y(point),4,0,Math.PI*2);
  ctx.fillStyle="#2858cf"; ctx.fill(); ctx.strokeStyle="#fff"; ctx.lineWidth=1.5; ctx.stroke();
  el("peak").replaceChildren(inspectedSlot === null ? "Peak volume" : "Interval volume",
    elem("strong",fmt(series[point]/1e9,2)+" GB"), "· "+stamp(point)+" "+(zone()==="UTC"?"UTC":"IST"));
}

function bindTraffic() {
  const buttons = [...document.querySelectorAll("[data-view]")];
  for (const button of buttons) {
    button.disabled = button.dataset.view === "1" && report.slots <= 86400/report.slot_seconds;
    button.onclick = () => {
      trafficView = button.dataset.view;
      for (const other of buttons) other.setAttribute("aria-pressed",String(other===button));
      drawTraffic();
    };
  }
  const plot = el("trafficPlot");
  plot.onpointermove = event => {
    const rect = plot.getBoundingClientRect();
    const fraction = Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width));
    const slot = Math.min(chartEnd-1,chartStart+Math.floor(fraction*(chartEnd-chartStart)));
    if (slot !== inspectedSlot) { inspectedSlot=slot; paintTraffic(); }
  };
  plot.onpointerleave = plot.onblur = () => { inspectedSlot=null; paintTraffic(); };
  plot.onkeydown = event => {
    if (!["ArrowLeft","ArrowRight","Home","End","Escape"].includes(event.key)) return;
    event.preventDefault();
    if (event.key==="Escape") inspectedSlot=null;
    else if (event.key==="Home") inspectedSlot=chartStart;
    else if (event.key==="End") inspectedSlot=chartEnd-1;
    else inspectedSlot=Math.min(chartEnd-1,Math.max(chartStart,(inspectedSlot??chartPeak)+(event.key==="ArrowRight"?1:-1)));
    paintTraffic();
  };
  new ResizeObserver(() => paintTraffic()).observe(plot.parentElement);
}
function drawMap() {
  const rows = report.cells.filter(c => c.id.toLowerCase().includes(el("query").value.trim().toLowerCase()));
  const pageSize = Number(el("density").value) || Math.max(1,rows.length);
  const offset = mapPage*pageSize;
  visible = rows.slice(offset,offset+pageSize);
  const detail = Number(el("density").value) > 0;
  firstSlot = el("day").value === "all" ? 0 : Number(el("day").value)*288;
  endSlot = el("day").value === "all" ? report.slots : Math.min(firstSlot+288, report.slots);
  el("prevCells").disabled=mapPage===0;
  el("nextCells").disabled=offset+pageSize>=rows.length;
  el("range").textContent=rows.length ? "Cells "+(offset+1)+"–"+(offset+visible.length)+" of "+rows.length : "0 cells";
  const canvas=el("grid"), count=visible.length, width=Math.max(1,endSlot-firstSlot);
  const siteGap=detail?5:0;
  rowPitch=detail?19:1;
  rowTops=[];
  let height=0, lastSite="";
  visible.forEach((cell,index)=>{
    const site=siteOf(cell.id);
    if(index && site!==lastSite) height+=siteGap;
    rowTops.push(height);
    height+=rowPitch;
    lastSite=site;
  });
  height=Math.max(64,height);
  canvas.style.height=height+"px";
  const scale=window.devicePixelRatio||1;
  const plotWidth=Math.max(1,canvas.clientWidth);
  canvas.width=Math.round(plotWidth*scale); canvas.height=Math.round(height*scale);
  const ctx=canvas.getContext("2d");
  ctx.scale(scale,scale);
  ctx.fillStyle="#f4f7fa"; ctx.fillRect(0,0,plotWidth,height);
  const slotWidth=plotWidth/width;
  visible.forEach((cell,y) => {
    const top=rowTops[y], site=siteOf(cell.id);
    if(detail) {
      const gap=Math.min(.75,slotWidth*.2);
      for(let slot=firstSlot;slot<endSlot;slot++) {
        ctx.fillStyle=states[cell.states[slot]][1];
        ctx.fillRect((slot-firstSlot)*slotWidth+gap,top+1,
          Math.max(.55,slotWidth-2*gap),rowPitch-2);
      }
      if(y>0 && site!==siteOf(visible[y-1].id)) {
        ctx.fillStyle="#cbd5e1";
        ctx.fillRect(0,top-siteGap/2,plotWidth,1);
      }
    } else {
      let left=firstSlot;
      while(left<endSlot) {
        const code=cell.states[left]; let right=left+1;
        while(right<endSlot && cell.states[right]===code) right++;
        ctx.fillStyle=states[code][1];
        ctx.fillRect((left-firstSlot)*slotWidth,top,(right-left)*slotWidth,rowPitch);
        left=right;
      }
    }
  });
  const labels=[];
  if(detail) {
    for(let i=0;i<count;i++) {
      const id=visible[i].id, label=elem("span",id,"cell-label");
      label.style.top=rowTops[i]+"px";
      labels.push(label);
    }
  } else {
    const every=Math.ceil(count/8);
    for(let i=0;i<count;i+=every) {
      const label=elem("span",visible[i].id,"overview-label");
      label.style.top=rowTops[i]+"px"; labels.push(label);
    }
  }
  el("mapLabels").replaceChildren(...labels);
  if(endSlot>firstSlot) axis("mapAxis",firstSlot,endSlot);
  selectedRow=0; selectedSlot=firstSlot;
  el("inspect").textContent=count?"Select a point or use the arrow keys to inspect a reading.":"No matching cells.";
}
function inspect() {
  if(!visible.length) return;
  const c=visible[selectedRow];
  const sector=c.id.slice(c.id.lastIndexOf("-")+1);
  el("inspect").textContent=[c.id,"Site "+siteOf(c.id),"Sector "+sector,c.vendor,c.cluster,stamp(selectedSlot),states[c.states[selectedSlot]][0]].join("  ·  ");
}
function cellLink(id, slot, affectedCell = id) {
  const link=elem("button",id,"site");
  link.title="Show "+id+" in the timeline";
  link.addEventListener("click",()=>{
    el("query").value=id;
    if (slot < firstSlot || slot >= endSlot) el("day").value="all";
    mapPage=0; drawMap();
    selectedSlot=slot;
    selectedRow=Math.max(0,visible.findIndex(cell=>cell.id===affectedCell));
    el("timeline").scrollIntoView();
    el("grid").focus({preventScroll:true}); inspect();
  });
  return link;
}
function rowOf(items) {
  const row=elem("tr");
  for(const item of items) {
    const td=elem("td");
    if(item instanceof Node) td.append(item); else td.textContent=item;
    row.append(td);
  }
  return row;
}
function incidents() {
  const kind=el("kind").value;
  const rows=report.incidents.filter(e=>kind==="all" || (e.planned?"planned":"unplanned")===kind).slice().reverse();
  const offset=eventPage*7, items=rows.slice(offset,offset+7);
  el("events").replaceChildren(...items.map(e=>{
    const tag=elem("span"), badge=elem("span",e.planned?"Planned":"Unplanned","badge"+(e.planned?" planned":""));
    tag.append(badge);
    if(e.tickets.length) tag.append(elem("span",e.tickets.join(", "),"ticket"));
    return rowOf([cellLink(e.site,e.start,e.runs[0][0]),tag,stamp(e.start),stamp(e.end),
      (e.end-e.start)*report.slot_seconds/60+" min",e.cells.map(c=>c.split("-").at(-1)).join(", ")]);
  }));
  el("eventCount").textContent=rows.length ? (offset+1)+"–"+(offset+items.length)+" of "+rows.length+" incidents" : "No matching incidents.";
  el("prevEvents").disabled=eventPage===0; el("nextEvents").disabled=offset+7>=rows.length;
}
function sleep() {
  const rows=report.suspects.flatMap(s=>s.periods.map(p=>rowOf([cellLink(s.cell,p.start),stamp(p.start)+" – "+stamp(p.end,false),
    (p.end-p.start)*5+" min",fmt(p.prior_bytes/1e9,2)+" GB",fmt(p.prior_users,1),p.busy+" / "+p.matched])));
  el("suspects").replaceChildren(...rows);
  if(!rows.length) el("suspects").append(rowOf(["No suspects met the detection criteria."]));
}
function render() {
  const zoneName=zone()==="UTC"?"UTC":"IST";
  el("period").textContent=stamp(0)+" – "+stamp(report.slots)+" "+zoneName+" · "+instant(0).getUTCFullYear();
  // The last night shift that started before EOF runs 18:00 to 06:00 India time.
  const end=instant(report.slots).getTime(), shiftMs=12*3600000;
  const midnightIST=Math.floor((end+5.5*3600000)/86400000)*86400000-5.5*3600000;
  let shiftStart=midnightIST+18*3600000;
  if(shiftStart>=end) shiftStart-=86400000;
  const indexOf=ms=>(ms-instant(0).getTime())/(report.slot_seconds*1000);
  const a=Math.max(0,indexOf(shiftStart)), b=Math.min(report.slots,indexOf(shiftStart+shiftMs));
  const events=report.incidents.filter(e=>e.start<b && e.end>a);
  const unplanned=events.filter(e=>!e.planned);
  const longest=unplanned.slice().sort((x,y)=>(y.end-y.start)-(x.end-x.start))[0];
  el("night").hidden=b<=a;
  el("nightPeriod").textContent=stamp(a)+" – "+stamp(b)+" "+zoneName;
  el("nightUnplanned").textContent=unplanned.length;
  el("nightPlanned").textContent=events.length-unplanned.length;
  const detail=el("longest");
  if (longest) {
    const details=elem("div");
    details.append(cellLink(longest.site,longest.start,longest.runs[0][0]),
      elem("strong",(longest.end-longest.start)*report.slot_seconds/60+" min"));
    detail.replaceChildren(elem("p","Longest unplanned outage"),details);
  } else {
    detail.replaceChildren(elem("p","No unplanned outages during this shift."));
  }
  drawTraffic(); drawMap(); incidents(); sleep();
}
async function main() {
  report=JSON.parse(el("embedded").textContent);
  if(!report) {
    const response=await fetch("/api/handover");
    if(!response.ok) throw new Error("The handover API returned "+response.status);
    report=await response.json();
  }
  el("ref").textContent=report.handover_ref;
  el("scope").textContent=report.cells.length+" cells · "+new Set(report.cells.map(c=>c.site)).size+" sites";
  el("coverage").textContent=report.cells.length+" cells · "+report.slots+" five-minute intervals";
  el("legend").replaceChildren(...Object.values(states).map(([name,color])=>{
    const label=elem("span"), swatch=elem("i"); swatch.style.background=color; label.append(swatch,name); return label;
  }));
  el("day").querySelector('[value="1"]').disabled=report.slots<=288;
  metrics(); render();
  el("tz").onchange=render;
  for(const id of ["day","density","query"]) el(id).oninput=()=>{mapPage=0;drawMap();};
  el("prevCells").onclick=()=>{mapPage--;drawMap();}; el("nextCells").onclick=()=>{mapPage++;drawMap();};
  el("kind").onchange=()=>{eventPage=0;incidents();};
  el("prevEvents").onclick=()=>{eventPage--;incidents();}; el("nextEvents").onclick=()=>{eventPage++;incidents();};
  const grid=el("grid");
  function point(e) {
    const rect=grid.getBoundingClientRect();
    const y=e.clientY-rect.top;
    let row=rowTops.findIndex(top=>y>=top && y<top+rowPitch);
    if(row<0) row=rowTops.findIndex(top=>top>y)-1;
    selectedRow=Math.max(0,Math.min(visible.length-1,row<0?0:row));
    selectedSlot=firstSlot+Math.max(0,Math.min(endSlot-firstSlot-1,Math.floor((e.clientX-rect.left)/rect.width*(endSlot-firstSlot))));
    inspect();
  }
  grid.onpointermove=point; grid.onclick=point;
  grid.onkeydown=e=>{
    if(!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key))return;
    e.preventDefault();
    selectedRow=Math.max(0,Math.min(visible.length-1,selectedRow+(e.key==="ArrowDown")-(e.key==="ArrowUp")));
    selectedSlot=Math.max(firstSlot,Math.min(endSlot-1,selectedSlot+(e.key==="ArrowRight")-(e.key==="ArrowLeft")));
    inspect();
  };
  new ResizeObserver(()=>drawMap()).observe(el("grid").parentElement);
  bindTraffic();
  const links=[...document.querySelectorAll(".main-nav a")];
  const mast=document.querySelector(".masthead");
  function updateNavigation() {
    const threshold=mast.offsetHeight+24;
    const current=[...links].reverse().find(link=>document.querySelector(link.hash).getBoundingClientRect().top<=threshold) || links[0];
    const atBottom=window.scrollY+window.innerHeight>=document.documentElement.scrollHeight-2;
    for (const link of links) {
      if (link===(atBottom?links.at(-1):current)) link.setAttribute("aria-current","location");
      else link.removeAttribute("aria-current");
    }
  }
  window.addEventListener("scroll",updateNavigation,{passive:true});
  updateNavigation();
}
main().catch(error=>{el("period").textContent="Could not load the handover. "+error.message;});
