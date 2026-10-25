import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'
import './improvements.css'
import './viewport.css'
import './themes.css'
import { TransparentPanelApp } from './components/TransparentPanelApp'
import { applyUiTheme, cachedUiTheme } from './services/uiTheme'

if (new URLSearchParams(location.search).get('surface') !== 'overlay') applyUiTheme(cachedUiTheme())

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {new URLSearchParams(location.search).get('surface') === 'overlay' ? <TransparentPanelApp /> : <App />}
  </React.StrictMode>
)
