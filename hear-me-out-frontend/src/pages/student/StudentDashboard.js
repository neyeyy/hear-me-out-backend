import { useState, useEffect } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import API from "../../services/api";
import MoodCalendar from "../../components/MoodCalendar";
import logo from "../../logo.png";

const MOOD_QUOTES = {
  HAPPY: [
    "Your joy matters — let it fill every corner of your day. Keep shining! 🌟",
    "Happiness looks good on you. Carry this feeling forward and share it generously. 😊",
    "You are allowed to feel this good. Celebrate the small wins — they add up to great things. 🎉",
    "Good days are proof that great ones are possible. Enjoy every moment of this one! 🌈",
    "Your smile is contagious. The world is genuinely better because you are in it today. 💛",
  ],
  SAD: [
    "It takes real strength to sit with hard feelings. Every storm runs out of rain. 💙",
    "You don't have to be okay right now. Rest, and come back stronger. 🌙",
    "Sadness is not weakness — it means you cared deeply. That's a beautiful thing. 💜",
    "Even the darkest night will end, and the sun will rise again. You are not alone. 🌅",
    "Tears water the seeds of your next growth. Be gentle with yourself today. 🌱",
  ],
  STRESSED: [
    "You have survived 100% of your hardest days. Take one slow breath — you are enough. 🌿",
    "Progress, not perfection. You are doing better than you think. One step at a time. 🚶",
    "Stress means you care. Channel it into focus, and watch what you can accomplish. 💪",
    "Put down what you can't carry alone. Asking for help is a sign of wisdom, not weakness. 🤝",
    "Your mind is full right now. Pause, breathe, and do just the next small thing. That's enough. 🍃",
  ],
  ANXIOUS: [
    "Right here, right now — you are safe. This wave will pass, and you will still be standing. 🌈",
    "Breathe in for 4 counts, hold for 4, out for 4. You are in control of this moment. 🧘",
    "Anxiety is not a fact — it's a feeling. Feelings pass. You are bigger than your worry. 🌸",
    "You've faced uncertainty before and made it through. You have everything you need. ✨",
    "Ground yourself: name 5 things you see, 4 you feel, 3 you hear. You are here. You are okay. 🕊️",
  ],
};

const pickQuote = (key) => {
  const list = MOOD_QUOTES[key] || ["Stay positive and take care of yourself."];
  return list[Math.floor(Math.random() * list.length)];
};

const MOODS = [
  {
    key: "HAPPY",
    emoji: "😊",
    label: "Happy",
    gradient: "linear-gradient(135deg,#4ECDC4 0%,#44A08D 100%)",
    glow: "rgba(78,205,196,0.4)",
  },
  {
    key: "SAD",
    emoji: "😢",
    label: "Sad",
    gradient: "linear-gradient(135deg,#6C63FF 0%,#9B59B6 100%)",
    glow: "rgba(108,99,255,0.4)",
  },
  {
    key: "STRESSED",
    emoji: "😫",
    label: "Stressed",
    gradient: "linear-gradient(135deg,#F7971E 0%,#FFD200 100%)",
    glow: "rgba(247,151,30,0.4)",
  },
  {
    key: "ANXIOUS",
    emoji: "😰",
    label: "Anxious",
    gradient: "linear-gradient(135deg,#FF6B6B 0%,#FF8E53 100%)",
    glow: "rgba(255,107,107,0.4)",
  },
];

const STATUS_MAP = {
  AWAITING_CONFIRMATION: { label: "Awaiting confirmation", color: "#9B7EDE", bg: "rgba(155,126,222,0.1)", border: "rgba(155,126,222,0.3)" },
  AWAITING_STUDENT_CONFIRMATION: { label: "Action needed — confirm new time", color: "#F76E9C", bg: "rgba(247,110,156,0.1)", border: "rgba(247,110,156,0.3)" },
  PENDING: { label: "Pending",   color: "#F7971E", bg: "rgba(247,151,30,0.1)",  border: "rgba(247,151,30,0.3)" },
  ONGOING: { label: "Ongoing",   color: "#6C63FF", bg: "rgba(108,99,255,0.1)", border: "rgba(108,99,255,0.3)" },
  DONE:    { label: "Completed", color: "#4ECDC4", bg: "rgba(78,205,196,0.1)",  border: "rgba(78,205,196,0.3)" },
};

const SESSION_MINUTES = { HIGH: 60, MEDIUM: 60, LOW: 30 };

