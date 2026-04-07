const mongoose = require('mongoose');

const farmerSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  farmName: { type: String, required: true, trim: true },
  location: { type: String, required: true },
  landArea: { type: Number, required: true },
  landUnit: { type: String, enum: ['acres', 'hectares'], default: 'acres' },
  cropType: [String],
  income: { type: Number, default: 0 },
  notes: String,
  createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('Farmer', farmerSchema);
