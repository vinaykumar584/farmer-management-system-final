const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const https = require('https');
const nodemailer = require('nodemailer');
const User = require('../models/User');
const { protect } = require('../middleware/auth');

// ─── HELPERS ──────────────────────────────────────────────────────────────────
function generateOTP() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

function signToken(id) {
  return jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '7d' });
}

// ─── EMAIL VIA RESEND API (works over HTTPS port 443 — never blocked) ─────────
function sendViaResend({ to, subject, html }) {
  return new Promise((resolve, reject) => {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey || apiKey.startsWith('re_') === false) {
      return reject(new Error('RESEND_NOT_CONFIGURED'));
    }

    const from = process.env.RESEND_FROM || 'Farmer System <onboarding@resend.dev>';
    const body = JSON.stringify({ from, to, subject, html });

    const options = {
      hostname: 'api.resend.com',
      path: '/emails',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body)
      }
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        const parsed = JSON.parse(data);
        if (res.statusCode >= 200 && res.statusCode < 300) {
          console.log('✅ Email sent via Resend! ID:', parsed.id);
          resolve(parsed);
        } else {
          reject(new Error('RESEND_ERROR: ' + (parsed.message || JSON.stringify(parsed))));
        }
      });
    });

    req.on('error', err => reject(new Error('RESEND_NETWORK: ' + err.message)));
    req.write(body);
    req.end();
  });
}

// ─── EMAIL VIA GMAIL SMTP (nodemailer fallback) ────────────────────────────────
function sendViaGmail({ to, subject, html }) {
  return new Promise(async (resolve, reject) => {
    const user = process.env.EMAIL_USER;
    const pass = process.env.EMAIL_PASS;

    if (!user || !pass || pass.trim() === '') {
      return reject(new Error('GMAIL_NOT_CONFIGURED'));
    }

    const configs = [
      { host: 'smtp.gmail.com', port: 465, secure: true },
      { host: 'smtp.gmail.com', port: 587, secure: false },
    ];

    let lastErr = null;
    for (const cfg of configs) {
      try {
        console.log(`   Trying Gmail SMTP port ${cfg.port}...`);
        const transporter = nodemailer.createTransport({
          host: cfg.host,
          port: cfg.port,
          secure: cfg.secure,
          auth: { user, pass },
          tls: { rejectUnauthorized: false },
          connectionTimeout: 8000,
          greetingTimeout: 8000,
          socketTimeout: 10000,
        });
        const info = await transporter.sendMail({
          from: `"🌾 Farmer Management System" <${user}>`,
          to, subject, html
        });
        console.log(`✅ Email sent via Gmail port ${cfg.port}! ID:`, info.messageId);
        return resolve(info);
      } catch (err) {
        lastErr = err;
        console.error(`❌ Gmail port ${cfg.port} failed:`, err.message);
      }
    }
    reject(new Error('GMAIL_FAILED: ' + lastErr.message));
  });
}

// ─── MASTER sendEmail — tries Resend first, then Gmail SMTP ──────────────────
async function sendEmail({ to, subject, html }) {
  console.log('\n📧 Sending email to:', to);

  // 1. Try Resend (HTTPS — always works)
  try {
    await sendViaResend({ to, subject, html });
    return { method: 'resend' };
  } catch (e) {
    console.warn('⚠️ Resend failed:', e.message);
  }

  // 2. Try Gmail SMTP fallback
  try {
    await sendViaGmail({ to, subject, html });
    return { method: 'gmail' };
  } catch (e) {
    console.warn('⚠️ Gmail SMTP failed:', e.message);
  }

  throw new Error('ALL_EMAIL_METHODS_FAILED');
}

// ─── OTP EMAIL TEMPLATE ───────────────────────────────────────────────────────
function otpEmailHtml(otp, email) {
  return `
  <div style="font-family:Arial,sans-serif;max-width:460px;margin:auto;padding:0;border-radius:16px;overflow:hidden;border:1px solid #c8e6c9">
    <div style="background:linear-gradient(135deg,#1e8449,#27ae60);padding:32px;text-align:center">
      <div style="font-size:48px">🌾</div>
      <h2 style="color:#fff;margin:10px 0 4px;font-size:22px">Your OTP Code</h2>
      <p style="color:rgba(255,255,255,0.8);font-size:13px;margin:0">Farmer Management System</p>
    </div>
    <div style="background:#f9fffe;padding:32px;text-align:center">
      <p style="color:#555;font-size:15px;margin:0 0 20px">Use this code to verify your account:</p>
      <div style="background:#fff;border:2px dashed #27ae60;border-radius:14px;padding:24px;display:inline-block;margin:0 auto">
        <div style="font-size:52px;font-weight:900;letter-spacing:16px;color:#1e8449;font-family:'Courier New',monospace">${otp}</div>
      </div>
      <p style="color:#888;font-size:13px;margin:20px 0 0">⏱ Valid for <strong>10 minutes</strong> only</p>
      <p style="color:#888;font-size:13px;margin:6px 0">🔒 Do not share this code with anyone</p>
      <hr style="border:none;border-top:1px solid #eee;margin:24px 0">
      <p style="color:#bbb;font-size:11px">Sent to ${email} | Farmer Management System 2026</p>
    </div>
  </div>`;
}

