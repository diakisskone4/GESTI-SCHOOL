import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { demarrerTraduction } from './i18n/traduction'
import { API_BASE_URL } from './api/client'

// Réveil du serveur dès l'ouverture de la page : sur l'hébergement gratuit, l'API s'endort après
// 15 minutes sans visite et met jusqu'à une minute à redémarrer. Elle démarre ainsi pendant que
// l'utilisateur saisit ses identifiants, au lieu d'attendre le clic sur « Se connecter ».
try {
  const origine = new URL(API_BASE_URL).origin
  const lien = document.createElement('link')
  lien.rel = 'preconnect'
  lien.href = origine
  document.head.appendChild(lien)
  fetch(`${API_BASE_URL}/sante/`, { cache: 'no-store', credentials: 'omit' }).catch(() => {})
} catch {
  /* adresse d'API invalide : rien à réveiller */
}

// Langue de l'interface (français, anglais ou arabe) : voir src/i18n/traduction.js
demarrerTraduction()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Application installable (PWA) : le service worker n'est actif qu'en production
// pour ne pas mettre en cache les fichiers pendant le développement.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => console.error('Service worker :', err))
  })
}
