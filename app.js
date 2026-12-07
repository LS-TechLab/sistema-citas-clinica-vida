// 1) Reemplaza estos valores por los de tu proyecto Supabase.
const SUPABASE_URL = "https://framzwamgpcpvihworav.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_n1Y2JZiRUlSkEANjJZeovg_Z5FoP5ev";

const supabaseReady = SUPABASE_URL.startsWith("https://") && !SUPABASE_ANON_KEY.includes("PEGA_AQUI");
const db = supabaseReady ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

const TZ = "America/Lima";
const $ = (id) => document.getElementById(id);
const ROLES = [
  { value: "patient", label: "Paciente" },
  { value: "doctor", label: "Médico" },
  { value: "admin", label: "Administrador" }
];
const WEEKDAYS = [
  { n: 1, label: "Lunes" }, { n: 2, label: "Martes" }, { n: 3, label: "Miércoles" },
  { n: 4, label: "Jueves" }, { n: 5, label: "Viernes" }, { n: 6, label: "Sábado" }, { n: 0, label: "Domingo" }
];

let currentUser = null;
let currentProfile = null;
let recovering = false;          // true mientras el usuario restablece su contraseña (F24)
let servicesAll = [];            // F04/F14: especialidades (el admin ve todas; el resto filtra activas)
let doctorsAll = [];             // F15: médicos
let myAppointments = [];         // paciente: citas propias
let rescheduleTarget = null;     // F11: cita que se está reprogramando
let editingServiceId = null;
let editingDoctorId = null;

// ---------------------------------------------------------------- utilidades

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function toast(message, error = false) {
  const el = $("toast"); el.textContent = message; el.classList.remove("hidden", "error");
  if (error) el.classList.add("error");
  clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.add("hidden"), 4200);
}
// Fecha y hora actuales en Lima (la clínica opera en esa zona).
function limaNow() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date());
  const get = (t) => parts.find(p => p.type === t).value;
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}
const limaToday = () => limaNow().date;
function formatDate(date) {
  return new Date(date + "T12:00:00").toLocaleDateString("es-PE", { day: "2-digit", month: "short", year: "numeric" });
}
function statusLabel(s) {
  return ({ confirmed: "Confirmada", cancelled: "Cancelada", completed: "Atendida" })[s] || s;
}
// Una cita es "próxima" si está confirmada y todavía no empieza (hora de Lima).
function isUpcoming(a) {
  if (a.status !== "confirmed") return false;
  const now = limaNow();
  return a.appointment_date > now.date || (a.appointment_date === now.date && a.start_time.slice(0, 5) > now.time);
}
// Rellena un <select> conservando el valor seleccionado si sigue existiendo.
function fillSelect(el, placeholder, items) {
  const prev = el.value;
  el.innerHTML = `<option value="">${escapeHtml(placeholder)}</option>` +
    items.map(i => `<option value="${escapeHtml(i.value)}">${escapeHtml(i.label)}</option>`).join("");
  if ([...el.options].some(o => o.value === prev)) el.value = prev;
}
// Delegación de eventos para elementos creados dinámicamente.
function delegate(el, type, selector, handler) {
  el.addEventListener(type, (e) => {
    const target = e.target.closest(selector);
    if (target && el.contains(target)) handler(target, e);
  });
}

// ---------------------------------------------------------------- vistas de sesión

function showAuthForm(name) {
  const isTabbed = name === "login" || name === "register";
  $("auth-tabs").classList.toggle("hidden", !isTabbed);
  document.querySelectorAll(".tab").forEach(b => b.classList.toggle("active", b.dataset.tab === name));
  ["login", "register", "forgot", "reset"].forEach(f => $(f + "-form").classList.toggle("hidden", f !== name));
}
document.querySelectorAll(".tab").forEach(b => b.addEventListener("click", () => showAuthForm(b.dataset.tab)));
function showSignedOut() {
  $("auth-view").classList.remove("hidden"); $("app-view").classList.add("hidden");
  $("session-area").innerHTML = "";
  showAuthForm("login");
}
function showSignedIn() {
  $("auth-view").classList.add("hidden"); $("app-view").classList.remove("hidden");
  const role = currentProfile?.role || "patient";
  $("session-area").innerHTML = `<span>${escapeHtml(currentProfile?.full_name || currentUser.email)}</span><button class="btn secondary" id="logout-btn">Cerrar sesión</button>`;
  $("logout-btn").addEventListener("click", async () => {
    const { error } = await db.auth.signOut(); if (error) toast(error.message, true);
  });
  const roleLabel = { admin: "Administrador", doctor: "Médico", patient: "Paciente" }[role];
  $("welcome-title").textContent = `Hola, ${(currentProfile?.full_name || "usuario").split(" ")[0]}`;
  $("welcome-subtitle").textContent =
    role === "admin" ? "Administra especialidades, médicos, usuarios y reportes de la clínica." :
    role === "doctor" ? "Configura tu horario de atención y tus días libres." :
    "Desde aquí puedes reservar, reprogramar y consultar tus citas.";
  $("role-chip").textContent = roleLabel;
  renderMenu(role);
}

