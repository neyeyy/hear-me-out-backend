const express  = require("express");
const router   = express.Router();

const User           = require("../models/User");
const Mood           = require("../models/Mood");
const Appointment    = require("../models/Appointment");
const Assessment     = require("../models/Assessment");
const CounselorNote   = require("../models/CounselorNote");
const authMiddleware = require("../middleware/authMiddleware");

// GET /api/analytics/dashboard
// Optional ?from=<ISO date>&to=<ISO date> scopes the mood breakdown to that
// range — used by the Overview page's day/month/year filter.
router.get("/dashboard", async (req, res) => {
  try {
    const totalStudents        = await User.countDocuments({ role: "student" });
    const highRisk             = await Assessment.countDocuments({ severity: "HIGH" });
    const pendingAppointments  = await Appointment.countDocuments({ status: "PENDING" });
    const completedAppointments= await Appointment.countDocuments({ status: "COMPLETED" });

    const { from, to } = req.query;
    const moodMatchStage = (from && to)
      ? [{ $match: { createdAt: { $gte: new Date(from), $lte: new Date(to) } } }]
      : [];

    const moods = await Mood.aggregate([
      ...moodMatchStage,
      { $group: { _id: "$mood", count: { $sum: 1 } } }
    ]);

    // Year level breakdown
    const yearLevelRaw = await User.aggregate([
      { $match: { role: "student", yearLevel: { $ne: null } } },
      { $group: { _id: "$yearLevel", count: { $sum: 1 } } },
      { $sort: { _id: 1 } }
    ]);

    // Severity breakdown per year level
    const severityByYear = await Assessment.aggregate([
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: "$studentId",
          latestSeverity: { $first: "$severity" },
          latestScore:    { $first: "$score" },
        }
      },
      {
        $lookup: {
          from: "users",
          localField: "_id",
          foreignField: "_id",
          as: "student"
        }
      },
      { $unwind: "$student" },
      { $match: { "student.yearLevel": { $ne: null } } },
      {
        $group: {
          _id: { year: "$student.yearLevel", severity: "$latestSeverity" },
          count: { $sum: 1 }
        }
      }
    ]);

    res.json({
      totalStudents,
      highRisk,
      pendingAppointments,
      completedAppointments,
      moods,
      yearLevelBreakdown: yearLevelRaw,
      severityByYear,
    });

  } catch (err) {
    console.log(err);
    res.status(500).json({ message: "Server error" });
  }
});

