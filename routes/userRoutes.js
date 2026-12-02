const express = require("express");
const router = express.Router();

const User = require("../models/User");
const Assessment = require("../models/Assessment");
const Mood = require("../models/Mood");
const CounselorNote = require("../models/CounselorNote");
const authMiddleware = require("../middleware/authMiddleware");
const { createFollowupAppointment } = require("../controllers/appointmentController");

router.get("/students", authMiddleware, async (req, res) => {
  try {
    // 1. GET ALL STUDENTS
    const students = await User.find({ role: "student" }, "name email yearLevel createdAt");

    // 2. ATTACH LATEST ASSESSMENT SEVERITY AND CASE STATUS
    const studentsWithSeverity = await Promise.all(
      students.map(async (student) => {
        const [latestAssessment, latestNote] = await Promise.all([
          Assessment.findOne({ studentId: student._id }).sort({ createdAt: -1 }),
          CounselorNote.findOne({ studentId: student._id }).sort({ createdAt: -1 }),
        ]);

        return {
          _id:        student._id,
          name:       student.name,
          email:      student.email,
          yearLevel:  student.yearLevel || null,
          createdAt:  student.createdAt,
          severity:   latestAssessment ? latestAssessment.severity : "LOW",
          score:      latestAssessment ? latestAssessment.score    : 0,
          caseStatus: latestNote ? latestNote.caseStatus : "ACTIVE",
          safetyFlag: latestAssessment ? !!latestAssessment.phq9Item9Flag : false,
        };
      })
    );

    // 3. SEND RESPONSE
    res.json({ students: studentsWithSeverity });

  } catch (error) {
    console.log("❌ Fetch students error:", error.message);
    res.status(500).json({ message: "Server error" });
  }
});

// GET /api/users/students/:id/profile — powers the counselor's Student Profile
// view: the student's basic info plus their full assessment, mood, and
// counselor-note history. (Appointment history is already loaded dashboard-wide
// via /appointments and filtered client-side, so it isn't duplicated here.)
router.get("/students/:id/profile", authMiddleware, async (req, res) => {
  try {
    const student = await User.findOne(
      { _id: req.params.id, role: "student" },
      "name email yearLevel createdAt followUpRequested followUpRequestedAt"
    );
    if (!student) return res.status(404).json({ message: "Student not found" });

    const [assessments, moods, notes] = await Promise.all([
      Assessment.find({ studentId: student._id }).sort({ createdAt: -1 }),
      Mood.find({ studentId: student._id }).sort({ createdAt: -1 }),
      CounselorNote.find({ studentId: student._id }).sort({ createdAt: -1 }).populate("counselorId", "name"),
    ]);

    const caseStatus = notes.length > 0 ? notes[0].caseStatus : "ACTIVE";

    res.json({ student, assessments, moods, notes, caseStatus });

  } catch (error) {
    console.log("❌ Fetch student profile error:", error.message);
    res.status(500).json({ message: "Server error" });
  }
});

// POST /api/users/students/:id/notes — counselor adds a structured
// post-session note to a student's profile: identified concerns, what was
// discussed/observed, interventions provided, the recommended next action
// and follow-up date, and the resulting case status.
const CASE_STATUSES = ['ACTIVE', 'UNDER_MONITORING', 'REFERRED', 'RESOLVED'];
router.post("/students/:id/notes", authMiddleware, async (req, res) => {
  try {
    const text = (req.body.text || "").trim();
    if (!text) return res.json({ success: false, message: "Note text is required" });

    const student = await User.findOne({ _id: req.params.id, role: "student" });
    if (!student) return res.status(404).json({ success: false, message: "Student not found" });

    const concerns = Array.isArray(req.body.concerns)
      ? req.body.concerns.filter(c => typeof c === "string" && c.trim()).map(c => c.trim())
      : [];
    const caseStatus = CASE_STATUSES.includes(req.body.caseStatus) ? req.body.caseStatus : "ACTIVE";

    const note = await CounselorNote.create({
      studentId:     student._id,
      counselorId:   req.user.id,
      text,
      concerns,
      interventions: (req.body.interventions || "").trim(),
      nextAction:    (req.body.nextAction || "").trim(),
      followUpDate:  req.body.followUpDate || null,
      caseStatus,
    });
    await note.populate("counselorId", "name");

    res.json({ success: true, note });

  } catch (error) {
    console.log("❌ Create counselor note error:", error.message);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// POST /api/users/students/:id/request-followup — counselor requests an
// out-of-cycle reassessment; the student is prompted to retake the
// PHQ-9/GAD-7 on next login (same mechanism as the automatic 30-day due
// date). It also tries to book an actual follow-up session right away —
// awaiting the STUDENT's confirmation, same as a counselor-proposed
// reschedule — so the student isn't just left with a silent flag; if they
// already have an active appointment, that booking is skipped and the flag
// alone still does its job.
router.post("/students/:id/request-followup", authMiddleware, async (req, res) => {
  try {
    const student = await User.findOneAndUpdate(
      { _id: req.params.id, role: "student" },
      { followUpRequested: true, followUpRequestedAt: new Date() },
      { new: true, fields: "followUpRequested followUpRequestedAt" }
    );
    if (!student) return res.status(404).json({ success: false, message: "Student not found" });

    const appointment = await createFollowupAppointment(req.params.id, req.app.get('io'));

    res.json({
      success: true,
      followUpRequested: student.followUpRequested,
      followUpRequestedAt: student.followUpRequestedAt,
      appointment,
    });

  } catch (error) {
    console.log("❌ Request follow-up error:", error.message);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// POST /api/users/students/:id/resolve-case — counselor manually resolves
// the case based on their professional evaluation. Recorded as a counselor
// note (case status RESOLVED) so it stays visible in the case history.
router.post("/students/:id/resolve-case", authMiddleware, async (req, res) => {
  try {
    const student = await User.findOne({ _id: req.params.id, role: "student" });
    if (!student) return res.status(404).json({ success: false, message: "Student not found" });

    const reason = (req.body.reason || "").trim() || "Case marked resolved by counselor.";

    const note = await CounselorNote.create({
      studentId:   student._id,
      counselorId: req.user.id,
      text:        reason,
      caseStatus:  "RESOLVED",
    });
    await note.populate("counselorId", "name");

    res.json({ success: true, note });

  } catch (error) {
    console.log("❌ Resolve case error:", error.message);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// DELETE /api/users/students/:id/notes/:noteId — counselor removes their own note.
router.delete("/students/:id/notes/:noteId", authMiddleware, async (req, res) => {
  try {
    await CounselorNote.deleteOne({
      _id: req.params.noteId,
      studentId: req.params.id,
      counselorId: req.user.id,
    });
    res.json({ success: true });

  } catch (error) {
    console.log("❌ Delete counselor note error:", error.message);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

module.exports = router;