// step: "pick" | "note" | "dashboard"
export default function StudentDashboard() {
  const location = useLocation();
  const [step, setStep]           = useState(location.state?.step || "pick");
  const [selected, setSelected]   = useState(null);
  const [note, setNote]           = useState("");
  const [appointment, setAppt]    = useState(null);
  const [hovered, setHovered]     = useState(null);
  const [calKey, setCalKey]       = useState(0);
  // profile change-password fields
  const [curPw, setCurPw]         = useState("");
  const [newPw, setNewPw]         = useState("");
  const [conPw, setConPw]         = useState("");
  const [pwLoading, setPwLoading] = useState(false);
  const [pwMsg,    setPwMsg]     = useState({ text:"", ok:false });
  const [history,  setHistory]   = useState([]);
  const [showAllHistory, setShowAllHistory] = useState(false);
  const [cancelMsg,    setCancelMsg]    = useState({ text:"", ok:false });
  const [cancelReason, setCancelReason] = useState("");
  const [proposalMsg,     setProposalMsg]     = useState({ text:"", ok:false });
  const [respondingProp,  setRespondingProp]  = useState(false);
  const [requestMsg,   setRequestMsg]   = useState({ text:"", ok:false });
  const [requesting,   setRequesting]   = useState(false);
  const [schedModalOpen, setSchedModalOpen] = useState(false);
  const [schedDate,     setSchedDate]     = useState("");
  const [schedMonth,    setSchedMonth]    = useState(new Date());
  const [schedSlots,    setSchedSlots]    = useState([]);
  const [schedTime,     setSchedTime]     = useState("");
  const [schedLoading,  setSchedLoading]  = useState(false);
  const [schedErr,      setSchedErr]      = useState("");
  const [upcomingAlert, setUpcomingAlert] = useState(null);
  const [unreadMsg,    setUnreadMsg]    = useState(0);
  const [randomQuote,  setRandomQuote]  = useState("");
  const navigate = useNavigate();

  const userName  = localStorage.getItem("name")  || "Student";
  const userEmail = localStorage.getItem("email") || "";

  // Visiting /student directly (bookmark, typed URL) without a valid student
  // session used to render a broken, empty dashboard instead of the login page.
  useEffect(() => {
    const token = localStorage.getItem("token");
    const role = localStorage.getItem("role");
    if (!token || role !== "student") {
      navigate("/", { replace: true });
    }
  }, [navigate]);

  useEffect(() => {
    fetchAppointment();
    fetchHistory();
    fetchUnread();
    const iv1 = setInterval(fetchAppointment, 5000);
    const iv2 = setInterval(fetchUnread, 8000);
    return () => { clearInterval(iv1); clearInterval(iv2); };
  }, []);

  const fetchHistory = async () => {
    try {
      const res = await API.get("/appointments/history");
      if (res.data.success) setHistory(res.data.appointments || []);
    } catch (e) { console.log(e); }
  };

  const fetchUnread = async () => {
    const userId = localStorage.getItem("userId");
    if (!userId) return;
    try {
      const res = await API.get(`/messages/unread/${userId}`);
      setUnreadMsg(res.data.count || 0);
    } catch (e) {}
  };

  // ── Calendar-based appointment booking ───────────────────────
  const toDateStr = (d) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  const startOfToday = () => { const t = new Date(); t.setHours(0, 0, 0, 0); return t; };

  const isSelectableDay = (d) => {
    const dow = d.getDay();
    return dow !== 0 && d >= startOfToday(); // Sunday closed; Saturday has a counselor in
  };

  // Full month grid: leading blanks so the 1st lands on its real weekday, then every day in the month
  const getMonthGrid = (monthDate) => {
    const year = monthDate.getFullYear(), month = monthDate.getMonth();
    const firstDow = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells = Array(firstDow).fill(null);
    for (let day = 1; day <= daysInMonth; day++) cells.push(new Date(year, month, day));
    return cells;
  };

  const goToMonth = (offset) => {
    setSchedMonth(m => new Date(m.getFullYear(), m.getMonth() + offset, 1));
  };

  const fetchSlotsForDate = async (dateStr) => {
    setSchedLoading(true);
    setSchedTime("");
    try {
      const res = await API.get(`/appointments/available-slots?date=${dateStr}`);
      setSchedSlots(res.data.success ? (res.data.slots || []) : []);
    } catch (e) {
      setSchedSlots([]);
    } finally {
      setSchedLoading(false);
    }
  };

  const openScheduleModal = () => {
    let d = startOfToday();
    while (!isSelectableDay(d)) d = new Date(d.getTime() + 86400000);
    const firstDay = toDateStr(d);
    setRequestMsg({ text:"", ok:false });
    setSchedErr("");
    setSchedMonth(d);
    setSchedDate(firstDay);
    setSchedModalOpen(true);
    fetchSlotsForDate(firstDay);
  };

  const handleConfirmSchedule = async () => {
    if (!schedDate || !schedTime) return;
    setRequesting(true);
    setSchedErr("");
    try {
      const dt = new Date(`${schedDate}T${schedTime}:00`);
      const res = await API.post("/appointments", { scheduleDate: dt });
      if (res.data.success) {
        setSchedModalOpen(false);
        setRequestMsg({ text:"Appointment request sent — waiting for the counselor to confirm.", ok:true });
        fetchAppointment();
        fetchHistory();
      } else {
        setSchedErr(res.data.message || "Could not schedule that slot.");
        fetchSlotsForDate(schedDate); // refresh in case someone else just took it
      }
    } catch (e) {
      setSchedErr(e.response?.data?.message || "Error scheduling appointment.");
    } finally {
      setRequesting(false);
    }
  };

  const handleCancelAppointment = async () => {
    if (!appointment?._id) return;
    setCancelMsg({ text:"", ok:false });
    try {
      const res = await API.patch(`/appointments/${appointment._id}/cancel`, { cancelReason });
      if (res.data.success) {
        setCancelMsg({ text:"Appointment cancelled.", ok:true });
        setRequestMsg({ text:"", ok:false });
        setCancelReason("");
        fetchAppointment();
        fetchHistory();
      } else {
        setCancelMsg({ text: res.data.message || "Could not cancel.", ok:false });
      }
    } catch (e) {
      setCancelMsg({ text: e.response?.data?.message || "Error cancelling appointment.", ok:false });
    }
  };

  const handleStudentConfirm = async () => {
    if (!appointment?._id || respondingProp) return;
    setRespondingProp(true);
    setProposalMsg({ text:"", ok:false });
    try {
      const res = await API.patch(`/appointments/${appointment._id}/student-confirm`);
      if (res.data.success) {
        setProposalMsg({ text:"Appointment confirmed.", ok:true });
        fetchAppointment();
        fetchHistory();
      } else {
        setProposalMsg({ text: res.data.message || "Could not confirm.", ok:false });
      }
    } catch (e) {
      setProposalMsg({ text: e.response?.data?.message || "Error confirming appointment.", ok:false });
    } finally {
      setRespondingProp(false);
    }
  };

  const handleStudentDecline = async () => {
    if (!appointment?._id || respondingProp) return;
    setRespondingProp(true);
    setProposalMsg({ text:"", ok:false });
    try {
      const res = await API.patch(`/appointments/${appointment._id}/student-decline`);
      if (res.data.success) {
        setProposalMsg({ text:"Proposed time declined.", ok:true });
        fetchAppointment();
        fetchHistory();
      } else {
        setProposalMsg({ text: res.data.message || "Could not decline.", ok:false });
      }
    } catch (e) {
      setProposalMsg({ text: e.response?.data?.message || "Error declining appointment.", ok:false });
    } finally {
      setRespondingProp(false);
    }
  };

  const fetchAppointment = async () => {
    try {
      const res = await API.get("/appointments/my");
      const d = res.data;
      const appt = Array.isArray(d) ? (d[0] || null) : d;
      setAppt(appt);
      // Show appointment notification whenever a PENDING appointment exists
      if (appt?.scheduleDate && appt.status === "PENDING") {
        const diffMs  = new Date(appt.scheduleDate) - new Date();
        const diffHrs = diffMs / (1000 * 60 * 60);
        const timeStr = new Date(appt.scheduleDate).toLocaleString("en-US", { month:"short", day:"numeric", hour:"2-digit", minute:"2-digit" });
        if (diffHrs >= 0 && diffHrs <= 24) {
          setUpcomingAlert(`🔔 Your appointment is TODAY at ${new Date(appt.scheduleDate).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})}!`);
        } else if (diffMs > 0) {
          setUpcomingAlert(`📅 Appointment scheduled: ${timeStr}`);
        } else {
          setUpcomingAlert(null);
        }
      } else {
        setUpcomingAlert(null);
      }
    } catch (e) { console.log(e); }
  };

  const handleSave = async () => {
    try {
      await API.post("/moods", { mood: selected.key, note });
      setTimeout(fetchAppointment, 600);
    } catch (e) { console.log(e); }
    setCalKey(k => k + 1);   // force calendar remount → fresh fetch
    setStep("dashboard");
  };

  const handleReset = () => {
    setStep("pick");
    setSelected(null);
    setNote("");
  };

  const handleLogout = () => {
    ["token","role","userId","name","email"].forEach(k => localStorage.removeItem(k));
    navigate("/");
  };

  const handleChangePassword = async () => {
    if (!curPw || !newPw || !conPw) { setPwMsg({ text:"Please fill in all fields.", ok:false }); return; }
    if (newPw !== conPw)            { setPwMsg({ text:"New passwords do not match.", ok:false }); return; }
    if (newPw.length < 6)           { setPwMsg({ text:"Password must be at least 6 characters.", ok:false }); return; }
    try {
      setPwLoading(true); setPwMsg({ text:"", ok:false });
      const res = await API.patch("/auth/change-password", { currentPassword: curPw, newPassword: newPw });
      if (res.data.success) {
        setPwMsg({ text:"Password changed successfully!", ok:true });
        setCurPw(""); setNewPw(""); setConPw("");
      } else {
        setPwMsg({ text: res.data.message || "Failed to change password.", ok:false });
      }
    } catch (e) {
      setPwMsg({ text: e.response?.data?.message || "Error changing password.", ok:false });
    } finally { setPwLoading(false); }
  };

  const apptSt = appointment?.status ? STATUS_MAP[appointment.status] : null;

  return (
    <div style={p.page}>
      <div style={{ ...p.blob, width:520, height:520, top:-200, right:-160 }} />
      <div style={{ ...p.blob, width:360, height:360, bottom:-130, left:-110, background:"rgba(108,99,255,0.06)" }} />
      <div style={{ ...p.blob, width:220, height:220, top:"40%", left:"6%",  background:"rgba(78,205,196,0.05)" }} />

      {/* ────────────── PICK MOOD ────────────── */}
      {step === "pick" && (
        <div className="animate-fadeInUp" style={p.wrap}>

          {/* Header — date only, no buttons */}
          <div style={p.topBar}>
            <p style={p.topDate}>
              {new Date().toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric"})}
            </p>
          </div>

          {/* Hero */}
          <div style={p.hero}>
            <div style={p.heroRing}>
              <img src={logo} alt="Hear Me Out" style={{ width:"48px", height:"48px", objectFit:"contain" }} />
            </div>
            <h1 style={p.h1}>How are you feeling today?</h1>
            <p style={p.heroSub}>Check in with yourself. Your wellbeing matters.</p>
          </div>

          {/* Mood grid */}
          <div style={p.grid}>
            {MOODS.map(m => {
              const isHov = hovered === m.key;
              return (
                <button
                  key={m.key}
                  onClick={() => { setSelected(m); setRandomQuote(pickQuote(m.key)); setStep("note"); }}
                  onMouseEnter={() => setHovered(m.key)}
                  onMouseLeave={() => setHovered(null)}
                  style={{
                    ...p.card,
                    background: m.gradient,
                    boxShadow: isHov ? `0 22px 52px ${m.glow}` : "0 6px 22px rgba(0,0,0,0.2)",
                    transform:  isHov ? "translateY(-7px) scale(1.03)" : "translateY(0) scale(1)",
                  }}
                >
                  <div style={p.cardShine} />
                  <span style={p.cardEmoji}>{m.emoji}</span>
                  <span style={p.cardLabel}>{m.label}</span>
                  <div style={p.cardArrow}>→</div>
                </button>
              );
            })}
          </div>

          <p style={p.hint}>Tap a mood to continue</p>
        </div>
      )}

      {/* ────────────── NOTE STEP ────────────── */}
      {step === "note" && selected && (
        <div style={{ ...p.notePage, background: selected.gradient }}>
          <div style={p.noteBlob1} />
          <div style={p.noteBlob2} />
          <button onClick={() => setStep("pick")} style={p.backBtn}>← Back</button>

          <div style={p.noteInner}>
            {/* Emoji + mood label */}
            <div style={p.emojiRing}>
              <span style={p.bigEmoji}>{selected.emoji}</span>
            </div>
            <p style={p.noteMoodBadge}>You're feeling</p>
            <h2 style={p.noteMoodTitle}>{selected.label}</h2>

            {/* ── Motivational affirmation card ── */}
            <div style={p.affirmCard}>
              <div style={p.affirmTopRow}>
                <span style={p.affirmIcon}>💬</span>
                <span style={p.affirmTag}>A message for you</span>
              </div>
              <p style={p.affirmQuote}>{randomQuote}</p>
              <div style={p.affirmDivider} />
              <p style={p.affirmSub}>
                Your feelings are valid. You're doing better than you think. 🌱
              </p>
            </div>

            {/* ── Private note input ── */}
            <div style={p.noteGroup}>
              <div style={p.noteGroupHeader}>
                <p style={p.noteGroupTitle}>📝 Add a note</p>
                <span style={p.notePrivacyBadge}>🔒 Private</span>
              </div>
              <p style={p.noteGroupSub}>Share what's on your mind — only you can see this</p>
              <div style={p.textareaWrap}>
                <textarea
                  placeholder="e.g. I had a tough day, but I kept going…"
                  value={note}
                  onChange={e => setNote(e.target.value.slice(0,200))}
                  style={p.textarea}
                />
                <span style={p.charCount}>{note.length} / 200</span>
              </div>
            </div>

            <button onClick={handleSave} style={p.saveBtn}>Save & Continue →</button>
            <button onClick={handleSave} style={p.skipBtn}>Skip for now</button>
          </div>
        </div>
      )}

      {/* ────────────── DASHBOARD ────────────── */}
      {step === "dashboard" && (
        <div className="animate-fadeIn" style={p.dashWrap}>

          {/* Appointment notification */}
          {upcomingAlert && (
            <div style={p.upcomingBanner}>
              <span style={p.upcomingText}>{upcomingAlert}</span>
            </div>
          )}

          {/* Unread message notification */}
          {unreadMsg > 0 && (
            <div
              style={{ ...p.upcomingBanner, background:"rgba(108,99,255,0.15)", borderColor:"rgba(108,99,255,0.4)", cursor:"pointer", marginTop: upcomingAlert ? "8px" : "0" }}
              onClick={() => navigate("/chat")}
            >
              <span style={{ ...p.upcomingText, color:"#a78bfa" }}>
                💬 You have {unreadMsg} unread message{unreadMsg > 1 ? "s" : ""} from your counselor — tap to reply
              </span>
            </div>
          )}

          {/* Dashboard header */}
          <div style={p.dashHeader}>
            <div style={{ display:"flex", alignItems:"center", gap:"14px" }}>
              <img src={logo} alt="Hear Me Out" style={{ width:"52px", height:"52px", objectFit:"contain", flexShrink:0 }} />
              <div style={{ marginTop:"2px" }}>
                <h2 style={{ ...p.dashTitle, margin:0 }}>Hear Me Out</h2>
                <p style={p.dashSub}>Track your mood and appointments</p>
              </div>
            </div>
            <div style={{ display:"flex", gap:"8px", flexShrink:0, marginTop:"4px" }}>
              <button onClick={() => navigate("/chat")} style={p.trackBtn}>
                💬 Chat Counselor
              </button>
              <button onClick={() => setStep("profile")} style={p.profileBtn}>
                👤 Profile
              </button>
            </div>
          </div>

          {/* Mood calendar */}
          <section style={p.section}>
            <p style={p.sectionLabel}>MOOD CALENDAR</p>
            <MoodCalendar key={calKey} />
          </section>

          {/* Appointment card */}
          <section style={p.section}>
            <p style={p.sectionLabel}>APPOINTMENT</p>

            {appointment && apptSt ? (
              <div style={{ ...p.apptCard, background: apptSt.bg, borderColor: apptSt.border }}>
                <div style={p.apptRow}>
                  <span style={p.apptKey}>Status</span>
                  <span style={{ ...p.apptVal, color: apptSt.color, fontWeight: 700 }}>
                    {apptSt.label}
                  </span>
                </div>
                <div style={p.apptRow}>
                  <span style={p.apptKey}>Counselor</span>
                  <span style={p.apptVal}>{appointment.counselorName || appointment.assignedTo || "—"}</span>
                </div>
                <div style={p.apptRow}>
                  <span style={p.apptKey}>Severity</span>
                  <span style={p.apptVal}>{appointment.severity}</span>
                </div>
                <div style={p.apptRow}>
                  <span style={p.apptKey}>Session length</span>
                  <span style={p.apptVal}>
                    {appointment.durationMinutes || SESSION_MINUTES[appointment.severity] || 30} min
                  </span>
                </div>
                {appointment.scheduleDate && (
                  <div style={{ ...p.apptRow, borderBottom: "none" }}>
                    <span style={p.apptKey}>Scheduled</span>
                    <span style={p.apptVal}>
                      {new Date(appointment.scheduleDate).toLocaleString()}
                    </span>
                  </div>
                )}
                {appointment.status === "AWAITING_STUDENT_CONFIRMATION" && (
                  <div style={{ padding: "12px 0 0" }}>
                    <div style={{ fontSize:"13px", fontWeight:600, color:"#F76E9C", marginBottom:"10px", textAlign:"center" }}>
                      Your counselor proposed this time — please confirm or decline it.
                    </div>
                    {proposalMsg.text && (
                      <div style={{ fontSize:"13px", fontWeight:600, textAlign:"center", color: proposalMsg.ok ? "#4ECDC4" : "#F87171", marginBottom:"8px" }}>
                        {proposalMsg.text}
                      </div>
                    )}
                    <div style={{ display:"flex", gap:"10px" }}>
                      <button
                        onClick={handleStudentConfirm}
                        disabled={respondingProp}
                        style={{ flex:1, padding:"10px", background:"linear-gradient(135deg,#4ECDC4,#44A08D)", color:"#fff", border:"none", borderRadius:"10px", fontSize:"13px", fontWeight:700, cursor:"pointer", fontFamily:"'Poppins',sans-serif", opacity: respondingProp ? 0.6 : 1 }}
                      >
                        ✓ Confirm
                      </button>
                      <button
                        onClick={handleStudentDecline}
                        disabled={respondingProp}
                        style={{ ...p.cancelApptBtn, width:"auto", flex:1, opacity: respondingProp ? 0.6 : 1 }}
                      >
                        ✕ Decline
                      </button>
                    </div>
                  </div>
                )}
                {(appointment.status === "PENDING" || appointment.status === "AWAITING_CONFIRMATION") && (
                  <div style={{ padding: "12px 0 0" }}>
                    <textarea
                      placeholder="Reason for cancellation (optional)…"
                      value={cancelReason}
                      onChange={e => setCancelReason(e.target.value.slice(0,200))}
                      style={{ ...p.textarea, minHeight:"64px", marginBottom:"10px", fontSize:"13px" }}
                    />
                    {cancelMsg.text && (
                      <div style={{ fontSize:"13px", fontWeight:600, textAlign:"center", color: cancelMsg.ok ? "#4ECDC4" : "#F87171", marginBottom:"8px" }}>
                        {cancelMsg.text}
                      </div>
                    )}
                    <button onClick={handleCancelAppointment} style={p.cancelApptBtn}>
                      ✕ Cancel Appointment
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div style={p.noAppt}>
                <div style={{ display:"flex", alignItems:"center", gap:"12px" }}>
                  <span style={{ fontSize: "26px" }}>📋</span>
                  <span style={p.noApptText}>No appointment scheduled yet</span>
                </div>
                <button
                  onClick={openScheduleModal}
                  style={{ ...p.cancelApptBtn, width:"100%", color:"#fff", border:"none", background:"linear-gradient(135deg,#6C63FF,#764ba2)" }}
                >
                  📅 Schedule an Appointment
                </button>
                {requestMsg.text && (
                  <div style={{ fontSize:"13px", fontWeight:600, textAlign:"center", color: requestMsg.ok ? "#4ECDC4" : "#F87171" }}>
                    {requestMsg.text}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Appointment history */}
          {history.length > 1 && (
            <section style={p.section}>
              <p style={p.sectionLabel}>APPOINTMENT HISTORY</p>
              <div style={{ display:"flex", flexDirection:"column", gap:"8px" }}>
                {(showAllHistory ? history : history.slice(0, 3)).map((h, i) => {
                  const meta = { AWAITING_CONFIRMATION:{c:"#9B7EDE"}, AWAITING_STUDENT_CONFIRMATION:{c:"#F76E9C"}, PENDING:{c:"#F7971E"}, ONGOING:{c:"#6C63FF"}, DONE:{c:"#4ECDC4"}, CANCELLED:{c:"#9CA3AF"} };
                  const m = meta[h.status] || { c:"#9CA3AF" };
                  return (
                    <div key={h._id || i} style={{ background:"rgba(255,255,255,0.04)", border:"1px solid rgba(255,255,255,0.08)", borderRadius:"12px", padding:"12px 16px", display:"flex", justifyContent:"space-between", alignItems:"center", gap:"8px" }}>
                      <div>
                        <span style={{ fontSize:"12px", color: m.c, fontWeight:700, fontFamily:"'Poppins',sans-serif" }}>{STATUS_MAP[h.status]?.label || h.status}</span>
                        <p style={{ margin:"2px 0 0", fontSize:"12px", color:"rgba(255,255,255,0.45)" }}>
                          {h.scheduleDate ? new Date(h.scheduleDate).toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"}) : "Not scheduled"}
                        </p>
                      </div>
                      <span style={{ fontSize:"11px", color:"rgba(255,255,255,0.3)", fontFamily:"'Poppins',sans-serif" }}>{h.severity}</span>
                    </div>
                  );
                })}
              </div>
              {history.length > 3 && (
                <p
                  onClick={() => setShowAllHistory(v => !v)}
                  style={p.historyToggle}
                >
                  {showAllHistory ? "Show less ▲" : `Show all ${history.length} past appointments ▾`}
                </p>
              )}
            </section>
          )}

          {/* Action buttons */}
          <div style={p.btnRow}>
            <button onClick={handleReset} style={p.chatBtn}>
              ➕ Track Mood
            </button>
            <button onClick={() => navigate("/chat")} style={p.trackBtnSm}>
              💬 Chat Counselor
            </button>
          </div>

          {/* ── Schedule Appointment modal ── */}
          {schedModalOpen && (
            <div style={p.modalOverlay} onClick={() => setSchedModalOpen(false)}>
              <div style={p.modalCard} onClick={e => e.stopPropagation()}>
                <div style={p.modalHeader}>
                  <h3 style={p.modalTitle}>Schedule Your Appointment</h3>
                  <button onClick={() => setSchedModalOpen(false)} style={p.modalCloseBtn}>✕</button>
                </div>
                <p style={p.modalSub}>Pick a date and an open time slot below.</p>

                {/* Full month calendar */}
                <div style={p.calNavRow}>
                  <button
                    onClick={() => goToMonth(-1)}
                    disabled={schedMonth.getFullYear() === startOfToday().getFullYear() && schedMonth.getMonth() === startOfToday().getMonth()}
                    style={{ ...p.calNavBtn, opacity: (schedMonth.getFullYear() === startOfToday().getFullYear() && schedMonth.getMonth() === startOfToday().getMonth()) ? 0.3 : 1 }}
                  >‹</button>
                  <span style={p.calNavLabel}>
                    {schedMonth.toLocaleDateString("en-US", { month:"long", year:"numeric" })}
                  </span>
                  <button onClick={() => goToMonth(1)} style={p.calNavBtn}>›</button>
                </div>

                <div style={p.calWeekRow}>
                  {["S","M","T","W","T","F","S"].map((d,i) => (
                    <span key={i} style={p.calWeekDay}>{d}</span>
                  ))}
                </div>

                <div style={p.calGrid}>
                  {getMonthGrid(schedMonth).map((d, i) => {
                    if (!d) return <span key={i} />;
                    const dStr = toDateStr(d);
                    const isSel = dStr === schedDate;
                    const isToday = dStr === toDateStr(startOfToday());
                    const selectable = isSelectableDay(d);
                    return (
                      <button
                        key={i}
                        disabled={!selectable}
                        onClick={() => { setSchedDate(dStr); fetchSlotsForDate(dStr); }}
                        style={{
                          ...p.calDay,
                          ...(isSel ? p.calDayActive : {}),
                          ...(!selectable ? p.calDayDisabled : {}),
                          ...(isToday && !isSel ? p.calDayToday : {}),
                        }}
                      >
                        {d.getDate()}
                      </button>
                    );
                  })}
                </div>

                {/* Time slots */}
                <p style={p.modalSectionLabel}>AVAILABLE TIMES</p>
                {schedLoading ? (
                  <div style={{ padding:"30px 0", textAlign:"center", color:"rgba(255,255,255,0.4)", fontSize:"13px" }}>
                    Loading slots…
                  </div>
                ) : schedSlots.every(sl => !sl.available) ? (
                  <div style={{ padding:"20px 0", textAlign:"center", color:"rgba(255,255,255,0.4)", fontSize:"13px" }}>
                    No open slots this day — try another date.
                  </div>
                ) : (
                  <div style={p.slotGrid}>
                    {schedSlots.map(sl => (
                      <button
                        key={sl.value}
                        disabled={!sl.available}
                        onClick={() => setSchedTime(sl.value)}
                        style={{
                          ...p.slotBtn,
                          ...(schedTime === sl.value ? p.slotBtnActive : {}),
                          ...(!sl.available ? p.slotBtnDisabled : {}),
                        }}
                      >
                        {sl.label}
                      </button>
                    ))}
                  </div>
                )}

                {schedErr && (
                  <div style={{ fontSize:"13px", fontWeight:600, textAlign:"center", color:"#F87171", marginTop:"12px" }}>
                    {schedErr}
                  </div>
                )}

                <button
                  onClick={handleConfirmSchedule}
                  disabled={!schedTime || requesting}
                  style={{ ...p.modalConfirmBtn, opacity: (!schedTime || requesting) ? 0.5 : 1, cursor: (!schedTime || requesting) ? "not-allowed" : "pointer" }}
                >
                  {requesting ? "Scheduling…" : "Confirm Appointment"}
                </button>
              </div>
            </div>
          )}

        </div>
      )}

      {/* ────────────── PROFILE ────────────── */}
      {step === "profile" && (
        <div className="animate-fadeInUp" style={p.dashWrap}>
          {/* Header */}
          <div style={p.dashHeader}>
            <div>
              <h2 style={p.dashTitle}>My Profile</h2>
              <p style={p.dashSub}>Manage your account details</p>
            </div>
            <button onClick={() => setStep("dashboard")} style={p.backToDashBtn}>
              ← Dashboard
            </button>
          </div>

          {/* Avatar + info card */}
          <section style={p.section}>
            <div style={p.profileCard}>
              <div style={p.profileAvatar}>
                {userName.charAt(0).toUpperCase()}
              </div>
              <div style={p.profileInfo}>
                <p style={p.profileName}>{userName}</p>
                <p style={p.profileEmail}>{userEmail}</p>
                <span style={p.profileRole}>🎓 Student</span>
              </div>
            </div>
          </section>

          {/* Change password */}
          <section style={p.section}>
            <p style={p.sectionLabel}>CHANGE PASSWORD</p>
            <div style={p.pwForm}>
              {[
                { label:"Current Password",  val:curPw, set:setCurPw },
                { label:"New Password",       val:newPw, set:setNewPw },
                { label:"Confirm New Password", val:conPw, set:setConPw },
              ].map(({ label, val, set }) => (
                <div key={label} style={p.pwGroup}>
                  <label style={p.pwLabel}>{label}</label>
                  <input
                    type="password"
                    value={val}
                    onChange={e => set(e.target.value)}
                    placeholder="••••••••"
                    style={p.pwInput}
                  />
                </div>
              ))}
              {pwMsg.text && (
                <div style={{ fontSize:"13px", fontWeight:600, textAlign:"center", color: pwMsg.ok ? "#38C9B8" : "#F87171" }}>
                  {pwMsg.text}
                </div>
              )}
              <button
                onClick={handleChangePassword}
                disabled={pwLoading}
                style={{ ...p.pwSaveBtn, opacity: pwLoading ? 0.7 : 1 }}
              >
                {pwLoading ? "Saving…" : "Save New Password"}
              </button>
            </div>
          </section>

          {/* Logout from profile too */}
          <button onClick={handleLogout} style={p.profileLogoutBtn}>
            🚪 Sign out of account
          </button>
        </div>
      )}
    </div>
  );
}

/* ── Styles ─────────────────────────────────────────────── */
const p = {
  page: {
    minHeight: "100vh",
    width: "100%",
    flex: 1,
    display: "flex",
    justifyContent: "center",
    alignItems: "flex-start",
    background: "linear-gradient(150deg,#1a1a2e 0%,#16213e 55%,#0f3460 100%)",
    fontFamily: "'Lato',sans-serif",
    padding: "32px 20px 60px",
    position: "relative",
    overflow: "hidden",
  },
  blob: {
    position: "absolute",
    borderRadius: "50%",
    background: "rgba(108,99,255,0.08)",
    pointerEvents: "none",
  },

  /* ── Pick ── */
  wrap: {
    width: "100%",
    maxWidth: "460px",
    position: "relative",
    zIndex: 1,
    marginTop: "12px",
  },
  topBar: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: "40px",
  },
  topDate: {
    fontSize: "12px",
    fontWeight: 500,
    color: "rgba(255,255,255,0.38)",
    margin: 0,
    letterSpacing: "0.02em",
  },
  dashBtn: {
    padding: "8px 18px",
    background: "rgba(255,255,255,0.07)",
    color: "rgba(255,255,255,0.65)",
    border: "1px solid rgba(255,255,255,0.14)",
    borderRadius: "99px",
    fontSize: "13px",
    fontWeight: 600,
    cursor: "pointer",
    fontFamily: "inherit",
    letterSpacing: "0.01em",
    transition: "all 0.2s",
  },
  hero: {
    textAlign: "center",
    marginBottom: "44px",
  },
  heroRing: {
    width: "76px",
    height: "76px",
    borderRadius: "50%",
    background: "rgba(108,99,255,0.18)",
    border: "1.5px solid rgba(108,99,255,0.35)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    margin: "0 auto 22px",
  },
  h1: {
    fontSize: "28px",
    fontWeight: 800,
    color: "#fff",
    margin: "0 0 10px",
    lineHeight: 1.25,
    letterSpacing: "-0.5px",
    fontFamily: "'Poppins',sans-serif",
  },
  heroSub: {
    fontSize: "16px",
    fontWeight: 400,
    color: "rgba(255,255,255,0.62)",
    margin: 0,
    lineHeight: 1.7,
  },
  grid: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: "14px",
    marginBottom: "22px",
  },
  card: {
    position: "relative",
    padding: "22px 18px",
    borderRadius: "22px",
    border: "none",
    cursor: "pointer",
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: "8px",
    overflow: "hidden",
    transition: "transform 0.2s ease, box-shadow 0.2s ease",
    fontFamily: "inherit",
    minHeight: "148px",
  },
  cardShine: {
    position: "absolute",
    top: "-28px",
    right: "-28px",
    width: "80px",
    height: "80px",
    borderRadius: "50%",
    background: "rgba(255,255,255,0.13)",
    pointerEvents: "none",
  },
  cardEmoji: { fontSize: "40px", lineHeight: 1, zIndex: 1 },
  cardLabel: {
    fontSize: "17px",
    fontWeight: 700,
    color: "#fff",
    letterSpacing: "-0.2px",
    zIndex: 1,
    fontFamily: "'Poppins',sans-serif",
  },
  cardArrow: {
    marginTop: "auto",
    alignSelf: "flex-end",
    width: "26px",
    height: "26px",
    borderRadius: "50%",
    background: "rgba(255,255,255,0.22)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    color: "#fff",
    fontSize: "13px",
    fontWeight: 700,
    zIndex: 1,
  },
  hint: {
    textAlign: "center",
    fontSize: "12px",
    fontWeight: 500,
    color: "rgba(255,255,255,0.22)",
    margin: 0,
    letterSpacing: "0.02em",
  },

  /* ── Note ── */
  notePage: {
    position: "relative",
    minHeight: "100vh",
    width: "100%",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "80px 28px 52px",
    overflow: "hidden",
  },
  noteBlob1: {
    position: "absolute", width: "380px", height: "380px", borderRadius: "50%",
    background: "rgba(255,255,255,0.1)", top: "-140px", right: "-110px", pointerEvents: "none",
  },
  noteBlob2: {
    position: "absolute", width: "260px", height: "260px", borderRadius: "50%",
    background: "rgba(0,0,0,0.1)", bottom: "-90px", left: "-70px", pointerEvents: "none",
  },
  backBtn: {
    position: "absolute",
    top: "32px",
    left: "28px",
    background: "rgba(0,0,0,0.14)",
    border: "1px solid rgba(255,255,255,0.18)",
    color: "rgba(255,255,255,0.75)",
    padding: "8px 18px",
    borderRadius: "99px",
    fontSize: "13px",
    fontWeight: 600,
    cursor: "pointer",
    fontFamily: "inherit",
    zIndex: 2,
    letterSpacing: "0.01em",
  },
  noteInner: {
    width: "100%",
    maxWidth: "420px",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    zIndex: 1,
    gap: "0px",
  },
  emojiRing: {
    width: "104px",
    height: "104px",
    borderRadius: "50%",
    background: "rgba(255,255,255,0.18)",
    border: "2px solid rgba(255,255,255,0.3)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: "18px",
    boxShadow: "0 10px 32px rgba(0,0,0,0.14)",
  },
  bigEmoji: { fontSize: "52px" },
  noteMoodBadge: {
    fontSize: "13px",
    fontWeight: 600,
    color: "rgba(255,255,255,0.65)",
    margin: "0 0 4px",
    textTransform: "uppercase",
    letterSpacing: "0.1em",
    fontFamily: "'Poppins',sans-serif",
  },
  noteMoodTitle: {
    fontSize: "32px",
    fontWeight: 700,
    color: "#fff",
    margin: "0 0 22px",
    letterSpacing: "-0.5px",
    fontFamily: "'Poppins',sans-serif",
    textShadow: "0 2px 12px rgba(0,0,0,0.2)",
  },

  /* ── Affirmation card ── */
  affirmCard: {
    width: "100%",
    background: "rgba(0,0,0,0.22)",
    border: "1px solid rgba(255,255,255,0.22)",
    borderRadius: "20px",
    padding: "22px 22px 18px",
    marginBottom: "24px",
    backdropFilter: "blur(6px)",
  },
  affirmTopRow: {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    marginBottom: "14px",
  },
  affirmIcon: {
    fontSize: "20px",
    lineHeight: 1,
  },
  affirmTag: {
    fontSize: "11px",
    fontWeight: 700,
    color: "rgba(255,255,255,0.5)",
    textTransform: "uppercase",
    letterSpacing: "0.09em",
    fontFamily: "'Poppins',sans-serif",
  },
  affirmQuote: {
    fontSize: "17px",
    fontWeight: 400,
    color: "#fff",
    lineHeight: 1.8,
    margin: "0 0 16px",
    fontFamily: "'Lato',sans-serif",
    fontStyle: "italic",
    textShadow: "0 1px 6px rgba(0,0,0,0.14)",
  },
  affirmDivider: {
    height: "1px",
    background: "rgba(255,255,255,0.15)",
    marginBottom: "14px",
  },
  affirmSub: {
    fontSize: "13px",
    fontWeight: 600,
    color: "rgba(255,255,255,0.7)",
    margin: 0,
    fontFamily: "'Poppins',sans-serif",
    letterSpacing: "0.01em",
  },

  noteGroup: {
    width: "100%",
    marginBottom: "22px",
  },
  noteGroupHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: "4px",
  },
  noteGroupTitle: {
    fontSize: "15px",
    fontWeight: 600,
    color: "#fff",
    margin: 0,
    fontFamily: "'Poppins',sans-serif",
  },
  notePrivacyBadge: {
    fontSize: "11px",
    fontWeight: 600,
    color: "rgba(255,255,255,0.55)",
    background: "rgba(255,255,255,0.1)",
    padding: "3px 9px",
    borderRadius: "99px",
    border: "1px solid rgba(255,255,255,0.16)",
    fontFamily: "'Poppins',sans-serif",
  },
  noteGroupSub: {
    fontSize: "13px",
    fontWeight: 400,
    color: "rgba(255,255,255,0.52)",
    margin: "0 0 12px",
    fontFamily: "'Lato',sans-serif",
  },
  textareaWrap: {
    position: "relative",
  },
  textarea: {
    width: "100%",
    minHeight: "100px",
    background: "rgba(0,0,0,0.18)",
    border: "1.5px solid rgba(255,255,255,0.18)",
    borderRadius: "14px",
    padding: "14px 16px",
    color: "#fff",
    fontSize: "15px",
    fontWeight: 400,
    lineHeight: 1.65,
    resize: "none",
    outline: "none",
    fontFamily: "'Lato',sans-serif",
    boxSizing: "border-box",
  },
  charCount: {
    position: "absolute",
    bottom: "10px",
    right: "14px",
    fontSize: "11px",
    fontWeight: 500,
    color: "rgba(255,255,255,0.28)",
  },
  saveBtn: {
    width: "100%",
    padding: "18px",
    background: "rgba(255,255,255,0.97)",
    color: "#2D3047",
    border: "none",
    borderRadius: "16px",
    fontSize: "16px",
    fontWeight: 700,
    cursor: "pointer",
    fontFamily: "'Poppins',sans-serif",
    letterSpacing: "0.02em",
    boxShadow: "0 10px 32px rgba(0,0,0,0.22)",
    marginBottom: "14px",
    transition: "transform 0.15s, box-shadow 0.15s",
  },
  skipBtn: {
    background: "none",
    border: "none",
    color: "rgba(255,255,255,0.5)",
    fontSize: "14px",
    fontWeight: 500,
    cursor: "pointer",
    fontFamily: "'Lato',sans-serif",
    padding: "8px",
    letterSpacing: "0.01em",
    textDecoration: "underline",
    textUnderlineOffset: "3px",
  },

  /* ── Upcoming alert ── */
  upcomingBanner: {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    background: "rgba(78,205,196,0.15)",
    border: "1.5px solid rgba(78,205,196,0.4)",
    borderRadius: "14px",
    padding: "14px 18px",
    marginBottom: "20px",
  },
  upcomingText: {
    fontSize: "15px",
    fontWeight: 600,
    color: "#4ECDC4",
    fontFamily: "'Poppins',sans-serif",
  },

  /* ── Dashboard ── */
  dashWrap: {
    width: "100%",
    maxWidth: "520px",
    position: "relative",
    zIndex: 1,
    marginTop: "8px",
  },
  dashHeader: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: "32px",
  },
  dashTitle: {
    fontSize: "28px",
    fontWeight: 700,
    color: "#fff",
    margin: "0 0 5px",
    letterSpacing: "-0.4px",
    fontFamily: "'Poppins',sans-serif",
  },
  dashSub: {
    fontSize: "15px",
    fontWeight: 500,
    color: "rgba(255,255,255,0.7)",
    margin: 0,
    lineHeight: 1.4,
  },
  trackBtn: {
    padding: "10px 20px",
    background: "linear-gradient(135deg,#5B6BD8,#7C6FCD)",
    color: "#fff",
    border: "none",
    borderRadius: "99px",
    fontSize: "13px",
    fontWeight: 600,
    cursor: "pointer",
    fontFamily: "'Poppins',sans-serif",
    boxShadow: "0 6px 18px rgba(91,107,216,0.38)",
    letterSpacing: "0.01em",
    flexShrink: 0,
  },
  logoutBtn: {
    padding: "10px 16px",
    background: "rgba(255,255,255,0.07)",
    color: "rgba(255,255,255,0.55)",
    border: "1px solid rgba(255,255,255,0.14)",
    borderRadius: "99px",
    fontSize: "13px",
    fontWeight: 500,
    cursor: "pointer",
    fontFamily: "'Poppins',sans-serif",
    letterSpacing: "0.01em",
    flexShrink: 0,
    transition: "all 0.2s",
  },
  section: {
    marginBottom: "24px",
  },
  sectionLabel: {
    fontSize: "11px",
    fontWeight: 700,
    color: "rgba(255,255,255,0.35)",
    letterSpacing: "0.1em",
    margin: "0 0 10px",
  },
  historyToggle: {
    margin: "12px 0 0",
    fontSize: "13px",
    fontWeight: 600,
    color: "#6C63FF",
    textAlign: "center",
    cursor: "pointer",
    fontFamily: "'Poppins',sans-serif",
  },
  apptCard: {
    borderRadius: "16px",
    padding: "4px 18px",
    border: "1.5px solid",
  },
  apptRow: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "12px 0",
    borderBottom: "1px solid rgba(255,255,255,0.06)",
  },
  apptKey: {
    fontSize: "13px",
    fontWeight: 700,
    color: "rgba(255,255,255,0.55)",
    letterSpacing: "0.04em",
    textTransform: "uppercase",
    fontFamily: "'Poppins',sans-serif",
  },
  apptVal: {
    fontSize: "15px",
    fontWeight: 600,
    color: "rgba(255,255,255,0.9)",
  },
  noAppt: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: "12px",
    padding: "18px 20px",
    background: "rgba(255,255,255,0.03)",
    border: "1.5px dashed rgba(255,255,255,0.1)",
    borderRadius: "14px",
  },
  noApptText: {
    fontSize: "15px",
    fontWeight: 400,
    color: "rgba(255,255,255,0.38)",
  },
  cancelApptBtn: {
    width: "100%", padding: "10px", background: "transparent",
    color: "#F87171", border: "1.5px solid rgba(248,113,113,0.4)",
    borderRadius: "10px", fontSize: "13px", fontWeight: 600,
    cursor: "pointer", fontFamily: "'Poppins',sans-serif",
    transition: "all 0.15s",
  },

  /* ── Schedule Appointment modal ── */
  modalOverlay: {
    position: "fixed", inset: 0, background: "rgba(0,0,0,0.65)",
    display: "flex", alignItems: "center", justifyContent: "center",
    zIndex: 999, padding: "20px",
  },
  modalCard: {
    width: "100%", maxWidth: "440px", maxHeight: "88vh", overflowY: "auto",
    background: "#181830", border: "1px solid rgba(255,255,255,0.1)",
    borderRadius: "20px", padding: "24px", boxShadow: "0 24px 60px rgba(0,0,0,0.5)",
  },
  modalHeader: {
    display: "flex", alignItems: "center", justifyContent: "space-between",
    marginBottom: "4px",
  },
  modalTitle: {
    fontSize: "18px", fontWeight: 800, color: "#fff", margin: 0,
    fontFamily: "'Poppins',sans-serif",
  },
  modalCloseBtn: {
    background: "rgba(255,255,255,0.08)", border: "none", color: "#fff",
    width: "28px", height: "28px", borderRadius: "50%", cursor: "pointer",
    fontSize: "13px", flexShrink: 0,
  },
  modalSub: {
    fontSize: "13px", color: "rgba(255,255,255,0.45)", margin: "0 0 18px",
  },
  calNavRow: {
    display: "flex", alignItems: "center", justifyContent: "space-between",
    marginBottom: "14px",
  },
  calNavBtn: {
    width: "30px", height: "30px", borderRadius: "50%", flexShrink: 0,
    background: "rgba(255,255,255,0.08)", border: "none", color: "#fff",
    fontSize: "16px", cursor: "pointer", display: "flex",
    alignItems: "center", justifyContent: "center",
  },
  calNavLabel: {
    fontSize: "14px", fontWeight: 700, color: "#fff",
    fontFamily: "'Poppins',sans-serif",
  },
  calWeekRow: {
    display: "grid", gridTemplateColumns: "repeat(7, 1fr)",
    marginBottom: "6px",
  },
  calWeekDay: {
    textAlign: "center", fontSize: "11px", fontWeight: 700,
    color: "rgba(255,255,255,0.35)", fontFamily: "'Poppins',sans-serif",
  },
  calGrid: {
    display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: "4px",
    marginBottom: "18px",
  },
  calDay: {
    aspectRatio: "1", display: "flex", alignItems: "center", justifyContent: "center",
    borderRadius: "10px", background: "rgba(255,255,255,0.04)", border: "none",
    color: "#fff", fontSize: "13px", fontWeight: 600, cursor: "pointer",
    fontFamily: "'Poppins',sans-serif",
  },
  calDayToday: {
    border: "1.5px solid rgba(108,99,255,0.6)",
  },
  calDayActive: {
    background: "linear-gradient(135deg,#6C63FF,#764ba2)", fontWeight: 800,
  },
  calDayDisabled: {
    color: "rgba(255,255,255,0.15)", cursor: "not-allowed", background: "transparent",
  },
  modalSectionLabel: {
    fontSize: "11px", fontWeight: 700, color: "rgba(255,255,255,0.4)",
    letterSpacing: "0.08em", margin: "0 0 10px",
  },
  slotGrid: {
    display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "8px",
  },
  slotBtn: {
    padding: "10px 4px", borderRadius: "10px", fontSize: "13px", fontWeight: 600,
    background: "rgba(255,255,255,0.05)", border: "1.5px solid rgba(255,255,255,0.12)",
    color: "#fff", cursor: "pointer", fontFamily: "'Poppins',sans-serif",
  },
  slotBtnActive: {
    background: "linear-gradient(135deg,#6C63FF,#764ba2)",
    border: "1.5px solid transparent",
  },
  slotBtnDisabled: {
    background: "rgba(255,255,255,0.02)", border: "1.5px solid rgba(255,255,255,0.05)",
    color: "rgba(255,255,255,0.2)", cursor: "not-allowed", textDecoration: "line-through",
  },
  modalConfirmBtn: {
    width: "100%", marginTop: "20px", padding: "14px", border: "none",
    borderRadius: "12px", background: "linear-gradient(135deg,#6C63FF,#764ba2)",
    color: "#fff", fontSize: "15px", fontWeight: 700, fontFamily: "'Poppins',sans-serif",
    boxShadow: "0 8px 20px rgba(108,99,255,0.35)",
  },
  btnRow: {
    display: "flex",
    gap: "12px",
    marginTop: "8px",
  },
  chatBtn: {
    flex: 1,
    padding: "15px",
    background: "linear-gradient(135deg,#5B6BD8,#7C6FCD)",
    color: "#fff",
    border: "none",
    borderRadius: "14px",
    fontSize: "15px",
    fontWeight: 600,
    cursor: "pointer",
    fontFamily: "'Poppins',sans-serif",
    boxShadow: "0 8px 20px rgba(91,107,216,0.32)",
    letterSpacing: "0.01em",
  },
  trackBtnSm: {
    flex: 1,
    padding: "15px",
    background: "rgba(255,255,255,0.06)",
    color: "rgba(255,255,255,0.72)",
    border: "1.5px solid rgba(255,255,255,0.16)",
    borderRadius: "14px",
    fontSize: "15px",
    fontWeight: 600,
    cursor: "pointer",
    fontFamily: "'Poppins',sans-serif",
    letterSpacing: "0.01em",
  },

  /* ── Profile button (dashboard header) ── */
  profileBtn: {
    padding: "10px 16px",
    background: "rgba(255,255,255,0.09)",
    color: "rgba(255,255,255,0.75)",
    border: "1px solid rgba(255,255,255,0.16)",
    borderRadius: "99px",
    fontSize: "13px",
    fontWeight: 600,
    cursor: "pointer",
    fontFamily: "'Poppins',sans-serif",
    flexShrink: 0,
  },
  backToDashBtn: {
    padding: "10px 18px",
    background: "rgba(255,255,255,0.07)",
    color: "rgba(255,255,255,0.65)",
    border: "1px solid rgba(255,255,255,0.14)",
    borderRadius: "99px",
    fontSize: "13px",
    fontWeight: 600,
    cursor: "pointer",
    fontFamily: "'Poppins',sans-serif",
    flexShrink: 0,
  },

  /* ── Profile card ── */
  profileCard: {
    display: "flex",
    alignItems: "center",
    gap: "18px",
    padding: "20px",
    background: "rgba(255,255,255,0.05)",
    borderRadius: "16px",
    border: "1px solid rgba(255,255,255,0.1)",
  },
  profileAvatar: {
    width: "64px",
    height: "64px",
    borderRadius: "50%",
    background: "linear-gradient(135deg,#5B6BD8,#7C6FCD)",
    color: "#fff",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontSize: "28px",
    fontWeight: 700,
    fontFamily: "'Poppins',sans-serif",
    flexShrink: 0,
    boxShadow: "0 6px 18px rgba(91,107,216,0.35)",
  },
  profileInfo: { display: "flex", flexDirection: "column", gap: "4px" },
  profileName: {
    fontSize: "18px",
    fontWeight: 700,
    color: "#fff",
    margin: 0,
    fontFamily: "'Poppins',sans-serif",
    letterSpacing: "-0.2px",
  },
  profileEmail: {
    fontSize: "14px",
    color: "rgba(255,255,255,0.48)",
    margin: 0,
    fontFamily: "'Lato',sans-serif",
  },
  profileRole: {
    display: "inline-block",
    marginTop: "4px",
    fontSize: "11px",
    fontWeight: 600,
    color: "#b4bcf5",
    background: "rgba(91,107,216,0.25)",
    padding: "3px 10px",
    borderRadius: "99px",
    border: "1px solid rgba(91,107,216,0.4)",
    fontFamily: "'Poppins',sans-serif",
    letterSpacing: "0.04em",
  },

  /* ── Change password form ── */
  pwForm: {
    display: "flex",
    flexDirection: "column",
    gap: "14px",
  },
  pwGroup: { display: "flex", flexDirection: "column", gap: "6px" },
  pwLabel: {
    fontSize: "11px",
    fontWeight: 700,
    color: "rgba(255,255,255,0.42)",
    textTransform: "uppercase",
    letterSpacing: "0.06em",
    fontFamily: "'Poppins',sans-serif",
  },
  pwInput: {
    padding: "13px 16px",
    background: "rgba(255,255,255,0.06)",
    border: "1.5px solid rgba(255,255,255,0.14)",
    borderRadius: "12px",
    color: "#fff",
    fontSize: "15px",
    fontFamily: "'Lato',sans-serif",
    outline: "none",
  },
  pwSaveBtn: {
    padding: "16px",
    background: "linear-gradient(135deg,#5B6BD8,#7C6FCD)",
    color: "#fff",
    border: "none",
    borderRadius: "12px",
    fontSize: "15px",
    fontWeight: 600,
    cursor: "pointer",
    fontFamily: "'Poppins',sans-serif",
    boxShadow: "0 8px 22px rgba(91,107,216,0.35)",
    letterSpacing: "0.02em",
    marginTop: "4px",
  },
  profileLogoutBtn: {
    width: "100%",
    padding: "14px",
    background: "rgba(248,113,113,0.1)",
    color: "rgba(248,113,113,0.85)",
    border: "1px solid rgba(248,113,113,0.25)",
    borderRadius: "12px",
    fontSize: "14px",
    fontWeight: 600,
    cursor: "pointer",
    fontFamily: "'Poppins',sans-serif",
    marginTop: "8px",
    textAlign: "center",
  },

  /* ── Ad banner ── */
  adCard: {
    marginTop: "24px",
    borderRadius: "18px",
    overflow: "hidden",
    border: "1px solid rgba(255,255,255,0.1)",
    background: "rgba(255,255,255,0.04)",
    display: "flex",
    flexDirection: "column",
  },
  adImg: {
    width: "100%",
    height: "160px",
    objectFit: "cover",
    display: "block",
  },
  adContent: {
    padding: "16px 18px 18px",
    display: "flex",
    flexDirection: "column",
    gap: "6px",
  },
  adTag: {
    fontSize: "10px",
    fontWeight: 700,
    color: "#F9A72B",
    textTransform: "uppercase",
    letterSpacing: "0.08em",
    fontFamily: "'Poppins',sans-serif",
  },
  adTitle: {
    fontSize: "16px",
    fontWeight: 700,
    color: "#fff",
    margin: 0,
    fontFamily: "'Poppins',sans-serif",
    letterSpacing: "-0.2px",
  },
  adDesc: {
    fontSize: "13px",
    color: "rgba(255,255,255,0.55)",
    margin: 0,
    lineHeight: 1.6,
    fontFamily: "'Lato',sans-serif",
  },
  adCta: {
    fontSize: "12px",
    fontWeight: 700,
    color: "#38C9B8",
    fontFamily: "'Poppins',sans-serif",
    marginTop: "4px",
    letterSpacing: "0.01em",
  },
};
