const STORAGE_KEYS = {
  operator: "kusol_operator_name",
  roster: "kusol_team_roster",
  webhook: "kusol_webhook_url",
  loggedIn: "kusol_logged_in",
};

const THAI_DAYS = [
  "อาทิตย์",
  "จันทร์",
  "อังคาร",
  "พุธ",
  "พฤหัสบดี",
  "ศุกร์",
  "เสาร์",
];

const THAI_MONTHS = [
  "มกราคม",
  "กุมภาพันธ์",
  "มีนาคม",
  "เมษายน",
  "พฤษภาคม",
  "มิถุนายน",
  "กรกฎาคม",
  "สิงหาคม",
  "กันยายน",
  "ตุลาคม",
  "พฤศจิกายน",
  "ธันวาคม",
];

const DEFAULT_ROSTER = [
  {
    name: "ศูนย์วิทยุกุศลราชบุรี",
    onDuty: false,
    note: "",
    updatedAt: "",
  },
];

const COOLDOWN_MS = 10000;
let backendAvailable = false;
let currentRoster = loadLocalRoster();
let cooldownUntil = Number(localStorage.getItem("kusol_cooldown_until") || "0");
let cooldownTimerId = null;

const mainPanel = document.getElementById("mainPanel");
const loginCard = document.getElementById("loginCard");
const loginForm = document.getElementById("loginForm");
const loginNameInput = document.getElementById("loginNameInput");
const operatorInput = document.getElementById("operatorName");
const shiftNoteInput = document.getElementById("shiftNote");
const statusPill = document.getElementById("statusPill");
const btnToggleShift = document.getElementById("btnToggleShift");
const feedbackMsg = document.getElementById("feedbackMsg");
const teamListEl = document.getElementById("teamList");
const onDutyCountEl = document.getElementById("onDutyCount");
const btnLogout = document.getElementById("btnLogout");

const webhookModal = document.getElementById("webhookModal");
const btnWebhookModal = document.getElementById("btnWebhookModal");
const btnCloseModal = document.getElementById("btnCloseModal");
const webhookUrlInput = document.getElementById("webhookUrlInput");
const btnSaveWebhook = document.getElementById("btnSaveWebhook");
const btnTestWebhook = document.getElementById("btnTestWebhook");
const webhookStatus = document.getElementById("webhookStatus");

function formatTime(date) {
  return [
    String(date.getHours()).padStart(2, "0"),
    String(date.getMinutes()).padStart(2, "0"),
    String(date.getSeconds()).padStart(2, "0"),
  ].join(":");
}

function formatThaiDate(date) {
  const dayName = THAI_DAYS[date.getDay()];
  const dayNum = date.getDate();
  const monthName = THAI_MONTHS[date.getMonth()];
  const beYear = date.getFullYear() + 543;
  return `วัน${dayName}ที่ ${dayNum} ${monthName} พ.ศ. ${beYear}`;
}

function updateClocks() {
  const now = new Date();
  const timeStr = formatTime(now);
  const dateStr = formatThaiDate(now);
  document.querySelectorAll("[data-clock]").forEach((el) => {
    el.textContent = timeStr;
  });
  document.querySelectorAll("[data-date]").forEach((el) => {
    el.textContent = dateStr;
  });
}

function loadLocalRoster() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.roster);
    if (!raw) return [...DEFAULT_ROSTER];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : [...DEFAULT_ROSTER];
  } catch {
    return [...DEFAULT_ROSTER];
  }
}

function saveLocalRoster(roster) {
  localStorage.setItem(STORAGE_KEYS.roster, JSON.stringify(roster));
}

function getOperatorName() {
  return (operatorInput.value || "").trim();
}

function setFeedback(el, text, type = "") {
  el.textContent = text;
  el.className = "feedback-msg" + (type ? ` ${type}` : "");
}

