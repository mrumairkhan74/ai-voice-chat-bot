import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'

// StrictMode removed: it double-invokes useEffect in dev,
// which connects then immediately disconnects the WebSocket
// before the connection is established — causing the error:
// "WebSocket closed before connection was established"
ReactDOM.createRoot(document.getElementById('root')).render(
  <App />
)