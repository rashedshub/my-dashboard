import { app } from "./firebase.js";
import { setDataEntryMenu } from "./data-entry-menu.js";
import { getAuth, onAuthStateChanged, signOut }
  from "https://www.gstatic.com/firebasejs/12.0.0/firebase-auth.js";
import {
  getFirestore, collection, getDocs, onSnapshot, addDoc, deleteDoc, doc, getDoc
} from "https://www.gstatic.com/firebasejs/12.0.0/firebase-firestore.js";

const auth = getAuth(app);

const db = getFirestore(app);

const SLOT_START = 8 * 60;
const SLOT_END   = 18 * 60;
const SLOT_STEP  = 30;

let rooms        = [];
let isAdmin      = false;
let isRoomAdmin  = false;
let currentUid   = null;
let bookings     = [];
let weekOffset   = 0;
let selectedRoom = "";
let unsubBookings = null;
let activePopup  = null;

// ── Auth — check if admin ─────────────────────────────────────────────────────
const ROLE_LABELS = {admin:"Administrator",room_admin:"Room Admin",data_entry:"Data Entry",user:"User"};

onAuthStateChanged(auth, async user => {
  const dot       = document.getElementById("userDot");
  const nameEl    = document.getElementById("userStatusName");
  const roleEl    = document.getElementById("userStatusRole");
  const loginBtn  = document.getElementById("loginBtn");
  const logoutBtn = document.getElementById("logoutBtn");

  if (!user) {
    isAdmin = false; isRoomAdmin = false; currentUid = null;
    setDataEntryMenu(null);
    if(dot)      dot.className = "user-status-dot";
    if(nameEl)   nameEl.textContent = "Guest";
    if(roleEl)   roleEl.textContent = "Not logged in";
    if(loginBtn)  loginBtn.style.display = "";
    if(logoutBtn) logoutBtn.style.display = "none";
    return;
  }
  currentUid = user.uid;
  if(dot)    dot.className = "user-status-dot online";
  if(nameEl) nameEl.textContent = user.displayName || user.email || "Logged In";
  if(loginBtn)  loginBtn.style.display = "none";
  if(logoutBtn) logoutBtn.style.display = "";
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    const role = snap.exists() ? snap.data().role : "";
    isAdmin     = role === "admin";
    isRoomAdmin = role === "admin" || role === "room_admin";
    setDataEntryMenu(role);
    if(roleEl) roleEl.textContent = ROLE_LABELS[role] || "User";
  } catch(e) {
    isAdmin = false; isRoomAdmin = false;
    setDataEntryMenu(null);
    if(roleEl) roleEl.textContent = "";
  }
});

// ── Logout ───────────────────────────────────────────────────────────────────
document.addEventListener("DOMContentLoaded", () => {
  document.getElementById("logoutBtn")?.addEventListener("click", async () => {
    await signOut(auth);
    window.location.reload();
  });
});

// ── Helpers ───────────────────────────────────────────────────────────────────
const el = id => document.getElementById(id);
function fmtTime(mins) {
  const h=Math.floor(mins/60),m=mins%60,s=h>=12?"PM":"AM",hh=h%12||12;
  return `${hh}:${String(m).padStart(2,"0")} ${s}`;
}
function toHHMM(mins) {
  return `${String(Math.floor(mins/60)).padStart(2,"0")}:${String(mins%60).padStart(2,"0")}`;
}
function dateKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}
function toMins(t)     { const [h,m]=t.split(":").map(Number); return h*60+m; }
const esc = s => String(s ?? "").replace(/[&<>"']/g, ch =>
  ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[ch]));
