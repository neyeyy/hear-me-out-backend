const Appointment = require('../models/Appointment');
const Assessment = require('../models/Assessment');
const Message = require('../models/Message');

// How long past the scheduled time a PENDING appointment is given before
// it's considered missed.
const MISSED_GRACE_MINUTES = 15;

// Hard cap on how many students can be scheduled in a single day, regardless
// of how many individual time slots are technically still open.
const MAX_APPTS_PER_DAY = 4;

// "Second half of the day" = the PM session start (office hours are
// 9:00–11:30 AM / 1:00–3:30 PM, split by the 12–1 PM lunch break).
const VACANCY_CHECK_HOUR = 13;

/* ── Scheduling helpers ──────────────────────────────────────
   Office hours: Mon–Sat, 9:00–11:30 and 13:00–15:30 (30-min slots)
   Lunch break:  12:00–12:59 → no appointments
   Sunday: closed. Max 4 students booked per day.
─────────────────────────────────────────────────────────────── */
/* Valid 30-min slots: Mon–Sat, 9:00–11:30, then 13:00–15:30 (12:00–12:59 = lunch) */
const TIME_SLOTS = [
  { h: 9,  m: 0  }, { h: 9,  m: 30 },
  { h: 10, m: 0  }, { h: 10, m: 30 },
  { h: 11, m: 0  }, { h: 11, m: 30 },
  // 12:00–12:59 → lunch break, no appointments
  { h: 13, m: 0  }, { h: 13, m: 30 },
  { h: 14, m: 0  }, { h: 14, m: 30 },
  { h: 15, m: 0  }, { h: 15, m: 30 },
];

// Session length by severity — a more severe case gets a longer session.
const DURATION_BY_SEVERITY = { HIGH: 60, MEDIUM: 60, LOW: 30 };
function durationFor(severity) { return DURATION_BY_SEVERITY[severity] || 30; }

// Older appointments (created before session lengths existed) have no
// durationMinutes stored — derive it from their severity instead of
// silently treating them as a 30-min LOW session.
function effectiveDuration(appt) { return appt.durationMinutes || durationFor(appt.severity); }

// Advance Sunday → Monday. Saturday is a regular office day (a counselor is
// in on Saturdays), so it's left alone.
function skipToWeekday(date) {
  const d = new Date(date);
  const dow = d.getDay();
  if (dow === 0) d.setDate(d.getDate() + 1);
  return d;
}

// How many students are already counted against this calendar day's cap?
// Counts every status except CANCELLED — a MISSED appointment still used up
// one of that day's 4 slots, so it must keep counting against the cap
// instead of quietly freeing up room for another booking.
async function countActiveApptsOnDay(date, excludeApptId) {
  const dayStart = new Date(date); dayStart.setHours(0, 0, 0, 0);
  const dayEnd   = new Date(date); dayEnd.setHours(23, 59, 59, 999);
  const query = {
    scheduleDate: { $gte: dayStart, $lte: dayEnd },
    status: { $ne: 'CANCELLED' },
  };
  if (excludeApptId) query._id = { $ne: excludeApptId };
  return Appointment.countDocuments(query);
}

// A slot must not run into the 12–1 PM lunch break or past the 4 PM close.
function slotFitsOfficeHours(slot, durationMinutes) {
  const startMin = slot.h * 60 + slot.m;
  const endMin   = startMin + durationMinutes;
  const LUNCH_START = 12 * 60, CLOSE = 16 * 60;
  return startMin < LUNCH_START ? endMin <= LUNCH_START : endMin <= CLOSE;
}

// Does [candidateStart, candidateStart+durationMinutes) overlap any existing
// active appointment that day? Each existing appointment uses its OWN stored
// duration (older records default to 30 min).
async function hasOverlap(candidateStart, durationMinutes, excludeApptId) {
  const dayStart = new Date(candidateStart); dayStart.setHours(0, 0, 0, 0);
  const dayEnd   = new Date(candidateStart); dayEnd.setHours(23, 59, 59, 999);

  const query = {
    scheduleDate: { $gte: dayStart, $lte: dayEnd },
    status: { $in: ['AWAITING_CONFIRMATION', 'AWAITING_STUDENT_CONFIRMATION', 'PENDING', 'ONGOING'] },
  };
  if (excludeApptId) query._id = { $ne: excludeApptId };

  const existing = await Appointment.find(query);
  const candidateEnd = new Date(candidateStart.getTime() + durationMinutes * 60000);

  return existing.some(a => {
    const aStart = new Date(a.scheduleDate);
    const aEnd   = new Date(aStart.getTime() + effectiveDuration(a) * 60000);
    return candidateStart < aEnd && aStart < candidateEnd;
  });
}

