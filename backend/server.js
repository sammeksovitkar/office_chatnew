const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const jwt = require('jsonwebtoken');
require('dotenv').config();

const User = require('./models/User'); 
const ActivityLog = require('./models/ActivityLog');

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 5000;


// 🟢 STEP 1: MOVE THIS TO THE TOP (Before routes and before other app.use)
app.use(express.json({ limit: '1000mb' }));
app.use(express.urlencoded({ limit: '1000mb', extended: true }));
// --- Middleware ---
app.use(cors({
    origin: [process.env.CORS_ORIGIN, process.env.CORS_ORIGIN2], 
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
}));
// app.use(express.json());

app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// --- Database Connection ---
mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/officechat')
    .then(() => console.log('✅ MongoDB connected'))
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
// app.use(express.json({ limit: '500mb' }));
// app.use(express.urlencoded({ limit: '500mb', extended: true }));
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
        
        // Store user data in socket object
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

// --- Memory Lock for Active Sessions ---
const activeSessions = new Set(); 



io.on('connection', async (socket) => {
    const currentUID = socket.user.id;
    const currentIP = socket.user.ip;

    // 1. Log LOGIN (Only if new session)
    if (!activeSessions.has(currentUID)) {
        activeSessions.add(currentUID);
        await logActivity(currentUID, "LOGIN", "User session started", currentIP);
    }
    
    // Update Online Status
    await User.findByIdAndUpdate(currentUID, { lastActive: Date.now() });
    io.emit('user_status_update', { userId: currentUID, isOnline: true });

    // 2. Chat & File Upload Logging
    socket.on('send_message', async (data) => {
        const targetReceiver = data.receiverId || null;

        if (data.fileUrl) {
            const fileInfo = `File: ${data.fileName || 'attachment'} | Path: ${data.fileUrl}`;
            await logActivity(currentUID, "FILE_UPLOAD", fileInfo, currentIP, targetReceiver);
        }
        
        // Broadcast to specific chat room
        socket.to(data.chatId).emit('receive_message', data);
    });

    // 3. Log LOGOUT (With Refresh/Reconnect Protection)
    socket.on('disconnect', () => {
        const sessionUID = currentUID;
        const sessionIP = currentIP;

        // Delay logging to check if user simply refreshed the page
        setTimeout(async () => {
            try {
                const allSockets = await io.fetchSockets();
                const isStillConnected = allSockets.some(s => s.user?.id === sessionUID);

                if (!isStillConnected && activeSessions.has(sessionUID)) {
                    // Remove from active memory
                    activeSessions.delete(sessionUID); 
                    
                    // Log Logout Activity
                    await logActivity(sessionUID, "LOGOUT", "User session ended", sessionIP);
                    
                    // Update Last Seen
                    const lastActiveTime = Date.now();
                    await User.findByIdAndUpdate(sessionUID, { lastActive: lastActiveTime });
                    
                    // Notify other users
                    io.emit('user_status_update', { 
                        userId: sessionUID, 
                        isOnline: false, 
                        lastActive: lastActiveTime 
                    });
                    
                    console.log(`✅ LOGOUT recorded for user: ${sessionUID}`);
                }
            } catch (err) {
                console.error("Logout Process Error:", err.message);
            }
        }, 3000); // 3-second buffer
    });
});

// --- Start Server ---
// --- Start Server ---
const serverInstance = server.listen(PORT, () => {
    console.log(`🚀 Server running on port ${PORT}`);
});

// 🟢 Set timeouts to 10 minutes for large 500MB uploads
serverInstance.timeout = 600000; 
serverInstance.keepAliveTimeout = 600000;
serverInstance.headersTimeout = 601000;