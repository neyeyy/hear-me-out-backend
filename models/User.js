const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  name:      { type: String, required: true },
  email:     { type: String, required: true, unique: true },
  password:  { type: String, required: true },
  role:      { type: String, enum: ['student', 'counselor'], default: 'student' },
  studentId: {
    type: String,
    default: null,
    validate: {
      validator: v => v == null || /^0\d{10}$/.test(v),
      message: "Student ID must be 11 digits and start with 0 (e.g. 02000351322)",
    },
  },
  yearLevel: {
    type: String,
    enum: ['Grade 11', 'Grade 12', '1st Year', '2nd Year', '3rd Year', '4th Year'],
    default: null
  },
  resetToken:       { type: String, default: null },
  resetTokenExpiry: { type: Date,   default: null },

  // Set by a counselor to request an out-of-cycle reassessment; the student
  // is prompted to retake the PHQ-9/GAD-7 on next login, same as the
  // automatic 30-day due date. Cleared once they submit a new assessment.
  followUpRequested:   { type: Boolean, default: false },
  followUpRequestedAt: { type: Date,    default: null },
}, { timestamps: true });

userSchema.index({ email: 1 });
userSchema.index({ role: 1 });

module.exports = mongoose.model('User', userSchema);