function renderAll() {
  const roster = currentRoster;
  const currentName = getOperatorName();
  const me = roster.find(
    (m) => m.name.toLowerCase() === currentName.toLowerCase()
  );
  const isOnDuty = Boolean(me && me.onDuty);

  if (isOnDuty) {
    statusPill.textContent = "เข้าเวรอยู่";
    statusPill.className = "status-pill status-on";
    btnToggleShift.classList.add("btn-checkout");
  } else {
    statusPill.textContent = "ยังไม่ได้เข้าเวร";
    statusPill.className = "status-pill status-off";
    btnToggleShift.classList.remove("btn-checkout");
  }
  updateCooldownButton(isOnDuty);

  const sorted = [...roster].sort((a, b) => Number(b.onDuty) - Number(a.onDuty));
  const onCount = sorted.filter((m) => m.onDuty).length;
  onDutyCountEl.textContent = `${onCount} เข้าเวร`;

  teamListEl.innerHTML = "";
  sorted.forEach((member) => {
    const li = document.createElement("li");
    li.className = "team-item";

    const left = document.createElement("div");
    left.className = "team-left";

    const dot = document.createElement("span");
    dot.className = `dot ${member.onDuty ? "dot-on" : "dot-off"}`;

    const nameWrap = document.createElement("div");
    nameWrap.className = "team-name-wrap";

    const nameEl = document.createElement("span");
    nameEl.className = "team-name";
    nameEl.textContent = member.name;
    nameWrap.appendChild(nameEl);

    if (member.note || member.updatedAt) {
      const noteEl = document.createElement("span");
      noteEl.className = "team-note";
      const parts = [];
      if (member.updatedAt) parts.push(`เวลา ${member.updatedAt}`);
      if (member.note) parts.push(member.note);
      noteEl.textContent = parts.join(" · ");
      nameWrap.appendChild(noteEl);
    }

    left.appendChild(dot);
    left.appendChild(nameWrap);

    const statusEl = document.createElement("span");
    statusEl.className = `team-status-text ${
      member.onDuty ? "team-status-on" : "team-status-off"
    }`;
    statusEl.textContent = member.onDuty ? "เข้าเวรอยู่" : "ออกเวรแล้ว";

    li.appendChild(left);
    li.appendChild(statusEl);
    teamListEl.appendChild(li);
  });
}