// Find the first open slot — long enough for durationMinutes, without
// crossing lunch/close — starting daysFromNow weekdays out.
async function findNextAvailableSlot(daysFromNow, durationMinutes = 30) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // Start candidate on the target day, skipping any weekend
  let candidate = skipToWeekday(new Date(today.getTime()));
  candidate.setDate(today.getDate() + daysFromNow);
  candidate = skipToWeekday(candidate); // re-check after adding days

  for (let attempt = 0; attempt < 30; attempt++) {
    const dayFull = (await countActiveApptsOnDay(candidate)) >= MAX_APPTS_PER_DAY;
    if (!dayFull) {
      for (const slot of TIME_SLOTS) {
        if (!slotFitsOfficeHours(slot, durationMinutes)) continue;
        const result = new Date(candidate);
        result.setHours(slot.h, slot.m, 0, 0);
        if (!(await hasOverlap(result, durationMinutes))) return result;
      }
    }

    // Day is full (or all slots taken/too short) — advance to next workday
    candidate.setDate(candidate.getDate() + 1);
    candidate = skipToWeekday(candidate);
  }

  // Fallback: first slot on the target weekday (should almost never reach here)
  const fallback = new Date(today);
  fallback.setDate(today.getDate() + daysFromNow);
  const fallbackDay = skipToWeekday(fallback);
  fallbackDay.setHours(9, 0, 0, 0);
  return fallbackDay;
}

// Find the next open slot LATER TODAY only (no rollover to another day).
// Returns null if today is a weekend, already past office hours, or fully booked.
async function findNextAvailableSlotToday(durationMinutes = 30) {
  const now = new Date();
  if (now.getDay() === 0) return null; // Sunday, closed
  if ((await countActiveApptsOnDay(now)) >= MAX_APPTS_PER_DAY) return null; // day fully booked

  for (const slot of TIME_SLOTS) {
    if (!slotFitsOfficeHours(slot, durationMinutes)) continue;
    const slotDate = new Date(now);
    slotDate.setHours(slot.h, slot.m, 0, 0);
    if (slotDate <= now) continue; // slot already passed
    if (!(await hasOverlap(slotDate, durationMinutes))) return slotDate;
  }
  return null;
}

// Validate a manually-set schedule date
// Rules: Mon–Sat only, 9:00 AM – 3:59 PM, no 12:xx (lunch), must be :00 or :30,
// and the session (durationMinutes long) must not cross lunch or run past close.
function isValidScheduleSlot(date, durationMinutes = 30) {
  const d   = new Date(date);
  const dow = d.getDay();
  if (dow === 0) return false;   // Sunday, closed

  const h = d.getHours();
  const m = d.getMinutes();

  if (h < 9 || h >= 16)  return false;        // outside 9 AM – 4 PM
  if (h === 12)          return false;         // 12:00–12:59 lunch break
  if (m !== 0 && m !== 30) return false;       // must be on :00 or :30

  return slotFitsOfficeHours({ h, m }, durationMinutes);
}

