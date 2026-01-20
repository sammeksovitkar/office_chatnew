import React from 'react';

// Helper function to render different message types (text, image, document)
const renderMessageContent = (msg) => {
    const fullUrl = `${process.env.REACT_APP_API_BASE_URL}{msg.content}`; // Use your Server IP

    switch (msg.type) {
        case 'image':
            return <img src={fullUrl} alt="sent" style={{ maxWidth: '300px' }} />;

        case 'video':
            // 🟢 This replaces the path text with an actual video player
            return (
                <video width="400" controls style={{ borderRadius: '8px' }}>
                    <source src={fullUrl} type="video/mp4" />
                    Your browser does not support the video tag.
                </video>
            );

        case 'pdf':
            return <a href={fullUrl} target="_blank" rel="noreferrer">📄 View PDF</a>;

        case 'document':
            return <a href={fullUrl} download>📁 Download File</a>;

        default:
            return <p>{msg.content}</p>;
    }
};

const MessageArea = ({
    messageList,
    currentUserId,
    editingMessageId,
    editedContent,
    setEditedContent,
    setEditingMessageId,
    handleSaveEdit,
    handleDeleteClick,
    messagesEndRef,
    socketUrl,
    onEditClick
}) => {
    return (
        <div className="message-area">
            {messageList.map((msg, index) => {
                const senderName = msg.sender?.name || 'System';
                const isSentByMe = (msg.sender?._id || msg.sender?.id) === currentUserId;

                return (
                    <div key={msg._id || index} className={`message-bubble-wrapper ${isSentByMe ? 'sent' : 'received'}`}>
                        <div className="message-bubble">
                            {!isSentByMe && <span className="sender-name-label">{senderName}</span>}
                            
                            <div className="message-content">
                                
                                {editingMessageId === msg._id && isSentByMe ? (
                                    <div className="edit-mode">
                                        <textarea 
                                            value={editedContent}
                                            onChange={(e) => setEditedContent(e.target.value)}
                                            rows={Math.min(10, editedContent.split('\n').length + 1)} 
                                        />
                                        <button onClick={() => handleSaveEdit(msg._id)} disabled={!editedContent.trim()}>Save</button>
                                        <button onClick={() => setEditingMessageId(null)}>Cancel</button>
                                    </div>
                                ) : (
                                    <>
                                        <div className="message-text">
                                            {renderMessageContent(msg, socketUrl)}
                                            {msg.edited && <small className="edited-tag">(edited)</small>}
                                        </div>
                                        {isSentByMe && (
                                            <div className="message-controls">
                                                <button onClick={() => onEditClick(msg)} title="Edit">✏️</button>
                                                <button onClick={() => handleDeleteClick(msg._id, false)} title="Delete Just For Me">🗑️</button>
                                                <button onClick={() => handleDeleteClick(msg._id, true)} title="Delete For Everyone">❌</button>
                                            </div>
                                        )}
                                    </>
                                )}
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
    );
};

export default MessageArea;