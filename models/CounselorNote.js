const mongoose = require('mongoose');

const counselorNoteSchema = new mongoose.Schema({
  studentId:   { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  counselorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  text:        { type: String, required: true, trim: true },
}, { timestamps: true });

counselorNoteSchema.index({ studentId: 1, createdAt: -1 });

module.exports = mongoose.model('CounselorNote', counselorNoteSchema);