function formatSlotLabel(h, m) {
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

// Shared "Mon, Jan 5, 2:30 PM" style used by every schedule-change chat notice.
function formatApptDateTime(d) {
  return new Date(d).toLocaleString("en-US", {
    weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
}

// 📅 GET AVAILABLE SLOTS for a given date — powers the student's booking calendar.
// Never reveals who a slot is booked by, only whether it's open.
exports.getAvailableSlots = async (req, res) => {
  try {
    const { date } = req.query;
    if (!date) return res.json({ success: false, message: "Date is required" });

    const day = new Date(`${date}T00:00:00`);
    if (isNaN(day.getTime())) return res.json({ success: false, message: "Invalid date" });

    // Session length depends on the student's own latest severity
    const latestAssessment = await Assessment.findOne({ studentId: req.user.id }).sort({ createdAt: -1 });
    const durationMinutes = durationFor(latestAssessment?.severity);

    if (day.getDay() === 0) {
      return res.json({
        success: true,
        date,
        durationMinutes,
        slots: TIME_SLOTS.map(sl => ({
          value: `${String(sl.h).padStart(2, "0")}:${String(sl.m).padStart(2, "0")}`,
          label: formatSlotLabel(sl.h, sl.m),
          available: false,
        })),
      });
    }

    const dayStart = new Date(day); dayStart.setHours(0, 0, 0, 0);
    const dayEnd   = new Date(day); dayEnd.setHours(23, 59, 59, 999);

    // Overlap detection only cares about slots someone is actually still
    // coming to; the day cap counts everyone scheduled that day except
    // CANCELLED, so a MISSED appointment still counts against the limit.
    const existing = await Appointment.find({
      scheduleDate: { $gte: dayStart, $lte: dayEnd },
      status: { $in: ["AWAITING_CONFIRMATION", "AWAITING_STUDENT_CONFIRMATION", "PENDING", "ONGOING"] },
    });
    const dayCount = await Appointment.countDocuments({
      scheduleDate: { $gte: dayStart, $lte: dayEnd },
      status: { $ne: "CANCELLED" },
    });
    const dayFull = dayCount >= MAX_APPTS_PER_DAY;

    const now = new Date();
    const slots = TIME_SLOTS.map(sl => {
      const slotDate = new Date(day);
      slotDate.setHours(sl.h, sl.m, 0, 0);
      const slotEnd = new Date(slotDate.getTime() + durationMinutes * 60000);
      const fits = slotFitsOfficeHours(sl, durationMinutes);
      const overlaps = existing.some(a => {
        const aStart = new Date(a.scheduleDate);
        const aEnd   = new Date(aStart.getTime() + effectiveDuration(a) * 60000);
        return slotDate < aEnd && aStart < slotEnd;
      });
      return {
        value: `${String(sl.h).padStart(2, "0")}:${String(sl.m).padStart(2, "0")}`,
        label: formatSlotLabel(sl.h, sl.m),
        available: fits && slotDate > now && !overlaps && !dayFull,
      };
    });

    res.json({ success: true, date, durationMinutes, slots, dayFull });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
};


// 🧠 CREATE ASSESSMENT (NOW WITH AUTO APPOINTMENT)
exports.createAssessment = async (req, res) => {
  try {
    const studentId = req.user.id;
    const { answers } = req.body;

    if (!answers || !Array.isArray(answers)) {
      return res.status(400).json({
        success: false,
        message: "Answers are required"
      });
    }

    // ✅ COMPUTE SCORE
    const score = answers.reduce((sum, val) => sum + Number(val), 0);

    // ✅ DETERMINE SEVERITY
    let severity = "LOW";

    if (score >= 10) {
      severity = "HIGH";
    } else if (score >= 5) {
      severity = "MEDIUM";
    }

    // ✅ SAVE ASSESSMENT
    const assessment = await Assessment.create({
      studentId,
      answers,
      score,
      severity
    });

    // 🔥 AUTO CREATE APPOINTMENT IF HIGH
    if (severity === "HIGH") {

      const existing = await Appointment.findOne({
        studentId,
        status: { $in: ["PENDING", "ONGOING"] }
      });

      if (!existing) {

        const scheduleDate = await findNextAvailableSlot(1);

        const appointment = await Appointment.create({
          studentId,
          severity,
          assignedTo: "Guidance Counselor",
          scheduleDate,
          status: "PENDING"
        });

        console.log("✅ Appointment auto-created from assessment:", appointment);

      } else {
        console.log("ℹ️ Existing appointment found, skipping creation");
      }
    }

    res.json({
      success: true,
      message: "Assessment submitted",
      score,
      severity,
      assessment
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};


// 🔍 CHECK IF ASSESSMENT EXISTS
exports.checkAssessment = async (req, res) => {
  try {
    const studentId = req.user.id;

    const existing = await Assessment.findOne({ studentId });

    res.json({
      success: true,
      hasAssessment: !!existing
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message
    });
  }
};


// 🚀 CREATE APPOINTMENT — student-picked slot, or auto-scheduled (chat trigger / no date given)
exports.createAppointment = async (req, res) => {
  try {
    const studentId = req.user.id;
    const { scheduleDate: requestedDate, counselorChoice } = req.body || {};

    const existing = await Appointment.findOne({
      studentId,
      status: { $in: ["AWAITING_CONFIRMATION", "AWAITING_STUDENT_CONFIRMATION", "PENDING", "ONGOING"] }
    });

    if (existing) {
      return res.json({
        success: false,
        message: existing.status === "AWAITING_CONFIRMATION"
          ? "You already have an appointment request awaiting confirmation"
          : "You already have an active appointment"
      });
    }

    const latestAssessment = await Assessment.findOne({ studentId })
      .sort({ createdAt: -1 });

    if (!latestAssessment) {
      return res.json({
        success: false,
        message: "No assessment found"
      });
    }

    const severity = latestAssessment.severity;

    let assignedTo = "Student Assistant";

    if (severity === "HIGH") {
      assignedTo = "Guidance Counselor";
    } else if (severity === "MEDIUM") {
      assignedTo = "Review Needed";
    }

    const durationMinutes = durationFor(severity);
    let scheduleDate;

    if (requestedDate) {
      // Student picked a specific slot from the calendar — validate it's real and still open
      const d = new Date(requestedDate);
      if (isNaN(d.getTime()) || !isValidScheduleSlot(d, durationMinutes)) {
        return res.json({ success: false, message: "That's not a valid appointment slot." });
      }
      if (d <= new Date()) {
        return res.json({ success: false, message: "Please pick a future date and time." });
      }
      if (await hasOverlap(d, durationMinutes)) {
        return res.json({ success: false, message: "Sorry, that slot was just taken. Please pick another." });
      }
      if ((await countActiveApptsOnDay(d)) >= MAX_APPTS_PER_DAY) {
        return res.json({ success: false, message: "That day is fully booked (max 4 students). Please pick another date." });
      }
      scheduleDate = d;
    } else {
      // Scheduling priority by risk: HIGH -> earliest vacant slot (today if
      // still open), MEDIUM -> a day or two out, LOW -> 2-3 days out.
      if (severity === "HIGH") {
        scheduleDate = await findNextAvailableSlotToday(durationMinutes);
        if (!scheduleDate) scheduleDate = await findNextAvailableSlot(1, durationMinutes);
      } else {
        const daysOut = severity === "MEDIUM" ? 1 : 2;
        scheduleDate = await findNextAvailableSlot(daysOut, durationMinutes);
      }
    }

    const appointment = await Appointment.create({
      studentId,
      severity,
      assignedTo,
      counselorName: Appointment.resolveCounselorName(counselorChoice),
      scheduleDate,
      durationMinutes,
      status: "AWAITING_CONFIRMATION"
    });

    const io = req.app.get('io');
    const roomId = String(studentId);
    const confirmation = await Message.create({
      roomId,
      senderId: "system",
      message: `🕓 Appointment request sent for ${formatApptDateTime(scheduleDate)} with ${appointment.counselorName} — waiting for the counselor to confirm.`,
      seen: false,
    });
    io?.to(roomId).emit("receiveMessage", confirmation);
    io?.emit('appointmentsChanged');

    res.json({
      success: true,
      message: "Appointment request sent — awaiting counselor confirmation",
      appointment
    });

  } catch (error) {
    res.json({
      success: false,
      message: error.message
    });
  }
};


// 🔁 CREATE A FOLLOW-UP APPOINTMENT — called when a counselor requests a
// follow-up from a student's profile. Only creates one when the student has
// no active appointment already (so it never double-books them); otherwise
// returns null and the caller falls back to just flagging the follow-up
// request (which still prompts a reassessment on next login).
exports.createFollowupAppointment = async (studentId, io) => {
  const existing = await Appointment.findOne({
    studentId,
    status: { $in: ["AWAITING_CONFIRMATION", "AWAITING_STUDENT_CONFIRMATION", "PENDING", "ONGOING"] },
  });
  if (existing) return null;

  const latestAssessment = await Assessment.findOne({ studentId }).sort({ createdAt: -1 });
  const severity = latestAssessment?.severity || "LOW";
  const durationMinutes = durationFor(severity);
  const scheduleDate = await findNextAvailableSlot(2, durationMinutes);

  const appointment = await Appointment.create({
    studentId,
    severity,
    assignedTo: "Guidance Counselor",
    scheduleDate,
    durationMinutes,
    status: "AWAITING_STUDENT_CONFIRMATION",
    source: "follow-up",
  });

  const roomId = String(studentId);
  const notice = await Message.create({
    roomId,
    senderId: "system",
    message: `📅 Your counselor requested a follow-up session for ${formatApptDateTime(scheduleDate)}. Please confirm or decline.`,
    seen: false,
  });
  if (io) io.to(roomId).emit("receiveMessage", notice);
  io?.emit('appointmentsChanged');

  return appointment;
};


// 📊 GET ALL APPOINTMENTS
exports.getAllAppointments = async (req, res) => {
  try {
    const appointments = await Appointment.find()
      .populate('studentId', 'name email');

    const priorityOrder = {
      HIGH: 1,
      MEDIUM: 2,
      LOW: 3
    };

    appointments.sort((a, b) => {
      const severityCompare = priorityOrder[a.severity] - priorityOrder[b.severity];

      if (severityCompare === 0) {
        const dateA = a.scheduleDate ? new Date(a.scheduleDate) : new Date(9999, 0);
        const dateB = b.scheduleDate ? new Date(b.scheduleDate) : new Date(9999, 0);

        return dateA - dateB;
      }

      return severityCompare;
    });

    res.json({
      success: true,
      count: appointments.length,
      appointments
    });

  } catch (error) {
    res.json({
      success: false,
      message: error.message
    });
  }
};


// 🔥 GET MY APPOINTMENT (FIXED)
exports.getMyAppointment = async (req, res) => {
  try {
    const studentId = req.user.id;

    // ✅ GET ACTIVE FIRST
    let appointment = await Appointment.findOne({
      studentId,
      status: { $in: ["AWAITING_CONFIRMATION", "AWAITING_STUDENT_CONFIRMATION", "PENDING", "ONGOING"] }
    }).sort({ createdAt: -1 });

    // 🔁 FALLBACK TO LATEST
    if (!appointment) {
      appointment = await Appointment.findOne({ studentId })
        .sort({ createdAt: -1 });
    }

    res.json(appointment);

  } catch (error) {
    res.status(500).json({
      message: error.message
    });
  }
};


// ❌ CANCEL APPOINTMENT (student only — awaiting confirmation or already-confirmed)
exports.cancelAppointment = async (req, res) => {
  try {
    const { id } = req.params;
    const studentId = req.user.id;
    const { cancelReason } = req.body || {};

    const appointment = await Appointment.findById(id);
    if (!appointment)
      return res.json({ success: false, message: "Appointment not found" });

    if (String(appointment.studentId) !== String(studentId))
      return res.status(403).json({ success: false, message: "Not authorized" });

    if (!["AWAITING_CONFIRMATION", "PENDING"].includes(appointment.status))
      return res.json({ success: false, message: "Only pending appointments can be cancelled" });

    appointment.status = "CANCELLED";
    appointment.cancelledAt = new Date();
    appointment.cancelReason = cancelReason || null;
    await appointment.save();

    const io = req.app.get('io');
    const roomId = String(studentId);
    const notice = await Message.create({
      roomId,
      senderId: "system",
      message: `❌ Appointment for ${formatApptDateTime(appointment.scheduleDate)} was cancelled by the student.`,
      seen: false,
    });
    io?.to(roomId).emit("receiveMessage", notice);
    io?.emit('appointmentsChanged');

    res.json({ success: true, message: "Appointment cancelled", appointment });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
};


// ✅ CONFIRM APPOINTMENT (counselor approves a request that's awaiting confirmation)
exports.confirmAppointment = async (req, res) => {
  try {
    const { id } = req.params;
    const appointment = await Appointment.findById(id);
    if (!appointment)
      return res.json({ success: false, message: "Appointment not found" });

    if (appointment.status !== "AWAITING_CONFIRMATION")
      return res.json({ success: false, message: "Only appointments awaiting confirmation can be confirmed" });

    appointment.status = "PENDING";
    appointment.confirmedAt = new Date();
    await appointment.save();

    const io = req.app.get('io');
    const roomId = String(appointment.studentId);
    const notice = await Message.create({
      roomId,
      senderId: "system",
      message: `✅ Your appointment for ${formatApptDateTime(appointment.scheduleDate)} has been confirmed by the counselor.`,
      seen: false,
    });
    io?.to(roomId).emit("receiveMessage", notice);
    io?.emit('appointmentsChanged');

    res.json({ success: true, message: "Appointment confirmed", appointment });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
};


// ❌ DECLINE APPOINTMENT (counselor rejects a request awaiting confirmation,
// freeing the slot — recorded the same way a cancellation is)
exports.declineAppointment = async (req, res) => {
  try {
    const { id } = req.params;
    const { reason } = req.body || {};
    const appointment = await Appointment.findById(id);
    if (!appointment)
      return res.json({ success: false, message: "Appointment not found" });

    if (appointment.status !== "AWAITING_CONFIRMATION")
      return res.json({ success: false, message: "Only appointments awaiting confirmation can be declined" });

    appointment.status = "CANCELLED";
    appointment.cancelledAt = new Date();
    appointment.cancelReason = reason || "Declined by counselor";
    await appointment.save();

    const io = req.app.get('io');
    const roomId = String(appointment.studentId);
    const notice = await Message.create({
      roomId,
      senderId: "system",
      message: `❌ Your appointment request for ${formatApptDateTime(appointment.scheduleDate)} was declined by the counselor${reason ? `: ${reason}` : "."}`,
      seen: false,
    });
    io?.to(roomId).emit("receiveMessage", notice);
    io?.emit('appointmentsChanged');

    res.json({ success: true, message: "Appointment declined", appointment });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
};


// ✅ STUDENT CONFIRMS a counselor-proposed time (reschedule of a confirmed
// appointment, or a proactively-requested follow-up session)
exports.studentConfirmAppointment = async (req, res) => {
  try {
    const { id } = req.params;
    const studentId = req.user.id;
    const appointment = await Appointment.findById(id);
    if (!appointment)
      return res.json({ success: false, message: "Appointment not found" });

    if (String(appointment.studentId) !== String(studentId))
      return res.status(403).json({ success: false, message: "Not authorized" });

    if (appointment.status !== "AWAITING_STUDENT_CONFIRMATION")
      return res.json({ success: false, message: "Only a proposed time awaiting your confirmation can be confirmed" });

    appointment.status = "PENDING";
    appointment.confirmedAt = new Date();
    await appointment.save();

    const io = req.app.get('io');
    const roomId = String(studentId);
    const notice = await Message.create({
      roomId,
      senderId: "system",
      message: `✅ The student confirmed the appointment for ${formatApptDateTime(appointment.scheduleDate)}.`,
      seen: false,
    });
    io?.to(roomId).emit("receiveMessage", notice);
    io?.emit('appointmentsChanged');

    res.json({ success: true, message: "Appointment confirmed", appointment });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
};


// ❌ STUDENT DECLINES a counselor-proposed time — cancels it, freeing the
// slot, same as the reverse direction (counselor declining a request)
exports.studentDeclineAppointment = async (req, res) => {
  try {
    const { id } = req.params;
    const studentId = req.user.id;
    const { reason } = req.body || {};
    const appointment = await Appointment.findById(id);
    if (!appointment)
      return res.json({ success: false, message: "Appointment not found" });

    if (String(appointment.studentId) !== String(studentId))
      return res.status(403).json({ success: false, message: "Not authorized" });

    if (appointment.status !== "AWAITING_STUDENT_CONFIRMATION")
      return res.json({ success: false, message: "Only a proposed time awaiting your confirmation can be declined" });

    appointment.status = "CANCELLED";
    appointment.cancelledAt = new Date();
    appointment.cancelReason = reason || "Declined by student";
    await appointment.save();

    const io = req.app.get('io');
    const roomId = String(studentId);
    const notice = await Message.create({
      roomId,
      senderId: "system",
      message: `❌ The student declined the proposed appointment for ${formatApptDateTime(appointment.scheduleDate)}${reason ? `: ${reason}` : "."}`,
      seen: false,
    });
    io?.to(roomId).emit("receiveMessage", notice);
    io?.emit('appointmentsChanged');

    res.json({ success: true, message: "Appointment declined", appointment });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
};


// 📜 GET APPOINTMENT HISTORY (all appointments for this student)
exports.getAppointmentHistory = async (req, res) => {
  try {
    const studentId = req.user.id;
    const appointments = await Appointment.find({ studentId }).sort({ createdAt: -1 });
    res.json({ success: true, appointments });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
};


// 🔄 UPDATE STATUS + OPTIONAL RESCHEDULE
exports.updateAppointmentStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, scheduleDate } = req.body || {};

    const existingAppt = await Appointment.findById(id);
    if (!existingAppt) {
      return res.json({ success: false, message: "Appointment not found" });
    }
    const durationMinutes = existingAppt.durationMinutes || durationFor(existingAppt.severity);

    const update = {};

    if (status !== undefined) {
      const allowedStatus = ["PENDING", "ONGOING", "DONE"];
      if (!allowedStatus.includes(status)) {
        return res.json({ success: false, message: "Invalid status" });
      }
      update.status = status;
    }

    if (scheduleDate !== undefined) {
      const d = new Date(scheduleDate);
      if (isNaN(d.getTime())) {
        return res.json({ success: false, message: "Invalid date" });
      }
      if (!isValidScheduleSlot(d, durationMinutes)) {
        return res.json({ success: false, message: `Must be Monday–Saturday, 9 AM–4 PM, outside the 12–1 PM lunch break, on a 30-minute mark, and fit the student's ${durationMinutes}-minute session without crossing lunch or closing time.` });
      }
      if (await hasOverlap(d, durationMinutes, id)) {
        return res.json({ success: false, message: "That slot overlaps another appointment. Please pick another." });
      }
      if ((await countActiveApptsOnDay(d, id)) >= MAX_APPTS_PER_DAY) {
        return res.json({ success: false, message: "That day is fully booked (max 4 students). Please pick another date." });
      }
      update.scheduleDate = d;
      // Moving an already-confirmed appointment to a new time needs the
      // STUDENT to confirm it again — unless this request is itself the
      // counselor confirming a request that was awaiting their own
      // approval (status explicitly sent alongside), which goes straight
      // to PENDING instead.
      if (status === undefined && existingAppt.status === "PENDING") {
        update.status = "AWAITING_STUDENT_CONFIRMATION";
      }
    }

    if (Object.keys(update).length === 0) {
      return res.json({ success: false, message: "Nothing to update" });
    }

    const appointment = await Appointment.findByIdAndUpdate(id, update, { new: true });
    const io = req.app.get('io');

    // Only the schedule itself moving is worth a chat confirmation — a plain
    // status flip (e.g. marking DONE) doesn't need one.
    if (update.scheduleDate) {
      const wasConfirmedNow = existingAppt.status === "AWAITING_CONFIRMATION" && update.status === "PENDING";
      const needsStudentConfirm = update.status === "AWAITING_STUDENT_CONFIRMATION";
      const roomId = String(appointment.studentId);
      const message = wasConfirmedNow
        ? `✅ Your appointment has been confirmed for ${formatApptDateTime(appointment.scheduleDate)}.`
        : needsStudentConfirm
          ? `📅 The counselor proposed a new time for your appointment: ${formatApptDateTime(appointment.scheduleDate)}. Please confirm or decline.`
          : `📅 The counselor rescheduled your appointment to ${formatApptDateTime(appointment.scheduleDate)}.`;
      const notice = await Message.create({ roomId, senderId: "system", message, seen: false });
      io?.to(roomId).emit("receiveMessage", notice);
    }
    io?.emit('appointmentsChanged');

    res.json({ success: true, message: "Appointment updated", appointment });

  } catch (error) {
    res.json({ success: false, message: error.message });
  }
};


// ⏰ SWEEP: expire PENDING appointments whose slot has passed, notify the student
// Runs on an interval from server.js (needs `io` to push the chat message live).
exports.checkMissedAppointments = async (io) => {
  try {
    const cutoff = new Date(Date.now() - MISSED_GRACE_MINUTES * 60 * 1000);

    const overdue = await Appointment.find({
      status: "PENDING",
      scheduleDate: { $lt: cutoff },
    });

    for (const appt of overdue) {
      appt.status = "MISSED";
      appt.missedAt = new Date();
      await appt.save();

      const roomId = String(appt.studentId);
      const notice = await Message.create({
        roomId,
        senderId: "system",
        message: "You missed your schedule, unfortunately. Would you like to reschedule?",
        seen: false,
      });

      if (io) io.to(roomId).emit("receiveMessage", notice);
      console.log(`⏰ Appointment ${appt._id} expired (missed) — notice sent to room ${roomId}`);
    }
    if (overdue.length > 0) io?.emit('appointmentsChanged');
  } catch (error) {
    console.error("❌ checkMissedAppointments error:", error.message);
  }
};


// ⏰ SWEEP: alert a student the moment their appointment time arrives, and
// remind them of the grace period before it's marked missed.
// Runs on an interval from server.js (needs `io` to push the chat message live).
exports.checkStartingAppointments = async (io) => {
  try {
    const now = new Date();

    const starting = await Appointment.find({
      status: "PENDING",
      scheduleDate: { $lte: now },
      startAlertSentAt: null,
    });

    for (const appt of starting) {
      appt.startAlertSentAt = now;
      await appt.save();

      const roomId = String(appt.studentId);
      const notice = await Message.create({
        roomId,
        senderId: "system",
        message: `⏰ It's time for your appointment! You have a ${MISSED_GRACE_MINUTES}-minute grace period before it's marked as missed.`,
        seen: false,
      });

      if (io) io.to(roomId).emit("receiveMessage", notice);
      console.log(`⏰ Start alert sent to room ${roomId} for appointment ${appt._id}`);
    }
  } catch (error) {
    console.error("❌ checkStartingAppointments error:", error.message);
  }
};


// 📆 SWEEP: if today still has open slots after the PM session starts,
// offer students scheduled for TOMORROW the chance to move to today instead.
// Runs on an interval from server.js (needs `io` to push the chat message live).
exports.checkVacancyOffers = async (io) => {
  try {
    const now = new Date();
    if (now.getDay() === 0) return;                        // Sunday, closed
    if (now.getHours() < VACANCY_CHECK_HOUR) return;       // wait until the second half of the day

    const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1); tomorrow.setHours(0, 0, 0, 0);
    const tomorrowEnd = new Date(tomorrow); tomorrowEnd.setHours(23, 59, 59, 999);
    const todayStart = new Date(now); todayStart.setHours(0, 0, 0, 0);

    // Only offer once per appointment per day (skip ones already asked today)
    const candidates = await Appointment.find({
      status: "PENDING",
      scheduleDate: { $gte: tomorrow, $lte: tomorrowEnd },
      $or: [{ vacancyOfferedAt: null }, { vacancyOfferedAt: { $lt: todayStart } }],
    });

    for (const appt of candidates) {
      const duration = appt.durationMinutes || durationFor(appt.severity);
      const vacantSlot = await findNextAvailableSlotToday(duration);
      if (!vacantSlot) continue; // no slot today long enough for this student's session

      appt.vacancyOfferedAt = now;
      await appt.save();

      const roomId = String(appt.studentId);
      const notice = await Message.create({
        roomId,
        senderId: "system",
        message: "Hello, we have a vacant schedule today. Are you willing to move your appointment from tomorrow to today?",
        seen: false,
      });

      if (io) io.to(roomId).emit("receiveMessage", notice);
      console.log(`📆 Vacancy offer sent to room ${roomId} for appointment ${appt._id}`);
    }
  } catch (error) {
    console.error("❌ checkVacancyOffers error:", error.message);
  }
};


// ✅ ACCEPT VACANCY OFFER — student agrees to move their appointment to today
exports.acceptVacancyOffer = async (req, res) => {
  try {
    const studentId = req.user.id;

    const appt = await Appointment.findOne({
      studentId,
      status: { $in: ["PENDING", "ONGOING"] },
    });
    if (!appt) {
      return res.json({ success: false, message: "No active appointment found." });
    }

    const today   = new Date(); today.setHours(0, 0, 0, 0);
    const apptDay = new Date(appt.scheduleDate); apptDay.setHours(0, 0, 0, 0);
    if (apptDay <= today) {
      return res.json({ success: false, message: "Your appointment is already scheduled for today or earlier." });
    }

    const duration = appt.durationMinutes || durationFor(appt.severity);
    const slot = await findNextAvailableSlotToday(duration);
    if (!slot) {
      return res.json({ success: false, message: "Sorry, there are no more open slots today." });
    }

    appt.scheduleDate = slot;
    await appt.save();

    req.app.get('io')?.emit('appointmentsChanged');

    res.json({ success: true, message: "Appointment moved to today.", appointment: appt });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
};