// ─── CORE OTP GENERATE + SEND ─────────────────────────────────────────────────
async function generateAndSendOTP(user) {
  const otp = generateOTP();
  const expires = new Date(Date.now() + 10 * 60 * 1000); // 10 min

  user.otp = { code: otp, expires, type: 'email' };
  await user.save();

  // Always log to terminal
  console.log('\n🔑 ─── OTP GENERATED ───────────────────');
  console.log('   Email  :', user.email);
  console.log('   OTP    :', otp);
  console.log('   Expires:', expires.toLocaleTimeString());
  console.log('────────────────────────────────────────\n');

  let emailSent = false;
  let emailError = null;

  try {
    await sendEmail({
      to: user.email,
      subject: '🔐 Your OTP Code - Farmer Management System',
      html: otpEmailHtml(otp, user.email)
    });
    emailSent = true;
  } catch (e) {
    emailError = e.message;
    console.error('❌ All email methods failed:', e.message);
  }

  return { emailSent, emailError, otp };
}

// ─── REGISTER ─────────────────────────────────────────────────────────────────
router.post('/register', async (req, res) => {
  try {
    const { name, email, phone, password } = req.body;
    if (!name || !email || !phone || !password)
      return res.status(400).json({ success: false, message: 'All fields are required.' });

    const cleanPhone = phone.trim().startsWith('+') ? phone.trim() : '+91' + phone.trim().replace(/^0/, '');

    if (await User.findOne({ email: email.toLowerCase() }))
      return res.status(400).json({ success: false, message: 'This email is already registered. Please login.' });
    if (await User.findOne({ phone: cleanPhone }))
      return res.status(400).json({ success: false, message: 'This phone is already registered. Please login.' });

    const user = await User.create({ name, email: email.toLowerCase(), phone: cleanPhone, password, isEmailVerified: false });
    const token = signToken(user._id);

    const { emailSent, emailError, otp } = await generateAndSendOTP(user);

    res.status(201).json({
      success: true,
      message: emailSent ? `✅ Account created! OTP sent to ${user.email}` : `✅ Account created! Email failed — OTP shown below.`,
      token,
      emailSent,
      emailError: emailError || null,
      devOtp: emailSent ? null : otp,   // show on screen if email failed
      user: { id: user._id, name: user.name, email: user.email, phone: user.phone, isEmailVerified: false }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── LOGIN ─────────────────────────────────────────────────────────────────────
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password)
      return res.status(400).json({ success: false, message: 'Email and password required.' });

    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user || !(await user.comparePassword(password)))
      return res.status(401).json({ success: false, message: 'Invalid email or password.' });

    const token = signToken(user._id);
    const { emailSent, emailError, otp } = await generateAndSendOTP(user);

    const maskedEmail = user.email[0] + '***@' + user.email.split('@')[1];

    res.json({
      success: true,
      message: emailSent ? `✅ OTP sent to ${maskedEmail}` : `✅ Login OK — email failed, OTP shown below.`,
      token,
      emailSent,
      emailError: emailError || null,
      devOtp: emailSent ? null : otp,   // show on screen if email failed
      user: { id: user._id, name: user.name, email: user.email, phone: user.phone, isEmailVerified: user.isEmailVerified }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─── VERIFY EMAIL (link) ──────────────────────────────────────────────────────
router.get('/verify-email/:token', async (req, res) => {
  try {
    const user = await User.findOne({ emailVerifyToken: req.params.token, emailVerifyExpires: { $gt: Date.now() } });
    if (!user) return res.status(400).send('<h2 style="font-family:Arial;color:#e74c3c;text-align:center;padding:60px">❌ Invalid or expired link.</h2>');
    user.isEmailVerified = true;
    user.emailVerifyToken = undefined;
    user.emailVerifyExpires = undefined;
    await user.save();
    res.send(`<html><body style="font-family:Arial;text-align:center;padding:60px;background:#f0fff4;margin:0">
      <div style="max-width:400px;margin:auto;padding:40px;background:#fff;border-radius:18px;box-shadow:0 8px 30px rgba(0,0,0,0.1)">
        <div style="font-size:56px">✅</div><h1 style="color:#27ae60;margin:16px 0">Email Verified!</h1>
        <p style="color:#555">Your account is now fully active.</p>
        <a href="http://localhost:${process.env.PORT || 5000}" style="display:inline-block;margin-top:24px;padding:12px 30px;background:#27ae60;color:white;border-radius:30px;text-decoration:none;font-weight:bold">Go to Dashboard →</a>
      </div></body></html>`);
  } catch (err) { res.status(500).send('<h2>Server error</h2>'); }
});

// ─── FORGOT PASSWORD ──────────────────────────────────────────────────────────
router.post('/forgot-password', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ success: false, message: 'Email is required.' });

    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user) return res.json({ success: true, message: 'If that email is registered, a reset link has been sent.' });

    const resetToken = crypto.randomBytes(32).toString('hex');
    user.passwordResetToken = resetToken;
    user.passwordResetExpires = new Date(Date.now() + 60 * 60 * 1000);
    await user.save();

    const resetUrl = `http://localhost:${process.env.PORT || 5000}?resetToken=${resetToken}`;
    try {
      await sendEmail({
        to: user.email,
        subject: '🔑 Reset Your Password - Farmer Management System',
        html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:36px;border-radius:14px;background:#f9fffe;border:1px solid #c8e6c9">
          <div style="text-align:center;margin-bottom:24px"><div style="font-size:48px">🌾</div><h2 style="color:#1e8449">Password Reset</h2></div>
          <p>Hello <strong>${user.name}</strong>, click below to reset your password (expires in 1 hour).</p>
          <div style="text-align:center;margin:28px 0">
            <a href="${resetUrl}" style="display:inline-block;padding:14px 36px;background:#e67e22;color:white;border-radius:30px;text-decoration:none;font-weight:bold">🔑 Reset My Password</a>
          </div>
          <p style="color:#999;font-size:13px;text-align:center">If you didn't request this, ignore this email.</p>
        </div>`
      });
      res.json({ success: true, message: 'Password reset link sent to your email.' });
    } catch (mailErr) {
      res.status(503).json({ success: false, message: '❌ Could not send reset email. Check your email config in .env', error: mailErr.message });
    }
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// ─── RESET PASSWORD ───────────────────────────────────────────────────────────
router.post('/reset-password', async (req, res) => {
  try {
    const { token, newPassword } = req.body;
    if (!token || !newPassword) return res.status(400).json({ success: false, message: 'Token and new password required.' });
    if (newPassword.length < 6) return res.status(400).json({ success: false, message: 'Password must be at least 6 characters.' });
    const user = await User.findOne({ passwordResetToken: token, passwordResetExpires: { $gt: Date.now() } });
    if (!user) return res.status(400).json({ success: false, message: '❌ Reset link invalid or expired.' });
    user.password = newPassword;
    user.passwordResetToken = undefined;
    user.passwordResetExpires = undefined;
    await user.save();
    res.json({ success: true, message: '✅ Password reset! You can now login.' });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// ─── SEND OTP (resend) ────────────────────────────────────────────────────────
router.post('/send-otp', protect, async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    const { emailSent, emailError, otp } = await generateAndSendOTP(user);

    const maskedEmail = user.email[0] + '***@' + user.email.split('@')[1];
    res.json({
      success: true,
      message: emailSent ? `✅ OTP sent to ${maskedEmail}` : `⚠️ Email failed — use OTP shown on screen`,
      emailSent,
      emailError: emailError || null,
      devOtp: emailSent ? null : otp
    });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// ─── VERIFY OTP ───────────────────────────────────────────────────────────────
router.post('/verify-otp', protect, async (req, res) => {
  try {
    const { otp } = req.body;
    if (!otp) return res.status(400).json({ success: false, message: 'OTP is required.' });

    const user = await User.findById(req.user._id);
    if (!user.otp || !user.otp.code)
      return res.status(400).json({ success: false, message: '⚠️ No OTP found. Please request a new one.' });
    if (new Date() > new Date(user.otp.expires))
      return res.status(400).json({ success: false, message: '⏰ OTP expired. Please request a new one.' });
    if (user.otp.code !== otp.toString().trim())
      return res.status(400).json({ success: false, message: '❌ Incorrect OTP. Try again.' });

    user.otp = undefined;
    user.isEmailVerified = true;
    await user.save();
    res.json({ success: true, message: '🎉 OTP verified! You are now logged in.' });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

// ─── GET ME ───────────────────────────────────────────────────────────────────
router.get('/me', protect, async (req, res) => {
  res.json({ success: true, user: req.user });
});

// ─── TEST EMAIL ───────────────────────────────────────────────────────────────
router.get('/test-email', async (req, res) => {
  try {
    const result = await sendEmail({
      to: process.env.EMAIL_USER || 'test@example.com',
      subject: '✅ Test Email - Farmer System',
      html: '<div style="font-family:Arial;padding:30px;text-align:center"><h2 style="color:#27ae60">🌾 Email is working!</h2><p>Your email config is correctly set up.</p></div>'
    });
    res.json({ success: true, message: `✅ Test email sent!`, method: result.method });
  } catch (err) {
    res.json({ success: false, message: err.message, tips: [
      '1. Add RESEND_API_KEY to .env (get free key at resend.com)',
      '2. OR fix Gmail: enable 2FA → create App Password → set EMAIL_USER & EMAIL_PASS in .env'
    ]});
  }
});

module.exports = router;