// Menús por perfil, con los nombres del Anexo B. Cada opción abre una sección de la app.
const MENUS = {
  patient: [
    { id: "sec-inicio", label: "Panel principal" },
    { id: "sec-reservar", label: "Reservar cita" },
    { id: "sec-mis-citas", label: "Mis citas" },
    { id: "sec-historial", label: "Historial de citas" }
  ],
  doctor: [
    { id: "sec-disponibilidad", label: "Disponibilidad" }
  ],
  admin: [
    { id: "sec-panel", label: "Panel de gestión" },
    { id: "sec-especialidades", label: "Especialidades" },
    { id: "sec-medicos", label: "Médicos" },
    { id: "sec-disponibilidad-admin", label: "Disponibilidad" },
    { id: "sec-usuarios", label: "Usuarios y roles" },
    { id: "sec-reportes", label: "Reportes" }
  ]
};
function renderMenu(role) {
  const items = MENUS[role] || [];
  $("sidebar").innerHTML = items.map(i =>
    `<button type="button" class="nav-item" data-target="${i.id}">${escapeHtml(i.label)}</button>`).join("");
  if (items.length) showSection(items[0].id);
}
function showSection(id) {
  document.querySelectorAll(".app-section").forEach(s => s.classList.toggle("hidden", s.id !== id));
  document.querySelectorAll(".nav-item").forEach(b => b.classList.toggle("active", b.dataset.target === id));
}
delegate($("sidebar"), "click", ".nav-item", (btn) => showSection(btn.dataset.target));

// ---------------------------------------------------------------- carga de datos

async function loadProfile(user) {
  const { data, error } = await db.from("profiles").select("id,full_name,role").eq("id", user.id).single();
  if (error) throw error;
  currentProfile = data;
}
async function loadCatalogs() {
  const [s, d] = await Promise.all([
    db.from("services").select("id,name,description,active").order("name"),
    db.from("doctors").select("id,full_name,service_id,active,profile_id,services(name,active)").order("full_name")
  ]);
  if (s.error) throw s.error;
  if (d.error) throw d.error;
  servicesAll = s.data;
  doctorsAll = d.data;
  renderBookingServices();
  renderAdminServices();
  renderAdminDoctors();
  renderAdminDoctorSelect();
}
async function refreshViews() {
  try {
    await loadCatalogs();
    const role = currentProfile.role;
    if (role === "admin") {
      await Promise.all([loadAdminAppointments(), loadUsers()]);
    } else if (role === "doctor") {
      await mountDoctorAgenda();
    } else {
      await Promise.all([loadMyAppointments(), loadNotifications()]);
    }
  } catch (e) {
    toast(e.message || "No se pudieron cargar los datos.", true);
  }
}
async function handleSession(user) {
  try {
    currentUser = user;
    await loadProfile(user);
    showSignedIn();
    await refreshViews();
  } catch (e) {
    toast(e.message || "No se pudo cargar el perfil.", true);
  }
}

// ---------------------------------------------------------------- F04 / F05 / F06 / F07 / F08 (paciente: reservar)

function renderBookingServices() {
  fillSelect($("service-select"), "Selecciona especialidad",
    servicesAll.filter(s => s.active).map(s => ({ value: s.id, label: s.name })));
}
$("service-select").addEventListener("change", () => {
  const serviceId = $("service-select").value;
  const doctors = doctorsAll.filter(d => d.active && d.service_id === serviceId);
  fillSelect($("doctor-select"), "Selecciona médico", doctors.map(d => ({ value: d.id, label: d.full_name })));
  $("doctor-select").disabled = !serviceId;
  refreshTimes();
});
$("doctor-select").addEventListener("change", refreshTimes);
$("appointment-date").addEventListener("change", refreshTimes);