/* ── Period-over-period comparison ───────────────────────────
   Pure descriptive statistics / rule-based comparisons — no AI/ML of
   any kind. Everything here is a count, a percentage, or a simple
   score-vs-previous-score direction check; the Guidance Office makes
   every actual judgment call.
   GET /api/analytics/comparison?period=all|week|month|year (default month)
   GET /api/analytics/comparison?period=custom&from=YYYY-MM-DD&to=YYYY-MM-DD
     &compareFrom=YYYY-MM-DD&compareTo=YYYY-MM-DD (optional — adds a comparison
     against that second range; omitted means totals only, no comparison)
─────────────────────────────────────────────────────────────── */
function startOfWeek(d) {
  const x = new Date(d);
  const diff = x.getDay() === 0 ? -6 : 1 - x.getDay();
  x.setDate(x.getDate() + diff);
  x.setHours(0, 0, 0, 0);
  return x;
}
function startOfMonth(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
function startOfYear(d)  { return new Date(d.getFullYear(), 0, 1); }

router.get("/comparison", authMiddleware, async (req, res) => {
  try {
    // A custom range needs valid from/to query dates to count as "custom" —
    // anything else (missing, unparsable, or from-after-to) falls back to month.
    const customFrom = req.query.from ? new Date(req.query.from) : null;
    const customTo   = req.query.to   ? new Date(req.query.to)   : null;
    const hasValidCustomRange =
      req.query.period === "custom" &&
      customFrom && customTo &&
      !isNaN(customFrom) && !isNaN(customTo) &&
      customFrom <= customTo;

    const period = hasValidCustomRange
      ? "custom"
      : (["all", "week", "month", "year"].includes(req.query.period) ? req.query.period : "month");
    const now = new Date();

    let currentFrom, currentTo, previousFrom, previousTo;
    if (period === "custom") {
      // req.query.from/to are plain "YYYY-MM-DD" strings, which Date parses
      // as UTC midnight — so the day boundaries have to be set in UTC too
      // (setUTCHours, not setHours). Using local-time setters here would
      // shift the window by the server's UTC offset, silently clipping a
      // day's worth of records off one end.
      currentFrom = new Date(customFrom); currentFrom.setUTCHours(0, 0, 0, 0);
      currentTo   = new Date(customTo);   currentTo.setUTCHours(23, 59, 59, 999);
      if (currentTo > now) currentTo = now;
      // A future "from" date (nothing to report yet) would otherwise clamp
      // currentTo below currentFrom, producing a reversed range.
      if (currentFrom > currentTo) currentFrom = currentTo;

      // Unlike the fixed periods, a custom range never guesses what
      // "previous" should mean — a counselor picking an arbitrary window
      // has no natural prior stretch to diff against. Only compareFrom/
      // compareTo (a second range the counselor picks explicitly) turns on
      // a comparison; otherwise this just reports totals for the one range.
      const compareFrom = req.query.compareFrom ? new Date(req.query.compareFrom) : null;
      const compareTo   = req.query.compareTo   ? new Date(req.query.compareTo)   : null;
      const hasValidCompareRange = compareFrom && compareTo && !isNaN(compareFrom) && !isNaN(compareTo) && compareFrom <= compareTo;
      if (hasValidCompareRange) {
        previousFrom = compareFrom; previousFrom.setUTCHours(0, 0, 0, 0);
        previousTo   = compareTo;   previousTo.setUTCHours(23, 59, 59, 999);
      } else {
        previousFrom = new Date(0);
        previousTo   = new Date(0);
      }
    } else if (period === "all") {
      // No prior stretch to compare an all-time total against — "previous"
      // is left as an empty window so every delta reads as a flat total.
      currentFrom  = new Date(0);
      currentTo    = now;
      previousFrom = new Date(0);
      previousTo   = new Date(0);
    } else if (period === "week") {
      currentFrom = startOfWeek(now);
      currentTo   = now;
      previousTo  = currentFrom;
      previousFrom = new Date(currentFrom); previousFrom.setDate(previousFrom.getDate() - 7);
    } else if (period === "year") {
      currentFrom  = startOfYear(now);
      currentTo    = now;
      previousTo   = currentFrom;
      previousFrom = new Date(currentFrom.getFullYear() - 1, 0, 1);
    } else {
      currentFrom  = startOfMonth(now);
      currentTo    = now;
      previousTo   = currentFrom;
      previousFrom = new Date(currentFrom.getFullYear(), currentFrom.getMonth() - 1, 1);
    }

    // current = [currentFrom, currentTo] inclusive "now"; previous = [previousFrom, previousTo) — the matching prior stretch of the same length.
    function bucketFor(date) {
      const d = new Date(date);
      if (d >= currentFrom && d <= currentTo) return "current";
      if (d >= previousFrom && d < previousTo) return "previous";
      return null;
    }

    /* 1. Assessment severity trend */
    const sevBucket = () => ({ HIGH: 0, MEDIUM: 0, LOW: 0, total: 0 });
    const severityTrend = { current: sevBucket(), previous: sevBucket() };
    const assessmentsInRange = await Assessment.find(
      { createdAt: { $gte: previousFrom, $lte: currentTo } },
      "severity createdAt"
    );
    assessmentsInRange.forEach(a => {
      const bucket = bucketFor(a.createdAt);
      if (!bucket) return;
      severityTrend[bucket][a.severity] = (severityTrend[bucket][a.severity] || 0) + 1;
      severityTrend[bucket].total += 1;
    });

    /* 2. Student assessment progress — each student's latest assessment in a
       period compared to the one immediately before it (improving = lower
       combined score, worsening = higher, unchanged = equal). A student's
       very first-ever assessment has nothing to compare against. */
    const allAssessments = await Assessment.find({}, "studentId score createdAt").sort({ createdAt: 1 });
    const byStudent = new Map();
    allAssessments.forEach(a => {
      const key = String(a.studentId);
      if (!byStudent.has(key)) byStudent.set(key, []);
      byStudent.get(key).push(a);
    });

    function computeProgress(from, to, inclusiveEnd) {
      const result = { improving: 0, worsening: 0, unchanged: 0, newBaseline: 0, total: 0 };
      byStudent.forEach(list => {
        let idx = -1;
        for (let i = list.length - 1; i >= 0; i--) {
          const t = list[i].createdAt;
          if (t >= from && (inclusiveEnd ? t <= to : t < to)) { idx = i; break; }
        }
        if (idx === -1) return;
        result.total += 1;
        if (idx === 0) { result.newBaseline += 1; return; }
        const curr = list[idx].score, prev = list[idx - 1].score;
        if (curr < prev) result.improving += 1;
        else if (curr > prev) result.worsening += 1;
        else result.unchanged += 1;
      });
      return result;
    }
    const assessmentProgress = {
      current:  computeProgress(currentFrom, currentTo, true),
      previous: computeProgress(previousFrom, previousTo, false),
    };

    /* 3. Counseling notes, identified concerns, and case-resolution events */
    const notesInRange = await CounselorNote.find(
      { createdAt: { $gte: previousFrom, $lte: currentTo } },
      "studentId concerns caseStatus createdAt"
    );
    const counselingTrend = { current: { notes: 0 }, previous: { notes: 0 } };
    const concernCounts   = { current: {}, previous: {} };
    const caseEvents      = { current: { resolved: 0 }, previous: { resolved: 0 } };
    notesInRange.forEach(n => {
      const bucket = bucketFor(n.createdAt);
      if (!bucket) return;
      counselingTrend[bucket].notes += 1;
      (n.concerns || []).forEach(c => {
        concernCounts[bucket][c] = (concernCounts[bucket][c] || 0) + 1;
      });
      if (n.caseStatus === "RESOLVED") caseEvents[bucket].resolved += 1;
    });
    const topList = (obj) => Object.entries(obj)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([concern, count]) => ({ concern, count }));
    const topConcerns = { current: topList(concernCounts.current), previous: topList(concernCounts.previous) };

    // Case "opened" = the student's earliest-ever counselor note.
    const allNotes = await CounselorNote.find({}, "studentId createdAt").sort({ createdAt: 1 });
    const firstNoteDate = new Map();
    allNotes.forEach(n => {
      const key = String(n.studentId);
      if (!firstNoteDate.has(key)) firstNoteDate.set(key, n.createdAt);
    });
    const casesOpened = { current: 0, previous: 0 };
    firstNoteDate.forEach(date => {
      const bucket = bucketFor(date);
      if (bucket) casesOpened[bucket] += 1;
    });

    // Snapshot of every student's CURRENT case status (their most recent note).
    const latestNoteStatus = await CounselorNote.aggregate([
      { $sort: { createdAt: -1 } },
      { $group: { _id: "$studentId", caseStatus: { $first: "$caseStatus" } } },
    ]);
    const caseStatusNow = { ACTIVE: 0, UNDER_MONITORING: 0, REFERRED: 0, RESOLVED: 0 };
    latestNoteStatus.forEach(n => {
      caseStatusNow[n.caseStatus] = (caseStatusNow[n.caseStatus] || 0) + 1;
    });

    /* 4. Appointment / counseling-session trend.
       "booked" is bucketed by when the appointment was created, but an
       appointment can be booked in one period and only resolved (done/missed/
       cancelled) in a later one — so each outcome is bucketed by the date
       that outcome actually happened, not the booking date. That means every
       appointment ever made has to be scanned, not just ones created within
       the two windows being compared. */
    const apptBucket = () => ({ booked: 0, done: 0, missed: 0, cancelled: 0 });
    const appointmentTrend = { current: apptBucket(), previous: apptBucket() };
    const allAppts = await Appointment.find(
      {},
      "status createdAt updatedAt missedAt cancelledAt"
    );
    allAppts.forEach(a => {
      const bookedBucket = bucketFor(a.createdAt);
      if (bookedBucket) appointmentTrend[bookedBucket].booked += 1;

      if (a.status === "DONE") {
        const doneBucket = bucketFor(a.updatedAt);
        if (doneBucket) appointmentTrend[doneBucket].done += 1;
      } else if (a.status === "MISSED") {
        const missedBucket = bucketFor(a.missedAt || a.updatedAt);
        if (missedBucket) appointmentTrend[missedBucket].missed += 1;
      } else if (a.status === "CANCELLED") {
        const cancelledBucket = bucketFor(a.cancelledAt || a.updatedAt);
        if (cancelledBucket) appointmentTrend[cancelledBucket].cancelled += 1;
      }
    });

    res.json({
      period,
      currentRange:  { from: currentFrom, to: currentTo },
      previousRange: { from: previousFrom, to: previousTo },
      severityTrend,
      assessmentProgress,
      topConcerns,
      counselingTrend,
      appointmentTrend,
      caseEvents,
      casesOpened,
      caseStatusNow,
    });

  } catch (err) {
    console.log("❌ Analytics comparison error:", err.message);
    res.status(500).json({ message: "Server error" });
  }
});

module.exports = router;
