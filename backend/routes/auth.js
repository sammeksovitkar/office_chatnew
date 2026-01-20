// office-chat-backend/routes/auth.js
const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const ActivityLog = require('../models/ActivityLog'); // <--- Add this line

// Register User
const nodemailer = require('nodemailer');

// 🟢 NODEMAILER CONFIGURATION
const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: process.env.EMAIL_USER, // Your Gmail address
        pass: process.env.EMAIL_PASS // Your 16-character App Password
    }
});


router.post('/register', async (req, res) => {
    try {
        const { name, staffId, email, password, mobileNumber } = req.body;
        
        // 1. Check for duplicates
        const existingUser = await User.findOne({ 
            $or: [{ staffId }, { email }, { mobileNumber }] 
        });

        if (existingUser) {
            let field = "User ID";
            if (existingUser.email === email) field = "Email";
            if (existingUser.mobileNumber === mobileNumber) field = "Mobile Number";
            return res.status(400).json({ msg: `${field} already exists` });
        }

        // 2. Hash Password
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);

        // 3. Save User to Database
        const newUser = new User({ 
            name, 
            staffId, 
            email, 
            password: hashedPassword, 
            mobileNumber 
        });
        await newUser.save();

        // 4. 🟢 SEND EMAIL WITH CREDENTIALS
        const mailOptions = {
            from: '"Office Admin" <your-email@gmail.com>',
            to: email,
            subject: 'Welcome! Your Office Chat Credentials',
            html: `
                <div style="font-family: Arial, sans-serif; border: 1px solid #ddd; padding: 20px; border-radius: 10px;">
                    <h2 style="color: #4CAF50;">Welcome to the Team, ${name}!</h2>
                    <p>Your account has been created successfully. You can now log in using the following credentials:</p>
                    <hr/>
                    <p><strong>Staff ID:</strong> ${staffId}</p>
                    <p><strong>Password:</strong> ${password}</p>
                    <hr/>
                    // <p style="color: #ff0000;">Please change your password after your first login for security.</p>
                    <br/>
                    <p>Regards,<br/>Office Management Team</p>
                </div>
            `
        };

        transporter.sendMail(mailOptions, (error, info) => {
            if (error) {
                console.error("Email Error:", error);
            } else {
                console.log('Email sent: ' + info.response);
            }
        });

        // 5. Success Response
        res.status(201).json({ msg: 'Staff registered successfully. Credentials sent to their Email.' });

    } catch (err) {
        console.error("Registration Error:", err); 
        res.status(500).json({ msg: 'Server Error', error: err.message });
    }
});

// Login User
// Login User
router.post('/login', async (req, res) => {
    try {
        // 🟢 Change this to 'identifier' to handle both Email or StaffID
        const { staffId, password } = req.body; 

        if (!staffId || !password) {
            return res.status(400).json({ msg: 'Please enter all fields' });
        }

        // 🟢 FIX: Search for BOTH staffId OR email
        const user = await User.findOne({
            $or: [
                { staffId: staffId },
                { email: staffId }
            ]
        });

        if (!user) {
            return res.status(400).json({ msg: 'Invalid Credentials' });
        }

        // 🟢 Check password
        const isMatch = await bcrypt.compare(password, user.password);
        
        if (!isMatch) {
            return res.status(400).json({ msg: 'Invalid Credentials' });
        }

        const payload = {
            user: {
                id: user.id,
                role: user.role
            }
        };

        const token = jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '1d' });

        res.json({ 
            token, 
            user: { 
                id: user.id, 
                name: user.name, 
                staffId: user.staffId, 
                email: user.email, 
                role: user.role 
            } 
        });

    } catch (err) {
        console.error("Login Error:", err.message);
        res.status(500).send('Server Error');
    }
});

// --- GET Activity Logs (Updated with Receiver) ---
router.get('/activity-logs', async (req, res) => {
    try {
        const logs = await ActivityLog.find()
            .populate('userId', 'name staffId')
            .populate('receiverId', 'name staffId') // <--- Populate Receiver details
            .sort({ timestamp: -1 })
            .limit(100);


        const flattenedLogs = logs.map(log => {
            const dateObj = new Date(log.timestamp);
            const formattedDate = dateObj.toLocaleDateString('en-GB', {
                day: '2-digit', month: 'short', year: 'numeric'
            });
            const formattedTime = dateObj.toLocaleTimeString('en-US', {
                hour: '2-digit', minute: '2-digit', hour12: true
            });

            return {
                _id: log._id,
                staffId: log.userId?.staffId || "N/A",
                userName: log.userId?.name || "Unknown",
                action: log.action,
                receiver: log.receiverId ? `${log.receiverId.name} (${log.receiverId.staffId})` : "N/A", // <--- Added this
                details: log.details,
                ipAddress: log.ipAddress,
                time: `${formattedDate} ${formattedTime}`
            };
        });
        res.json(flattenedLogs);
    } catch (err) {
        res.status(500).json({ message: "Error fetching logs" });
    }
});

module.exports = router;