const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema({
  name: { type: String, required: [true, 'Name is required'], trim: true, minlength: 2 },
  email: { type: String, required: [true, 'Email is required'], unique: true, lowercase: true, trim: true, match: [/^\S+@\S+\.\S+$/, 'Invalid email format'] },
  phone: { type: String, required: [true, 'Phone number is required'], unique: true, trim: true },
  password: { type: String, required: [true, 'Password is required'], minlength: 6 },
  isEmailVerified: { type: Boolean, default: false },
  emailVerifyToken: String,
  emailVerifyExpires: Date,
  // ── Password Reset ──────────────────────────────────────────────────────────
  passwordResetToken: String,
  passwordResetExpires: Date,
  // ── OTP ────────────────────────────────────────────────────────────────────
  otp: {
    code: String,
    expires: Date,
    type: { type: String, enum: ['phone', 'email'] }
  },
  role: { type: String, enum: ['farmer', 'admin'], default: 'farmer' },
  createdAt: { type: Date, default: Date.now }
});

userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 12);
  next();
});

userSchema.methods.comparePassword = async function (candidate) {
  return bcrypt.compare(candidate, this.password);
};

module.exports = mongoose.model('User', userSchema);
