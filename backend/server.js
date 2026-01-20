const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs'); // 🟢 Added bcrypt for password hashing
require('dotenv').config();

const User = require('./models/User'); 
const ActivityLog = require('./models/ActivityLog');

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 5000;

// --- 🟢 NEW: Admin Seeding Logic ---
// Inside server.js
const seedAdmin = async () => {
    try {
        const userCount = await User.countDocuments();
        if (userCount === 0) {
            const salt = await bcrypt.genSalt(10);
            const hashedPassword = await bcrypt.hash('sammek', salt); // Password is 'sammek'

            const newAdmin = new User({
                staffId: 'S101',
                name: 'Super Admin',
                email: 'admin@office.com',
                password: hashedPassword, // Hashed once here
                mobileNumber: '8855802085',
                role: 'admin'
            });

            await newAdmin.save();
            console.log('✅ Admin Seeded: ID: S101 | Pass: sammek');
        }
    } catch (err) {
        console.error("❌ Seed Error:", err.message);
    }
};

// --- Middleware ---
app.use(express.json({ limit: '1000mb' }));
app.use(express.urlencoded({ limit: '1000mb', extended: true }));

app.use(cors({
    origin: [process.env.CORS_ORIGIN, process.env.CORS_ORIGIN2], 
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
}));

app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// --- Database Connection ---
mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/officechat')
    .then(async () => {
        console.log('✅ MongoDB connected');
        await seedAdmin(); // 🟢 Trigger seed after connection
    })
    .catch(err => console.log('❌ MongoDB connection error:', err));

// --- Activity Log Helper ---
const logActivity = async (userId, action, details = "", ipAddress = "Unknown", receiverId = null) => {
    try {
        await ActivityLog.create({ userId, action, details, ipAddress, receiverId });
    } catch (err) {
        console.error("Activity Log Error:", err.message);
    }
};

// --- IP Address Helper ---
const getClientIp = (socket) => {
    const forwarded = socket.handshake.headers['x-forwarded-for'];
    let ip = forwarded ? forwarded.split(',')[0] : socket.handshake.address;
    return ip.includes('::ffff:') ? ip.split(':').pop() : ip;
};

// --- API Routes ---
app.use('/api/auth', require('./routes/auth'));
app.use('/api/users', require('./routes/user')); 
app.use('/api/chats', require('./routes/chat'));

// --- Socket.IO Setup ---
const io = new Server(server, {
    cors: { origin: "*", methods: ['GET', 'POST'] }
});

// --- Socket Authentication Middleware ---
io.use(async (socket, next) => {
    const token = socket.handshake.auth.token;
    if (!token) return next(new Error('Authentication error'));
    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET || 'your_secret_key');
        const user = await User.findById(decoded.user.id).select('name staffId');
        if (!user) return next(new Error('User not found'));
        
        socket.user = { 
            id: user._id.toString(), 
            name: user.name, 
            staffId: user.staffId, 
            ip: getClientIp(socket) 
        };
        next();
    } catch (err) { 
        next(new Error('Authentication error')); 
    }
});

const activeSessions = new Set(); 

io.on('connection', async (socket) => {
    const currentUID = socket.user.id;
    const currentIP = socket.user.ip;

    socket.join(currentUID);

    if (!activeSessions.has(currentUID)) {
        activeSessions.add(currentUID);
        await logActivity(currentUID, "LOGIN", "User session started", currentIP);
    }
    
    await User.findByIdAndUpdate(currentUID, { lastActive: Date.now() });
    io.emit('user_status_update', { userId: currentUID, isOnline: true });

    socket.on('join_chat', (chatId) => {
        socket.rooms.forEach(room => {
            if (room !== socket.id && room !== currentUID) {
                socket.leave(room);
            }
        });
        socket.join(chatId);
    });

    socket.on('send_message', async (data) => {
        const targetReceiver = data.receiverId || null;
        const isGlobal = data.chatId === 'global-staff-group-id';

        if (data.fileUrl) {
            const fileInfo = `File: ${data.fileName || 'attachment'} | Path: ${data.fileUrl}`;
            await logActivity(currentUID, "FILE_UPLOAD", fileInfo, currentIP, targetReceiver);
        }
        
        io.to(data.chatId).emit('receive_message', data);
        
        if (isGlobal) {
            socket.broadcast.emit('receive_message', data);
        } 
        else if (targetReceiver && targetReceiver !== currentUID) {
            io.to(targetReceiver).emit('receive_message', data);
        }
    });

    socket.on('typing', (data) => {
        socket.to(data.chatId).emit('typing_status', data);
    });

    socket.on('disconnect', () => {
        const sessionUID = currentUID;
        const sessionIP = currentIP;

        setTimeout(async () => {
            try {
                const allSockets = await io.fetchSockets();
                const isStillConnected = allSockets.some(s => s.user?.id === sessionUID);

                if (!isStillConnected && activeSessions.has(sessionUID)) {
                    activeSessions.delete(sessionUID); 
                    await logActivity(sessionUID, "LOGOUT", "User session ended", sessionIP);
                    
                    const lastActiveTime = Date.now();
                    await User.findByIdAndUpdate(sessionUID, { lastActive: lastActiveTime });
                    
                    io.emit('user_status_update', { 
                        userId: sessionUID, 
                        isOnline: false, 
                        lastActive: lastActiveTime 
                    });
                }
            } catch (err) {
                console.error("Logout Process Error:", err.message);
            }
        }, 3000); 
    });
});

const serverInstance = server.listen(PORT, () => {});

serverInstance.timeout = 600000; 
serverInstance.keepAliveTimeout = 600000;
serverInstance.headersTimeout = 601000;