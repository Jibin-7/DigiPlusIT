"use strict";
const el = (id) => document.getElementById(id);
const fmt = (n, digits = 0) => n.toLocaleString("en-US", {maximumFractionDigits: digits});
const states = {
  A: ["Available", "#84c7b7"], U: ["Unplanned outage", "#bc4e31"],
  P: ["Planned outage", "#536fb2"], D: ["Isolated down", "#e6a04d"],
  S: ["Sleeping suspect", "#9254a1"], M: ["Missing", "#a7b2bb"], R: ["Decommissioned", "#e9edf1"]
};
let report, mapPage = 0, eventPage = 0, visible = [], firstSlot = 0, endSlot = 0;
let selectedRow = 0, selectedSlot = 0;
const zone = () => el("tz").value;
const instant = (i) => new Date(Date.parse(report.start) + i * report.slot_seconds * 1000);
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
    ["Downlink traffic", Number(report.traffic_gb).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2}), "GB", fmt(report.clean)+" clean readings", "#127979"],
    ["Unplanned incidents", report.unplanned, "", planned+" additional planned incidents", "#b94f35"],
    ["Mean PRB", report.mean_prb ?? "—", "%", fmt(report.prb_samples)+" valid readings", "#5472a5"],
    ["Sleeping suspects", report.suspects.length, "", "Compared with the same time on day 1", "#89589a"]
  ];
  el("summary").replaceChildren(...data.map(([label,val,unit,note,color]) => {
    const card = elem("div",undefined,"metric"), value = elem("div",String(val),"value");
    card.style.setProperty("--accent",color);
    value.append(elem("small",unit ? " "+unit : ""));
    card.append(elem("h2",label),value,elem("p",note));
    return card;
  }));
}
function drawTraffic() {
  const canvas = el("trafficPlot");
  const scale = window.devicePixelRatio || 1;
  const width = Math.max(1,canvas.clientWidth), height = canvas.clientHeight;
  canvas.width = Math.round(width*scale); canvas.height = Math.round(height*scale);
  const ctx = canvas.getContext("2d");
  ctx.scale(scale,scale);
  const series = report.traffic_by_slot, peak = Math.max(...series), max = peak || 1;
  el("volumeAxis").replaceChildren(...[peak,peak/2,0].map(v=>elem("span",fmt(v/1e9,1)+" GB")));
  for (let n=0; n<3; n++) {
    const y = 2 + n*(height-4)/2;
    ctx.strokeStyle="#d9e4e6"; ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(width,y); ctx.stroke();
  }
  const y = v => height-2-(height-5)*v/max;
  ctx.beginPath(); ctx.moveTo(0,y(series[0]));
  series.forEach((v,i) => ctx.lineTo(width*i/Math.max(1,series.length-1),y(v)));
  ctx.strokeStyle="#117778"; ctx.lineWidth=1.8; ctx.stroke();
  ctx.lineTo(width,height); ctx.lineTo(0,height); ctx.closePath();
  ctx.fillStyle="rgba(21,130,127,.13)"; ctx.fill();
  el("peak").textContent="Peak "+fmt(peak/1e9,2)+" GB · "+stamp(series.indexOf(peak));
  axis("trafficAxis",0,report.slots);
}
function drawMap() {
  const rows = report.cells.filter(c => c.id.toLowerCase().includes(el("query").value.trim().toLowerCase()));
  const pageSize = Number(el("density").value) || Math.max(1,rows.length);
  const offset = mapPage*pageSize;
  visible = rows.slice(offset,offset+pageSize);
  firstSlot = el("day").value === "all" ? 0 : Number(el("day").value)*288;
  endSlot = el("day").value === "all" ? report.slots : Math.min(firstSlot+288, report.slots);
  el("prevCells").disabled=mapPage===0;
  el("nextCells").disabled=offset+pageSize>=rows.length;
  el("range").textContent=rows.length ? (offset+1)+"–"+(offset+visible.length)+" of "+rows.length : "0 cells";
  const canvas=el("grid"), count=visible.length, width=Math.max(1,endSlot-firstSlot);
  const height = Math.max(64,Math.min(480,count*(count<=24?18:1)));
  canvas.style.height=height+"px"; canvas.width=width; canvas.height=Math.max(1,count);
  canvas.style.imageRendering="pixelated";
  const ctx=canvas.getContext("2d");
  visible.forEach((cell,y) => {
    let left=firstSlot;
    while(left<endSlot) {
      const code=cell.states[left]; let right=left+1;
      while(right<endSlot && cell.states[right]===code) right++;
      ctx.fillStyle=states[code][1]; ctx.fillRect(left-firstSlot,y,right-left,1);
      left=right;
    }
  });
  const labels=[];
  const every=count<=24?Math.max(1,Math.ceil(count*17/height)):Math.ceil(count/8);
  for(let i=0;i<count;i+=every) {
    const label=elem("span",visible[i].id);
    label.style.top=(i/count*height)+"px"; labels.push(label);
  }
  el("mapLabels").replaceChildren(...labels);
  if(endSlot>firstSlot) axis("mapAxis",firstSlot,endSlot);
  selectedRow=0; selectedSlot=firstSlot;
  el("inspect").textContent=count?"Select a point or use the arrow keys to inspect a reading.":"No matching cells.";
}
function inspect() {
  if(!visible.length) return;
  const c=visible[selectedRow];
  el("inspect").textContent=[c.id,c.vendor,c.cluster,stamp(selectedSlot),states[c.states[selectedSlot]][0]].join("  ·  ");
}
function cellLink(id) {
  const link=elem("button",id,"site");
  link.title="Show "+id+" in the timeline";
  link.addEventListener("click",()=>{
    el("query").value=id; mapPage=0; drawMap(); el("timeline").scrollIntoView();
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
    return rowOf([cellLink(e.site),stamp(e.start),stamp(e.end),(e.end-e.start)*5+" min",
      e.cells.map(c=>c.split("-").at(-1)).join(", "),tag]);
  }));
  el("eventCount").textContent=rows.length ? (offset+1)+"–"+(offset+items.length)+" of "+rows.length+" incidents" : "No matching incidents.";
  el("prevEvents").disabled=eventPage===0; el("nextEvents").disabled=offset+7>=rows.length;
}
function sleep() {
  const rows=report.suspects.flatMap(s=>s.periods.map(p=>rowOf([cellLink(s.cell),stamp(p.start)+" – "+stamp(p.end,false),
    (p.end-p.start)*5+" min",fmt(p.prior_bytes/1e9,2)+" GB",fmt(p.prior_users,1),p.busy+" / "+p.matched])));
  el("suspects").replaceChildren(...rows);
  if(!rows.length) el("suspects").append(rowOf(["No suspects met the detection criteria."]));
}
function render() {
  el("period").textContent=stamp(0)+" – "+stamp(report.slots)+" "+(zone()==="UTC"?"UTC":"IST")+" · "+instant(0).getUTCFullYear();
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
  el("night").replaceChildren(elem("strong","Latest night shift"),stamp(a)+" – "+stamp(b)+
    " · "+unplanned.length+" unplanned and "+(events.length-unplanned.length)+" planned incidents."+
    (longest?" Longest unplanned outage: "+longest.site+", "+(longest.end-longest.start)*5+" minutes.":""));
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
    selectedRow=Math.max(0,Math.min(visible.length-1,Math.floor((e.clientY-rect.top)/rect.height*visible.length)));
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
  window.addEventListener("resize",drawTraffic);
}
main().catch(error=>{el("period").textContent="Could not load the handover. "+error.message;});