async function syncFromServer() {
  if (window.location.protocol === "file:") return;
  try {
    const res = await fetch("/api/state", { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    backendAvailable = true;
    if (Array.isArray(data.roster)) {
      currentRoster = data.roster;
      saveLocalRoster(currentRoster);
      renderAll();
    }
  } catch {
    backendAvailable = false;
  }
}

async function sendDirectWebhook({ title, description, color }) {
  const url = (localStorage.getItem(STORAGE_KEYS.webhook) || "").trim();
  if (!url) return { sent: false };
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      embeds: [
        {
          title,
          description,
          color,
          footer: { text: "มูลนิธิกุศลการรักษาร่วมใจ ราชบุรี" },
          timestamp: new Date().toISOString(),
        },
      ],
    }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { sent: true };
}

function getCurrentOnDutyState() {
  const currentName = getOperatorName();
  const me = currentRoster.find(
    (m) => m.name.toLowerCase() === currentName.toLowerCase()
  );
  return Boolean(me && me.onDuty);
}

function updateCooldownButton(isOnDuty = getCurrentOnDutyState()) {
  const remainingMs = cooldownUntil - Date.now();
  const baseLabel = isOnDuty ? "กดออกเวร" : "กดเข้าเวร";
  if (remainingMs > 0) {
    const sec = Math.ceil(remainingMs / 1000);
    btnToggleShift.disabled = true;
    btnToggleShift.textContent = `${baseLabel} (รอ ${sec} วิ)`;
  } else {
    btnToggleShift.disabled = false;
    btnToggleShift.textContent = baseLabel;
    if (cooldownTimerId !== null) {
      clearInterval(cooldownTimerId);
      cooldownTimerId = null;
    }
  }
}

function startCooldown(ms = COOLDOWN_MS) {
  cooldownUntil = Date.now() + ms;
  localStorage.setItem("kusol_cooldown_until", String(cooldownUntil));
  updateCooldownButton();
  if (cooldownTimerId !== null) clearInterval(cooldownTimerId);
  cooldownTimerId = setInterval(() => updateCooldownButton(), 250);
}

btnToggleShift.addEventListener("click", async () => {
  if (Date.now() < cooldownUntil) {
    const sec = Math.ceil((cooldownUntil - Date.now()) / 1000);
    setFeedback(feedbackMsg, `กรุณารออีก ${sec} วินาทีก่อนกดอีกครั้ง`, "error");
    return;
  }

  const name = getOperatorName();
  if (!name) {
    setFeedback(feedbackMsg, "กรุณากรอกชื่อผู้เข้าเวรก่อน", "error");
    operatorInput.focus();
    return;
  }

  localStorage.setItem(STORAGE_KEYS.operator, name);
  const note = shiftNoteInput.value.trim();
  const now = new Date();
  const timeStr = formatTime(now);
  const dateStr = formatThaiDate(now);
  const webhookUrl = (localStorage.getItem(STORAGE_KEYS.webhook) || "").trim();

  if (backendAvailable) {
    try {
      const res = await fetch("/api/shift", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, note, timeStr, dateStr, webhookUrl }),
      });
      const data = await res.json();
      if (res.status === 429 && data.retryAfter) {
        startCooldown(Number(data.retryAfter) * 1000);
        setFeedback(feedbackMsg, data.error, "error");
        return;
      }
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      currentRoster = data.roster;
      saveLocalRoster(currentRoster);
      if (!data.onDuty) shiftNoteInput.value = "";
      startCooldown();
      renderAll();

      const actionLabel = data.onDuty ? "เข้าเวร" : "ออกเวร";
      if (data.discordSent) {
        setFeedback(
          feedbackMsg,
          `บันทึก${actionLabel}และส่งเข้า Discord แล้ว (${timeStr})`,
          "success"
        );
      } else {
        setFeedback(
          feedbackMsg,
          `บันทึก${actionLabel}แล้ว (ส่ง Discord ไม่สำเร็จ: ${data.discordInfo})`,
          "error"
        );
      }
      return;
    } catch (err) {
      setFeedback(feedbackMsg, `เชื่อมต่อเซิร์ฟเวอร์ไม่ได้: ${err.message}`, "error");
      return;
    }
  }

  // Fallback for static file:// usage
  const roster = loadLocalRoster();
  const idx = roster.findIndex(
    (m) => m.name.toLowerCase() === name.toLowerCase()
  );
  const nextOnDuty = !(idx >= 0 ? roster[idx].onDuty : false);
  const entry = { name, onDuty: nextOnDuty, note: nextOnDuty ? note : "", updatedAt: timeStr };
  if (idx >= 0) roster[idx] = entry;
  else roster.unshift(entry);
  currentRoster = roster;
  saveLocalRoster(roster);
  if (!nextOnDuty) shiftNoteInput.value = "";
  startCooldown();
  renderAll();

  const actionLabel = nextOnDuty ? "เข้าเวร" : "ออกเวร";
  setFeedback(feedbackMsg, `บันทึก${actionLabel}เรียบร้อย (${timeStr})`, "success");

  try {
    const r = await sendDirectWebhook({
      title: nextOnDuty ? "🟢 แจ้งเตือนเข้าเวร" : "🔴 แจ้งเตือนออกเวร",
      description:
        `**ผู้ปฏิบัติงาน:** ${name}\n**สถานะ:** ${nextOnDuty ? "เข้าเวรอยู่" : "ออกเวรแล้ว"}\n**เวลา:** ${timeStr} (${dateStr})` +
        (note ? `\n**หมายเหตุ:** ${note}` : ""),
      color: nextOnDuty ? 0x22c55e : 0xef4444,
    });
    if (r.sent) {
      setFeedback(feedbackMsg, `บันทึก${actionLabel}และส่ง Webhook แล้ว (${timeStr})`, "success");
    }
  } catch (err) {
    setFeedback(feedbackMsg, `บันทึก${actionLabel}แล้ว (Webhook error: ${err.message})`, "error");
  }
});