async function refreshTimes() {
  const doctor = $("doctor-select").value, date = $("appointment-date").value;
  fillSelect($("time-select"), "Selecciona hora", []);
  if (!doctor || !date) return;
  const { data, error } = await db.rpc("get_available_times", { p_doctor_id: doctor, p_date: date });
  if (doctor !== $("doctor-select").value || date !== $("appointment-date").value) return;
  if (error) { toast(error.message, true); return; }
  const items = data.map(r => ({ value: r.hora.slice(0, 5), label: r.hora.slice(0, 5) }));
  fillSelect($("time-select"), items.length ? "Selecciona hora" : "No hay horarios disponibles", items);
}

$("booking-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { error } = await db.rpc("book_appointment", {
    p_doctor_id: $("doctor-select").value,
    p_service_id: $("service-select").value,
    p_date: $("appointment-date").value,
    p_start_time: $("time-select").value + ":00",
    p_reason: $("reason").value.trim()
  });
  if (error) { toast(error.message, true); await refreshTimes(); return; }
  toast("¡Cita reservada correctamente!");
  $("booking-form").reset();
  fillSelect($("doctor-select"), "Primero selecciona especialidad", []);
  $("doctor-select").disabled = true;
  fillSelect($("time-select"), "Selecciona hora", []);
  await refreshViews();
});

// ---------------------------------------------------------------- F09 / F10 / F11 / F27 (paciente: mis citas, reprogramar, historial)

async function loadMyAppointments() {
  const { data, error } = await db.from("appointments")
    .select("id,doctor_id,appointment_date,start_time,status,reason,doctors(full_name),services(name)")
    .order("appointment_date", { ascending: false })
    .order("start_time", { ascending: false });
  if (error) throw error;
  myAppointments = data;
  renderMyAppointments();
  renderHistory();
}
function appointmentCard(a, withActions) {
  const actions = withActions && isUpcoming(a)
    ? `<button class="btn secondary" data-reschedule="${a.id}">Reprogramar</button>
       <button class="btn danger" data-cancel="${a.id}">Cancelar</button>`
    : "";
  return `
    <article class="appointment-card">
      <div><strong>${formatDate(a.appointment_date)} · ${a.start_time.slice(0, 5)}</strong><small>${escapeHtml(a.doctors?.full_name || "Médico")}</small></div>
      <div><strong>${escapeHtml(a.services?.name || "")}</strong><small>${escapeHtml(a.reason || "Sin motivo indicado")}</small></div>
      <div><span class="status ${a.status}">${statusLabel(a.status)}</span></div>
      <div class="card-actions">${actions}</div>
    </article>`;
}
function renderMyAppointments() {
  const upcoming = myAppointments.filter(isUpcoming);
  $("my-appointments").innerHTML = upcoming.length
    ? upcoming.map(a => appointmentCard(a, true)).join("")
    : '<div class="empty">No tienes citas próximas.</div>';
}
function renderHistory() {
  const filter = $("history-status").value;
  const rows = myAppointments
    .filter(a => !isUpcoming(a))
    .filter(a => filter === "all" || a.status === filter);
  $("history-list").innerHTML = rows.length
    ? rows.map(a => appointmentCard(a, false)).join("")
    : '<div class="empty">No hay citas en el historial con ese filtro.</div>';
}
$("history-status").addEventListener("change", renderHistory);

delegate($("my-appointments"), "click", "[data-cancel]", (btn) => cancelAppointment(btn.dataset.cancel));
delegate($("my-appointments"), "click", "[data-reschedule]", (btn) => openReschedule(btn.dataset.reschedule));

async function cancelAppointment(id) {
  if (!confirm("¿Deseas cancelar esta cita?")) return;
  const { error } = await db.rpc("cancel_my_appointment", { p_appointment_id: id });
  if (error) { toast(error.message, true); return; }
  toast("La cita fue cancelada.");
  await loadMyAppointments();
}

