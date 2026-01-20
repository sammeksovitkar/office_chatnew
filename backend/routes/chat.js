const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const auth = require('../middleware/auth');
const Chat = require('../models/Chat');


// --- Multer Storage Configuration ---
const uploadDir = path.join(__dirname, '../uploads');
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir);
}

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
        cb(null, file.fieldname + '-' + Date.now() + path.extname(file.originalname));
    },
});

// 🟢 UPDATED: Included executable and binary MIME types
const allowedMimeTypes = [
    'image/jpeg', 'image/jpg', 'image/png', 'image/gif',
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain',
    'video/mp4',                   // 🎬 Added MP4 Video support
    'application/x-msdownload',     // .exe standard
    'application/x-debian-package', // .deb
    'application/gzip',
    'application/x-gzip',
    'application/octet-stream'      // fallback for many binaries
];

const upload = multer({
    storage: storage,
    limits: { fileSize: 1000 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const filetypes = /jpeg|jpg|png|gif|pdf|doc|docx|xls|xlsx|odt|txt|deb|apk|exe|gz/;
        const extname = filetypes.test(path.extname(file.originalname).toLowerCase());
        const mimetype = allowedMimeTypes.includes(file.mimetype.toLowerCase());

        if (mimetype || extname) {
            return cb(null, true);
        } else {
            cb(new Error('Error: File type not supported!'), false);
        }
    },
}).single('file');

// --- Routes ---

// @route   POST api/chats/text
router.post('/text', auth, async (req, res) => {
    const { chatId, content } = req.body;
    try {
        const newMessage = new Chat({
            sender: req.user.id,
            chatId,
            content,
            type: 'text',
            timestamp: Date.now(),
        });
        const savedMessage = await newMessage.save();
        await savedMessage.populate('sender', 'name');
        res.status(201).json(savedMessage);
    } catch (err) {
        console.error("Text Save Error:", err);
        res.status(500).send('Server Error saving text message');
    }
});

// @route   POST api/chats/upload
router.post('/upload', auth, (req, res) => {
    upload(req, res, async (err) => {
        if (err) {
            const errorMessage = err.message.includes('size') ? 'Error: File size too large (max 100MB).' : err.message;
            return res.status(400).json({ msg: errorMessage });
        }
        if (!req.file) {
            return res.status(400).json({ msg: 'No file selected' });
        }

        try {
            const fileUrl = `/uploads/${req.file.filename}`;

            // Determine message type for DB
            let messageType;
            if (req.file.mimetype.startsWith('image/')) {
                messageType = 'image';
            } else if (req.file.mimetype.startsWith('video/')) { 
    messageType = 'video'; // 🟢 This tells the frontend it's a video
            } else if (req.file.mimetype === 'application/pdf') {
                messageType = 'pdf';
            } else {
                messageType = 'document';
            }

            const newMessage = new Chat({
                sender: req.user.id,
                chatId: req.body.chatId, // Ensure your frontend sends this in FormData
                content: fileUrl,
                type: messageType,
                timestamp: Date.now(),
            });

            const savedMessage = await newMessage.save();
            await savedMessage.populate('sender', 'name');

            res.json(savedMessage);

        } catch (dbError) {
            // 🔴 CRITICAL: This log will tell you if your DB Schema is rejecting the 'document' type
            console.error('DB Save Error details:', dbError);
            res.status(500).json({
                msg: 'Server Error processing file message.',
                error: dbError.message
            });
        }
    });
});

// @route   GET api/chats/:chatId
router.get('/:chatId', auth, async (req, res) => {
    try {
        const messages = await Chat.find({ chatId: req.params.chatId })
            .populate('sender', 'name staffId')
            .sort({ timestamp: 1 });
        res.json(messages);
    } catch (err) {
        res.status(500).send('Server Error fetching history');
    }
});

// @route   PUT api/chats/:messageId
router.put('/:messageId', auth, async (req, res) => {
    try {
        const message = await Chat.findById(req.params.messageId);
        if (!message) return res.status(404).json({ msg: 'Message not found' });
        if (message.sender.toString() !== req.user.id) return res.status(401).json({ msg: 'Unauthorized' });

        message.content = req.body.content;
        message.edited = true;
        await message.save();

        if (req.io) {
            req.io.to(message.chatId).emit('message_edited', {
                messageId: message._id,
                newContent: message.content,
                chatId: message.chatId,
            });
        }
        res.json({ msg: 'Updated' });
    } catch (err) {
        res.status(500).send('Server Error');
    }
});

// @route   DELETE api/chats/:messageId
router.delete('/:messageId', auth, async (req, res) => {
    const { deleteForEveryone } = req.body;
    try {
        const message = await Chat.findById(req.params.messageId);
        if (!message) return res.status(404).json({ msg: 'Message not found' });
        if (message.sender.toString() !== req.user.id) return res.status(401).json({ msg: 'Unauthorized' });

        if (deleteForEveryone) {
            await Chat.deleteOne({ _id: req.params.messageId });
            if (req.io) {
                req.io.to(message.chatId).emit('message_deleted', {
                    messageId: req.params.messageId,
                    chatId: message.chatId,
                });
            }
            res.json({ msg: 'Deleted for everyone' });
        } else {
            res.json({ msg: 'Deleted locally' });
        }
    } catch (err) {
        res.status(500).send('Server Error');
    }
});

module.exports = router;