operatorInput.addEventListener("input", () => {
  localStorage.setItem(STORAGE_KEYS.operator, getOperatorName());
  renderAll();
});

function syncAuthView() {
  const isLoggedIn = localStorage.getItem(STORAGE_KEYS.loggedIn) !== "false";
  if (isLoggedIn) {
    loginCard.classList.add("hidden");
    mainPanel.classList.remove("hidden");
    btnLogout.classList.remove("hidden");
  } else {
    mainPanel.classList.add("hidden");
    loginCard.classList.remove("hidden");
    btnLogout.classList.add("hidden");
  }
}

btnLogout.addEventListener("click", () => {
  localStorage.setItem(STORAGE_KEYS.loggedIn, "false");
  loginNameInput.value = getOperatorName();
  syncAuthView();
});

loginForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const name = loginNameInput.value.trim();
  if (!name) return;
  operatorInput.value = name;
  localStorage.setItem(STORAGE_KEYS.operator, name);
  localStorage.setItem(STORAGE_KEYS.loggedIn, "true");
  syncAuthView();
  renderAll();
});

btnWebhookModal.addEventListener("click", () => {
  webhookUrlInput.value = localStorage.getItem(STORAGE_KEYS.webhook) || "";
  setFeedback(webhookStatus, "");
  webhookModal.classList.remove("hidden");
});

btnCloseModal.addEventListener("click", () => {
  webhookModal.classList.add("hidden");
});

webhookModal.addEventListener("click", (e) => {
  if (e.target === webhookModal) webhookModal.classList.add("hidden");
});

btnSaveWebhook.addEventListener("click", () => {
  const url = webhookUrlInput.value.trim();
  localStorage.setItem(STORAGE_KEYS.webhook, url);
  setFeedback(
    webhookStatus,
    url ? "บันทึก Webhook URL เรียบร้อยแล้ว" : "ล้าง Webhook URL แล้ว (จะใช้บอทจากเซิร์ฟเวอร์)",
    "success"
  );
});

btnTestWebhook.addEventListener("click", async () => {
  const webhookUrl = webhookUrlInput.value.trim();
  localStorage.setItem(STORAGE_KEYS.webhook, webhookUrl);
  setFeedback(webhookStatus, "กำลังส่งข้อความทดสอบ...");

  if (backendAvailable) {
    try {
      const res = await fetch("/api/test-notify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: getOperatorName() || "Developer", webhookUrl }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setFeedback(webhookStatus, `ส่งข้อความทดสอบเข้า Discord สำเร็จ (via ${data.via})!`, "success");
      return;
    } catch (err) {
      setFeedback(webhookStatus, `ส่งไม่สำเร็จ: ${err.message}`, "error");
      return;
    }
  }

  if (!webhookUrl) {
    setFeedback(webhookStatus, "กรุณาใส่ Webhook URL หรือเปิดเว็บผ่าน server.py เพื่อใช้บอท", "error");
    return;
  }
  try {
    await sendDirectWebhook({
      title: "🟡 ทดสอบการเชื่อมต่อ Webhook",
      description: `ทดสอบจากระบบเข้าเวร-ออกเวร\n**ผู้ทดสอบ:** ${getOperatorName() || "Developer"}`,
      color: 0xfacc15,
    });
    setFeedback(webhookStatus, "ส่งข้อความทดสอบเข้า Discord สำเร็จ!", "success");
  } catch (err) {
    setFeedback(webhookStatus, `ส่งไม่สำเร็จ: ${err.message}`, "error");
  }
});

operatorInput.value =
  localStorage.getItem(STORAGE_KEYS.operator) || "ศูนย์วิทยุกุศลราชบุรี";
updateClocks();
setInterval(updateClocks, 1000);
syncAuthView();
if (cooldownUntil > Date.now()) {
  startCooldown(cooldownUntil - Date.now());
}
renderAll();
syncFromServer();
setInterval(syncFromServer, 5000);