function openReschedule(id) {
  const a = myAppointments.find(x => x.id === id);
  if (!a) return;
  rescheduleTarget = a;
  $("reschedule-info").textContent =
    `Cita actual: ${formatDate(a.appointment_date)} a las ${a.start_time.slice(0, 5)} con ${a.doctors?.full_name || "el médico"}. ` +
    `Se mantiene el mismo médico y la misma especialidad.`;
  $("reschedule-date").min = limaToday();
  $("reschedule-date").value = a.appointment_date;
  $("reschedule-panel").classList.remove("hidden");
  loadRescheduleTimes();
  $("reschedule-panel").scrollIntoView({ behavior: "smooth", block: "center" });
}
function closeReschedule() {
  rescheduleTarget = null;
  $("reschedule-panel").reset();
  $("reschedule-panel").classList.add("hidden");
}
async function loadRescheduleTimes() {
  const a = rescheduleTarget, date = $("reschedule-date").value;
  fillSelect($("reschedule-time"), "Selecciona hora", []);
  if (!a || !date) return;
  const { data, error } = await db.rpc("get_available_times", { p_doctor_id: a.doctor_id, p_date: date });
  if (a !== rescheduleTarget || date !== $("reschedule-date").value) return;
  if (error) { toast(error.message, true); return; }
  const items = data.map(r => ({ value: r.hora.slice(0, 5), label: r.hora.slice(0, 5) }));
  fillSelect($("reschedule-time"), items.length ? "Selecciona hora" : "No hay horarios disponibles", items);
}
$("reschedule-date").addEventListener("change", loadRescheduleTimes);
$("reschedule-cancel").addEventListener("click", closeReschedule);
$("reschedule-panel").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!rescheduleTarget) return;
  const { error } = await db.rpc("reschedule_my_appointment", {
    p_appointment_id: rescheduleTarget.id,
    p_date: $("reschedule-date").value,
    p_start_time: $("reschedule-time").value + ":00"
  });
  if (error) { toast(error.message, true); await loadRescheduleTimes(); return; }
  toast("Cita reprogramada correctamente.");
  closeReschedule();
  await loadMyAppointments();
});

// ---------------------------------------------------------------- F26 (notificaciones del paciente)

async function loadNotifications() {
  const { data, error } = await db.from("notifications")
    .select("id,message,created_at,read_at")
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) throw error;
  $("notification-list").innerHTML = data.length
    ? data.map(n => `
        <div class="notice-item ${n.read_at ? "" : "unread"}">
          <span>${escapeHtml(n.message)}</span>
          <small>${new Date(n.created_at).toLocaleString("es-PE", { timeZone: TZ })}</small>
          ${n.read_at ? "" : `<button class="btn secondary" data-read="${n.id}">Marcar como leída</button>`}
        </div>`).join("")
    : '<div class="empty">No tienes notificaciones.</div>';
}
delegate($("notification-list"), "click", "[data-read]", async (btn) => {
  const { error } = await db.from("notifications").update({ read_at: new Date().toISOString() }).eq("id", btn.dataset.read);
  if (error) { toast(error.message, true); return; }
  await loadNotifications();
});

// ---------------------------------------------------------------- F14 (administrar especialidades)

function renderAdminServices() {
  $("service-list").innerHTML = servicesAll.length
    ? servicesAll.map(s => `
        <div class="row-item">
          <div><span>${escapeHtml(s.name)}</span><small>${s.active ? "Activa" : "Inactiva"}${s.description ? " · " + escapeHtml(s.description) : ""}</small></div>
          <div class="row-actions">
            <button class="btn secondary" data-edit-service="${s.id}">Editar</button>
            <button class="btn ${s.active ? "danger" : "primary"}" data-toggle-service="${s.id}" data-active="${!s.active}">${s.active ? "Desactivar" : "Activar"}</button>
          </div>
        </div>`).join("")
    : "<small>No hay especialidades.</small>";
  fillSelect($("doctor-service"), "Selecciona especialidad",
    servicesAll.filter(s => s.active).map(s => ({ value: s.id, label: s.name })));
}
function editService(id) {
  const s = servicesAll.find(x => x.id === id);
  if (!s) return;
  editingServiceId = id;
  $("service-name").value = s.name;
  $("service-description").value = s.description || "";
  $("service-submit").textContent = "Guardar cambios";
  $("service-cancel").classList.remove("hidden");
}
function resetServiceForm() {
  editingServiceId = null;
  $("service-form").reset();
  $("service-submit").textContent = "Agregar especialidad";
  $("service-cancel").classList.add("hidden");
}
$("service-cancel").addEventListener("click", resetServiceForm);
delegate($("service-list"), "click", "[data-edit-service]", (btn) => editService(btn.dataset.editService));
delegate($("service-list"), "click", "[data-toggle-service]", async (btn) => {
  const active = btn.dataset.active === "true";
  const { error } = await db.rpc("admin_set_service_active", { p_id: btn.dataset.toggleService, p_active: active });
  if (error) { toast(error.message, true); return; }
  toast(active ? "Especialidad activada." : "Especialidad desactivada.");
  await loadCatalogs();
});
$("service-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const wasEditing = editingServiceId !== null;
  const { error } = await db.rpc("admin_save_service", {
    p_id: editingServiceId,
    p_name: $("service-name").value,
    p_description: $("service-description").value
  });
  if (error) { toast(error.message, true); return; }
  toast(wasEditing ? "Especialidad actualizada." : "Especialidad registrada.");
  resetServiceForm();
  await loadCatalogs();
});