function fmtDayMonth(d){ return d.toLocaleDateString("en-US",{day:"numeric",month:"short"}); }
function fmtDateFull(d){ return d.toLocaleDateString("en-US",{weekday:"short",day:"numeric",month:"short",year:"numeric"}); }
function getWeekStart(offset=0) {
  const today=new Date(), day=today.getDay(), diff=(day+1)%7;
  const sat=new Date(today); sat.setDate(today.getDate()-diff+offset*7); sat.setHours(0,0,0,0);
  return sat;
}
function getWeekDates(offset=0) {
  const sat=getWeekStart(offset);
  return Array.from({length:7},(_,i)=>{ const d=new Date(sat); d.setDate(sat.getDate()+i); return d; });
}
function showToast(msg, type="success") {
  const t=el("toast"); if(!t) return;
  t.textContent=msg; t.className=`toast ${type} show`;
  clearTimeout(t._tmr); t._tmr=setTimeout(()=>t.classList.remove("show"),3500);
}
function closeModal()  { el("bookModal")?.classList.remove("open"); }
function removePopup() {
  if(activePopup){ activePopup.remove(); activePopup=null; }
  el("slotPopup") && (el("slotPopup").style.display="none");
}

// ── Load rooms ────────────────────────────────────────────────────────────────
async function loadRooms() {
  try {
    const snap = await getDocs(collection(db,"training_rooms"));
    rooms = snap.docs.map(d=>({id:d.id,...d.data()}))
      .sort((a,b)=>(a.createdAt||"").localeCompare(b.createdAt||""));
    buildRoomSelects();
  } catch(e){ console.error("Rooms:",e); }
}

function buildRoomSelects() {
  const selEl=el("roomSel"), modalSel=el("modalRoom");
  if(selEl) selEl.innerHTML="";
  if(modalSel) modalSel.innerHTML="";
  if(!rooms.length){
    if(selEl) selEl.innerHTML="<option>No rooms configured</option>";
    return;
  }
  rooms.forEach((r,i)=>{
    [selEl, modalSel].forEach(sel=>{
      if(!sel) return;
      const o=document.createElement("option");
      o.value=r.id; o.textContent=`${r.name} (cap. ${r.capacity})`;
      if(i===0) o.selected=true;
      sel.appendChild(o);
    });
    if(i===0) selectedRoom=r.id;
  });
}

// ── Subscribe bookings ─────────────────────────────────────────────────────────
function subscribeBookings() {
  if(unsubBookings) unsubBookings();
  unsubBookings=onSnapshot(collection(db,"room_bookings"), snap=>{
    bookings=snap.docs.map(d=>({id:d.id,...d.data()}));
    renderSchedule();
    renderToday();
  }, err=>console.error("Bookings:",err));
}

