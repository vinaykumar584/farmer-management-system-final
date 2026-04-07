const express = require('express');
const router = express.Router();
const Farmer = require('../models/Farmer');
const { protect } = require('../middleware/auth');

// All routes require auth
router.use(protect);

// GET all farmers for logged-in user
router.get('/', async (req, res) => {
  try {
    const farmers = await Farmer.find({ userId: req.user._id }).sort({ createdAt: -1 });
    res.json({ success: true, count: farmers.length, data: farmers });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST create farmer profile
router.post('/', async (req, res) => {
  try {
    const farmer = await Farmer.create({ ...req.body, userId: req.user._id });
    res.status(201).json({ success: true, data: farmer });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// PUT update farmer
router.put('/:id', async (req, res) => {
  try {
    const farmer = await Farmer.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id },
      req.body,
      { new: true, runValidators: true }
    );
    if (!farmer) return res.status(404).json({ success: false, message: 'Not found.' });
    res.json({ success: true, data: farmer });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// DELETE farmer
router.delete('/:id', async (req, res) => {
  try {
    const farmer = await Farmer.findOneAndDelete({ _id: req.params.id, userId: req.user._id });
    if (!farmer) return res.status(404).json({ success: false, message: 'Not found.' });
    res.json({ success: true, message: 'Deleted successfully.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
