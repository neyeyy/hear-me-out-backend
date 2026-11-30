const mongoose = require('mongoose');

const counselorNoteSchema = new mongoose.Schema({
  studentId:   { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  counselorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  text:        { type: String, required: true, trim: true },

  // Case management fields — captured per post-session note so the case's
  // progression over time stays visible, not just its current state.
  concerns:      { type: [String], default: [] }, // e.g. Academic, Family, Financial, Personal, Other
  interventions: { type: String, trim: true, default: "" },
  nextAction:    { type: String, trim: true, default: "" },
  followUpDate:  { type: Date, default: null },
  caseStatus: {
    type: String,
    enum: ['ACTIVE', 'UNDER_MONITORING', 'REFERRED', 'RESOLVED'],
    default: 'ACTIVE',
  },
}, { timestamps: true });

counselorNoteSchema.index({ studentId: 1, createdAt: -1 });

module.exports = mongoose.model('CounselorNote', counselorNoteSchema);
