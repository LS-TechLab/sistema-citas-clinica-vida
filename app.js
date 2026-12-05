// 1) Reemplaza estos valores por los de tu proyecto Supabase.
const SUPABASE_URL = "https://framzwamgpcpvihworav.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_n1Y2JZiRUlSkEANjJZeovg_Z5FoP5ev";

const supabaseReady = SUPABASE_URL.startsWith("https://") && !SUPABASE_ANON_KEY.includes("PEGA_AQUI");
const db = supabaseReady ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

const $ = (id) => document.getElementById(id);
let currentUser = null;
let currentProfile = null;
let servicesCache = [];
let doctorsCache = [];
const TIMES = ["08:00","08:30","09:00","09:30","10:00","10:30","11:00","11:30","14:00","14:30","15:00","15:30","16:00","16:30"];

function toast(message, error=false) {
  const el=$("toast"); el.textContent=message; el.classList.remove("hidden","error");
  if(error) el.classList.add("error");
  clearTimeout(toast.timer); toast.timer=setTimeout(()=>el.classList.add("hidden"),4200);
}
function showTab(tab) {
  document.querySelectorAll(".tab").forEach(b=>b.classList.toggle("active",b.dataset.tab===tab));
  $("login-form").classList.toggle("hidden",tab!=="login");
  $("register-form").classList.toggle("hidden",tab!=="register");
}
document.querySelectorAll(".tab").forEach(b=>b.addEventListener("click",()=>showTab(b.dataset.tab)));