// ---------------------------------------------------------------- F15 (administrar médicos)

function renderAdminDoctors() {
  $("doctor-list").innerHTML = doctorsAll.length
    ? doctorsAll.map(d => `
        <div class="row-item">
          <div><span>${escapeHtml(d.full_name)}</span><small>${escapeHtml(d.services?.name || "Sin especialidad")} · ${d.active ? "Activo" : "Inactivo"}</small></div>
          <div class="row-actions">
            <button class="btn secondary" data-edit-doctor="${d.id}">Editar</button>
            <button class="btn ${d.active ? "danger" : "primary"}" data-toggle-doctor="${d.id}" data-active="${!d.active}">${d.active ? "Desactivar" : "Activar"}</button>
          </div>
        </div>`).join("")
    : "<small>No hay médicos.</small>";
}
function editDoctor(id) {
  const d = doctorsAll.find(x => x.id === id);
  if (!d) return;
  editingDoctorId = id;
  $("doctor-name").value = d.full_name;
  $("doctor-service").value = d.service_id;
  $("doctor-submit").textContent = "Guardar cambios";
  $("doctor-cancel").classList.remove("hidden");
}
function resetDoctorForm() {
  editingDoctorId = null;
  $("doctor-form").reset();
  $("doctor-submit").textContent = "Agregar médico";
  $("doctor-cancel").classList.add("hidden");
}
$("doctor-cancel").addEventListener("click", resetDoctorForm);
delegate($("doctor-list"), "click", "[data-edit-doctor]", (btn) => editDoctor(btn.dataset.editDoctor));
delegate($("doctor-list"), "click", "[data-toggle-doctor]", async (btn) => {
  const active = btn.dataset.active === "true";
  const { error } = await db.rpc("admin_set_doctor_active", { p_id: btn.dataset.toggleDoctor, p_active: active });
  if (error) { toast(error.message, true); return; }
  toast(active ? "Médico activado." : "Médico desactivado.");
  await loadCatalogs();
});
$("doctor-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const wasEditing = editingDoctorId !== null;
  const { error } = await db.rpc("admin_save_doctor", {
    p_id: editingDoctorId,
    p_full_name: $("doctor-name").value,
    p_service_id: $("doctor-service").value
  });
  if (error) { toast(error.message, true); return; }
  toast(wasEditing ? "Médico actualizado." : "Médico registrado.");
  resetDoctorForm();
  await loadCatalogs();
});

// ---------------------------------------------------------------- F16 (agenda y días libres)

function renderAdminDoctorSelect() {
  fillSelect($("admin-doctor-select"), "Selecciona médico",
    doctorsAll.map(d => ({ value: d.id, label: d.full_name + (d.active ? "" : " (inactivo)") })));
}
$("admin-doctor-select").addEventListener("change", async () => {
  const id = $("admin-doctor-select").value;
  const container = $("admin-agenda");
  if (!id) { container.innerHTML = ""; return; }
  await mountSchedule(container, id);
});