// ── Today summary ─────────────────────────────────────────────────────────────
function renderToday() {
  const todayKey=dateKey(new Date());
  const nowMins=new Date().getHours()*60+new Date().getMinutes();
  const labelEl=el("todayDateLabel"), gridEl=el("todayRooms");
  if(!gridEl) return;
  if(labelEl) labelEl.textContent=new Date().toLocaleDateString("en-US",{weekday:"long",year:"numeric",month:"long",day:"numeric"});
  if(!rooms.length){ gridEl.innerHTML=`<div style="padding:16px;color:#94a3b8;font-size:0.82rem;">No rooms configured.</div>`; return; }

  // Row-per-room table layout
  const rows = rooms.map(room=>{
    const bks=bookings.filter(b=>b.roomId===room.id&&b.date===todayKey)
      .sort((a,b)=>a.startTime.localeCompare(b.startTime));

    const slotsHtml = bks.length===0
      ? `<div class="today-avail">✅ Available all day</div>`
      : `<div class="today-slots-cell">${bks.map(b=>{
          const bs=toMins(b.startTime), be=toMins(b.endTime);
          const isNow=nowMins>=bs&&nowMins<be;
          return `<div class="today-slot-chip${isNow?" chip-now":""}">
            <span class="tsc-time">${fmtTime(bs)} – ${fmtTime(be)}${isNow?'<span class="now-pill">NOW</span>':""}</span>
            <span class="tsc-title">${b.title}</span>
            <span class="tsc-by">👤 ${b.bookedByName||"—"}</span>
          </div>`;
        }).join("")}</div>`;

    return `<tr>
      <td><div class="today-room-name">
        <span class="today-room-dot" style="background:${room.color||"#1E3A5F"}"></span>
        ${room.name}
        <span style="font-size:0.68rem;color:var(--muted);font-weight:400;">(${room.capacity||"—"})</span>
      </div></td>
      <td>${slotsHtml}</td>
    </tr>`;
  }).join("");

  gridEl.innerHTML = `<table class="today-table">
    <thead><tr>
      <th style="width:200px;">Room</th>
      <th>Bookings Today</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
}

// ── Weekly schedule matrix ────────────────────────────────────────────────────
window.renderSchedule = function() {
  removePopup();
  const selEl=el("roomSel"); selectedRoom=selEl?.value||"";
  const room=rooms.find(r=>r.id===selectedRoom);
  const roomName=room?room.name:"—";
  const dates=getWeekDates(weekOffset);
  const monthYearStr=dates[0].toLocaleDateString("en-US",{month:"short",year:"2-digit"}).replace(" ","-");
  const weekKeys=dates.map(dateKey);
  const roomBks=bookings.filter(b=>b.roomId===selectedRoom&&weekKeys.includes(b.date)&&b.startTime&&b.endTime);

  const slots=[]; for(let m=SLOT_START;m<SLOT_END;m+=SLOT_STEP) slots.push(m);

  // Put every booking on the 30-minute rows it touches (so one starting at 12:45 is still drawn),
  // and merge bookings that share rows, so overlapping bookings can never break the table.
  const blocksByDate={};
  dates.forEach(d=>{
    const dKey=dateKey(d);
    const placed=roomBks.filter(b=>b.date===dKey).map(b=>{
      const bs=toMins(b.startTime), be=toMins(b.endTime);
      return { b, bs, be,
        first:Math.max(0, Math.floor((bs-SLOT_START)/SLOT_STEP)),
        last: Math.min(slots.length, Math.ceil((be-SLOT_START)/SLOT_STEP)) };
    }).filter(p=>p.last>p.first).sort((p,q)=>p.first-q.first||p.bs-q.bs);
    const blocks=[];
    placed.forEach(p=>{
      const cur=blocks[blocks.length-1];
      if(cur && p.first<cur.last){ cur.items.push(p); cur.last=Math.max(cur.last,p.last); }
      else blocks.push({ first:p.first, last:p.last, items:[p] });
    });
    blocks.forEach(bl=>{      // genuinely overlapping in time (not just sharing a row)?
      bl.clash=bl.items.some((x,i)=>bl.items.some((y,k)=>i<k && x.bs<y.be && y.bs<x.be));
    });
    blocksByDate[dKey]=blocks;
  });

  const nowMins=new Date().getHours()*60+new Date().getMinutes();
  const todayKey=dateKey(new Date());
  const range=p=>`${fmtTime(p.bs)} – ${fmtTime(p.be)}`;
  const offGrid=p=>p.bs%SLOT_STEP!==0||p.be%SLOT_STEP!==0||p.bs<SLOT_START||p.be>SLOT_END;

  let html=`<table class="sched-table">
    <thead>
      <tr class="title-row">
        <td colspan="8">Room Booking Schedule &nbsp;[${roomName}]</td>
        <td class="title-date">${monthYearStr}</td>
      </tr>
      <tr class="week-row">
        <td colspan="9">
          &lt; ${weekOffset===0?"Current Week":weekOffset===-1?"Last Week":weekOffset===1?"Next Week":`Week ${weekOffset>0?"+":""}${weekOffset}`} &gt;
          &nbsp;&nbsp;<span style="font-weight:400;color:#555;">${fmtDayMonth(dates[0])} – ${fmtDayMonth(dates[6])}, ${dates[0].getFullYear()}</span>
        </td>
      </tr>
      <tr class="header-date">
        <td rowspan="2" style="text-align:center;vertical-align:middle;width:78px;background:#D6E4F0;font-weight:700;border:1px solid var(--border);">Time</td>
        ${dates.map(d=>`<td>${fmtDayMonth(d)}</td>`).join("")}
      </tr>
      <tr class="header-day">
        ${dates.map(d=>`<td>${d.toLocaleDateString("en-US",{weekday:"long"})}</td>`).join("")}
      </tr>
    </thead>
    <tbody>`;

  slots.forEach((slotMins,si)=>{
    const isCurrent=todayKey&&slotMins<=nowMins&&nowMins<slotMins+SLOT_STEP;
    html+=`<tr class="${isCurrent?"current-time-row":""}">`;
    html+=`<td class="time-cell">${fmtTime(slotMins)}</td>`;
    dates.forEach(d=>{
      const dKey=dateKey(d);
      const blk=blocksByDate[dKey].find(x=>x.first<=si&&si<x.last);
      if(!blk){
        html+=`<td class="empty-cell" data-date="${dKey}" data-start="${toHHMM(slotMins)}" data-end="${toHHMM(slotMins+SLOT_STEP)}"></td>`;
      } else if(blk.first===si){
        const isNow=todayKey===dKey&&blk.items.some(p=>nowMins>=p.bs&&nowMins<p.be);
        const span=blk.last-blk.first;
        if(blk.items.length===1){
          const p=blk.items[0], b=p.b;
          html+=`<td class="booked-cell${isNow?" booked-now":""}" rowspan="${span}"
            data-id="${b.id}" onclick="openBookingDetail(event,'${b.id}')">
            <div class="booked-cell-inner">
              <div class="booked-purpose">${esc(b.title)}</div>
              <div class="booked-by">👤 ${esc(b.bookedByName||"—")}</div>
              ${offGrid(p)?`<div class="booked-by">🕒 ${range(p)}</div>`:""}
            </div>
          </td>`;
        } else {
          html+=`<td class="booked-cell${isNow?" booked-now":""}" rowspan="${span}"${blk.clash?` style="background:#FEE2E2;"`:""}>
            ${blk.clash?`<div class="booked-by" style="color:#991B1B;font-weight:700;padding:3px 7px 0;">⚠ Overlapping bookings</div>`:""}
            ${blk.items.map(p=>`<div class="booked-cell-inner" style="cursor:pointer;" data-id="${p.b.id}" onclick="openBookingDetail(event,'${p.b.id}')">
              <div class="booked-purpose">${esc(p.b.title)}</div>
              <div class="booked-by">🕒 ${range(p)} · 👤 ${esc(p.b.bookedByName||"—")}</div>
            </div>`).join("")}
          </td>`;
        }
      }
      // otherwise this row is covered by the rowspan of a booking that started above
    });
    html+=`</tr>`;
  });

  html+=`</tbody></table>`;
  el("scheduleWrap").innerHTML=html;

  // Attach click to empty cells
  el("scheduleWrap").querySelectorAll(".empty-cell").forEach(cell=>{
    cell.addEventListener("click", e=>{
      e.stopPropagation();
      showSlotPopup(cell, cell.dataset.date, cell.dataset.start, cell.dataset.end);
    });
  });
};

// ── Slot popup ────────────────────────────────────────────────────────────────
function showSlotPopup(cell, date, start, end) {
  removePopup();
  const rect=cell.getBoundingClientRect();
  const top=rect.bottom+window.scrollY+8;
  const left=Math.min(rect.left+window.scrollX, window.innerWidth-250);

  const popup=document.createElement("div");
  popup.className="slot-popup";
  popup.style.cssText=`position:absolute;top:${top}px;left:${left}px;`;

  const dateObj=new Date(date+"T00:00:00");
  const room=rooms.find(r=>r.id===selectedRoom);

  popup.innerHTML=`
    <div class="popup-head">📅 ${fmtTime(toMins(start))} – ${fmtTime(toMins(end))}</div>
    <div class="popup-sub">
      ${fmtDateFull(dateObj)}<br>
      <strong>${room?.name||""}</strong>
      ${room?.capacity ? ` · Capacity: ${room.capacity}` : ""}
    </div>
    <button class="popup-btn" id="popupBook">Book this slot</button>
    <span class="popup-dismiss" id="popupDismiss">Cancel</span>
  `;

  document.body.appendChild(popup);
  activePopup=popup;

  el("popupBook").addEventListener("click", e=>{
    e.stopPropagation(); removePopup();
    openBookModal(date, start, end);
  });
  el("popupDismiss").addEventListener("click", e=>{
    e.stopPropagation(); removePopup();
  });
}

document.addEventListener("click", removePopup);

// ── Booking modal ─────────────────────────────────────────────────────────────
function openBookModal(date, start, end) {
  if(el("modalDate"))  el("modalDate").value  = date;
  if(el("modalStart")) el("modalStart").value = start;
  if(el("modalEnd"))   el("modalEnd").value   = end;
  if(el("modalTitle")) el("modalTitle").value = "";
  if(el("modalName"))  el("modalName").value  = "";
  const ms=el("modalRoom"); if(ms&&selectedRoom) ms.value=selectedRoom;
  el("conflictBanner")?.classList.remove("show");
  checkConflict();
  el("bookModal")?.classList.add("open");
}

function findConflicts() {
  const roomId=el("modalRoom")?.value, date=el("modalDate")?.value,
        start=el("modalStart")?.value, end=el("modalEnd")?.value;
  if(!roomId||!date||!start||!end) return [];
  const s=toMins(start), e=toMins(end);
  return bookings.filter(b=>b.roomId===roomId&&b.date===date&&b.startTime&&b.endTime
    && s<toMins(b.endTime)&&e>toMins(b.startTime));
}
function describeBooking(b) {
  return `"${b.title||"Untitled"}" ${fmtTime(toMins(b.startTime))} – ${fmtTime(toMins(b.endTime))}${b.bookedByName?` (${b.bookedByName})`:""}`;
}
function checkConflict() {
  const hits=findConflicts();
  const banner=el("conflictBanner");
  if(banner){
    banner.classList.toggle("show", hits.length>0);
    if(hits.length) banner.innerHTML=`⚠️ This time slot is already booked by: ${hits.map(b=>esc(describeBooking(b))).join("; ")}. Please adjust the times.`;
  }
  return hits.length>0;
}

async function submitBooking() {
  const btn=el("modalSubmit");
  const roomId=el("modalRoom")?.value;
  const name=el("modalName")?.value.trim();
  const title=el("modalTitle")?.value.trim();
  const date=el("modalDate")?.value;
  const startTime=el("modalStart")?.value;
  const endTime=el("modalEnd")?.value;
  const resource=el("modalResource")?.value.trim()||"";
  const targetGroup=el("modalTarget")?.value.trim()||"";

  if(!name)  { showToast("Please enter your name.","error"); return; }
  if(!title) { showToast("Please enter a purpose/title.","error"); return; }
  if(!date)  { showToast("Please select a date.","error"); return; }
  if(!startTime||!endTime){ showToast("Please set start and end time.","error"); return; }
  if(toMins(endTime)<=toMins(startTime)){ showToast("End time must be after start.","error"); return; }
  if(checkConflict()){
    const hits=findConflicts();
    showToast(`⚠️ Already booked: ${describeBooking(hits[0])}${hits.length>1?` (+${hits.length-1} more)`:""}`,"error");
    return;
  }

  btn.disabled=true; btn.classList.add("loading");
  try {
    await addDoc(collection(db,"room_bookings"),{
      roomId, title, date, startTime, endTime,
      resourcePerson:resource, targetGroup,
      bookedBy: currentUid || ("guest_"+Date.now()),
      bookedByName:name,
      bookedByEmail: currentUid ? (auth.currentUser?.email||"") : "",
      createdAt:new Date().toISOString()
    });
    closeModal();
    showToast(`✓ Booked! ${fmtTime(toMins(startTime))} – ${fmtTime(toMins(endTime))}`,"success");
  } catch(e){ showToast("Booking failed: "+e.message,"error"); }
  btn.disabled=false; btn.classList.remove("loading");
}


// ── Booking detail popup (admin can delete) ───────────────────────────────────
window.openBookingDetail = function(e, bookingId) {
  e.stopPropagation();
  removePopup();

  const b = bookings.find(x => x.id === bookingId);
  if (!b) return;

  const room = rooms.find(r => r.id === b.roomId);
  const rect = e.currentTarget.getBoundingClientRect();
  const top  = rect.bottom + window.scrollY + 8;
  const left = Math.min(rect.left + window.scrollX, window.innerWidth - 260);

  const dateObj   = new Date(b.date + "T00:00:00");
  const dateFmt   = dateObj.toLocaleDateString("en-US", {weekday:"short", day:"numeric", month:"short", year:"numeric"});

  const popup = document.createElement("div");
  popup.className = "slot-popup";
  popup.style.cssText = `position:absolute;top:${top}px;left:${left}px;min-width:240px;`;

  const isOwner = currentUid && b.bookedBy === currentUid;
  const canDelete = isRoomAdmin || isOwner;
  const deleteBtn = canDelete
    ? `<button class="popup-btn" id="deleteBookingBtn"
         style="background:#8B3A2A;margin-top:8px;">
         🗑️ Delete Booking
       </button>`
    : "";

  popup.innerHTML = `
    <div class="popup-head">📋 ${b.title}</div>
    <div class="popup-sub" style="line-height:1.6;">
      🏢 <strong>${room?.name || "—"}</strong><br>
      📅 ${dateFmt}<br>
      ⏰ ${fmtTime(toMins(b.startTime))} – ${fmtTime(toMins(b.endTime))}<br>
      👤 ${b.bookedByName || "—"}
      ${b.resourcePerson ? `<br>👨‍🏫 Resource: ${b.resourcePerson}` : ""}
      ${b.targetGroup ? `<br>👥 Target: ${b.targetGroup}` : ""}
    </div>
    ${deleteBtn}
    <span class="popup-dismiss" id="popupDismiss">Close</span>
  `;

  document.body.appendChild(popup);
  activePopup = popup;

  el("popupDismiss").addEventListener("click", e => { e.stopPropagation(); removePopup(); });

  if (canDelete) {
    el("deleteBookingBtn")?.addEventListener("click", async ev => {
      ev.stopPropagation();
      if (!confirm(`Delete booking "${b.title}" by ${b.bookedByName}?`)) return;
      try {
        await deleteDoc(doc(db, "room_bookings", bookingId));
        removePopup();
        showToast("Booking deleted.", "warn");
      } catch(err) {
        showToast("Delete failed: " + err.message, "error");
      }
    });
  }
};

// ── Wire up buttons ───────────────────────────────────────────────────────────
el("prevWeek")?.addEventListener("click",  ()=>{ weekOffset--; renderSchedule(); });
el("nextWeek")?.addEventListener("click",  ()=>{ weekOffset++; renderSchedule(); });
el("thisWeek")?.addEventListener("click",  ()=>{ weekOffset=0; renderSchedule(); });
el("roomSel")?.addEventListener("change",  ()=>renderSchedule());
el("modalClose")?.addEventListener("click",  closeModal);
el("modalCancel")?.addEventListener("click", closeModal);
el("modalSubmit")?.addEventListener("click", submitBooking);
el("bookModal")?.addEventListener("click", e=>{ if(e.target===el("bookModal")) closeModal(); });
["modalRoom","modalDate","modalStart","modalEnd"].forEach(id=>{
  el(id)?.addEventListener("change", checkConflict);
});

// ── Init ──────────────────────────────────────────────────────────────────────
async function init() {
  await loadRooms();
  subscribeBookings();
}
init();
setInterval(()=>{ if(weekOffset===0){ renderSchedule(); renderToday(); } }, 60000);
