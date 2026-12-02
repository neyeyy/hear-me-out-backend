import { useEffect, useState, useRef, useCallback, useLayoutEffect } from "react";
import { useNavigate } from "react-router-dom";
import { io } from "socket.io-client";
import API from "../services/api";
import logo from "../logo.png";

const socket = io(process.env.REACT_APP_SOCKET_URL || "https://hear-me-out-backend.onrender.com", {
  transports: ["websocket", "polling"],
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,
});

/* ─── constants ──────────────────────────────────────────── */
const SEV_COLOR = { HIGH: "#F87171", MEDIUM: "#F9A72B", LOW: "#38C9B8", MISSED: "#9CA3AF" };
const SEV_BG    = { HIGH: "#FFF0EE", MEDIUM: "#FFF8EC", LOW: "#E6FAF7", MISSED: "#F1F2F6" };
const SEV_ORDER = { HIGH: 1, MEDIUM: 2, LOW: 3 };
// "Pending" reads as "Upcoming" everywhere it's shown — matches the mobile app's wording.
const STATUS_LABEL = { PENDING: "Upcoming" };
const statusLabel = (status) => STATUS_LABEL[status] || status;

const MOOD_META = {
  HAPPY:    { emoji: "😊", color: "#4ECDC4" },
  SAD:      { emoji: "😢", color: "#7C6FCD" },
  STRESSED: { emoji: "😫", color: "#F9A72B" },
  ANXIOUS:  { emoji: "😰", color: "#F87171" },
};

// Rough best->worst wellbeing ordering, used only to position mood entries on
// the trend chart's y-axis — not a clinical scale.
const MOOD_WELLBEING = { HAPPY: 4, STRESSED: 3, ANXIOUS: 2, SAD: 1 };

/* ─── case management ───────────────────────────────────────── */
const CONCERN_OPTIONS = ["Academic", "Family", "Financial", "Personal", "Other"];
const CASE_STATUS = {
  ACTIVE:           { label: "Active",            color: "#5B6BD8" },
  UNDER_MONITORING: { label: "Under Monitoring",   color: "#F9A72B" },
  REFERRED:         { label: "Referred",           color: "#7C6FCD" },
  RESOLVED:         { label: "Resolved",           color: "#38C9B8" },
};

// Clinical severity bands reported by the PHQ-9/GAD-7 themselves — distinct
// from the app's own LOW/MEDIUM/HIGH scheduling risk tier.
const CLINICAL_LABEL = {
  minimal: "Minimal", mild: "Mild", moderate: "Moderate",
  moderately_severe: "Moderately Severe", severe: "Severe",
};
const CLINICAL_COLOR = {
  minimal: "#38C9B8", mild: "#4ECDC4", moderate: "#F9A72B",
  moderately_severe: "#F97B6B", severe: "#F87171",
};

/* ─── Student profile trend chart ───────────────────────────
   A small dependency-free line chart: a solid data line, a dashed
   "Average" reference line with a direct end label (same pattern as
   the two-line "Users / Average" reference the dashboard mimics),
   and a hover crosshair + caption for the exact value per entry. */