function scheduleEditorHtml() {
  const rows = WEEKDAYS.map(d => `
    <div class="schedule-row">
      <strong>${d.label}</strong>
      <div class="time-pair">
        <input type="time" step="1800" aria-label="${d.label} mañana desde" data-day="${d.n}" data-block="1" data-part="start">
        <input type="time" step="1800" aria-label="${d.label} mañana hasta" data-day="${d.n}" data-block="1" data-part="end">
      </div>
      <div class="time-pair">
        <input type="time" step="1800" aria-label="${d.label} tarde desde" data-day="${d.n}" data-block="2" data-part="start">
        <input type="time" step="1800" aria-label="${d.label} tarde hasta" data-day="${d.n}" data-block="2" data-part="end">
      </div>
    </div>`).join("");
  return `
    <div class="schedule-grid">
      <div class="schedule-head"><span>Día</span><span>Bloque 1 (desde / hasta)</span><span>Bloque 2 (desde / hasta)</span></div>
      ${rows}
    </div>
    <p class="hint">Deja vacío un bloque si no hay atención. Los horarios van en intervalos de 30 minutos.</p>
    <div class="form-footer"><button class="btn primary" type="button" data-save-schedule>Guardar horario</button></div>
    <h3>Días libres</h3>
    <form class="dayoff-form form compact">
      <label>Fecha<input type="date" name="date" required min="${limaToday()}"></label>
      <label>Motivo (opcional)<input name="reason" maxlength="120"></label>
      <button class="btn secondary" type="submit">Marcar día libre</button>
    </form>
    <div class="simple-list" data-dayoff-list></div>`;
}
async function mountSchedule(container, doctorId) {
  container.dataset.doctorId = doctorId;
  container.innerHTML = scheduleEditorHtml();
  await loadSchedule(container);
}
async function loadSchedule(container) {
  const doctorId = container.dataset.doctorId;
  const [s, o] = await Promise.all([
    db.from("doctor_schedules").select("weekday,start_time,end_time").eq("doctor_id", doctorId).order("start_time"),
    db.from("doctor_days_off").select("off_date,reason").eq("doctor_id", doctorId).gte("off_date", limaToday()).order("off_date")
  ]);
  if (s.error) throw s.error;
  if (o.error) throw o.error;

  container.querySelectorAll("input[data-day]").forEach(i => { i.value = ""; });
  const count = {};
  s.data.forEach(r => {
    count[r.weekday] = (count[r.weekday] || 0) + 1;
    const block = count[r.weekday];
    if (block > 2) return;
    const start = container.querySelector(`input[data-day="${r.weekday}"][data-block="${block}"][data-part="start"]`);
    const end = container.querySelector(`input[data-day="${r.weekday}"][data-block="${block}"][data-part="end"]`);
    if (start) start.value = r.start_time.slice(0, 5);
    if (end) end.value = r.end_time.slice(0, 5);
  });

  container.querySelector("[data-dayoff-list]").innerHTML = o.data.length
    ? o.data.map(x => `
        <div class="row-item">
          <span>${formatDate(x.off_date)}${x.reason ? " · " + escapeHtml(x.reason) : ""}</span>
          <button class="btn danger" data-del-dayoff="${x.off_date}">Quitar</button>
        </div>`).join("")
    : "<small>No hay días libres próximos.</small>";
}
function readSlots(container) {
  const slots = [];
  for (const d of WEEKDAYS) {
    for (const block of [1, 2]) {
      const start = container.querySelector(`input[data-day="${d.n}"][data-block="${block}"][data-part="start"]`).value;
      const end = container.querySelector(`input[data-day="${d.n}"][data-block="${block}"][data-part="end"]`).value;
      if (!start && !end) continue;
      if (!start || !end) throw new Error(`Completa ambas horas del bloque ${block} de ${d.label}.`);
      if (Number(start.slice(3)) % 30 !== 0 || Number(end.slice(3)) % 30 !== 0) {
        throw new Error(`Los horarios de ${d.label} deben ser en punto (:00) o a y media (:30).`);
      }
      if (end <= start) throw new Error(`En ${d.label}, la hora de fin debe ser posterior a la de inicio.`);
      slots.push({ weekday: d.n, start_time: start, end_time: end });
    }
  }
  return slots;
}
async function saveSchedule(container) {
  try {
    const slots = readSlots(container);
    const { error } = await db.rpc("set_doctor_schedule", { p_doctor_id: container.dataset.doctorId, p_slots: slots });
    if (error) throw error;
    toast("Horario guardado.");
    await loadSchedule(container);
  } catch (e) {
    toast(e.message, true);
  }
}
async function addDayOff(container, form) {
  const { error } = await db.rpc("set_doctor_day_off", {
    p_doctor_id: container.dataset.doctorId,
    p_date: form.elements.date.value,
    p_off: true,
    p_reason: form.elements.reason.value.trim() || null
  });
  if (error) { toast(error.message, true); return; }
  form.reset();
  toast("Día libre registrado.");
  await loadSchedule(container);
}
async function removeDayOff(container, date) {
  const { error } = await db.rpc("set_doctor_day_off", {
    p_doctor_id: container.dataset.doctorId, p_date: date, p_off: false, p_reason: null
  });
  if (error) { toast(error.message, true); return; }
  toast("Día libre quitado.");
  await loadSchedule(container);
}
// Eventos de los dos editores de agenda (admin y médico).
[$("admin-agenda"), $("doctor-agenda")].forEach(container => {
  delegate(container, "click", "[data-save-schedule]", () => saveSchedule(container));
  delegate(container, "click", "[data-del-dayoff]", (btn) => removeDayOff(container, btn.dataset.delDayoff));
  delegate(container, "submit", ".dayoff-form", (form) => addDayOff(container, form));
});
async function mountDoctorAgenda() {
  const own = doctorsAll.find(d => d.profile_id === currentUser.id);
  $("doctor-missing").classList.toggle("hidden", !!own);
  $("doctor-agenda").classList.toggle("hidden", !own);
  if (own) await mountSchedule($("doctor-agenda"), own.id);
}

