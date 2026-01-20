// office-chat-frontend/src/components/Chat.js

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import io from 'socket.io-client';
import axios from 'axios';
import { useNavigate } from 'react-router-dom';
import './Chat.css';
import AdminRegisterModal from './AdminRegisterModal';
import UserManagement from './UserManagement';
import ActivityLog from './ActivityLog';

const API_BASE_URL = process.env.REACT_APP_API_BASE_URL || 'http://localhost:5000';
const SOCKET_URL = API_BASE_URL;
const API_URL = `${API_BASE_URL}/api/chats`;
const USER_API_URL = `${API_BASE_URL}/api/users`;
// http://172.16.174.181:5000/api/auth/activity-logs
const ACTIVITY_LOG_URL = `${API_BASE_URL}/api/auth/activity-logs`;

const playNotificationSound = () => {
    // 💡 Ensure you have a /public/notification.mp3 file
    const audio = new Audio('/notification.mp3');
    audio.play().catch(e => console.log('Autoplay blocked:', e));
};

const formatLastSeen = (timestamp) => {
    if (!timestamp) return 'Last seen recently';
    const date = new Date(timestamp);
    return `Last seen ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} on ${date.toLocaleDateString()}`;
};

const Chat = () => {
    const navigate = useNavigate();

    // 🟢 Stable User/Admin check
    const user = JSON.parse(localStorage.getItem('user')) || null;
    const token = localStorage.getItem('token');
    const currentUserId = user ? (user.id || user._id) : null;
    const isAdmin = user && user.role === 'admin'; // Correctly reads role

    const [messageInput, setMessageInput] = useState('');
    const [messageList, setMessageList] = useState([]);
    const [typingStatus, setTypingStatus] = useState('');
    const [editingMessageId, setEditingMessageId] = useState(null);
    const [editedContent, setEditedContent] = useState('');

    const [staffDirectory, setStaffDirectory] = useState([]);
    const [activeChat, setActiveChat] = useState(null);

    const [unreadCounts, setUnreadCounts] = useState({});
    const [onlineStatus, setOnlineStatus] = useState({});
    const [lastSeenData, setLastSeenData] = useState({});

    const [isModalOpen, setIsModalOpen] = useState(false);
    const [currentView, setCurrentView] = useState('chat');

    const messagesEndRef = useRef(null);
    const typingTimeoutRef = useRef(null);
    const activeChatIdRef = useRef(null);
    const hasFetchedStaffRef = useRef(false);
    const currentViewRef = useRef(currentView);


    const [searchTerm, setSearchTerm] = useState(''); // Add this with your other states

    const activeChatId = useMemo(() => {
        if (!currentUserId) return 'loading';
        if (!activeChat) { return 'global-staff-group-id'; }
        const ids = [currentUserId, activeChat._id].filter(id => id).sort();
        return ids.join('_');
    }, [currentUserId, activeChat]);
 
    useEffect(() => {
        activeChatIdRef.current = activeChatId;
    }, [activeChatId]);

    const socket = useMemo(() => {
        if (token) {
            return io(SOCKET_URL, { auth: { token: token }, autoConnect: true });
        }
        return { connected: false, emit: () => { }, on: () => () => { }, off: () => () => { }, disconnect: () => { } };
    }, [token]);

    const getAxiosConfig = useCallback((isMultipart = false) => ({
        headers: {
            'x-auth-token': token,
            'Content-Type': isMultipart ? undefined : 'application/json',
        },
    }), [token]);

    const fetchMessages = useCallback(async () => {
        if (!token || activeChatId === 'loading' || !socket.connected) return;
        try {
            const res = await axios.get(`${API_URL}/${activeChatId}`, getAxiosConfig());
            setMessageList(res.data);
        } catch (err) {
            console.error('Failed to fetch messages:', err);
        }
    }, [activeChatId, token, socket.connected, getAxiosConfig]);

    const fetchStaffDirectory = useCallback(async () => {
        if (!currentUserId || !token) return;
        try {
            const res = await axios.get(`${USER_API_URL}`, getAxiosConfig());
            const filteredUsers = res.data.filter(u => u._id !== currentUserId);

            setStaffDirectory(filteredUsers);

            const initialLastSeen = {};
            filteredUsers.forEach(u => {
                if (u.lastActive) {
                    initialLastSeen[u._id] = u.lastActive;
                }
            });
            setLastSeenData(prev => ({ ...prev, ...initialLastSeen }));

        } catch (err) {
            console.error('Failed to fetch staff directory:', err);
        }
    }, [currentUserId, token, getAxiosConfig]);

    const handleChatSelect = useCallback((chatMember) => {
        // 🟢 CHECK: If we are already chatting with this person, don't reset everything
        const isAlreadyActive = activeChat?._id === chatMember?._id;
        if (isAlreadyActive && currentView === 'chat') return;

        setCurrentView('chat');
        setMessageList([]); // Clear previous messages to show loading state
        setEditingMessageId(null);
        setTypingStatus('');
        setMessageInput('');
        setActiveChat(chatMember);

        const targetChatId = chatMember ? [currentUserId, chatMember._id].sort().join('_') : 'global-staff-group-id';
        setUnreadCounts(prev => ({ ...prev, [targetChatId]: 0 }));

    }, [currentUserId, activeChat, currentView]); // 🟢 Added activeChat and currentView to dependencies

    const handleManageUsers = () => {
        setCurrentView('manage-users');
        setActiveChat(null);
        setMessageList([]);
    };

    const filteredStaff = useMemo(() => {
        return staffDirectory.filter(member =>
            member.name.toLowerCase().includes(searchTerm.toLowerCase())
        );
    }, [staffDirectory, searchTerm]);

    // --- EFFECT FOR INITIAL DATA FETCHING ---
    useEffect(() => {
        if (!user || !token) {
            navigate('/login');
            return;
        }
        if (user && !hasFetchedStaffRef.current) {
            fetchStaffDirectory();
            hasFetchedStaffRef.current = true;
        }
    }, [user, token, navigate, fetchStaffDirectory]);

    // ... (useEffect for Socket Joining and Message Fetching) ...
    useEffect(() => {
        if (!currentUserId || activeChatId === 'loading' || !socket.connected) return;
        socket.emit('join_chat', activeChatId);
        fetchMessages();
    }, [currentUserId, activeChatId, socket, fetchMessages, socket.connected]);

    // --- EFFECT FOR SOCKET LISTENERS (Updated Notification Logic) ---
    // 🟢 STEP 1: Ensure currentViewRef is updated (Keep this outside the socket useEffect)
    useEffect(() => {
        currentViewRef.current = currentView;
    }, [currentView]);

    // 🟢 STEP 2: The Socket Listener
    useEffect(() => {
        if (!user || !token) return;

        socket.on('receive_message', (data) => {
            const messageChatId = data.chatId;
            const senderId = data.sender?._id || data.senderId;

            // 1. Ignore my own messages
            if (senderId === currentUserId) return;

            // 2. Check real-time if I am looking at THIS specific chat
            const isLookingAtThisChat = (currentViewRef.current === 'chat' && messageChatId === activeChatIdRef.current);

            if (isLookingAtThisChat) {
                setMessageList((list) => {
                    const exists = list.find(m => m._id === data._id);
                    if (exists) return list;
                    return [...list, data];
                });
            } else {
                // 3. 🔔 TRIGGER NOTIFICATION (Receiver is in Admin view or another chat)
                playNotificationSound();

                setUnreadCounts(prev => ({
                    ...prev,
                    [messageChatId]: (prev[messageChatId] || 0) + 1
                }));
            }
        });

        socket.on('user_status_update', (data) => {
            setOnlineStatus(prev => ({ ...prev, [data.userId]: data.isOnline }));
            if (!data.isOnline && data.lastActive) {
                setLastSeenData(prev => ({ ...prev, [data.userId]: data.lastActive }));
            }
        });

        socket.on('typing_status', (data) => {
            if (currentUserId && data.isTyping && data.senderId !== currentUserId && data.chatId === activeChatIdRef.current) {
                setTypingStatus(`${data.senderName} is typing...`);
            } else if (data.chatId === activeChatIdRef.current) {
                setTypingStatus('');
            }
        });

        socket.on('message_edited', (data) => {
            if (data.chatId === activeChatIdRef.current) {
                setMessageList(list => list.map(msg =>
                    msg._id === data.messageId ? { ...msg, content: data.newContent, edited: true } : msg
                ));
            }
        });

        socket.on('message_deleted', (data) => {
            if (data.chatId === activeChatIdRef.current && data.deleteForEveryone) {
                setMessageList(list => list.filter(msg => msg._id !== data.messageId));
            }
        });

        return () => {
            socket.off('receive_message');
            socket.off('typing_status');
            socket.off('message_edited');
            socket.off('message_deleted');
            socket.off('user_status_update');
        };
    }, [user, token, socket, currentUserId]); // Removed activeChat to prevent unnecessary re-binds

    // --- Modal Handlers ---
    const openModal = () => setIsModalOpen(true);
    const closeModal = () => setIsModalOpen(false);

    const handleUserRegistered = () => {
        fetchStaffDirectory();
        closeModal();
        setCurrentView('manage-users');
    };

    // --- Input and Message Handlers ---

    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messageList]);

    const handleTyping = (e) => {
        setMessageInput(e.target.value);
        if (!currentUserId) return;

        socket.emit('typing', { chatId: activeChatId, senderId: currentUserId, senderName: user.name, isTyping: true });

        if (typingTimeoutRef.current) { clearTimeout(typingTimeoutRef.current); }

        typingTimeoutRef.current = setTimeout(() => {
            socket.emit('typing', { chatId: activeChatId, senderId: currentUserId, senderName: user.name, isTyping: false });
        }, 1000);
    };
    const sendTextMessage = async () => {
        if (!messageInput.trim()) return;

        const sanitizedContent = messageInput.trim();
        setMessageInput(''); // Clear UI immediately for "speed"

        try {
            const res = await axios.post(`${API_URL}/text`, {
                chatId: activeChatId,
                content: sanitizedContent
            }, getAxiosConfig());

            const broadcastData = {
                ...res.data,
                chatId: activeChatId,
                // Ensure receiverId is present so the socket knows where to go
                receiverId: activeChat ? activeChat._id : null
            };

            // 1. Update UI locally (Quick)
            setMessageList(list => [...list, broadcastData]);

            // 2. Tell the socket server (Real-time)
            socket.emit('send_message', broadcastData);

        } catch (err) {
            console.error('Failed to send message:', err);
            setMessageInput(sanitizedContent); // Restore text if it fails
        }
    };
 const sendFileMessage = async (file, type) => {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('chatId', activeChatId);
    formData.append('type', type);
    // 🟢 Tell the backend the original name
    formData.append('fileName', file.name); 

    try {
        const res = await axios.post(`${API_URL}/upload`, formData, getAxiosConfig(true));
        
        const broadcastData = {
            ...res.data,
            chatId: activeChatId,
            fileName: file.name, // 🟢 Include it in the socket broadcast
            receiverId: activeChat ? activeChat._id : null
        };

        setMessageList(list => [...list, broadcastData]);
        socket.emit('send_message', broadcastData);
    } catch (err) {
        console.error('Upload failed', err);
    }
};
    // 🟢 FIX 1: Robust file type checking
    const handleFileChange = (e) => {
        const file = e.target.files[0];
        if (!file) return;

        let type;
        const mimeType = file.type;

        if (mimeType.startsWith('image/')) {
            type = 'image';
        } else if (mimeType === 'application/pdf') {
            type = 'pdf';
            // 🟢 CRITICAL FIX: Add ODT MIME type check
        } else if (mimeType === 'application/vnd.oasis.opendocument.text' ||
            mimeType === 'application/msword' ||
            mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
            mimeType === 'application/vnd.ms-excel' ||
            mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
            type = 'document';
        } else {
            // Treat everything else as a general document
            type = 'document';
        }

        // Basic file size check (e.g., limit to 10MB)
        const MAX_FILE_SIZE = 1000 * 1024 * 1024; // 10MB
        if (file.size > MAX_FILE_SIZE) {
            alert("File is too large. Max size is 100MB.");
            e.target.value = null;
            return;
        }

        sendFileMessage(file, type);
        e.target.value = null;
    };
    const handleDownload = async (fileUrl, fileName) => {
        try {
            const response = await fetch(fileUrl);
            const blob = await response.blob();
            const url = window.URL.createObjectURL(blob);
            const link = document.createElement('a');

            link.href = url;
            // 🟢 This line ensures the file saves with the correct name and extension
            link.setAttribute('download', fileName);

            document.body.appendChild(link);
            link.click();

            // Cleanup
            link.parentNode.removeChild(link);
            window.URL.revokeObjectURL(url);
        } catch (error) {
            console.error('Download failed:', error);
            alert('Could not download file.');
        }
    };
    const handleEditClick = (message) => {
        setEditingMessageId(message._id);
        setEditedContent(message.content.replace(/\\n/g, '\n'));
    };

    const handleSaveEdit = async (messageId) => {
        if (!editedContent.trim()) return;

        const sanitizedEditedContent = editedContent.trim().replace(/\n/g, '\\n');

        try {
            await axios.put(`${API_URL}/${messageId}`, { content: sanitizedEditedContent }, getAxiosConfig());

            setMessageList(list => list.map(msg =>
                msg._id === messageId ? { ...msg, content: sanitizedEditedContent, edited: true } : msg
            ));

            socket.emit('edit_message', { messageId, chatId: activeChatId, newContent: sanitizedEditedContent });

            setEditingMessageId(null);
            setEditedContent('');
        } catch (err) {
            console.error('Failed to save edit:', err);
        }
    };
    const handleDeleteClick = async (messageId, deleteForEveryone) => {
        if (!window.confirm(`Are you sure you want to delete this message ${deleteForEveryone ? 'for everyone' : 'just for you'}?`)) {
            return;
        }

        try {
            // 1. Call the Backend API
            await axios.delete(`${API_URL}/${messageId}`, {
                ...getAxiosConfig(),
                data: { deleteForEveryone, chatId: activeChatId }
            });

            // 2. 🟢 UPDATE LOCAL UI IMMEDIATELY (This fixes the "need to refresh" issue)
            setMessageList(prevList => prevList.filter(msg => msg._id !== messageId));

            // 3. If deleting for everyone, the backend handles the socket broadcast. 
            // If your backend DOES NOT broadcast, you would emit it here:
            // socket.emit('delete_message', { messageId, chatId: activeChatId });

        } catch (err) {
            console.error('Failed to delete message:', err);
            alert('Could not delete message. Please try again.');
        }
    };

    // 🟢 FIX 2: Restrict image size display and differentiate documents
    const renderMessageContent = (msg) => {
        const baseUrl = SOCKET_URL.endsWith('/') ? SOCKET_URL.slice(0, -1) : SOCKET_URL;
        const fullUrl = `${baseUrl}${msg.content}`;
        // Use the fileName saved in the DB, or fallback to the end of the URL path
        const displayFileName = msg.fileName || msg.content.split('/').pop();

        switch (msg.type) {
            case 'image':
                return (
                    <div className="image-message-wrapper">
                        <div className="image-preview-container">
                            <img
                                src={fullUrl}
                                alt={displayFileName}
                                className="chat-image-preview"
                                onClick={() => window.open(fullUrl, '_blank')} // Click to open full size
                            />
                        </div>
                        <div className="image-footer-info">
                            <span>🖼️ {displayFileName.substring(0, 20)}...</span>
                            <a href={fullUrl} target="_blank" rel="noreferrer" className="view-link">View Full Size</a>
                        </div>
                    </div>
                );

            case 'video':
                return (
                    <div className="message-file-display">
                        <video width="100%" controls className="chat-sent-video">
                            <source src={fullUrl} type="video/mp4" />
                        </video>
                        <div className="file-info-bar">🎥 {displayFileName}</div>
                    </div>
                );

            case 'pdf':
            case 'document':
                return (
                    <div className="message-file-display document-style">
                        <div className="file-icon">{msg.type === 'pdf' ? '📄' : '📁'}</div>
                        <div className="file-details">
                            <span className="file-name-text">{displayFileName}</span>
                        </div>
                    </div>
                );

            default:
                return <p className="message-text-content">{msg.content}</p>;
        }
    };

    if (!user || !currentUserId) { return <div>Redirecting to login...</div>; }

    return (
        <>
            <div className="chat-app-container">


                <div className="chat-sidebar">
                    {/* 🟢 HEADER (Only Once) */}
                    <div className="sidebar-header">
                        <h3>👥 Staff Directory</h3>
                        <p className="current-user-tag">User: <strong>{user.name}</strong></p>
                    </div>

                    <hr />

                    {/* 🔍 SEARCH BAR */}
                    <div className="search-container">
                        <input
                            type="text"
                            placeholder="Search staff name..."
                            className="staff-search-input"
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                        />
                        {searchTerm && (
                            <button className="clear-search" onClick={() => setSearchTerm('')}>×</button>
                        )}
                    </div>

                    {/* ADMIN CONTROLS */}
                    {isAdmin && (
                        <div className="admin-nav-section">
                            <div
                                className={`chat-item admin-view-toggle ${currentView === 'manage-users' ? 'active' : ''}`}
                                onClick={handleManageUsers}
                            >
                                <span className="chat-icon">🛠️</span>
                                <div className="chat-info">
                                    <p className="chat-name">Manage Staff</p>
                                </div>
                            </div>

                            <div
                                className={`chat-item admin-view-toggle ${currentView === 'activity-logs' ? 'active' : ''}`}
                                onClick={() => {
                                    setCurrentView('activity-logs');
                                    setActiveChat(null);
                                    setMessageList([]);
                                }}
                            >
                                <span className="chat-icon">📜</span>
                                <div className="chat-info">
                                    <p className="chat-name">Activity Logs</p>
                                </div>
                            </div>
                        </div>
                    )}

                    {/* STAFF LIST */}
                    <div className="chat-list">
                        {/* Global Chat */}
                        {(!searchTerm || 'global staff group'.includes(searchTerm.toLowerCase())) && (
                            <div
                                className={`chat-item ${!activeChat && currentView === 'chat' ? 'active' : ''}`}
                                onClick={() => handleChatSelect(null)}
                            >
                                <span className="chat-icon">🌐</span>
                                <div className="chat-info">
                                    <p className="chat-name">Global Staff Group</p>
                                </div>
                                {unreadCounts['global-staff-group-id'] > 0 && (
                                    <span className="unread-badge">{unreadCounts['global-staff-group-id']}</span>
                                )}
                            </div>
                        )}

                        {/* Filtered Individual Staff */}
                        {filteredStaff.map(member => {
                            const oneOnOneChatId = [currentUserId, member._id].sort().join('_');
                            const count = unreadCounts[oneOnOneChatId] || 0;
                            const isOnline = onlineStatus[member._id];

                            return (
                                <div
                                    key={member._id}
                                    className={`chat-item ${activeChat?._id === member._id && currentView === 'chat' ? 'active' : ''}`}
                                    onClick={() => handleChatSelect(member)}
                                >
                                    <span className={`chat-icon user-status-icon ${isOnline ? 'online' : 'offline'}`}>👤</span>
                                    <div className="chat-info">
                                        <p className="chat-name">{member.name}</p>
                                        <small className="chat-status">{isOnline ? 'Online' : 'Offline'}</small>
                                    </div>
                                    {count > 0 && <span className="unread-badge">{count}</span>}
                                </div>
                            );
                        })}
                    </div>

                    {/* 🟢 FOOTER ACTIONS (No repeated heading here) */}
                    <div className="sidebar-footer">
                        {isAdmin && (
                            <button className="admin-add-user-button" onClick={openModal}>
                                ➕ Add New Staff User
                            </button>
                        )}

                        <button
                            className="logout-button"
                            onClick={() => {
                                localStorage.clear();
                                socket.disconnect();
                                navigate('/login');
                            }}>
                            Logout
                        </button>
                    </div>
                </div>

                <div className="chat-main-area">
                    {/* View 1: Standard Chat Area */}
                    {currentView === 'chat' && (
                        <>
                            <div className="chat-header">
                                <div className="chat-header-user-info">
                                    {/* Profile Image or Icon */}
                                    <div className={`chat-header-avatar ${activeChat ? (onlineStatus[activeChat._id] ? 'online' : 'offline') : 'global'}`}>
                                        {activeChat ? (
                                            // If user has a photo property, use it; otherwise show first letter
                                            activeChat.profilePhoto ? (
                                                <img src={`${SOCKET_URL}${activeChat.profilePhoto}`} alt="avatar" />
                                            ) : (
                                                <span>{activeChat.name.charAt(0).toUpperCase()}</span>
                                            )
                                        ) : (
                                            <span>🌐</span>
                                        )}
                                    </div>

                                    <div className="chat-header-text">
                                        <h4>{activeChat ? activeChat.name : 'Global Staff Group'}</h4>
                                        <div className="chat-header-status-wrapper">
                                            {activeChat ? (
                                                onlineStatus[activeChat._id] ? (
                                                    <span className="status-online-dot">● <small>Online Now</small></span>
                                                ) : (
                                                    <small className="status-offline-text">
                                                        {formatLastSeen(lastSeenData[activeChat._id] || activeChat.lastActive)}
                                                    </small>
                                                )
                                            ) : (
                                                <small>All staff members</small>
                                            )}
                                        </div>
                                    </div>
                                </div>

                                <div className="chat-header-actions">
                                    {/* You can add icons here later like Phone, Video, or Search */}
                                    <span className="header-action-icon">⋮</span>
                                </div>
                            </div>

                            <div className="message-area">
                                {messageList.map((msg, index) => {
                                    const senderName = msg.sender?.name || 'System';
                                    const isSentByMe = (msg.sender?._id || msg.sender?.id) === currentUserId;
                                    const isFile = msg.type === 'image' || msg.type === 'pdf' || msg.type === 'document' || msg.type === 'video';

                                    return (
                                        <div key={msg._id || index} className={`message-bubble-wrapper ${isSentByMe ? 'sent' : 'received'}`}>
                                            <div className="message-bubble">
                                                {!isSentByMe && <span className="sender-name-label">{senderName}</span>}
                                                <div className="message-content">
                                                    {/* ... (keep your existing editing logic here) ... */}

                                                    <div className="message-text">
                                                        {renderMessageContent(msg)}
                                                        {msg.edited && <small className="edited-tag">(edited)</small>}
                                                    </div>

                                                    <div className="message-controls">
                                                        {/* 🟢 DOWNLOAD BUTTON: Now visible for BOTH sender and receiver if it's a file */}
                                                        {/* Inside messageList.map -> message-controls */}
                                                        {isFile && (
                                                            <div className="download-container">
                                                                <button
                                                                    className="control-btn download-btn"
                                                                    onClick={() => {
                                                                        const baseUrl = SOCKET_URL.endsWith('/') ? SOCKET_URL.slice(0, -1) : SOCKET_URL;
                                                                        const fileSrc = msg.content.startsWith('/uploads/') ? `${baseUrl}${msg.content}` : msg.content;

                                                                        // 🟢 Determine the name: use saved fileName OR extract from URL
                                                                        const finalFileName = msg.fileName || msg.content.split('/').pop();

                                                                        handleDownload(fileSrc, finalFileName);
                                                                    }}
                                                                >
                                                                    📥 Download <small>({msg.fileName || 'File'})</small>
                                                                </button>
                                                            </div>
                                                        )}
                                                        {/* 🟠 SENDER ONLY ACTIONS: Edit and Delete */}
                                                        {isSentByMe && (
                                                            <>
                                                                <button className="control-btn" onClick={() => handleEditClick(msg)} title="Edit">✏️</button>
                                                                <button className="control-btn" onClick={() => handleDeleteClick(msg._id, true)} title="Delete">❌</button>
                                                            </>
                                                        )}
                                                    </div>
                                                </div>
                                                <small className="message-timestamp">
                                                    {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                                </small>
                                            </div>
                                        </div>
                                    );
                                })}
                                <div ref={messagesEndRef} />
                            </div>

                            <div className="input-footer">
                                <div className="typing-status">{typingStatus}</div>
                                <div className="input-area">
                                    <label className="file-upload-btn">
                                        📁
                                        <input type="file" onChange={handleFileChange} style={{ display: 'none' }} />
                                    </label>
                                    <input
                                        type="text"
                                        placeholder="Type a message..."
                                        value={messageInput}
                                        onChange={handleTyping}
                                        onKeyDown={(e) => { if (e.key === 'Enter') sendTextMessage(); }}
                                        className="message-input"
                                    />
                                    <button onClick={sendTextMessage} disabled={!messageInput.trim()} className="send-btn">Send</button>
                                </div>
                            </div>
                        </>
                    )}

                    {/* View 2: User Management (Admin Only) */}
                    {currentView === 'manage-users' && (
                        <div className="admin-management-view">
                            <UserManagement />
                        </div>
                    )}

                    {/* View 3: Activity Logs (Admin Only) */}
                    {currentView === 'activity-logs' && (
                        <div className="admin-management-view">
                            <ActivityLog url={ACTIVITY_LOG_URL} />
                        </div>
                    )}
                </div>
            </div>

            {isModalOpen && isAdmin && (
                <AdminRegisterModal
                    onClose={closeModal}
                    onUserRegistered={handleUserRegistered}
                />
            )}
        </>
    );
};

export default Chat;