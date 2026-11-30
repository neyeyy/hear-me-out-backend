const express = require("express");
const router = express.Router();

const User = require("../models/User");
const Assessment = require("../models/Assessment");
const Mood = require("../models/Mood");
const authMiddleware = require("../middleware/authMiddleware");

router.get("/students", authMiddleware, async (req, res) => {
  try {
    // 1. GET ALL STUDENTS
    const students = await User.find({ role: "student" }, "name email yearLevel createdAt");

    // 2. ATTACH LATEST ASSESSMENT SEVERITY
    const studentsWithSeverity = await Promise.all(
      students.map(async (student) => {
        const latestAssessment = await Assessment.findOne({
          studentId: student._id
        }).sort({ createdAt: -1 });

        return {
          _id:       student._id,
          name:      student.name,
          email:     student.email,
          yearLevel: student.yearLevel || null,
          createdAt: student.createdAt,
          severity:  latestAssessment ? latestAssessment.severity : "LOW",
          score:     latestAssessment ? latestAssessment.score    : 0,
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
// view: the student's basic info plus their full assessment and mood history.
// (Appointment history is already loaded dashboard-wide via /appointments and
// filtered client-side, so it isn't duplicated here.)
router.get("/students/:id/profile", authMiddleware, async (req, res) => {
  try {
    const student = await User.findOne(
      { _id: req.params.id, role: "student" },
      "name email yearLevel createdAt"
    );
    if (!student) return res.status(404).json({ message: "Student not found" });

    const [assessments, moods] = await Promise.all([
      Assessment.find({ studentId: student._id }).sort({ createdAt: -1 }),
      Mood.find({ studentId: student._id }).sort({ createdAt: -1 }),
    ]);

    res.json({ student, assessments, moods });

  } catch (error) {
    console.log("❌ Fetch student profile error:", error.message);
    res.status(500).json({ message: "Server error" });
  }
});

module.exports = router;