// ---------------------------------------------------------------- administrador: agenda de citas (F18 / F20)

async function loadAdminAppointments() {
  const { data, error } = await db.from("appointments")
    .select("id,appointment_date,start_time,status,reason,profiles(full_name),doctors(full_name),services(name)")
    .order("appointment_date", { ascending: false })
    .order("start_time", { ascending: false });
  if (error) throw error;
  const today = limaToday();
  $("admin-stats").innerHTML = [
    ["Total de citas", data.length],
    ["Citas de hoy", data.filter(a => a.appointment_date === today).length],
    ["Confirmadas", data.filter(a => a.status === "confirmed").length]
  ].map(([label, n]) => `<div class="stat"><span>${label}</span><strong>${n}</strong></div>`).join("");
  $("admin-appointments").innerHTML = data.map(a => `<tr>
    <td>${formatDate(a.appointment_date)}<br><b>${a.start_time.slice(0, 5)}</b></td>
    <td>${escapeHtml(a.profiles?.full_name || "")}</td>
    <td>${escapeHtml(a.doctors?.full_name || "")}</td>
    <td>${escapeHtml(a.services?.name || "")}</td>
    <td>${escapeHtml(a.reason || "—")}</td>
    <td><span class="status ${a.status}">${statusLabel(a.status)}</span></td>
    <td><select data-status="${a.id}" aria-label="Cambiar estado">
      <option value="confirmed" ${a.status === "confirmed" ? "selected" : ""}>Confirmada</option>
      <option value="completed" ${a.status === "completed" ? "selected" : ""}>Atendida</option>
      <option value="cancelled" ${a.status === "cancelled" ? "selected" : ""}>Cancelada</option>
    </select></td>
  </tr>`).join("") || '<tr><td colspan="7">No hay citas registradas.</td></tr>';
}
delegate($("admin-appointments"), "change", "[data-status]", (sel) => updateStatus(sel.dataset.status, sel.value));
async function updateStatus(id, status) {
  const { error } = await db.from("appointments").update({ status }).eq("id", id);
  if (error) { toast(error.message, true); await loadAdminAppointments(); return; }
  toast("Estado actualizado.");
  await loadAdminAppointments();
}

// ---------------------------------------------------------------- F21 (reporte por periodo)

function initReportDates() {
  const today = limaToday();
  $("report-from").value = today.slice(0, 8) + "01";
  $("report-to").value = today;
}
$("report-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const { data, error } = await db.rpc("admin_appointments_report", {
    p_from: $("report-from").value,
    p_to: $("report-to").value
  });
  if (error) { toast(error.message, true); return; }
  const total = data.reduce((sum, r) => sum + Number(r.total), 0);
  $("report-result").innerHTML = `
    <table>
      <thead><tr><th>Estado</th><th>Total</th></tr></thead>
      <tbody>
        ${data.map(r => `<tr><td>${escapeHtml(statusLabel(r.estado))}</td><td>${r.total}</td></tr>`).join("")}
        <tr><th>Total</th><th>${total}</th></tr>
      </tbody>
    </table>`;
});

// ---------------------------------------------------------------- F23 (usuarios y roles)