function TrendChart({ points, color, pointLabels = false, yLabel, showAverage = true, fullWidth = false }) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const containerRef = useRef(null);
  const [measuredWidth, setMeasuredWidth] = useState(null);

  // Measure the container instead of CSS-scaling the SVG (preserveAspectRatio
  // "none" stretches x and y by different factors, which visibly distorts
  // the point labels). With the real pixel width fed into the same layout
  // math used below, the chart renders at a true 1:1 scale — no distortion.
  useLayoutEffect(() => {
    if (!fullWidth || !containerRef.current) return;
    const el = containerRef.current;
    const update = () => setMeasuredWidth(el.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fullWidth]);

  points = (points || []).filter(p => Number.isFinite(p.y));
  if (points.length < 1) return null;

  const singlePoint = points.length === 1;
  // Word labels ("High Risk", "STRESSED") are much wider than a single
  // emoji character, so they need more room per point and a wider side
  // margin or the label clips off the edge of the SVG. A real emoji is at
  // most 2 UTF-16 units, so anything longer than that is a word label.
  const wordLabels = pointLabels && points.some(p => (p.emoji || "").length > 2);
  const height = pointLabels ? (wordLabels ? 170 : 150) : 130;
  const padX = wordLabels ? 64 : 16, padT = pointLabels ? 28 : 18, padB = 18;
  const naturalWidth = Math.max(wordLabels ? 420 : 280, points.length * (wordLabels ? 150 : 56));
  const width = fullWidth && measuredWidth ? Math.max(naturalWidth, measuredWidth) : naturalWidth;
  const innerW = width - padX * 2;
  const innerH = height - padT - padB;

  const ys    = points.map(p => p.y);
  // A lone point has no range to plot against — give it artificial headroom
  // so it sits centered instead of pinned to an edge.
  const yMin  = singlePoint ? ys[0] - 1 : Math.min(...ys);
  const yMax  = singlePoint ? ys[0] + 1 : Math.max(...ys);
  const span  = (yMax - yMin) || 1;
  const avg   = ys.reduce((a, b) => a + b, 0) / ys.length;
  const showAvgLine = showAverage && !singlePoint;

  const xFor = (i) => padX + (points.length === 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const yFor = (v) => padT + innerH - ((v - yMin) / span) * innerH;
  const linePath = points.map((p, i) => `${i === 0 ? "M" : "L"} ${xFor(i).toFixed(1)} ${yFor(p.y).toFixed(1)}`).join(" ");
  const avgY = yFor(avg);

  const handleMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * width;
    let nearest = 0, best = Infinity;
    points.forEach((p, i) => { const d = Math.abs(xFor(i) - relX); if (d < best) { best = d; nearest = i; } });
    setHoverIdx(nearest);
  };

  return (
    <div style={{ marginBottom: "10px" }} ref={fullWidth ? containerRef : undefined}>
      <div style={fullWidth ? undefined : { overflowX: "auto" }}>
        <svg
          width={width} height={height} viewBox={`0 0 ${width} ${height}`}
          onMouseMove={handleMove}
          onMouseLeave={() => setHoverIdx(null)}
          style={{ display: "block", cursor: "crosshair" }}
        >
          {[0, 0.5, 1].map(t => (
            <line key={t} x1={padX} x2={width - padX} y1={padT + innerH * t} y2={padT + innerH * t} stroke="#F0F2F8" strokeWidth="1" />
          ))}

          {/* Average reference line, direct-labeled at its end (no legend needed for one series) */}
          {showAvgLine && (
            <>
              <line x1={padX} x2={width - padX} y1={avgY} y2={avgY} stroke="#C7CBDC" strokeWidth="1.5" strokeDasharray="4 4" />
              <text x={width - padX} y={avgY - 6} textAnchor="end" fontSize="10" fontWeight="700" fill="#A8AECB" fontFamily="'Poppins',sans-serif">Average</text>
            </>
          )}

          {!pointLabels && !singlePoint && (
            <>
              <text x={padX} y={padT + 2} fontSize="9" fill="#A8AECB" fontFamily="'Poppins',sans-serif">{yLabel ? yLabel(yMax) : Math.round(yMax)}</text>
              <text x={padX} y={padT + innerH} fontSize="9" fill="#A8AECB" fontFamily="'Poppins',sans-serif">{yLabel ? yLabel(yMin) : Math.round(yMin)}</text>
            </>
          )}

          <path d={linePath} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />

          {hoverIdx !== null && (
            <line x1={xFor(hoverIdx)} x2={xFor(hoverIdx)} y1={padT} y2={padT + innerH} stroke={color} strokeWidth="1" strokeDasharray="2 3" opacity="0.4" />
          )}

          {points.map((p, i) => {
            const markerColor = p.color || color;
            return (
              <g key={i}>
                {pointLabels && (
                  <text
                    x={xFor(i)} y={yFor(p.y) - 10} textAnchor="middle"
                    fontSize={p.color ? "11" : "13"}
                    fontWeight={p.color ? "700" : "400"}
                    fill={p.color ? markerColor : undefined}
                    fontFamily={p.color ? "'Poppins',sans-serif" : undefined}
                  >{p.emoji}</text>
                )}
                <circle cx={xFor(i)} cy={yFor(p.y)} r={hoverIdx === i ? 7 : 5} fill="#fff" stroke={markerColor} strokeWidth="2.5" />
              </g>
            );
          })}
        </svg>
      </div>
      <div style={{ fontSize: "11px", color: "#7B7F9E", textAlign: "center", fontFamily: "'Poppins',sans-serif", minHeight: "15px" }}>
        {hoverIdx !== null && (
          <>
            <strong style={{ color: "#2D3047" }}>{points[hoverIdx].label}</strong>
            {points[hoverIdx].x instanceof Date && (
              <>{" · "}{points[hoverIdx].x.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// Vertical bar chart — bars rounded only at the top (flat at the baseline),
// one fixed categorical color per bar, value labeled directly above each
// bar so no legend is needed. Fills its container width exactly (measured,
// not CSS-scaled) so it never leaves a blank gap or distorts labels.
function BarChart({ points }) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const containerRef = useRef(null);
  const [measuredWidth, setMeasuredWidth] = useState(null);

  useLayoutEffect(() => {
    if (!containerRef.current) return;
    const el = containerRef.current;
    const update = () => setMeasuredWidth(el.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const data = points || [];
  if (data.length < 1) return null;

  const height = 220;
  const padT = 34, padB = 36, padX = 8;
  const width = Math.max(data.length * 70, measuredWidth || 0);
  const innerW = width - padX * 2;
  const innerH = height - padT - padB;
  const barSlot = innerW / data.length;
  const barW = Math.min(64, barSlot - 20);
  const radius = Math.min(6, barW / 2);

  const maxVal = Math.max(1, ...data.map(d => d.value));
  const yFor = (v) => padT + innerH - (v / maxVal) * innerH;

  const roundedTopBar = (x, w, v) => {
    const yTop = yFor(v), yBase = padT + innerH;
    const r = Math.min(radius, yBase - yTop);
    if (r <= 0) return `M ${x} ${yBase} L ${x + w} ${yBase} Z`;
    return `M ${x} ${yBase} L ${x} ${yTop + r} Q ${x} ${yTop} ${x + r} ${yTop} L ${x + w - r} ${yTop} Q ${x + w} ${yTop} ${x + w} ${yTop + r} L ${x + w} ${yBase} Z`;
  };

  return (
    <div style={{ marginBottom: "10px" }} ref={containerRef}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{ display: "block" }}>
        {[0, 0.5, 1].map(t => (
          <line key={t} x1={padX} x2={width - padX} y1={padT + innerH * t} y2={padT + innerH * t} stroke="#F0F2F8" strokeWidth="1" />
        ))}
        {data.map((d, i) => {
          const slotX = padX + i * barSlot;
          const x = slotX + (barSlot - barW) / 2;
          const isHover = hoverIdx === i;
          return (
            <g
              key={d.label}
              onMouseEnter={() => setHoverIdx(i)}
              onMouseLeave={() => setHoverIdx(null)}
              style={{ cursor: "pointer" }}
            >
              <text x={x + barW / 2} y={yFor(d.value) - 10} textAnchor="middle" fontSize="13" fontWeight="800" fill={d.color} fontFamily="'Poppins',sans-serif">
                {d.value}
              </text>
              <path d={roundedTopBar(x, barW, d.value)} fill={d.color} opacity={isHover ? 1 : 0.88} />
              <text x={slotX + barSlot / 2} y={padT + innerH + 18} textAnchor="middle" fontSize="11.5" fontWeight="700" fill="#2D3047" fontFamily="'Poppins',sans-serif">
                {d.label}
              </text>
              {d.sub && (
                <text x={slotX + barSlot / 2} y={padT + innerH + 32} textAnchor="middle" fontSize="10" fill="#A8AECB" fontFamily="'Lato',sans-serif">
                  {d.sub}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

const NAV = [
  { key: "overview",  icon: "📊", label: "Overview"  },
  { key: "students",  icon: "👥", label: "Students"  },
  { key: "analytics", icon: "📈", label: "Analytics" },
  { key: "schedule",  icon: "📅", label: "Schedule"  },
  { key: "chat",      icon: "💬", label: "Chat"      },
];

const SCHED_SLOTS = [
  { label: "9:00 AM",  value: "09:00" },
  { label: "9:30 AM",  value: "09:30" },
  { label: "10:00 AM", value: "10:00" },
  { label: "10:30 AM", value: "10:30" },
  { label: "11:00 AM", value: "11:00" },
  { label: "11:30 AM", value: "11:30" },
  { break: true },
  { label: "1:00 PM",  value: "13:00" },
  { label: "1:30 PM",  value: "13:30" },
  { label: "2:00 PM",  value: "14:00" },
  { label: "2:30 PM",  value: "14:30" },
  { label: "3:00 PM",  value: "15:00" },
  { label: "3:30 PM",  value: "15:30" },
];

// Mon–Sat (6 days) — Saturday has a counselor in, Sunday is closed.
function getWeekDates(offset) {
  const today = new Date();
  const dow = today.getDay();
  const diffToMon = dow === 0 ? -6 : 1 - dow;
  const monday = new Date(today);
  monday.setDate(today.getDate() + diffToMon + offset * 7);
  monday.setHours(0, 0, 0, 0);
  return Array.from({ length: 6 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return d;
  });
}

/* ─── component ─────────────────────────────────────────── */
export default function CounselorDashboard() {
  const [tab,            setTab]          = useState("overview");
  const [students,       setStudents]     = useState([]);
  const [appointments,   setAppointments] = useState({});
  const [apptList,       setApptList]     = useState([]);
  const [analytics,      setAnalytics]    = useState(null);
  // Same filter as the Overview tab (All time / Day / Month / Year) — this
  // section just reports totals for the selected period, no comparing.
  const [anFilterMode,   setAnFilterMode]   = useState("all");
  const [anFilterDay,    setAnFilterDay]    = useState(() => new Date().toISOString().slice(0, 10));
  const [anFilterMonth,  setAnFilterMonth]  = useState(() => new Date().toISOString().slice(0, 7));
  const [anFilterYear,   setAnFilterYear]   = useState(() => String(new Date().getFullYear()));
  const [anFilterFrom,   setAnFilterFrom]   = useState("");
  const [anFilterTo,     setAnFilterTo]     = useState("");
  const [comparison,        setComparison]        = useState(null);
  const [comparisonLoading, setComparisonLoading] = useState(false);
  const [search,         setSearch]       = useState("");
  const [sevFilter,      setSevFilter]    = useState("HIGH");
  const [loading,        setLoading]      = useState(true);
  const [confirmCompleteId, setConfirmCompleteId] = useState(null);
  // student profile panel
  const [profileStudent, setProfileStudent] = useState(null);
  const [profileData,    setProfileData]    = useState(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [noteText,       setNoteText]       = useState("");
  const [noteConcerns,     setNoteConcerns]     = useState([]);
  const [noteInterventions, setNoteInterventions] = useState("");
  const [noteNextAction,   setNoteNextAction]   = useState("");
  const [noteFollowUpDate, setNoteFollowUpDate] = useState("");
  const [noteCaseStatus,   setNoteCaseStatus]   = useState("ACTIVE");
  const [noteSubmitting, setNoteSubmitting] = useState(false);
  const [showApptHistory,   setShowApptHistory]   = useState(false);
  const [showAssessHistory, setShowAssessHistory] = useState(false);
  const [showMoodHistory,   setShowMoodHistory]   = useState(false);
  const [showNotesHistory,  setShowNotesHistory]  = useState(false);
  const [showProgressTimeline, setShowProgressTimeline] = useState(false);
  const [requestingFollowup, setRequestingFollowup] = useState(false);
  const [resolvingCase,      setResolvingCase]      = useState(false);
  const [showResolveConfirm, setShowResolveConfirm] = useState(false);
  const [resolveReason,      setResolveReason]      = useState("");
  // schedule tab
  const [weekOffset,     setWeekOffset]   = useState(0);
  const [ovWeekOffset,   setOvWeekOffset] = useState(0);
  // overview stats filter — "all" | "day" | "month" | "year"
  const [ovFilterMode,   setOvFilterMode]  = useState("all");
  const [ovFilterDay,    setOvFilterDay]   = useState(() => new Date().toISOString().slice(0, 10));
  const [ovFilterMonth,  setOvFilterMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [ovFilterYear,   setOvFilterYear]  = useState(() => String(new Date().getFullYear()));
  const [rescheduleAppt, setRescheduleAppt] = useState(null);
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [rescheduleTime, setRescheduleTime] = useState("09:00");
  const [rescheduling,   setRescheduling]   = useState(false);
  const [rescheduleErr,  setRescheduleErr]  = useState("");
  // appointment-request confirm/decline (Overview tab)
  const [decliningApptId, setDecliningApptId] = useState(null);
  const [declineReason,   setDeclineReason]   = useState("");
  // chat tab
  const [conversations,  setConversations]  = useState([]);
  const [chatRoom,       setChatRoom]       = useState(null);
  const [chatStudent,    setChatStudent]    = useState(null);
  const [chatMessages,   setChatMessages]   = useState([]);
  const [chatInput,      setChatInput]      = useState("");
  const [chatTyping,     setChatTyping]     = useState(false);
  const [chatSearch,     setChatSearch]     = useState("");
  // notifications
  const [notifOpen,      setNotifOpen]      = useState(false);
  const [notifFilter,    setNotifFilter]    = useState("all");
  // The panel itself is computed LIVE from current appointment/conversation
  // state (see below) so a reload never makes a still-relevant notification
  // disappear — this just remembers which specific ones were dismissed, so
  // dismissing one sticks instead of it reappearing the moment the list
  // recomputes.
  const [dismissedNotifIds, setDismissedNotifIds] = useState(
    () => new Set(JSON.parse(localStorage.getItem("dismissedNotifIds") || "[]"))
  );
  const [toast,          setToast]          = useState(null);
  const toastTimerRef    = useRef(null);
  const notifSeenRef     = useRef(new Set(JSON.parse(localStorage.getItem("notifSeen") || "[]")));
  // Persisted (not just in-memory) so a page reload doesn't forget which
  // unread bumps were already surfaced as a notification and re-pop them.
  const chatNotifSeenRef = useRef(JSON.parse(localStorage.getItem("chatNotifSeen") || "{}"));
  const chatEndRef       = useRef(null);
  const chatRoomRef      = useRef(null);
  const schedInitRef     = useRef(false);
  const ovInitRef        = useRef(false);
  const ovFilterMountRef = useRef(false);
  const chatTypingTimer  = useRef(null);
  const navigate = useNavigate();

  const counselorName = localStorage.getItem("name") || "Counselor";

  // Visiting /admin directly (bookmark, typed URL) without a valid counselor
  // session used to crash the page instead of sending the visitor to log in.
  useEffect(() => {
    const token = localStorage.getItem("token");
    const role = localStorage.getItem("role");
    if (!token || role !== "counselor") {
      navigate("/", { replace: true });
    }
  }, [navigate]);

  // Real online/offline presence — registers this counselor as online, and
  // tracks everyone else's (students') live status for the chat header.
  const [onlineUsers, setOnlineUsers] = useState([]); // [{ userId, role }]
  useEffect(() => {
    const counselorId = localStorage.getItem("userId");
    if (counselorId) socket.emit("identify", { userId: counselorId, role: "counselor" });
    socket.emit("getOnlineUsers");

    const onOnlineList = (list) => setOnlineUsers(Array.isArray(list) ? list : []);
    socket.on("onlineUsersList", onOnlineList);
    socket.on("connect", () => {
      if (counselorId) socket.emit("identify", { userId: counselorId, role: "counselor" });
      socket.emit("getOnlineUsers");
    });
    return () => socket.off("onlineUsersList", onOnlineList);
  }, []); // eslint-disable-line

  const isStudentOnline = (studentId) =>
    onlineUsers.some((u) => String(u.userId) === String(studentId) && u.role === "student");

  useEffect(() => {
    Promise.all([fetchStudents(), fetchAppointments(), fetchAnalytics()])
      .finally(() => setLoading(false));
    const iv = setInterval(() => { fetchStudents(); fetchAppointments(); }, 15000);
    return () => clearInterval(iv);
  }, []); // eslint-disable-line

  // Push-driven refresh — appointment created/cancelled/rescheduled/missed
  // anywhere updates this dashboard immediately instead of waiting on the poll.
  useEffect(() => {
    const onAppointmentsChanged = () => fetchAppointments();
    socket.on("appointmentsChanged", onAppointmentsChanged);
    return () => socket.off("appointmentsChanged", onAppointmentsChanged);
  }, []); // eslint-disable-line

  const fetchStudents = async () => {
    try {
      const res = await API.get("/users/students");
      setStudents(res.data.students || []);
    } catch (e) { console.log(e); }
  };

  const fetchAppointments = async () => {
    try {
      const res = await API.get("/appointments");
      const list = res.data.appointments || [];
      setApptList(list);
      // Keep each student's MOST RECENT appointment — the list here is sorted by
      // severity/date for display, not recency, so naively taking "last in array"
      // per student can surface a stale record (e.g. an old CANCELLED one) instead
      // of their actual current one (e.g. a newer MISSED appointment).
      const map = {};
      list.forEach(app => {
        if (!app.studentId) return; // orphaned reference (student account no longer exists)
        const sid = typeof app.studentId === "object" ? app.studentId._id : app.studentId;
        const existing = map[sid];
        if (!existing || new Date(app.createdAt) > new Date(existing.createdAt)) {
          map[sid] = app;
        }
      });
      setAppointments(map);
    } catch (e) { console.log(e); }
  };

  const fetchAnalytics = async (range) => {
    try {
      const qs = range
        ? `?from=${encodeURIComponent(range.start.toISOString())}&to=${encodeURIComponent(range.end.toISOString())}`
        : "";
      const res = await API.get(`/analytics/dashboard${qs}`);
      setAnalytics(res.data);
    } catch (e) { console.log(e); }
  };

  const fetchComparison = async (period, customRange) => {
    setComparisonLoading(true);
    try {
      const qs = period === "custom" && customRange
        ? `period=custom&from=${customRange.from}&to=${customRange.to}`
        : `period=${period}`;
      const res = await API.get(`/analytics/comparison?${qs}`);
      setComparison(res.data);
    } catch (e) { console.log(e); }
    finally { setComparisonLoading(false); }
  };

  // Recompute the Overview's mood breakdown whenever the day/month/year
  // filter changes — the initial "all time" load is already covered by the
  // Promise.all on mount, so skip firing this a second time right away.
  useEffect(() => {
    if (!ovFilterMountRef.current) { ovFilterMountRef.current = true; return; }
    fetchAnalytics(ovFilterRange);
  }, [ovFilterMode, ovFilterDay, ovFilterMonth, ovFilterYear]); // eslint-disable-line

  // Refetch the Analytics totals every time the counselor switches onto
  // that tab (counselor notes/assessments added elsewhere, e.g. from a
  // student's profile, would otherwise leave this showing stale totals
  // from before those were created), and whenever the All time/Day/Month/
  // Year filter changes while already on it — same filter, same behavior,
  // as the Overview tab.
  useEffect(() => {
    if (tab !== "analytics") return;
    if (anFilterMode === "all") {
      fetchComparison("all");
    } else if (anFilterMode === "day" && anFilterDay) {
      fetchComparison("custom", { from: anFilterDay, to: anFilterDay });
    } else if (anFilterMode === "month" && anFilterMonth) {
      const [y, m] = anFilterMonth.split("-").map(Number);
      const lastDay = new Date(y, m, 0).getDate();
      fetchComparison("custom", { from: `${anFilterMonth}-01`, to: `${anFilterMonth}-${String(lastDay).padStart(2, "0")}` });
    } else if (anFilterMode === "year" && anFilterYear) {
      fetchComparison("custom", { from: `${anFilterYear}-01-01`, to: `${anFilterYear}-12-31` });
    } else if (anFilterMode === "custom" && anFilterFrom && anFilterTo) {
      fetchComparison("custom", { from: anFilterFrom, to: anFilterTo });
    }
  }, [tab, anFilterMode, anFilterDay, anFilterMonth, anFilterYear, anFilterFrom, anFilterTo]); // eslint-disable-line

  // Pop a toast in the corner for ~5s, restarting the timer if another arrives
  const showToast = useCallback((text) => {
    clearTimeout(toastTimerRef.current);
    setToast(text);
    toastTimerRef.current = setTimeout(() => setToast(null), 5000);
  }, []);

  const dismissNotif = (id) => setDismissedNotifIds(prev => {
    const next = new Set(prev);
    next.add(id);
    localStorage.setItem("dismissedNotifIds", JSON.stringify([...next]));
    return next;
  });

  // Check for new/changed appointments and push to the TOP of the feed
  const checkNotifications = useCallback(() => {
    const now = new Date();
    const incoming = [];

    apptList.forEach(a => {
      if (!a.scheduleDate || !a.studentId) return; // skip orphaned refs (deleted student)
      // Key = id + status so a status change (e.g. PENDING→ONGOING) re-notifies
      const key = `${a._id}_${a.status}`;
      if (notifSeenRef.current.has(key)) return;
      notifSeenRef.current.add(key);
      localStorage.setItem("notifSeen", JSON.stringify([...notifSeenRef.current]));

      const apptTime = new Date(a.scheduleDate);
      const diffMin  = Math.round((apptTime - now) / 60000);
      const name     = typeof a.studentId === "object" ? (a.studentId.name || "Student") : "Student";
      const roomId   = typeof a.studentId === "object" ? a.studentId._id : a.studentId;

      if (a.status === "MISSED") {
        incoming.push({ id: key, kind: "missed", appt: a, name, roomId, addedAt: new Date() });
        return;
      }

      if (a.status === "CANCELLED") {
        incoming.push({ id: key, kind: "cancelled", appt: a, name, roomId, reason: a.cancelReason, addedAt: new Date() });
        return;
      }

      let type = "scheduled";
      if (a.status === "ONGOING") type = "ongoing";
      else if (a.status === "DONE") type = "done";
      else if (diffMin >= 0 && diffMin <= 15) type = "now";
      else if (diffMin > 15 && diffMin <= 60) type = "soon";

      incoming.push({ id: key, appt: a, name, addedAt: new Date(), type });
    });

    if (incoming.length > 0) {
      // The panel itself reads live appointment state (see liveAllNotifs
      // etc. below), so this only needs to drive the pop-up toast.
      if (incoming.length === 1) {
        showToast(incoming[0]);
      } else {
        showToast({ kind: "summary", count: incoming.length });
      }
    }
  }, [apptList, showToast]);

  useEffect(() => {
    checkNotifications();
    const iv = setInterval(checkNotifications, 60000);
    return () => clearInterval(iv);
  }, [checkNotifications]);

  const loadConversations = useCallback(async () => {
    try {
      const res = await API.get("/messages/conversations");
      setConversations(Array.isArray(res.data) ? res.data : []);
    } catch (e) { console.log(e); }
  }, []);

  // Push-driven refresh — a student message anywhere refreshes the
  // conversation list immediately (a room-scoped socket event alone won't
  // reach us here unless that chat is already open).
  useEffect(() => {
    const onNewMessageAlert = () => loadConversations();
    socket.on("newMessageAlert", onNewMessageAlert);
    return () => socket.off("newMessageAlert", onNewMessageAlert);
  }, [loadConversations]);

  // Auto-jump to the week of the nearest appointment (past OR future)
  const jumpToNearestAppt = (setOffset) => {
    const withDates = apptList.filter(a => a.scheduleDate);
    if (!withDates.length) return;
    const now = new Date();
    // Find the appointment whose date is closest to today
    const closest = withDates.reduce((best, a) => {
      const diff    = Math.abs(new Date(a.scheduleDate) - now);
      const bestDiff = Math.abs(new Date(best.scheduleDate) - now);
      return diff < bestDiff ? a : best;
    });
    const nearDate = new Date(closest.scheduleDate);
    const dow = now.getDay();
    const diffToMon = dow === 0 ? -6 : 1 - dow;
    const thisMon = new Date(now);
    thisMon.setDate(now.getDate() + diffToMon);
    thisMon.setHours(0, 0, 0, 0);
    const diffDays = Math.floor((nearDate - thisMon) / 86400000);
    setOffset(Math.floor(diffDays / 7));
  };

  useEffect(() => {
    if (tab !== "schedule" || apptList.length === 0 || schedInitRef.current) return;
    schedInitRef.current = true;
    jumpToNearestAppt(setWeekOffset);
  }, [tab, apptList]); // eslint-disable-line

  useEffect(() => {
    if (tab !== "overview" || apptList.length === 0 || ovInitRef.current) return;
    ovInitRef.current = true;
    jumpToNearestAppt(setOvWeekOffset);
  }, [tab, apptList]); // eslint-disable-line

  // Load conversations globally for unread badge + chat notifications
  useEffect(() => {
    loadConversations();
    const iv = setInterval(loadConversations, tab === "chat" ? 15000 : 30000);
    return () => clearInterval(iv);
  }, [tab, loadConversations]);

  // Detect new unread chat messages and push to notifications panel.
  // Skips system-authored notices (missed/vacancy messages) — those already
  // get their own correctly-labeled "missed"/"cancelled" notification cards,
  // so surfacing them again here as if the student just messaged is wrong.
  const checkChatNotifications = useCallback(() => {
    let changed = false;
    conversations.forEach(conv => {
      const prevSeen = chatNotifSeenRef.current[conv.roomId] || 0;
      const isNewFromStudent = conv.unread > prevSeen && conv.lastSenderId && conv.lastSenderId !== "system";
      if (isNewFromStudent) {
        const key = `chat_${conv.roomId}_${conv.lastAt}`;
        // addedAt reflects when the message actually arrived (conv.lastAt),
        // not when this poll happened to notice it, so "X ago" stays accurate.
        const chatNotif = { id: key, kind: "chat", name: conv.studentName, roomId: conv.roomId,
          unreadCount: conv.unread, lastMessage: conv.lastMessage, addedAt: conv.lastAt ? new Date(conv.lastAt) : new Date() };
        showToast(chatNotif);
      }
      if (conv.unread !== prevSeen) {
        chatNotifSeenRef.current[conv.roomId] = conv.unread;
        changed = true;
      }
    });
    if (changed) localStorage.setItem("chatNotifSeen", JSON.stringify(chatNotifSeenRef.current));
  }, [conversations, showToast]);

  useEffect(() => { checkChatNotifications(); }, [checkChatNotifications]);

  // Keep chatRoomRef in sync
  useEffect(() => { chatRoomRef.current = chatRoom; }, [chatRoom]);

  // Auto-scroll to latest message
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatMessages]);

  // Socket listeners for in-dashboard chat
  useEffect(() => {
    if (!chatRoom) return;
    const counselorId = localStorage.getItem("userId");
    socket.emit("joinRoom", chatRoom);

    const onReconnect = () => socket.emit("joinRoom", String(chatRoomRef.current));
    socket.on("connect", onReconnect);

    const onLoad = (data) => {
      setChatMessages(data);
      const hasUnseen = data.some(m => !m.seen && String(m.senderId) !== String(counselorId));
      if (hasUnseen) {
        socket.emit("markSeen", { roomId: String(chatRoom), userId: String(counselorId) });
        loadConversations();
      }
    };
    const onReceive = (data) => {
      if (String(data.roomId) !== String(chatRoomRef.current)) {
        loadConversations(); return;
      }
      setChatMessages(prev => [...prev, data]);
      if (String(data.senderId) !== String(counselorId)) {
        socket.emit("markSeen", { roomId: String(chatRoom), userId: String(counselorId) });
        loadConversations();
      }
    };
    const onSeen     = (updated) => setChatMessages(updated);
    const onTyping   = () => setChatTyping(true);
    const onStopType = () => setChatTyping(false);

    socket.on("loadMessages",   onLoad);
    socket.on("receiveMessage", onReceive);
    socket.on("messagesSeen",   onSeen);
    socket.on("typing",         onTyping);
    socket.on("stopTyping",     onStopType);

    return () => {
      socket.off("connect",        onReconnect);
      socket.off("loadMessages",   onLoad);
      socket.off("receiveMessage", onReceive);
      socket.off("messagesSeen",   onSeen);
      socket.off("typing",         onTyping);
      socket.off("stopTyping",     onStopType);
    };
  }, [chatRoom, loadConversations]);

  const handleComplete = async (appointmentId) => {
    try {
      await API.patch(`/appointments/${appointmentId}`, { status: "DONE" });
      fetchAppointments();
    } catch (e) { console.error(e.response?.data || e.message); }
  };

  const openChat = (student) => {
    setTab("chat");
    setChatRoom(student._id);
    setChatStudent(student);
    setChatMessages([]);
    setChatTyping(false);
  };

  const openStudentProfile = async (student) => {
    setProfileStudent(student);
    setProfileData(null);
    setProfileLoading(true);
    setShowApptHistory(false);
    setShowAssessHistory(false);
    setShowMoodHistory(false);
    setShowNotesHistory(false);
    setShowProgressTimeline(false);
    setShowResolveConfirm(false);
    setResolveReason("");
    setNoteText("");
    setNoteConcerns([]);
    setNoteInterventions("");
    setNoteNextAction("");
    setNoteFollowUpDate("");
    setNoteCaseStatus("ACTIVE");
    try {
      const res = await API.get(`/users/students/${student._id}/profile`);
      setProfileData(res.data);
    } catch (e) {
      console.log(e);
    } finally {
      setProfileLoading(false);
    }
  };

  const closeStudentProfile = () => {
    setProfileStudent(null);
    setProfileData(null);
    setNoteText("");
    setNoteConcerns([]);
    setNoteInterventions("");
    setNoteNextAction("");
    setNoteFollowUpDate("");
    setNoteCaseStatus("ACTIVE");
  };

  const toggleNoteConcern = (concern) => {
    setNoteConcerns(prev => prev.includes(concern) ? prev.filter(c => c !== concern) : [...prev, concern]);
  };

  const submitStudentNote = async () => {
    const text = noteText.trim();
    if (!text || !profileStudent || noteSubmitting) return;
    setNoteSubmitting(true);
    try {
      const res = await API.post(`/users/students/${profileStudent._id}/notes`, {
        text,
        concerns:      noteConcerns,
        interventions: noteInterventions.trim(),
        nextAction:    noteNextAction.trim(),
        followUpDate:  noteFollowUpDate || null,
        caseStatus:    noteCaseStatus,
      });
      if (res.data.success) {
        setProfileData(prev => ({
          ...prev,
          notes: [res.data.note, ...(prev?.notes || [])],
          caseStatus: res.data.note.caseStatus,
        }));
        setNoteText("");
        setNoteConcerns([]);
        setNoteInterventions("");
        setNoteNextAction("");
        setNoteFollowUpDate("");
        setNoteCaseStatus("ACTIVE");
      }
    } catch (e) {
      console.log(e);
    } finally {
      setNoteSubmitting(false);
    }
  };

  const requestFollowup = async () => {
    if (!profileStudent || requestingFollowup) return;
    setRequestingFollowup(true);
    try {
      const res = await API.post(`/users/students/${profileStudent._id}/request-followup`);
      if (res.data.success) {
        setProfileData(prev => ({
          ...prev,
          student: { ...prev.student, followUpRequested: true, followUpRequestedAt: res.data.followUpRequestedAt },
        }));
        showToast(res.data.appointment
          ? "Follow-up requested — a session was proposed, awaiting the student's confirmation."
          : "Follow-up requested — the student already has an active appointment, so no new one was booked.");
        fetchAppointments();
      }
    } catch (e) {
      console.log(e);
    } finally {
      setRequestingFollowup(false);
    }
  };

  const resolveCase = async () => {
    if (!profileStudent || resolvingCase) return;
    setResolvingCase(true);
    try {
      const res = await API.post(`/users/students/${profileStudent._id}/resolve-case`, {
        reason: resolveReason.trim(),
      });
      if (res.data.success) {
        setProfileData(prev => ({
          ...prev,
          notes: [res.data.note, ...(prev?.notes || [])],
          caseStatus: "RESOLVED",
        }));
        setShowResolveConfirm(false);
        setResolveReason("");
      }
    } catch (e) {
      console.log(e);
    } finally {
      setResolvingCase(false);
    }
  };


  const selectConversation = (conv) => {
    chatNotifSeenRef.current[conv.roomId] = 0;
    localStorage.setItem("chatNotifSeen", JSON.stringify(chatNotifSeenRef.current));
    setChatRoom(conv.roomId);
    setChatStudent({ _id: conv.roomId, name: conv.studentName, email: conv.studentEmail });
    setChatMessages([]);
    setChatTyping(false);
  };

  const sendChatMessage = () => {
    const counselorId = localStorage.getItem("userId");
    if (!chatInput.trim() || !chatRoom) return;
    socket.emit("sendMessage", {
      roomId:   String(chatRoom),
      senderId: String(counselorId),
      message:  chatInput,
    });
    socket.emit("stopTyping", { roomId: chatRoom });
    setChatInput("");
  };

  const handleChatTyping = (e) => {
    setChatInput(e.target.value);
    socket.emit("typing", { roomId: chatRoom });
    clearTimeout(chatTypingTimer.current);
    chatTypingTimer.current = setTimeout(() => {
      socket.emit("stopTyping", { roomId: chatRoom });
    }, 1000);
  };

  // Shows just the time for today's messages; once a message is over a day
  // old, the date is shown beside the time instead of the time alone.
  const chatFormatTime = (ts) => {
    if (!ts) return "";
    const d = new Date(ts);
    const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    if (d.toDateString() === new Date().toDateString()) return time;
    const date = d.toLocaleDateString([], { month: "short", day: "numeric" });
    return `${date} · ${time}`;
  };

  const formatRelativeTime = (ts) => {
    if (!ts) return "";
    const d = new Date(ts);
    const mins = Math.floor((Date.now() - d.getTime()) / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    // Over a day old — show the date beside the time instead of a vague "Xd ago".
    const date = d.toLocaleDateString([], { month: "short", day: "numeric" });
    const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return `${date} · ${time}`;
  };

  const openReschedule = (appt) => {
    const current = appt.scheduleDate ? new Date(appt.scheduleDate) : new Date();
    const yyyy = current.getFullYear();
    const mm   = String(current.getMonth() + 1).padStart(2, "0");
    const dd   = String(current.getDate()).padStart(2, "0");
    const hh   = String(current.getHours()).padStart(2, "0");
    const min  = String(current.getMinutes()).padStart(2, "0");
    setRescheduleAppt(appt);
    setRescheduleDate(`${yyyy}-${mm}-${dd}`);
    setRescheduleTime(`${hh}:${min}`);
  };

  const handleReschedule = async () => {
    if (!rescheduleDate || !rescheduleTime) return;
    const dow = new Date(rescheduleDate + "T00:00:00").getDay();
    if (dow === 0) { setRescheduleErr("Please select Monday–Saturday."); return; }
    setRescheduleErr("");
    try {
      setRescheduling(true);
      const dt = new Date(`${rescheduleDate}T${rescheduleTime}:00`);
      // Picking a time for a still-unconfirmed request also confirms it —
      // the counselor actively setting its slot is itself the approval.
      const body = rescheduleAppt.status === "AWAITING_CONFIRMATION"
        ? { scheduleDate: dt, status: "PENDING" }
        : { scheduleDate: dt };
      const res = await API.patch(`/appointments/${rescheduleAppt._id}`, body);
      if (!res.data.success) { setRescheduleErr(res.data.message || "Failed to reschedule."); return; }
      setRescheduleAppt(null);
      fetchAppointments();
    } catch (e) {
      setRescheduleErr(e.response?.data?.message || "Error rescheduling.");
    } finally { setRescheduling(false); }
  };

  const confirmApptRequest = async (id) => {
    try {
      await API.patch(`/appointments/${id}/confirm`);
      fetchAppointments();
    } catch (e) { console.log(e); }
  };

  const declineApptRequest = async (id) => {
    try {
      await API.patch(`/appointments/${id}/decline`, { reason: declineReason.trim() || undefined });
      setDecliningApptId(null);
      setDeclineReason("");
      fetchAppointments();
    } catch (e) { console.log(e); }
  };

  const handleLogout = () => {
    socket.emit("unidentify");
    ["token","role","userId","name","email"].forEach(k => localStorage.removeItem(k));
    navigate("/");
  };

  /* ── derived counts ── */
  const totalUnread = conversations.reduce((sum, c) => sum + (c.unread || 0), 0);
  const total    = students.length;
  const high     = students.filter(s => s.severity === "HIGH").length;
  const medium   = students.filter(s => s.severity === "MEDIUM").length;
  const low      = students.filter(s => s.severity === "LOW").length;
  const pending  = Object.values(appointments).filter(a => a.status === "PENDING").length;
  const done     = Object.values(appointments).filter(a => a.status === "DONE").length;

  const ongoingCount     = Object.values(appointments).filter(a => a.status === "ONGOING").length;
  const completionRate   = (pending + done) > 0 ? Math.round(done / (pending + done) * 100) : 0;


  // Count HIGH-severity students with no resolved appointment
  const needsActionCount = students.filter(s =>
    s.severity === "HIGH" &&
    (!appointments[s._id] || appointments[s._id].status !== "DONE")
  ).length;

  /* Sort: HIGH risk first, then by score descending, then MEDIUM, LOW */
  const filteredStudents = students
    .filter(s => {
      const q = search.toLowerCase();
      const matchSearch = (s.name  || "").toLowerCase().includes(q) ||
                          (s.email || "").toLowerCase().includes(q);
      // Severity and appointment status are independent facets — a MEDIUM
      // student who missed their session is still a MEDIUM student, so the
      // HIGH/MEDIUM/LOW filters don't exclude missed ones (that previously
      // made the summary counts disagree with what the filter actually
      // showed, since those counts are severity-only).
      const matchSev = sevFilter === "MISSED"
        ? appointments[s._id]?.status === "MISSED"
        : s.severity === sevFilter;
      return matchSearch && matchSev;
    })
    .sort((a, b) => {
      const sevDiff = (SEV_ORDER[a.severity] || 4) - (SEV_ORDER[b.severity] || 4);
      if (sevDiff !== 0) return sevDiff;
      return (b.score || 0) - (a.score || 0); // higher score first within same severity
    });

  const greeting = (() => {
    const h = new Date().getHours();
    if (h < 12) return "Good morning";
    if (h < 18) return "Good afternoon";
    return "Good evening";
  })();

  /* ── overview day/month/year filter ── */
  const ovFilterRange = (() => {
    if (ovFilterMode === "day" && ovFilterDay) {
      return {
        start: new Date(`${ovFilterDay}T00:00:00`),
        end:   new Date(`${ovFilterDay}T23:59:59.999`),
      };
    }
    if (ovFilterMode === "month" && ovFilterMonth) {
      const [y, m] = ovFilterMonth.split("-").map(Number);
      return {
        start: new Date(y, m - 1, 1, 0, 0, 0, 0),
        end:   new Date(y, m, 0, 23, 59, 59, 999), // day 0 of next month = last day of this one
      };
    }
    if (ovFilterMode === "year" && ovFilterYear) {
      const y = Number(ovFilterYear);
      return {
        start: new Date(y, 0, 1, 0, 0, 0, 0),
        end:   new Date(y, 11, 31, 23, 59, 59, 999),
      };
    }
    return null; // "all"
  })();

  // Appointment-based Overview stats scoped to the filtered range (by
  // scheduleDate) when a filter is active; otherwise the usual all-time
  // per-student-latest counts, unchanged from before this filter existed.
  // Deduped to each student's MOST RECENT appointment within the range, same
  // as the unfiltered `appointments` map — otherwise a student rescheduled
  // or seen more than once in the period gets counted multiple times.
  const ovStudentApptMap = ovFilterRange
    ? (() => {
        const map = {};
        apptList
          .filter(a => a.scheduleDate && a.studentId &&
            new Date(a.scheduleDate) >= ovFilterRange.start &&
            new Date(a.scheduleDate) <= ovFilterRange.end)
          .forEach(a => {
            const sid = typeof a.studentId === "object" ? a.studentId._id : a.studentId;
            const existing = map[sid];
            if (!existing || new Date(a.createdAt) > new Date(existing.createdAt)) map[sid] = a;
          });
        return map;
      })()
    : null;
  const ovStatsSource    = ovStudentApptMap ? Object.values(ovStudentApptMap) : Object.values(appointments);
  const ovPending         = ovStatsSource.filter(a => a.status === "PENDING").length;
  // "Active" = still in the pipeline — scheduled or in progress, not yet
  // done/missed/cancelled. (ONGOING is never actually set by the app today,
  // so in practice this equals the pending count, but stays correct if that changes.)
  const ovActiveCount     = ovStatsSource.filter(a => a.status === "PENDING" || a.status === "ONGOING").length;

  // "Total" for the Completion Rate card — when a day/month/year filter is
  // active, only students who SIGNED UP in that period count; otherwise the
  // full roster.
  const ovSignupCohortIds = ovFilterRange
    ? new Set(
        students
          .filter(s => s.createdAt &&
            new Date(s.createdAt) >= ovFilterRange.start &&
            new Date(s.createdAt) <= ovFilterRange.end)
          .map(s => s._id)
      )
    : null;
  const ovTotal = ovSignupCohortIds ? ovSignupCohortIds.size : total;

  // Students counted as "done" — anyone (within the signup cohort above, if
  // filtered) with AT LEAST ONE completed (DONE) appointment ever, even if
  // they've since been booked again (e.g. after a monthly reassessment) and
  // their MOST RECENT appointment isn't Done. ovStatsSource above only
  // reflects each student's latest appointment, so it can't be used here —
  // it would drop students exactly like that.
  const ovDoneStudentIds = new Set(
    apptList
      .filter(a => {
        if (!a.studentId || a.status !== "DONE") return false;
        if (!ovSignupCohortIds) return true;
        const sid = typeof a.studentId === "object" ? a.studentId._id : a.studentId;
        return ovSignupCohortIds.has(sid);
      })
      .map(a => (typeof a.studentId === "object" ? a.studentId._id : a.studentId))
  );
  const ovDone = ovDoneStudentIds.size;

  // Completion rate is done students out of the (possibly signup-filtered)
  // student total — e.g. "3 out of 39 students".
  const ovCompletionRate  = ovTotal > 0 ? Math.round(ovDone / ovTotal * 100) : 0;

  /* ── mood analytics ── */
  const totalMoods = analytics?.moods?.reduce((s, m) => s + m.count, 0) || 0;

  /* ── notification panel — computed LIVE from current appointment/
     conversation state on every render, instead of an event log that only
     ever captured a status change once and then forgot it existed the
     moment the page reloaded. `dismissedNotifIds` (persisted) is what makes
     a dismissal stick instead of the item reappearing on the next recompute. ── */
  const notifNameFor = (a) => typeof a.studentId === "object" ? (a.studentId.name || "Student") : "Student";
  const notifRoomFor = (a) => typeof a.studentId === "object" ? a.studentId._id : a.studentId;

  const liveMissedNotifs = apptList
    .filter(a => a.scheduleDate && a.studentId && a.status === "MISSED")
    .map(a => ({
      id: `missed_${a._id}`, kind: "missed", appt: a, name: notifNameFor(a), roomId: notifRoomFor(a),
      addedAt: a.missedAt ? new Date(a.missedAt) : new Date(a.scheduleDate),
    }))
    .sort((a, b) => b.addedAt - a.addedAt);

  const liveCancelledNotifs = apptList
    .filter(a => a.scheduleDate && a.studentId && a.status === "CANCELLED")
    .map(a => ({
      id: `cancelled_${a._id}`, kind: "cancelled", appt: a, name: notifNameFor(a), roomId: notifRoomFor(a),
      reason: a.cancelReason,
      addedAt: a.cancelledAt ? new Date(a.cancelledAt) : new Date(a.scheduleDate),
    }))
    .sort((a, b) => b.addedAt - a.addedAt);

  const liveChatNotifs = conversations
    .filter(c => c.unread > 0 && c.lastSenderId && c.lastSenderId !== "system")
    .map(c => ({
      id: `chat_${c.roomId}_${c.lastAt}`, kind: "chat", name: c.studentName, roomId: c.roomId,
      unreadCount: c.unread, lastMessage: c.lastMessage,
      addedAt: c.lastAt ? new Date(c.lastAt) : new Date(),
    }))
    .sort((a, b) => b.addedAt - a.addedAt);

  const liveActiveAppts = apptList
    .filter(a => a.scheduleDate && a.studentId && !["CANCELLED", "MISSED"].includes(a.status))
    .map(a => ({ id: `live_${a._id}`, appt: a, name: notifNameFor(a), addedAt: new Date() }));

  const liveUpcomingNotifs = liveActiveAppts
    .filter(n => n.appt.status === "PENDING")
    .sort((a, b) => new Date(a.appt.scheduleDate) - new Date(b.appt.scheduleDate));

  const liveDoneNotifs = liveActiveAppts
    .filter(n => ["DONE", "ONGOING"].includes(n.appt.status))
    .sort((a, b) => new Date(b.appt.scheduleDate) - new Date(a.appt.scheduleDate));

  // "All" = actionable items — missed/cancelled/unread chats, plus pending
  // appointments that are imminent or overdue (the Upcoming tab is the
  // comprehensive list of every pending appointment regardless of urgency).
  const liveUrgentPendingNotifs = liveUpcomingNotifs.filter(n =>
    Math.round((new Date(n.appt.scheduleDate) - new Date()) / 60000) <= 60
  );
  const liveAllNotifs = [...liveMissedNotifs, ...liveCancelledNotifs, ...liveChatNotifs, ...liveUrgentPendingNotifs]
    .filter(n => !dismissedNotifIds.has(n.id))
    .sort((a, b) => b.addedAt - a.addedAt);
  const notifBadgeCount = liveAllNotifs.length;

  // Renders one notification card — shared by the full panel list and the
  // corner toast, so both always look identical. `dismissible` adds a
  // per-card ✕ (only makes sense for the panel — the toast has its own).
  const renderNotifCard = (n, { dismissible = false } = {}) => {
    const now = new Date();
    const secAgo = Math.floor((now - new Date(n.addedAt)) / 1000);
    const relAge = secAgo < 60 ? "just now"
      : secAgo < 3600 ? `${Math.floor(secAgo / 60)}m ago`
      : secAgo < 86400 ? `${Math.floor(secAgo / 3600)}h ago`
      : new Date(n.addedAt).toLocaleDateString();

    const dismissBtn = dismissible && (
      <button
        onClick={(e) => { e.stopPropagation(); dismissNotif(n.id); }}
        style={s.notifItemDismiss}
        title="Dismiss"
      >✕</button>
    );

    const goToChat = (e) => {
      e?.stopPropagation(); // don't let the toast wrapper's click reopen the panel
      const sid = n.roomId || (n.appt?.studentId && typeof n.appt.studentId === "object" ? n.appt.studentId._id : n.appt?.studentId);
      const st = students.find(st => String(st._id) === String(sid));
      if (st) openChat(st);
      else if (n.roomId) { setChatRoom(n.roomId); setTab("chat"); }
      setNotifOpen(false);
    };

    const goToSchedule = (e) => {
      e.stopPropagation();
      setNotifOpen(false);
      setTab("schedule");
    };

    if (n.kind === "chat") {
      return (
        <div key={n.id} style={{ ...s.notifItem, borderLeft: "4px solid #5B6BD8" }}>
          {dismissBtn}
          <div style={s.notifItemTop}>
            <span style={s.notifItemName}>💬 {n.name}</span>
            <span style={{ ...s.notifItemTag, background: "#EEF0FD", color: "#5B6BD8" }}>
              {n.unreadCount} new {n.unreadCount === 1 ? "message" : "messages"}
            </span>
          </div>
          <div style={s.notifItemMeta}>
            <span style={{ fontSize: "12px", color: "#7B7F9E", fontStyle: "italic", maxWidth: "200px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              "{n.lastMessage}"
            </span>
            <span style={s.notifItemTime}>{relAge}</span>
          </div>
          <div style={s.notifItemActions}>
            <button onClick={goToChat} style={{ ...s.notifActionBtn, background: "#EEF0FD", color: "#5B6BD8" }}>
              Open Chat →
            </button>
          </div>
        </div>
      );
    }

    if (n.kind === "missed") {
      return (
        <div key={n.id} style={{ ...s.notifItem, borderLeft: "4px solid #9CA3AF" }}>
          {dismissBtn}
          <div style={s.notifItemTop}>
            <span style={s.notifItemName}>⏰ {n.name}</span>
            <span style={{ ...s.notifItemTag, background: "#F1F2F6", color: "#7B7F9E" }}>
              Missed
            </span>
          </div>
          <div style={s.notifItemMeta}>
            <span style={{ fontSize: "12px", color: "#7B7F9E" }}>
              Schedule expired — {new Date(n.appt.scheduleDate).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}
            </span>
            <span style={s.notifItemTime}>{relAge}</span>
          </div>
          <div style={s.notifItemActions}>
            <button onClick={goToSchedule} style={s.notifActionBtn}>
              View Schedule →
            </button>
            <button onClick={goToChat} style={{ ...s.notifActionBtn, background: "#EEF0FD", color: "#5B6BD8" }}>
              💬 Chat
            </button>
          </div>
        </div>
      );
    }

    if (n.kind === "cancelled") {
      return (
        <div key={n.id} style={{ ...s.notifItem, borderLeft: "4px solid #F87171" }}>
          {dismissBtn}
          <div style={s.notifItemTop}>
            <span style={s.notifItemName}>🚫 {n.name}</span>
            <span style={{ ...s.notifItemTag, background: "#FFF0EE", color: "#F87171" }}>
              Cancelled
            </span>
          </div>
          <div style={s.notifItemMeta}>
            <span style={{ fontSize: "12px", color: "#7B7F9E", fontStyle: n.reason ? "italic" : "normal" }}>
              {n.reason ? `"${n.reason}"` : `Was scheduled for ${new Date(n.appt.scheduleDate).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}`}
            </span>
            <span style={s.notifItemTime}>{relAge}</span>
          </div>
          <div style={s.notifItemActions}>
            <button onClick={goToChat} style={{ ...s.notifActionBtn, background: "#EEF0FD", color: "#5B6BD8" }}>
              💬 Chat
            </button>
          </div>
        </div>
      );
    }

    // ── Plain appointment notification ──
    const apptTime = new Date(n.appt.scheduleDate);
    const diffMin  = Math.round((apptTime - now) / 60000);
    const sameDay  = apptTime.toDateString() === now.toDateString();

    const urgency = n.type === "done"    ? "done"
      : n.type === "ongoing"             ? "ongoing"
      : n.appt.status === "DONE"         ? "done"
      : n.appt.status === "ONGOING"      ? "ongoing"
      : diffMin < 0 && sameDay           ? "overdue"
      : diffMin >= 0 && diffMin <= 15    ? "now"
      : diffMin > 15 && diffMin <= 60    ? "soon"
      : "scheduled";

    const meta = {
      done:      { color: "#38C9B8", bg: "#E6FAF7", icon: "✅", label: "Session done" },
      ongoing:   { color: "#5B6BD8", bg: "#EEF0FD", icon: "🔄", label: "Session ongoing" },
      overdue:   { color: "#F87171", bg: "#FFF0EE", icon: "🔴", label: `Overdue ${Math.abs(diffMin)}m ago` },
      now:       { color: "#F87171", bg: "#FFF0EE", icon: "🔴", label: diffMin <= 0 ? "Starting NOW" : `In ${diffMin} min` },
      soon:      { color: "#F9A72B", bg: "#FFF8EC", icon: "⚡", label: `In ${diffMin} min` },
      scheduled: { color: "#5B6BD8", bg: "#EEF0FD", icon: "📅", label: apptTime.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) },
    }[urgency];

    return (
      <div key={n.id} style={{ ...s.notifItem, borderLeft: `4px solid ${meta.color}` }}>
        {dismissBtn}
        <div style={s.notifItemTop}>
          <span style={s.notifItemName}>{n.name}</span>
          <span style={{ ...s.notifItemTag, background: meta.bg, color: meta.color }}>
            {meta.icon} {meta.label}
          </span>
        </div>
        <div style={s.notifItemMeta}>
          <span style={{ ...s.notifItemSev, color: SEV_COLOR[n.appt.severity] }}>
            {n.appt.severity}
          </span>
          <span style={s.notifItemTime}>{relAge}</span>
        </div>
        <div style={s.notifItemActions}>
          <button onClick={goToSchedule} style={s.notifActionBtn}>
            View Schedule →
          </button>
          <button onClick={goToChat} style={{ ...s.notifActionBtn, background: "#EEF0FD", color: "#5B6BD8" }}>
            💬 Chat
          </button>
        </div>
      </div>
    );
  };

  if (loading) {
    return (
      <div style={s.loadingScreen}>
        <div style={s.loadingSpinner} />
        <p style={s.loadingText}>Loading dashboard…</p>
      </div>
    );
  }

  return (
    <div style={s.layout}>

      {/* ══════════ TOAST ══════════ */}
      {toast && (
        <div className="animate-bounceIn" style={s.toastWrap}>
          {toast.kind === "summary" ? (
            <div style={s.toast} onClick={() => { setToast(null); setNotifOpen(true); }}>
              <span style={s.toastText}>🔔 {toast.count} new notifications</span>
              <button
                onClick={(e) => { e.stopPropagation(); setToast(null); }}
                style={s.toastClose}
              >✕</button>
            </div>
          ) : (
            <div style={s.toastCard} onClick={() => { setToast(null); setNotifOpen(true); }}>
              {renderNotifCard(toast)}
              <button
                onClick={(e) => { e.stopPropagation(); setToast(null); }}
                style={s.toastCardClose}
              >✕</button>
            </div>
          )}
        </div>
      )}

      {/* ══════════ SIDEBAR ══════════ */}
      <aside style={s.sidebar}>
        <div style={s.sideTop}>
          <div style={s.brand}>
            <div style={{ ...s.brandLogo, background:"#1a1a2e", borderRadius:"50%", overflow:"hidden", display:"flex", alignItems:"center", justifyContent:"center" }}>
              <img src={logo} alt="logo" style={{ width:"100%", height:"100%", objectFit:"contain" }} />
            </div>
            <div>
              <div style={s.brandName}>Hear Me Out</div>
              <div style={s.brandRole}>Counselor Panel</div>
            </div>
          </div>
        </div>

        <nav style={s.nav}>
          {NAV.map(item => (
            <button
              key={item.key}
              onClick={() => setTab(item.key)}
              style={{
                ...s.navItem,
                background: tab === item.key ? "rgba(255,255,255,0.13)" : "transparent",
                color:      tab === item.key ? "#fff" : "rgba(255,255,255,0.58)",
                borderLeft: tab === item.key ? "3px solid #38C9B8" : "3px solid transparent",
              }}
            >
              <span style={s.navIcon}>{item.icon}</span>
              <span>{item.label}</span>
              {item.key === "students" && high > 0 && (
                <span style={s.navBadge}>{high}</span>
              )}
              {item.key === "chat" && totalUnread > 0 && (
                <span style={s.navBadge}>{totalUnread > 99 ? "99+" : totalUnread}</span>
              )}
            </button>
          ))}
        </nav>

        {/* Notification bell */}
        <button
          onClick={() => setNotifOpen(o => !o)}
          style={{ ...s.notifBellBtn, background: notifOpen ? "rgba(255,255,255,0.13)" : "transparent" }}
        >
          <span style={{ fontSize: "18px" }}>🔔</span>
          <span style={{ flex: 1, fontSize: "13px", color: "rgba(255,255,255,0.75)", fontFamily: "'Poppins',sans-serif" }}>
            Notifications
          </span>
          {notifBadgeCount > 0 && (
            <span style={s.notifBadge}>{notifBadgeCount > 99 ? "99+" : notifBadgeCount}</span>
          )}
        </button>

        <div style={s.sideBottom}>
          <div style={s.profileRow}>
            <div style={s.profileAvatar}>
              {counselorName.charAt(0).toUpperCase()}
            </div>
            <div style={s.profileInfo}>
              <div style={s.profileName}>{counselorName}</div>
              <div style={s.profileOnline}>● Online</div>
            </div>
          </div>
          <button onClick={handleLogout} style={s.logoutBtn}>
            🚪 Sign out
          </button>
        </div>
      </aside>

      {/* ══════════ MAIN ══════════ */}
      <main style={{
        ...s.main,
        padding: (tab === "chat" || tab === "schedule" || tab === "analytics") ? "0" : "28px 32px",
        // Chat/Schedule are single full-bleed white panels with zero
        // padding — if their own panel's height ever falls a hair short of
        // main's real height, this is what shows through instead of the
        // dashboard's gray background bleeding in at the edge.
        background: (tab === "chat" || tab === "schedule") ? "#fff" : undefined,
      }}>

        {/* ── Top bar — hidden on chat, schedule, analytics tabs ── */}
        {tab !== "chat" && tab !== "schedule" && tab !== "analytics" && <div style={s.topBar}>
          <div>
            <h1 style={s.pageTitle}>
              {tab === "overview"  && `${greeting}, ${counselorName.split(" ")[0]} 👋`}
              {tab === "students"  && "Students"}
            </h1>
            <p style={s.pageSub}>
              {new Date().toLocaleDateString("en-US", { weekday:"long", year:"numeric", month:"long", day:"numeric" })}
            </p>
          </div>
          {tab === "students" && (
            <div style={s.topBarActions}>
              <div style={s.searchWrap}>
                <span style={s.searchIcon}>🔍</span>
                <input
                  placeholder="Search by name or email…"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  style={s.searchInput}
                />
              </div>
              {tab === "students" && (
                <div style={s.filterRow}>
                  {["HIGH","MEDIUM","LOW","MISSED"].map(f => (
                    <button
                      key={f}
                      onClick={() => setSevFilter(f)}
                      style={{
                        ...s.filterBtn,
                        background: sevFilter === f ? SEV_COLOR[f] : "#fff",
                        color: sevFilter === f ? "#fff" : SEV_COLOR[f],
                        borderColor: SEV_COLOR[f] || "#5B6BD8",
                      }}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>}

        {/* ══════════ OVERVIEW TAB ══════════ */}
        {tab === "overview" && (
          <>
            {/* Date filter — scopes the stats/mood breakdown below to a day, month, or year */}
            <div style={s.ovFilterBar}>
              <div style={s.ovFilterModeGroup}>
                {[
                  { key: "all",   label: "All time" },
                  { key: "day",   label: "Day" },
                  { key: "month", label: "Month" },
                  { key: "year",  label: "Year" },
                ].map(m => (
                  <button
                    key={m.key}
                    onClick={() => setOvFilterMode(m.key)}
                    style={{ ...s.ovFilterModeBtn, ...(ovFilterMode === m.key ? s.ovFilterModeBtnActive : {}) }}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              {ovFilterMode === "day" && (
                <input type="date" value={ovFilterDay} onChange={e => setOvFilterDay(e.target.value)} style={s.ovFilterInput} />
              )}
              {ovFilterMode === "month" && (
                <input type="month" value={ovFilterMonth} onChange={e => setOvFilterMonth(e.target.value)} style={s.ovFilterInput} />
              )}
              {ovFilterMode === "year" && (
                <input
                  type="number"
                  value={ovFilterYear}
                  onChange={e => setOvFilterYear(e.target.value)}
                  min="2000" max="2100"
                  style={{ ...s.ovFilterInput, width: "90px" }}
                />
              )}
            </div>

            {/* Smart stat row */}
            <div style={s.statsGrid}>
              <StatCard icon="🚨" label="Needs Action"     value={needsActionCount} accent="#F87171" sub="HIGH risk, unresolved" />
              <StatCard icon="🔄" label="Active Sessions"  value={ovActiveCount}    accent="#5B6BD8" sub="Not yet done or missed" />
              <StatCard icon="⏳" label="Awaiting Session" value={ovPending}        accent="#F9A72B" sub="Appointments pending" />
              <StatCard icon="✅" label="Completion Rate"  value={`${ovCompletionRate}%`} accent="#38C9B8" sub={`${ovDone} out of ${ovTotal} students`} />
            </div>

            {/* Appointment requests — every new booking (student-picked or
                auto-triaged from an assessment/mood alert) waits here until
                the counselor confirms or declines it. */}
            {(() => {
              const pendingRequests = apptList.filter(a => a.status === "AWAITING_CONFIRMATION" && a.studentId);
              if (pendingRequests.length === 0) return null;
              return (
                <div style={{ ...s.card, marginBottom: "20px", border: "1.5px solid rgba(249,167,43,0.35)" }}>
                  <div style={s.cardHeader}>
                    <div style={s.cardTitleRow}>
                      <span style={{ ...s.dot, background: "#F9A72B" }} />
                      <h2 style={s.cardTitle}>🕓 Appointment Requests</h2>
                    </div>
                    <span style={s.cardSub}>{pendingRequests.length} awaiting your confirmation</span>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    {pendingRequests.map(appt => {
                      const sName = appt.studentId?.name || "Unknown student";
                      return (
                        <div key={appt._id} style={{ background: "#FFF8EC", border: "1.5px solid rgba(249,167,43,0.2)", borderRadius: "12px", padding: "12px 14px" }}>
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "8px" }}>
                            <div>
                              <div style={{ fontSize: "13.5px", fontWeight: 700, color: "#2D3047", fontFamily: "'Poppins',sans-serif" }}>{sName}</div>
                              <div style={{ fontSize: "12px", color: "#7B7F9E", marginTop: "2px", fontFamily: "'Lato',sans-serif" }}>
                                <span style={{ color: SEV_COLOR[appt.severity], fontWeight: 700 }}>{appt.severity}</span>
                                {" · "}{appt.scheduleDate ? new Date(appt.scheduleDate).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "No time set"}
                                {" · "}{appt.counselorName}
                              </div>
                            </div>
                            <div style={{ display: "flex", gap: "6px" }}>
                              <button onClick={() => confirmApptRequest(appt._id)} style={{ ...s.spActionBtnSolid, padding: "6px 14px", fontSize: "12px" }}>✅ Confirm</button>
                              <button onClick={() => setDecliningApptId(decliningApptId === appt._id ? null : appt._id)} style={{ ...s.spActionBtnOutline, padding: "6px 14px", fontSize: "12px" }}>Decline</button>
                            </div>
                          </div>
                          {decliningApptId === appt._id && (
                            <div style={{ marginTop: "10px", display: "flex", gap: "8px", flexWrap: "wrap" }}>
                              <input
                                type="text" placeholder="Reason (optional)" value={declineReason}
                                onChange={e => setDeclineReason(e.target.value)}
                                style={{ ...s.ovFilterInput, flex: "1 1 200px" }}
                              />
                              <button onClick={() => declineApptRequest(appt._id)} style={{ ...s.spActionBtnSolid, background: "#F87171", padding: "6px 14px", fontSize: "12px" }}>Confirm Decline</button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* Mood Climate */}
            <div style={s.card}>
              <div style={s.cardHeader}>
                <div style={s.cardTitleRow}>
                  <span style={{ ...s.dot, background: "#5B6BD8" }} />
                  <h2 style={s.cardTitle}>Mood Climate</h2>
                </div>
                <span style={s.cardSub}>{totalMoods} entries</span>
              </div>

              {totalMoods === 0 ? (
                <div style={s.emptyBox}>
                  <span style={{ fontSize: "28px" }}>📊</span>
                  <p style={s.emptyText}>No mood data recorded yet</p>
                </div>
              ) : (() => {
                const top  = (analytics?.moods || []).slice().sort((a, b) => b.count - a.count)[0];
                const meta = top ? (MOOD_META[top._id] || { emoji: "❓", color: "#ccc" }) : null;
                return (
                  <>
                    {top && meta && (
                      <div style={{
                        display: "flex", alignItems: "center", gap: "14px",
                        padding: "14px 16px",
                        background: meta.color + "18",
                        borderRadius: "12px",
                        marginBottom: "16px",
                        border: `1.5px solid ${meta.color}33`,
                      }}>
                        <span style={{ fontSize: "38px", lineHeight: 1 }}>{meta.emoji}</span>
                        <div>
                          <div style={{ fontSize: "10px", fontWeight: "700", color: "#A8AECB", textTransform: "uppercase", letterSpacing: "0.08em", fontFamily: "'Poppins',sans-serif", marginBottom: "3px" }}>
                            Most reported mood
                          </div>
                          <div style={{ fontSize: "19px", fontWeight: "700", color: meta.color, fontFamily: "'Poppins',sans-serif", lineHeight: 1.2 }}>
                            {top._id}
                          </div>
                          <div style={{ fontSize: "12px", color: "#A8AECB", marginTop: "2px" }}>
                            {top.count} of {totalMoods} entries ({Math.round(top.count / totalMoods * 100)}%)
                          </div>
                        </div>
                      </div>
                    )}
                    <div style={s.moodBars}>
                      {(analytics?.moods || []).map(m => {
                        const mm  = MOOD_META[m._id] || { emoji: "❓", color: "#ccc" };
                        const pct = Math.round(m.count / totalMoods * 100);
                        return (
                          <div key={m._id} style={s.moodBarRow}>
                            <div style={s.moodBarLabel}>
                              <span style={s.moodEmoji}>{mm.emoji}</span>
                              <span style={s.moodName}>{m._id}</span>
                            </div>
                            <div style={s.moodBarTrack}>
                              <div style={{ ...s.moodBarFill, width: `${pct}%`, background: mm.color }} />
                            </div>
                            <span style={s.moodBarPct}>{pct}%</span>
                          </div>
                        );
                      })}
                    </div>
                  </>
                );
              })()}
            </div>

            {/* Overview Mini Calendar */}
            {(() => {
              const ovDates = getWeekDates(ovWeekOffset);
              const ovStart = ovDates[0].toLocaleDateString("en-US", { month: "short", day: "numeric" });
              const ovEnd   = ovDates[5].toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
              const isToday = (d) => d.toDateString() === new Date().toDateString();

              const ovSameDay = (d, day) =>
                d.getFullYear() === day.getFullYear() &&
                d.getMonth()    === day.getMonth()    &&
                d.getDate()     === day.getDate();

              const ovRoundToSlot = (h, m) => {
                if (m < 15)  return `${String(h).padStart(2,"0")}:00`;
                if (m < 45)  return `${String(h).padStart(2,"0")}:30`;
                return `${String(h + 1).padStart(2,"0")}:00`;
              };

              const ovMatchSlot = (d, slot) => {
                if (ovRoundToSlot(d.getHours(),    d.getMinutes())    === slot.value) return true;
                if (ovRoundToSlot(d.getUTCHours(), d.getUTCMinutes()) === slot.value) return true;
                return false;
              };

              // Missed appointments still show (greyed out) so a counselor can
              // see a no-show at a glance and reschedule it right from the
              // grid — only cancelled ones (which never actually happened at
              // that slot) are left off.
              const findSlot = (day, slot) =>
                apptList.find(a => {
                  if (!a.scheduleDate || a.status === "CANCELLED") return false;
                  const d = new Date(a.scheduleDate);
                  return ovSameDay(d, day) && ovMatchSlot(d, slot);
                });

              const weekAppts = apptList.filter(a => {
                if (!a.scheduleDate || a.status === "CANCELLED") return false;
                const d = new Date(a.scheduleDate);
                return ovDates.some(wd => ovSameDay(d, wd));
              });

              return (
                <div style={s.card}>
                  {/* Card header */}
                  <div style={s.cardHeader}>
                    <div style={s.cardTitleRow}>
                      <span style={{ ...s.dot, background: "#5B6BD8" }} />
                      <h2 style={s.cardTitle}>Schedule</h2>
                    </div>
                    {/* Week nav */}
                    <div style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:"6px" }}>
                      <div style={{ display:"flex", alignItems:"center", gap:"6px" }}>
                        <button onClick={() => setOvWeekOffset(o => o - 1)} style={s.ovNavBtn}>←</button>
                        <span
                          style={{ ...s.ovWeekLabel, cursor:"pointer", display:"flex", alignItems:"center", gap:"4px", padding:"3px 10px", background:"#fff", borderRadius:"99px", border:"1.5px solid rgba(91,107,216,0.18)", boxShadow:"0 2px 6px rgba(91,107,216,0.08)" }}
                          onClick={() => document.getElementById("ovCalPicker").showPicker?.() || document.getElementById("ovCalPicker").click()}
                          title="Jump to date"
                        ><span style={{ fontSize:"11px" }}>📅</span>{ovStart} – {ovEnd}</span>
                        <input id="ovCalPicker" type="date" onChange={e => {
                          if (!e.target.value) return;
                          const picked = new Date(e.target.value + "T00:00:00");
                          const today = new Date(); const d = today.getDay();
                          const todayMon = new Date(today); todayMon.setDate(today.getDate() + (d === 0 ? -6 : 1 - d)); todayMon.setHours(0,0,0,0);
                          const pd = picked.getDay();
                          const pickedMon = new Date(picked); pickedMon.setDate(picked.getDate() + (pd === 0 ? -6 : 1 - pd)); pickedMon.setHours(0,0,0,0);
                          setOvWeekOffset(Math.round((pickedMon - todayMon) / (7*24*60*60*1000)));
                        }} style={{ position:"absolute", opacity:0, pointerEvents:"none", width:0, height:0 }} />
                        <button onClick={() => setOvWeekOffset(o => o + 1)} style={s.ovNavBtn}>→</button>
                      </div>
                      {ovWeekOffset !== 0 && (
                        <button onClick={() => setOvWeekOffset(0)} style={s.ovTodayBtn}>Today</button>
                      )}
                    </div>
                  </div>

                  {/* Scrollable calendar body */}
                  <div style={{ overflowX:"auto" }}>
                    {/* Day headers */}
                    <div style={s.ovCalRow}>
                      <div style={s.ovTimeCol} />
                      {ovDates.map((d, i) => (
                        <div key={i} style={{ ...s.ovDayHeader, background: isToday(d) ? "rgba(91,107,216,0.07)" : undefined }}>
                          <div style={s.ovDayName}>{d.toLocaleDateString("en-US",{ weekday:"short" })}</div>
                          <div style={{ ...s.ovDayNum, color: isToday(d) ? "#5B6BD8" : undefined, fontWeight: isToday(d) ? "800" : "600" }}>
                            {d.toLocaleDateString("en-US",{ month:"short", day:"numeric" })}
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Slot rows — scrollable */}
                    <div style={{ maxHeight:"260px", overflowY:"auto" }}>
                      {SCHED_SLOTS.map((slot, si) => {
                        if (slot.break) return (
                          <div key="lunch" style={s.ovLunchRow}>☕ 12:00–1:00 PM Lunch</div>
                        );
                        return (
                          <div key={si} style={s.ovCalRow}>
                            <div style={s.ovTimeCol}>{slot.label}</div>
                            {ovDates.map((d, di) => {
                              const appt = findSlot(d, slot);
                              const sn   = appt?.studentId && typeof appt.studentId === "object" ? (appt.studentId.name || "Student") : "";
                              return (
                                <div key={di} style={{ ...s.ovSlot, background: isToday(d) ? "rgba(91,107,216,0.02)" : undefined }}>
                                  {appt && (
                                    <div
                                      style={{
                                        ...s.ovChip,
                                        borderLeftColor: appt.status === "MISSED" ? "#9CA3AF" : (SEV_COLOR[appt.severity] || "#5B6BD8"),
                                        opacity: appt.status === "MISSED" ? 0.6 : 1,
                                      }}
                                      onClick={() => openReschedule(appt)}
                                      title={`${sn} — ${appt.severity}${appt.status === "MISSED" ? " — Missed" : ""} — Click to reschedule`}
                                    >
                                      <div style={s.ovChipName}>{sn}</div>
                                      <div style={{ ...s.ovChipSev, color: appt.status === "MISSED" ? "#9CA3AF" : SEV_COLOR[appt.severity] }}>
                                        {appt.status === "MISSED" ? "⚠ Missed" : appt.severity}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {weekAppts.length === 0 && (
                    <div style={{ ...s.emptyBox, paddingTop:"12px", paddingBottom:"12px" }}>
                      <span style={{ fontSize:"28px" }}>📅</span>
                      <p style={s.emptyText}>No appointments this week</p>
                    </div>
                  )}
                </div>
              );
            })()}

          </>
        )}

        {/* ══════════ STUDENTS TAB — full caseload registry ══════════ */}
        {tab === "students" && (
          <>
            {/* Summary strip */}
            <div style={{ display:"flex", gap:"10px", marginBottom:"16px", flexWrap:"wrap" }}>
              {[
                { label:"Total",         value: total,                                                                color:"#5B6BD8", bg:"#EEF0FD" },
                { label:"High Risk",     value: high,                                                                color:"#F87171", bg:"#FFF0EE" },
                { label:"Medium Risk",   value: medium,                                                              color:"#F9A72B", bg:"#FFF8EC" },
                { label:"Low Risk",      value: low,                                                                 color:"#38C9B8", bg:"#E6FAF7" },
                { label:"Missed",        value: students.filter(s => appointments[s._id]?.status === "MISSED").length, color:"#9CA3AF", bg:"#F1F2F6" },
                { label:"Unresolved",    value: students.filter(s => !appointments[s._id] || appointments[s._id].status !== "DONE").length, color:"#7C6FCD", bg:"#F3F0FF" },
              ].map(c => (
                <div key={c.label} style={{ display:"flex", alignItems:"center", gap:"7px", padding:"7px 14px", background:c.bg, borderRadius:"99px" }}>
                  <span style={{ fontSize:"15px", fontWeight:"800", color:c.color, fontFamily:"'Poppins',sans-serif", lineHeight:1 }}>{c.value}</span>
                  <span style={{ fontSize:"11px", color:c.color, fontWeight:"600", fontFamily:"'Poppins',sans-serif" }}>{c.label}</span>
                </div>
              ))}
            </div>

            <div style={s.card}>
              <div style={s.cardHeader}>
                <div style={s.cardTitleRow}>
                  <span style={{ ...s.dot, background:"#5B6BD8" }} />
                  <h2 style={s.cardTitle}>Student Roster</h2>
                </div>
                <span style={{ ...s.pill, background:"#EEF0FD", color:"#5B6BD8" }}>
                  {filteredStudents.length} shown
                </span>
              </div>

              {filteredStudents.length === 0 ? (
                <div style={s.emptyBox}>
                  <span style={{ fontSize:"32px" }}>🔍</span>
                  <p style={s.emptyText}>No students match your filter</p>
                </div>
              ) : (
                <>
                  {[
                    { sev:"HIGH",   label:"🔴 High Risk",    color:"#F87171" },
                    { sev:"MEDIUM", label:"🟡 Medium Risk",   color:"#F9A72B" },
                    { sev:"LOW",    label:"🟢 Low Risk",      color:"#38C9B8" },
                    { sev:null,     label:"⚪ No Assessment", color:"#A8AECB" },
                  ].map(({ sev, label, color }) => {
                    const group = filteredStudents.filter(s => sev ? s.severity === sev : !s.severity);
                    if (group.length === 0) return null;
                    return (
                      <div key={label} style={{ marginBottom:"22px" }}>
                        <div style={{ display:"flex", alignItems:"center", gap:"8px", marginBottom:"10px", paddingBottom:"8px", borderBottom:`2px solid ${color}22` }}>
                          <span style={{ fontSize:"12px", fontWeight:"700", color, fontFamily:"'Poppins',sans-serif" }}>{label}</span>
                          <span style={{ fontSize:"11px", color:"#A8AECB" }}>({group.length} student{group.length !== 1 ? "s" : ""})</span>
                        </div>
                        <div style={s.studentGrid}>
                          {group.map(student => {
                            const app    = appointments[student._id];
                            const isDone = !app || app.status === "DONE";
                            return (
                              <div
                                key={student._id}
                                onClick={() => openStudentProfile(student)}
                                style={{ ...s.studentCard, opacity: isDone ? 0.58 : 1, borderLeft:`3px solid ${color}44`, cursor:"pointer" }}
                              >
                                <div style={s.studentCardLeft}>
                                  <div style={{ ...s.studentAva, background: sev ? `linear-gradient(135deg,${color}99,${color})` : "linear-gradient(135deg,#A8AECB,#7B7F9E)" }}>
                                    {(student.name || "?").charAt(0).toUpperCase()}
                                  </div>
                                  <div>
                                    <div style={s.studentCardName}>{student.name}</div>
                                    <div style={s.studentCardEmail}>
                                      {student.email}
                                      {student.yearLevel && <span style={{ marginLeft:"6px", fontSize:"10px", fontWeight:700, color:"#7C6FCD", background:"rgba(124,111,205,0.1)", padding:"1px 6px", borderRadius:"99px" }}>{student.yearLevel}</span>}
                                      {student.score > 0 && <span style={{ marginLeft:"4px", fontSize:"10px", fontWeight:700, color: color, background:`${color}18`, padding:"1px 6px", borderRadius:"99px" }}>Score: {student.score}</span>}
                                    </div>
                                  </div>
                                </div>
                                <div style={s.apptStatus}>
                                  <div style={{ marginBottom:"4px" }}>
                                    <span style={{
                                      fontSize:"10px", fontWeight:700, padding:"2px 8px", borderRadius:"99px",
                                      background: `${CASE_STATUS[student.caseStatus || "ACTIVE"].color}18`,
                                      color: CASE_STATUS[student.caseStatus || "ACTIVE"].color,
                                    }}>
                                      Case: {CASE_STATUS[student.caseStatus || "ACTIVE"].label}
                                    </span>
                                  </div>
                                  {student.safetyFlag && (
                                    <div style={{ marginBottom:"4px" }}>
                                      <span style={{ fontSize:"10px", fontWeight:700, padding:"2px 8px", borderRadius:"99px", background:"#FFF0EE", color:"#F87171" }}>
                                        🚩 Safety review
                                      </span>
                                    </div>
                                  )}
                                  {app ? (
                                    app.status === "DONE"
                                      ? <span style={s.stDone}>✓ Session done</span>
                                      : app.status === "MISSED"
                                      ? <span style={{ ...s.stPending, color:"#9CA3AF", background:"#F1F2F6" }}>⚠ Missed</span>
                                      : <span style={{ ...s.stPending, color: app.status === "ONGOING" ? "#5B6BD8" : "#F9A72B", background: app.status === "ONGOING" ? "#EEF0FD" : "#FFF8EC" }}>{statusLabel(app.status)}</span>
                                  ) : <span style={s.stNone}>No appointment</span>}
                                </div>
                                <div style={{ display:"flex", flexDirection:"column", gap:"6px", alignItems:"flex-end" }}>
                                  <div style={s.studentCardActions}>
                                    <button onClick={(e) => { e.stopPropagation(); openChat(student); }} style={s.btnChat}>💬 Chat</button>
                                    {app && !["DONE", "CANCELLED", "MISSED"].includes(app.status) && (
                                      <button onClick={(e) => { e.stopPropagation(); setConfirmCompleteId(confirmCompleteId === app._id ? null : app._id); }} style={s.btnDone}>✓ Done</button>
                                    )}
                                  </div>
                                  {app && confirmCompleteId === app._id && (
                                    <div onClick={(e) => e.stopPropagation()} style={{ display:"flex", alignItems:"center", gap:"8px", background:"#FFF5F5", border:"1.5px solid rgba(248,113,113,0.3)", borderRadius:"10px", padding:"7px 12px" }}>
                                      <span style={{ fontSize:"12px", color:"#F87171", fontWeight:600 }}>Mark as completed?</span>
                                      <button
                                        onClick={() => { handleComplete(app._id); setConfirmCompleteId(null); }}
                                        style={{ padding:"4px 12px", background:"#4ECDC4", color:"#fff", border:"none", borderRadius:"7px", fontSize:"12px", fontWeight:700, cursor:"pointer", fontFamily:"'Poppins',sans-serif" }}
                                      >Yes</button>
                                      <button
                                        onClick={() => setConfirmCompleteId(null)}
                                        style={{ padding:"4px 10px", background:"#F0F2F8", color:"#7B7F9E", border:"none", borderRadius:"7px", fontSize:"12px", fontWeight:600, cursor:"pointer", fontFamily:"'Poppins',sans-serif" }}
                                      >No</button>
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          </>
        )}

        {/* ══════════ ANALYTICS TAB — aggregate data only, no actions ══════════ */}
        {tab === "analytics" && (
          <div style={{ padding: "28px 32px" }}>
            {/* Wellness headline */}
            <div style={{ ...s.card, background:"linear-gradient(135deg,#1E2140 0%,#2D3166 100%)", marginBottom:"20px" }}>
              <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", flexWrap:"wrap", gap:"16px" }}>
                <div>
                  <p style={{ fontSize:"11px", fontWeight:"700", textTransform:"uppercase", letterSpacing:"0.1em", color:"rgba(255,255,255,0.5)", margin:"0 0 6px", fontFamily:"'Poppins',sans-serif" }}>
                    Program Wellness Report
                  </p>
                  <p style={{ fontSize:"28px", fontWeight:"800", color:"#fff", margin:0, fontFamily:"'Poppins',sans-serif", lineHeight:1 }}>
                    {total > 0 ? Math.round(low / total * 100) : 0}% Low Risk
                  </p>
                  <p style={{ fontSize:"13px", color:"rgba(255,255,255,0.55)", margin:"6px 0 0", fontFamily:"'Lato',sans-serif" }}>
                    {low} of {total} students in healthy range · {high > 0 ? `${high} need immediate attention` : "no urgent cases"}
                  </p>
                </div>
                <div style={{ display:"flex", flexWrap:"wrap", rowGap:"14px", gap:"24px" }}>
                  {[
                    { label:"Students",    value: total },
                    { label:"Sessions",    value: Object.keys(appointments).length },
                    // Every appointment a student has ever created — not
                    // deduped per student like Sessions is, so a student who
                    // booked more than once over time counts each time.
                    { label:"Appointments Booked", value: apptList.length },
                    { label:"Mood Entries",value: totalMoods },
                  ].map(item => (
                    <div key={item.label} style={{ textAlign:"center" }}>
                      <div style={{ fontSize:"26px", fontWeight:"800", color:"#fff", fontFamily:"'Poppins',sans-serif", lineHeight:1 }}>{item.value}</div>
                      <div style={{ fontSize:"11px", color:"rgba(255,255,255,0.5)", fontWeight:"600", marginTop:"4px", fontFamily:"'Poppins',sans-serif" }}>{item.label}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Period comparison — descriptive statistics only, no AI/ML;
                every judgment call stays with the Guidance Office. One
                shared filter drives every category card below it. */}
            {(() => {
              const fmtRange = (r) => r ? `${new Date(r.from).toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"})} – ${new Date(r.to).toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"})}` : "";

              // Big, bold number tiles — matches the Session Statistics style
              // elsewhere on this page instead of cramped text rows.
              const Tile = ({ label, value, color = "#2D3047" }) => (
                <div style={s.cmpTile}>
                  <div style={{ ...s.cmpTileValue, color }}>{value}</div>
                  <div style={s.cmpTileLabel}>{label}</div>
                </div>
              );

              const CardHead = ({ icon, color, title }) => (
                <div style={s.cardHeader}>
                  <div style={s.cardTitleRow}>
                    <span style={{ ...s.dot, background:color }} />
                    <h2 style={s.cardTitle}>{icon} {title}</h2>
                  </div>
                </div>
              );

              // Clicking "Custom" doesn't fetch anything until both dates
              // are picked — without this guard the cards would keep
              // showing whatever period was selected before.
              const customIncomplete = anFilterMode === "custom" && (!anFilterFrom || !anFilterTo);

              return (
                <>
                  {/* Same filter as the Overview tab — scopes every card
                      below to a day, month, or year (or all time, or a
                      custom date-to-date range); just totals, no
                      period-over-period comparing. */}
                  <div style={s.ovFilterBar}>
                    <div style={s.ovFilterModeGroup}>
                      {[
                        { key: "all",   label: "All time" },
                        { key: "day",   label: "Day" },
                        { key: "month", label: "Month" },
                        { key: "year",  label: "Year" },
                      ].map(m => (
                        <button
                          key={m.key}
                          onClick={() => setAnFilterMode(m.key)}
                          style={{ ...s.ovFilterModeBtn, ...(anFilterMode === m.key ? s.ovFilterModeBtnActive : {}) }}
                        >
                          {m.label}
                        </button>
                      ))}
                      <button
                        onClick={() => setAnFilterMode("custom")}
                        style={{ ...s.ovFilterModeBtn, ...(anFilterMode === "custom" ? s.ovFilterModeBtnActive : {}) }}
                      >
                        📅 Custom
                      </button>
                    </div>
                    {anFilterMode === "day" && (
                      <input type="date" value={anFilterDay} onChange={e => setAnFilterDay(e.target.value)} style={s.ovFilterInput} />
                    )}
                    {anFilterMode === "month" && (
                      <input type="month" value={anFilterMonth} onChange={e => setAnFilterMonth(e.target.value)} style={s.ovFilterInput} />
                    )}
                    {anFilterMode === "year" && (
                      <input
                        type="number"
                        value={anFilterYear}
                        onChange={e => setAnFilterYear(e.target.value)}
                        min="2000" max="2100"
                        style={{ ...s.ovFilterInput, width: "90px" }}
                      />
                    )}
                    {anFilterMode === "custom" && (
                      <div style={{ display:"flex", alignItems:"center", gap:"6px" }}>
                        <input
                          type="date"
                          value={anFilterFrom}
                          max={anFilterTo || undefined}
                          onChange={e => setAnFilterFrom(e.target.value)}
                          style={s.ovFilterInput}
                        />
                        <span style={{ fontSize:"12px", color:"#A8AECB" }}>to</span>
                        <input
                          type="date"
                          value={anFilterTo}
                          min={anFilterFrom || undefined}
                          onChange={e => setAnFilterTo(e.target.value)}
                          style={s.ovFilterInput}
                        />
                      </div>
                    )}
                    {!comparisonLoading && comparison && !customIncomplete && (
                      <span style={{ fontSize:"11.5px", color:"#A8AECB" }}>
                        {anFilterMode === "all" ? "All-time totals" : <>Totals for {fmtRange(comparison.currentRange)}</>}
                      </span>
                    )}
                    {customIncomplete && (
                      <span style={{ fontSize:"11.5px", color:"#A8AECB" }}>Pick a start and end date</span>
                    )}
                  </div>

                  {customIncomplete ? (
                    <div style={{ ...s.card, marginBottom:"20px" }}>
                      <div style={s.emptyBox}>
                        <span style={{ fontSize:"32px" }}>📅</span>
                        <p style={s.emptyText}>Pick a start and end date above to see totals for that range.</p>
                      </div>
                    </div>
                  ) : comparisonLoading || !comparison ? (
                    <div style={{ ...s.card, marginBottom:"20px" }}>
                      <div style={s.emptyBox}>
                        <span style={{ fontSize:"32px" }}>📊</span>
                        <p style={s.emptyText}>{comparisonLoading ? "Loading comparison…" : "No data yet."}</p>
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* Assessment severity trend */}
                      <div style={{ ...s.card, marginBottom:"20px" }}>
                        <CardHead icon="🧠" color="#F87171" title="Assessment Severity Trend" />
                        <div style={s.cmpTileGrid}>
                          {["HIGH","MEDIUM","LOW"].map(sev => (
                            <Tile key={sev} label={sev} color={SEV_COLOR[sev]} value={comparison.severityTrend.current[sev]} />
                          ))}
                        </div>
                      </div>

                      {/* Most common identified concerns */}
                      <div style={{ ...s.card, marginBottom:"20px" }}>
                        <CardHead icon="🏷️" color="#F9A72B" title="Most Common Concerns" />
                        {comparison.topConcerns.current.length === 0 ? (
                          <div style={s.emptyBox}>
                            <span style={{ fontSize:"32px" }}>🏷️</span>
                            <p style={s.emptyText}>No concerns logged{anFilterMode !== "all" ? " this period" : ""}.</p>
                          </div>
                        ) : (
                          <div style={s.cmpTileGrid}>
                            {comparison.topConcerns.current.map(({ concern, count }) => (
                              <Tile key={concern} label={concern} value={count} />
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Counseling & appointment trends */}
                      <div style={{ ...s.card, marginBottom:"20px" }}>
                        <CardHead icon="📅" color="#5B6BD8" title="Counseling & Appointment Trends" />
                        <div style={s.cmpTileGrid}>
                          <Tile label="Counseling notes logged" color="#5B6BD8" value={comparison.counselingTrend.current.notes} />
                          {[
                            { label:"Appointments booked", key:"booked" },
                            { label:"Completed",            key:"done" },
                            { label:"Missed",               key:"missed" },
                            { label:"Cancelled",            key:"cancelled" },
                          ].map(({ label, key }) => (
                            <Tile key={key} label={label} color="#2D3047" value={comparison.appointmentTrend.current[key]} />
                          ))}
                        </div>
                      </div>

                      {/* Student assessment progress */}
                      <div style={{ ...s.card, marginBottom:"20px" }}>
                        <CardHead icon="📈" color="#38C9B8" title="Student Assessment Progress" />
                        <div style={s.cmpTileGrid}>
                          {[
                            { label:"Improving",  key:"improving",   color:"#38C9B8" },
                            { label:"Worsening",  key:"worsening",   color:"#F87171" },
                            { label:"Unchanged",  key:"unchanged",   color:"#A8AECB" },
                            { label:"First assessment", key:"newBaseline", color:"#5B6BD8" },
                          ].map(({ label, key, color }) => (
                            <Tile key={key} label={label} color={color} value={comparison.assessmentProgress.current[key]} />
                          ))}
                        </div>
                        <p style={{ fontSize:"11px", color:"#A8AECB", marginTop:"14px" }}>
                          Based on each student's latest assessment {anFilterMode === "all" ? "" : "this period "}vs the one immediately before it.
                        </p>
                      </div>

                      {/* Active and resolved cases */}
                      <div style={{ ...s.card, marginBottom:"20px" }}>
                        <CardHead icon="📁" color="#7C6FCD" title="Active & Resolved Cases" />
                        <div style={s.cmpTileGrid}>
                          <Tile label="Cases opened" color="#5B6BD8" value={comparison.casesOpened.current} />
                          <Tile label="Cases resolved" color="#38C9B8" value={comparison.caseEvents.current.resolved} />
                        </div>
                        <div style={{ marginTop:"18px", paddingTop:"14px", borderTop:"1px solid #F0F2F8" }}>
                          <div style={{ fontSize:"11px", fontWeight:700, color:"#A8AECB", marginBottom:"10px", textTransform:"uppercase", letterSpacing:"0.04em" }}>Current caseload snapshot</div>
                          <div style={s.cmpTileGrid}>
                            {Object.entries(CASE_STATUS).map(([key, v]) => (
                              <div key={key} style={s.cmpTile}>
                                <div style={{ ...s.cmpTileValue, color:v.color }}>{comparison.caseStatusNow[key] || 0}</div>
                                <div style={s.cmpTileLabel}>{v.label}</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </>
                  )}
                </>
              );
            })()}

            {/* Risk distribution + Session statistics */}
            <div style={s.twoCol}>
              <div style={s.card}>
                <div style={s.cardHeader}>
                  <div style={s.cardTitleRow}>
                    <span style={{ ...s.dot, background:"#F87171" }} />
                    <h2 style={s.cardTitle}>Risk Distribution</h2>
                  </div>
                  <span style={s.cardSub}>{total} students total</span>
                </div>
                {(() => {
                  const riskRows = [
                    { label:"High Risk",   value:high,   color:"#F87171" },
                    { label:"Medium Risk", value:medium, color:"#F9A72B" },
                    { label:"Low Risk",    value:low,    color:"#38C9B8" },
                  ];
                  const riskPoints = riskRows.map(r => ({
                    y: r.value, color: r.color, emoji: r.label,
                    label: `${r.label}: ${r.value} student${r.value !== 1 ? "s" : ""}`,
                  }));
                  return (
                    <>
                      <TrendChart points={riskPoints} color="#D7DAE8" pointLabels showAverage={false} fullWidth />
                      <div style={s.riskBars}>
                        {riskRows.map(r => (
                          <div key={r.label} style={s.riskLegendRow}>
                            <span style={{ ...s.dot, background:r.color }} />
                            <span style={{ ...s.riskLabel, color:r.color }}>{r.label}</span>
                            <span style={{ ...s.riskCount, color:r.color }}>{r.value} student{r.value !== 1 ? "s" : ""}</span>
                            <span style={s.riskPct}>{total > 0 ? Math.round(r.value/total*100) : 0}%</span>
                          </div>
                        ))}
                      </div>
                    </>
                  );
                })()}
              </div>

              <div style={s.card}>
                <div style={s.cardHeader}>
                  <div style={s.cardTitleRow}>
                    <span style={{ ...s.dot, background:"#7C6FCD" }} />
                    <h2 style={s.cardTitle}>Session Statistics</h2>
                  </div>
                  <span style={s.cardSub}>{completionRate}% completion rate</span>
                </div>
                <div style={s.sessionGrid}>
                  {[
                    { label:"Total",     value:Object.keys(appointments).length, icon:"📋", color:"#5B6BD8" },
                    { label:"Completed", value:done,         icon:"✅", color:"#38C9B8" },
                    { label:"Upcoming",  value:pending,      icon:"⏳", color:"#F9A72B" },
                    { label:"Ongoing",   value:ongoingCount, icon:"🔄", color:"#7C6FCD" },
                  ].map(item => (
                    <div key={item.label} style={{ ...s.sessionCard, borderLeft:`4px solid ${item.color}` }}>
                      <span style={s.sessionIcon}>{item.icon}</span>
                      <div style={{ ...s.sessionValue, color:item.color }}>{item.value}</div>
                      <div style={s.sessionLabel}>{item.label}</div>
                    </div>
                  ))}
                </div>
                <div style={{ marginTop:"16px", paddingTop:"14px", borderTop:"1px solid #F0F2F8" }}>
                  <div style={{ display:"flex", justifyContent:"space-between", marginBottom:"6px" }}>
                    <span style={{ fontSize:"12px", color:"#A8AECB", fontFamily:"'Poppins',sans-serif" }}>Session completion rate</span>
                    <span style={{ fontSize:"12px", fontWeight:"700", color:"#38C9B8", fontFamily:"'Poppins',sans-serif" }}>{completionRate}%</span>
                  </div>
                  <div style={s.progressBar}>
                    <div style={{ ...s.progressFill, width:`${completionRate}%`, background:"linear-gradient(90deg,#38C9B8,#5B6BD8)" }} />
                  </div>
                </div>
              </div>
            </div>

            {/* Mood breakdown — full detail */}
            <div style={s.card}>
              <div style={s.cardHeader}>
                <div style={s.cardTitleRow}>
                  <span style={{ ...s.dot, background:"#5B6BD8" }} />
                  <h2 style={s.cardTitle}>Mood Frequency Breakdown</h2>
                </div>
                <span style={s.cardSub}>{totalMoods} total mood entries</span>
              </div>
              {totalMoods === 0 ? (
                <div style={s.emptyBox}>
                  <span style={{ fontSize:"32px" }}>📊</span>
                  <p style={s.emptyText}>No mood data recorded yet</p>
                </div>
              ) : (
                <>
                  {(() => {
                    const moodPoints = (analytics?.moods || [])
                      .sort((a, b) => b.count - a.count)
                      .map(m => {
                        const meta = MOOD_META[m._id] || { emoji: "❓", color: "#ccc" };
                        const pct = Math.round(m.count / totalMoods * 100);
                        return {
                          y: m.count, color: meta.color, emoji: m._id,
                          label: `${m._id}: ${m.count} entr${m.count !== 1 ? "ies" : "y"} (${pct}%)`,
                        };
                      });
                    return <TrendChart points={moodPoints} color="#D7DAE8" pointLabels showAverage={false} fullWidth />;
                  })()}
                <div style={s.moodFullGrid}>
                  {(analytics?.moods || []).sort((a,b) => b.count - a.count).map(m => {
                    const meta = MOOD_META[m._id] || { emoji:"❓", color:"#ccc" };
                    const pct  = Math.round(m.count / totalMoods * 100);
                    return (
                      <div key={m._id} style={{ ...s.moodFullCard, borderTop:`4px solid ${meta.color}` }}>
                        <span style={s.moodFullEmoji}>{meta.emoji}</span>
                        <div style={{ ...s.moodFullValue, color:meta.color }}>{m.count}</div>
                        <div style={s.moodFullLabel}>{m._id}</div>
                        <div style={s.moodFullPct}>{pct}% of entries</div>
                        <div style={s.moodFullTrack}>
                          <div style={{ ...s.moodFullFill, width:`${pct}%`, background:meta.color }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
                </>
              )}
            </div>

            {/* Students by Year Level — enrollment + stress distribution, joined into one card */}
            <div style={s.card}>
                <div style={s.cardHeader}>
                  <div style={s.cardTitleRow}>
                    <span style={{ ...s.dot, background:"#38C9B8" }} />
                    <h2 style={s.cardTitle}>Students by Year Level</h2>
                  </div>
                  <span style={s.cardSub}>Enrollment & stress distribution</span>
                </div>
                {(() => {
                  const YEARS = ["Grade 11","Grade 12","1st Year","2nd Year","3rd Year","4th Year"];
                  // Fixed categorical order, validated for colorblind-safe
                  // adjacent-pair separation — never cycled or reassigned.
                  const YEAR_COLORS = ["#5B6BD8","#38C9B8","#F87171","#4DABF7","#E09B2D","#7C6FCD"];
                  const totalYr = (analytics.yearLevelBreakdown || []).reduce((s,e) => s + e.count, 0);
                  const yearBars = YEARS.map((yr, i) => {
                    const count = (analytics.yearLevelBreakdown || []).find(e => e._id === yr)?.count || 0;
                    const pct = totalYr > 0 ? Math.round(count / totalYr * 100) : 0;
                    return { label: yr, value: count, sub: `${pct}%`, color: YEAR_COLORS[i] };
                  });
                  return <BarChart points={yearBars} />;
                })()}

                <div style={{ display:"flex", alignItems:"center", gap:"8px", margin:"22px 0 16px" }}>
                  <span style={{ ...s.dot, background:"#F87171" }} />
                  <h3 style={{ fontSize:"14px", fontWeight:"700", color:"#2D3047", fontFamily:"'Poppins',sans-serif", margin:0 }}>Stress Levels by Year</h3>
                  <span style={{ fontSize:"11px", color:"#A8AECB", fontFamily:"'Lato',sans-serif" }}>· Severity distribution per year level</span>
                </div>
                {(() => {
                const YEARS = ["Grade 11","Grade 12","1st Year","2nd Year","3rd Year","4th Year"];
                const rows = YEARS.map(yr => {
                  const find = (sev) => (analytics?.severityByYear || [])
                    .find(e => e._id.year === yr && e._id.severity === sev)?.count || 0;
                  const high = find("HIGH"), medium = find("MEDIUM"), low = find("LOW");
                  return { yr, high, medium, low, total: high + medium + low };
                }).filter(r => r.total > 0);

                if (rows.length === 0) {
                  return (
                    <div style={s.emptyBox}>
                      <span style={{ fontSize:"32px" }}>📊</span>
                      <p style={s.emptyText}>No assessment data yet to break down by year level.</p>
                    </div>
                  );
                }

                const mostStressed = rows.reduce((best, r) => (r.high > (best?.high || 0) ? r : best), null);

                return (
                  <>
                    {mostStressed && mostStressed.high > 0 && (
                      <div style={{ display:"flex", alignItems:"center", gap:"8px", background:"#FFF0EE", border:"1.5px solid rgba(248,113,113,0.3)", borderRadius:"12px", padding:"10px 14px", marginBottom:"18px" }}>
                        <span style={{ fontSize:"16px" }}>⚠️</span>
                        <span style={{ fontSize:"13px", fontWeight:600, color:"#F87171", fontFamily:"'Lato',sans-serif" }}>
                          {mostStressed.yr} has the most high-risk students ({mostStressed.high})
                        </span>
                      </div>
                    )}
                    <div style={{ display:"flex", flexDirection:"column", gap:"16px" }}>
                      {rows.map(r => (
                        <div key={r.yr}>
                          <div style={{ display:"flex", justifyContent:"space-between", marginBottom:"6px" }}>
                            <span style={{ fontSize:"13px", fontWeight:700, color:"#2D3047", fontFamily:"'Poppins',sans-serif" }}>{r.yr}</span>
                            <span style={{ fontSize:"11px", color:"#A8AECB", fontFamily:"'Lato',sans-serif" }}>{r.total} assessed</span>
                          </div>
                          <div style={{ display:"flex", height:"10px", borderRadius:"6px", overflow:"hidden", background:"#E8EAF6" }}>
                            {r.high   > 0 && <div style={{ width:`${r.high   / r.total * 100}%`, background:"#F87171" }} title={`${r.high} HIGH`} />}
                            {r.medium > 0 && <div style={{ width:`${r.medium / r.total * 100}%`, background:"#F9A72B" }} title={`${r.medium} MEDIUM`} />}
                            {r.low    > 0 && <div style={{ width:`${r.low    / r.total * 100}%`, background:"#38C9B8" }} title={`${r.low} LOW`} />}
                          </div>
                          <div style={{ display:"flex", gap:"14px", marginTop:"6px" }}>
                            <span style={{ fontSize:"11px", color:"#F87171", fontWeight:600, fontFamily:"'Lato',sans-serif" }}>🔴 {r.high} High</span>
                            <span style={{ fontSize:"11px", color:"#F9A72B", fontWeight:600, fontFamily:"'Lato',sans-serif" }}>🟡 {r.medium} Medium</span>
                            <span style={{ fontSize:"11px", color:"#38C9B8", fontWeight:600, fontFamily:"'Lato',sans-serif" }}>🟢 {r.low} Low</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                );
              })()}
            </div>

            {/* Appointments by Year — same pattern as Stress Levels by Year,
                but for booking activity instead of severity. */}
            <div style={s.card}>
              <div style={s.cardHeader}>
                <div style={s.cardTitleRow}>
                  <span style={{ ...s.dot, background:"#5B6BD8" }} />
                  <h2 style={s.cardTitle}>Appointments by Year</h2>
                </div>
                <span style={s.cardSub}>Booking activity per year level</span>
              </div>
              {(() => {
                const YEARS = ["Grade 11","Grade 12","1st Year","2nd Year","3rd Year","4th Year"];
                const yearByStudent = new Map(students.map(s => [String(s._id), s.yearLevel]));

                const rows = YEARS.map(yr => {
                  // Cancelled appointments never actually happened, so they're
                  // left out here — same treatment as the schedule calendar.
                  const apptsForYear = apptList.filter(a => {
                    if (!a.studentId || a.status === "CANCELLED") return false;
                    const sid = typeof a.studentId === "object" ? a.studentId._id : a.studentId;
                    return yearByStudent.get(String(sid)) === yr;
                  });
                  const done   = apptsForYear.filter(a => a.status === "DONE").length;
                  const active = apptsForYear.filter(a => a.status === "PENDING" || a.status === "ONGOING").length;
                  const missed = apptsForYear.filter(a => a.status === "MISSED").length;
                  return { yr, done, active, missed, total: done + active + missed };
                }).filter(r => r.total > 0);

                if (rows.length === 0) {
                  return (
                    <div style={s.emptyBox}>
                      <span style={{ fontSize:"32px" }}>📅</span>
                      <p style={s.emptyText}>No appointments booked yet to break down by year level.</p>
                    </div>
                  );
                }

                const busiest = rows.reduce((best, r) => (r.total > (best?.total || 0) ? r : best), null);

                return (
                  <>
                    {busiest && (
                      <div style={{ display:"flex", alignItems:"center", gap:"8px", background:"#EEF0FD", border:"1.5px solid rgba(91,107,216,0.3)", borderRadius:"12px", padding:"10px 14px", marginBottom:"18px" }}>
                        <span style={{ fontSize:"16px" }}>📌</span>
                        <span style={{ fontSize:"13px", fontWeight:600, color:"#5B6BD8", fontFamily:"'Lato',sans-serif" }}>
                          {busiest.yr} has booked the most appointments ({busiest.total})
                        </span>
                      </div>
                    )}
                    <div style={{ display:"flex", flexDirection:"column", gap:"16px" }}>
                      {rows.map(r => (
                        <div key={r.yr}>
                          <div style={{ display:"flex", justifyContent:"space-between", marginBottom:"6px" }}>
                            <span style={{ fontSize:"13px", fontWeight:700, color:"#2D3047", fontFamily:"'Poppins',sans-serif" }}>{r.yr}</span>
                            <span style={{ fontSize:"11px", color:"#A8AECB", fontFamily:"'Lato',sans-serif" }}>{r.total} booked</span>
                          </div>
                          <div style={{ display:"flex", height:"10px", borderRadius:"6px", overflow:"hidden", background:"#E8EAF6" }}>
                            {r.done   > 0 && <div style={{ width:`${r.done   / r.total * 100}%`, background:"#38C9B8" }} title={`${r.done} Completed`} />}
                            {r.active > 0 && <div style={{ width:`${r.active / r.total * 100}%`, background:"#F9A72B" }} title={`${r.active} Active`} />}
                            {r.missed > 0 && <div style={{ width:`${r.missed / r.total * 100}%`, background:"#9CA3AF" }} title={`${r.missed} Missed`} />}
                          </div>
                          <div style={{ display:"flex", gap:"14px", marginTop:"6px" }}>
                            <span style={{ fontSize:"11px", color:"#38C9B8", fontWeight:600, fontFamily:"'Lato',sans-serif" }}>✅ {r.done} Completed</span>
                            <span style={{ fontSize:"11px", color:"#F9A72B", fontWeight:600, fontFamily:"'Lato',sans-serif" }}>⏳ {r.active} Active</span>
                            <span style={{ fontSize:"11px", color:"#9CA3AF", fontWeight:600, fontFamily:"'Lato',sans-serif" }}>⚠ {r.missed} Missed</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                );
              })()}
            </div>

          </div>
        )}

        {/* ══════════ SCHEDULE TAB ══════════ */}
        {tab === "schedule" && (() => {
          const weekDates = getWeekDates(weekOffset);
          const weekStart = weekDates[0].toLocaleDateString("en-US", { month: "short", day: "numeric" });
          const weekEnd   = weekDates[5].toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

          const sameDay = (d, day) =>
            d.getFullYear() === day.getFullYear() &&
            d.getMonth()    === day.getMonth()    &&
            d.getDate()     === day.getDate();

          // Round h:m to nearest :00 or :30 slot value
          const roundToSlot = (h, m) => {
            if (m < 15)  return `${String(h).padStart(2,"0")}:00`;
            if (m < 45)  return `${String(h).padStart(2,"0")}:30`;
            return `${String(h + 1).padStart(2,"0")}:00`; // round up
          };

          const matchesSlot = (d, slot) => {
            // Try local time, then UTC fallback (timezone mismatch guard)
            if (roundToSlot(d.getHours(),    d.getMinutes())    === slot.value) return true;
            if (roundToSlot(d.getUTCHours(), d.getUTCMinutes()) === slot.value) return true;
            return false;
          };

          // Missed appointments still show (greyed out) so a counselor can
          // see a no-show at a glance and reschedule it right from the grid —
          // only cancelled ones (which never actually happened at that slot)
          // are left off.
          const findApptInSlot = (day, slot) =>
            apptList.find(a => {
              if (!a.scheduleDate || a.status === "CANCELLED") return false;
              const d = new Date(a.scheduleDate);
              return sameDay(d, day) && matchesSlot(d, slot);
            });

          const isToday = (d) => d.toDateString() === new Date().toDateString();
          const studentName = (appt) => appt.studentId && typeof appt.studentId === "object" ? (appt.studentId.name || "Student") : "Student";

          // How urgent is an appointment chip
          const chipUrgency = (appt) => {
            if (!appt.scheduleDate || appt.status === "DONE" || appt.status === "MISSED") return null;
            const diffMin = Math.round((new Date(appt.scheduleDate) - new Date()) / 60000);
            if (diffMin < 0 && diffMin > -120) return "overdue";
            if (diffMin >= 0 && diffMin <= 15) return "now";
            if (diffMin > 15 && diffMin <= 60) return "soon";
            return null;
          };

          return (
            <>
              {/* minHeight: 100% (not 100vh) — same fix as the Chat panel:
                  100vh measures the raw viewport instead of this card's
                  actual container, undershooting slightly and letting
                  main's background show through gray below the grid. */}
              <div style={{ ...s.card, margin: 0, borderRadius: 0, minHeight: "100%", boxShadow: "none" }}>
                {/* Week nav header */}
                <div style={s.weekNavBar}>
                  <button onClick={() => setWeekOffset(o => o - 1)} style={s.weekNavBtn}>← Prev</button>
                  <div style={{ textAlign:"center", display:"flex", flexDirection:"column", alignItems:"center", gap:"6px", position:"relative" }}>
                    <div
                      style={{ ...s.weekTitle, cursor:"pointer", display:"inline-flex", alignItems:"center", gap:"6px", padding:"5px 16px", background:"#fff", borderRadius:"99px", border:"1.5px solid rgba(91,107,216,0.18)", boxShadow:"0 2px 8px rgba(91,107,216,0.1)" }}
                      onClick={() => document.getElementById("schedCalPicker").showPicker?.() || document.getElementById("schedCalPicker").click()}
                      title="Jump to date"
                    ><span style={{ fontSize:"14px" }}>📅</span>{weekStart} – {weekEnd}</div>
                    <input id="schedCalPicker" type="date" onChange={e => {
                      if (!e.target.value) return;
                      const picked = new Date(e.target.value + "T00:00:00");
                      const today = new Date(); const d = today.getDay();
                      const todayMon = new Date(today); todayMon.setDate(today.getDate() + (d === 0 ? -6 : 1 - d)); todayMon.setHours(0,0,0,0);
                      const pd = picked.getDay();
                      const pickedMon = new Date(picked); pickedMon.setDate(picked.getDate() + (pd === 0 ? -6 : 1 - pd)); pickedMon.setHours(0,0,0,0);
                      setWeekOffset(Math.round((pickedMon - todayMon) / (7*24*60*60*1000)));
                    }} style={{ position:"absolute", opacity:0, pointerEvents:"none", width:0, height:0 }} />
                    {weekOffset !== 0 && (
                      <button onClick={() => setWeekOffset(0)} style={s.todayPill}>Today</button>
                    )}
                  </div>
                  <button onClick={() => setWeekOffset(o => o + 1)} style={s.weekNavBtn}>Next →</button>
                </div>

                {/* Calendar table */}
                <div style={s.calWrap}>
                  {/* Day headers */}
                  <div style={s.calRow}>
                    <div style={s.calTimeCol} />
                    {weekDates.map((d, i) => (
                      <div key={i} style={{ ...s.calDayHeader, background: isToday(d) ? "rgba(91,107,216,0.08)" : undefined }}>
                        <div style={s.calDayName}>{d.toLocaleDateString("en-US",{ weekday:"short" })}</div>
                        <div style={{ ...s.calDayNum, color: isToday(d) ? "#5B6BD8" : undefined, fontWeight: isToday(d) ? "800" : "600" }}>
                          {d.toLocaleDateString("en-US",{ month:"short", day:"numeric" })}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Slot rows */}
                  {SCHED_SLOTS.map((slot, si) => {
                    if (slot.break) return (
                      <div key="lunch" style={s.lunchRow}>
                        ☕ Lunch Break — 12:00 PM to 1:00 PM
                      </div>
                    );
                    return (
                      <div key={si} style={s.calRow}>
                        <div style={s.calTimeCol}>{slot.label}</div>
                        {weekDates.map((d, di) => {
                          const appt = findApptInSlot(d, slot);
                          return (
                            <div key={di} style={{ ...s.calSlot, background: isToday(d) ? "rgba(91,107,216,0.02)" : undefined }}>
                              {appt && (() => {
                                const urg = chipUrgency(appt);
                                const urgColor = urg === "overdue" ? "#F87171" : urg === "now" ? "#F87171" : urg === "soon" ? "#F9A72B" : null;
                                const missed = appt.status === "MISSED";
                                return (
                                  <div
                                    style={{
                                      ...s.apptChip,
                                      borderLeftColor: missed ? "#9CA3AF" : (SEV_COLOR[appt.severity] || "#5B6BD8"),
                                      opacity: missed ? 0.6 : 1,
                                      boxShadow: urg === "now" ? "0 0 0 2px #F8717155" : urg === "overdue" ? "0 0 0 2px #F8717133" : undefined,
                                    }}
                                    onClick={() => openReschedule(appt)}
                                    title={missed ? "Missed — click to reschedule" : "Click to reschedule"}
                                  >
                                    {urg && (
                                      <div style={{ fontSize: "9px", fontWeight: "700", color: urgColor, marginBottom: "2px", letterSpacing: "0.04em" }}>
                                        {urg === "now" || urg === "overdue" ? "🔴" : "⚡"} {urg.toUpperCase()}
                                      </div>
                                    )}
                                    <div style={s.apptChipName}>{studentName(appt)}</div>
                                    <div style={{ ...s.apptChipMeta, color: missed ? "#9CA3AF" : SEV_COLOR[appt.severity] }}>
                                      {appt.severity}
                                    </div>
                                    <div style={{ ...s.apptChipMeta, color: missed ? "#9CA3AF" : appt.status === "DONE" ? "#38C9B8" : appt.status === "ONGOING" ? "#5B6BD8" : "#F9A72B" }}>
                                      {missed ? "⚠ Missed" : statusLabel(appt.status)}
                                    </div>
                                  </div>
                                );
                              })()}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>

                {apptList.filter(a => a.scheduleDate && a.status !== "CANCELLED").length === 0 && (
                  <div style={s.emptyBox}>
                    <span style={{ fontSize:"32px" }}>📅</span>
                    <p style={s.emptyText}>No appointments scheduled yet</p>
                  </div>
                )}
              </div>

              {/* Reschedule modal */}
              {rescheduleAppt && (
                <div style={s.modalOverlay}>
                  <div style={s.modal}>
                    <h3 style={s.modalTitle}>Reschedule Appointment</h3>
                    <div style={s.modalInfoRow}>
                      <span style={s.modalInfoLabel}>Student</span>
                      <span style={s.modalInfoValue}>{studentName(rescheduleAppt)}</span>
                    </div>
                    <div style={s.modalInfoRow}>
                      <span style={s.modalInfoLabel}>Severity</span>
                      <span style={{ ...s.modalInfoValue, color: SEV_COLOR[rescheduleAppt.severity], fontWeight:"700" }}>
                        {rescheduleAppt.severity}
                      </span>
                    </div>
                    {rescheduleAppt.scheduleDate && (
                      <div style={s.modalInfoRow}>
                        <span style={s.modalInfoLabel}>Current</span>
                        <span style={s.modalInfoValue}>
                          {new Date(rescheduleAppt.scheduleDate).toLocaleString("en-US",{ dateStyle:"medium", timeStyle:"short" })}
                        </span>
                      </div>
                    )}
                    {rescheduleAppt.status === "AWAITING_CONFIRMATION" && (
                      <div style={{ background:"#FFF8EC", border:"1.5px solid rgba(249,167,43,0.3)", borderRadius:"10px", padding:"10px 12px", margin:"10px 0" }}>
                        <div style={{ fontSize:"12.5px", fontWeight:700, color:"#F9A72B", marginBottom:"8px" }}>🕓 Awaiting your confirmation</div>
                        <div style={{ display:"flex", gap:"8px", flexWrap:"wrap" }}>
                          <button
                            onClick={() => { confirmApptRequest(rescheduleAppt._id); setRescheduleAppt(null); }}
                            style={{ ...s.spActionBtnSolid, padding:"6px 14px", fontSize:"12px" }}
                          >
                            ✅ Confirm
                          </button>
                          <button
                            onClick={() => setDecliningApptId(decliningApptId === rescheduleAppt._id ? null : rescheduleAppt._id)}
                            style={{ ...s.spActionBtnOutline, padding:"6px 14px", fontSize:"12px" }}
                          >
                            Decline
                          </button>
                        </div>
                        {decliningApptId === rescheduleAppt._id && (
                          <div style={{ marginTop:"10px", display:"flex", gap:"8px", flexWrap:"wrap" }}>
                            <input
                              type="text" placeholder="Reason (optional)" value={declineReason}
                              onChange={e => setDeclineReason(e.target.value)}
                              style={{ ...s.ovFilterInput, flex:"1 1 160px" }}
                            />
                            <button
                              onClick={() => { declineApptRequest(rescheduleAppt._id); setRescheduleAppt(null); }}
                              style={{ ...s.spActionBtnSolid, background:"#F87171", padding:"6px 14px", fontSize:"12px" }}
                            >
                              Confirm Decline
                            </button>
                          </div>
                        )}
                        <div style={{ fontSize:"11px", color:"#A8AECB", marginTop:"8px" }}>
                          Or set a different date/time below, then Save Schedule to confirm with that new slot.
                        </div>
                      </div>
                    )}
                    {rescheduleAppt.status === "AWAITING_STUDENT_CONFIRMATION" && (
                      <div style={{ background:"#F3F0FF", border:"1.5px solid rgba(124,111,205,0.3)", borderRadius:"10px", padding:"10px 12px", margin:"10px 0" }}>
                        <div style={{ fontSize:"12.5px", fontWeight:700, color:"#7C6FCD" }}>🕓 Waiting on the student</div>
                        <div style={{ fontSize:"11px", color:"#7B7F9E", marginTop:"4px" }}>
                          You already proposed this time — it's now up to the student to confirm or decline it. Setting a different time below will send them a new proposal instead.
                        </div>
                      </div>
                    )}
                    <div style={s.modalGroup}>
                      <label style={s.modalLabel}>New Date <span style={{ color:"#A8AECB", fontWeight:"400" }}>(Mon–Sat only)</span></label>
                      <input
                        type="date"
                        value={rescheduleDate}
                        onChange={e => setRescheduleDate(e.target.value)}
                        style={s.modalInput}
                      />
                    </div>
                    <div style={s.modalGroup}>
                      <label style={s.modalLabel}>Time Slot</label>
                      <select value={rescheduleTime} onChange={e => setRescheduleTime(e.target.value)} style={s.modalInput}>
                        {SCHED_SLOTS.filter(sl => !sl.break && !(
                          rescheduleAppt.severity !== "LOW" && (sl.value === "11:30" || sl.value === "15:30")
                        )).map(sl => (
                          <option key={sl.value} value={sl.value}>{sl.label}</option>
                        ))}
                      </select>
                    </div>
                    {rescheduleErr && <div style={{ color:"#F87171", fontSize:"13px", fontWeight:600, textAlign:"center", marginTop:"10px" }}>{rescheduleErr}</div>}
                    <div style={{ display:"flex", gap:"10px", marginTop:"14px", flexWrap:"wrap" }}>
                      <button onClick={handleReschedule} disabled={rescheduling} style={s.modalSaveBtn}>
                        {rescheduling ? "Saving…" : "Save Schedule"}
                      </button>
                      <button onClick={() => { setRescheduleAppt(null); setRescheduleErr(""); }} style={s.modalCancelBtn}>Cancel</button>
                    </div>
                  </div>
                </div>
              )}
            </>
          );
        })()}

        {/* ══════════ CHAT TAB — inline messenger ══════════ */}
        {tab === "chat" && (() => {
          const counselorId     = localStorage.getItem("userId");
          const filteredConvs   = conversations.filter(c =>
            c.studentName.toLowerCase().includes(chatSearch.toLowerCase())
          );

          return (
            <div style={s.messengerWrap}>

              {/* ── Left: conversation list ── */}
              <div style={s.messengerSidebar}>
                <div style={s.msHeader}>
                  <span style={s.msHeaderTitle}>💬 Recent Chats</span>
                  <span style={{ ...s.pill, background:"#EEF0FD", color:"#5B6BD8", fontSize:"11px" }}>
                    {conversations.length}
                  </span>
                </div>

                {/* Search */}
                <div style={s.msSrchWrap}>
                  <span style={s.msSrchIcon}>🔍</span>
                  <input
                    value={chatSearch}
                    onChange={e => setChatSearch(e.target.value)}
                    placeholder="Search conversations…"
                    style={s.msSrchInput}
                  />
                </div>

                {/* Conversation rows */}
                <div style={s.msConvList}>
                  {filteredConvs.length === 0 ? (
                    <div style={s.msEmpty}>
                      <span style={{ fontSize:"32px" }}>💬</span>
                      <p style={s.msEmptyText}>No conversations yet</p>
                    </div>
                  ) : filteredConvs.map(conv => {
                    const isActive = String(chatRoom) === String(conv.roomId);
                    const sev      = students.find(st => String(st._id) === String(conv.roomId))?.severity;
                    return (
                      <div
                        key={conv.roomId}
                        onClick={() => selectConversation(conv)}
                        style={{
                          ...s.msConvRow,
                          background:  isActive ? "#EEF0FD" : "#fff",
                          borderLeft:  isActive ? "3px solid #5B6BD8" : "3px solid transparent",
                        }}
                      >
                        <div style={{
                          ...s.msConvAva,
                          background: sev ? `linear-gradient(135deg,${SEV_COLOR[sev]}99,${SEV_COLOR[sev]})` : "linear-gradient(135deg,#5B6BD8,#7C6FCD)",
                        }}>
                          {conv.studentName?.[0]?.toUpperCase() || "?"}
                        </div>
                        <div style={s.msConvInfo}>
                          <div style={s.msConvTop}>
                            <span style={s.msConvName}>{conv.studentName}</span>
                            <span style={s.msConvTime}>{chatFormatTime(conv.lastAt)}</span>
                          </div>
                          <div style={s.msConvBottom}>
                            <span style={s.msConvPreview}>
                              {String(conv.lastSenderId) === String(counselorId) ? "You: " : ""}
                              {conv.lastMessage
                                ? (conv.lastMessage.length > 34 ? conv.lastMessage.slice(0, 34) + "…" : conv.lastMessage)
                                : "No messages yet"}
                            </span>
                            {conv.unread > 0 && (
                              <span style={s.msUnread}>{conv.unread}</span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* ── Right: chat pane ── */}
              <div style={s.msChatPane}>
                {!chatRoom ? (
                  <div style={s.msNoneSelected}>
                    <span style={{ fontSize:"56px" }}>💬</span>
                    <div style={s.msNoneTitle}>Select a conversation</div>
                    <div style={s.msNoneSub}>Choose a student from the list to start chatting</div>
                  </div>
                ) : (
                  <>
                    {/* Chat header */}
                    <div style={s.msChatHeader}>
                      <div style={{ display:"flex", alignItems:"center", gap:"12px" }}>
                        {(() => {
                          const sev = students.find(st => String(st._id) === String(chatRoom))?.severity;
                          return (
                            <div style={{
                              ...s.msChatAva,
                              background: sev ? `linear-gradient(135deg,${SEV_COLOR[sev]}99,${SEV_COLOR[sev]})` : "linear-gradient(135deg,#5B6BD8,#7C6FCD)",
                            }}>
                              {chatStudent?.name?.[0]?.toUpperCase() || "?"}
                            </div>
                          );
                        })()}
                        <div>
                          <div style={s.msChatName}>{chatStudent?.name || "Student"}</div>
                          <div style={s.msChatSub}>
                            {chatTyping ? (
                              <span style={{ color:"#5B6BD8" }}>typing…</span>
                            ) : isStudentOnline(chatRoom) ? (
                              <span>● Online</span>
                            ) : (
                              <span style={{ color:"rgba(255,255,255,0.5)" }}>Offline</span>
                            )}
                          </div>
                        </div>
                      </div>
                      {(() => {
                        const sev = students.find(st => String(st._id) === String(chatRoom))?.severity;
                        return sev ? (
                          <span style={{ ...s.sevBadge, background:SEV_BG[sev], color:SEV_COLOR[sev], border:`1.5px solid ${SEV_COLOR[sev]}55` }}>
                            {sev === "HIGH" ? "🔴" : sev === "MEDIUM" ? "🟡" : "🟢"} {sev}
                          </span>
                        ) : null;
                      })()}
                    </div>

                    {/* Messages */}
                    <div style={s.msMsgs}>
                      {chatMessages.length === 0 && (
                        <div style={s.msNoMsgs}>
                          <span style={{ fontSize:"40px" }}>💬</span>
                          <p style={{ color:"#A8AECB", fontSize:"14px", margin:0, fontFamily:"'Poppins',sans-serif" }}>
                            No messages yet. Start the conversation!
                          </p>
                        </div>
                      )}
                      {chatMessages.map((msg, i) => {
                        const isSystem = msg.senderId === "system";
                        // Automated chatbot notices (missed-schedule / reschedule
                        // prompts) read from the office side of the conversation,
                        // so they sit on the counselor's side like a sent message —
                        // just labeled "Chatbot" so they're not mistaken for
                        // something the counselor typed themselves.
                        const isMe   = isSystem || String(msg.senderId) === String(counselorId);
                        const isLast = i === chatMessages.length - 1;
                        // Messenger-style grouping: consecutive messages from
                        // the same sender sit closer together.
                        const nextMsg = chatMessages[i + 1];
                        const groupedWithNext = nextMsg && String(nextMsg.senderId) === String(msg.senderId);
                        return (
                          <div key={i} style={{ display:"flex", justifyContent: isMe ? "flex-end" : "flex-start", marginBottom: groupedWithNext ? "3px" : "6px", alignItems:"flex-end", gap:"8px" }}>
                            {!isMe && (
                              <div style={s.msMsgAva}>
                                {chatStudent?.name?.[0]?.toUpperCase() || "🎓"}
                              </div>
                            )}
                            <div style={{ display:"flex", flexDirection:"column", alignItems: isMe ? "flex-end" : "flex-start", maxWidth:"78%" }}>
                              {isSystem && (
                                <span style={{ fontSize:"11px", fontWeight:700, color:"#A8AECB", margin:"0 4px 3px", fontFamily:"'Poppins',sans-serif" }}>
                                  🤖 Chatbot
                                </span>
                              )}
                              <div style={isMe ? s.msMyBubble : s.msTheirBubble}>
                                <span style={s.msMsgText}>{msg.message}</span>
                                <div style={s.msMsgMeta}>
                                  <span>{chatFormatTime(msg.createdAt)}</span>
                                </div>
                              </div>
                              {isMe && isLast && (
                                <div style={{ fontSize:"11px", color:"#A8AECB", textAlign:"right", marginTop:"3px", marginRight:"4px" }}>
                                  {msg.seen
                                    ? `Seen ${formatRelativeTime(msg.seenAt || msg.createdAt)}`
                                    : `Sent ${formatRelativeTime(msg.createdAt)}`}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                      {chatTyping && (
                        <div style={{ display:"flex", alignItems:"flex-end", gap:"8px", marginBottom:"6px" }}>
                          <div style={s.msMsgAva}>{chatStudent?.name?.[0]?.toUpperCase() || "🎓"}</div>
                          <div style={s.msTypingBubble}>
                            <span style={{ ...s.msDot, animationDelay:"0ms" }} />
                            <span style={{ ...s.msDot, animationDelay:"180ms" }} />
                            <span style={{ ...s.msDot, animationDelay:"360ms" }} />
                          </div>
                        </div>
                      )}
                      <div ref={chatEndRef} />
                    </div>

                    {/* Input bar */}
                    <div style={s.msInputBar}>
                      <input
                        value={chatInput}
                        onChange={handleChatTyping}
                        onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendChatMessage(); } }}
                        placeholder="Type a message…"
                        style={s.msInput}
                      />
                      <button
                        onClick={sendChatMessage}
                        style={{ ...s.msSendBtn, opacity: chatInput.trim() ? 1 : 0.5 }}
                      >➤</button>
                    </div>
                  </>
                )}
              </div>

            </div>
          );
        })()}
      </main>

      {/* ══════════ STUDENT PROFILE PANEL ══════════ */}
      {profileStudent && (() => {
        const studentAppts = apptList
          .filter(a => {
            const sid = a.studentId && (typeof a.studentId === "object" ? a.studentId._id : a.studentId);
            return String(sid) === String(profileStudent._id);
          })
          .sort((a, b) => new Date(b.scheduleDate || b.createdAt) - new Date(a.scheduleDate || a.createdAt));
        const assessments = profileData?.assessments || []; // newest-first (from API)
        const moods        = profileData?.moods || [];
        const notes         = profileData?.notes || [];
        const caseStatus     = profileData?.caseStatus || "ACTIVE";
        const student         = profileData?.student || null;
        const fmtDate = (d) => new Date(d).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
        const fmtDay  = (d) => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

        const assessmentsAsc = [...assessments].reverse(); // oldest-first, for charts

        // Assessments taken before the PHQ-9/GAD-7 split existed only have
        // the old combined score — skip those here rather than charting NaN.
        const phq9Points = assessmentsAsc.filter(a => Number.isFinite(a.phq9Score)).map(a => ({
          x: new Date(a.createdAt), y: a.phq9Score,
          label: `PHQ-9: ${a.phq9Score} (${CLINICAL_LABEL[a.phq9Severity] || a.phq9Severity})`,
          color: a.phq9Item9Flag ? "#F87171" : undefined,
        }));
        const gad7Points = assessmentsAsc.filter(a => Number.isFinite(a.gad7Score)).map(a => ({
          x: new Date(a.createdAt), y: a.gad7Score,
          label: `GAD-7: ${a.gad7Score} (${CLINICAL_LABEL[a.gad7Severity] || a.gad7Severity})`,
        }));
        const moodPoints = [...moods].reverse().map(m => ({
          x: new Date(m.createdAt), y: MOOD_WELLBEING[m.mood] || 2,
          label: m.mood, emoji: MOOD_META[m.mood]?.emoji || "",
        }));

        // Continuous monitoring: initial vs previous vs current assessment.
        const initialAssessment  = assessmentsAsc[0] || null;
        const currentAssessment  = assessments[0] || null;
        const previousAssessment = assessments[1] || null;
        const latestSafetyFlag   = !!(currentAssessment && currentAssessment.phq9Item9Flag);

        // Merges assessment + counseling/intervention history into one
        // chronological progress trail, newest first.
        const timelineItems = [
          ...assessments.map(a => ({ type: "assessment", date: a.createdAt, data: a })),
          ...notes.map(n => ({ type: "note", date: n.createdAt, data: n })),
        ].sort((a, b) => new Date(b.date) - new Date(a.date));

        return (
          <div style={s.modalOverlay} onClick={closeStudentProfile}>
            <div style={s.spPanel} onClick={(e) => e.stopPropagation()}>
              <div style={s.spHeader}>
                <div style={{ display:"flex", alignItems:"center", gap:"12px" }}>
                  <div style={{ ...s.studentAva, width:"48px", height:"48px", fontSize:"18px", background: profileStudent.severity ? `linear-gradient(135deg,${SEV_COLOR[profileStudent.severity]}99,${SEV_COLOR[profileStudent.severity]})` : "linear-gradient(135deg,#A8AECB,#7B7F9E)" }}>
                    {(profileStudent.name || "?").charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <h3 style={{ margin:0, fontSize:"18px", fontWeight:"800", color:"#2D3047", fontFamily:"'Poppins',sans-serif" }}>{profileStudent.name}</h3>
                    <p style={{ margin:"2px 0 0", fontSize:"13px", color:"#7B7F9E" }}>
                      {profileStudent.email}
                      {profileStudent.yearLevel && <span style={{ marginLeft:"8px", fontSize:"10px", fontWeight:700, color:"#7C6FCD", background:"rgba(124,111,205,0.1)", padding:"2px 7px", borderRadius:"99px" }}>{profileStudent.yearLevel}</span>}
                    </p>
                  </div>
                </div>
                <button onClick={closeStudentProfile} style={s.notifClose}>✕</button>
              </div>

              {profileLoading ? (
                <div style={{ padding:"40px 0", textAlign:"center", color:"#A8AECB" }}>Loading profile…</div>
              ) : (
                <div style={s.spBody}>
                  {/* Current status */}
                  <div style={s.spSectionTitle}>Current Status</div>

                  {latestSafetyFlag && (
                    <div style={s.safetyBanner}>
                      🚩 <strong>Safety review:</strong> the most recent PHQ-9 had a positive response on item 9 (thoughts of self-harm) — please follow up with the student directly.
                    </div>
                  )}

                  <div style={{ display:"flex", gap:"10px", flexWrap:"wrap", marginBottom:"14px" }}>
                    <div style={{ ...s.pill, background: `${CASE_STATUS[caseStatus].color}18`, color: CASE_STATUS[caseStatus].color, fontWeight:700 }}>
                      Case: {CASE_STATUS[caseStatus].label}
                    </div>
                    <div style={{ ...s.pill, background: profileStudent.severity ? `${SEV_COLOR[profileStudent.severity]}18` : "#F1F2F6", color: profileStudent.severity ? SEV_COLOR[profileStudent.severity] : "#A8AECB", fontWeight:700 }}>
                      {profileStudent.severity || "No assessment"} risk
                    </div>
                    {currentAssessment && (
                      <>
                        <div style={{ ...s.pill, background:"#EEF0FD", color:"#5B6BD8", fontWeight:700 }}>PHQ-9: {Number.isFinite(currentAssessment.phq9Score) ? currentAssessment.phq9Score : "—"}</div>
                        <div style={{ ...s.pill, background:"#F3EEFD", color:"#7C6FCD", fontWeight:700 }}>GAD-7: {Number.isFinite(currentAssessment.gad7Score) ? currentAssessment.gad7Score : "—"}</div>
                      </>
                    )}
                    <div style={{ ...s.pill, background:"#F0F2F8", color:"#7B7F9E", fontWeight:700 }}>
                      Joined {new Date(profileStudent.createdAt).toLocaleDateString("en-US", { month:"short", day:"numeric", year:"numeric" })}
                    </div>
                  </div>

                  <div style={{ display:"flex", gap:"8px", flexWrap:"wrap", alignItems:"center", marginBottom:"20px" }}>
                    {student?.followUpRequested ? (
                      <span style={{ ...s.pill, background:"#FFF8EC", color:"#F9A72B", fontWeight:700 }}>
                        ⏳ Follow-up requested{student.followUpRequestedAt ? ` · ${fmtDay(student.followUpRequestedAt)}` : ""}
                      </span>
                    ) : (
                      <button onClick={requestFollowup} disabled={requestingFollowup} style={s.spActionBtnOutline}>
                        {requestingFollowup ? "Requesting…" : "📋 Request follow-up assessment"}
                      </button>
                    )}

                    {caseStatus !== "RESOLVED" && !showResolveConfirm && (
                      <button onClick={() => setShowResolveConfirm(true)} style={s.spActionBtnOutline}>
                        ✓ Resolve case
                      </button>
                    )}
                  </div>

                  {showResolveConfirm && (
                    <div style={s.spResolveConfirm}>
                      <input
                        value={resolveReason}
                        onChange={e => setResolveReason(e.target.value)}
                        placeholder="Reason for resolving (optional)…"
                        style={{ ...s.spNoteInput, display:"block", width:"100%", minHeight:"36px", fontSize:"12.5px" }}
                      />
                      <div style={{ display:"flex", gap:"8px", marginTop:"8px" }}>
                        <button onClick={resolveCase} disabled={resolvingCase} style={s.spActionBtnSolid}>
                          {resolvingCase ? "Resolving…" : "Confirm resolve"}
                        </button>
                        <button onClick={() => { setShowResolveConfirm(false); setResolveReason(""); }} style={s.spActionBtnGhost}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Counselor notes — private commentary to track sessions */}
                  <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:"10px" }}>
                    <div style={{ ...s.spSectionTitle, marginBottom:0 }}>Counselor Notes ({notes.length})</div>
                    {notes.length > 0 && (
                      <button onClick={() => setShowNotesHistory(v => !v)} style={s.spToggleBtn}>
                        {showNotesHistory ? "Hide history ▲" : "Show history ▼"}
                      </button>
                    )}
                  </div>
                  <div style={s.spNoteForm}>
                    <div style={{ fontSize:"11px", fontWeight:700, color:"#7B7F9E", marginBottom:"6px" }}>Identified concerns</div>
                    <div style={{ display:"flex", gap:"6px", flexWrap:"wrap", marginBottom:"10px" }}>
                      {CONCERN_OPTIONS.map(c => (
                        <button
                          key={c}
                          onClick={() => toggleNoteConcern(c)}
                          style={{
                            ...s.concernChip,
                            background: noteConcerns.includes(c) ? "#5B6BD8" : "#F0F2F8",
                            color:      noteConcerns.includes(c) ? "#fff" : "#7B7F9E",
                          }}
                        >
                          {c}
                        </button>
                      ))}
                    </div>

                    <textarea
                      value={noteText}
                      onChange={e => setNoteText(e.target.value)}
                      placeholder="Post-session notes — what was discussed/observed…"
                      rows={3}
                      style={{ ...s.spNoteInput, display:"block", width:"100%" }}
                    />

                    <textarea
                      value={noteInterventions}
                      onChange={e => setNoteInterventions(e.target.value)}
                      placeholder="Interventions provided…"
                      rows={3}
                      style={{ ...s.spNoteInput, display:"block", width:"100%", marginTop:"10px" }}
                    />

                    <div style={{ display:"flex", gap:"8px", marginTop:"8px", flexWrap:"wrap" }}>
                      <input
                        value={noteNextAction}
                        onChange={e => setNoteNextAction(e.target.value)}
                        placeholder="Recommended next action…"
                        style={{ ...s.spNoteInput, flex:"1 1 180px", minHeight:"38px" }}
                      />
                      <input
                        type="date"
                        value={noteFollowUpDate}
                        onChange={e => setNoteFollowUpDate(e.target.value)}
                        style={{ ...s.spNoteInput, flex:"0 0 150px", minHeight:"38px" }}
                      />
                      <select
                        value={noteCaseStatus}
                        onChange={e => setNoteCaseStatus(e.target.value)}
                        style={{ ...s.spNoteInput, flex:"0 0 160px", minHeight:"38px" }}
                      >
                        {Object.entries(CASE_STATUS).map(([key, v]) => (
                          <option key={key} value={key}>{v.label}</option>
                        ))}
                      </select>
                    </div>

                    <button
                      onClick={submitStudentNote}
                      disabled={!noteText.trim() || noteSubmitting}
                      style={{ ...s.spAddNoteBtn, opacity: (!noteText.trim() || noteSubmitting) ? 0.5 : 1 }}
                    >
                      {noteSubmitting ? "Saving…" : "Add note"}
                    </button>
                  </div>

                  {notes.length === 0 ? (
                    <p style={s.spEmptyText}>No notes yet — add one to start tracking this student's sessions.</p>
                  ) : !showNotesHistory ? (
                    <p style={{ ...s.spEmptyText, marginBottom:"20px" }}>
                      {notes.length} past {notes.length === 1 ? "entry" : "entries"} hidden — click "Show history" to view.
                    </p>
                  ) : (
                    <div style={{ marginBottom:"20px" }}>
                      {notes.map(n => (
                        <div key={n._id} style={{ ...s.spRow, alignItems:"flex-start", flexDirection:"column", gap:"6px" }}>
                          <div style={{ display:"flex", alignItems:"center", gap:"6px", flexWrap:"wrap" }}>
                            <span style={{ ...s.pill, fontSize:"10px", background:`${CASE_STATUS[n.caseStatus || "ACTIVE"].color}18`, color:CASE_STATUS[n.caseStatus || "ACTIVE"].color, fontWeight:700 }}>
                              {CASE_STATUS[n.caseStatus || "ACTIVE"].label}
                            </span>
                            {n.concerns && n.concerns.length > 0 ? n.concerns.map(c => (
                              <span key={c} style={{ ...s.pill, fontSize:"10px", background:"#F0F2F8", color:"#7B7F9E" }}>{c}</span>
                            )) : (
                              <span style={{ ...s.pill, fontSize:"10px", background:"#F8F9FB", color:"#C3C7D9", fontStyle:"italic" }}>No concern logged</span>
                            )}
                          </div>
                          <div style={{ fontSize:"12.5px", color:"#2D3047" }}>{n.text}</div>
                          {n.interventions && (
                            <div style={{ fontSize:"12px", color:"#5B6BD8" }}><strong>Interventions:</strong> {n.interventions}</div>
                          )}
                          {n.nextAction && (
                            <div style={{ fontSize:"12px", color:"#7B7F9E" }}>
                              <strong>Next action:</strong> {n.nextAction}
                              {n.followUpDate && <> · follow-up {fmtDay(n.followUpDate)}</>}
                            </div>
                          )}
                          <div style={{ fontSize:"10px", color:"#A8AECB" }}>
                            {n.counselorId?.name || "Counselor"} · {fmtDate(n.createdAt)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Appointment history */}
                  <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:"10px" }}>
                    <div style={{ ...s.spSectionTitle, marginBottom:0 }}>Appointment History ({studentAppts.length})</div>
                    {studentAppts.length > 0 && (
                      <button onClick={() => setShowApptHistory(v => !v)} style={s.spToggleBtn}>
                        {showApptHistory ? "Hide history ▲" : "Show history ▼"}
                      </button>
                    )}
                  </div>
                  {studentAppts.length === 0 ? (
                    <p style={s.spEmptyText}>No appointments yet.</p>
                  ) : !showApptHistory ? (
                    <p style={{ ...s.spEmptyText, marginBottom:"20px" }}>
                      {studentAppts.length} past {studentAppts.length === 1 ? "entry" : "entries"} hidden — click "Show history" to view.
                    </p>
                  ) : (
                    <div style={{ marginBottom:"20px" }}>
                      {studentAppts.map(a => (
                        <div key={a._id} style={s.spRow}>
                          <div>
                            <div style={{ fontSize:"13px", fontWeight:700, color:"#2D3047" }}>
                              {a.scheduleDate ? fmtDate(a.scheduleDate) : "Not scheduled"}
                            </div>
                            <div style={{ fontSize:"11px", color:"#A8AECB" }}>
                              {(a.durationMinutes || 30)} min · {a.severity || "—"} severity
                            </div>
                          </div>
                          <span style={{
                            ...s.pill, fontSize:"11px",
                            background: a.status === "DONE" ? "#E6FAF7" : a.status === "MISSED" ? "#F1F2F6" : a.status === "CANCELLED" ? "#FFF0EE" : a.status === "ONGOING" ? "#EEF0FD" : "#FFF8EC",
                            color:      a.status === "DONE" ? "#38C9B8" : a.status === "MISSED" ? "#9CA3AF" : a.status === "CANCELLED" ? "#F97B6B" : a.status === "ONGOING" ? "#5B6BD8" : "#F9A72B",
                          }}>
                            {statusLabel(a.status)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Assessment history */}
                  <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:"10px" }}>
                    <div style={{ ...s.spSectionTitle, marginBottom:0 }}>Assessment History ({assessments.length})</div>
                    {assessments.length > 0 && (
                      <button onClick={() => setShowAssessHistory(v => !v)} style={s.spToggleBtn}>
                        {showAssessHistory ? "Hide history ▲" : "Show history ▼"}
                      </button>
                    )}
                  </div>
                  {assessments.length === 0 ? (
                    <p style={s.spEmptyText}>No assessments taken yet.</p>
                  ) : (
                    <div style={{ marginBottom:"20px" }}>
                      {/* Initial vs previous vs current */}
                      <div style={s.compareGrid}>
                        {[
                          { key:"initial",  label:"Initial",  a:initialAssessment, prev:null },
                          { key:"previous", label:"Previous", a:previousAssessment, prev:null },
                          { key:"current",  label:"Current",  a:currentAssessment, prev:previousAssessment },
                        ].map(({ key, label, a, prev }) => (
                          <div key={key} style={s.compareCol}>
                            <div style={s.compareLabel}>{label}</div>
                            {a ? (
                              <>
                                <div style={s.compareDate}>{fmtDay(a.createdAt)}</div>
                                <div style={s.compareRow}>
                                  <span style={s.compareMetric}>PHQ-9</span>
                                  <span style={{ fontSize:"12px", fontWeight:700, color: CLINICAL_COLOR[a.phq9Severity] || "#C5C9DD" }}>
                                    {Number.isFinite(a.phq9Score) ? a.phq9Score : "—"}
                                    {prev && Number.isFinite(a.phq9Score) && Number.isFinite(prev.phq9Score) && a.phq9Score !== prev.phq9Score && (
                                      <span style={{ marginLeft:"4px", color: a.phq9Score > prev.phq9Score ? "#F87171" : "#38C9B8" }}>
                                        {a.phq9Score > prev.phq9Score ? "▲" : "▼"}
                                      </span>
                                    )}
                                  </span>
                                </div>
                                <div style={s.compareRow}>
                                  <span style={s.compareMetric}>GAD-7</span>
                                  <span style={{ fontSize:"12px", fontWeight:700, color: CLINICAL_COLOR[a.gad7Severity] || "#C5C9DD" }}>
                                    {Number.isFinite(a.gad7Score) ? a.gad7Score : "—"}
                                    {prev && Number.isFinite(a.gad7Score) && Number.isFinite(prev.gad7Score) && a.gad7Score !== prev.gad7Score && (
                                      <span style={{ marginLeft:"4px", color: a.gad7Score > prev.gad7Score ? "#F87171" : "#38C9B8" }}>
                                        {a.gad7Score > prev.gad7Score ? "▲" : "▼"}
                                      </span>
                                    )}
                                  </span>
                                </div>
                                {a.phq9Item9Flag && (
                                  <div style={{ marginTop:"4px", fontSize:"10px", fontWeight:700, color:"#F87171" }}>🚩 Safety flag</div>
                                )}
                              </>
                            ) : <div style={s.compareEmpty}>No data</div>}
                          </div>
                        ))}
                      </div>

                      {phq9Points.length >= 1 && (
                        <>
                          <div style={{ fontSize:"11px", fontWeight:700, color:"#5B6BD8", marginBottom:"4px" }}>PHQ-9 (Depression)</div>
                          <TrendChart points={phq9Points} color="#5B6BD8" />
                        </>
                      )}
                      {gad7Points.length >= 1 && (
                        <>
                          <div style={{ fontSize:"11px", fontWeight:700, color:"#7C6FCD", marginBottom:"4px" }}>GAD-7 (Anxiety)</div>
                          <TrendChart points={gad7Points} color="#7C6FCD" />
                        </>
                      )}

                      {!showAssessHistory ? (
                        <p style={s.spEmptyText}>
                          {assessments.length} past {assessments.length === 1 ? "entry" : "entries"} hidden — click "Show history" to view.
                        </p>
                      ) : assessments.map(a => (
                        <div key={a._id} style={s.spRow}>
                          <div>
                            <div style={{ fontSize:"13px", fontWeight:700, color:"#2D3047" }}>
                              {fmtDate(a.createdAt)}
                              {a.phq9Item9Flag && (
                                <span style={{ marginLeft:"8px", fontSize:"10px", fontWeight:700, color:"#F87171", background:"#FFF0EE", padding:"2px 7px", borderRadius:"99px" }}>
                                  🚩 Safety flag
                                </span>
                              )}
                            </div>
                            <div style={{ fontSize:"11px", color:"#A8AECB" }}>
                              PHQ-9: {Number.isFinite(a.phq9Score) ? a.phq9Score : "—"} ({CLINICAL_LABEL[a.phq9Severity] || a.phq9Severity || "n/a"}) · GAD-7: {Number.isFinite(a.gad7Score) ? a.gad7Score : "—"} ({CLINICAL_LABEL[a.gad7Severity] || a.gad7Severity || "n/a"})
                            </div>
                          </div>
                          <span style={{ ...s.pill, fontSize:"11px", background:`${SEV_COLOR[a.severity]}18`, color: SEV_COLOR[a.severity], fontWeight:700 }}>
                            {a.severity} · {a.score}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Progress timeline — assessment progress alongside counseling/intervention history */}
                  <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:"10px" }}>
                    <div style={{ ...s.spSectionTitle, marginBottom:0 }}>Progress Timeline ({timelineItems.length})</div>
                    {timelineItems.length > 0 && (
                      <button onClick={() => setShowProgressTimeline(v => !v)} style={s.spToggleBtn}>
                        {showProgressTimeline ? "Hide history ▲" : "Show history ▼"}
                      </button>
                    )}
                  </div>
                  {timelineItems.length === 0 ? (
                    <p style={s.spEmptyText}>No assessment or counseling activity yet.</p>
                  ) : !showProgressTimeline ? (
                    <p style={{ ...s.spEmptyText, marginBottom:"20px" }}>
                      {timelineItems.length} past {timelineItems.length === 1 ? "entry" : "entries"} hidden — click "Show history" to view.
                    </p>
                  ) : (
                    <div style={{ marginBottom:"20px" }}>
                      {timelineItems.map((item, i) => item.type === "assessment" ? (
                        <div key={`a-${item.data._id}`} style={s.timelineItem}>
                          <div style={{ ...s.timelineDot, background:`${SEV_COLOR[item.data.severity]}18` }}>🧠</div>
                          <div>
                            <div style={{ fontSize:"12.5px", fontWeight:700, color:"#2D3047" }}>
                              Assessment · PHQ-9 {Number.isFinite(item.data.phq9Score) ? item.data.phq9Score : "—"}, GAD-7 {Number.isFinite(item.data.gad7Score) ? item.data.gad7Score : "—"}
                              {item.data.phq9Item9Flag && <span style={{ marginLeft:"6px", color:"#F87171" }}>🚩</span>}
                            </div>
                            <div style={{ fontSize:"10.5px", color:"#A8AECB" }}>{fmtDate(item.date)}</div>
                          </div>
                        </div>
                      ) : (
                        <div key={`n-${item.data._id}`} style={s.timelineItem}>
                          <div style={{ ...s.timelineDot, background:`${CASE_STATUS[item.data.caseStatus || "ACTIVE"].color}18` }}>💬</div>
                          <div>
                            <div style={{ fontSize:"12.5px", fontWeight:700, color:"#2D3047" }}>
                              Counseling note — {CASE_STATUS[item.data.caseStatus || "ACTIVE"].label}
                            </div>
                            {item.data.concerns && item.data.concerns.length > 0 && (
                              <div style={{ display:"flex", gap:"4px", flexWrap:"wrap", marginTop:"3px" }}>
                                {item.data.concerns.map(c => (
                                  <span key={c} style={{ ...s.pill, fontSize:"9.5px", background:"#F0F2F8", color:"#7B7F9E" }}>{c}</span>
                                ))}
                              </div>
                            )}
                            <div style={{ fontSize:"12px", color:"#2D3047", marginTop:"2px" }}>{item.data.text}</div>
                            {item.data.interventions && (
                              <div style={{ fontSize:"11.5px", color:"#5B6BD8", marginTop:"2px" }}><strong>Interventions:</strong> {item.data.interventions}</div>
                            )}
                            <div style={{ fontSize:"10.5px", color:"#A8AECB", marginTop:"2px" }}>{fmtDate(item.date)}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Mood history */}
                  <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:"10px" }}>
                    <div style={{ ...s.spSectionTitle, marginBottom:0 }}>Mood Entries ({moods.length})</div>
                    {moods.length > 0 && (
                      <button onClick={() => setShowMoodHistory(v => !v)} style={s.spToggleBtn}>
                        {showMoodHistory ? "Hide history ▲" : "Show history ▼"}
                      </button>
                    )}
                  </div>
                  {moods.length === 0 ? (
                    <p style={s.spEmptyText}>No mood entries yet.</p>
                  ) : (
                    <div>
                      {moodPoints.length >= 1 && <TrendChart points={moodPoints} color="#38C9B8" pointLabels />}
                      {!showMoodHistory ? (
                        <p style={s.spEmptyText}>
                          {moods.length} past {moods.length === 1 ? "entry" : "entries"} hidden — click "Show history" to view.
                        </p>
                      ) : moods.map(m => (
                        <div key={m._id} style={{ ...s.spRow, alignItems:"flex-start" }}>
                          <div>
                            <div style={{ fontSize:"13px", fontWeight:700, color:"#2D3047" }}>
                              {MOOD_META[m.mood]?.emoji || ""} {m.mood}
                            </div>
                            <div style={{ fontSize:"11px", color:"#A8AECB" }}>{fmtDate(m.createdAt)}</div>
                            {m.note && <div style={{ fontSize:"12px", color:"#7B7F9E", marginTop:"4px", fontStyle:"italic" }}>"{m.note}"</div>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* ══════════ NOTIFICATION PANEL ══════════ */}
      {notifOpen && (
        <>
          <div onClick={() => setNotifOpen(false)} style={s.notifBackdrop} />
          <div style={s.notifPanel}>
            <div style={s.notifPanelHeader}>
              <div>
                <div style={s.notifPanelTitle}>🔔 Notifications</div>
                <div style={s.notifPanelSub}>{notifBadgeCount} total · newest on top</div>
              </div>
              <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                {notifBadgeCount > 0 && (
                  <button
                    onClick={() => {
                      const ids = [...dismissedNotifIds, ...liveAllNotifs.map(n => n.id)];
                      setDismissedNotifIds(new Set(ids));
                      localStorage.setItem("dismissedNotifIds", JSON.stringify(ids));
                      setNotifFilter("all");
                    }}
                    style={{ ...s.notifClose, width: "auto", borderRadius: "6px", padding: "4px 10px", fontSize: "11px", fontFamily: "'Poppins',sans-serif" }}
                  >
                    Clear all
                  </button>
                )}
                <button onClick={() => setNotifOpen(false)} style={s.notifClose}>✕</button>
              </div>
            </div>

            {/* ── Filter pills ── */}
            <div style={s.notifFilterBar}>
              {[
                { key: "all",       label: "All"          },
                { key: "messages",  label: "💬 Messages"  },
                { key: "upcoming",  label: "⚡ Upcoming"  },
                { key: "missed",    label: "⏰ Missed"    },
                { key: "cancelled", label: "🚫 Cancelled" },
                { key: "done",      label: "✅ Done"      },
              ].map(f => (
                <button
                  key={f.key}
                  onClick={() => setNotifFilter(f.key)}
                  style={{
                    ...s.notifFilterBtn,
                    background: notifFilter === f.key ? "#5B6BD8" : "#F0F2F8",
                    color:      notifFilter === f.key ? "#fff"    : "#7B7F9E",
                    fontWeight: notifFilter === f.key ? "700"     : "500",
                  }}
                >{f.label}</button>
              ))}
            </div>

            <div style={s.notifList}>
              {(() => {
                // Upcoming/Done are comprehensive lists (every pending or
                // finished appointment), not dismissable alerts, so they
                // ignore dismissedNotifIds and never show a ✕.
                let filtered, dismissible;
                if (notifFilter === "upcoming")      { filtered = liveUpcomingNotifs; dismissible = false; }
                else if (notifFilter === "done")     { filtered = liveDoneNotifs;     dismissible = false; }
                else if (notifFilter === "messages") { filtered = liveChatNotifs.filter(n => !dismissedNotifIds.has(n.id));      dismissible = true; }
                else if (notifFilter === "missed")   { filtered = liveMissedNotifs.filter(n => !dismissedNotifIds.has(n.id));    dismissible = true; }
                else if (notifFilter === "cancelled"){ filtered = liveCancelledNotifs.filter(n => !dismissedNotifIds.has(n.id)); dismissible = true; }
                else                                 { filtered = liveAllNotifs; dismissible = true; }

                if (filtered.length === 0) return (
                  <div style={s.notifEmpty}>
                    <span style={{ fontSize: "36px" }}>{notifBadgeCount === 0 ? "🔔" : "🔍"}</span>
                    <p style={s.notifEmptyText}>{notifBadgeCount === 0 ? "No notifications yet" : "Nothing here"}</p>
                  </div>
                );

                return filtered.map(n => renderNotifCard(n, { dismissible }));
              })(/* end IIFE */)}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/* ─── sub-components ─────────────────────────────────────── */
function StatCard({ icon, label, value, accent, sub }) {
  return (
    <div className="animate-fadeInUp" style={{ ...s.statCard, borderTop: `4px solid ${accent}` }}>
      <div style={{ ...s.statIcon, background: accent + "18", color: accent }}>{icon}</div>
      <div style={{ ...s.statValue, color: accent }}>{value}</div>
      <div style={s.statLabel}>{label}</div>
      {sub && <div style={s.statSub}>{sub}</div>}
    </div>
  );
}

/* ─── styles ─────────────────────────────────────────────── */
const s = {
  /* layout */
  layout: {
    display: "flex",
    // Pinned to the viewport instead of sized with height:100vh in normal
    // flow — #root's min-height:100% and this 100vh can disagree by a
    // sub-pixel, which made the page itself a hair taller than the
    // viewport and triggered a page-level scrollbar that exposed bare
    // white at the edge (this dashboard never scrolls at the page level;
    // each panel scrolls internally instead).
    position: "fixed",
    inset: 0,
    fontFamily: "'Lato',sans-serif",
    background: "#F0F2F8",
    overflow: "hidden",
  },
  toastWrap: {
    position: "fixed",
    top: "20px",
    right: "20px",
    zIndex: 2000,
    width: "340px",
  },
  toast: {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    background: "#2D3047",
    color: "#fff",
    padding: "14px 16px",
    borderRadius: "14px",
    boxShadow: "0 12px 32px rgba(0,0,0,0.28)",
    cursor: "pointer",
  },
  toastText: {
    fontSize: "13px",
    fontWeight: 600,
    fontFamily: "'Poppins',sans-serif",
    lineHeight: 1.4,
  },
  toastClose: {
    background: "rgba(255,255,255,0.12)",
    border: "none",
    color: "#fff",
    width: "22px",
    height: "22px",
    borderRadius: "50%",
    fontSize: "11px",
    cursor: "pointer",
    flexShrink: 0,
  },
  toastCard: {
    position: "relative",
    cursor: "pointer",
    boxShadow: "0 12px 32px rgba(0,0,0,0.28)",
    borderRadius: "12px",
  },
  toastCardClose: {
    position: "absolute",
    top: "8px",
    right: "8px",
    background: "rgba(45,48,71,0.08)",
    border: "none",
    color: "#7B7F9E",
    width: "20px",
    height: "20px",
    borderRadius: "50%",
    fontSize: "10px",
    cursor: "pointer",
  },
  loadingScreen: {
    display: "flex", flexDirection: "column", alignItems: "center",
    justifyContent: "center", height: "100vh", gap: "16px",
    background: "#F0F2F8",
  },
  loadingSpinner: {
    width: "36px", height: "36px",
    border: "3px solid rgba(91,107,216,0.2)",
    borderTopColor: "#5B6BD8",
    borderRadius: "50%",
    animation: "spin 0.8s linear infinite",
  },
  loadingText: { color: "#7B7F9E", fontFamily: "'Poppins',sans-serif", fontSize: "15px" },

  /* sidebar */
  sidebar: {
    width: "252px",
    flexShrink: 0,
    background: "linear-gradient(180deg,#1E2140 0%,#2D3166 100%)",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  },
  sideTop: {
    padding: "26px 20px 20px",
    borderBottom: "1px solid rgba(255,255,255,0.08)",
  },
  brand: { display: "flex", alignItems: "center", gap: "12px" },
  brandLogo: {
    width: "40px", height: "40px",
    background: "rgba(255,255,255,0.1)",
    borderRadius: "12px",
    display: "flex", alignItems: "center", justifyContent: "center",
    fontSize: "22px", flexShrink: 0,
  },
  brandName: {
    fontSize: "16px", fontWeight: "700", color: "#fff",
    letterSpacing: "-0.3px", fontFamily: "'Poppins',sans-serif",
  },
  brandRole: {
    fontSize: "10px", color: "rgba(255,255,255,0.45)",
    marginTop: "2px", fontWeight: "600",
    textTransform: "uppercase", letterSpacing: "0.08em",
    fontFamily: "'Poppins',sans-serif",
  },
  nav: {
    flex: 1, padding: "16px 10px",
    display: "flex", flexDirection: "column", gap: "2px",
  },
  navItem: {
    display: "flex", alignItems: "center", gap: "12px",
    padding: "11px 14px",
    borderRadius: "10px",
    border: "none",
    cursor: "pointer",
    fontSize: "14px", fontWeight: "600",
    fontFamily: "'Poppins',sans-serif",
    transition: "all 0.18s",
    textAlign: "left",
    position: "relative",
  },
  navIcon: { fontSize: "17px", width: "20px", textAlign: "center", flexShrink: 0 },
  navBadge: {
    marginLeft: "auto",
    background: "#F87171",
    color: "#fff",
    fontSize: "10px",
    fontWeight: "700",
    padding: "2px 7px",
    borderRadius: "99px",
    fontFamily: "'Poppins',sans-serif",
  },
  sideBottom: {
    padding: "14px 16px 20px",
    borderTop: "1px solid rgba(255,255,255,0.08)",
  },
  profileRow: { display: "flex", alignItems: "center", gap: "10px", marginBottom: "12px" },
  profileAvatar: {
    width: "36px", height: "36px",
    background: "linear-gradient(135deg,#5B6BD8,#7C6FCD)",
    borderRadius: "50%",
    display: "flex", alignItems: "center", justifyContent: "center",
    fontSize: "16px", fontWeight: "700", color: "#fff",
    fontFamily: "'Poppins',sans-serif", flexShrink: 0,
  },
  profileInfo: { display: "flex", flexDirection: "column" },
  profileName: { color: "#fff", fontWeight: "600", fontSize: "13px", fontFamily: "'Poppins',sans-serif" },
  profileOnline: { color: "#38C9B8", fontSize: "11px", marginTop: "1px" },
  logoutBtn: {
    width: "100%", padding: "9px 14px",
    background: "rgba(248,113,113,0.1)",
    color: "rgba(255,255,255,0.6)",
    border: "1px solid rgba(248,113,113,0.22)",
    borderRadius: "9px",
    fontSize: "13px", fontWeight: "600",
    cursor: "pointer",
    fontFamily: "'Poppins',sans-serif",
    textAlign: "left",
    transition: "all 0.2s",
  },

  /* main */
  main: {
    flex: 1, overflowY: "auto",
    padding: "28px 32px",
    display: "flex", flexDirection: "column", gap: "0",
  },
  topBar: {
    display: "flex", justifyContent: "space-between",
    alignItems: "flex-start", marginBottom: "24px",
    flexWrap: "wrap", gap: "14px",
  },
  pageTitle: {
    fontSize: "24px", fontWeight: "700",
    color: "#2D3047", margin: "0 0 2px",
    fontFamily: "'Poppins',sans-serif", letterSpacing: "-0.4px",
  },
  pageSub: { fontSize: "14px", color: "#A8AECB", margin: 0 },
  topBarActions: { display: "flex", flexDirection: "column", gap: "10px", alignItems: "flex-end" },
  searchWrap: { position: "relative", display: "flex", alignItems: "center" },
  searchIcon: { position: "absolute", left: "12px", fontSize: "14px", zIndex: 1, pointerEvents: "none" },
  searchInput: {
    padding: "10px 14px 10px 36px",
    borderRadius: "10px",
    border: "2px solid rgba(91,107,216,0.18)",
    fontSize: "14px", outline: "none",
    width: "260px",
    fontFamily: "'Lato',sans-serif",
    background: "#fff", color: "#2D3047",
  },
  filterRow: { display: "flex", gap: "6px" },
  filterBtn: {
    padding: "6px 14px",
    borderRadius: "99px",
    border: "1.5px solid",
    fontSize: "11px", fontWeight: "700",
    cursor: "pointer",
    fontFamily: "'Poppins',sans-serif",
    transition: "all 0.15s",
  },

  /* stat cards */
  statsGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(170px,1fr))",
    gap: "16px", marginBottom: "20px",
  },
  statCard: {
    background: "#fff",
    borderRadius: "16px",
    padding: "20px 18px",
    boxShadow: "0 2px 14px rgba(0,0,0,0.06)",
    display: "flex", flexDirection: "column", gap: "6px",
  },
  statIcon: {
    width: "38px", height: "38px", borderRadius: "10px",
    display: "flex", alignItems: "center", justifyContent: "center",
    fontSize: "18px", marginBottom: "4px",
  },
  statValue: { fontSize: "30px", fontWeight: "700", lineHeight: 1, fontFamily: "'Poppins',sans-serif" },
  statLabel: { fontSize: "13px", color: "#7B7F9E", fontWeight: "600" },
  statSub:   { fontSize: "11px", color: "#A8AECB" },

  /* generic card */
  card: {
    background: "#fff",
    borderRadius: "16px",
    padding: "22px",
    boxShadow: "0 2px 14px rgba(0,0,0,0.06)",
    marginBottom: "20px",
  },
  cardHeader: {
    display: "flex", justifyContent: "space-between",
    alignItems: "center", marginBottom: "18px",
  },
  cardTitleRow: { display: "flex", alignItems: "center", gap: "9px" },
  cardTitle: {
    fontSize: "16px", fontWeight: "700",
    color: "#2D3047", margin: 0,
    fontFamily: "'Poppins',sans-serif",
  },
  cardSub: { fontSize: "12px", color: "#A8AECB" },
  dot: { width: "9px", height: "9px", borderRadius: "50%", flexShrink: 0 },
  pill: {
    padding: "4px 12px", borderRadius: "99px",
    fontSize: "12px", fontWeight: "700",
    fontFamily: "'Poppins',sans-serif",
  },

  /* two-column layout */
  twoCol: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr",
    gap: "20px", marginBottom: "0",
  },

  /* alerts */
  alertList: { display: "flex", flexDirection: "column", gap: "10px" },
  alertRow: {
    display: "flex", alignItems: "center", gap: "12px",
    padding: "12px 14px",
    background: "#FAFBFF",
    borderRadius: "12px",
    border: "1px solid #EEF0FD",
  },
  alertAva: {
    width: "36px", height: "36px",
    background: "linear-gradient(135deg,#F87171,#F97B6B)",
    borderRadius: "50%",
    display: "flex", alignItems: "center", justifyContent: "center",
    fontSize: "15px", fontWeight: "700", color: "#fff",
    fontFamily: "'Poppins',sans-serif", flexShrink: 0,
  },
  alertBody: { flex: 1 },
  alertName: { fontWeight: "700", fontSize: "14px", color: "#2D3047", fontFamily: "'Poppins',sans-serif" },
  alertMeta: { fontSize: "12px", color: "#A8AECB", marginTop: "2px" },
  alertChatBtn: {
    padding: "7px 14px",
    background: "linear-gradient(135deg,#5B6BD8,#7C6FCD)",
    color: "#fff", border: "none",
    borderRadius: "9px", fontSize: "12px",
    fontWeight: "600", cursor: "pointer",
    fontFamily: "'Poppins',sans-serif", flexShrink: 0,
    boxShadow: "0 4px 10px rgba(91,107,216,0.3)",
  },

  /* appointment summary */
  apptSummary: { display: "flex", flexDirection: "column", gap: "8px", marginBottom: "18px" },
  apptRow: {
    display: "flex", justifyContent: "space-between",
    alignItems: "center",
    padding: "10px 14px", borderRadius: "10px",
  },
  apptLabel: { fontSize: "13px", fontWeight: "600", fontFamily: "'Poppins',sans-serif" },
  apptCount: { fontSize: "18px", fontWeight: "700", fontFamily: "'Poppins',sans-serif" },
  apptProgressWrap: {},
  apptProgressLabel: { fontSize: "12px", color: "#A8AECB", margin: "0 0 6px", fontFamily: "'Poppins',sans-serif" },
  progressBar: { height: "8px", background: "#F0F2F8", borderRadius: "99px", overflow: "hidden", marginBottom: "4px" },
  progressFill: { height: "100%", borderRadius: "99px", transition: "width 0.6s ease" },
  progressPct: { fontSize: "12px", color: "#7B7F9E", margin: 0, fontFamily: "'Poppins',sans-serif" },

  /* mood bars (overview) */
  moodBars: { display: "flex", flexDirection: "column", gap: "14px" },
  moodBarRow: { display: "flex", alignItems: "center", gap: "12px" },
  moodBarLabel: { display: "flex", alignItems: "center", gap: "6px", width: "110px", flexShrink: 0 },
  moodEmoji: { fontSize: "18px" },
  moodName: { fontSize: "13px", fontWeight: "600", color: "#2D3047", fontFamily: "'Poppins',sans-serif" },
  moodBarTrack: { flex: 1, height: "10px", background: "#F0F2F8", borderRadius: "99px", overflow: "hidden" },
  moodBarFill: { height: "100%", borderRadius: "99px", transition: "width 0.6s ease" },
  moodBarPct: { fontSize: "12px", color: "#A8AECB", width: "36px", textAlign: "right", fontFamily: "'Poppins',sans-serif" },

  /* students tab */
  studentGrid: { display: "flex", flexDirection: "column", gap: "10px" },
  studentCard: {
    display: "flex", alignItems: "center",
    gap: "16px", padding: "14px 16px",
    background: "#FAFBFF", borderRadius: "12px",
    border: "1px solid #EEF0FD",
    flexWrap: "wrap",
  },
  studentCardLeft: { display: "flex", alignItems: "center", gap: "12px", flex: 1, minWidth: "180px" },
  studentAva: {
    width: "38px", height: "38px", borderRadius: "50%",
    display: "flex", alignItems: "center", justifyContent: "center",
    fontSize: "16px", fontWeight: "700", color: "#fff",
    fontFamily: "'Poppins',sans-serif", flexShrink: 0,
  },
  studentCardName: { fontWeight: "700", fontSize: "14px", color: "#2D3047", fontFamily: "'Poppins',sans-serif" },
  studentCardEmail: { fontSize: "12px", color: "#A8AECB", marginTop: "2px" },
  sevBadge: {
    padding: "4px 12px", borderRadius: "99px",
    fontSize: "11px", fontWeight: "700",
    fontFamily: "'Poppins',sans-serif", flexShrink: 0,
  },
  sevNone: { fontSize: "12px", color: "#A8AECB" },
  apptStatus: { minWidth: "120px" },
  stDone:    { fontSize: "13px", fontWeight: "700", color: "#34D399" },
  stPending: { fontSize: "12px", fontWeight: "700", padding: "4px 10px", borderRadius: "99px" },
  stNone:    { fontSize: "12px", color: "#A8AECB" },
  studentCardActions: { display: "flex", gap: "8px", flexShrink: 0 },
  btnChat: {
    padding: "7px 14px",
    background: "#EEF0FD", color: "#5B6BD8",
    border: "1.5px solid rgba(91,107,216,0.28)",
    borderRadius: "9px", fontSize: "12px",
    fontWeight: "600", cursor: "pointer",
    fontFamily: "'Poppins',sans-serif",
  },
  btnDone: {
    padding: "7px 14px",
    background: "#E6FAF7", color: "#38C9B8",
    border: "1.5px solid rgba(56,201,184,0.3)",
    borderRadius: "9px", fontSize: "12px",
    fontWeight: "600", cursor: "pointer",
    fontFamily: "'Poppins',sans-serif",
  },

  /* analytics */
  riskBars: { display: "flex", flexDirection: "column", gap: "10px" },
  riskLegendRow: { display: "flex", alignItems: "center", gap: "8px" },
  riskLabel: { fontSize: "13px", fontWeight: "700", fontFamily: "'Poppins',sans-serif", flex: 1 },
  riskCount: { fontSize: "13px", fontWeight: "700", fontFamily: "'Poppins',sans-serif" },
  riskPct: { fontSize: "11px", color: "#A8AECB", fontFamily: "'Poppins',sans-serif", width: "32px", textAlign: "right" },

  sessionGrid: {
    display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px",
  },
  sessionCard: {
    padding: "14px 16px", background: "#FAFBFF",
    borderRadius: "12px", border: "1px solid #EEF0FD",
    display: "flex", flexDirection: "column", gap: "4px",
  },
  sessionIcon: { fontSize: "20px" },
  sessionValue: { fontSize: "26px", fontWeight: "700", fontFamily: "'Poppins',sans-serif", lineHeight: 1 },
  sessionLabel: { fontSize: "12px", color: "#7B7F9E", fontWeight: "500" },

  moodFullGrid: {
    display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px,1fr))", gap: "14px",
  },
  moodFullCard: {
    padding: "18px 16px", background: "#FAFBFF",
    borderRadius: "14px", border: "1px solid #EEF0FD",
    display: "flex", flexDirection: "column", gap: "4px",
  },
  moodFullEmoji: { fontSize: "28px", lineHeight: 1, marginBottom: "6px" },
  moodFullValue: { fontSize: "28px", fontWeight: "700", fontFamily: "'Poppins',sans-serif", lineHeight: 1 },
  moodFullLabel: { fontSize: "13px", fontWeight: "600", color: "#2D3047", fontFamily: "'Poppins',sans-serif" },
  moodFullPct:   { fontSize: "11px", color: "#A8AECB" },
  moodFullTrack: { height: "6px", background: "#EEF0FD", borderRadius: "99px", overflow: "hidden", marginTop: "8px" },
  moodFullFill:  { height: "100%", borderRadius: "99px", transition: "width 0.6s ease" },

  emptyBox: {
    display: "flex", flexDirection: "column", alignItems: "center",
    justifyContent: "center", padding: "36px", gap: "10px",
  },
  emptyText: { color: "#A8AECB", fontSize: "14px", margin: 0, fontFamily: "'Poppins',sans-serif" },

  /* ── Schedule tab ── */
  weekNavBar: {
    display: "flex", alignItems: "center", justifyContent: "space-between",
    marginBottom: "20px", padding: "14px 20px",
    background: "linear-gradient(135deg,#F4F5FF 0%,#EEF0FD 100%)",
    borderRadius: "16px", border: "1.5px solid rgba(91,107,216,0.12)",
    boxShadow: "0 2px 10px rgba(91,107,216,0.07)",
  },
  weekNavBtn: {
    padding: "8px 20px",
    background: "#fff", color: "#5B6BD8",
    border: "1.5px solid rgba(91,107,216,0.22)", borderRadius: "99px",
    fontSize: "13px", fontWeight: "600", cursor: "pointer",
    fontFamily: "'Poppins',sans-serif",
    boxShadow: "0 2px 8px rgba(91,107,216,0.1)",
    transition: "all 0.15s",
  },
  weekTitle: {
    fontSize: "15px", fontWeight: "700", color: "#2D3047",
    fontFamily: "'Poppins',sans-serif", letterSpacing: "-0.2px",
  },
  todayPill: {
    marginTop: "5px", padding: "4px 14px",
    background: "linear-gradient(135deg,#5B6BD8,#7C6FCD)", color: "#fff", border: "none",
    borderRadius: "99px", fontSize: "11px", fontWeight: "600",
    cursor: "pointer", fontFamily: "'Poppins',sans-serif",
    boxShadow: "0 3px 10px rgba(91,107,216,0.3)",
  },

  calWrap: { overflowX: "auto" },
  calRow: {
    display: "flex", borderBottom: "1px solid #F0F2F8", minWidth: "600px",
  },
  calTimeCol: {
    width: "80px", flexShrink: 0,
    fontSize: "11px", fontWeight: "600", color: "#A8AECB",
    padding: "10px 8px", textAlign: "right",
    fontFamily: "'Poppins',sans-serif",
    borderRight: "1px solid #F0F2F8",
  },
  calDayHeader: {
    flex: 1, textAlign: "center", padding: "10px 4px",
    borderRight: "1px solid #F0F2F8",
  },
  calDayName: { fontSize: "11px", fontWeight: "700", color: "#A8AECB", textTransform: "uppercase", letterSpacing: "0.06em" },
  calDayNum:  { fontSize: "13px", color: "#2D3047", marginTop: "2px", fontFamily: "'Poppins',sans-serif" },
  calSlot: {
    flex: 1, minHeight: "48px", padding: "4px 6px",
    borderRight: "1px solid #F0F2F8",
    display: "flex", alignItems: "flex-start",
  },
  lunchRow: {
    textAlign: "center", padding: "8px",
    background: "#FFF8EC",
    color: "#F9A72B", fontSize: "12px", fontWeight: "600",
    fontFamily: "'Poppins',sans-serif",
    borderBottom: "1px solid #F0F2F8",
    minWidth: "600px",
  },

  apptChip: {
    width: "100%", padding: "6px 8px",
    background: "#FAFBFF",
    borderRadius: "8px", borderLeft: "3px solid #5B6BD8",
    cursor: "pointer",
    boxShadow: "0 1px 4px rgba(0,0,0,0.07)",
    transition: "box-shadow 0.15s",
  },
  apptChipName: { fontSize: "12px", fontWeight: "700", color: "#2D3047", fontFamily: "'Poppins',sans-serif", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
  apptChipMeta: { fontSize: "10px", fontWeight: "600", marginTop: "2px" },

  /* ── Reschedule modal ── */
  modalOverlay: {
    position: "fixed", inset: 0,
    background: "rgba(0,0,0,0.45)",
    display: "flex", alignItems: "center", justifyContent: "center",
    zIndex: 1000,
  },
  modal: {
    background: "#fff", borderRadius: "20px",
    padding: "28px 32px", width: "100%", maxWidth: "420px",
    boxShadow: "0 24px 60px rgba(0,0,0,0.18)",
  },
  modalTitle: { margin: "0 0 16px", fontSize: "18px", fontWeight: "800", color: "#2D3047", fontFamily: "'Poppins',sans-serif" },
  modalInfoRow: { display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 0", borderBottom: "1px solid #F0F2F8" },
  modalInfoLabel: { fontSize: "12px", color: "#A8AECB", fontWeight: "600", fontFamily: "'Poppins',sans-serif" },
  modalInfoValue: { fontSize: "13px", color: "#2D3047", fontFamily: "'Poppins',sans-serif" },
  modalGroup: { marginTop: "16px" },
  modalLabel: { display: "block", fontSize: "11px", fontWeight: "700", color: "#374151", letterSpacing: "0.06em", marginBottom: "6px", fontFamily: "'Poppins',sans-serif" },
  modalInput: {
    width: "100%", padding: "10px 12px",
    border: "2px solid #E5E7EB", borderRadius: "10px",
    fontSize: "14px", color: "#1A1A2E",
    fontFamily: "'Poppins',sans-serif", boxSizing: "border-box",
    outline: "none",
  },
  modalSaveBtn: {
    flex: 1, padding: "12px 0",
    background: "linear-gradient(135deg,#5B6BD8,#7C6FCD)",
    color: "#fff", border: "none", borderRadius: "10px",
    fontSize: "14px", fontWeight: "700", cursor: "pointer",
    fontFamily: "'Poppins',sans-serif",
    boxShadow: "0 4px 14px rgba(91,107,216,0.35)",
  },
  modalCancelBtn: {
    flex: 1, padding: "12px 0",
    background: "#F3F4F8", color: "#7B7F9E",
    border: "1.5px solid #E5E7EB", borderRadius: "10px",
    fontSize: "14px", fontWeight: "600", cursor: "pointer",
    fontFamily: "'Poppins',sans-serif",
  },

  /* ── Student profile panel ── */
  spPanel: {
    background: "#fff", borderRadius: "20px",
    width: "100%", maxWidth: "760px", maxHeight: "92vh",
    boxShadow: "0 24px 60px rgba(0,0,0,0.18)",
    display: "flex", flexDirection: "column",
    overflow: "hidden",
  },
  spHeader: {
    display: "flex", alignItems: "center", justifyContent: "space-between",
    padding: "22px 26px", borderBottom: "1px solid #F0F2F8", flexShrink: 0,
  },
  spBody: {
    padding: "20px 26px 26px", overflowY: "auto",
  },
  spSectionTitle: {
    fontSize: "12px", fontWeight: "700", color: "#5B6BD8",
    textTransform: "uppercase", letterSpacing: "0.06em",
    fontFamily: "'Poppins',sans-serif", marginBottom: "10px",
  },
  spEmptyText: {
    fontSize: "13px", color: "#A8AECB", margin: "0 0 20px",
  },
  spRow: {
    display: "flex", alignItems: "center", justifyContent: "space-between",
    gap: "12px", padding: "10px 0", borderBottom: "1px solid #F7F8FC",
  },
  spToggleBtn: {
    background: "none", border: "none", color: "#5B6BD8",
    fontWeight: 700, fontSize: "11px", cursor: "pointer",
    fontFamily: "'Poppins',sans-serif", padding: 0,
    flexShrink: 0, whiteSpace: "nowrap",
  },
  spNoteInput: {
    flex: 1, padding: "8px 10px",
    border: "2px solid #E5E7EB", borderRadius: "10px",
    fontSize: "13px", fontFamily: "'Lato',sans-serif", color: "#2D3047",
    resize: "vertical", outline: "none", boxSizing: "border-box",
  },
  spNoteForm: {
    background: "#F8F9FC", border: "1px solid #EEF0F6", borderRadius: "12px",
    padding: "12px", marginBottom: "14px",
  },
  concernChip: {
    border: "none", borderRadius: "99px", padding: "5px 12px",
    fontSize: "11.5px", fontWeight: 700, fontFamily: "'Lato',sans-serif",
    cursor: "pointer",
  },
  spAddNoteBtn: {
    display: "block", width: "100%", marginTop: "12px",
    padding: "14px 0",
    background: "linear-gradient(135deg,#5B6BD8,#7C6FCD)",
    color: "#fff", border: "none", borderRadius: "10px",
    fontSize: "15px", fontWeight: "700", cursor: "pointer",
    fontFamily: "'Poppins',sans-serif",
    boxShadow: "0 4px 14px rgba(91,107,216,0.35)",
  },
  safetyBanner: {
    background: "#FFF0EE", border: "1.5px solid rgba(248,113,113,0.35)",
    color: "#B91C1C", borderRadius: "10px", padding: "10px 14px",
    fontSize: "12.5px", lineHeight: 1.5, marginBottom: "14px",
  },
  spActionBtnOutline: {
    background: "#fff", color: "#5B6BD8", border: "1.5px solid #5B6BD8",
    borderRadius: "10px", padding: "8px 14px", fontSize: "12.5px", fontWeight: 700,
    cursor: "pointer", fontFamily: "'Poppins',sans-serif",
  },
  spActionBtnSolid: {
    background: "linear-gradient(135deg,#5B6BD8,#7C6FCD)", color: "#fff", border: "none",
    borderRadius: "10px", padding: "8px 16px", fontSize: "12.5px", fontWeight: 700,
    cursor: "pointer", fontFamily: "'Poppins',sans-serif",
  },
  spActionBtnGhost: {
    background: "#F3F4F8", color: "#7B7F9E", border: "1.5px solid #E5E7EB",
    borderRadius: "10px", padding: "8px 16px", fontSize: "12.5px", fontWeight: 600,
    cursor: "pointer", fontFamily: "'Poppins',sans-serif",
  },
  spResolveConfirm: {
    background: "#F8F9FC", border: "1px solid #EEF0F6", borderRadius: "10px",
    padding: "10px", marginBottom: "20px",
  },
  compareGrid: {
    display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "10px",
    marginBottom: "14px",
  },
  compareCol: {
    background: "#F8F9FC", border: "1px solid #EEF0F6", borderRadius: "10px",
    padding: "10px",
  },
  compareLabel: {
    fontSize: "10.5px", fontWeight: 700, color: "#A8AECB",
    textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: "4px",
  },
  compareDate: { fontSize: "11px", color: "#7B7F9E", marginBottom: "6px" },
  compareRow: { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "3px" },
  compareMetric: { fontSize: "11.5px", color: "#7B7F9E" },
  compareEmpty: { fontSize: "12px", color: "#C5C9DD" },
  timelineItem: {
    display: "flex", gap: "10px", padding: "10px 0",
    borderBottom: "1px solid #F0F2F8",
  },
  timelineDot: {
    width: "26px", height: "26px", borderRadius: "50%", flexShrink: 0,
    display: "flex", alignItems: "center", justifyContent: "center", fontSize: "13px",
  },

  /* ── Analytics: period comparison ── */
  cmpTileGrid: {
    // Flexbox, not CSS grid — a grid's trailing partial row stretches its
    // one remaining tile across an unoccupied "1fr" column, leaving a stark
    // empty block beside it. Flex tiles just keep their own width and wrap.
    display: "flex", flexWrap: "wrap", gap: "12px",
  },
  cmpTile: {
    padding: "14px 16px", background: "#fff",
    borderRadius: "12px", border: "1px solid #EEF0FD",
    display: "flex", flexDirection: "column", gap: "4px",
    // Same flex-grow pattern as the Year Level tiles: grow to share the
    // row's full width evenly (whether that's 2 tiles or 5), no cap, so
    // there's never a blank gap after the last tile.
    flex: "1 1 130px", minWidth: "130px",
  },
  cmpTileValue: {
    fontSize: "28px", fontWeight: "800", fontFamily: "'Poppins',sans-serif", lineHeight: 1,
  },
  cmpTileLabel: {
    fontSize: "12.5px", color: "#7B7F9E", fontWeight: "600", fontFamily: "'Poppins',sans-serif",
  },

  /* ── Overview date filter ── */
  ovFilterBar: {
    display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap",
    marginBottom: "16px",
  },
  ovFilterModeGroup: {
    display: "flex", gap: "4px",
    background: "#F3F4F8", borderRadius: "10px", padding: "3px",
  },
  ovFilterModeBtn: {
    padding: "6px 14px",
    background: "transparent", color: "#7B7F9E", border: "none", borderRadius: "8px",
    fontSize: "12px", fontWeight: "600", cursor: "pointer",
    fontFamily: "'Poppins',sans-serif", transition: "all 0.15s",
  },
  ovFilterModeBtnActive: {
    background: "#fff", color: "#5B6BD8",
    boxShadow: "0 2px 6px rgba(91,107,216,0.18)",
  },
  ovFilterInput: {
    padding: "6px 12px",
    border: "1.5px solid #E5E7EB", borderRadius: "8px",
    fontSize: "12px", fontWeight: "600", color: "#2D3047",
    fontFamily: "'Poppins',sans-serif", background: "#fff",
  },

  /* ── Overview mini-calendar ── */
  ovNavBtn: {
    width: "30px", height: "30px",
    background: "#fff", color: "#5B6BD8",
    border: "1.5px solid rgba(91,107,216,0.22)", borderRadius: "99px",
    fontSize: "13px", fontWeight: "700", cursor: "pointer",
    display: "flex", alignItems: "center", justifyContent: "center",
    padding: 0, boxShadow: "0 2px 6px rgba(91,107,216,0.1)",
    transition: "all 0.15s",
  },
  ovWeekLabel: {
    fontSize: "12px", fontWeight: "700", color: "#2D3047",
    fontFamily: "'Poppins',sans-serif", whiteSpace: "nowrap",
    letterSpacing: "-0.1px",
  },
  ovTodayBtn: {
    padding: "3px 11px",
    background: "linear-gradient(135deg,#5B6BD8,#7C6FCD)", color: "#fff", border: "none",
    borderRadius: "99px", fontSize: "10px", fontWeight: "600",
    cursor: "pointer", fontFamily: "'Poppins',sans-serif",
    boxShadow: "0 2px 8px rgba(91,107,216,0.25)",
  },
  ovCalRow: {
    display: "flex", borderBottom: "1px solid #F0F2F8", minWidth: "600px",
  },
  ovTimeCol: {
    width: "68px", flexShrink: 0,
    fontSize: "10px", fontWeight: "600", color: "#A8AECB",
    padding: "7px 6px", textAlign: "right",
    fontFamily: "'Poppins',sans-serif",
    borderRight: "1px solid #F0F2F8",
  },
  ovDayHeader: {
    flex: 1, textAlign: "center", padding: "7px 4px",
    borderRight: "1px solid #F0F2F8",
  },
  ovDayName: { fontSize: "10px", fontWeight: "700", color: "#A8AECB", textTransform: "uppercase", letterSpacing: "0.05em" },
  ovDayNum:  { fontSize: "12px", color: "#2D3047", marginTop: "2px", fontFamily: "'Poppins',sans-serif" },
  ovSlot: {
    flex: 1, minHeight: "38px", padding: "3px 4px",
    borderRight: "1px solid #F0F2F8",
    display: "flex", alignItems: "flex-start",
  },
  ovLunchRow: {
    textAlign: "center", padding: "5px",
    background: "#FFF8EC", color: "#F9A72B",
    fontSize: "10px", fontWeight: "600",
    fontFamily: "'Poppins',sans-serif",
    borderBottom: "1px solid #F0F2F8",
    minWidth: "600px",
  },
  ovChip: {
    width: "100%", padding: "4px 6px",
    background: "#FAFBFF", borderRadius: "6px",
    borderLeft: "3px solid #5B6BD8",
    cursor: "pointer",
    boxShadow: "0 1px 3px rgba(0,0,0,0.06)",
  },
  ovChipName: {
    fontSize: "10px", fontWeight: "700", color: "#2D3047",
    fontFamily: "'Poppins',sans-serif",
    whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
  },
  ovChipSev: { fontSize: "9px", fontWeight: "600", marginTop: "1px" },

  /* ── Chat tab — inline messenger ── */
  messengerWrap: {
    display: "flex", gap: 0,
    // 100% (not 100vh) so this fills exactly its parent's actual height —
    // 100vh ignores the parent and measures the raw viewport, which was
    // taller than the real available space and forced an extra scrollbar
    // that exposed a sliver of the page's background at the edge.
    height: "100%",
    background: "#fff",
    borderRadius: "16px",
    boxShadow: "0 2px 14px rgba(0,0,0,0.06)",
    overflow: "hidden",
    border: "1px solid #EEF0FD",
  },
  messengerSidebar: {
    width: "300px", flexShrink: 0,
    display: "flex", flexDirection: "column",
    borderRight: "1px solid #EEF0FD",
    background: "#FAFBFF",
  },
  msHeader: {
    display: "flex", alignItems: "center", justifyContent: "space-between",
    padding: "18px 16px 12px",
    borderBottom: "1px solid #EEF0FD",
  },
  msHeaderTitle: {
    fontSize: "15px", fontWeight: "700",
    color: "#2D3047", fontFamily: "'Poppins',sans-serif",
  },
  msSrchWrap: {
    display: "flex", alignItems: "center", gap: "8px",
    margin: "10px 12px 6px",
    background: "#F0F2F8",
    borderRadius: "10px",
    padding: "8px 12px",
    border: "1.5px solid #EEF0FD",
  },
  msSrchIcon: { fontSize: "13px", flexShrink: 0 },
  msSrchInput: {
    flex: 1, background: "transparent",
    border: "none", outline: "none",
    color: "#2D3047", fontSize: "13px",
    fontFamily: "'Lato',sans-serif",
  },
  msConvList: { flex: 1, overflowY: "auto" },
  msEmpty: {
    display: "flex", flexDirection: "column",
    alignItems: "center", justifyContent: "center",
    gap: "10px", paddingTop: "50px", opacity: 0.55,
  },
  msEmptyText: {
    fontSize: "13px", color: "#A8AECB",
    margin: 0, fontFamily: "'Poppins',sans-serif",
  },
  msConvRow: {
    display: "flex", alignItems: "center", gap: "12px",
    padding: "12px 14px",
    cursor: "pointer",
    borderBottom: "1px solid #F0F2F8",
    transition: "background 0.15s",
    borderLeft: "3px solid transparent",
  },
  msConvAva: {
    width: "40px", height: "40px", borderRadius: "50%",
    display: "flex", alignItems: "center", justifyContent: "center",
    fontSize: "16px", fontWeight: "700", color: "#fff",
    fontFamily: "'Poppins',sans-serif", flexShrink: 0,
    boxShadow: "0 2px 8px rgba(0,0,0,0.1)",
  },
  msConvInfo: { flex: 1, minWidth: 0 },
  msConvTop: {
    display: "flex", justifyContent: "space-between",
    alignItems: "baseline", marginBottom: "3px",
  },
  msConvName: {
    fontSize: "14px", fontWeight: "700",
    color: "#2D3047", fontFamily: "'Poppins',sans-serif",
    whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
    maxWidth: "130px",
  },
  msConvTime: { fontSize: "11px", color: "#A8AECB", flexShrink: 0 },
  msConvBottom: {
    display: "flex", alignItems: "center",
    justifyContent: "space-between", gap: "6px",
  },
  msConvPreview: {
    fontSize: "12px", color: "#7B7F9E",
    whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
    flex: 1,
  },
  msUnread: {
    background: "#5B6BD8", color: "#fff",
    borderRadius: "99px", fontSize: "10px",
    fontWeight: "700", padding: "2px 7px", flexShrink: 0,
  },
  msChatPane: {
    flex: 1, display: "flex",
    flexDirection: "column", overflow: "hidden",
    background: "#F3F4F8",
  },
  msNoneSelected: {
    flex: 1, display: "flex", flexDirection: "column",
    alignItems: "center", justifyContent: "center",
    gap: "14px", opacity: 0.45,
  },
  msNoneTitle: {
    fontSize: "18px", fontWeight: "700",
    color: "#5B6BD8", fontFamily: "'Poppins',sans-serif",
  },
  msNoneSub: { fontSize: "13px", color: "#7B7F9E" },
  msChatHeader: {
    display: "flex", alignItems: "center", justifyContent: "space-between",
    padding: "14px 20px",
    background: "linear-gradient(135deg,#5B6BD8 0%,#7C6FCD 100%)",
    boxShadow: "0 2px 10px rgba(91,107,216,0.2)",
  },
  msChatAva: {
    width: "38px", height: "38px", borderRadius: "50%",
    display: "flex", alignItems: "center", justifyContent: "center",
    fontSize: "15px", fontWeight: "700", color: "#fff",
    border: "2px solid rgba(255,255,255,0.3)", flexShrink: 0,
  },
  msChatName: {
    fontSize: "15px", fontWeight: "700",
    color: "#fff", fontFamily: "'Poppins',sans-serif",
  },
  msChatSub: { fontSize: "12px", color: "rgba(255,255,255,0.75)", marginTop: "2px" },
  msMsgs: {
    flex: 1, padding: "16px", overflowY: "auto",
    display: "flex", flexDirection: "column",
  },
  msNoMsgs: {
    flex: 1, display: "flex", flexDirection: "column",
    alignItems: "center", justifyContent: "center",
    gap: "12px", opacity: 0.45, marginTop: "60px",
  },
  msMsgAva: {
    width: "28px", height: "28px", borderRadius: "50%",
    background: "#EEF2FF",
    display: "flex", alignItems: "center", justifyContent: "center",
    fontSize: "12px", fontWeight: "700", color: "#5B6BD8", flexShrink: 0,
  },
  msMyBubble: {
    background: "linear-gradient(135deg,#5B6BD8,#7C6FCD)",
    color: "#fff", padding: "10px 14px",
    borderRadius: "20px",
    boxShadow: "0 2px 10px rgba(91,107,216,0.3)",
  },
  msTheirBubble: {
    background: "#fff", color: "#2D3047",
    padding: "10px 14px",
    borderRadius: "18px 18px 18px 4px",
    boxShadow: "0 2px 8px rgba(0,0,0,0.08)",
  },
  msMsgText: {
    display: "block", fontSize: "14px",
    lineHeight: 1.6, fontFamily: "'Lato',sans-serif",
    // Without this, a long unbroken string (no spaces) overflows past the
    // bubble instead of wrapping onto the next line.
    overflowWrap: "break-word", wordBreak: "break-word", whiteSpace: "pre-wrap",
  },
  msMsgMeta: {
    display: "flex", justifyContent: "flex-end",
    fontSize: "10px", opacity: 0.7,
    marginTop: "4px", gap: "2px",
  },
  msTypingBubble: {
    background: "#fff", padding: "10px 14px",
    borderRadius: "18px 18px 18px 4px",
    display: "flex", gap: "5px", alignItems: "center",
    boxShadow: "0 2px 8px rgba(0,0,0,0.08)",
  },
  msDot: {
    display: "inline-block", width: "7px", height: "7px",
    background: "#9CA3AF", borderRadius: "50%",
    animation: "typingBounce 0.9s ease infinite",
  },
  msInputBar: {
    display: "flex", alignItems: "center", gap: "10px",
    padding: "12px 16px",
    background: "#fff", borderTop: "1px solid #E5E7EB",
  },
  msInput: {
    flex: 1, padding: "11px 18px",
    borderRadius: "24px",
    border: "2px solid rgba(91,107,216,0.2)",
    outline: "none", fontSize: "14px",
    fontFamily: "'Lato',sans-serif",
    background: "#FAFBFF", color: "#2D3047",
  },
  msSendBtn: {
    width: "42px", height: "42px", borderRadius: "50%",
    background: "linear-gradient(135deg,#5B6BD8,#7C6FCD)",
    color: "#fff", border: "none",
    fontSize: "17px", cursor: "pointer",
    display: "flex", alignItems: "center", justifyContent: "center",
    boxShadow: "0 4px 12px rgba(91,107,216,0.35)",
    transition: "opacity 0.2s", flexShrink: 0,
  },

  /* ── Notification bell in sidebar ── */
  notifBellBtn: {
    display: "flex", alignItems: "center", gap: "12px",
    padding: "11px 14px",
    margin: "0 10px 6px",
    borderRadius: "10px",
    border: "none",
    cursor: "pointer",
    transition: "all 0.18s",
    textAlign: "left",
    width: "calc(100% - 20px)",
  },
  notifBadge: {
    background: "#F87171",
    color: "#fff",
    fontSize: "10px",
    fontWeight: "700",
    padding: "2px 7px",
    borderRadius: "99px",
    fontFamily: "'Poppins',sans-serif",
    flexShrink: 0,
  },

  /* ── Notification panel ── */
  notifBackdrop: {
    position: "fixed", inset: 0,
    background: "rgba(0,0,0,0.25)",
    zIndex: 199,
  },
  notifPanel: {
    position: "fixed",
    top: 0, right: 0, bottom: 0,
    width: "360px",
    background: "#fff",
    boxShadow: "-4px 0 32px rgba(0,0,0,0.12)",
    zIndex: 200,
    display: "flex", flexDirection: "column",
    overflow: "hidden",
  },
  notifPanelHeader: {
    display: "flex", alignItems: "flex-start", justifyContent: "space-between",
    padding: "22px 20px 16px",
    borderBottom: "1px solid #F0F2F8",
    background: "linear-gradient(135deg,#1E2140,#2D3166)",
  },
  notifPanelTitle: {
    fontSize: "16px", fontWeight: "700",
    color: "#fff",
    fontFamily: "'Poppins',sans-serif",
    marginBottom: "4px",
  },
  notifPanelSub: {
    fontSize: "12px", color: "rgba(255,255,255,0.5)",
    fontFamily: "'Lato',sans-serif",
  },
  notifClose: {
    background: "rgba(255,255,255,0.1)", border: "none",
    color: "#fff", cursor: "pointer",
    width: "28px", height: "28px",
    borderRadius: "50%",
    fontSize: "14px", fontWeight: "700",
    display: "flex", alignItems: "center", justifyContent: "center",
    flexShrink: 0,
  },
  notifList: {
    flex: 1, overflowY: "auto",
    padding: "14px",
    display: "flex", flexDirection: "column", gap: "10px",
    background: "#F9FAFB",
  },
  notifEmpty: {
    display: "flex", flexDirection: "column",
    alignItems: "center", justifyContent: "center",
    padding: "48px 20px", gap: "12px",
  },
  notifEmptyText: {
    fontSize: "14px", color: "#A8AECB",
    fontFamily: "'Poppins',sans-serif",
    fontWeight: "600", margin: 0, textAlign: "center",
  },
  notifItem: {
    background: "#fff",
    borderRadius: "12px",
    padding: "14px 30px 14px 16px",
    boxShadow: "0 1px 4px rgba(0,0,0,0.07)",
    borderLeft: "4px solid #5B6BD8",
    position: "relative",
  },
  notifItemDismiss: {
    position: "absolute", top: "10px", right: "10px",
    width: "20px", height: "20px", borderRadius: "50%",
    border: "none", background: "#F0F2F8", color: "#7B7F9E",
    fontSize: "11px", lineHeight: "20px", padding: 0,
    cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center",
  },
  notifItemTop: {
    display: "flex", alignItems: "center",
    justifyContent: "space-between",
    gap: "8px",
    marginBottom: "6px",
  },
  notifItemName: {
    fontSize: "14px", fontWeight: "700",
    color: "#2D3047",
    fontFamily: "'Poppins',sans-serif",
  },
  notifItemTag: {
    fontSize: "10px", fontWeight: "700",
    padding: "3px 8px", borderRadius: "99px",
    fontFamily: "'Poppins',sans-serif",
    flexShrink: 0,
  },
  notifItemMeta: {
    display: "flex", alignItems: "center", gap: "10px",
    marginBottom: "10px",
  },
  notifItemSev: {
    fontSize: "11px", fontWeight: "700",
    fontFamily: "'Poppins',sans-serif",
  },
  notifItemTime: {
    fontSize: "11px", color: "#A8AECB",
    fontFamily: "'Lato',sans-serif",
  },
  notifItemActions: {
    display: "flex", gap: "8px",
  },
  notifActionBtn: {
    padding: "6px 12px",
    background: "#F0F2F8",
    color: "#5B6BD8",
    border: "none", borderRadius: "8px",
    fontSize: "12px", fontWeight: "600",
    cursor: "pointer",
    fontFamily: "'Poppins',sans-serif",
  },
  notifFilterBar: {
    display: "flex", gap: "6px", flexWrap: "wrap",
    padding: "10px 14px",
    background: "#fff",
    borderBottom: "1px solid #EEF0FD",
    flexShrink: 0,
  },
  notifFilterBtn: {
    padding: "5px 14px",
    border: "none", borderRadius: "99px",
    fontSize: "11px", cursor: "pointer",
    fontFamily: "'Poppins',sans-serif",
    transition: "all 0.15s",
  },

  /* ── Today's appointments strip (schedule tab) ── */
  todayStrip: {
    background: "linear-gradient(135deg,#1E2140,#2D3166)",
    padding: "14px 24px",
    display: "flex", alignItems: "center", gap: "20px",
    flexWrap: "wrap",
    borderBottom: "1px solid rgba(255,255,255,0.08)",
  },
  todayStripLeft: {
    display: "flex", alignItems: "center", gap: "10px",
    flexShrink: 0,
  },
  todayStripIcon: { fontSize: "20px" },
  todayStripTitle: {
    fontSize: "15px", fontWeight: "700",
    color: "#fff", fontFamily: "'Poppins',sans-serif",
  },
  todayStripCount: {
    fontSize: "11px", fontWeight: "600",
    color: "rgba(255,255,255,0.45)",
    fontFamily: "'Poppins',sans-serif",
    background: "rgba(255,255,255,0.08)",
    padding: "2px 8px", borderRadius: "99px",
  },
  todayStripCards: {
    display: "flex", gap: "8px",
    flex: 1, overflowX: "auto",
    paddingBottom: "4px",
  },
  todayCard: {
    background: "rgba(255,255,255,0.07)",
    border: "1.5px solid rgba(255,255,255,0.15)",
    borderRadius: "10px",
    padding: "8px 12px",
    minWidth: "120px",
    flexShrink: 0,
    cursor: "default",
  },
  todayUrgBadge: {
    display: "inline-flex", alignItems: "center", gap: "3px",
    fontSize: "9px", fontWeight: "700",
    padding: "2px 6px", borderRadius: "99px",
    fontFamily: "'Poppins',sans-serif",
    marginBottom: "4px",
  },
  todayCardName: {
    fontSize: "12px", fontWeight: "700",
    color: "#fff", fontFamily: "'Poppins',sans-serif",
    whiteSpace: "nowrap", overflow: "hidden",
    textOverflow: "ellipsis", maxWidth: "120px",
  },
  todayCardSev: {
    fontSize: "10px", fontWeight: "600",
    fontFamily: "'Poppins',sans-serif",
    marginTop: "2px",
  },
  todayCardTime: {
    fontSize: "10px", color: "rgba(255,255,255,0.45)",
    fontFamily: "'Poppins',sans-serif",
    marginTop: "2px",
  },
};
