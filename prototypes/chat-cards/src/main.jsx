import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import ChatPrototypeApp from './ChatPrototypeApp.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ChatPrototypeApp />
  </StrictMode>,
)