async function loadUsers() {
  const { data, error } = await db.from("profiles").select("id,full_name,role").order("full_name");
  if (error) throw error;
  $("users-table").innerHTML = data.map(p => {
    const linked = doctorsAll.find(d => d.profile_id === p.id);
    const isMe = p.id === currentUser.id;
    const doctorOptions = doctorsAll
      .filter(d => !d.profile_id || d.profile_id === p.id)
      .map(d => `<option value="${d.id}" ${linked && linked.id === d.id ? "selected" : ""}>${escapeHtml(d.full_name)}</option>`)
      .join("");
    return `<tr>
      <td>${escapeHtml(p.full_name)}${isMe ? " <small>(tú)</small>" : ""}</td>
      <td><select data-user-role="${p.id}" ${isMe ? "disabled" : ""}>
        ${ROLES.map(r => `<option value="${r.value}" ${p.role === r.value ? "selected" : ""}>${r.label}</option>`).join("")}
      </select></td>
      <td><select data-user-doctor="${p.id}"><option value="">— Ninguno —</option>${doctorOptions}</select></td>
      <td><button class="btn secondary" data-save-user="${p.id}">Guardar</button></td>
    </tr>`;
  }).join("") || '<tr><td colspan="4">No hay usuarios.</td></tr>';
}
delegate($("users-table"), "click", "[data-save-user]", async (btn) => {
  const id = btn.dataset.saveUser;
  const role = document.querySelector(`[data-user-role="${id}"]`).value;
  const doctorId = document.querySelector(`[data-user-doctor="${id}"]`).value || null;
  const { error } = await db.rpc("admin_set_user_role", {
    p_profile_id: id,
    p_role: role,
    p_doctor_id: role === "doctor" ? doctorId : null
  });
  if (error) { toast(error.message, true); return; }
  toast("Rol actualizado. El usuario verá el cambio al iniciar sesión de nuevo.");
  await refreshViews();
});

// ---------------------------------------------------------------- F24 (recuperar contraseña) y F02/F01 (acceso)

$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!db) return;
  const { data, error } = await db.auth.signInWithPassword({
    email: $("login-email").value.trim(),
    password: $("login-password").value
  });
  if (error) { toast(error.message, true); return; }
  await handleSession(data.user);
});
$("register-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!db) return;
  const { data, error } = await db.auth.signUp({
    email: $("register-email").value.trim(),
    password: $("register-password").value,
    options: { data: { full_name: $("register-name").value.trim() } }
  });
  if (error) { toast(error.message, true); return; }
  if (data.session) {
    await handleSession(data.user);
  } else {
    toast("Cuenta creada. Revisa tu correo para confirmar el registro antes de iniciar sesión.");
    showAuthForm("login");
  }
});

$("forgot-link").addEventListener("click", () => showAuthForm("forgot"));
$("back-to-login").addEventListener("click", () => showAuthForm("login"));
$("forgot-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!db) return;
  const { error } = await db.auth.resetPasswordForEmail($("forgot-email").value.trim(), {
    redirectTo: window.location.origin + window.location.pathname
  });
  if (error) { toast(error.message, true); return; }
  toast("Si el correo está registrado, recibirás un enlace para restablecer tu contraseña.");
  showAuthForm("login");
});
$("reset-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!db) return;
  if ($("reset-password").value !== $("reset-password2").value) {
    toast("Las contraseñas no coinciden.", true);
    return;
  }
  const { data, error } = await db.auth.updateUser({ password: $("reset-password").value });
  if (error) { toast(error.message, true); return; }
  recovering = false;
  history.replaceState(null, "", window.location.pathname);
  $("reset-form").reset();
  toast("Tu contraseña fue actualizada.");
  await handleSession(data.user);
});

$("refresh-patient").addEventListener("click", refreshViews);
$("refresh-admin").addEventListener("click", refreshViews);

// ---------------------------------------------------------------- arranque

$("appointment-date").min = limaToday();
initReportDates();

async function init() {
  if (!supabaseReady) { $("setup-warning").classList.remove("hidden"); return; }
  // Si el enlace del correo es de recuperación, se muestra el formulario de nueva contraseña
  // en lugar de abrir la sesión directamente.
  recovering = window.location.hash.includes("type=recovery");
  if (recovering) showAuthForm("reset");
  try {
    const { data: { session } } = await db.auth.getSession();
    if (session && !recovering) await handleSession(session.user);
    else if (!session) showSignedOut();
    db.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") { recovering = true; showAuthForm("reset"); return; }
      if (!session) { currentUser = null; currentProfile = null; recovering = false; myAppointments = []; closeReschedule(); resetServiceForm(); resetDoctorForm(); $("booking-form").reset(); showSignedOut(); }
    });
  } catch (e) {
    toast(e.message, true);
  }
}
init();