function showSignedOut() {
  $("auth-view").classList.remove("hidden"); $("app-view").classList.add("hidden");
  $("session-area").innerHTML="";
}
function showSignedIn() {
  $("auth-view").classList.add("hidden"); $("app-view").classList.remove("hidden");
  $("session-area").innerHTML=`<span>${escapeHtml(currentProfile?.full_name || currentUser.email)}</span><button class="btn secondary" id="logout-btn">Cerrar sesión</button>`;
  $("logout-btn").addEventListener("click", async()=>{const {error}=await db.auth.signOut(); if(error)toast(error.message,true);});
  const admin=currentProfile?.role==="admin";
  $("welcome-title").textContent=`Hola, ${(currentProfile?.full_name || "usuario").split(" ")[0]}`;
  $("welcome-subtitle").textContent=admin?"Administra la agenda y los recursos de la clínica.":"Desde aquí puedes reservar y consultar tus citas.";
  $("role-chip").textContent=admin?"Administrador":"Paciente";
  $("patient-view").classList.toggle("hidden",admin);
  $("admin-view").classList.toggle("hidden",!admin);
}
function escapeHtml(value="") {
  return String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
async function loadProfile(user) {
  const {data,error}=await db.from("profiles").select("id,full_name,role").eq("id",user.id).single();
  if(error) throw error; currentProfile=data;
}
async function loadReferenceData() {
  const [s,d]=await Promise.all([
    db.from("services").select("id,name,description,active").eq("active",true).order("name"),
    db.from("doctors").select("id,full_name,service_id,active,services(name)").eq("active",true).order("full_name")
  ]);
  if(s.error)throw s.error;if(d.error)throw d.error;
  servicesCache=s.data;doctorsCache=d.data;
  $("service-select").innerHTML='<option value="">Selecciona especialidad</option>'+servicesCache.map(x=>`<option value="${x.id}">${escapeHtml(x.name)}</option>`).join("");
  $("doctor-service").innerHTML=servicesCache.map(x=>`<option value="${x.id}">${escapeHtml(x.name)}</option>`).join("");
  $("service-list").innerHTML=servicesCache.map(x=>`<div><span>${escapeHtml(x.name)}</span><small>${x.active?"Activa":"Inactiva"}</small></div>`).join("")||"<small>No hay especialidades.</small>";
  $("doctor-list").innerHTML=doctorsCache.map(x=>`<div><span>${escapeHtml(x.full_name)}</span><small>${escapeHtml(x.services?.name||"")}</small></div>`).join("")||"<small>No hay médicos.</small>";
}
async function loadPatientAppointments() {
  const {data,error}=await db.from("appointments").select("id,appointment_date,start_time,status,reason,doctors(full_name,services(name))").order("appointment_date",{ascending:false}).order("start_time",{ascending:false});
  if(error)throw error;
  $("my-appointments").innerHTML=data.length?data.map(a=>`
    <article class="appointment-card">
      <div><strong>${formatDate(a.appointment_date)} · ${a.start_time.slice(0,5)}</strong><small>${escapeHtml(a.doctors?.full_name||"Médico")}</small></div>
      <div><strong>${escapeHtml(a.doctors?.services?.name||"")}</strong><small>${escapeHtml(a.reason||"Sin motivo indicado")}</small></div>
      <div><span class="status ${a.status}">${statusLabel(a.status)}</span></div>
      <div>${a.status==="confirmed"?`<button class="btn danger" data-cancel="${a.id}">Cancelar</button>`:""}</div>
    </article>`).join(""):'<div class="empty">Todavía no tienes citas registradas.</div>';
  document.querySelectorAll("[data-cancel]").forEach(b=>b.addEventListener("click",()=>cancelAppointment(b.dataset.cancel)));
}
async function loadAdminAppointments() {
  const {data,error}=await db.from("appointments").select("id,appointment_date,start_time,status,reason,profiles(full_name),doctors(full_name,services(name))").order("appointment_date",{ascending:false}).order("start_time",{ascending:false});
  if(error)throw error;
  const today=new Date().toISOString().slice(0,10);
  $("admin-stats").innerHTML=[
    ["Total de citas",data.length],["Citas de hoy",data.filter(a=>a.appointment_date===today).length],["Pendientes / confirmadas",data.filter(a=>a.status==="confirmed").length]
  ].map(([label,n])=>`<div class="stat"><span>${label}</span><strong>${n}</strong></div>`).join("");
  $("admin-appointments").innerHTML=data.map(a=>`<tr>
    <td>${formatDate(a.appointment_date)}<br><b>${a.start_time.slice(0,5)}</b></td>
    <td>${escapeHtml(a.profiles?.full_name||"")}</td><td>${escapeHtml(a.doctors?.full_name||"")}</td>
    <td>${escapeHtml(a.doctors?.services?.name||"")}</td><td>${escapeHtml(a.reason||"—")}</td>
    <td><span class="status ${a.status}">${statusLabel(a.status)}</span></td>
    <td><select data-status="${a.id}" aria-label="Cambiar estado"><option value="confirmed" ${a.status==="confirmed"?"selected":""}>Confirmada</option><option value="completed" ${a.status==="completed"?"selected":""}>Atendida</option><option value="cancelled" ${a.status==="cancelled"?"selected":""}>Cancelada</option></select></td>
  </tr>`).join("")||'<tr><td colspan="7">No hay citas registradas.</td></tr>';
  document.querySelectorAll("[data-status]").forEach(s=>s.addEventListener("change",()=>updateStatus(s.dataset.status,s.value)));
}
function formatDate(date){return new Date(date+"T12:00:00").toLocaleDateString("es-PE",{day:"2-digit",month:"short",year:"numeric"});}
function statusLabel(s){return ({confirmed:"Confirmada",cancelled:"Cancelada",completed:"Atendida"})[s]||s;}
async function cancelAppointment(id) {
  if(!confirm("¿Deseas cancelar esta cita?"))return;
  const {error}=await db.rpc("cancel_my_appointment",{p_appointment_id:id});
  if(error){toast(error.message,true);return;}toast("La cita fue cancelada.");await loadPatientAppointments();
}
async function updateStatus(id,status) {
  const {error}=await db.from("appointments").update({status}).eq("id",id);
  if(error){toast(error.message,true);await loadAdminAppointments();return;}toast("Estado actualizado.");await loadAdminAppointments();
}
async function refreshViews() {
  try {await loadReferenceData();if(currentProfile.role==="admin"){await loadAdminAppointments();}else{await loadPatientAppointments();}}
  catch(e){toast(e.message||"No se pudieron cargar los datos.",true);}
}
$("login-form").addEventListener("submit",async e=>{
  e.preventDefault();if(!db)return;
  const {data,error}=await db.auth.signInWithPassword({email:$("login-email").value.trim(),password:$("login-password").value});
  if(error){toast(error.message,true);return;}await handleSession(data.user);
});
$("register-form").addEventListener("submit",async e=>{
  e.preventDefault();if(!db)return;
  const {data,error}=await db.auth.signUp({email:$("register-email").value.trim(),password:$("register-password").value,options:{data:{full_name:$("register-name").value.trim()}}});
  if(error){toast(error.message,true);return;}
  if(data.session){await handleSession(data.user);}else{toast("Cuenta creada. Revisa tu correo para confirmar el registro antes de iniciar sesión.");showTab("login");}
});
async function handleSession(user) {
  try{currentUser=user;await loadProfile(user);showSignedIn();await refreshViews();}
  catch(e){toast(e.message||"No se pudo cargar el perfil.",true);}
}
$("service-select").addEventListener("change",()=>{
  const serviceId=$("service-select").value;
  const doctors=doctorsCache.filter(d=>d.service_id===serviceId);
  $("doctor-select").disabled=!serviceId;
  $("doctor-select").innerHTML='<option value="">Selecciona médico</option>'+doctors.map(d=>`<option value="${d.id}">${escapeHtml(d.full_name)}</option>`).join("");
});
$("appointment-date").min=new Date().toISOString().slice(0,10);
$("appointment-date").addEventListener("change",refreshTimes);
$("doctor-select").addEventListener("change",refreshTimes);
async function refreshTimes(){
  const doctor=$("doctor-select").value,date=$("appointment-date").value;
  $("time-select").innerHTML='<option value="">Selecciona hora</option>';if(!doctor||!date)return;
  const {data,error}=await db.from("appointments").select("start_time").eq("doctor_id",doctor).eq("appointment_date",date).neq("status","cancelled");
  if(error){toast(error.message,true);return;}
  const occupied=new Set(data.map(x=>x.start_time.slice(0,5)));
  const options=TIMES.filter(t=>!occupied.has(t));
  $("time-select").innerHTML='<option value="">Selecciona hora</option>'+options.map(t=>`<option value="${t}">${t}</option>`).join("");
  if(!options.length)$("time-select").innerHTML='<option value="">No hay horarios disponibles</option>';
}
$("booking-form").addEventListener("submit",async e=>{
  e.preventDefault();
  const payload={p_doctor_id:$("doctor-select").value,p_service_id:$("service-select").value,p_date:$("appointment-date").value,p_start_time:$("time-select").value+":00",p_reason:$("reason").value.trim()};
  const {error}=await db.rpc("book_appointment",payload);
  if(error){toast(error.message,true);await refreshTimes();return;}
  toast("¡Cita reservada correctamente!");$("booking-form").reset();$("doctor-select").disabled=true;$("doctor-select").innerHTML='<option value="">Primero selecciona especialidad</option>';await refreshViews();
});
$("doctor-form").addEventListener("submit",async e=>{
  e.preventDefault();const {error}=await db.from("doctors").insert({full_name:$("doctor-name").value.trim(),service_id:$("doctor-service").value});
  if(error){toast(error.message,true);return;}e.target.reset();toast("Médico registrado.");await refreshViews();
});
$("service-form").addEventListener("submit",async e=>{
  e.preventDefault();const {error}=await db.from("services").insert({name:$("service-name").value.trim(),description:$("service-description").value.trim()});
  if(error){toast(error.message,true);return;}e.target.reset();toast("Especialidad registrada.");await refreshViews();
});
$("refresh-patient").addEventListener("click",refreshViews);$("refresh-admin").addEventListener("click",refreshViews);

async function init(){
  if(!supabaseReady){$("setup-warning").classList.remove("hidden");return;}
  try{
    const {data:{session}}=await db.auth.getSession();
    if(session)await handleSession(session.user);else showSignedOut();
    db.auth.onAuthStateChange((_event,session)=>{if(!session){currentUser=null;currentProfile=null;showSignedOut();}});
  }catch(e){toast(e.message,true);}
}
init();
